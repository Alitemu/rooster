/**
 * POST /api/exports/reminders/[period-id]/send - mails the reminders the
 * planner prepared in the export dialog as a verzendlijst to the Power
 * Automate mailbox (lib/verzendlijstMail.ts).
 *
 * The texts come from the client because the planner may have edited them
 * there, with each person's own link (issued by POST ../reminders) already
 * substituted in. Every codenaam must belong to someone taking part in this
 * period: the flow looks it up in its own list, and an unknown one would
 * only fail there, out of sight.
 *
 * Nothing goes out while one of them got a reminder in the last 24 hours,
 * unless `opnieuw: true`: 409 RECENT_HERINNERD lists who, so the dialog can
 * ask first (the same rule as "Status voorkeuren").
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db/client';
import { getAuthContextFromRequest, requirePlannerAccess } from '@/lib/auth-context';
import { periodDienstDenial } from '@/lib/dienstAccess';
import { aiosNotYetDenial } from '@/lib/aiosPeriod';
import { trashedPeriodDenial } from '@/lib/periodTrash';
import { unauthorizedResponse, internalErrorResponse, parseJsonBody } from '@/lib/api-errors';
import { getInvitationPeriod } from '@/lib/periodInvitations';
import { buildVerzendlijst, markeerCodenaam, verzendlijstPersonen } from '@/lib/verzendlijst';
import { checkRemindersAllowed } from '@/lib/reminderGate';
import { logRemindersSent, recentlyReminded, reminderGroupCounts } from '@/lib/autoReminders';
import { sendVerzendlijst, verzendlijstMailConfigured } from '@/lib/verzendlijstMail';
import { claimVerzending, VERZENDING_BEZIG } from '@/lib/inFlight';

const bodySchema = z.object({
  // The deadline the texts were generated for (deadline_bron from POST ../).
  deadline: z.string().min(1),
  berichten: z
    .array(
      z.object({
        codenaam: z.string().trim().min(1).max(100),
        onderwerp: z.string().trim().min(1).max(300),
        tekst: z.string().trim().min(1).max(10_000),
      })
    )
    .min(1)
    .max(500),
  opnieuw: z.boolean().optional(),
});

function fail(status: number, code: string, message: string, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ success: false, error: { code, message, ...extra } }, { status });
}

export async function POST(req: NextRequest, props: { params: Promise<{ 'period-id': string }> }): Promise<NextResponse> {
  const params = await props.params;
  let release: (() => void) | null = null;
  try {
    if (!requirePlannerAccess(getAuthContextFromRequest(req))) return unauthorizedResponse();
    const otherDienst = periodDienstDenial(getAuthContextFromRequest(req), params['period-id']);
    if (otherDienst) return otherDienst;
    // The achterwacht's step; the AIOS's comes later (lib/aiosPeriod.ts).
    const aiosNotYet = aiosNotYetDenial(params['period-id']);
    if (aiosNotYet) return aiosNotYet;
    // Nothing changes in the prullenbak (lib/periodTrash.ts).
    const inTrash = trashedPeriodDenial(params['period-id']);
    if (inTrash) return inTrash;

    const period = getInvitationPeriod(params['period-id']);
    if (!period) return fail(404, 'NOT_FOUND', 'Periode niet gevonden');
    if (!verzendlijstMailConfigured()) {
      return fail(409, 'NOT_CONFIGURED', 'Automatisch versturen is nog niet ingesteld. Dat doet de beheerder bij Mailinstellingen.');
    }

    const parsed = bodySchema.safeParse(await parseJsonBody(req));
    if (!parsed.success) return fail(400, 'VALIDATION_ERROR', 'De berichten zijn onvolledig of te lang.');
    const { berichten } = parsed.data;

    const gate = checkRemindersAllowed(period, { generatedFor: parsed.data.deadline });
    if (!gate.allowed) return fail(409, gate.code, gate.message);

    const members = new Map(
      (
        db
          .prepare(
            `SELECT DISTINCT p.id, p.codenaam
             FROM dienstrooster_pool_membership pm
             JOIN dienstrooster_person p ON p.id = pm.person_id
             WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1`
          )
          .all(period.pool_id, period.eind_datum, period.start_datum) as Array<{ id: string; codenaam: string }>
      ).map((row) => [row.codenaam, row.id])
    );
    const unknown = berichten.filter((b) => !members.has(b.codenaam)).map((b) => b.codenaam);
    if (unknown.length > 0) {
      return fail(400, 'UNKNOWN_PERSON', `Deze codenamen doen niet mee in deze periode: ${unknown.join(', ')}.`);
    }

    // soort and personen set here rather than trusted from the client: a
    // reminder only ever names its own recipient.
    const personIds = berichten.map((b) => members.get(b.codenaam)!);
    const now = new Date();
    if (parsed.data.opnieuw !== true) {
      const recent = recentlyReminded(period.id, personIds, now);
      if (recent.size > 0) {
        const wie = berichten
          .map((b) => ({ codenaam: b.codenaam, laatste_herinnering_op: recent.get(members.get(b.codenaam)!) }))
          .filter((r) => r.laatste_herinnering_op);
        return fail(
          409,
          'RECENT_HERINNERD',
          wie.length === 1
            ? `${wie[0].codenaam} kreeg de afgelopen 24 uur al een herinnering.`
            : `${wie.length} van hen kregen de afgelopen 24 uur al een herinnering.`,
          { recent: wie }
        );
      }
    }
    // One send at a time (lib/inFlight.ts): taken before the first await.
    release = claimVerzending(`remind:${period.id}`);
    if (!release) return fail(409, 'BEZIG', VERZENDING_BEZIG);

    const result = await sendVerzendlijst(
      buildVerzendlijst(
        {
          soort: 'HERINNERING',
          automatisch: false,
          periode: period.naam,
          deadline: period.deadline,
          groepen: reminderGroupCounts(period.id, personIds),
        },
        berichten.map((b) => ({
          ...b,
          // The planner's text names the reader as a whole word (lib/reminderText.ts): marked for the flow (2.12.0).
          onderwerp: markeerCodenaam(b.onderwerp, b.codenaam),
          tekst: markeerCodenaam(b.tekst, b.codenaam),
          soort: 'HERINNERING' as const,
          personen: verzendlijstPersonen(b.codenaam),
        }))
      ),
      period.id
    );
    if (!result.ok) return fail(502, 'MAIL_FAILED', result.message);
    // So the automatic reminders leave these people alone for a day.
    logRemindersSent(personIds, period.id, false, now);
    return NextResponse.json({ success: true, data: { aantal: result.aantal } });
  } catch (error) {
    return internalErrorResponse('export-reminders-send', error);
  } finally {
    release?.();
  }
}
