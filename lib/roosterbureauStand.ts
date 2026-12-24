/**
 * What the roosterbureau has of the achterwacht's definitief roster, and what changed since (2.12.0).
 *
 * The app keeps, per dienst, who the roosterbureau last got in a mail (dienstrooster_roosterbureau_stand):
 * the whole roster at Definitief maken and with "Naar het roosterbureau sturen", only the changed diensten
 * with "Wijzigingen versturen", and the two diensten of a swap once its RUIL_DOORGEVEN went out. The
 * changes are the difference between that and the roster now, so a change undone ("Ongedaan maken") is no
 * change, two changes to one dienst are one line, and a change by any route counts: nothing has to
 * remember to report itself. A mail that fails records nothing, so what it held stays open.
 *
 * No rows for a period: the app does not know which version the roosterbureau has (a roster made
 * definitief before 2.12.0, or one whose mail at Definitief maken failed). Then only the whole roster helps.
 *
 * The AIOS has its own copy (lib/aiosRoosterbureauStand.ts, docs/development/diensten.md, "Copied, not
 * changed"); the table is shared.
 */

import { db } from '@/db/client';
import { buildVerzendlijst, naamInMail, verzendlijstPersonen, type VerzendlijstBericht } from './verzendlijst';
import { sendVerzendlijst, verzendlijstMailConfigured } from './verzendlijstMail';
import { DOORGEVEN_AAN, formatSwapDate } from './swapMailDetails';
import { DIENST, NIEMAND } from './roosterTekst';

export interface RoosterbureauWijziging {
  slot_id: string;
  datum: string;
  teller: string;
  feestdag_naam: string | null;
  was_id: string | null;
  was: string | null;
  nu_id: string | null;
  nu: string | null;
}

export interface RoosterbureauStand {
  definitief: boolean;
  /** False: the app does not know which version the roosterbureau has. */
  bekend: boolean;
  /** When the roosterbureau last got something of this roster from the app. */
  verstuurd_op: string | null;
  /** Empty unless definitief and bekend. */
  wijzigingen: RoosterbureauWijziging[];
}

export interface StandRij {
  slot_id: string;
  person_id: string | null;
}

function isDefinitief(periodId: string): boolean {
  const p = db.prepare('SELECT status, definitief_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
    | { status: string; definitief_op: string | null }
    | undefined;
  return Boolean(p && p.status === 'GEPUBLICEERD' && p.definitief_op);
}

function laatstVerstuurd(periodId: string): string | null {
  return (db.prepare('SELECT MAX(verstuurd_op) AS op FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').get(periodId) as { op: string | null })
    .op;
}

export function roosterbureauStand(periodId: string): RoosterbureauStand {
  const definitief = isDefinitief(periodId);
  const verstuurd_op = laatstVerstuurd(periodId);
  const bekend = verstuurd_op !== null;
  if (!definitief || !bekend) return { definitief, bekend, verstuurd_op, wijzigingen: [] };
  const wijzigingen = db
    .prepare(
      `SELECT s.id AS slot_id, s.datum, s.feestdag_naam, st.teller,
              rb.person_id AS was_id, pw.codenaam AS was, a.person_id AS nu_id, pn.codenaam AS nu
       FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.schedule_version_id = s.period_id
       LEFT JOIN dienstrooster_roosterbureau_stand rb ON rb.period_id = s.period_id AND rb.slot_id = s.id
       LEFT JOIN dienstrooster_person pw ON pw.id = rb.person_id
       LEFT JOIN dienstrooster_person pn ON pn.id = a.person_id
       WHERE s.period_id = ? AND a.person_id IS NOT rb.person_id
       ORDER BY s.datum, st.teller`
    )
    .all(periodId) as RoosterbureauWijziging[];
  return { definitief, bekend, verstuurd_op, wijzigingen };
}

/** Who has each dienst now: what a mail with the whole roster says, read when it is built. */
export function huidigeIndeling(periodId: string): StandRij[] {
  return db
    .prepare(
      `SELECT s.id AS slot_id, a.person_id
       FROM dienstrooster_shift_slot s
       LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.schedule_version_id = s.period_id
       WHERE s.period_id = ?`
    )
    .all(periodId) as StandRij[];
}

/** The whole roster went out: this is all the roosterbureau has. */
export function legHeleStandVast(periodId: string, rijen: StandRij[], op = new Date().toISOString()): void {
  const zet = db.prepare('INSERT INTO dienstrooster_roosterbureau_stand (period_id, slot_id, person_id, verstuurd_op) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(periodId);
    for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, op);
  })();
}

/** The roosterbureau was told the roster is withdrawn (2.32.0): it has none any more. */
export function wisStand(periodId: string): void {
  db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(periodId);
}

/**
 * Some diensten went out (changes, or a swap passed on). Only on top of a known stand: a few rows alone
 * would make every other dienst read as a change.
 */
export function legStandVast(periodId: string, rijen: StandRij[], op = new Date().toISOString()): void {
  if (laatstVerstuurd(periodId) === null) return;
  const zet = db.prepare(
    `INSERT INTO dienstrooster_roosterbureau_stand (period_id, slot_id, person_id, verstuurd_op) VALUES (?, ?, ?, ?)
     ON CONFLICT(period_id, slot_id) DO UPDATE SET person_id = excluded.person_id, verstuurd_op = excluded.verstuurd_op`
  );
  db.transaction(() => {
    for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, op);
  })();
}

/** "zaterdag 6 maart 2027, weekenddienst: was staf03, nu staf07". */
export function wijzigingRegel(w: Pick<RoosterbureauWijziging, 'datum' | 'teller' | 'feestdag_naam' | 'was' | 'nu'>): string {
  const feestdag = w.feestdag_naam ? ` (${w.feestdag_naam})` : '';
  return `${formatSwapDate(w.datum)}${feestdag}, ${DIENST[w.teller] ?? w.teller.toLowerCase()}: was ${w.was ? naamInMail(w.was) : NIEMAND}, nu ${w.nu ? naamInMail(w.nu) : NIEMAND}`;
}

export function wijzigingenBericht(period: { naam: string }, wijzigingen: RoosterbureauWijziging[]): VerzendlijstBericht {
  const codenamen = [...new Set(wijzigingen.flatMap((w) => [w.was, w.nu]).filter((c): c is string => Boolean(c)))];
  const een = wijzigingen.length === 1;
  return {
    soort: 'ROOSTER_ROOSTERBUREAU',
    codenaam: DOORGEVEN_AAN,
    personen: verzendlijstPersonen(DOORGEVEN_AAN, codenamen).filter((c) => c !== DOORGEVEN_AAN),
    onderwerp: `Wijziging rooster achterwacht ${period.naam}`,
    tekst: `Het definitieve rooster van de achterwacht voor ${period.naam} is gewijzigd. Hieronder ${een ? 'staat de wijziging' : 'staan de wijzigingen'} sinds de vorige versie die je kreeg, elke dienst op een eigen regel.

De rest van het rooster blijft zoals het was.

${wijzigingen.map(wijzigingRegel).join('\n')}`,
  };
}

export type WijzigingenResult =
  | { verstuurd: true; aantal: number }
  | { verstuurd: false; reden: 'NIET_INGESTELD' | 'ONBEKEND' | 'NIETS' | 'MISLUKT'; melding: string };

export const GEEN_MAIL_ROOSTERBUREAU =
  'Er kan geen e-mail naar het roosterbureau, omdat automatisch versturen nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.';

/**
 * Mails the roosterbureau the changes the planner saw (`slotIds`): only those that still differ, so a change
 * undone in the meantime is not sent and one made in the meantime waits for its own turn.
 */
export async function sendRoosterbureauWijzigingen(period: { id: string; naam: string }, slotIds: string[]): Promise<WijzigingenResult> {
  if (!verzendlijstMailConfigured()) return { verstuurd: false, reden: 'NIET_INGESTELD', melding: GEEN_MAIL_ROOSTERBUREAU };
  const stand = roosterbureauStand(period.id);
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
  const result = await sendVerzendlijst(
    buildVerzendlijst({ soort: 'ROOSTER_ROOSTERBUREAU', automatisch: false, periode: period.naam }, [wijzigingenBericht(period, lijst)]),
    period.id
  );
  if (!result.ok) return { verstuurd: false, reden: 'MISLUKT', melding: `Het roosterbureau heeft de wijzigingen niet gekregen: ${result.message}` };
  legStandVast(
    period.id,
    lijst.map((w) => ({ slot_id: w.slot_id, person_id: w.nu_id }))
  );
  return { verstuurd: true, aantal: lijst.length };
}
