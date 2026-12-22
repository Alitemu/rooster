/**
 * Leave and part-time days into an AIOS's preferences (docs/aios-rooster.md,
 * "Verzoeken van de AIOS", hard rule 4), for AIOS periods only.
 *
 * A copy of the reconciling in lib/absenceSync.ts and lib/parttimeSync.ts,
 * with the AIOS's rules, not a change to those (docs/development/diensten.md,
 * "Copied, not changed"): the achterwacht's syncs skip an AIOS period, these
 * touch nothing else. The tables are the same (dienstrooster_absence,
 * dienstrooster_parttime_pattern, dienstrooster_availability): a person is
 * in the pools of one dienst only, so the two never meet.
 *
 * The AIOS's rules:
 * - leave blocks its days; on a feestdag it is liever niet, as the
 *   feestdagen are shared out fairly, leave or not;
 * - a part-time day blocks that day's uitloopdienst; its evening (so the
 *   evening block it is in) is liever niet: it may be planned, but rather
 *   not (the planner's choice in October 2026; until 0.82.0 it was blocked).
 *   Its night and the weekend diensten stay open (the planner's choice in
 *   October 2026; in 0.82.0 the night was liever niet too);
 * - leave or a part-time day's uitloopdienst takes over a softer mark the
 *   AIOS made by hand (liever niet, voorkeur, empty): left soft, the solver
 *   could put them on it. A part-time day's evening is liever niet only
 *   until the AIOS marks it: voorkeur or geblokkeerd stays theirs (the
 *   planner's choice in October 2026), and blocked it counts for the 50%
 *   rule (lib/aiosVoorkeur.ts blokkadeTellers).
 * Only a period that takes input (OPEN, not in the prullenbak, before the
 * deadline) is written, as at the achterwacht. What that leaves for a period
 * that no longer does: lib/aiosVerlofNaSluiten.ts.
 */

import { db } from '@/db/client';
import { parseISO } from '@/lib/holidays';
import { deadlinePassed } from '@/lib/aiosInvoer';

type Weekdag = 'MA' | 'DI' | 'WO' | 'DO' | 'VR' | 'ZA' | 'ZO';
type Frequentie = 'ELKE_WEEK' | 'EVEN_WEKEN' | 'ONEVEN_WEKEN';

const JS_DAG: Record<Weekdag, number> = { ZO: 0, MA: 1, DI: 2, WO: 3, DO: 4, VR: 5, ZA: 6 };

/** From and to, both included, as YYYY-MM-DD. */
export type DagBereik = [string, string];

export interface AiosAfwezigheidRij {
  id: string;
  person_id: string;
  van_datum: string;
  tot_datum: string;
}

export interface AiosPatroonRij {
  id: string;
  person_id: string;
  weekdag: Weekdag;
  frequentie: Frequentie;
  geldig_vanaf: string;
  geldig_tot: string;
}

interface Slot {
  id: string;
  datum: string;
  iso_week: number;
  is_feestdag: number;
}

/** Whether the pattern covers this day (lib/parttimeSync.ts dateMatchesPattern, copied). */
export function patroonDekt(p: Pick<AiosPatroonRij, 'weekdag' | 'frequentie' | 'geldig_vanaf' | 'geldig_tot'>, datum: string, isoWeek: number): boolean {
  if (datum < p.geldig_vanaf || datum > p.geldig_tot) return false;
  if (parseISO(datum).getDay() !== JS_DAG[p.weekdag]) return false;
  if (p.frequentie === 'EVEN_WEKEN' && isoWeek % 2 !== 0) return false;
  if (p.frequentie === 'ONEVEN_WEKEN' && isoWeek % 2 !== 1) return false;
  return true;
}

/** The AIOS periods this person takes part in that still take input. */
export function aiosPeriodesVoorInvoer(personId: string, now: Date = new Date()): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT sp.id, sp.deadline
       FROM dienstrooster_schedule_period sp
       JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       JOIN dienstrooster_pool_membership pm ON pm.pool_id = sp.pool_id
       WHERE pm.person_id = ? AND pl.type = 'AIOS'
         AND sp.status = 'OPEN' AND sp.verwijderd_op IS NULL
         AND pm.geldig_vanaf <= sp.eind_datum AND pm.geldig_tot >= sp.start_datum`
    )
    .all(personId) as Array<{ id: string; deadline: string }>;
  return rows.filter((r) => !deadlinePassed(r.deadline, now)).map((r) => r.id);
}

function isAiosPeriode(periodId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM dienstrooster_schedule_period sp JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
         WHERE sp.id = ? AND pl.type = 'AIOS'`
      )
      .get(periodId)
  );
}

const bestaand = () =>
  db.prepare('SELECT source, blocking_level FROM dienstrooster_availability WHERE person_id = ? AND slot_id = ?');

/** What reconciling one absence or pattern did to a period. */
interface Verzoend {
  gezet: number;
  losgelaten: number;
}

/**
 * One absence against one AIOS period: stale rows out, missing ones in,
 * softer marks taken over. `alleen`: that one dienst (a night put back,
 * lib/aiosVoortgangstoets.ts) or those days, and nothing else.
 */
export function verzoenAiosAfwezigheid(a: AiosAfwezigheidRij, periodId: string, alleen?: string | DagBereik): Verzoend {
  const binnen = (s: { id: string; datum: string }) =>
    alleen === undefined || (typeof alleen === 'string' ? s.id === alleen : s.datum >= alleen[0] && s.datum <= alleen[1]);
  const slots = (
    db.prepare('SELECT id, datum, iso_week, is_feestdag FROM dienstrooster_shift_slot WHERE period_id = ?').all(periodId) as Slot[]
  ).filter(binnen);
  const doel = new Map(slots.filter((s) => s.datum >= a.van_datum && s.datum <= a.tot_datum).map((s) => [s.id, s]));
  const nu = new Set(
    (
      db
        .prepare(
          `SELECT s.id, s.datum FROM dienstrooster_availability av
           JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
           WHERE av.bron_absence_id = ? AND s.period_id = ?`
        )
        .all(a.id, periodId) as Array<{ id: string; datum: string }>
    )
      .filter(binnen)
      .map((r) => r.id)
  );
  const weg = db.prepare('DELETE FROM dienstrooster_availability WHERE bron_absence_id = ? AND slot_id = ?');
  let losgelaten = 0;
  for (const slotId of nu) if (!doel.has(slotId)) losgelaten += weg.run(a.id, slotId).changes;

  const insert = db.prepare(
    `INSERT INTO dienstrooster_availability (id, person_id, slot_id, blocking_level, source, bron_absence_id, aangemaakt_op)
     VALUES (?, ?, ?, ?, 'ABSENCE', ?, ?)`
  );
  const overnemen = db.prepare(
    `UPDATE dienstrooster_availability
     SET blocking_level = ?, source = 'ABSENCE', bron_absence_id = ?, bron_pattern_id = NULL, fellow_blok = 0
     WHERE person_id = ? AND slot_id = ?`
  );
  const now = new Date().toISOString();
  let gezet = 0;
  for (const [slotId, slot] of doel) {
    if (nu.has(slotId)) continue;
    const niveau = slot.is_feestdag ? 'LIEVER_NIET' : 'ABSOLUUT';
    const er = bestaand().get(a.person_id, slotId) as { source: string; blocking_level: string | null } | undefined;
    if (!er) {
      insert.run(crypto.randomUUID(), a.person_id, slotId, niveau, a.id, now);
      gezet++;
    } else if (er.source === 'PARTTIME' || (er.source === 'MANUAL' && er.blocking_level !== 'ABSOLUUT')) {
      overnemen.run(niveau, a.id, a.person_id, slotId);
      gezet++;
    }
  }
  return { gezet, losgelaten };
}

/** What a part-time day puts on its diensten (the header above); the others it leaves. */
const OP_PARTTIMEDAG = { UD: 'ABSOLUUT', AD: 'LIEVER_NIET', ADW: 'LIEVER_NIET' } as const;
const PARTTIME_CODES = Object.keys(OP_PARTTIMEDAG);
// How much a mark keeps someone off a dienst (lib/aiosVoorkeur.ts STERKTE); no level is between voorkeur and liever niet.
const sterkte = (niveau: string | null) => ({ VOORKEUR: 0, LIEVER_NIET: 2, ABSOLUUT: 3 })[niveau ?? ''] ?? 1;

/** One pattern against one AIOS period: its uitloopdiensten and evenings. `alleen`: on those days only. */
export function verzoenAiosPatroon(p: AiosPatroonRij, periodId: string, alleen: DagBereik = ['0000-00-00', '9999-99-99']): Verzoend {
  const slots = db
    .prepare(
      `SELECT s.id, s.datum, s.iso_week, s.is_feestdag, st.code FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE s.period_id = ? AND s.datum BETWEEN ? AND ? AND st.code IN (${PARTTIME_CODES.map(() => '?').join(', ')})`
    )
    .all(periodId, ...alleen, ...PARTTIME_CODES) as Array<Slot & { code: keyof typeof OP_PARTTIMEDAG }>;
  const doel = new Map(slots.filter((s) => patroonDekt(p, s.datum, s.iso_week)).map((s) => [s.id, OP_PARTTIMEDAG[s.code]]));
  const nu = new Map(
    (
      db
        .prepare(
          `SELECT av.slot_id, av.blocking_level FROM dienstrooster_availability av
           JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
           WHERE av.bron_pattern_id = ? AND s.period_id = ? AND s.datum BETWEEN ? AND ?`
        )
        .all(p.id, periodId, ...alleen) as Array<{ slot_id: string; blocking_level: string }>
    ).map((r) => [r.slot_id, r.blocking_level])
  );
  // A night marked in 0.82.0 goes here: it is not in doel.
  const weg = db.prepare('DELETE FROM dienstrooster_availability WHERE bron_pattern_id = ? AND slot_id = ?');
  // A row from before 0.82.0, when the evening was blocked, to what it is now.
  const herzien = db.prepare('UPDATE dienstrooster_availability SET blocking_level = ? WHERE bron_pattern_id = ? AND slot_id = ?');
  let losgelaten = 0;
  for (const [slotId, niveau] of nu) {
    if (!doel.has(slotId)) losgelaten += weg.run(p.id, slotId).changes;
    else if (doel.get(slotId) !== niveau) herzien.run(doel.get(slotId), p.id, slotId);
  }

  const insert = db.prepare(
    `INSERT INTO dienstrooster_availability (id, person_id, slot_id, blocking_level, source, bron_pattern_id, aangemaakt_op)
     VALUES (?, ?, ?, ?, 'PARTTIME', ?, ?)`
  );
  const overnemen = db.prepare(
    `UPDATE dienstrooster_availability
     SET blocking_level = ?, source = 'PARTTIME', bron_pattern_id = ?, bron_absence_id = NULL
     WHERE person_id = ? AND slot_id = ?`
  );
  const now = new Date().toISOString();
  let gezet = 0;
  for (const [slotId, niveau] of doel) {
    if (nu.has(slotId)) continue;
    const er = bestaand().get(p.person_id, slotId) as { source: string; blocking_level: string | null } | undefined;
    if (!er) {
      insert.run(crypto.randomUUID(), p.person_id, slotId, niveau, p.id, now);
      gezet++;
    } else if (er.source === 'MANUAL' && niveau === 'ABSOLUUT' && sterkte(er.blocking_level) < sterkte(niveau)) {
      // A voorkeur gives way too: the uitloopdienst cannot be worked. The evening is the AIOS's to mark.
      overnemen.run(niveau, p.id, p.person_id, slotId);
      gezet++;
    }
  }
  return { gezet, losgelaten };
}

const afwezigheidVan = (id: string) =>
  db.prepare('SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence WHERE id = ?').get(id) as
    | AiosAfwezigheidRij
    | undefined;
const patroonVan = (id: string) =>
  db
    .prepare('SELECT id, person_id, weekdag, frequentie, geldig_vanaf, geldig_tot FROM dienstrooster_parttime_pattern WHERE id = ?')
    .get(id) as AiosPatroonRij | undefined;

/**
 * The absences of the pool's AIOS on one dienst made again (a night put
 * back after the voortgangstoets moved), whether or not the period still
 * takes input: the dienst is new, the leave was there all along. A
 * part-time day leaves a night open.
 */
export function zetAfwezigheidOpDienst(periodId: string, slotId: string): void {
  const afwezigheden = db
    .prepare(
      `SELECT DISTINCT x.id, x.person_id, x.van_datum, x.tot_datum
       FROM dienstrooster_absence x
       JOIN dienstrooster_shift_slot s ON s.id = ? AND x.van_datum <= s.datum AND x.tot_datum >= s.datum
       JOIN dienstrooster_schedule_period sp ON sp.id = s.period_id
       JOIN dienstrooster_pool_membership pm ON pm.person_id = x.person_id AND pm.pool_id = sp.pool_id`
    )
    .all(slotId) as AiosAfwezigheidRij[];
  for (const a of afwezigheden) verzoenAiosAfwezigheid(a, periodId, slotId);
}

/** One absence into every AIOS period of its person that takes input. How many days it let go of. */
export function syncAiosAfwezigheid(absenceId: string): number {
  const a = afwezigheidVan(absenceId);
  if (!a) return 0;
  return db.transaction(() => aiosPeriodesVoorInvoer(a.person_id).reduce((n, p) => n + verzoenAiosAfwezigheid(a, p).losgelaten, 0))();
}

/** One pattern into every AIOS period of its person that takes input. */
export function syncAiosPatroon(patternId: string): void {
  const p = patroonVan(patternId);
  if (!p) return;
  db.transaction(() => {
    for (const id of aiosPeriodesVoorInvoer(p.person_id)) verzoenAiosPatroon(p, id);
  })();
}

/**
 * Everything of one person again: after a mark is cleared, or an absence or
 * pattern is changed or removed, a day that one source left may belong to
 * another (as syncPatternsForPerson and syncAbsencesForPerson do at the
 * achterwacht). Leave first, twice when it let go of a day (another absence
 * may cover it), then the part-time days: the other way round a part-time
 * day the leave lay over lost its mark when that leave got shorter (2.27.0).
 */
export function syncAiosPersoon(personId: string): void {
  db.transaction(() => {
    const verlof = db.prepare('SELECT id FROM dienstrooster_absence WHERE person_id = ?').all(personId) as Array<{ id: string }>;
    const ronde = () => verlof.reduce((n, { id }) => n + syncAiosAfwezigheid(id), 0);
    if (ronde() > 0) ronde();
    for (const { id } of db.prepare('SELECT id FROM dienstrooster_parttime_pattern WHERE person_id = ?').all(personId) as Array<{ id: string }>) {
      syncAiosPatroon(id);
    }
  })();
}

/**
 * Every AIOS's patterns and absences into one AIOS period, when it opens or takes input again. Also one that has
 * days here but was moved out of the period while it was closed.
 */
export function syncAiosPeriode(periodId: string): { patronen: number; afwezigheden: number } {
  const period = db
    .prepare('SELECT pool_id, status, start_datum, eind_datum FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { pool_id: string; status: string; start_datum: string; eind_datum: string } | undefined;
  if (!period || period.status !== 'OPEN' || !isAiosPeriode(periodId)) return { patronen: 0, afwezigheden: 0 };
  const leden = `JOIN dienstrooster_pool_membership pm ON pm.person_id = x.person_id
                 JOIN dienstrooster_person p ON p.id = x.person_id
                 WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1`;
  const heeftHierDagen = (kolom: 'bron_pattern_id' | 'bron_absence_id') =>
    `EXISTS (SELECT 1 FROM dienstrooster_availability av JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
             WHERE av.${kolom} = x.id AND s.period_id = ?)`;
  const patronen = db
    .prepare(
      `SELECT DISTINCT x.id, x.person_id, x.weekdag, x.frequentie, x.geldig_vanaf, x.geldig_tot
       FROM dienstrooster_parttime_pattern x ${leden}
         AND ((x.geldig_vanaf <= ? AND x.geldig_tot >= ?) OR ${heeftHierDagen('bron_pattern_id')})`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum, period.eind_datum, period.start_datum, periodId) as AiosPatroonRij[];
  const afwezigheden = db
    .prepare(
      `SELECT DISTINCT x.id, x.person_id, x.van_datum, x.tot_datum
       FROM dienstrooster_absence x ${leden}
         AND ((x.van_datum <= ? AND x.tot_datum >= ?) OR ${heeftHierDagen('bron_absence_id')})`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum, period.eind_datum, period.start_datum, periodId) as AiosAfwezigheidRij[];
  db.transaction(() => {
    // In the order of syncAiosPersoon, for the same reason.
    const verlof = () => afwezigheden.reduce((n, a) => n + verzoenAiosAfwezigheid(a, periodId).losgelaten, 0);
    if (verlof() > 0) verlof();
    // Twice as well: a pattern moved while the period was closed lets go of a day another one was given meanwhile.
    const deeltijd = () => patronen.reduce((n, p) => n + verzoenAiosPatroon(p, periodId).losgelaten, 0);
    if (deeltijd() > 0) deeltijd();
  })();
  return { patronen: patronen.length, afwezigheden: afwezigheden.length };
}

/**
 * Before an absence or pattern row is deleted: its rows go where the AIOS
 * period still takes input, and stay (unlinked) where it is frozen
 * (lib/parttimeSync.ts releaseSourceAvailability, copied without the
 * achterwacht's fellow blocks). Only rows in AIOS periods are touched.
 */
export function laatAiosBronLos(column: 'bron_absence_id' | 'bron_pattern_id', sourceId: string, now: Date = new Date()): void {
  const rows = db
    .prepare(
      `SELECT av.id, sp.status, sp.deadline, sp.verwijderd_op
       FROM dienstrooster_availability av
       JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
       JOIN dienstrooster_schedule_period sp ON sp.id = s.period_id
       JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       WHERE av.${column} = ? AND pl.type = 'AIOS'`
    )
    .all(sourceId) as Array<{ id: string; status: string; deadline: string; verwijderd_op: string | null }>;
  const weg = db.prepare('DELETE FROM dienstrooster_availability WHERE id = ?');
  const los = db.prepare(`UPDATE dienstrooster_availability SET ${column} = NULL WHERE id = ?`);
  db.transaction(() => {
    for (const r of rows) {
      if (r.status === 'OPEN' && !r.verwijderd_op && !deadlinePassed(r.deadline, now)) weg.run(r.id);
      else los.run(r.id);
    }
  })();
}
