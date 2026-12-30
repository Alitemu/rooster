/**
 * POST /api/link-aanvragen - "Link kwijt?" on the start page. No login:
 * anyone can call it, so it reveals nothing and sends nothing to the
 * address typed in. The app looks up whose address it is (lib/namen.ts) and
 * only that person gets a new link (lib/linkAanvraag.ts), to the address the
 * planner filled in.
 *
 * The answer is the same whether the address is known or not: saying "unknown address" would let anyone test which
 * addresses belong to the ward. Only a malformed address, too many
 * requests or mail that cannot go out get their own answer.
 *
 * The one address that is not a participant's is the Gmail account of
 * Mailinstellingen: that starts a password reset for the beheerder (lib/wachtwoordHerstel.ts).
 * It works whether or not the participants can be mailed yet (2.102.0): it is the way back in.
 *
 * Rate-limited per address of the caller. What goes out has limits of its own (2.101.0, lib/rateLimit.ts
 * neemLinkVoor), the beheerder's reset a day's count (HERSTEL_AANVRAAG_PER_DAG, 2.25.2), so requests for other
 * addresses can't use up the way back in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody, internalErrorResponse } from '@/lib/api-errors';
import {
  checkRateLimit,
  getClientIp,
  HERSTEL_AANVRAAG_PER_DAG,
  neemLinkVoor,
  rateLimitedResponseBody,
  recordAttempt,
} from '@/lib/rateLimit';
import { buildVerzendlijst } from '@/lib/verzendlijst';
import { gmailIngesteld, sendVerzendlijst, verzendlijstMailConfigured } from '@/lib/verzendlijstMail';
import { linkBerichten } from '@/lib/linkAanvraag';
import { metDitAdres } from '@/lib/namen';
import { isHerstelAdres, stuurHerstelMail } from '@/lib/wachtwoordHerstel';

/** Per caller 3 an hour. A real participant asks once. */
const MAX_PER_CALLER = 3;
const CALLER_WINDOW_MS = 60 * 60 * 1000;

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
    const callerKey = `link-aanvraag:${getClientIp(req)}`;
    const limit = checkRateLimit(callerKey, MAX_PER_CALLER);
    if (!limit.allowed) return NextResponse.json(rateLimitedResponseBody(limit.retryAfterSeconds), { status: 429 });

    if (!(herstel ? gmailIngesteld() : verzendlijstMailConfigured())) {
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

    // Not awaited: how long a known address takes would tell whoever asks that it is known. A mail that fails is on
    // the planner's page (lib/appSettings.ts).
    const now = new Date();
    const persoon = metDitAdres('ACHTERWACHT', parsed.data.email);
    const eigen = persoon && neemLinkVoor(persoon.id) ? linkBerichten(persoon.id, now) : null;
    if (eigen?.periode) {
      void sendVerzendlijst(buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode: eigen.periode }, eigen.berichten, now), eigen.periodId).catch((error) =>
        console.error('[link-aanvragen] versturen mislukt', error)
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalErrorResponse('link-aanvragen', error);
  }
}
