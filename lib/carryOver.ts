/**
 * Carry-over between periods.
 *
 * The fairness promise of the whole application: someone who ended a
 * period below their target picks up the difference in the next one, and
 * someone who ended above it does correspondingly less. Nothing closed that
 * loop before - `CARRY_OVER` existed as a ledger category but no code ever
 * wrote one, so balances had to be worked out by hand and imported.
 *
 * Sign convention (db/schema.ts): delta < 0 = fewer shifts, > 0 = more.
 * The solver applies it as `band_min/max + delta` for the period the entry
 * is booked against, so a delta of +1 literally means "one extra shift in
 * that period".
 *
 * Timing: computed when a period is *opened*, looking back at the pool's
 * most recently published period - not at publish time. The destination
 * period has to exist to be booked against, and when you publish period N
 * period N+1 usually doesn't exist yet. CLAUDE.md says corrections target
 * the next un-generated period, which is exactly the one being opened.
 * And again just before N+1 is generated (refreshCarryOverForPeriod from
 * generate-roster): period N's roster keeps being corrected while N+1 is
 * open for preferences - someone falls ill, the planner gives the shift to
 * a colleague - and a correction made after N+1 opened otherwise never
 * reached any ledger (audit 8). Once N+1 has a published roster it is no
 * longer recomputed.
 *
 * Debt compounds on its own: the target a person was held to in period N
 * already includes N's own carry-over, so anything still unmet rolls
 * forward without special handling.
 */

import { db } from '@/db/client';
import {
  TELLERS,
  countSlotsByTeller,
  resolvePeriodTargets,
  resolveRulesetConfig,
  eigenBereiken,
  loadPeriodMembers,
  type Teller,
} from '@/lib/rosterBands';
import { getFellowIds } from '@/lib/fellows';
import { findPreviousPublishedPeriod } from '@/lib/previousPeriod';
import { overnameVerschil } from '@/lib/overname';

// Where it always lived; lib/previousPeriod.ts owns it now.
export { findPreviousPublishedPeriod };

// Singular/plural Dutch labels for the ledger_entry.reden text below -
// CLAUDE.md requires user-facing balance text in words ("1 avonddienst
// minder"), never raw numbers or English.
const TELLER_LABEL_SINGULAR: Record<Teller, string> = {
  AVOND: 'avonddienst',
  WEEKEND: 'weekenddienst',
  FEESTDAG: 'feestdagdienst',
};
const TELLER_LABEL_PLURAL: Record<Teller, string> = {
  AVOND: 'avonddiensten',
  WEEKEND: 'weekenddiensten',
  FEESTDAG: 'feestdagdiensten',
};

export interface CarryOverEntry {
  person_id: string;
  teller: Teller;
  delta: number;
  target: number;
  actual: number;
  /** No member in the previous period: the saldo is one of before it, passed on as it was. */
  nietMee?: true;
}

interface PeriodRow {
  id: string;
  pool_id: string;
  start_datum: string;
  eind_datum: string;
  bevroren_ruleset_json: string | null;
}

/**
 * What each person over- or under-worked in `period`, per counter.
 *
 * Someone who was no member during that period did nothing in it and owed
 * nothing: a saldo they brought in goes on as it was, so it is still there
 * when they are back (2.27.0). It was lost: only members were looked at.
 *
 * `erbij`: as if this person had that many diensten more, for telling before a change (krijgtMinder).
 */
export function computeCarryOver(period: PeriodRow, erbij?: { personId: string; teller: Teller; aantal: number }): CarryOverEntry[] {
  // One per person, all their memberships in the period together - the
  // same members generate-roster built the period with.
  const members = loadPeriodMembers(period);

  // The bands the solver built this period with (eigenBereiken: held since
  // 2.29.0, whatever happened to a membership after).
  const fellows = getFellowIds(period.id);
  const config = resolveRulesetConfig(period);
  const distributionMode = typeof config.distributionMode === 'string' ? config.distributionMode : 'GELIJK';
  const bands = resolvePeriodTargets(config, countSlotsByTeller(period.id), members, fellows, distributionMode);
  const bereiken = eigenBereiken(period.id, bands, members, fellows, distributionMode);

  const actualRows = db
    .prepare(
      `SELECT a.person_id, st.teller, COUNT(*) as count
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ?
       GROUP BY a.person_id, st.teller`
    )
    .all(period.id) as Array<{ person_id: string; teller: string; count: number }>;

  const actual = new Map<string, number>();
  for (const row of actualRows) actual.set(`${row.person_id}|${row.teller}`, row.count);
  // A dienst taken over by agreement counts here as if it was not: what was agreed is booked on its own
  // (docs/overname-plan.md), and counting it twice is what the planner's own corrections did.
  for (const [key, v] of overnameVerschil(period.id)) actual.set(key, (actual.get(key) ?? 0) + v.telling);

  if (erbij) {
    const key = `${erbij.personId}|${erbij.teller}`;
    actual.set(key, (actual.get(key) ?? 0) + erbij.aantal);
  }

  // The band this period actually enforced already included its own
  // carry-over, so the target has to include it too - otherwise a debt that
  // was correctly paid off would look like an overshoot and bounce back.
  const priorRows = db
    .prepare(
      `SELECT person_id, teller, SUM(delta) as total
       FROM dienstrooster_ledger_entry
       WHERE geldt_voor_periode_id = ?
       GROUP BY person_id, teller`
    )
    .all(period.id) as Array<{ person_id: string; teller: string; total: number }>;

  const prior = new Map<string, number>();
  for (const row of priorRows) prior.set(`${row.person_id}|${row.teller}`, row.total || 0);

  const entries: CarryOverEntry[] = [];
  for (const member of members) {
    const eigen = bereiken.get(member.id)!;
    for (const teller of TELLERS) {
      const key = `${member.id}|${teller}`;
      const shift = prior.get(key) || 0;
      const count = actual.get(key) || 0;

      // A fellow's weekend (lib/fellows.ts) had no target, so nothing new
      // carries. A saldo they brought in waits until they are no longer a
      // fellow: debt is only paid off by weekend shifts they took anyway,
      // never turned into a credit by them, and a credit stays as it was.
      if (teller === 'WEEKEND' && eigen.fellow !== null) {
        const delta = shift > 0 ? Math.max(0, shift - count) : shift;
        if (delta !== 0) entries.push({ person_id: member.id, teller, delta, target: count + delta, actual: count });
        continue;
      }

      // Came into the pool when this roster was already made (PeriodMember.laterBij): it owed them nothing and
      // they it, so no debt. A saldo they brought in waits, as a fellow's does; more than their share counts.
      if (member.laterBij) {
        const eigenMax = eigen.basis[teller][1];
        const open = shift > 0 ? Math.max(0, shift - count) : shift;
        const delta = open - Math.max(0, count - Math.max(0, shift) - eigenMax);
        if (delta !== 0) entries.push({ person_id: member.id, teller, delta, target: count + delta, actual: count });
        continue;
      }

      // Their own band, scaled for joining or leaving halfway and, under
      // NAAR_RATO, for their deelnamefactor - the band the solver held them
      // to. Against the period's flat band someone who worked exactly
      // their own streefaantal was booked a debt that grew every period
      // (audit 6).
      const [ownMin, ownMax] = eigen.basis[teller];
      const adjustedMin = ownMin + shift;
      const adjustedMax = ownMax + shift;

      // Measured against the band itself, not its midpoint. The band is
      // what the person was actually promised ("you receive 8 or 9 evening
      // shifts"), so landing anywhere inside it means the promise was kept
      // and nothing carries.
      //
      // Using the midpoint instead introduces a systematic drift whenever
      // slots don't divide evenly by headcount: 175 evening shifts across
      // 30 people gives a band of [5,6] whose midpoint is 5, so the 22
      // people who worked 6 would each bank -1 - and next period their
      // band drops, they overshoot again, and the debt compounds downward
      // forever. Observed exactly that before switching to band edges.
      let delta = 0;
      let target = count;
      if (count < adjustedMin) {
        delta = adjustedMin - count;
        target = adjustedMin;
      } else if (count > adjustedMax) {
        delta = adjustedMax - count;
        target = adjustedMax;
      }

      // Only record a real imbalance; a settled counter needs no row.
      if (delta !== 0) {
        entries.push({ person_id: member.id, teller, delta, target, actual: count });
      }
    }
  }

  const mee = new Set(members.map((m) => m.id));
  for (const row of priorRows) {
    if (mee.has(row.person_id) || !row.total) continue;
    entries.push({ person_id: row.person_id, teller: row.teller as Teller, delta: row.total, target: 0, actual: 0, nietMee: true });
  }

  return entries;
}

/**
 * Whether one dienst more puts somebody above their own range, so they get one fewer in the next period (2.104.0).
 * Worked out with the carry-over itself, so what is said is what is booked. `heeftAl`: the dienst is theirs already.
 */
export function krijgtMinder(periodId: string, personId: string, teller: Teller, heeftAl: boolean): boolean {
  const period = db
    .prepare('SELECT id, pool_id, start_datum, eind_datum, bevroren_ruleset_json FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as PeriodRow;
  const delta = (aantal: number) =>
    computeCarryOver(period, { personId, teller, aantal }).find((e) => e.person_id === personId && e.teller === teller)?.delta ?? 0;
  const met = delta(heeftAl ? 0 : 1);
  return met < 0 && met < delta(heeftAl ? -1 : 0);
}

/**
 * Book carry-over from the previous published period against `periodId`.
 *
 * Idempotent: re-opening a period replaces its CARRY_OVER rows rather than
 * stacking a second set on top. BEGINSALDO and CORRECTIE entries are left
 * alone - those are the planner's own bookings, not ours to recompute.
 *
 * Returns how many entries were written.
 */
export function applyCarryOverForPeriod(periodId: string, actorId: string): number {
  return refreshCarryOverForPeriod(periodId, actorId).entries;
}

/** Whether the pool has a period before this one outside the prullenbak, published or not. */
function heeftEerderePeriode(period: PeriodRow): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM dienstrooster_schedule_period WHERE pool_id = ? AND verwijderd_op IS NULL AND eind_datum < ? LIMIT 1')
      .get(period.pool_id, period.start_datum)
  );
}

/**
 * The same, saying whether the booked CARRY_OVER rows changed. Rows that
 * already say the same are left as they are, with their date and author:
 * generate-roster calls this on every run and must not make every
 * generation look like a new booking.
 */
export function refreshCarryOverForPeriod(periodId: string, actorId: string): { entries: number; changed: boolean } {
  const period = db
    .prepare(
      `SELECT id, pool_id, start_datum, eind_datum, bevroren_ruleset_json
       FROM dienstrooster_schedule_period WHERE id = ?`
    )
    .get(periodId) as PeriodRow | undefined;

  if (!period) return { entries: 0, changed: false };

  const previous = findPreviousPublishedPeriod(period.pool_id, period.start_datum);
  // A previous period unpublished for the moment: what was booked from it
  // stays until it is published again.
  if (!previous && heeftEerderePeriode(period)) return { entries: 0, changed: false };

  // None at all: this is the pool's first period, or the one before it went
  // to the prullenbak. Then nothing carries, and what was booked from it goes
  // (2.27.0): it went on deciding this period's saldo.
  const entries = previous ? computeCarryOver(previous) : [];

  const key = (e: { person_id: string; teller: string; delta: number }) => `${e.person_id}|${e.teller}|${e.delta}`;
  const booked = (
    db
      .prepare(
        `SELECT person_id, teller, delta FROM dienstrooster_ledger_entry
         WHERE geldt_voor_periode_id = ? AND categorie = 'CARRY_OVER'`
      )
      .all(periodId) as Array<{ person_id: string; teller: string; delta: number }>
  )
    .map(key)
    .sort();
  const computed = entries.map(key).sort();
  if (booked.length === computed.length && booked.every((k, i) => k === computed[i])) {
    return { entries: entries.length, changed: false };
  }

  const write = db.transaction(() => {
    db.prepare(
      `DELETE FROM dienstrooster_ledger_entry
       WHERE geldt_voor_periode_id = ? AND categorie = 'CARRY_OVER'`
    ).run(periodId);

    const insert = db.prepare(
      `INSERT INTO dienstrooster_ledger_entry
         (id, person_id, pool_id, teller, geldt_voor_periode_id, delta, reden, categorie, aangemaakt_door, aangemaakt_op)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'CARRY_OVER', ?, ?)`
    );

    for (const entry of entries) {
      const shortfall = entry.delta > 0;
      const amount = Math.abs(entry.delta);
      const label = amount === 1 ? TELLER_LABEL_SINGULAR[entry.teller] : TELLER_LABEL_PLURAL[entry.teller];
      // Dutch, in words, no raw numbers beyond the count itself (CLAUDE.md
      // bans showing the underlying band/target-vs-actual ratio directly).
      const wanneer = entry.nietMee ? 'een eerdere periode' : 'vorige periode';
      const reden = shortfall
        ? `${amount} ${label} in te halen van ${wanneer}`
        : `${amount} ${label} te veel gehad in ${wanneer}`;

      insert.run(
        crypto.randomUUID(),
        entry.person_id,
        period.pool_id,
        entry.teller,
        periodId,
        entry.delta,
        reden,
        actorId,
        // ISO like every other ledger row: datetime('now') wrote
        // "YYYY-MM-DD HH:MM:SS", which sorts before them as text.
        new Date().toISOString()
      );
    }
  });

  write();
  return { entries: entries.length, changed: true };
}

export interface DoorgeschovenSaldo {
  /** The published period the carry-over comes from; null when none is published now. */
  vorige_periode: string | null;
  /** Each booked row, as the ledger says it: "1 avonddienst in te halen van vorige periode". */
  regels: Array<{ codenaam: string; tekst: string; /** False: no member in this period, their saldo waits (2.27.0). */ doet_mee: boolean }>;
}

/**
 * The carry-over as the planner sees it on the period page (Import en
 * correcties, 1.4.0). The rows were on no screen at all: audit 1.3.0 found
 * one booked exactly right that the planner could only take on trust.
 * Null for a concept (nothing is booked before the period opens) and for a
 * pool's first period. Rows booked from a period that is unpublished for the
 * moment stay (refreshCarryOverForPeriod), so they show without its name.
 */
export function doorgeschovenSaldo(periodId: string): DoorgeschovenSaldo | null {
  const period = db
    .prepare('SELECT id, pool_id, start_datum, eind_datum, status FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { id: string; pool_id: string; start_datum: string; eind_datum: string; status: string } | undefined;
  if (!period || period.status === 'CONCEPT') return null;

  const vorige = findPreviousPublishedPeriod(period.pool_id, period.start_datum);
  const regels = db
    .prepare(
      `SELECT p.id, p.codenaam, l.reden AS tekst
       FROM dienstrooster_ledger_entry l
       JOIN dienstrooster_person p ON p.id = l.person_id
       WHERE l.geldt_voor_periode_id = ? AND l.categorie = 'CARRY_OVER'
       ORDER BY p.codenaam, CASE l.teller WHEN 'AVOND' THEN 0 WHEN 'WEEKEND' THEN 1 ELSE 2 END`
    )
    .all(periodId) as Array<{ id: string; codenaam: string; tekst: string }>;
  if (!vorige && regels.length === 0) return null;

  const naam = vorige
    ? (db.prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?').get(vorige.id) as { naam: string }).naam
    : null;
  const leden = new Set(loadPeriodMembers(period).map((m) => m.id));
  return { vorige_periode: naam, regels: regels.map(({ id, ...r }) => ({ ...r, doet_mee: leden.has(id) })) };
}
