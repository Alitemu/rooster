/**
 * POST /api/planner/period/[id]/unpublish
 *
 * Withdraw a published roster back to GEGENEREERD, so a planner can
 * correct a mistaken publish (or one they simply want to revise) without
 * that being permanent.
 *
 * Before this route existed there was no way back from GEPUBLICEERD at
 * all - publishing a roster too early, or with something a planner only
 * noticed afterwards, was final.
 *
 * Not once a dienst of it has been (2.27.0, lib/roosterLoopt.ts): from
 * GEGENEREERD the roster can be made again, with other names on diensten
 * that were worked.
 *
 * Deliberately symmetric with publish/route.ts:
 *   - Same guard shape (status check, transaction, audit log, participant
 *     notifications).
 *   - Reuses cleanupPhase3WorkflowData's exact status reset
 *     (`status = 'GEGENEREERD', gepubliceerd_op = NULL,
 *     gepubliceerd_door_person_id = NULL`) - the same reset a test
 *     teardown already relied on being the correct "undo publish" shape.
 *
 * What this does NOT do:
 *   - Delete the assignments. Withdrawing is not discarding the roster;
 *     the planner can keep editing it (manual-assign, regenerate) and
 *     publish again later.
 *   - Delete the "your roster is published" notifications already sent.
 *     Those are a historical record of what happened and stay exactly
 *     that; a new notification tells people the roster was withdrawn
 *     instead.
 *
 * Pending swap requests do go: every open one is withdrawn (INGETROKKEN,
 * ROOSTER_VOORLOPIG_REDEN) and both sides are told, in the same
 * transaction (lib/swapLifecycle.ts closeSwapsAfterRosterChange with
 * `alle`). Swapping needs a definitief roster, so none of them could go
 * through any more.
 */

import { closeSwapsAfterRosterChange } from '@/lib/swapLifecycle';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse } from '@/lib/api-errors';
import { insertNotification } from '@/lib/notifications';
import { periodStatusLabel } from '@/lib/statusLabels';
import { ingetrokkenTekst, sendIngetrokkenMail } from '@/lib/publication';
import { schrapNaIntrekken } from '@/lib/meldingMail';
import { dienstenGeweest, INTREKKEN_DICHT } from '@/lib/roosterLoopt';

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
    const now = new Date().toISOString();

    const period = db
      .prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?')
      .get(periodId) as any;

    if (!period) {
      return NextResponse.json(
        { success: false, error: 'Periode niet gevonden' },
        { status: 404 }
      );
    }

    if (period.status !== 'GEPUBLICEERD') {
      return NextResponse.json(
        { success: false, error: `Alleen een gepubliceerde periode kan ingetrokken worden (huidige status: ${periodStatusLabel(period.status)})` },
        { status: 400 }
      );
    }

    if (dienstenGeweest(periodId)) {
      return NextResponse.json({ success: false, error: INTREKKEN_DICHT }, { status: 409 });
    }

    const people = db
      .prepare(
        `SELECT DISTINCT pm.person_id, p.codenaam FROM dienstrooster_pool_membership pm
         JOIN dienstrooster_person p ON p.id = pm.person_id
         WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1`
      )
      .all(period.pool_id, period.eind_datum, period.start_datum) as any[];

    // Back to voorlopig: no request can stand, ruilen kan pas als het rooster weer definitief is.
    const swapMeldingen: Array<{ send: () => void }> = [];
    const unpublishTx = db.transaction(() => {
      db.prepare(
        `UPDATE dienstrooster_schedule_period
         SET status = 'GEGENEREERD', gepubliceerd_op = NULL, gepubliceerd_door_person_id = NULL,
             definitief_op = NULL, definitief_door_person_id = NULL, voorlopig_rooster_json = NULL,
             definitief_deadline = NULL, voorlopig_gemaild_op = NULL, deadline_herinnering_op = NULL, rooster_ontvangers_json = NULL,
             row_version = row_version + 1
         WHERE id = ?`
      ).run(periodId);

      for (const p of people) {
        insertNotification({
          personId: p.person_id,
          periodId,
          type: 'PUBLICATIE_BERICHT',
          onderwerp: `${period.naam}: het ${period.definitief_op ? 'definitieve' : 'voorlopige'} rooster is ingetrokken`,
          inhoud: ingetrokkenTekst(period.naam, Boolean(period.definitief_op)),
        });
      }

      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        actorId,
        'schedule_period',
        periodId,
        'UPDATE',
        JSON.stringify({ status: 'GEPUBLICEERD' }),
        JSON.stringify({ status: 'GEGENEREERD', wijziging: 'publicatie_ingetrokken', notifications_sent: people.length }),
        now
      );

      // Before the messages about the swaps that end now, which do go out.
      schrapNaIntrekken(periodId);
      swapMeldingen.push(...closeSwapsAfterRosterChange(periodId, now, { alle: true }).meldingen);

      return people.length;
    });

    const notificationsCreated = unpublishTx();
    swapMeldingen.forEach((m) => m.send());

    // After the commit (2.9.0): a mail to everyone, when the voorlopig roster went out by mail, and to the
    // roosterbureau when it has the definitieve roster (2.32.0). The period
    // row read above still holds when that was.
    const mail = await sendIngetrokkenMail(period);

    return NextResponse.json({
      success: true,
      data: {
        period: { id: periodId, status: 'GEGENEREERD' },
        notifications_sent: notificationsCreated,
        mail,
      },
    });
  } catch (error) {
    return internalErrorResponse('unpublish', error);
  }
}
