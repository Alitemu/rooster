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
 * per person with a fresh personal link. The roster itself is already
 * published when they go out: a mail that can't be sent is reported back
 * to the planner, never a reason to undo the publication.
 */

import { db } from '@/db/client';
import { buildVerzendlijst, verzendlijstPersonen, type VerzendlijstBericht, type VerzendlijstSoort } from './verzendlijst';
import { LINK_VERVANGT, houdAlleenNieuwsteLink, issuePersonLink } from './periodInvitations';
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
    tekst: `Beste ${codenaam},

Het voorlopige rooster voor ${period.naam} staat klaar. ${dienstenBlok(eigen)}

Kijk je diensten goed na. ${
      period.definitief_deadline
        ? deadlineZinVoorlopig(period.definitief_deadline, contact)
        : `Klopt er iets niet? Laat het de planner zo snel mogelijk weten${contact ? `: mail naar ${contact}` : ''}. Zonder reactie wordt dit rooster over ongeveer twee weken definitief. Je krijgt dan nog een bericht.`
    }
${personalLink ? `\nJe rooster in de app:\n${personalLink}\n` : ''}
Deze link is alleen voor jou. Stuur hem niet door.${personalLink ? `\n\n${LINK_VERVANGT.ROOSTER}` : ''}`,
  };
}

export function definitiefBericht(
  period: { naam: string },
  codenaam: string,
  eigen: PublishedShift[],
  changes: { erbij: PublishedShift[]; eraf: PublishedShift[] },
  personalLink: string | null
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
    tekst: `Beste ${codenaam},

Het rooster voor ${period.naam} is nu definitief. ${dienstenBlok(eigen)}

${wijzigingen}

Wil je later toch een dienst ruilen? Dat kan via de app.
${personalLink ? `\nJe rooster in de app:\n${personalLink}\n` : ''}
Deze link is alleen voor jou. Stuur hem niet door.${personalLink ? `\n\n${LINK_VERVANGT.ROOSTER}` : ''}`,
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
  const berichten = db.transaction(() =>
    ontvangers.map((o) => {
      const eigen = rooster.filter((s) => s.person_id === o.person_id);
      const link = baseUrl ? issuePersonLink(o.person_id, period.id, baseUrl) : null;
      return soort === 'ROOSTER_VOORLOPIG'
        ? voorlopigBericht(period, o.codenaam, eigen, link, contact)
        : definitiefBericht(period, o.codenaam, eigen, shiftChanges(o.person_id, voorlopig, rooster), link);
    })
  )();
  if (berichten.length === 0) return { verstuurd: true, aantal: 0 };

  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort, automatisch: false, periode: period.naam }, berichten)
  );
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `De e-mail is niet verstuurd: ${result.message}` };
  // Sent: each one's older roster links lapse (2.9.0, lib/periodInvitations.ts houdAlleenNieuwsteLink).
  if (baseUrl) for (const o of ontvangers) houdAlleenNieuwsteLink(o.person_id, period.id, 'ROOSTER');
  // A withdrawal mails only after a voorlopig roster that really went out (2.9.0).
  if (soort === 'ROOSTER_VOORLOPIG') {
    db.prepare('UPDATE dienstrooster_schedule_period SET voorlopig_gemaild_op = ? WHERE id = ?').run(new Date().toISOString(), period.id);
  }
  return { verstuurd: true, aantal: result.aantal };
}

/** The mail when a published roster is withdrawn (2.9.0, the planner's wish). No link: the roster is gone for now. */
export function ingetrokkenBericht(period: { naam: string }, codenaam: string, wasDefinitief: boolean): VerzendlijstBericht {
  return {
    soort: 'ROOSTER_INGETROKKEN',
    codenaam,
    personen: verzendlijstPersonen(codenaam),
    onderwerp: `${wasDefinitief ? 'Rooster' : 'Voorlopig rooster'} ${period.naam} ingetrokken`,
    tekst: `Beste ${codenaam},

Het ${wasDefinitief ? 'definitieve' : 'voorlopige'} rooster van ${period.naam} is ingetrokken. De diensten uit de eerdere mail gelden niet meer.

Je krijgt bericht zodra er een nieuw rooster staat.

Heb je vragen? Neem dan contact op met de planner.`,
  };
}

/**
 * After a withdrawal: a mail to everyone taking part, only when the mail with the voorlopig roster really
 * went out (voorlopig_gemaild_op, read before the withdrawal cleared it). The notice in the app goes
 * regardless (the unpublish route).
 */
export async function sendIngetrokkenMail(
  period: PublicationPeriod & { voorlopig_gemaild_op?: string | null; definitief_op?: string | null }
): Promise<RosterMailResult | null> {
  if (!period.voorlopig_gemaild_op) return null;
  if (!verzendlijstMailConfigured()) {
    return {
      verstuurd: false,
      reden: 'NIET_INGESTELD',
      melding: 'Er is geen e-mail verstuurd, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.',
    };
  }
  const berichten = publicationRecipients(period).map((o) => ingetrokkenBericht(period, o.codenaam, Boolean(period.definitief_op)));
  if (berichten.length === 0) return { verstuurd: true, aantal: 0 };
  const result = await sendVerzendlijst(buildVerzendlijst({ soort: 'ROOSTER_INGETROKKEN', automatisch: false, periode: period.naam }, berichten));
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `De e-mail is niet verstuurd: ${result.message}` };
  return { verstuurd: true, aantal: result.aantal };
}
