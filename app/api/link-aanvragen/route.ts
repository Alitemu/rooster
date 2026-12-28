/**
 * POST /api/link-aanvragen - "Link kwijt?" on the start page. No login:
 * anyone can call it, so it reveals nothing and sends nothing to the
 * address typed in. It mails the flow one LINK_AANVRAAG verzendlijst
 * (lib/linkAanvraag.ts); the flow decides, from its own address list,
 * whether and to whom a link goes.
 *
 * The answer is the same whether the address is known or not: until the dienst works with names the app
 * can't know (2.99.0, lib/namen.ts), and saying "unknown address" would let anyone test which
 * addresses belong to the ward. Only a malformed address, too many
 * requests or mail not being set up get their own answer.
 *
 * The one address that is not a participant's is the Gmail account of
 * Mailinstellingen: that starts a password reset for the beheerder (lib/wachtwoordHerstel.ts).
 *
 * Rate-limited per address of the caller and in total: every request
 * issues a fresh link for every participant (see lib/linkAanvraag.ts) and
 * costs one mail from the planner's Gmail account, whose daily limit is
 * shared with invitations and reminders. A real participant asks once.
 * The beheerder's reset counts per caller too, but not in the totals: it
 * has a day's count of its own (HERSTEL_AANVRAAG_PER_DAG, 2.25.2), so
 * requests for other addresses can't use up the way back in. While the
 * totals are full that address is answered and the others are not; that
 * the Gmail account is the one is no secret worth a locked out beheerder.
 *
 * With names only the limit per caller holds for every request; what goes out has limits of its own
 * (2.101.0, lib/rateLimit.ts neemLinkVoor).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody, internalErrorResponse } from '@/lib/api-errors';
import {
  checkRateLimit,
  getClientIp,
  HERSTEL_AANVRAAG_PER_DAG,
  LINK_AANVRAAG_PER_DAG,
  neemLinkVoor,
  rateLimitedResponseBody,
  recordAttempt,
} from '@/lib/rateLimit';
import { buildVerzendlijst } from '@/lib/verzendlijst';
import { sendVerzendlijst, verzendlijstMailConfigured } from '@/lib/verzendlijstMail';
import { linkAanvraagKandidaten } from '@/lib/linkAanvraag';
import { metDitAdres, metNamen } from '@/lib/namen';
import { isHerstelAdres, stuurHerstelMail } from '@/lib/wachtwoordHerstel';

/** Per caller 3 an hour, in total 10 per 15 minutes (lib/rateLimit.ts). */
const MAX_PER_CALLER = 3;
const CALLER_WINDOW_MS = 60 * 60 * 1000;
const MAX_TOTAL = 10;

const bodySchema = z.object({ email: z.string().trim().toLowerCase().max(254).email() });

function fail(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const parsed = bodySchema.safeParse(await parseJsonBody(req));
    if (!parsed.success) return fail(400, 'VALIDATION_ERROR', 'Vul een geldig e-mailadres in.');

    // The Gmail account of Mailinstellingen is nobody's participant address:
    // it starts a password reset for the beheerder instead, answered the same
    // (lib/wachtwoordHerstel.ts). The form also asks the AIOS's route, which
    // does not know this address.
    const herstel = isHerstelAdres(parsed.data.email);
    const namen = metNamen('ACHTERWACHT');
    const callerKey = `link-aanvraag:${getClientIp(req)}`;
    const totalKey = 'link-aanvraag:alle';
    const limits: ReadonlyArray<readonly [string, number]> = herstel || namen
      ? [[callerKey, MAX_PER_CALLER]]
      : [
          [callerKey, MAX_PER_CALLER],
          [totalKey, MAX_TOTAL],
          [LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.max],
        ];
    for (const [key, max] of limits) {
      const limit = checkRateLimit(key, max);
      if (!limit.allowed) return NextResponse.json(rateLimitedResponseBody(limit.retryAfterSeconds), { status: 429 });
    }

    if (!verzendlijstMailConfigured()) {
      return fail(503, 'NOT_CONFIGURED', 'Een link aanvragen kan nu niet. Neem contact op met de planner.');
    }

    recordAttempt(callerKey, CALLER_WINDOW_MS);
    if (herstel) {
      // Its own day's count: past it nothing goes out and the answer stays the same.
      if (checkRateLimit(HERSTEL_AANVRAAG_PER_DAG.key, HERSTEL_AANVRAAG_PER_DAG.max).allowed) {
        recordAttempt(HERSTEL_AANVRAAG_PER_DAG.key, HERSTEL_AANVRAAG_PER_DAG.windowMs);
        await stuurHerstelMail();
      }
      return NextResponse.json({ success: true });
    }

    const now = new Date();
    if (namen) {
      // The app knows the addresses itself (2.99.0). Not awaited: how long a known address takes would tell
      // whoever asks that it is known. A mail that fails is on the planner's page (lib/appSettings.ts).
      const persoon = metDitAdres('ACHTERWACHT', parsed.data.email);
      const eigen = persoon && neemLinkVoor(persoon.id) ? linkAanvraagKandidaten(now, persoon.id) : null;
      if (eigen?.periode && eigen.kandidaten.length > 0) {
        void sendVerzendlijst(buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode: eigen.periode }, eigen.kandidaten, now), eigen.periodId).catch((error) =>
          console.error('[link-aanvragen] versturen mislukt', error)
        );
      }
      return NextResponse.json({ success: true });
    }
    recordAttempt(totalKey);
    recordAttempt(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.windowMs);
    const { periode, kandidaten } = linkAanvraagKandidaten(now);
    // Nobody to send a link to (no active period, or no address for the
    // links yet): nothing goes out, and the answer stays the same.
    if (periode && kandidaten.length > 0) {
      const result = await sendVerzendlijst(
        buildVerzendlijst(
          {
            soort: 'LINK_AANVRAAG',
            automatisch: true,
            periode,
            aanvraag: { email: parsed.data.email, kandidaten },
          },
          [],
          now
        )
      );
      if (!result.ok) {
        return fail(502, 'MAIL_FAILED', 'Het versturen is niet gelukt. Probeer het later opnieuw.');
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return internalErrorResponse('link-aanvragen', error);
  }
}
