/**
 * What the roosterbureau has of the AIOS's definitief roster, and what changed since (2.12.0). The AIOS's
 * own copy of lib/roosterbureauStand.ts (docs/development/diensten.md, "Copied, not changed"); the table
 * dienstrooster_roosterbureau_stand is shared.
 *
 * Per dienst who the roosterbureau last got in a mail: the whole roster at Definitief maken and with "Naar het
 * roosterbureau sturen", only the changed diensten with "Wijzigingen versturen", and the diensten of a swap
 * once its RUIL_DOORGEVEN went out (lib/aiosRuilMail.ts). The changes are the difference with the roster now:
 * a change undone is no change, two changes to one dienst are one line, and a mail that fails records nothing.
 * No rows: the app does not know which version the roosterbureau has; only the whole roster helps then.
 */

import { db } from '@/db/client';
import { aiosNaamInMail, buildVerzendlijst, verzendlijstPersonen, type VerzendlijstBericht } from '@/lib/aiosVerzendlijst';
import { verstuurAiosVerzendlijst, aiosMailIngesteld } from '@/lib/aiosMail';
import { aiosIsDefinitief } from '@/lib/aiosDefinitief';
import { aiosPeriodeInOnderwerp, formatSwapDate } from '@/lib/aiosTeksten';
import { DOORGEVEN_AAN } from '@/lib/aiosRuilen';
import { AIOS_NIEMAND } from '@/lib/aiosRoosterTekst';

export interface AiosRoosterbureauWijziging {
  slot_id: string;
  datum: string;
  feestdag_naam: string | null;
  /** "dagdienst 08:30 tot 18:12", as in the mail with the whole roster (lib/aiosRoosterTekst.ts). */
  dienst: string;
  was_id: string | null;
  was: string | null;
  nu_id: string | null;
  nu: string | null;
}

export interface AiosRoosterbureauStand {
  definitief: boolean;
  bekend: boolean;
  verstuurd_op: string | null;
  wijzigingen: AiosRoosterbureauWijziging[];
}

export interface AiosStandRij {
  slot_id: string;
  person_id: string | null;
}

function laatstVerstuurd(periodId: string): string | null {
  return (db.prepare('SELECT MAX(verstuurd_op) AS op FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').get(periodId) as { op: string | null })
    .op;
}

export function aiosRoosterbureauStand(periodId: string): AiosRoosterbureauStand {
  const definitief = aiosIsDefinitief(periodId);
  const verstuurd_op = laatstVerstuurd(periodId);
  const bekend = verstuurd_op !== null;
  if (!definitief || !bekend) return { definitief, bekend, verstuurd_op, wijzigingen: [] };
  const rijen = db
    .prepare(
      `SELECT sl.id AS slot_id, sl.datum, sl.feestdag_naam, st.code, st.naam, st.start_tijd, st.eind_tijd, sl.shift_block_id,
              rb.person_id AS was_id, pw.codenaam AS was, a.person_id AS nu_id, pn.codenaam AS nu
       FROM dienstrooster_shift_slot sl
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = sl.id AND a.schedule_version_id = sl.period_id
       LEFT JOIN dienstrooster_roosterbureau_stand rb ON rb.period_id = sl.period_id AND rb.slot_id = sl.id
       LEFT JOIN dienstrooster_person pw ON pw.id = rb.person_id
       LEFT JOIN dienstrooster_person pn ON pn.id = a.person_id
       WHERE sl.period_id = ? AND st.code IS NOT NULL AND a.person_id IS NOT rb.person_id
       ORDER BY sl.datum, st.start_tijd, st.eind_tijd`
    )
    .all(periodId) as Array<{
    slot_id: string;
    datum: string;
    feestdag_naam: string | null;
    code: string;
    naam: string;
    start_tijd: string;
    eind_tijd: string;
    shift_block_id: string | null;
    was_id: string | null;
    was: string | null;
    nu_id: string | null;
    nu: string | null;
  }>;
  const wijzigingen = rijen.map((r) => ({
    slot_id: r.slot_id,
    datum: r.datum,
    feestdag_naam: r.feestdag_naam,
    // As lib/aiosRoosterTekst.ts names it: the second night of New Year's Eve has no block.
    dienst: `${r.code === 'ND' && r.shift_block_id === null ? 'tweede nachtdienst' : r.naam.toLowerCase()} ${r.start_tijd} tot ${r.eind_tijd}`,
    was_id: r.was_id,
    was: r.was,
    nu_id: r.nu_id,
    nu: r.nu,
  }));
  return { definitief, bekend, verstuurd_op, wijzigingen };
}

/** Who has each AIOS dienst now: what a mail with the whole roster says, read when it is built. */
export function aiosHuidigeIndeling(periodId: string): AiosStandRij[] {
  return db
    .prepare(
      `SELECT sl.id AS slot_id, a.person_id
       FROM dienstrooster_shift_slot sl
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = sl.id AND a.schedule_version_id = sl.period_id
       WHERE sl.period_id = ? AND st.code IS NOT NULL`
    )
    .all(periodId) as AiosStandRij[];
}

export function legAiosHeleStandVast(periodId: string, rijen: AiosStandRij[], op = new Date().toISOString()): void {
  const zet = db.prepare('INSERT INTO dienstrooster_roosterbureau_stand (period_id, slot_id, person_id, verstuurd_op) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(periodId);
    for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, op);
  })();
}

/** The roosterbureau was told the roster is withdrawn (2.32.0): it has none any more. */
export function wisAiosStand(periodId: string): void {
  db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(periodId);
}

/** Some diensten went out. Only on top of a known stand: a few rows alone would make every other dienst a change. */
export function legAiosStandVast(periodId: string, rijen: AiosStandRij[], op = new Date().toISOString()): void {
  if (laatstVerstuurd(periodId) === null) return;
  const zet = db.prepare(
    `INSERT INTO dienstrooster_roosterbureau_stand (period_id, slot_id, person_id, verstuurd_op) VALUES (?, ?, ?, ?)
     ON CONFLICT(period_id, slot_id) DO UPDATE SET person_id = excluded.person_id, verstuurd_op = excluded.verstuurd_op`
  );
  db.transaction(() => {
    for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, op);
  })();
}

/** "maandag 7 juli 2094, nachtdienst 22:30 tot 08:30: was aios03, nu aios05". */
export function aiosWijzigingRegel(w: Pick<AiosRoosterbureauWijziging, 'datum' | 'feestdag_naam' | 'dienst' | 'was' | 'nu'>): string {
  const feestdag = w.feestdag_naam ? ` (${w.feestdag_naam})` : '';
  return `${formatSwapDate(w.datum)}${feestdag}, ${w.dienst}: was ${w.was ? aiosNaamInMail(w.was) : AIOS_NIEMAND}, nu ${w.nu ? aiosNaamInMail(w.nu) : AIOS_NIEMAND}`;
}

export function aiosWijzigingenBericht(period: { naam: string }, wijzigingen: AiosRoosterbureauWijziging[]): VerzendlijstBericht {
  const codenamen = [...new Set(wijzigingen.flatMap((w) => [w.was, w.nu]).filter((c): c is string => Boolean(c)))];
  const een = wijzigingen.length === 1;
  return {
    soort: 'ROOSTER_ROOSTERBUREAU',
    codenaam: DOORGEVEN_AAN,
    personen: verzendlijstPersonen(DOORGEVEN_AAN, codenamen).filter((c) => c !== DOORGEVEN_AAN),
    onderwerp: `Wijziging rooster ${aiosPeriodeInOnderwerp(period.naam)}`,
    tekst: `Het definitieve rooster van de AIOS voor ${period.naam} is gewijzigd. Hieronder ${een ? 'staat de wijziging' : 'staan de wijzigingen'} sinds de vorige versie die je kreeg, elke dienst op een eigen regel.

De rest van het rooster blijft zoals het was.

${wijzigingen.map(aiosWijzigingRegel).join('\n')}`,
  };
}

export type AiosWijzigingenUitslag =
  | { verstuurd: true; aantal: number }
  | { verstuurd: false; reden: 'NIET_INGESTELD' | 'ONBEKEND' | 'NIETS' | 'MISLUKT'; melding: string };

export const AIOS_GEEN_MAIL_ROOSTERBUREAU =
  'Er kan geen e-mail naar het roosterbureau, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.';

/** Mails the roosterbureau the changes the planner saw (`slotIds`) that still differ. */
export async function mailAiosRoosterbureauWijzigingen(period: { id: string; naam: string }, slotIds: string[]): Promise<AiosWijzigingenUitslag> {
  if (!aiosMailIngesteld()) return { verstuurd: false, reden: 'NIET_INGESTELD', melding: AIOS_GEEN_MAIL_ROOSTERBUREAU };
  const stand = aiosRoosterbureauStand(period.id);
  if (!stand.bekend) {
    return {
      verstuurd: false,
      reden: 'ONBEKEND',
      melding: 'Het is niet bekend welke versie van het rooster het roosterbureau heeft. Stuur het hele rooster met Naar het roosterbureau sturen.',
    };
  }
  const gekozen = new Set(slotIds);
  const lijst = stand.wijzigingen.filter((w) => gekozen.has(w.slot_id));
  if (lijst.length === 0) {
    return { verstuurd: false, reden: 'NIETS', melding: 'Het roosterbureau heeft deze wijzigingen al of ze zijn intussen ongedaan gemaakt.' };
  }
  const uit = await verstuurAiosVerzendlijst(
    buildVerzendlijst({ soort: 'ROOSTER_ROOSTERBUREAU', automatisch: false, periode: period.naam }, [aiosWijzigingenBericht(period, lijst)]),
    period.id
  );
  if (!uit.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `Het roosterbureau heeft de wijzigingen niet gekregen: ${uit.message}` };
  legAiosStandVast(
    period.id,
    lijst.map((w) => ({ slot_id: w.slot_id, person_id: w.nu_id }))
  );
  return { verstuurd: true, aantal: lijst.length };
}
