/**
 * Publishing a roster happens in two steps.
 *
 * 1. Voorlopig (POST .../publish): the period becomes GEPUBLICEERD and
 *    everyone taking part gets their own shifts by mail, to check them.
 *    What was sent is kept (`voorlopig_rooster_json`).
 * 2. Definitief (POST .../finalize): the planner decides, by hand, that
 *    nobody objected (in practice after about two weeks; there is
 *    deliberately no timer). Corrections made in between are simply part
 *    of the roster by then. Everyone gets their final shifts by mail, with
 *    what changed for them since the voorlopige version.
 *
 * Both mails go through the verzendlijst (lib/verzendlijst.ts), one bericht
 * per person with a fresh personal link. Once definitief the roosterbureau
 * gets the whole roster in a mail too (sendRoosterbureauMail, 2.10.0). The roster itself is already
 * published when they go out: a mail that can't be sent is reported back
 * to the planner, never a reason to undo the publication.
 */

import { db } from '@/db/client';
import { buildVerzendlijst, contactZin, naamInMail, verzendlijstPersonen, type VerzendlijstBericht, type VerzendlijstSoort } from './verzendlijst';
import { DOORGEVEN_AAN } from './swapMailDetails';
import { achterwachtRoosterTekst, type RoosterTekst } from './roosterTekst';
import { huidigeIndeling, legHeleStandVast, roosterbureauStand, wisStand } from './roosterbureauStand';
import { LINK_VERVANGT, LINK_WAARSCHUWING, issuePersonLink, linkGrens } from './periodInvitations';
import { deadlineZinVoorlopig } from './definitiefDeadline';
import { formatSwapDate } from './swapMailDetails';
import { sendVerzendlijst, verzendlijstMailConfigured } from './verzendlijstMail';
import { getContactPlanner } from './appSettings';

export interface PublishedShift {
  person_id: string;
  datum: string;
  teller: string;
}

export interface PublicationPeriod {
  id: string;
  naam: string;
  pool_id: string;
  start_datum: string;
  eind_datum: string;
  /** 2.9.0: the date the roster is made definitief, the staff's deadline for remarks (lib/definitiefDeadline.ts). */
  definitief_deadline?: string | null;
}

const TELLER_LABELS: Record<string, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};

/** Every assignment of the period, by date. */
export function rosterSnapshot(periodId: string): PublishedShift[] {
  return db
    .prepare(
      `SELECT a.person_id, s.datum, st.teller
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ?
       ORDER BY s.datum, st.teller, a.person_id`
    )
    .all(periodId) as PublishedShift[];
}

/** The snapshot kept at the voorlopige publication; empty when there is none. */
export function readVoorlopigSnapshot(json: string | null): PublishedShift[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as PublishedShift[]) : [];
  } catch {
    return [];
  }
}

/** Everyone taking part: active, with a membership overlapping the period. */
export function publicationRecipients(period: PublicationPeriod): Array<{ person_id: string; codenaam: string }> {
  return db
    .prepare(
      `SELECT DISTINCT p.id AS person_id, p.codenaam
       FROM dienstrooster_pool_membership pm
       JOIN dienstrooster_person p ON p.id = pm.person_id
       WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1
       ORDER BY p.codenaam`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum) as Array<{ person_id: string; codenaam: string }>;
}

function shiftRegel(s: { datum: string; teller: string }): string {
  return `- ${formatSwapDate(s.datum)}: ${TELLER_LABELS[s.teller] ?? 'dienst'}`;
}

const key = (s: { datum: string; teller: string }) => `${s.datum}|${s.teller}`;

/** What one person gained and lost between two versions of the roster. */
export function shiftChanges(
  personId: string,
  voorlopig: PublishedShift[],
  definitief: PublishedShift[]
): { erbij: PublishedShift[]; eraf: PublishedShift[] } {
  const oud = voorlopig.filter((s) => s.person_id === personId);
  const nieuw = definitief.filter((s) => s.person_id === personId);
  const oudeKeys = new Set(oud.map(key));
  const nieuweKeys = new Set(nieuw.map(key));
  return {
    erbij: nieuw.filter((s) => !oudeKeys.has(key(s))),
    eraf: oud.filter((s) => !nieuweKeys.has(key(s))),
  };
}

/** The link and what goes with it, or nothing at all when there is no address to make links with (2.32.0). */
function linkBlok(personalLink: string | null): string {
  return personalLink ? `\n\nJe rooster in de app:\n${personalLink}\n\n${LINK_WAARSCHUWING}\n\n${LINK_VERVANGT.ROOSTER}` : '';
}

function dienstenBlok(eigen: PublishedShift[]): string {
  if (eigen.length === 0) return 'Je hebt in deze periode geen diensten.';
  const aantal = eigen.length === 1 ? '1 dienst' : `${eigen.length} diensten`;
  return `Je hebt ${aantal}:\n${eigen.map(shiftRegel).join('\n')}`;
}

/**
 * `contact`: the planner's contactadres (Mailinstellingen), so "laat het de planner weten" says where to
 * (audit per role R-05, 1.7.0). Without one the sentence stays as it was.
 */
export function voorlopigBericht(
  period: { naam: string; definitief_deadline?: string | null },
  codenaam: string,
  eigen: PublishedShift[],
  personalLink: string | null,
  contact: string | null = null
): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_VOORLOPIG',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `Voorlopig rooster ${period.naam}`,
    tekst: `Beste ${naamInMail(codenaam)},

Het voorlopige rooster voor ${period.naam} staat klaar. ${dienstenBlok(eigen)}

Kijk je diensten goed na. ${
      period.definitief_deadline
        ? deadlineZinVoorlopig(period.definitief_deadline, contact)
        : `Klopt er iets niet? Laat het de planner zo snel mogelijk weten${contact ? `: mail naar ${contact}` : ''}. Zonder reactie wordt dit rooster over ongeveer twee weken definitief. Je krijgt dan nog een bericht.`
    }${linkBlok(personalLink)}`,
  };
}

export function definitiefBericht(
  period: { naam: string },
  codenaam: string,
  eigen: PublishedShift[],
  changes: { erbij: PublishedShift[]; eraf: PublishedShift[] },
  personalLink: string | null,
  contact: string | null = null
): VerzendlijstBericht {
  const gewijzigd = changes.erbij.length > 0 || changes.eraf.length > 0;
  const wijzigingen = gewijzigd
    ? [
        'Sinds het voorlopige rooster is voor jou iets veranderd.',
        ...(changes.erbij.length > 0 ? [`Erbij gekomen:\n${changes.erbij.map(shiftRegel).join('\n')}`] : []),
        ...(changes.eraf.length > 0 ? [`Vervallen:\n${changes.eraf.map(shiftRegel).join('\n')}`] : []),
      ].join('\n\n')
    : 'Voor jou is er niets veranderd sinds het voorlopige rooster.';
  return {
    soort: 'ROOSTER_DEFINITIEF',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `Definitief rooster ${period.naam}`,
    tekst: `Beste ${naamInMail(codenaam)},

Het rooster voor ${period.naam} is nu definitief. ${dienstenBlok(eigen)}

${wijzigingen}

Wil je later toch een dienst ruilen? Dat kan via de app.${linkBlok(personalLink)}

Heb je vragen? ${contactZin(contact)}`,
  };
}

export type RosterMailResult =
  | { verstuurd: true; aantal: number }
  | { verstuurd: false; reden: 'NIET_INGESTELD' | 'MISLUKT'; melding: string };

/**
 * Mails everyone taking part their own shifts: the voorlopige roster, or the
 * definitieve one compared with `voorlopig`. Links need an address
 * (baseUrl); without one the mail goes out without a link.
 */
export async function sendRosterMail(
  soort: Extract<VerzendlijstSoort, 'ROOSTER_VOORLOPIG' | 'ROOSTER_DEFINITIEF'>,
  period: PublicationPeriod,
  baseUrl: string | null,
  voorlopig: PublishedShift[] = []
): Promise<RosterMailResult> {
  if (!verzendlijstMailConfigured()) {
    return {
      verstuurd: false,
      reden: 'NIET_INGESTELD',
      melding: 'Er is geen e-mail verstuurd, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.',
    };
  }
  const rooster = rosterSnapshot(period.id);
  const ontvangers = publicationRecipients(period);
  const contact = getContactPlanner();
  const grens = linkGrens();
  const berichten = db.transaction(() =>
    ontvangers.map((o) => {
      const eigen = rooster.filter((s) => s.person_id === o.person_id);
      const link = baseUrl ? issuePersonLink(o.person_id, period.id, baseUrl) : null;
      return soort === 'ROOSTER_VOORLOPIG'
        ? voorlopigBericht(period, o.codenaam, eigen, link, contact)
        : definitiefBericht(period, o.codenaam, eigen, shiftChanges(o.person_id, voorlopig, rooster), link, contact);
    })
  )();
  if (berichten.length === 0) return { verstuurd: true, aantal: 0 };

  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort, automatisch: false, periode: period.naam }, berichten),
    period.id,
    // Each one's older roster links lapse once the flow confirms their mail (2.32.0, lib/verzending.ts).
    baseUrl ? { soort: 'ROOSTER', grens } : null
  );
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `De e-mail is niet verstuurd: ${result.message}` };
  // A withdrawal mails only after a voorlopig roster that really went out (2.9.0).
  if (soort === 'ROOSTER_VOORLOPIG') {
    db.prepare('UPDATE dienstrooster_schedule_period SET voorlopig_gemaild_op = ? WHERE id = ?').run(new Date().toISOString(), period.id);
  }
  // Who got it, for a withdrawal later (2.9.1): the voorlopig and the definitief mail together.
  bewaarRoosterOntvangers(period.id, ontvangers.map((o) => o.person_id));
  return { verstuurd: true, aantal: result.aantal };
}

export type RoosterbureauMailResult =
  | { verstuurd: true }
  | { verstuurd: false; reden: 'NIET_INGESTELD' | 'MISLUKT'; melding: string };

/**
 * The mail to the codenaam Roosterbureau (2.10.0; as text since 2.11.0, the Excel attachment was dropped):
 * the definitieve roster, every dienst on a line of its own (lib/roosterTekst.ts). `personen` holds every
 * codenaam in it, so the flow puts the full names in (docs/verzendlijst-power-automate.md, stap 5).
 */
export function roosterbureauBericht(
  period: { naam: string; start_datum: string; eind_datum: string },
  rooster: RoosterTekst
): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_ROOSTERBUREAU',
    codenaam: DOORGEVEN_AAN,
    personen: verzendlijstPersonen(DOORGEVEN_AAN, rooster.codenamen).filter((c) => c !== DOORGEVEN_AAN),
    onderwerp: `Definitief rooster achterwacht ${period.naam}`,
    tekst: `Het rooster van de achterwacht voor ${period.naam} is definitief. Hieronder staat het hele rooster, van ${formatSwapDate(period.start_datum)} tot en met ${formatSwapDate(period.eind_datum)}: elke dienst op een eigen regel, met wie hem heeft.

Krijg je later een nieuwe versie, dan vervangt die deze. Een ruil krijg je zoals altijd in een aparte mail.

${rooster.regels.join('\n')}`,
  };
}

/**
 * Sends the definitieve roster to the roosterbureau (2.10.0), in its own verzendlijst of soort
 * ROOSTER_ROOSTERBUREAU. Right after "Definitief maken", without a step of its own, and again by hand from
 * the period page; the caller sees to it that the roster is definitief.
 */
export async function sendRoosterbureauMail(
  period: Pick<PublicationPeriod, 'id' | 'naam' | 'start_datum' | 'eind_datum'>
): Promise<RoosterbureauMailResult> {
  if (!verzendlijstMailConfigured()) {
    return {
      verstuurd: false,
      reden: 'NIET_INGESTELD',
      melding: 'Het roosterbureau heeft het rooster niet gekregen, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.',
    };
  }
  // What the mail says, read with its text: on success this is what the roosterbureau has (2.12.0).
  const indeling = huidigeIndeling(period.id);
  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort: 'ROOSTER_ROOSTERBUREAU', automatisch: false, periode: period.naam }, [
      roosterbureauBericht(period, achterwachtRoosterTekst(period.id)),
    ]),
    period.id
  );
  if (result.ok) legHeleStandVast(period.id, indeling);
  return result.ok
    ? { verstuurd: true }
    : { verstuurd: false, reden: 'MISLUKT', melding: `Het roosterbureau heeft het rooster niet gekregen: ${result.message}` };
}

function leesOntvangers(json: string | null | undefined): string[] | null {
  if (!json) return null;
  try {
    const lijst: unknown = JSON.parse(json);
    return Array.isArray(lijst) ? lijst.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

/** Adds these people to the ones the roster of this publication was mailed to (rooster_ontvangers_json). */
function bewaarRoosterOntvangers(periodId: string, personIds: string[]): void {
  db.transaction(() => {
    const rij = db.prepare('SELECT rooster_ontvangers_json FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
      | { rooster_ontvangers_json: string | null }
      | undefined;
    const samen = [...new Set([...(leesOntvangers(rij?.rooster_ontvangers_json) ?? []), ...personIds])];
    db.prepare('UPDATE dienstrooster_schedule_period SET rooster_ontvangers_json = ? WHERE id = ?').run(JSON.stringify(samen), periodId);
  })();
}

/**
 * Who a withdrawal mails (2.9.1, audit of 2.9.0): the people the roster was mailed to, with their codenaam
 * of today, active or not (they had the roster). Not whoever takes part now: someone added since never got
 * it. A publication from before 2.9.1 has no list: then everyone taking part, as 2.9.0 did.
 */
export function ingetrokkenOntvangers(
  period: PublicationPeriod & { rooster_ontvangers_json?: string | null }
): Array<{ person_id: string; codenaam: string }> {
  const ids = leesOntvangers(period.rooster_ontvangers_json);
  if (ids === null) return publicationRecipients(period);
  if (ids.length === 0) return [];
  return db
    .prepare(`SELECT id AS person_id, codenaam FROM dienstrooster_person WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY codenaam`)
    .all(...ids) as Array<{ person_id: string; codenaam: string }>;
}

/**
 * What a withdrawal means for the reader, in the mail and in the app (2.32.0, the planner's wording): a
 * voorlopig roster is made anew, a definitief one mostly comes back with a few changes.
 */
export function ingetrokkenTekst(periode: string, wasDefinitief: boolean): string {
  return wasDefinitief
    ? `Het definitieve rooster van ${periode} is ingetrokken. De planner past het aan. Je diensten uit dat rooster gelden nu niet meer.\n\n` +
        'Je krijgt bericht zodra het nieuwe rooster er is. Het kan zijn dat daarin maar een paar diensten anders zijn. Kijk je diensten dan toch allemaal na.'
    : `Het voorlopige rooster van ${periode} vervalt. Er volgt een nieuw rooster met een nieuwe dienstverdeling. ` +
        'Je diensten daarin kunnen heel anders zijn dan in het rooster dat je kreeg.\n\nJe krijgt bericht zodra het nieuwe rooster er is.';
}

/** The mail when a published roster is withdrawn (2.9.0, the planner's wish). No link: the roster is gone for now. */
export function ingetrokkenBericht(period: { naam: string }, codenaam: string, wasDefinitief: boolean, contact: string | null = null): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_INGETROKKEN',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `${wasDefinitief ? 'Rooster' : 'Voorlopig rooster'} ${period.naam} ingetrokken`,
    tekst: `Beste ${naamInMail(codenaam)},

${ingetrokkenTekst(period.naam, wasDefinitief)}

Heb je vragen? ${contactZin(contact)}`,
  };
}

/** The same for the roosterbureau, which got the whole definitieve roster (2.32.0, the planner's wish). */
export function ingetrokkenRoosterbureauBericht(period: { naam: string }): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_INGETROKKEN',
    codenaam: DOORGEVEN_AAN,
    personen: [],
    onderwerp: `Definitief rooster achterwacht ${period.naam} ingetrokken`,
    tekst: `Het definitieve rooster van de achterwacht voor ${period.naam} is ingetrokken. Het rooster dat je kreeg, geldt niet meer.

Je krijgt het hele rooster opnieuw zodra het weer definitief is.`,
  };
}

/**
 * Whether anyone got this roster by mail: the voorlopig mail (voorlopig_gemaild_op), or only the definitieve one,
 * sent again once mail was set up (2.32.0: they heard nothing of a withdrawal).
 */
export function roosterGemaild(period: { voorlopig_gemaild_op?: string | null; rooster_ontvangers_json?: string | null }): boolean {
  return Boolean(period.voorlopig_gemaild_op) || (leesOntvangers(period.rooster_ontvangers_json) ?? []).length > 0;
}

export type IngetrokkenMailResult =
  /** `aantal`: the people; `roosterbureau`: it was told too. */
  | { verstuurd: true; aantal: number; roosterbureau: boolean }
  | Extract<RosterMailResult, { verstuurd: false }>;

/**
 * After a withdrawal: a mail to whom the roster was mailed (ingetrokkenOntvangers), only when a mail with
 * the roster really went out (roosterGemaild, read before the withdrawal cleared it), and to the roosterbureau when it has this roster (2.32.0). The notice in the app goes regardless (the unpublish
 * route). One verzendlijst, so both go or neither does.
 */
export async function sendIngetrokkenMail(
  period: PublicationPeriod & { voorlopig_gemaild_op?: string | null; definitief_op?: string | null; rooster_ontvangers_json?: string | null }
): Promise<IngetrokkenMailResult | null> {
  const roosterbureau = Boolean(period.definitief_op) && roosterbureauStand(period.id).bekend;
  const gemaild = roosterGemaild(period);
  if (!gemaild && !roosterbureau) return null;
  if (!verzendlijstMailConfigured()) {
    return {
      verstuurd: false,
      reden: 'NIET_INGESTELD',
      melding: 'Er is geen e-mail verstuurd, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.',
    };
  }
  const contact = getContactPlanner();
  const aan = gemaild ? ingetrokkenOntvangers(period) : [];
  const berichten = [
    ...aan.map((o) => ingetrokkenBericht(period, o.codenaam, Boolean(period.definitief_op), contact)),
    ...(roosterbureau ? [ingetrokkenRoosterbureauBericht(period)] : []),
  ];
  if (berichten.length === 0) return { verstuurd: true, aantal: 0, roosterbureau: false };
  const result = await sendVerzendlijst(buildVerzendlijst({ soort: 'ROOSTER_INGETROKKEN', automatisch: false, periode: period.naam }, berichten), period.id);
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `De e-mail dat het rooster is ingetrokken, is niet verstuurd: ${result.message}` };
  // It has no roster any more: the next one goes whole.
  if (roosterbureau) wisStand(period.id);
  return { verstuurd: true, aantal: aan.length, roosterbureau };
}
