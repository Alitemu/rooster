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
import { AIOS_LINK_WAARSCHUWING, aiosContactZin, aiosNaamInMail, buildVerzendlijst, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';
import { aiosContactAdres, aiosMailIngesteld, verstuurAiosVerzendlijst } from '@/lib/aiosMail';
import { actieveAiosPeriodes, aiosDeelnemers, aiosMailBasisUrl, aiosPeriodeUitleg, aiosPersoonlijkeLink } from '@/lib/aiosUitnodigen';
import { db } from '@/db/client';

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
    let periodId: string | null = null;
    const contact = aiosContactAdres();
    const namen: string[] = [];
    const berichten: VerzendlijstBericht[] = db.transaction(() =>
      actieveAiosPeriodes().flatMap((period) => {
        const baseUrl = aiosMailBasisUrl(period.id);
        if (!baseUrl) return [];
        const deelnemers = aiosDeelnemers(period).filter((d) => d.id === persoon.id);
        if (deelnemers.length === 0) return [];
        namen.push(period.naam);
        periodId ??= period.id;
        const uitleg = aiosPeriodeUitleg(period, now);
        return deelnemers.map((d) => ({
          soort: 'LINK_AANVRAAG' as const,
          codenaam: d.codenaam,
          onderwerp: `Je persoonlijke link voor het dienstrooster ${period.naam}`,
          tekst:
            `Beste ${aiosNaamInMail(d.codenaam)},\n\nJe hebt je persoonlijke link voor het dienstrooster aangevraagd.\n\n` +
            `${uitleg}\n\n${aiosPersoonlijkeLink(d.id, period.id, baseUrl)}\n\n${AIOS_LINK_WAARSCHUWING}\n\n` +
            'Heb je dit niet zelf aangevraagd? Dan kun je deze e-mail negeren.\n\n' +
            `Heb je vragen? ${aiosContactZin(contact)}`,
        }));
      })
    )();
    // Not awaited: how long a known address takes would tell whoever asks that it is known.
    if (berichten.length > 0) {
      void verstuurAiosVerzendlijst(buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode: namen.join(' en ') }, berichten, now), periodId).catch((error) =>
        console.error('[aios-link-aanvragen] versturen mislukt', error)
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalErrorResponse('aios-link-aanvragen', error);
  }
}
