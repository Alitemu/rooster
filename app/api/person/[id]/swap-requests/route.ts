/**
 * GET|POST /api/person/[id]/swap-requests
 *
 * GET: List swap requests for person (as requester or respondent)
 * POST: Create new swap request
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, personAccessDenial, requirePlannerAccess } from '@/lib/auth-context';
import { writeOnBehalfAuditLog } from '@/lib/auditLog';
import { aiosPersonDenial } from '@/lib/aiosPeriod';
import { internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { renderNotificationTemplate, insertNotification } from '@/lib/notifications';
import { ruilverzoekDetails, swapMailDetails } from '@/lib/swapMailDetails';
import { mailMelding, queuedMailCount, SWAP_REQUESTED_MAIL_TEMPLATE, SWAP_SUBMITTED_TEMPLATE } from '@/lib/meldingMail';
import { verzendlijstMailConfigured } from '@/lib/verzendlijstMail';
import { getMailFailure } from '@/lib/appSettings';
import { checkSwapAllowed } from '@/lib/swapEligibility';
import { optionalFreeText } from '@/lib/freeText';
import { swapWindowConflicts } from '@/lib/swapWindowRule';
import { swapQuotaReached, RUILVERZOEK_LIMIET_MELDING } from '@/lib/swapQuota';
import { swapMembershipProblem } from '@/lib/membershipWindow';

/**
 * The requester learns who the colleague is once the swap is approved
 * (2.27.0): the dialog shows what each colleague marked for a day without a
 * name (lib/swapCandidates.ts), and one request would otherwise give the
 * name with it. The colleague does see who asks.
 */
function zonderCollega(row: any, lezerId: string): any {
  if (row.aanvrager_person_id !== lezerId || row.status === 'GOEDGEKEURD') return row;
  return { ...row, respondent_person_id: null, respondent_codenaam: null };
}

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const personId = params.id;

    const auth = getAuthContextFromRequest(request);
    const denied = personAccessDenial(auth, personId) ?? aiosPersonDenial(personId);
    if (denied) return denied;

    // Same guard the sibling person routes (notifications, absences,
    // part-time patterns) already apply. An unknown id came back as an
    // empty list with success:true, which reads as "this person has no
    // swap requests" rather than "no such person".
    if (!db.prepare('SELECT 1 FROM dienstrooster_person WHERE id = ?').get(personId)) {
      return NextResponse.json(
        { success: false, error: { code: 'PERSON_NOT_FOUND', message: 'Persoon niet gevonden' } },
        { status: 404 }
      );
    }

    const searchParams = request.nextUrl.searchParams;
    const periodId = searchParams.get('period_id');
    const status = searchParams.get('status');

    // Build query
    let query = `
      SELECT
        sr.id, sr.periode_id, sr.status, sr.aangemaakt_op, sr.beantwoord_op, sr.opmerkingen, sr.reden_afwijzing,
        sr.laatste_herinnering_op, sr.laatste_herinnering_door,
        sr.aanvrager_person_id, ap.codenaam as aanvrager_codenaam,
        sr.respondent_person_id, rp.codenaam as respondent_codenaam,
        sr.aangeboden_slot_id, sr.gevraagde_slot_id,
        aos.datum as aangeboden_datum, ast.teller as aangeboden_type,
        gvs.datum as gevraagde_datum, gst.teller as gevraagde_type
      FROM dienstrooster_swap_request sr
      JOIN dienstrooster_person ap ON sr.aanvrager_person_id = ap.id
      JOIN dienstrooster_person rp ON sr.respondent_person_id = rp.id
      JOIN dienstrooster_shift_slot aos ON sr.aangeboden_slot_id = aos.id
      JOIN dienstrooster_shift_type ast ON aos.shift_type_id = ast.id
      JOIN dienstrooster_shift_slot gvs ON sr.gevraagde_slot_id = gvs.id
      JOIN dienstrooster_shift_type gst ON gvs.shift_type_id = gst.id
      JOIN dienstrooster_schedule_period per ON per.id = sr.periode_id
      WHERE (sr.aanvrager_person_id = ? OR sr.respondent_person_id = ?)
        AND per.verwijderd_op IS NULL
    `;
    const params_list: any[] = [personId, personId];

    if (periodId) {
      query += ' AND sr.periode_id = ?';
      params_list.push(periodId);
    }

    if (status) {
      query += ' AND sr.status = ?';
      params_list.push(status);
    }

    query += ' ORDER BY sr.aangemaakt_op DESC';

    const rows = db.prepare(query).all(...params_list) as any[];

    // The colleague opened their requests: the notices about them count as
    // read. Until now only the button in the notices set it, so a request
    // answered or looked at long ago still showed "Nog niet gelezen" to the
    // planner.
    db.prepare(
      `UPDATE dienstrooster_notification SET gelezen = 1
       WHERE gelezen = 0 AND id IN (
         SELECT melding_id FROM dienstrooster_swap_request
         WHERE respondent_person_id = ? AND melding_id IS NOT NULL ${periodId ? 'AND periode_id = ?' : ''}
           AND periode_id IN (SELECT id FROM dienstrooster_schedule_period WHERE verwijderd_op IS NULL)
       )`
    ).run(...(periodId ? [personId, periodId] : [personId]));

    // For a request still waiting: would it leave either of them with two
    // shifts close together? Not a reason to refuse (their own call), but
    // both should see it before the swap happens - see lib/swapWindowRule.ts.
    const swapRequests = rows.map((volledig) => {
      const row = zonderCollega(volledig, personId);
      if (row.status !== 'PENDING') return { ...row, aanvrager_te_dichtbij: false, respondent_te_dichtbij: false };
      const conflicts = swapWindowConflicts({
        periodId: row.periode_id,
        requesterPersonId: volledig.aanvrager_person_id,
        respondentPersonId: volledig.respondent_person_id,
        offeredSlotId: row.aangeboden_slot_id,
        requestedSlotId: row.gevraagde_slot_id,
      });
      return {
        ...row,
        aanvrager_te_dichtbij: conflicts.requesterTooClose,
        respondent_te_dichtbij: conflicts.respondentTooClose,
      };
    });

    return NextResponse.json({
      success: true,
      data: { swap_requests: swapRequests },
    });
  } catch (error) {
    return internalErrorResponse('swap-requests-list', error);
  }
}

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const personId = params.id;

    const auth = getAuthContextFromRequest(request);
    const denied = personAccessDenial(auth, personId) ?? aiosPersonDenial(personId);
    if (denied) return denied;

    const body = await parseJsonBody(request);
    const { period_id, offered_slot_id, requested_slot_id } = body;
    const now = new Date().toISOString();

    const notesCheck = optionalFreeText(body.notes, 'De toelichting');
    if (!notesCheck.ok) {
      return NextResponse.json({ success: false, error: notesCheck.message }, { status: 400 });
    }
    const notes = notesCheck.value;

    if (
      typeof period_id !== 'string' ||
      typeof offered_slot_id !== 'string' ||
      typeof requested_slot_id !== 'string' ||
      !period_id ||
      !offered_slot_id ||
      !requested_slot_id
    ) {
      return NextResponse.json(
        { success: false, error: 'Verplichte velden ontbreken' },
        { status: 400 }
      );
    }

    // Verify requester has offered slot
    const requesterAssignment = db
      .prepare(
        `SELECT * FROM dienstrooster_assignment
         WHERE schedule_version_id = ? AND person_id = ? AND slot_id = ?`
      )
      .get(period_id, personId, offered_slot_id) as any;

    if (!requesterAssignment) {
      return NextResponse.json(
        { success: false, error: 'Je hebt de aangeboden dienst niet toegewezen gekregen' },
        { status: 400 }
      );
    }

    // Find who has the requested slot
    const respondentAssignment = db
      .prepare(
        `SELECT person_id FROM dienstrooster_assignment
         WHERE schedule_version_id = ? AND slot_id = ?`
      )
      .get(period_id, requested_slot_id) as any;

    if (!respondentAssignment) {
      return NextResponse.json(
        { success: false, error: 'De gevraagde dienst heeft geen toegewezen persoon' },
        { status: 400 }
      );
    }

    if (respondentAssignment.person_id === personId) {
      return NextResponse.json(
        { success: false, error: 'Je kunt niet met jezelf ruilen' },
        { status: 400 }
      );
    }

    const slotStmt = db.prepare(
      `SELECT s.datum, st.teller FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE s.id = ?`
    );
    const offeredSlot = slotStmt.get(offered_slot_id) as { datum: string; teller: string } | undefined;
    const requestedSlot = slotStmt.get(requested_slot_id) as { datum: string; teller: string } | undefined;

    // Only on a published roster, and only for shifts still ahead - see
    // lib/swapEligibility.ts for why both matter. Re-checked at approval
    // time too, since a period can move on while a request sits pending.
    // Not in the prullenbak: a period there is gone for its participants (audit 13).
    const period = db
      .prepare('SELECT status, pool_id, definitief_op FROM dienstrooster_schedule_period WHERE id = ? AND verwijderd_op IS NULL')
      .get(period_id as string) as { status: string; pool_id: string; definitief_op: string | null } | undefined;
    if (!period) {
      return NextResponse.json({ success: false, error: 'Periode niet gevonden' }, { status: 404 });
    }
    const eligibility = checkSwapAllowed({
      periodStatus: period.status,
      definitiefOp: period.definitief_op,
      slotDates: [offeredSlot?.datum, requestedSlot?.datum],
    });
    if (!eligibility.allowed) {
      return NextResponse.json({ success: false, error: eligibility.message }, { status: 403 });
    }

    // A swap trades one shift for an equivalent one - trading across
    // counters (e.g. an avonddienst for a weekenddienst) silently shifts
    // both people's per-counter fairness away from what the solver
    // computed, with nothing here to account for it. An unequal trade like
    // that still has a path: the planner's manual saldo-correcties, which
    // record the resulting counter/counter delta explicitly.
    if (offeredSlot?.teller !== requestedSlot?.teller) {
      return NextResponse.json(
        {
          success: false,
          // The dialog only offers shifts of the same kind, so this is a
          // safety net for a request that bypassed it.
          error: 'Via de app kun je alleen een dienst ruilen tegen een dienst van dezelfde soort.',
        },
        { status: 400 }
      );
    }

    // Each takes over the other's day, so each must take part that day.
    const buitenLidmaatschap = swapMembershipProblem(
      period.pool_id,
      personId,
      respondentAssignment.person_id,
      offeredSlot?.datum ?? '',
      requestedSlot?.datum ?? ''
    );
    if (buitenLidmaatschap) {
      return NextResponse.json({ success: false, error: buitenLidmaatschap }, { status: 400 });
    }

    // A day the requester blocked themselves is allowed: the dialog warned them (lib/swapEigenBlokkade.ts).

    // No window-rule check here on purpose: someone who wants two shifts
    // close together may agree to that themselves (see
    // lib/swapWindowRule.ts). The dialog already warned the requester, and
    // the colleague sees the same warning with the request before approving.

    // The same request twice would only mail the colleague twice: every
    // request sends a mail now (lib/meldingMail.ts).
    const alreadyPending = db
      .prepare(
        `SELECT 1 FROM dienstrooster_swap_request
         WHERE aanvrager_person_id = ? AND aangeboden_slot_id = ? AND gevraagde_slot_id = ? AND status = 'PENDING'`
      )
      .get(personId, offered_slot_id, requested_slot_id);
    if (alreadyPending) {
      return NextResponse.json(
        { success: false, error: 'Je hebt dit ruilverzoek al ingediend. Het wacht nog op antwoord.' },
        { status: 409 }
      );
    }

    // Every request mails two people: a cap per day, see lib/swapQuota.ts.
    if (swapQuotaReached(personId)) {
      return NextResponse.json({ success: false, error: RUILVERZOEK_LIMIET_MELDING }, { status: 429 });
    }

    // Create swap request
    const swapId = uuid();

    // Notification content only needs read-only lookups, so those stay
    // outside the transaction - only the actual writes (the request row
    // and its notification) need to succeed together, so a crash between
    // them can't leave a swap request with no notification sent for it.
    const aanvrager = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(personId) as { codenaam: string } | undefined;
    const respondent = db
      .prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?')
      .get(respondentAssignment.person_id) as { codenaam: string } | undefined;

    const details = ruilverzoekDetails(offeredSlot, requestedSlot);

    const placeholders = {
      codenaam: respondent?.codenaam ?? '',
      aanvrager: aanvrager?.codenaam ?? '',
      details,
    };
    const rendered = renderNotificationTemplate('SWAP_REQUESTED', {
      ...placeholders,
      link: '',
    });

    const createTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO dienstrooster_swap_request
         (id, periode_id, aanvrager_person_id, aangeboden_slot_id, gevraagde_slot_id,
          respondent_person_id, status, opmerkingen, aangemaakt_op, row_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        swapId,
        period_id,
        personId,
        offered_slot_id,
        requested_slot_id,
        respondentAssignment.person_id,
        'PENDING',
        notes || null,
        now,
        1
      );

      if (rendered) {
        const meldingId = insertNotification({
          personId: respondentAssignment.person_id,
          periodId: period_id as string,
          type: 'RUILVERZOEK',
          onderwerp: rendered.onderwerp,
          inhoud: rendered.inhoud,
        });
        // Linked so the planner's overview can show whether it was read.
        db.prepare('UPDATE dienstrooster_swap_request SET melding_id = ? WHERE id = ?').run(meldingId, swapId);
      }
    });
    createTx();

    // The mails spell the swap out from each reader's own side.
    const windowConflicts = swapWindowConflicts({
      periodId: period_id as string,
      requesterPersonId: personId,
      respondentPersonId: respondentAssignment.person_id,
      offeredSlotId: offered_slot_id as string,
      requestedSlotId: requested_slot_id as string,
    });
    const mailDetails = (lezer: 'aanvrager' | 'collega', kortOpElkaar: boolean) =>
      swapMailDetails({
        lezer,
        aanvrager: aanvrager?.codenaam ?? '',
        collega: respondent?.codenaam ?? '',
        aangeboden: offeredSlot ?? { datum: '', teller: '' },
        gevraagd: requestedSlot ?? { datum: '', teller: '' },
        toelichting: notes,
        kortOpElkaar,
      });

    // Whether the mail is likely to be late: not set up, the last send
    // failed, or others are already waiting. Worked out before the mails
    // below are started - they may join the queue themselves. The
    // requester is told, so they know the colleague may only see it in the
    // app for now (lib/meldingMail.ts sends it later).
    const mailVertraagd = !verzendlijstMailConfigured() || getMailFailure() !== null || queuedMailCount() > 0;

    // Also by mail, when the server is set up for it. Started after the
    // commit and not awaited: it must never hold up or undo the request.
    // Anonymous by mail until the swap goes through (lib/swapMailDetails.ts).
    void mailMelding({
      swapId,
      personId: respondentAssignment.person_id,
      periodId: period_id as string,
      template: SWAP_REQUESTED_MAIL_TEMPLATE,
      placeholders: {
        codenaam: respondent?.codenaam ?? '',
        details: mailDetails('collega', windowConflicts.respondentTooClose),
      },
      anderen: [],
      soort: 'RUILVERZOEK',
      linkIntro: 'Bekijk het verzoek en geef antwoord via je persoonlijke link:',
    });
    // And a confirmation to the requester, so they have it in writing too.
    void mailMelding({
      swapId,
      personId,
      periodId: period_id as string,
      template: SWAP_SUBMITTED_TEMPLATE,
      placeholders: {
        codenaam: aanvrager?.codenaam ?? '',
        details: mailDetails('aanvrager', windowConflicts.requesterTooClose),
      },
      anderen: [],
      soort: 'RUIL_BEVESTIGING',
      linkIntro: 'Je kunt het verzoek volgen of intrekken via je persoonlijke link:',
    });

    writeOnBehalfAuditLog(requirePlannerAccess(auth) ? auth!.userId : null, personId, { wijziging: 'ruilverzoek aangemaakt door planner' });
    return NextResponse.json({
      success: true,
      data: {
        swap_request_id: swapId,
        mail_vertraagd: mailVertraagd,
      },
    });
  } catch (error) {
    return internalErrorResponse('swap-request-create', error);
  }
}
