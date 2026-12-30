/**
 * POST /api/planner/period/[id]/assignments/manual-assign
 *
 * Manually assign a person to a slot.
 * Nothing here is a hard block, including an ABSOLUUT preference, a
 * part-time-free day, or the window rule - a manual fill is by definition
 * an exception the planner is making in consultation with the person
 * taking the shift, so this route must never stand in the way of that,
 * even a full week of consecutive shifts or a day the person explicitly
 * blocked, if that's genuinely what was agreed. Any of those is still
 * surfaced as a `warning` on the success response, and recorded on the
 * audit log entry, so the override is visible both at the moment it
 * happens and afterwards.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { hasRunningJobForPeriod, GENERATION_RUNNING_MESSAGE } from '@/lib/rosterGenerationJobs';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { optionalText } from '@/lib/requestFields';
import { resolveRulesetConfig, resolveWindowWeeks } from '@/lib/rosterBands';
import { personWouldViolateWindowRule } from '@/lib/windowRule';
import { queueBlockOverriddenNotification } from '@/lib/notifications';
import { setPendingUndo, assignmentSlotLabel, parseOnderdeel } from '@/lib/pendingUndo';
import { isEligibleForPeriod, notMemberOnSlotDate } from '@/lib/rosterGaps';
import { periodStatusLabel } from '@/lib/statusLabels';
import { telwoord } from '@/lib/telwoord';
import { bereikNaWissel } from '@/lib/wisselBereik';
import type { Teller } from '@/lib/rosterBands';
import { isAfspraak, isOvernameKeuze, KEUZE_LABEL, REDEN_VERTREK, vertrokkenVoorJou, type OvernameKeuze } from '@/lib/overnameKeuze';
import { doetDanNietMee, hadDienstLaatst, isDefinitiefRooster } from '@/lib/overname';
import { krijgtMinder } from '@/lib/carryOver';
import { verwerkWissel, volgendeHeeftRooster, type WisselGevolg } from '@/lib/overnameBoeking';
import { bewaarBerichten, meldAfspraak, meldWijziging } from '@/lib/wijzigingMelding';
import { wachtendeBerichten } from '@/lib/meldingMail';

const OVERRIDE_REDEN_FALLBACK: Record<string, string> = {
  BLOCKED_OVERRIDE: 'een geblokkeerde dag is toch ingepland',
  PARTTIME_OVERRIDE: 'een deeltijddag is toch ingepland',
  WINDOW_OVERRIDE: 'een dienst binnen het venster is toch ingepland',
};

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const auth = getAuthContextFromRequest(request);
    if (!requirePlannerAccess(auth)) {
      return unauthorizedResponse();
    }
    const otherDienst = periodDienstDenial(auth, params.id);
    if (otherDienst) return otherDienst;
    // The achterwacht's step; the AIOS's comes later (lib/aiosPeriod.ts).
    const aiosNotYet = aiosNotYetDenial(params.id);
    if (aiosNotYet) return aiosNotYet;
    // Nothing changes in the prullenbak (lib/periodTrash.ts).
    const inTrash = trashedPeriodDenial(params.id);
    if (inTrash) return inTrash;
    const actorId = auth!.userId;

    const periodId = params.id;
    // A generation's answer would land on top of this change (audit 10).
    if (hasRunningJobForPeriod(periodId)) {
      return NextResponse.json({ success: false, error: GENERATION_RUNNING_MESSAGE }, { status: 409 });
    }
    const body = await parseJsonBody(request);
    const { person_id, slot_id, reason } = body;
    const now = new Date().toISOString();

    if (!person_id || !slot_id || typeof person_id !== 'string' || typeof slot_id !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Kies een dienst en een persoon' },
        { status: 400 }
      );
    }
    if (!optionalText(reason).ok) {
      return NextResponse.json({ success: false, error: 'De reden moet tekst zijn' }, { status: 400 });
    }
    if (body.keuze !== undefined && body.keuze !== null && !isOvernameKeuze(body.keuze)) {
      return NextResponse.json({ success: false, error: 'Kies wat de wijziging voor het saldo betekent' }, { status: 400 });
    }
    // Only a definitief roster has agreements (lib/overname.ts); the agreement is then the reason itself.
    const definitief = isDefinitiefRooster(periodId);
    // Whoever had it before it became empty (lib/overname.ts): with them the agreement is made.
    const had = hadDienstLaatst(periodId, slot_id);
    // Of somebody who does not take part that day it is an ordinary change, whatever was sent (2.104.0).
    const vertrokken = doetDanNietMee(periodId, slot_id, had);
    const keuze: OvernameKeuze | null = !definitief ? null : vertrokken ? 'GEWOON' : ((body.keuze as OvernameKeuze | undefined) ?? null);
    const reden: string | null =
      (reason as string | undefined)?.trim() || (definitief && vertrokken ? REDEN_VERTREK : isAfspraak(keuze) ? KEUZE_LABEL[keuze] : null);

    // Verify period exists and is editable
    const period = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as any;

    if (!period) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }

    // CONCEPT is excluded - shift_slot rows don't exist yet at that point
    // (they're created when the period opens). OPEN/GESLOTEN are included
    // deliberately: a planner should be able to lock in a strong preference
    // (e.g. a holiday) by hand before the solver ever runs, so the solver
    // sees it as a fixed fact instead of it needing to be corrected
    // afterward - see generate-roster/route.ts's manual_assignments handling.
    if (!['OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'].includes(period.status)) {
      return NextResponse.json(
        { success: false, error: `Toewijzingen aanpassen kan niet in status "${periodStatusLabel(period.status)}"` },
        { status: 400 }
      );
    }

    // Same rule as reassign and delete: a published roster is what staff
    // already see, so an unexplained change to it isn't acceptable.
    if (period.status === 'GEPUBLICEERD' && !reden) {
      return NextResponse.json(
        { success: false, error: 'Een reden is verplicht bij het wijzigen van een gepubliceerd rooster' },
        { status: 400 }
      );
    }

    // Verify person exists
    const person = db
      .prepare('SELECT * FROM dienstrooster_person WHERE id = ?')
      .get(person_id) as any;

    if (!person) {
      return NextResponse.json(
        { success: false, error: 'Persoon niet gevonden' },
        { status: 404 }
      );
    }

    // Verify slot exists
    const slot = db
      .prepare(
        `SELECT s.*, st.teller
         FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.id = ?`
      )
      .get(slot_id) as any;

    // The slot has to belong to this period: the assignment row is filed
    // under periodId (schedule_version_id), so a slot id from another
    // period would otherwise produce an assignment that sits in this
    // roster for a date it doesn't even cover.
    if (!slot || slot.period_id !== periodId) {
      return NextResponse.json(
        { success: false, error: 'Dienst niet gevonden' },
        { status: 404 }
      );
    }

    // Same people the planner's own dropdown offers - see isEligibleForPeriod.
    if (!isEligibleForPeriod(periodId, person_id as string)) {
      return NextResponse.json(
        { success: false, error: 'Deze persoon is in deze periode geen actief lid van de pool' },
        { status: 400 }
      );
    }
    const buitenLidmaatschap = notMemberOnSlotDate(periodId, person_id as string, slot.datum);
    if (buitenLidmaatschap) {
      return NextResponse.json({ success: false, error: buitenLidmaatschap }, { status: 400 });
    }

    // Check for existing assignment on this slot
    const existing = db
      .prepare('SELECT * FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?')
      .get(periodId, slot_id) as any;

    if (existing && existing.person_id !== person_id) {
      return NextResponse.json(
        { success: false, error: 'Deze dienst is al aan iemand anders toegewezen' },
        { status: 409 }
      );
    }

    // Check blocking preferences and the window rule - neither is a hard
    // block here (see docstring above), just surfaced as a warning so the
    // planner knowingly overrides it. An ABSOLUUT block on this exact slot
    // outranks a window conflict derived from other slots, since it's the
    // more direct, more specific signal - matches the category priority in
    // lib/rosterGaps.ts.
    const blocked = db
      .prepare(
        `SELECT source FROM dienstrooster_availability
         WHERE person_id = ? AND slot_id = ? AND blocking_level = 'ABSOLUUT'`
      )
      .get(person_id, slot_id) as { source: string } | undefined;

    const config = resolveRulesetConfig(period);
    const windowWeeks = resolveWindowWeeks(config);
    const windowConflict =
      !blocked &&
      personWouldViolateWindowRule(
        periodId,
        person_id as string,
        slot.datum,
        slot.teller,
        windowWeeks,
        slot_id as string
      );

    const warning = blocked
      ? blocked.source === 'PARTTIME'
        ? { code: 'PARTTIME_OVERRIDE', message: 'Let op: dit is een deeltijddag van deze persoon.' }
        : { code: 'BLOCKED_OVERRIDE', message: 'Let op: deze persoon heeft deze dag geblokkeerd.' }
      : windowConflict
        ? {
            code: 'WINDOW_OVERRIDE',
            message: `Let op: deze persoon heeft al een dienst binnen het ingestelde venster (avond ${telwoord(windowWeeks.avond, 'week', 'weken')}, weekend/feestdag ${telwoord(windowWeeks.weekendFeestdag, 'week', 'weken')}).`,
          }
        : null;

    // If assignment already exists, return it
    if (existing && existing.person_id === person_id) {
      return NextResponse.json({
        success: true,
        data: {
          assignment: existing,
          message: 'Toewijzing bestaat al',
          warning,
        },
      });
    }

    // Create assignment. Wrapped with the audit-log insert below in one
    // transaction - a crash between the two used to be able to leave an
    // assignment with no audit trail for it.
    const assignmentId = uuid();
    let gevolg: WisselGevolg | null = null;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO dienstrooster_assignment
         (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(assignmentId, periodId, person_id, slot_id, 'MANUAL', 1, now);

      // Log audit entry - includes the override reason (if any) so a
      // deliberate overrule of a block/parttime-day/window-conflict is
      // visible in the audit trail, not just at the moment it happened.
      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        actorId,
        'assignment',
        assignmentId,
        'MANUAL_ASSIGN',
        null,
        JSON.stringify({
          person_id,
          slot_id,
          reason: reden,
          override: warning ? { code: warning.code } : null,
          keuze,
        }),
        now
      );
      gevolg = verwerkWissel({ periodId, slotId: slot_id, vanId: had, naarId: person_id, keuze, actorId, now });

      // Undoing this means removing exactly this new assignment - nothing
      // existed on this slot before it (the existing-assignment check above
      // already refused the request otherwise).
      setPendingUndo({
        scope: 'PERIOD_ASSIGNMENT',
        scopeId: periodId,
        actionType: 'ASSIGN',
        payload: { assignment_id: assignmentId, slot_id, person_id, overname_id: gevolg.id },
        label: `${person.codenaam} toegewezen aan ${assignmentSlotLabel(slot.datum, slot.teller)}`,
        actorId,
        // Which heading its "ongedaan maken" belongs under (lib/pendingUndo.ts).
        onderdeel: parseOnderdeel(body.onderdeel),
      });
    })();
    const uitkomst = gevolg as WisselGevolg | null;
    if (definitief) {
      const afspraak = isAfspraak(uitkomst?.soort) ? uitkomst.soort : null;
      const extraNaar =
        vertrokken && uitkomst?.soort === 'GEWOON' && !volgendeHeeftRooster(periodId) && krijgtMinder(periodId, person_id, slot.teller as Teller, true)
          ? vertrokkenVoorJou(slot.teller as Teller)
          : null;
      const wachtte = wachtendeBerichten(slot_id);
      meldWijziging({ periodId, slotId: slot_id, vanId: null, naarId: person_id, keuze: afspraak, kwijt: uitkomst?.kwijt, extraNaar });
      if (afspraak && had) meldAfspraak({ periodId, slotId: slot_id, vanId: had, naarId: null, keuze: afspraak, was: null });
      bewaarBerichten(periodId, slot_id, wachtte);
    }

    // Prepared for when there's a way to reach the participant outside the
    // app - see lib/notifications.ts. A no-op today (NOTIFICATIONS_ENABLED
    // is off by default), never allowed to affect whether the assignment
    // itself succeeded.
    if (warning) {
      queueBlockOverriddenNotification({
        personId: person_id as string,
        codenaam: person.codenaam,
        periodId,
        periodeNaam: period.naam,
        details: `Dienst op ${slot.datum}`,
        reden: (reason as string | undefined) || OVERRIDE_REDEN_FALLBACK[warning.code],
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        assignment: {
          id: assignmentId,
          schedule_version_id: periodId,
          person_id,
          slot_id,
          bron: 'MANUAL',
          aangemaakt_op: now,
        },
        message: 'Toewijzing succesvol aangemaakt',
        warning,
        // 2.7.0: whether the one who got it now has more than their own range (warned, never refused).
        bereik_waarschuwing: isAfspraak(uitkomst?.soort) ? null : bereikNaWissel(periodId, slot.teller as Teller, person_id as string, null),
        afspraak: uitkomst?.tekst ?? null,
      },
    });
  } catch (error) {
    return internalErrorResponse('manual-assign', error);
  }
}
