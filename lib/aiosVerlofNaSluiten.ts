/**
 * Leave and part-time days of an AIOS against a quarter that no longer takes preferences (2.27.0): the AIOS's copy
 * of lib/verlofNaSluiten.ts (docs/development/diensten.md, "Copied, not changed"), for AIOS periods only.
 *
 * lib/aiosSync.ts writes them into a quarter that is open and before its deadline. After that:
 * - whoever saves it is told, for every quarter it concerns, with the diensten on those days (`aiosVerlofNaSluiten`);
 * - a quarter that takes preferences again catches up (`haalAiosVerlofIn`);
 * - an AIOS who comes to take part on new days gets theirs there whatever the status (`zetAiosVerlofOpNieuweDagen`);
 * - the check before publishing names the diensten that ended up on leave entered too late (`aiosDienstenOpLaatVerlof`).
 *
 * What differs from the achterwacht: a part-time day of an AIOS is its uitloopdienst and its evening. The generation
 * reads the patterns themselves for the uitloopdienst and the fte (lib/aiosSolverInvoer.ts), so until the roster is
 * made only the evening is missed.
 */

import { db } from '@/db/client';
import { deadlinePassed } from '@/lib/aiosInvoer';
import {
  patroonDekt,
  syncAiosPeriode,
  verzoenAiosAfwezigheid,
  verzoenAiosPatroon,
  type AiosAfwezigheidRij,
  type AiosPatroonRij,
  type DagBereik,
} from '@/lib/aiosSync';
import { localIsoDate } from '@/lib/localDate';

export type DagTest = (datum: string, isoWeek: number) => boolean;

export const inAiosVerlof =
  (a: { van_datum: string; tot_datum: string }): DagTest =>
  (datum) =>
    datum >= a.van_datum && datum <= a.tot_datum;

export const inAiosPatroon =
  (p: { weekdag: string; frequentie: string; geldig_vanaf: string; geldig_tot: string }): DagTest =>
  (datum, isoWeek) =>
    patroonDekt(p as Parameters<typeof patroonDekt>[0], datum, isoWeek);

const NOOIT: DagTest = () => false;

interface Periode {
  id: string;
  pool_id: string;
  naam: string;
  status: string;
  deadline: string;
  start_datum: string;
}

interface Slot {
  datum: string;
  iso_week: number;
  code: string;
  niveau: string | null;
  bron: string | null;
  dienst: string | null;
}

/**
 * What to say after leave or a part-time day was saved, changed or removed (`was` and `wordt`, null for none), or
 * undefined when every quarter it touches took it. Call it after the change. An AIOS is not told about diensten in a
 * roster they have not seen yet.
 */
export function aiosVerlofNaSluiten(
  personId: string,
  soort: 'verlof' | 'parttime',
  was: DagTest | null,
  wordt: DagTest | null,
  doorPlanner: boolean,
  now: Date = new Date()
): string | undefined {
  const vandaag = localIsoDate(now);
  const perioden = (
    db
      .prepare(
        `SELECT DISTINCT sp.id, sp.pool_id, sp.naam, sp.status, sp.deadline, sp.start_datum
         FROM dienstrooster_schedule_period sp
         JOIN dienstrooster_pool_membership pm ON pm.pool_id = sp.pool_id
         JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
         WHERE pm.person_id = ? AND pl.type = 'AIOS' AND sp.verwijderd_op IS NULL
           AND sp.status <> 'CONCEPT' AND sp.eind_datum >= ?
           AND pm.geldig_vanaf <= sp.eind_datum AND pm.geldig_tot >= sp.start_datum
         ORDER BY sp.start_datum`
      )
      .all(personId, vandaag) as Periode[]
  ).filter((p) => p.status !== 'OPEN' || deadlinePassed(p.deadline, now));

  const zinnen: string[] = [];
  let naarPlanner = false;
  for (const p of perioden) {
    const slots = db
      .prepare(
        `SELECT s.datum, s.iso_week, st.code, av.blocking_level AS niveau, av.source AS bron, a.id AS dienst
         FROM dienstrooster_shift_slot s
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         LEFT JOIN dienstrooster_availability av ON av.slot_id = s.id AND av.person_id = ?
         LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.person_id = ? AND a.schedule_version_id = s.period_id
         WHERE s.period_id = ? AND s.datum >= ? AND EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership pm
           WHERE pm.pool_id = ? AND pm.person_id = ? AND s.datum BETWEEN pm.geldig_vanaf AND pm.geldig_tot)`
      )
      .all(personId, personId, p.id, vandaag, p.pool_id, personId) as Slot[];
    const roosterEr = p.status === 'GEGENEREERD' || p.status === 'GEPUBLICEERD';
    const nieuw = slots.filter((s) => (wordt ?? NOOIT)(s.datum, s.iso_week) && !(was ?? NOOIT)(s.datum, s.iso_week));
    const oud = slots.filter((s) => (was ?? NOOIT)(s.datum, s.iso_week) && !(wordt ?? NOOIT)(s.datum, s.iso_week));
    // Leave on a feestdag is liever niet, so not "blocked" is not enough to say it did not get in.
    const erbij =
      soort === 'verlof'
        ? nieuw.filter((s) => s.niveau !== 'ABSOLUUT' && s.bron !== 'ABSENCE')
        : nieuw.filter((s) => (roosterEr ? s.code === 'UD' : s.code !== 'UD' && s.code !== 'ND' && s.niveau === null));
    const eraf = oud.filter((s) => s.bron === 'ABSENCE' || s.bron === 'PARTTIME');
    const diensten = p.status === 'GEPUBLICEERD' || doorPlanner ? erbij.filter((s) => s.dienst).length : 0;
    // A part-time day in a roster that exists: only an uitloopdienst on it is worth a word. Leave in a published
    // one: only when there is a dienst on it, otherwise nothing changes and there is nothing to do.
    const alleenMetDienst = p.status === 'GEPUBLICEERD' || (soort === 'parttime' && roosterEr);
    if (alleenMetDienst ? diensten === 0 : erbij.length === 0 && eraf.length === 0) continue;

    zinnen.push(kop(p, doorPlanner));
    if (soort === 'verlof') {
      // Not "blocked" for what stays: leave on a feestdag is liever niet.
      if (erbij.length > 0 && eraf.length > 0) zinnen.push('Daar blijft het oude verlof bij de voorkeuren staan en zijn de nieuwe dagen niet geblokkeerd.');
      else if (erbij.length > 0) zinnen.push(aantalDagen(erbij) === 1 ? 'Daar is deze dag niet geblokkeerd.' : 'Daar zijn deze dagen niet geblokkeerd.');
      else zinnen.push('Daar blijft dit verlof bij de voorkeuren staan.');
    } else if (!roosterEr) {
      if (erbij.length > 0) zinnen.push('Daar staat de avond van de parttimedag niet op liever niet.');
      if (eraf.length > 0) zinnen.push('Daar blijft de oude parttimedag bij de voorkeuren staan.');
    }
    if (diensten > 0) {
      const woord = soort === 'verlof' ? ['dienst', 'diensten'] : ['uitloopdienst', 'uitloopdiensten'];
      const aantal = diensten === 1 ? `1 ${woord[0]}` : `${diensten} ${woord[1]}`;
      zinnen.push(
        doorPlanner
          ? `Op die dagen ${diensten === 1 ? 'staat' : 'staan'} ${aantal} van deze AIOS. Geef die met de hand aan een ander.`
          : `Je hebt op die dagen ${aantal}. Ruil die of overleg met de planner.`
      );
    } else if (!doorPlanner) {
      naarPlanner = true;
    } else if (p.status === 'GESLOTEN') {
      zinnen.push('Zet de periode terug naar open om dat bij te werken.');
    } else if (p.status === 'OPEN' && p.start_datum > vandaag) {
      // The deadline has to be before the first day (lib/aiosStatus.ts).
      zinnen.push('Kies een latere deadline om dat bij te werken.');
    }
  }
  if (zinnen.length === 0) return undefined;
  if (naarPlanner) zinnen.push('Overleg met de planner als dat anders moet.');
  const tekst = zinnen.join(' ');
  return `Let op: ${tekst[0].toLowerCase()}${tekst.slice(1)}`;
}

const aantalDagen = (slots: Slot[]) => new Set(slots.map((s) => s.datum)).size;

function kop(p: Periode, doorPlanner: boolean): string {
  if (p.status === 'OPEN') return `Voor periode "${p.naam}" is de deadline al verstreken.`;
  if (p.status === 'GEPUBLICEERD') return `Het rooster van periode "${p.naam}" is al gepubliceerd.`;
  // For an AIOS a roster that is not published yet is not there.
  if (p.status === 'GEGENEREERD' && doorPlanner) return `Van periode "${p.naam}" is het rooster al gemaakt.`;
  return `Periode "${p.naam}" is al gesloten.`;
}

/**
 * Diensten of the roster on leave that is not in the quarter, because it was entered after the deadline or after
 * closing: the generation did not know of it. Not on a feestdag, where leave is liever niet. A part-time day is not
 * here: the generation reads the pattern itself, and an uitloopdienst on one breaks a rule (lib/aiosRegels.ts).
 */
export function aiosDienstenOpLaatVerlof(periodId: string): Array<{ codenaam: string; datums: string[] }> {
  const rijen = db
    .prepare(
      `SELECT DISTINCT p.codenaam, s.datum FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_person p ON p.id = a.person_id
       JOIN dienstrooster_absence ab ON ab.person_id = a.person_id AND s.datum BETWEEN ab.van_datum AND ab.tot_datum
       LEFT JOIN dienstrooster_availability av ON av.slot_id = a.slot_id AND av.person_id = a.person_id
       WHERE a.schedule_version_id = ? AND s.is_feestdag = 0 AND av.blocking_level IS NOT 'ABSOLUUT'
       ORDER BY p.codenaam, s.datum`
    )
    .all(periodId) as Array<{ codenaam: string; datum: string }>;
  const perAios = new Map<string, string[]>();
  for (const r of rijen) perAios.set(r.codenaam, [...(perAios.get(r.codenaam) ?? []), r.datum]);
  return [...perAios].map(([codenaam, datums]) => ({ codenaam, datums }));
}

/** The quarter takes preferences again: a block whose leave or part-time day was removed meanwhile goes, and the rest as it is now. */
export function haalAiosVerlofIn(periodId: string): void {
  db.transaction(() => {
    db.prepare(
      `DELETE FROM dienstrooster_availability
       WHERE source IN ('ABSENCE', 'PARTTIME') AND bron_absence_id IS NULL AND bron_pattern_id IS NULL
         AND slot_id IN (
           SELECT s.id FROM dienstrooster_shift_slot s
           JOIN dienstrooster_schedule_period sp ON sp.id = s.period_id
           JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
           WHERE s.period_id = ? AND pl.type = 'AIOS')`
    ).run(periodId);
    syncAiosPeriode(periodId);
  })();
}

/** The AIOS takes part on these days from now on: what they have on them goes into every quarter of the pool that is not over. */
export function zetAiosVerlofOpNieuweDagen(personId: string, poolId: string, dagen: DagBereik[], now: Date = new Date()): void {
  const perioden = db
    .prepare(
      `SELECT sp.id FROM dienstrooster_schedule_period sp JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       WHERE sp.pool_id = ? AND pl.type = 'AIOS' AND sp.verwijderd_op IS NULL AND sp.status <> 'CONCEPT' AND sp.eind_datum >= ?`
    )
    .all(poolId, localIsoDate(now)) as Array<{ id: string }>;
  const verlof = db
    .prepare('SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence WHERE person_id = ?')
    .all(personId) as AiosAfwezigheidRij[];
  const patronen = db
    .prepare('SELECT id, person_id, weekdag, frequentie, geldig_vanaf, geldig_tot FROM dienstrooster_parttime_pattern WHERE person_id = ?')
    .all(personId) as AiosPatroonRij[];
  db.transaction(() => {
    for (const { id } of perioden) {
      for (const bereik of dagen) {
        for (const a of verlof) verzoenAiosAfwezigheid(a, id, bereik);
        for (const p of patronen) verzoenAiosPatroon(p, id, bereik);
      }
    }
  })();
}
