/**
 * "Link kwijt?" on the start page: a participant types their work address
 * and gets their personal link mailed, without the planner doing anything.
 *
 * The app knows whose address it is (lib/namen.ts metDitAdres), so only that person gets a link, in a bericht for
 * the active period (lib/activePeriod.ts) of each of the achterwacht's pools they are in. The AIOS asks its own way
 * (app/api/aios/link-aanvragen), with the AIOS's own periods and links.
 *
 * The text says what the link is good for now: preferences until the
 * deadline, only looking at them once that has passed, the roster once
 * it is published.
 */

import { db } from '@/db/client';
import { getActivePeriods, type ActivePeriod } from '@/lib/activePeriod';
import { deadlinePassed } from '@/lib/periodInputGate';
import { mailBaseUrl } from '@/lib/baseUrl';
import { LINK_WAARSCHUWING, issuePersonLink } from '@/lib/periodInvitations';
import { getContactPlanner } from '@/lib/appSettings';
import { contactZin, deadlineTekst, naamInMail, type VerzendlijstBericht } from '@/lib/verzendlijst';

const VAN_PLANNER = 'Hierbij je nieuwe persoonlijke link voor het dienstrooster. Een eerdere link werkt niet meer.';

/** What the link opens, in the period's current state. */
export function periodeUitleg(period: ActivePeriod, now: Date = new Date()): string {
  if (period.status === 'GEPUBLICEERD') {
    // Swapping only once it is definitief (lib/swapEligibility.ts); until 2.27.0 this promised it for a voorlopig roster too.
    return period.definitief_op
      ? `Het rooster voor ${period.naam} is definitief. Via deze link bekijk je je diensten en kun je ruilen.`
      : `Het voorlopige rooster voor ${period.naam} staat klaar. Via deze link bekijk je je diensten. Ruilen kan als het rooster definitief is.`;
  }
  if (period.status === 'OPEN' && !deadlinePassed(period.deadline, now)) {
    return `Via deze link geef je je voorkeuren voor ${period.naam} door. Dat kan tot ${deadlineTekst(period.deadline)}.`;
  }
  return (
    `De deadline voor ${period.naam} is verstreken en de periode is gesloten. ` +
    'Je kunt je voorkeuren niet meer wijzigen. Via deze link kun je ze nog wel bekijken.'
  );
}

/**
 * The berichten for one person: one per achterwacht pool whose active period they take part in, each with a
 * fresh link. Never an AIOS pool: its participants are the AIOS's own to ask for (a link to
 * the achterwacht's page would be one it refuses). A pool contributes nothing when it has no
 * active period, or no address for links is known for it (no BASE_URL, no
 * invitations sent yet): the request's own Host header is never used,
 * anyone can forge it.
 *
 * `doorPlanner`: sent with "Nieuwe link sturen" at Namen en adressen (2.104.0), not asked for by the person.
 */
export function linkBerichten(personId: string, now: Date = new Date(), doorPlanner = false): { periode: string | null; periodId: string | null; berichten: VerzendlijstBericht[] } {
  const namen: string[] = [];
  const berichten: VerzendlijstBericht[] = [];
  const contact = getContactPlanner();
  let periodId: string | null = null;
  for (const period of getActivePeriods('ACHTERWACHT')) {
    const baseUrl = mailBaseUrl(period.id);
    if (!baseUrl) continue;

    const members = db
      .prepare(
        `SELECT DISTINCT p.id, p.codenaam
         FROM dienstrooster_pool_membership pm
         JOIN dienstrooster_person p ON p.id = pm.person_id
         WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ?
           AND p.actief = 1 AND p.rol = 'DEELNEMER' AND p.id = ?
         ORDER BY p.codenaam`
      )
      .all(period.pool_id, period.eind_datum, period.start_datum, personId) as Array<{ id: string; codenaam: string }>;
    if (members.length === 0) continue;

    const uitleg = periodeUitleg(period, now);
    namen.push(period.naam);
    periodId ??= period.id;
    for (const m of members) {
      berichten.push({
        soort: 'LINK_AANVRAAG' as const,
        codenaam: m.codenaam,
        onderwerp: `Je persoonlijke link voor het dienstrooster ${period.naam}`,
        tekst:
          `Beste ${naamInMail(m.codenaam)},\n\n${doorPlanner ? VAN_PLANNER : 'Je hebt je persoonlijke link voor het dienstrooster aangevraagd.'}\n\n` +
          `${uitleg}\n\n${issuePersonLink(m.id, period.id, baseUrl)}\n\n${LINK_WAARSCHUWING}\n\n` +
          (doorPlanner ? '' : 'Heb je dit niet zelf aangevraagd? Dan kun je deze e-mail negeren.\n\n') +
          `Heb je vragen? ${contactZin(contact)}`,
      });
    }
  }

  return { periode: namen.length > 0 ? namen.join(' en ') : null, periodId, berichten };
}
