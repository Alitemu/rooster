/**
 * POST /api/planner/period/[id]/assignments/[assignment-id]/reassign
 *
 * Swap who is on a shift, in one step: delete-then-manually-assign was the
 * only way to do this before, which meant the shift sat fully unstaffed
 * (and disappeared from the assignments list) between the two calls, and a
 * failure partway through could leave it that way. Both steps happen in one
 * transaction here instead, and both are logged the same way a plain manual
 * delete or manual assign already are.
 *
 * An ABSOLUUT block, a part-time-free day, or a window-rule conflict on
 * the new person is not a hard stop - same reasoning as manual-assign -
 * just a `warning` on the success response and a note on the audit log
 * entry.
 */

import { closeSwapsAfterRosterChange } from '@/lib/swapLifecycle';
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
import { andersDanGetoond } from '@/lib/toewijzingStand';
import { isAfspraak, isOvernameKeuze, KEUZE_LABEL, REDEN_VERTREK, vertrokkenVoorJou, type OvernameKeuze } from '@/lib/overnameKeuze';
import { doetDanNietMee, isDefinitiefRooster } from '@/lib/overname';
import { krijgtMinder } from '@/lib/carryOver';
import { verwerkWissel, volgendeHeeftRooster, type WisselGevolg } from '@/lib/overnameBoeking';
import { bewaarBerichten, meldWijziging } from '@/lib/wijzigingMelding';
import { wachtendeBerichten } from '@/lib/meldingMail';

const OVERRIDE_REDEN_FALLBACK: Record<string, string> = {
  BLOCKED_OVERRIDE: 'een geblokkeerde dag is toch ingepland',
  PARTTIME_OVERRIDE: 'een deeltijddag is toch ingepland',
  WINDOW_OVERRIDE: 'een dienst binnen het venster is toch ingepland',
};

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string; 'assignment-id': string }> }
) {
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
    const assignmentId = params['assignment-id'];
    const body = await parseJsonBody(request);
    const { person_id: newPersonId, reason } = body;
    const now = new Date().toISOString();

    if (!newPersonId || typeof newPersonId !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Kies de persoon die de dienst overneemt' },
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

    const period = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as any;

    if (!period) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }

    // Same whitelist as manual-assign - CONCEPT excluded (no slots yet),
    // OPEN/GESLOTEN included so a manually pre-filled slot can still be
    // swapped to someone else before the solver ever runs.
    if (!['OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'].includes(period.status)) {
      return NextResponse.json(
        { success: false, error: `Toewijzingen aanpassen kan niet in status "${periodStatusLabel(period.status)}"` },
        { status: 400 }
      );
    }

    const assignment = db
      .prepare('SELECT * FROM dienstrooster_assignment WHERE id = ? AND schedule_version_id = ?')
      .get(assignmentId, periodId) as any;

    if (!assignment) {
      return NextResponse.json(
        { success: false, error: 'Toewijzing niet gevonden' },
        { status: 404 }
      );
    }

    // Only from the person the planner saw on it (lib/toewijzingStand.ts).
    const veranderd = andersDanGetoond(assignment, body.was_person_id);
    if (veranderd) return veranderd;

    // Of somebody who does not take part that day it is an ordinary change, whatever was sent (2.104.0).
    const vertrokken = doetDanNietMee(periodId, assignment.slot_id, assignment.person_id);
    const keuze: OvernameKeuze | null = !definitief ? null : vertrokken ? 'GEWOON' : ((body.keuze as OvernameKeuze | undefined) ?? null);
    const reden: string | null =
      (reason as string | undefined)?.trim() || (definitief && vertrokken ? REDEN_VERTREK : isAfspraak(keuze) ? KEUZE_LABEL[keuze] : null);

    // Same rule as plain delete: a published roster is what staff already
    // see, so an unexplained change to it isn't acceptable.
    if (period.status === 'GEPUBLICEERD' && !reden) {
      return NextResponse.json(
        { success: false, error: 'Een reden is verplicht bij het wijzigen van een gepubliceerd rooster' },
        { status: 400 }
      );
    }

    if (newPersonId === assignment.person_id) {
      return NextResponse.json({
        success: true,
        data: { assignment, message: 'Toewijzing ongewijzigd' },
      });
    }

    const newPerson = db
      .prepare('SELECT id, codenaam FROM dienstrooster_person WHERE id = ?')
      .get(newPersonId) as { id: string; codenaam: string } | undefined;

    if (!newPerson) {
      return NextResponse.json(
        { success: false, error: 'Persoon niet gevonden' },
        { status: 404 }
      );
    }

    // Same rule as manual-assign - see isEligibleForPeriod.
    if (!isEligibleForPeriod(periodId, newPersonId as string)) {
      return NextResponse.json(
        { success: false, error: 'Deze persoon is in deze periode geen actief lid van de pool' },
        { status: 400 }
      );
    }

    const oldPerson = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(assignment.person_id) as { codenaam: string } | undefined;

    // Not a hard block - a swap is a deliberate planner exception, made in
    // consultation with the person taking the shift, so this must never
    // stand in the way of it, even a day the person explicitly blocked.
    // Surfaced as a warning instead, so the planner knowingly overrides it.
    const blocked = db
      .prepare(
        `SELECT source FROM dienstrooster_availability
         WHERE person_id = ? AND slot_id = ? AND blocking_level = 'ABSOLUUT'`
      )
      .get(newPersonId, assignment.slot_id) as { source: string } | undefined;

    // An ABSOLUUT block on this exact slot outranks a window conflict
    // derived from other slots - matches the category priority in
    // lib/rosterGaps.ts.
    const slot = db
      .prepare(
        `SELECT s.datum, s.iso_jaar, s.iso_week, st.teller
         FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.id = ?`
      )
      .get(assignment.slot_id) as { datum: string; iso_jaar: number; iso_week: number; teller: string };
    const buitenLidmaatschap = notMemberOnSlotDate(periodId, newPersonId as string, slot.datum);
    if (buitenLidmaatschap) {
      return NextResponse.json({ success: false, error: buitenLidmaatschap }, { status: 400 });
    }
    const config = resolveRulesetConfig(period);
    const windowWeeks = resolveWindowWeeks(config);
    const windowConflict =
      !blocked &&
      personWouldViolateWindowRule(
        periodId,
        newPersonId as string,
        slot.datum,
        slot.teller,
        windowWeeks,
        assignment.slot_id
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

    const newAssignmentId = uuid();

    // Open swap requests about a dienst that changed hands can never be approved: withdrawn, both sides told.
    const swapMeldingen: Array<{ send: () => void }> = [];
    let gevolg: WisselGevolg | null = null;
    const run = db.transaction(() => {
      db.prepare(
        `INSERT INTO dienstrooster_assignment_edit
         (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        assignmentId,
        periodId,
        assignment.person_id,
        assignment.slot_id,
        'HANDMATIG_VERWIJDEREN',
        reden,
        actorId,
        now,
        1
      );

      db.prepare('DELETE FROM dienstrooster_assignment WHERE id = ?').run(assignmentId);

      db.prepare(
        `INSERT INTO dienstrooster_assignment
         (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(newAssignmentId, periodId, newPersonId, assignment.slot_id, 'MANUAL', 1, now);

      db.prepare(
        `INSERT INTO dienstrooster_assignment_edit
         (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        newAssignmentId,
        periodId,
        newPersonId,
        assignment.slot_id,
        'HANDMATIG_TOEWIJZEN',
        reden,
        actorId,
        now,
        1
      );

      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        actorId,
        'assignment',
        newAssignmentId,
        'UPDATE',
        JSON.stringify(assignment),
        JSON.stringify({
          id: newAssignmentId,
          person_id: newPersonId,
          slot_id: assignment.slot_id,
          override: warning ? { code: warning.code } : null,
          keuze,
        }),
        now
      );

      // What it means for the saldo of the two (docs/overname-plan.md).
      gevolg = verwerkWissel({ periodId, slotId: assignment.slot_id, vanId: assignment.person_id, naarId: newPersonId, keuze, actorId, now });

      // Undoing this means swapping newAssignmentId back to the person who
      // had it before - the staleness check in undo-last/route.ts refuses
      // unless newAssignmentId still holds newPersonId, exactly the state
      // this reassign just produced.
      setPendingUndo({
        scope: 'PERIOD_ASSIGNMENT',
        scopeId: periodId,
        actionType: 'REASSIGN',
        payload: {
          assignment_id: newAssignmentId,
          slot_id: assignment.slot_id,
          current_person_id: newPersonId,
          previous_person_id: assignment.person_id,
          // The new row is MANUAL; undo gives the old one's source back, or
          // a solver's dienst stayed fixed through the next generation.
          previous_bron: assignment.bron,
          overname_id: gevolg.id,
        },
        label: `${oldPerson?.codenaam ?? 'iemand'} → ${newPerson.codenaam} gewisseld op ${assignmentSlotLabel(slot.datum, slot.teller)}`,
        actorId,
        // Which heading its "ongedaan maken" belongs under (lib/pendingUndo.ts).
        onderdeel: parseOnderdeel(body.onderdeel),
      });
      swapMeldingen.push(...closeSwapsAfterRosterChange(periodId, new Date().toISOString()).meldingen);
    });

    run();
    swapMeldingen.forEach((m) => m.send());
    const uitkomst = gevolg as WisselGevolg | null;
    if (definitief) {
      const extraNaar =
        vertrokken && uitkomst?.soort === 'GEWOON' && !volgendeHeeftRooster(periodId) && krijgtMinder(periodId, newPersonId, slot.teller as Teller, true)
          ? vertrokkenVoorJou(slot.teller as Teller)
          : null;
      const wachtte = wachtendeBerichten(assignment.slot_id);
      meldWijziging({ periodId, slotId: assignment.slot_id, vanId: assignment.person_id, naarId: newPersonId, keuze: uitkomst?.soort === 'TERUG' ? null : keuze, kwijt: uitkomst?.kwijt, extraNaar });
      bewaarBerichten(periodId, assignment.slot_id, wachtte);
    }

    // Prepared for when there's a way to reach the participant outside the
    // app - see lib/notifications.ts. A no-op today (NOTIFICATIONS_ENABLED
    // is off by default), never allowed to affect whether the swap itself
    // succeeded.
    if (warning) {
      queueBlockOverriddenNotification({
        personId: newPersonId as string,
        codenaam: newPerson.codenaam,
        periodId,
        periodeNaam: period.naam,
        details: `Dienst op ${slot.datum}`,
        reden: (reason as string | undefined) || OVERRIDE_REDEN_FALLBACK[warning.code],
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        assignment_id: newAssignmentId,
        message: 'Toewijzing gewisseld',
        warning,
        // 2.7.0: whether the swap puts either of the two outside their own range (warned, never refused).
        // An agreement settles that (2.30.0): then it says what was agreed instead.
        bereik_waarschuwing: isAfspraak(uitkomst?.soort) ? null : bereikNaWissel(periodId, slot.teller as Teller, newPersonId as string, vertrokken ? null : assignment.person_id),
        afspraak: uitkomst?.tekst ?? null,
      },
    });
  } catch (error) {
    return internalErrorResponse('assignment-reassign', error);
  }
}
