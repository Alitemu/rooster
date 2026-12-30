/**
 * POST /api/aios/link-aanvragen - "Link kwijt?" for the AIOS. No login. The
 * form on the start page sends the typed address here and to the
 * achterwacht's /api/link-aanvragen, which is not changed for the AIOS: each looks among its own people whose
 * address it is.
 *
 * A copy of that route (docs/development/diensten.md, "Copied, not
 * changed"): the same answer whether the address is known or not, and rate
 * limited per caller. While the AIOS's mail cannot go out it
 * answers 503, as the achterwacht's does; without an invited AIOS period
 * nothing goes out and the answer is the same. The form puts the two answers
 * together (components/LinkAanvraagForm.tsx).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody, internalErrorResponse } from '@/lib/api-errors';
import { metDitAdres } from '@/lib/namen';
import { checkRateLimit, getClientIp, neemLinkVoor, rateLimitedResponseBody, recordAttempt } from '@/lib/rateLimit';
import { buildVerzendlijst } from '@/lib/aiosVerzendlijst';
import { aiosMailIngesteld, verstuurAiosVerzendlijst } from '@/lib/aiosMail';
import { aiosLinkBerichten } from '@/lib/aiosLinkAanvraag';

const MAX_PER_CALLER = 3;
const CALLER_WINDOW_MS = 60 * 60 * 1000;

const bodySchema = z.object({ email: z.string().trim().toLowerCase().max(254).email() });

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ success: false, error: { code, message } }, { status });

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const parsed = bodySchema.safeParse(await parseJsonBody(req));
    if (!parsed.success) return fail(400, 'VALIDATION_ERROR', 'Vul een geldig e-mailadres in.');

    const callerKey = `aios-link-aanvraag:${getClientIp(req)}`;
    const limit = checkRateLimit(callerKey, MAX_PER_CALLER);
    if (!limit.allowed) return NextResponse.json(rateLimitedResponseBody(limit.retryAfterSeconds), { status: 429 });
    if (!aiosMailIngesteld()) {
      return fail(503, 'NOT_CONFIGURED', 'Een link aanvragen kan nu niet. Neem contact op met de planner.');
    }
    recordAttempt(callerKey, CALLER_WINDOW_MS);

    const now = new Date();
    const persoon = metDitAdres('AIOS', parsed.data.email);
    if (!persoon || !neemLinkVoor(persoon.id)) return NextResponse.json({ success: true });
    const { periode, periodId, berichten } = aiosLinkBerichten(persoon.id, now);
    // Not awaited: how long a known address takes would tell whoever asks that it is known.
    if (periode) {
      void verstuurAiosVerzendlijst(buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode }, berichten, now), periodId).catch((error) =>
        console.error('[aios-link-aanvragen] versturen mislukt', error)
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalErrorResponse('aios-link-aanvragen', error);
  }
}
