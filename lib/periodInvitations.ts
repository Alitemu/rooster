/**
 * Personal links for everyone taking part in a period, and the invitation
 * text that carries them.
 *
 * Shared by the invitations CSV download and the automatic verzendlijst
 * (lib/verzendlijst.ts), so both reach exactly the same people. Each call
 * issues a fresh link per person, alongside any link they already have:
 * the plaintext token is never stored, so an existing one can't be read
 * back (see the invitations route for why earlier links stay valid).
 */

import { db } from '@/db/client';
import { TELLERS, type MemberTarget, type Teller } from '@/lib/rosterBands';
import { bereikInWoorden } from '@/lib/bereikInWoorden';
import { generateAccessToken, hashToken } from './auth';
import { contactZin, deadlineTekst, naamInMail, verzendlijstPersonen, type VerzendlijstBericht } from './verzendlijst';

export interface InvitationPeriod {
  id: string;
  naam: string;
  status: string;
  deadline: string;
  pool_id: string;
  start_datum: string;
  eind_datum: string;
}

export function getInvitationPeriod(periodId: string): InvitationPeriod | undefined {
  return db
    .prepare('SELECT id, naam, status, deadline, pool_id, start_datum, eind_datum FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as InvitationPeriod | undefined;
}

/** Active members whose membership overlaps the period, each with a freshly issued link. */
export function issuePeriodLinks(
  period: InvitationPeriod,
  baseUrl: string
): Array<{ personId: string; codenaam: string; personalLink: string }> {
  const members = db
    .prepare(
      `SELECT DISTINCT p.id, p.codenaam
       FROM dienstrooster_pool_membership pm
       JOIN dienstrooster_person p ON p.id = pm.person_id
       WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1
       ORDER BY p.codenaam ASC`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum) as Array<{ id: string; codenaam: string }>;

  return db.transaction(() =>
    members.map((member) => ({
      personId: member.id,
      codenaam: member.codenaam,
      personalLink: issuePersonLink(member.id, period.id, baseUrl),
    }))
  )();
}

/**
 * Remembers the address a planner issued this period's links under, for
 * automatic reminders, which run without a request to take it from.
 */
export function rememberBaseUrl(periodId: string, baseUrl: string): void {
  db.prepare('UPDATE dienstrooster_schedule_period SET basis_url = ? WHERE id = ?').run(baseUrl, periodId);
}

/**
 * The two kinds of personal link (2.9.0, the planner's choice): ROOSTER from the invitation, reminders,
 * the roster mails, Link kwijt? and a link the beheerder makes; RUIL from the mails about a swap. Both
 * open the same page with the same rights.
 */
export type LinkSoort = 'ROOSTER' | 'RUIL';

/** Under every link in a mail (the planner's wording): which links it replaces. */
export const LINK_VERVANGT: Record<LinkSoort, string> = {
  ROOSTER: 'Deze link vervangt je eerdere links voor het rooster. Oudere links vervallen en werken niet meer.',
  RUIL: 'Deze link vervangt je eerdere links uit mails over ruilen. Oudere links vervallen en werken niet meer.',
};

/** Under a link in a mail: whoever has it can do what that person can. */
export const LINK_WAARSCHUWING = 'Deze link is alleen voor jou. Stuur hem niet door.';

/** What a mailing with new links gives along (lib/verzendlijstMail.ts), so the older ones lapse once it arrived. */
export interface NieuweLinks {
  soort: LinkSoort;
  /** linkGrens(), taken before the links of the mailing were made. */
  grens: number;
}

/**
 * One fresh personal link for one person and period. The older ones of its kind keep working until the
 * flow confirms that this person was mailed (2.32.0, the planner's rule; lib/verzending.ts calls
 * laatOudereLinksVervallen then). Revoking them here, or as soon as the verzendlijst was sent, would leave
 * someone without a working link whenever the flow is off or their mail fails.
 */
export function issuePersonLink(personId: string, periodId: string, baseUrl: string, soort: LinkSoort = 'ROOSTER'): string {
  const token = generateAccessToken();
  db.prepare(
    `INSERT INTO dienstrooster_person_access_link
       (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op, soort)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), personId, periodId, hashToken(token), new Date().toISOString(), soort);
  return `${baseUrl}/person/${token}`;
}

/**
 * The last link made so far (its rowid). A sender takes it before making the links of its mail: those come
 * after it, and so does a link someone asks with Link kwijt? while the mail is on its way (2.9.1).
 */
export function linkGrens(): number {
  return (db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM dienstrooster_person_access_link').get() as { m: number }).m;
}

/**
 * After the flow confirmed a mail with a new link: this person's working links of this kind for this period that
 * were made before the mail's (rowid up to `grens`, from linkGrens) lapse (2.9.0, the planner's rule). They
 * get ingetrokken_op and vervangen_op. The mail's link stays, and so does one made after it: it used to be
 * "only the newest stays", which took the link in the mail away when a Link kwijt? came in while the mail
 * was on its way (2.9.1, audit of 2.9.0). Only when a newer working link is there, so nobody is left
 * without one. No session ends: whoever is in the app stays in (lib/auth-context.ts asks for a working link
 * of the person); only an older link can no longer log in.
 */
export function laatOudereLinksVervallen(personId: string, periodId: string, soort: LinkSoort, grens: number, nu: string = new Date().toISOString()): number {
  return db
    .prepare(
      `UPDATE dienstrooster_person_access_link SET ingetrokken_op = ?, vervangen_op = ?
       WHERE person_id = ? AND geldt_voor_periode_id = ? AND soort = ? AND ingetrokken_op IS NULL AND rowid <= ?
         AND EXISTS (SELECT 1 FROM dienstrooster_person_access_link
                     WHERE person_id = ? AND geldt_voor_periode_id = ? AND soort = ? AND ingetrokken_op IS NULL AND rowid > ?)`
    )
    .run(nu, nu, personId, periodId, soort, grens, personId, periodId, soort, grens).changes;
}

/** "donderdag 24 september 2026 om 17:00", as in every other mail (lib/verzendlijst.ts). */
export function formatDeadline(deadline: string): string {
  return deadlineTekst(deadline);
}

const TELLER_ENKELVOUD: Record<Teller, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};
const TELLER_MEERVOUD: Record<Teller, string> = {
  AVOND: 'avonddiensten',
  WEEKEND: 'weekenddiensten',
  FEESTDAG: 'feestdagdiensten',
};

/**
 * "Naar verwachting krijg je 8 of 9 avonddiensten en hoogstens 2 weekenddiensten. Dat is
 * een indicatie. ...": each streefbereik (computeMemberTargets, so deeltijd, instroom
 * and saldo are in it) in the words the planner's page uses (lib/bereikInWoorden.ts),
 * explicitly an estimate - the final bands are only fixed at generation, when the
 * fellows (lib/fellows.ts) are known. A counter with nothing to expect, and a fellow's
 * weekend, are left out. Empty when there is nothing to say. Until 2.1.0 it named the
 * top of each range as "ongeveer": all 30 of a period got fewer than that (R2-01).
 */
export function indicatieTekst(target: Record<Teller, MemberTarget> | undefined): string {
  if (!target) return '';
  const delen = TELLERS.filter((t) => !target[t].fellow && target[t].max > 0).map((t) =>
    bereikInWoorden(target[t].min, target[t].max, TELLER_ENKELVOUD[t], TELLER_MEERVOUD[t])
  );
  if (delen.length === 0) return '';
  const opsomming = delen.length === 1 ? delen[0] : `${delen.slice(0, -1).join(', ')} en ${delen[delen.length - 1]}`;
  return (
    `Naar verwachting krijg je ${opsomming}. ` +
    'Dat is een indicatie. Het precieze aantal hangt af van de invulling van iedereen.'
  );
}

/** The app's start page, from a personal link (<base>/person/<token>). */
function startpagina(personalLink: string): string {
  return personalLink.replace(/\/person\/[^/]+$/, '') || personalLink;
}

export function invitationBericht(
  period: InvitationPeriod,
  codenaam: string,
  personalLink: string,
  indicatie = '',
  contact: string | null = null
): VerzendlijstBericht {
  return {
    soort: 'UITNODIGING',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `Geef je voorkeuren door voor ${period.naam}`,
    tekst: `Beste ${naamInMail(codenaam)},

Het rooster voor ${period.naam} wordt gemaakt. Geef via je persoonlijke link aan op welke dagen je liever wel of juist niet werkt.
${indicatie ? `\n${indicatie}\n` : ''}
Je persoonlijke link:
${personalLink}

Je voorkeuren moeten uiterlijk ${formatDeadline(period.deadline)} binnen zijn.

Werk je vaste dagen niet? Of heb je vakantie of ander verlof? Geef dat op bij de eerste stap, Deeltijd. Die dagen worden dan automatisch geblokkeerd.

${LINK_VERVANGT.ROOSTER}

${LINK_WAARSCHUWING} Ben je hem kwijt? Op ${startpagina(personalLink)} vraag je bij "Link kwijt?" een nieuwe aan met je werk-e-mailadres.

Heb je vragen? ${contactZin(contact)}`,
  };
}
