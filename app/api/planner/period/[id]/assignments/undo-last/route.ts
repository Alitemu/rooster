/**
 * POST /api/planner/period/[id]/assignments/undo-last
 *
 * Reverses the single most recent manual assign/reassign/remove recorded
 * for this period by lib/pendingUndo.ts - see that module's docstring for
 * why this reads from its own table rather than the audit log.
 *
 * Every branch below re-checks that the slot is still in exactly the state
 * the original action left it in before touching anything - that's what
 * makes this safe to call from a stale page (a different tab, a planner
 * who stepped away and came back, or another planner entirely): if the
 * slot has moved on since (regenerated, reassigned again, filled by
 * someone else), undo is refused with a clear reason instead of silently
 * overwriting whatever is there now.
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
import { getPendingUndo, clearPendingUndo } from '@/lib/pendingUndo';
import type { ApiErrorResponse, ApiSuccessResponse } from '@/types';
import { isDefinitiefRooster } from '@/lib/overname';
import { vergeetWissel } from '@/lib/overnameBoeking';
import { maakBerichtenOngedaan, meldWijziging } from '@/lib/wijzigingMelding';

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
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
      const response: ApiErrorResponse = { success: false, error: { code: 'GENERATION_RUNNING', message: GENERATION_RUNNING_MESSAGE } };
      return NextResponse.json(response, { status: 409 });
    }
    const body = await parseJsonBody<{ reason?: unknown }>(request);
    const reasonField = optionalText(body.reason);
    if (!reasonField.ok) {
      return NextResponse.json({ success: false, error: 'De reden moet tekst zijn' }, { status: 400 });
    }
    const reason = reasonField.value?.trim() || null;
    const now = new Date().toISOString();

    const pending = getPendingUndo(periodId);
    if (!pending || pending.scope !== 'PERIOD_ASSIGNMENT') {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'NOTHING_TO_UNDO', message: 'Ongedaan maken kan alleen direct na de wijziging. Pas het zo nodig met de hand aan.' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    const period = db
      .prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as { status: string } | undefined;
    if (!period) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'PERIOD_NOT_FOUND', message: 'Periode niet gevonden' },
      };
      return NextResponse.json(response, { status: 404 });
    }

    // Same disclosure rule as manual-assign/reassign/delete themselves - an
    // unexplained change to a published roster isn't acceptable, and
    // undoing one is still a change to it.
    if (period.status === 'GEPUBLICEERD' && !reason) {
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'REASON_REQUIRED', message: 'Een reden is verplicht bij het wijzigen van een gepubliceerd rooster' },
      };
      return NextResponse.json(response, { status: 400 });
    }

    const payload = JSON.parse(pending.payload_json) as Record<string, string> & { berichten?: Parameters<typeof maakBerichtenOngedaan>[1] };
    const staleResponse: ApiErrorResponse = {
      success: false,
      error: {
        code: 'UNDO_STALE',
        message: 'Deze wijziging kan niet meer ongedaan gemaakt worden, omdat er intussen iets anders met deze dienst is gebeurd.',
      },
    };

    const applied = db.transaction((): boolean => {
      if (pending.action_type === 'ASSIGN') {
        const current = db
          .prepare('SELECT id, person_id FROM dienstrooster_assignment WHERE id = ? AND schedule_version_id = ?')
          .get(payload.assignment_id, periodId) as { id: string; person_id: string } | undefined;
        if (!current || current.person_id !== payload.person_id) return false;

        db.prepare('DELETE FROM dienstrooster_assignment WHERE id = ?').run(payload.assignment_id);
        db.prepare(
          `INSERT INTO dienstrooster_assignment_edit
             (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), payload.assignment_id, periodId, payload.person_id, payload.slot_id, 'HANDMATIG_VERWIJDEREN', reason, actorId, now, 1);
        db.prepare(
          `INSERT INTO dienstrooster_audit_log
             (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), actorId, 'assignment', payload.assignment_id, 'DELETE', JSON.stringify(current), null, now);
        return true;
      }

      if (pending.action_type === 'REASSIGN') {
        const current = db
          .prepare('SELECT id, person_id, slot_id, row_version FROM dienstrooster_assignment WHERE id = ? AND schedule_version_id = ?')
          .get(payload.assignment_id, periodId) as
          | { id: string; person_id: string; slot_id: string; row_version: number }
          | undefined;
        if (!current || current.person_id !== payload.current_person_id) return false;

        // The source too: a reassigned solver's dienst back as the solver's,
        // not as filled in by hand (the full audit, 0.86.0). An undo saved
        // before then has none and keeps the row's.
        db.prepare('UPDATE dienstrooster_assignment SET person_id = ?, bron = COALESCE(?, bron), row_version = row_version + 1 WHERE id = ?').run(
          payload.previous_person_id,
          payload.previous_bron ?? null,
          payload.assignment_id
        );
        db.prepare(
          `INSERT INTO dienstrooster_assignment_edit
             (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), payload.assignment_id, periodId, payload.previous_person_id, payload.slot_id, 'HANDMATIG_TOEWIJZEN', reason, actorId, now, 1);
        db.prepare(
          `INSERT INTO dienstrooster_audit_log
             (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          uuid(),
          actorId,
          'assignment',
          payload.assignment_id,
          'UPDATE',
          JSON.stringify(current),
          JSON.stringify({ id: payload.assignment_id, person_id: payload.previous_person_id, slot_id: payload.slot_id }),
          now
        );
        return true;
      }

      // REMOVE
      const stillEmpty = db
        .prepare('SELECT 1 FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?')
        .get(periodId, payload.slot_id);
      if (stillEmpty) return false;

      const newAssignmentId = uuid();
      db.prepare(
        `INSERT INTO dienstrooster_assignment
           (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(newAssignmentId, periodId, payload.person_id, payload.slot_id, payload.bron, 1, now);
      db.prepare(
        `INSERT INTO dienstrooster_assignment_edit
           (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(uuid(), newAssignmentId, periodId, payload.person_id, payload.slot_id, 'HANDMATIG_TOEWIJZEN', reason, actorId, now, 1);
      db.prepare(
        `INSERT INTO dienstrooster_audit_log
           (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        actorId,
        'assignment',
        newAssignmentId,
        'CREATE',
        null,
        JSON.stringify({ id: newAssignmentId, person_id: payload.person_id, slot_id: payload.slot_id }),
        now
      );
      return true;
    })();

    if (!applied) {
      clearPendingUndo(periodId);
      return NextResponse.json(staleResponse, { status: 409 });
    }

    clearPendingUndo(periodId);
    // What the change meant for the saldo goes with it, and so do its messages (lib/wijzigingMelding.ts).
    vergeetWissel(payload.overname_id);
    if (isDefinitiefRooster(periodId) && !maakBerichtenOngedaan(payload.slot_id, payload.berichten)) {
      const vanId = pending.action_type === 'REASSIGN' ? payload.current_person_id : pending.action_type === 'ASSIGN' ? payload.person_id : null;
      const naarId = pending.action_type === 'REASSIGN' ? payload.previous_person_id : pending.action_type === 'REMOVE' ? payload.person_id : null;
      meldWijziging({ periodId, slotId: payload.slot_id, vanId, naarId, keuze: null });
    }

    // An undo can move a dienst to someone else again: open swap requests about it can never be approved.
    db.transaction(() => closeSwapsAfterRosterChange(periodId, now))().meldingen.forEach((m) => m.send());

    const response: ApiSuccessResponse<{ undone: true; label: string }> = {
      success: true,
      data: { undone: true, label: pending.label },
    };
    return NextResponse.json(response);
  } catch (error) {
    return internalErrorResponse('assignments-undo-last', error);
  }
}
