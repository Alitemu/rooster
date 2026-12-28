/**
 * POST /api/aios/link-aanvragen - "Link kwijt?" for the AIOS. No login. The
 * form on the start page sends the typed address here and to the
 * achterwacht's /api/link-aanvragen, which is not changed for the AIOS:
 * each mails its own flow (lib/aiosMail.ts), and the flow decides from its
 * own address list whether and to whom a link goes.
 *
 * A copy of that route (docs/development/diensten.md, "Copied, not
 * changed"): the same answer whether the address is known or not, rate
 * limited per caller and in total. Without the AIOS's mail set up it
 * answers 503, as the achterwacht's does; without an invited AIOS period
 * nothing goes out and the answer is the same. The form takes the
 * achterwacht's answer first (components/LinkAanvraagForm.tsx).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody, internalErrorResponse } from '@/lib/api-errors';
import { metDitAdres, metNamen } from '@/lib/namen';
import { checkRateLimit, getClientIp, LINK_AANVRAAG_PER_DAG, neemLinkVoor, rateLimitedResponseBody, recordAttempt } from '@/lib/rateLimit';
import { AIOS_LINK_WAARSCHUWING, aiosContactZin, aiosNaamInMail, buildVerzendlijst, verzendlijstPersonen, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';
import { aiosContactAdres, aiosMailIngesteld, verstuurAiosVerzendlijst } from '@/lib/aiosMail';
import { actieveAiosPeriodes, aiosDeelnemers, aiosMailBasisUrl, aiosPeriodeUitleg, aiosPersoonlijkeLink } from '@/lib/aiosUitnodigen';
import { db } from '@/db/client';

const MAX_PER_CALLER = 3;
const CALLER_WINDOW_MS = 60 * 60 * 1000;
const MAX_TOTAL = 10;

const bodySchema = z.object({ email: z.string().trim().toLowerCase().max(254).email() });

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ success: false, error: { code, message } }, { status });

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const parsed = bodySchema.safeParse(await parseJsonBody(req));
    if (!parsed.success) return fail(400, 'VALIDATION_ERROR', 'Vul een geldig e-mailadres in.');

    // 2.99.0: with names the app knows whose address it is, and only that person gets a link (lib/namen.ts). Then
    // only what goes out counts towards a limit for everyone (2.101.0, lib/rateLimit.ts neemLinkVoor).
    const zelf = metNamen('AIOS');
    const callerKey = `aios-link-aanvraag:${getClientIp(req)}`;
    const totalKey = 'aios-link-aanvraag:alle';
    const limits: ReadonlyArray<readonly [string, number]> = [
      [callerKey, MAX_PER_CALLER],
      [totalKey, MAX_TOTAL],
      [LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.max],
    ];
    for (const [key, max] of zelf ? limits.slice(0, 1) : limits) {
      const limit = checkRateLimit(key, max);
      if (!limit.allowed) return NextResponse.json(rateLimitedResponseBody(limit.retryAfterSeconds), { status: 429 });
    }
    if (!aiosMailIngesteld()) {
      return fail(503, 'NOT_CONFIGURED', 'Een link aanvragen kan nu niet. Neem contact op met de planner.');
    }
    recordAttempt(callerKey, CALLER_WINDOW_MS);
    if (!zelf) {
      recordAttempt(totalKey);
      recordAttempt(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.windowMs);
    }

    const now = new Date();
    const persoon = zelf ? metDitAdres('AIOS', parsed.data.email) : undefined;
    if (zelf && !(persoon && neemLinkVoor(persoon.id))) return NextResponse.json({ success: true });
    let periodId: string | null = null;
    const contact = aiosContactAdres();
    const namen: string[] = [];
    const kandidaten: VerzendlijstBericht[] = db.transaction(() =>
      actieveAiosPeriodes().flatMap((period) => {
        const baseUrl = aiosMailBasisUrl(period.id);
        if (!baseUrl) return [];
        const deelnemers = aiosDeelnemers(period).filter((d) => !persoon || d.id === persoon.id);
        if (deelnemers.length === 0) return [];
        namen.push(period.naam);
        periodId ??= period.id;
        const uitleg = aiosPeriodeUitleg(period, now);
        return deelnemers.map((d) => ({
          soort: 'LINK_AANVRAAG' as const,
          codenaam: d.codenaam,
          personen: verzendlijstPersonen(d.codenaam),
          onderwerp: `Je persoonlijke link voor het dienstrooster ${period.naam}`,
          tekst:
            `Beste ${aiosNaamInMail(d.codenaam)},\n\nJe hebt je persoonlijke link voor het dienstrooster aangevraagd.\n\n` +
            `${uitleg}\n\n${aiosPersoonlijkeLink(d.id, period.id, baseUrl)}\n\n${AIOS_LINK_WAARSCHUWING}\n\n` +
            'Heb je dit niet zelf aangevraagd? Dan kun je deze e-mail negeren.\n\n' +
            `Heb je vragen? ${aiosContactZin(contact)}`,
        }));
      })
    )();
    if (persoon) {
      // Not awaited: how long a known address takes would tell whoever asks that it is known.
      if (kandidaten.length > 0) {
        void verstuurAiosVerzendlijst(buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode: namen.join(' en ') }, kandidaten, now), periodId).catch((error) =>
          console.error('[aios-link-aanvragen] versturen mislukt', error)
        );
      }
      return NextResponse.json({ success: true });
    }
    if (kandidaten.length > 0) {
      const result = await verstuurAiosVerzendlijst(
        buildVerzendlijst(
          { soort: 'LINK_AANVRAAG', automatisch: true, periode: namen.join(' en '), aanvraag: { email: parsed.data.email, kandidaten } },
          [],
          now
        )
      );
      if (!result.ok) return fail(502, 'MAIL_FAILED', 'Het versturen is niet gelukt. Probeer het later opnieuw.');
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return internalErrorResponse('aios-link-aanvragen', error);
  }
}
