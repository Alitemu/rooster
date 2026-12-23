/**
 * Roster gaps and regeneration safety.
 *
 * Capacity is a soft constraint in the solver (see solver/constraints.py),
 * so a generated roster can come back with shifts nobody was assigned to.
 * The planner fills those in by hand, in consultation with whoever is
 * available - which means regeneration afterwards must not quietly undo
 * that work.
 *
 * Extracted from the routes so the invariants are testable against a real
 * database rather than only through a running server.
 */

import { db } from '@/db/client';
import { resolveRulesetConfig, resolveWindowWeeks, computeBandStatusByPerson, type Teller } from '@/lib/rosterBands';
import { getWindowConflictingPersonIds } from '@/lib/windowRule';
import type { WindowWeeksConfig } from '@/lib/rosterBands';
import { getFellowIds } from '@/lib/fellows';
import { coversDate, isMemberOnDate, membershipWindows, notMemberMessage } from './membershipWindow';

/**
 * Why a candidate needs a second look before being picked - never a
 * reason to exclude them (see getEligiblePeopleForSlot below). A person
 * can only be in one category; the priority order below (checked
 * top-to-bottom, first match wins) is what makes that a strict partition
 * rather than something that could match more than one bucket:
 *  - GEBLOKKEERD: blocked this exact day themselves (ABSOLUUT block from
 *    a manual entry or imported absence) - the strongest, most direct
 *    signal, so it's checked first.
 *  - PARTTIME: this is a part-time-free day for them (ABSOLUUT block
 *    sourced from a part-time pattern) - same strength as GEBLOKKEERD,
 *    just a different reason worth surfacing separately.
 *  - FELLOW: a weekend day blocked because they are a fellow this period
 *    (lib/fellows.ts) - they support the AIOS on Saturdays. A weekend day
 *    a fellow released themselves is not this: it falls through to
 *    whatever they marked, like anyone else's.
 *  - VENSTERBLOK: would violate the window rule (derived from their other
 *    assignments in this period - see lib/windowRule.ts) - a real
 *    correctness concern, so it still outranks a same-slot preference:
 *    someone who said VOORKEUR for this day but already has a shift
 *    inside the window is still shown as window-conflicted, not VOORKEUR.
 *  - LIEVER_NIET: asked not to work this exact day (soft preference, not
 *    a hard block - still fully assignable).
 *  - VOORKEUR: asked to work this exact day - a positive signal, ranked
 *    above the plain "no signal at all" default so it stands out.
 *  - BESCHIKBAAR: no conflict and no stated preference either way.
 */
export type EligibilityCategory =
  | 'BESCHIKBAAR'
  | 'VOORKEUR'
  | 'LIEVER_NIET'
  | 'VENSTERBLOK'
  | 'PARTTIME'
  | 'FELLOW'
  | 'GEBLOKKEERD';

export interface EligiblePerson {
  id: string;
  codenaam: string;
  category: EligibilityCategory;
  // This candidate's actual count vs. effective ceiling for the slot's own
  // counter (AVOND/WEEKEND/FEESTDAG), ledger delta already folded in - see
  // rosterBands.computeBandStatusByPerson. Shown regardless of category so
  // a planner filling a gap by hand can see who's already at (or even
  // over) their streefbereik before picking someone - the solver itself
  // now never assigns past MAX_BAND_OVERSHOOT (solver/constraints.py), but
  // a manual pick is never blocked by that, on purpose (see this file's
  // own module doc comment), so nothing here stops a planner from doing
  // it deliberately - it just stops them from doing it blindly.
  band_count: number;
  band_max: number;
  /** A fellow this period, whatever this slot's category (lib/fellows.ts). */
  fellow: boolean;
}

export interface UnfilledSlot {
  slot_id: string;
  datum: string;
  iso_week: number;
  teller: string;
  benodigd_aantal_personen: number;
  assigned_count: number;
  shortfall: number;
  eligible_people: EligiblePerson[];
  /** The period's windows, for the browser to check picks of one round against each other (lib/vooraf.ts). */
  venster: WindowWeeksConfig;
}

interface SlotPreference {
  level: string;
  source: string;
  fellow_blok: number;
}

function categorize(slotPreference: SlotPreference | undefined, windowConflict: boolean): EligibilityCategory {
  if (slotPreference?.level === 'ABSOLUUT') {
    if (slotPreference.fellow_blok) return 'FELLOW';
    return slotPreference.source === 'PARTTIME' ? 'PARTTIME' : 'GEBLOKKEERD';
  }
  if (windowConflict) return 'VENSTERBLOK';
  if (slotPreference?.level === 'LIEVER_NIET') return 'LIEVER_NIET';
  if (slotPreference?.level === 'VOORKEUR') return 'VOORKEUR';
  return 'BESCHIKBAAR';
}

/**
 * Fellows together at the bottom of every candidate list, each part still
 * in codenaam order, instead of scattered among the rest.
 */
function fellowsLast<T extends { id: string }>(people: T[], fellows: Set<string>): T[] {
  return [...people.filter((p) => !fellows.has(p.id)), ...people.filter((p) => fellows.has(p.id))];
}

/** Same resolution generate-roster's solver request uses - see resolveWindowWeeks. */
function getWindowWeeks(period: { bevroren_ruleset_json?: string | null; pool_id: string }) {
  return resolveWindowWeeks(resolveRulesetConfig(period));
}

/**
 * Slots a planner already filled by hand.
 *
 * dienstrooster_assignment has UNIQUE(schedule_version_id, slot_id), so
 * re-solving without excluding these would either collide on insert or
 * overwrite the planner's decision.
 */
export function getManuallyFilledSlotIds(periodId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT slot_id FROM dienstrooster_assignment
       WHERE schedule_version_id = ? AND bron IN ('MANUAL', 'OVERRIDE')`
    )
    .all(periodId) as Array<{ slot_id: string }>;
  return new Set(rows.map((r) => r.slot_id));
}

/**
 * Drop the previous solver attempt so a regenerate replaces it.
 * Deliberately scoped to bron='SOLVER': MANUAL/OVERRIDE rows survive.
 */
export function clearSolverAssignments(periodId: string): number {
  const info = db
    .prepare(`DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ? AND bron = 'SOLVER'`)
    .run(periodId);
  return info.changes;
}

/**
 * Pool members who could take over a specific slot - active pool members
 * during the period, minus `excludePersonId` (normally whoever is already
 * assigned - re-picking them isn't a reassignment).
 *
 * Nobody is excluded for being blocked or window-conflicted: a planner
 * filling a gap or swapping a shift by hand is making a deliberate
 * exception, in consultation with the person taking it, and must be able
 * to pick anyone in the pool. Each person's `category` says why they need
 * a second look, so the manual-assign UI can group the candidate list
 * (beschikbaar / vensterblok / parttime / geblokkeerd) instead of hiding
 * anyone.
 *
 * Shared by the unfilled-slots gap-filling flow below and the
 * already-assigned reassign flow in the assignments grid, so both offer the
 * same notion of "who is actually eligible".
 */
/**
 * True when this person is an active member of the period's pool for
 * dates overlapping the period - exactly who getEligiblePeopleForSlot
 * lists. The manual-assign and reassign routes check it too, so a request
 * built by hand can't put someone on a roster the dropdown would never
 * have offered (a deactivated person, one from another pool).
 */
export function isEligibleForPeriod(periodId: string, personId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM dienstrooster_schedule_period sp
         JOIN dienstrooster_pool_membership pm ON pm.pool_id = sp.pool_id
         JOIN dienstrooster_person p ON p.id = pm.person_id
         WHERE sp.id = ? AND pm.person_id = ?
           AND pm.geldig_vanaf <= sp.eind_datum AND pm.geldig_tot >= sp.start_datum
           AND p.actief = 1
         LIMIT 1`
      )
      .get(periodId, personId)
  );
}

/**
 * Why this person can't take this particular day, or null when they can:
 * not a member of the pool that day (Geldig vanaf/tot, lib/membershipWindow.ts).
 * Taking part somewhere in the period is not enough for a given shift.
 */
export function notMemberOnSlotDate(periodId: string, personId: string, datum: string): string | null {
  const row = db
    .prepare(
      `SELECT sp.pool_id, p.codenaam FROM dienstrooster_schedule_period sp, dienstrooster_person p
       WHERE sp.id = ? AND p.id = ?`
    )
    .get(periodId, personId) as { pool_id: string; codenaam: string } | undefined;
  if (!row) return null;
  return isMemberOnDate(row.pool_id, personId, datum) ? null : notMemberMessage(row.codenaam, datum);
}

export function getEligiblePeopleForSlot(
  periodId: string,
  slotId: string,
  excludePersonId?: string
): EligiblePerson[] {
  const period = db
    .prepare(
      `SELECT pool_id, start_datum, eind_datum, bevroren_ruleset_json
       FROM dienstrooster_schedule_period WHERE id = ?`
    )
    .get(periodId) as
    | { pool_id: string; start_datum: string; eind_datum: string; bevroren_ruleset_json: string | null }
    | undefined;

  if (!period) return [];

  const slot = db
    .prepare(
      `SELECT s.datum, s.iso_jaar, s.iso_week, st.teller
       FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE s.id = ?`
    )
    .get(slotId) as { datum: string; iso_jaar: number; iso_week: number; teller: string } | undefined;
  // Only people who take part on this very day (Geldig vanaf/tot).
  const windows = membershipWindows(period.pool_id, period.start_datum, period.eind_datum);

  const poolMembers = db
    .prepare(
      `SELECT p.id, p.codenaam FROM dienstrooster_pool_membership pm
       JOIN dienstrooster_person p ON p.id = pm.person_id
       WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1
       ORDER BY p.codenaam`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum) as Array<{ id: string; codenaam: string }>;

  const slotPreference = new Map(
    (
      db
        .prepare(
          `SELECT person_id, blocking_level as level, source, fellow_blok FROM dienstrooster_availability
           WHERE blocking_level IS NOT NULL AND slot_id = ?`
        )
        .all(slotId) as Array<SlotPreference & { person_id: string }>
    ).map((r) => [r.person_id, r])
  );
  const fellows = getFellowIds(periodId);

  const windowWeeks = getWindowWeeks(period);
  const windowConflicting = slot
    ? getWindowConflictingPersonIds(periodId, slot.datum, slot.teller, windowWeeks, slotId)
    : new Set<string>();

  const bandStatus = computeBandStatusByPerson(periodId);
  const teller = slot?.teller as Teller | undefined;

  return fellowsLast(poolMembers, fellows)
    .filter((p) => p.id !== excludePersonId && (!slot || coversDate(windows.get(p.id), slot.datum)))
    .map((p) => {
      const status = teller ? bandStatus.get(p.id)?.[teller] : undefined;
      return {
        ...p,
        category: categorize(slotPreference.get(p.id), windowConflicting.has(p.id)),
        band_count: status?.count ?? 0,
        band_max: status?.max ?? 0,
        fellow: fellows.has(p.id),
      };
    });
}

/**
 * How many slots are still short of their required headcount - the same
 * "gap" definition findUnfilledSlots uses, but as a single indexed COUNT
 * query instead of also computing eligible_people (pool members +
 * preferences + a window-conflict batch query) for every one of them.
 *
 * Exists specifically so the period dashboard can show "N diensten nog
 * niet ingevuld" as a compact summary + link to the full fill-gaps page,
 * without paying for the full breakdown just to display a number - a
 * freshly opened period has every slot in this state (the solver hasn't
 * run yet), which used to mean computing eligibility for all of them just
 * to render a page a planner hadn't asked to see yet.
 *
 * `vanaf` (YYYY-MM-DD): only those from that day on (2.27.0).
 */
export function countUnfilledSlots(periodId: string, vanaf = ''): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) as count FROM (
         SELECT s.id,
                s.benodigd_aantal_personen,
                (SELECT COUNT(*) FROM dienstrooster_assignment a
                 WHERE a.schedule_version_id = ? AND a.slot_id = s.id) as assigned_count
         FROM dienstrooster_shift_slot s
         WHERE s.period_id = ? AND s.datum >= ?
       ) gaps
       WHERE gaps.assigned_count < COALESCE(gaps.benodigd_aantal_personen, 1)`
    )
    .get(periodId, periodId, vanaf) as { count: number };
  return row.count;
}

/**
 * Every slot still short of its required headcount, with the pool members
 * who could take it, each with their `category` - see
 * getEligiblePeopleForSlot above for why nobody is filtered out.
 */
export function findUnfilledSlots(periodId: string): UnfilledSlot[] {
  const period = db
    .prepare(
      `SELECT id, pool_id, start_datum, eind_datum, bevroren_ruleset_json
       FROM dienstrooster_schedule_period WHERE id = ?`
    )
    .get(periodId) as
    | {
        id: string;
        pool_id: string;
        start_datum: string;
        eind_datum: string;
        bevroren_ruleset_json: string | null;
      }
    | undefined;

  if (!period) return [];

  const slots = db
    .prepare(
      `SELECT s.id, s.datum, s.iso_jaar, s.iso_week, st.teller, s.benodigd_aantal_personen,
              (SELECT COUNT(*) FROM dienstrooster_assignment a
               WHERE a.schedule_version_id = ? AND a.slot_id = s.id) as assigned_count
       FROM dienstrooster_shift_slot s
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE s.period_id = ?
       ORDER BY s.datum`
    )
    .all(periodId, periodId) as Array<{
    id: string;
    datum: string;
    iso_jaar: number;
    iso_week: number;
    teller: string;
    benodigd_aantal_personen: number;
    assigned_count: number;
  }>;

  const gaps = slots.filter((s) => s.assigned_count < (s.benodigd_aantal_personen || 1));
  if (gaps.length === 0) return [];

  const poolMembers = db
    .prepare(
      `SELECT p.id, p.codenaam FROM dienstrooster_pool_membership pm
       JOIN dienstrooster_person p ON p.id = pm.person_id
       WHERE pm.pool_id = ? AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ? AND p.actief = 1
       ORDER BY p.codenaam`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum) as Array<{ id: string; codenaam: string }>;

  const gapSlotIds = gaps.map((g) => g.id);
  const placeholders = gapSlotIds.map(() => '?').join(',');
  const preferenceRows = db
    .prepare(
      `SELECT person_id, slot_id, blocking_level as level, source, fellow_blok FROM dienstrooster_availability
       WHERE blocking_level IS NOT NULL AND slot_id IN (${placeholders})`
    )
    .all(...gapSlotIds) as Array<SlotPreference & { person_id: string; slot_id: string }>;

  const preferenceBySlot = new Map<string, Map<string, SlotPreference>>();
  for (const row of preferenceRows) {
    if (!preferenceBySlot.has(row.slot_id)) preferenceBySlot.set(row.slot_id, new Map());
    preferenceBySlot.get(row.slot_id)!.set(row.person_id, row);
  }
  const fellows = getFellowIds(periodId);
  const members = fellowsLast(poolMembers, fellows);
  // Per gap, only people who take part on that day (Geldig vanaf/tot).
  const windows = membershipWindows(period.pool_id, period.start_datum, period.eind_datum);

  const windowWeeks = getWindowWeeks(period);
  const bandStatus = computeBandStatusByPerson(periodId);

  return gaps.map((slot) => {
    const slotPreference = preferenceBySlot.get(slot.id) ?? new Map<string, SlotPreference>();
    const windowConflicting = getWindowConflictingPersonIds(
      periodId,
      slot.datum,
      slot.teller,
      windowWeeks,
      slot.id
    );
    const required = slot.benodigd_aantal_personen || 1;
    const teller = slot.teller as Teller;
    return {
      slot_id: slot.id,
      datum: slot.datum,
      iso_week: slot.iso_week,
      teller: slot.teller,
      benodigd_aantal_personen: required,
      assigned_count: slot.assigned_count,
      shortfall: required - slot.assigned_count,
      venster: windowWeeks,
      eligible_people: members.filter((p) => coversDate(windows.get(p.id), slot.datum)).map((p) => {
        const status = bandStatus.get(p.id)?.[teller];
        return {
          ...p,
          category: categorize(slotPreference.get(p.id), windowConflicting.has(p.id)),
          band_count: status?.count ?? 0,
          band_max: status?.max ?? 0,
          fellow: fellows.has(p.id),
        };
      }),
    };
  });
}
