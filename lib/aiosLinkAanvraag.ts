/**
 * One AIOS's own link by mail: asked with "Link kwijt?" on the start page (app/api/aios/link-aanvragen) or sent by
 * the planner with "Nieuwe link sturen" at Namen en adressen (2.104.0). The AIOS's own copy of lib/linkAanvraag.ts
 * (docs/development/diensten.md, "Copied, not changed").
 */

import { db } from '@/db/client';
import { aiosContactAdres } from '@/lib/aiosMail';
import { actieveAiosPeriodes, aiosDeelnemers, aiosMailBasisUrl, aiosPeriodeUitleg, aiosPersoonlijkeLink } from '@/lib/aiosUitnodigen';
import { AIOS_LINK_WAARSCHUWING, aiosContactZin, aiosNaamInMail, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';

const VAN_PLANNER = 'Hierbij je nieuwe persoonlijke link voor het dienstrooster. Een eerdere link werkt niet meer.';

/**
 * One bericht per active period the AIOS takes part in, each with a fresh link. `periode` is null when there is
 * nothing to send: no invited period, or no address for links is known.
 */
export function aiosLinkBerichten(personId: string, now: Date = new Date(), doorPlanner = false): { periode: string | null; periodId: string | null; berichten: VerzendlijstBericht[] } {
  let periodId: string | null = null;
  const contact = aiosContactAdres();
  const namen: string[] = [];
  const berichten: VerzendlijstBericht[] = db.transaction(() =>
    actieveAiosPeriodes().flatMap((period) => {
      const baseUrl = aiosMailBasisUrl(period.id);
      if (!baseUrl) return [];
      const deelnemers = aiosDeelnemers(period).filter((d) => d.id === personId);
      if (deelnemers.length === 0) return [];
      namen.push(period.naam);
      periodId ??= period.id;
      const uitleg = aiosPeriodeUitleg(period, now);
      return deelnemers.map((d) => ({
        soort: 'LINK_AANVRAAG' as const,
        codenaam: d.codenaam,
        onderwerp: `Je persoonlijke link voor het dienstrooster ${period.naam}`,
        tekst:
          `Beste ${aiosNaamInMail(d.codenaam)},\n\n${doorPlanner ? VAN_PLANNER : 'Je hebt je persoonlijke link voor het dienstrooster aangevraagd.'}\n\n` +
          `${uitleg}\n\n${aiosPersoonlijkeLink(d.id, period.id, baseUrl)}\n\n${AIOS_LINK_WAARSCHUWING}\n\n` +
          (doorPlanner ? '' : 'Heb je dit niet zelf aangevraagd? Dan kun je deze e-mail negeren.\n\n') +
          `Heb je vragen? ${aiosContactZin(contact)}`,
      }));
    })
  )();
  return { periode: namen.length > 0 ? namen.join(' en ') : null, periodId, berichten };
}
