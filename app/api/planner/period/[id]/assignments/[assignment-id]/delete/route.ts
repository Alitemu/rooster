/**
 * DELETE /api/planner/period/[id]/assignments/[assignment-id]
 *
 * Remove an assignment (undo).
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
import { setPendingUndo, assignmentSlotLabel } from '@/lib/pendingUndo';
import { periodStatusLabel } from '@/lib/statusLabels';
import { andersDanGetoond } from '@/lib/toewijzingStand';
import { isDefinitiefRooster } from '@/lib/overname';
import { verwerkWissel, type WisselGevolg } from '@/lib/overnameBoeking';
import { bewaarBerichten, meldWijziging } from '@/lib/wijzigingMelding';
import { wachtendeBerichten } from '@/lib/meldingMail';

export async function DELETE(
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
    const { reason } = body;
    const now = new Date().toISOString();
    if (!optionalText(reason).ok) {
      return NextResponse.json({ success: false, error: 'De reden moet tekst zijn' }, { status: 400 });
    }

    // Verify period exists
    const period = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as any;

    if (!period) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }

    // Same whitelist as manual-assign/reassign - CONCEPT excluded (no
    // slots yet), OPEN/GESLOTEN included so a manual pre-fill can still be
    // undone before the solver ever runs.
    if (!['OPEN', 'GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'].includes(period.status)) {
      return NextResponse.json(
        { success: false, error: `Toewijzingen aanpassen kan niet in status "${periodStatusLabel(period.status)}"` },
        { status: 400 }
      );
    }

    // Verify assignment exists and belongs to this period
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

    const removedPerson = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(assignment.person_id) as { codenaam: string } | undefined;
    const removedSlot = db
      .prepare(
        `SELECT s.datum, st.teller
         FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.id = ?`
      )
      .get(assignment.slot_id) as { datum: string; teller: string } | undefined;

    // Solver-produced assignments are removable too. A ward has to be able
    // to take someone off a shift they were scheduled for - illness, a swap
    // agreed outside the app, a mistake spotted late - and refusing that
    // for SOLVER rows left no way to do it at all. Protecting them was also
    // inconsistent: regenerating already deletes every SOLVER row wholesale.
    // Every removal is recorded in dienstrooster_assignment_edit below, so
    // the change stays auditable.
    if (period.status === 'GEPUBLICEERD' && !reason) {
      return NextResponse.json(
        {
          success: false,
          error: 'Een reden is verplicht bij het wijzigen van een gepubliceerd rooster',
        },
        { status: 400 }
      );
    }

    // A crash between these three writes would leave the audit trail
    // inconsistent with what actually happened (e.g. an edit-log row
    // claiming a removal that never took effect) - wrap them as one unit,
    // matching how reassign/route.ts already handles its analogous
    // multi-step edit.
    const swapMeldingen: Array<{ send: () => void }> = [];
    let gevolg: WisselGevolg | null = null;
    db.transaction(() => {
      // Log edit entry before deletion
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
        reason || null,
        actorId,
        now,
        1
      );

      // Delete assignment
      db.prepare('DELETE FROM dienstrooster_assignment WHERE id = ?').run(assignmentId);

      // Log audit entry
      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        actorId,
        'assignment',
        assignmentId,
        'DELETE',
        JSON.stringify(assignment),
        null,
        now
      );
      // Who had it stays known: the one who gets it next may take it over from them (lib/overname.ts).
      gevolg = verwerkWissel({ periodId, slotId: assignment.slot_id, vanId: assignment.person_id, naarId: null, keuze: null, actorId, now });

      // Undoing this means re-creating an assignment for this exact
      // person/slot - the staleness check in undo-last/route.ts refuses
      // unless the slot is still empty, exactly the state this delete just
      // produced.
      if (removedPerson && removedSlot) {
        setPendingUndo({
          scope: 'PERIOD_ASSIGNMENT',
          scopeId: periodId,
          actionType: 'REMOVE',
          payload: { slot_id: assignment.slot_id, person_id: assignment.person_id, bron: assignment.bron, overname_id: gevolg.id },
          label: `${removedPerson.codenaam} verwijderd van ${assignmentSlotLabel(removedSlot.datum, removedSlot.teller)}`,
          actorId,
        });
      }
      swapMeldingen.push(...closeSwapsAfterRosterChange(periodId, now).meldingen);
    })();
    swapMeldingen.forEach((m) => m.send());
    if (isDefinitiefRooster(periodId)) {
      const wachtte = wachtendeBerichten(assignment.slot_id);
      meldWijziging({ periodId, slotId: assignment.slot_id, vanId: assignment.person_id, naarId: null, keuze: null, wacht: (gevolg as WisselGevolg | null)?.wacht });
      bewaarBerichten(periodId, assignment.slot_id, wachtte);
    }

    return NextResponse.json({
      success: true,
      data: {
        assignment_id: assignmentId,
        message: 'Toewijzing verwijderd',
        afspraak: (gevolg as WisselGevolg | null)?.tekst ?? null,
      },
    });
  } catch (error) {
    return internalErrorResponse('assignment-delete', error);
  }
}
