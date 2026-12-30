/**
 * POST /api/person/[id]/swap-requests/[swap-id]/approve
 *
 * Approve a swap request.
 * Swaps assignments between two people.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { LIVE_SWAP_REQUEST_SQL } from '@/lib/periodAccess';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, personAccessDenial, requirePlannerAccess } from '@/lib/auth-context';
import { writeOnBehalfAuditLog } from '@/lib/auditLog';
import { aiosPersonDenial } from '@/lib/aiosPeriod';
import { internalErrorResponse } from '@/lib/api-errors';
import { renderNotificationTemplate, insertNotification } from '@/lib/notifications';
import { formatSwapDate, swapMailDetails } from '@/lib/swapMailDetails';
import { naamInMail } from '@/lib/verzendlijst';
import { mailMelding, SWAP_APPROVED_COLLEAGUE_TEMPLATE } from '@/lib/meldingMail';
import { closeLapsedSwaps } from '@/lib/swapLifecycle';
import { checkSwapAllowed } from '@/lib/swapEligibility';
import { swapMembershipProblem } from '@/lib/membershipWindow';
import { swapStatusLabel } from '@/lib/statusLabels';

const TELLER_LABELS: Record<string, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};

class SwapAlreadyHandledError extends Error {}

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string; 'swap-id': string }> }
) {
  const params = await props.params;
  try {
    const personId = params.id;

    const auth = getAuthContextFromRequest(request);
    const denied = personAccessDenial(auth, personId) ?? aiosPersonDenial(personId);
    if (denied) return denied;

    const swapId = params['swap-id'];
    const now = new Date().toISOString();

    // Verify swap request exists and person is respondent
    const swapRequest = db
      .prepare(LIVE_SWAP_REQUEST_SQL)
      .get(swapId) as any;

    if (!swapRequest) {
      return NextResponse.json(
        { success: false, error: 'Ruilverzoek niet gevonden' },
        { status: 404 }
      );
    }

    if (swapRequest.respondent_person_id !== personId) {
      return NextResponse.json(
        { success: false, error: 'Je bent niet degene aan wie dit ruilverzoek is gericht' },
        { status: 403 }
      );
    }

    if (swapRequest.status !== 'PENDING') {
      return NextResponse.json(
        { success: false, error: `Kan een verzoek met status "${swapStatusLabel(swapRequest.status)}" niet goedkeuren` },
        { status: 400 }
      );
    }

    // Get current assignments
    const requesterAssignment = db
      .prepare(
        `SELECT * FROM dienstrooster_assignment
         WHERE schedule_version_id = ? AND slot_id = ?`
      )
      .get(swapRequest.periode_id, swapRequest.aangeboden_slot_id) as any;

    const respondentAssignment = db
      .prepare(
        `SELECT * FROM dienstrooster_assignment
         WHERE schedule_version_id = ? AND slot_id = ?`
      )
      .get(swapRequest.periode_id, swapRequest.gevraagde_slot_id) as any;

    if (!requesterAssignment || !respondentAssignment) {
      return NextResponse.json(
        { success: false, error: 'Een of beide toewijzingen niet gevonden' },
        { status: 400 }
      );
    }

    // Both shifts must still be held by the two people this request is
    // about. Nothing stops a second swap, or a planner correction, from
    // moving one of them in the meantime - and approving anyway would swap
    // whoever holds the slot *now*, taking a shift off someone who was
    // never asked and giving them one they never agreed to.
    if (
      requesterAssignment.person_id !== swapRequest.aanvrager_person_id ||
      respondentAssignment.person_id !== swapRequest.respondent_person_id
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Deze diensten zijn sinds dit verzoek van eigenaar gewisseld, dus het kan niet meer worden goedgekeurd',
        },
        { status: 409 }
      );
    }

    const offeredSlotForCheck = db
      .prepare('SELECT datum FROM dienstrooster_shift_slot WHERE id = ?')
      .get(swapRequest.aangeboden_slot_id) as { datum: string } | undefined;
    const requestedSlotForCheck = db
      .prepare('SELECT datum FROM dienstrooster_shift_slot WHERE id = ?')
      .get(swapRequest.gevraagde_slot_id) as { datum: string } | undefined;
    const period = db
      .prepare('SELECT status, pool_id, definitief_op FROM dienstrooster_schedule_period WHERE id = ?')
      .get(swapRequest.periode_id) as { status: string; pool_id: string; definitief_op: string | null } | undefined;

    // Re-checked here, not just at creation: a request can sit PENDING
    // while the planner reopens/regenerates the period, or simply until
    // one of the two shifts has already been worked.
    const eligibility = checkSwapAllowed({
      periodStatus: period?.status ?? '',
      definitiefOp: period?.definitief_op,
      slotDates: [offeredSlotForCheck?.datum, requestedSlotForCheck?.datum],
    });
    if (!eligibility.allowed) {
      return NextResponse.json({ success: false, error: eligibility.message }, { status: 403 });
    }
    // The planner may have changed Geldig vanaf/tot while the request waited.
    if (
      period &&
      swapMembershipProblem(
        period.pool_id,
        swapRequest.aanvrager_person_id,
        swapRequest.respondent_person_id,
        offeredSlotForCheck?.datum ?? '',
        requestedSlotForCheck?.datum ?? ''
      )
    ) {
      return NextResponse.json(
        { success: false, error: 'Deze ruil kan niet meer. Een van jullie doet op die dag niet mee in het rooster.' },
        { status: 409 }
      );
    }

    // Notify requester that swap was approved
    const aanvrager = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(swapRequest.aanvrager_person_id) as { codenaam: string } | undefined;
    const offeredSlot = db
      .prepare(
        `SELECT s.datum, st.teller FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.id = ?`
      )
      .get(swapRequest.aangeboden_slot_id) as { datum: string; teller: string } | undefined;
    const requestedSlot = db
      .prepare(
        `SELECT s.datum, st.teller FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.id = ?`
      )
      .get(swapRequest.gevraagde_slot_id) as { datum: string; teller: string } | undefined;

    const details = `Jouw ${TELLER_LABELS[offeredSlot?.teller ?? ''] ?? offeredSlot?.teller} op ${offeredSlot ? formatSwapDate(offeredSlot.datum) : ''} is geruild tegen de ${TELLER_LABELS[requestedSlot?.teller ?? ''] ?? requestedSlot?.teller} op ${requestedSlot ? formatSwapDate(requestedSlot.datum) : ''}.`;

    const placeholders = {
      codenaam: aanvrager?.codenaam ?? '',
      uitkomst: 'goedgekeurd',
      details,
    };
    const rendered = renderNotificationTemplate('SWAP_RESULT', {
      ...placeholders,
      link: '',
    });
    // Swapping the two assignments, updating the request status, and
    // logging the notification/audit trail must all succeed together - a
    // crash partway through (e.g. after the first assignment UPDATE but
    // before the second) would otherwise leave the respondent holding both
    // shifts and the requester holding neither, with the request still
    // PENDING and no audit trail of what happened.
    const lapsed: Array<{ send: () => void }> = [];
    let eigenIngetrokken = 0;
    let afgesloten: Array<{ id: string; status: string }> = [];
    const approveTx = db.transaction(() => {
      db.prepare(
        'UPDATE dienstrooster_assignment SET person_id = ?, bron = ? WHERE id = ?'
      ).run(respondentAssignment.person_id, 'MANUAL', requesterAssignment.id);

      db.prepare(
        'UPDATE dienstrooster_assignment SET person_id = ?, bron = ? WHERE id = ?'
      ).run(requesterAssignment.person_id, 'MANUAL', respondentAssignment.id);

      // In the wijzigingsgeschiedenis, as the AIOS's swaps are (1.1.5): a swap changed the roster without a trace
      // there, so the download showed only the planner's own changes. One row per shift that changed hands, by the
      // colleague who approved it.
      const ruilRegel = db.prepare(
        `INSERT INTO dienstrooster_assignment_edit
           (id, toewijzing_id, periode_id, person_id, slot_id, edit_type, oorspronkelijke_person_id, reden, bewerkt_door_person_id, aangemaakt_op, row_version)
         VALUES (?, ?, ?, ?, ?, 'RUIL', ?, ?, ?, ?, 1)`
      );
      const collega = db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(respondentAssignment.person_id) as { codenaam: string } | undefined;
      const ruilReden = `ruil tussen ${aanvrager?.codenaam ?? ''} en ${collega?.codenaam ?? ''}`;
      ruilRegel.run(uuid(), requesterAssignment.id, swapRequest.periode_id, respondentAssignment.person_id, requesterAssignment.slot_id, requesterAssignment.person_id, ruilReden, personId, now);
      ruilRegel.run(uuid(), respondentAssignment.id, swapRequest.periode_id, requesterAssignment.person_id, respondentAssignment.slot_id, respondentAssignment.person_id, ruilReden, personId, now);

      // WHERE status='PENDING' makes this the actual guard against a
      // double-approve race, not just the earlier SELECT-based check
      // (harmless today under single-threaded, no-await execution, but a
      // latent gap if this ever runs with multiple workers).
      const swapUpdate = db.prepare(
        `UPDATE dienstrooster_swap_request
         SET status = ?, beantwoord_op = ?, afgehandeld_door_person_id = ?
         WHERE id = ? AND status = 'PENDING'`
      ).run('GOEDGEKEURD', now, personId, swapId);

      if (swapUpdate.changes === 0) {
        throw new SwapAlreadyHandledError();
      }

      if (rendered) {
        insertNotification({
          personId: swapRequest.aanvrager_person_id,
          periodId: swapRequest.periode_id,
          type: 'RUIL_GOEDGEKEURD',
          onderwerp: rendered.onderwerp,
          inhoud: rendered.inhoud,
        });
      }
      // The colleague answered: the notice about the request is read, whatever the button in the notices says.
      if (swapRequest.melding_id) {
        db.prepare('UPDATE dienstrooster_notification SET gelezen = 1 WHERE id = ?').run(swapRequest.melding_id);
      }

      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        personId,
        'swap_request',
        swapId,
        'APPROVE',
        JSON.stringify({ status: 'PENDING' }),
        JSON.stringify({ status: 'GOEDGEKEURD' }),
        now
      );

      // Other open requests for either of these two shifts can never be
      // approved now: close them and tell those involved.
      const closed = closeLapsedSwaps(swapRequest, now);
      lapsed.push(...closed.meldingen);
      eigenIngetrokken = closed.eigenIngetrokken;
      afgesloten = closed.afgesloten;
    });
    approveTx();
    lapsed.forEach((m) => m.send());

    // Also by mail - see the same call in ../../route.ts.
    const collega = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(swapRequest.respondent_person_id) as { codenaam: string } | undefined;
    // To the roster office first, with the two who swapped and the Planner in the CC: the two mails below say whether
    // that one left (2.103.0, lib/meldingMail.ts doorgegevenZin).
    const doorgegeven = mailMelding({ doorgeven: true, soort: 'RUIL_DOORGEVEN', swapId, periodId: swapRequest.periode_id });
    void doorgegeven.then(() => mailMelding({
      swapId,
      personId: swapRequest.aanvrager_person_id,
      periodId: swapRequest.periode_id,
      template: { sleutel: 'SWAP_RESULT' },
      placeholders: {
        ...placeholders,
        details: swapMailDetails({
          lezer: 'aanvrager',
          // Only in a mail: names marked for the flow (2.12.0, lib/verzendlijst.ts naamInMail).
          aanvrager: naamInMail(aanvrager?.codenaam ?? ''),
          collega: collega?.codenaam ? naamInMail(collega.codenaam) : 'je collega',
          aangeboden: offeredSlot ?? { datum: '', teller: '' },
          gevraagd: requestedSlot ?? { datum: '', teller: '' },
          // The swap went through: both named, so it can be passed on.
          goedgekeurd: true,
        }) + ingetrokkenRegel(eigenIngetrokken),
      },
      anderen: [collega?.codenaam ?? ''],
      soort: 'RUIL_UITKOMST',
      linkIntro: 'Bekijk je rooster via je persoonlijke link:',
    }));
    // The colleague who approved gets a confirmation as well.
    void doorgegeven.then(() => mailMelding({
      swapId,
      personId: swapRequest.respondent_person_id,
      periodId: swapRequest.periode_id,
      template: SWAP_APPROVED_COLLEAGUE_TEMPLATE,
      placeholders: {
        codenaam: collega?.codenaam ?? '',
        aanvrager: aanvrager?.codenaam ?? '',
        details: swapMailDetails({
          lezer: 'collega',
          aanvrager: naamInMail(aanvrager?.codenaam ?? ''),
          collega: naamInMail(collega?.codenaam ?? ''),
          aangeboden: offeredSlot ?? { datum: '', teller: '' },
          gevraagd: requestedSlot ?? { datum: '', teller: '' },
          goedgekeurd: true,
        }),
      },
      anderen: [aanvrager?.codenaam ?? ''],
      soort: 'RUIL_UITKOMST',
      linkIntro: 'Bekijk je rooster via je persoonlijke link:',
    }));

    writeOnBehalfAuditLog(requirePlannerAccess(auth) ? auth!.userId : null, personId, { wijziging: 'ruil goedgekeurd door planner' });
    return NextResponse.json({
      success: true,
      data: {
        swap_request_id: swapId,
        status: 'GOEDGEKEURD',
        message: 'Ruil goedgekeurd en diensten geruild',
        // Other requests this approval closed, so the approver's list shows
        // them as they now are instead of "in behandeling".
        afgesloten,
      },
    });
  } catch (error) {
    if (error instanceof SwapAlreadyHandledError) {
      return NextResponse.json(
        { success: false, error: 'Dit ruilverzoek is inmiddels al afgehandeld' },
        { status: 409 }
      );
    }
    return internalErrorResponse('swap-approve', error);
  }
}

/** Tells the requester their other offers of the same swap were withdrawn for them. */
function ingetrokkenRegel(aantal: number): string {
  if (aantal === 0) return '';
  return aantal === 1
    ? '\n\nJe andere ruilverzoek is ingetrokken. Die collega heeft daar bericht van gekregen.'
    : `\n\nJe ${aantal} andere ruilverzoeken zijn ingetrokken. Die collega's hebben daar bericht van gekregen.`;
}
