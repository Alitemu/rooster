/**
 * POST /api/planner/period/[id]/publish
 *
 * Publishes the roster voorlopig (lib/publication.ts): the period becomes
 * GEPUBLICEERD, everyone taking part gets an in-app notice and, once mail
 * is set up, their own shifts by mail to check. What was published is kept
 * so the definitieve mail (finalize/route.ts) can say what changed.
 * Prerequisites: publication-check must pass.
 */

import { zinnenLijst } from '@/lib/zinnenLijst';
import { NextRequest, NextResponse } from 'next/server';
import { vorigePeriodeDenial } from '@/lib/periodVolgorde';
import { db } from '@/db/client';
import { hasRunningJobForPeriod, GENERATION_RUNNING_MESSAGE } from '@/lib/rosterGenerationJobs';
import { v4 as uuid } from 'uuid';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { runPublicationCheck } from '@/lib/publicationCheck';
import { renderNotificationTemplate, insertNotification } from '@/lib/notifications';
import { periodStatusLabel } from '@/lib/statusLabels';
import { rosterSnapshot, sendRosterMail } from '@/lib/publication';
import { resolveBaseUrl } from '@/lib/baseUrl';
import { rememberBaseUrl } from '@/lib/periodInvitations';
import { localIsoDate } from '@/lib/localDate';
import { leesDefinitiefDeadline } from '@/lib/definitiefDeadline';

interface PublishRequest {
  /**
   * Required when runPublicationCheck() reports warnings (an ABSOLUUT or
   * window-rule override a planner deliberately made via manual-assign, or
   * someone left outside their streefbereik - see lib/publicationCheck.ts
   * for why a band violation is a warning, not a blocking issue). Absent
   * or false, publish stops and hands back the warnings for the
   * confirmation screen instead of shipping the roster.
   */
  confirmOverrides?: boolean;
  /**
   * 2.9.0, required: the date the planner means to make the roster definitief (YYYY-MM-DD), today or later.
   * The mail and Jouw rooster give it as the deadline for remarks (lib/definitiefDeadline.ts).
   */
  definitief_deadline?: string;
}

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
    const publishedByPersonId = auth!.userId;

    const periodId = params.id;
    // A regeneration under way replaces the roster this would mail to
    // everyone - and then dies on the row_version publishing moves (audit 11).
    if (hasRunningJobForPeriod(periodId)) {
      return NextResponse.json({ success: false, error: GENERATION_RUNNING_MESSAGE }, { status: 409 });
    }
    const now = new Date().toISOString();
    const body = await parseJsonBody<PublishRequest>(request);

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

    if (period.status !== 'GEGENEREERD') {
      return NextResponse.json(
        { success: false, error: `Periode kan niet gepubliceerd worden vanuit status "${periodStatusLabel(period.status)}"` },
        { status: 400 }
      );
    }

    // The saldo this period hands on is worked out from the one before it: that one goes first (lib/periodVolgorde.ts).
    const vorige = vorigePeriodeDenial(periodId);
    if (vorige) return vorige;


    // Enforce the same validation the planner saw, rather than assuming the
    // dialog ran it. Publishing freezes the roster and tells every pool
    // member these are their shifts, so a direct POST must not be able to
    // ship one with unfilled slots - which it could: the disabled button
    // in the UI was the only thing standing in the way.
    const check = runPublicationCheck(period);
    if (!check.valid) {
      return NextResponse.json(
        {
          success: false,
          error: `Rooster is nog niet klaar om te publiceren: ${zinnenLijst(check.issues)}`,
          data: { issues: check.issues, checks: check.checks },
        },
        { status: 400 }
      );
    }

    // check.warnings are deliberate overrides (see lib/publicationCheck.ts) -
    // real, worth a planner looking at one more time before this goes out,
    // but not something publish should refuse. Without confirmOverrides,
    // stop and hand back exactly what would need confirming; the dialog
    // shows this and re-POSTs with confirmOverrides once the planner has
    // seen it. A direct POST that skips the dialog entirely gets the same
    // stop, not a silent publish - matching how check.issues was already
    // enforced above.
    if (check.requiresConfirmation && body.confirmOverrides !== true) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CONFIRMATION_REQUIRED',
            message: `Dit rooster bevat bewuste uitzonderingen: ${zinnenLijst(check.warnings)}`,
          },
          data: { warnings: check.warnings, checks: check.checks },
        },
        { status: 409 }
      );
    }

    // Before the mail goes out: the date it becomes definitief, the staff's deadline for remarks (2.9.0).
    // After the checks of the roster itself, so what is wrong with the roster is said first.
    const deadline = leesDefinitiefDeadline(body.definitief_deadline, localIsoDate(), period);
    if (!deadline.ok) {
      return NextResponse.json({ success: false, error: { code: 'DEFINITIEF_DEADLINE', message: deadline.melding } }, { status: 400 });
    }

    // Get all people whose membership window covers this period
    // (membership windows are open-ended, not scoped to one period)
    const people = db
      .prepare(
        `SELECT DISTINCT pm.person_id, p.codenaam FROM dienstrooster_pool_membership pm
         JOIN dienstrooster_person p ON p.id = pm.person_id
         WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1`
      )
      .all(period.pool_id, period.eind_datum, period.start_datum) as any[];

    // Publishing is: freeze the status change, notify everyone, and audit
    // it - all or nothing. A partial failure part-way through (e.g. one bad
    // insert) must not leave the period marked published with nobody
    // actually notified.
    const publishTx = db.transaction(() => {
      db.prepare(
        `UPDATE dienstrooster_schedule_period
         SET status = ?, gepubliceerd_op = ?, gepubliceerd_door_person_id = ?,
             definitief_op = NULL, definitief_door_person_id = NULL, voorlopig_rooster_json = ?,
             definitief_deadline = ?, voorlopig_gemaild_op = NULL, deadline_herinnering_op = NULL, rooster_ontvangers_json = NULL,
             row_version = row_version + 1
         WHERE id = ?`
      ).run('GEPUBLICEERD', now, publishedByPersonId, JSON.stringify(rosterSnapshot(periodId)), deadline.datum, periodId);

      for (const p of people) {
        const rendered = renderNotificationTemplate('SCHEDULE_PUBLISHED', {
          codenaam: p.codenaam,
          periode: period.naam,
          link: '',
        });
        insertNotification({
          personId: p.person_id,
          periodId,
          type: 'PUBLICATIE_BERICHT',
          onderwerp: rendered?.onderwerp || `${period.naam}: het rooster is gepubliceerd`,
          inhoud:
            rendered?.inhoud ||
            `Het rooster voor ${period.naam} is gepubliceerd. Open je eigen link om je diensten te bekijken.`,
        });
      }

      db.prepare(
        `INSERT INTO dienstrooster_audit_log
         (id, actor_id, entiteit, entiteit_id, actie, oud_json, nieuw_json, tijdstip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid(),
        publishedByPersonId,
        'schedule_period',
        periodId,
        'PUBLISH',
        JSON.stringify({ status: 'GEGENEREERD' }),
        JSON.stringify({
          status: 'GEPUBLICEERD',
          publicatie: 'voorlopig',
          notifications_sent: people.length,
          // Empty when there was nothing to confirm - keeps the common
          // case's audit entry uncluttered rather than always carrying an
          // empty array.
          ...(check.warnings.length > 0 ? { overrides_confirmed: check.warnings } : {}),
        }),
        now
      );

      return people.length;
    });

    const notificationsCreated = publishTx();

    // After the commit: the roster is published whether or not the mail
    // gets out, and the planner is told which it was.
    const baseUrl = resolveBaseUrl(request);
    rememberBaseUrl(periodId, baseUrl);
    const mail = await sendRosterMail('ROOSTER_VOORLOPIG', { ...period, definitief_deadline: deadline.datum }, baseUrl);

    return NextResponse.json({
      success: true,
      data: {
        period: {
          id: periodId,
          status: 'GEPUBLICEERD',
          gepubliceerd_op: now,
        },
        notifications_sent: notificationsCreated,
        mail,
      },
    });
  } catch (error) {
    return internalErrorResponse('publish', error);
  }
}
