import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { db } from '@/db/client';
import { getSwapCandidates } from './swapCandidates';

/**
 * The hard rules:
 * - every colleague is labelled by how they stand towards the day they
 *   would receive (the requester's offered shift): blocked, voorkeur,
 *   liever niet, already working that week, or nothing marked.
 * - a colleague who would end up with two shifts close together (same
 *   week, or within the window) is labelled KORT_OP_ELKAAR - allowed, not
 *   refused - and the requester's own proximity is flagged separately.
 * - past shifts and other shift types are not offered at all.
 * - who the colleague is never comes along (2.27.0): what they marked for a
 *   day is shown, so not next to a codenaam or an id.
 */

const created = { pools: [] as string[], people: [] as string[] };

function createFixture(windowWeeks: number) {
  const rulesetId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', datetime('now'))`
  ).run(rulesetId);
  const poolId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_pool (id, naam, ruleset_id, aangemaakt_op) VALUES (?, 'Pool', ?, datetime('now'))`
  ).run(poolId, rulesetId);
  created.pools.push(poolId);
  const avond = crypto.randomUUID();
  const weekend = crypto.randomUUID();
  db.prepare(`INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller) VALUES (?, ?, 'Avond', 'AVOND')`).run(
    avond,
    poolId
  );
  db.prepare(
    `INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller) VALUES (?, ?, 'Weekend', 'WEEKEND')`
  ).run(weekend, poolId);
  const periodId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period
       (id, pool_id, naam, start_datum, eind_datum, deadline, status, bevroren_ruleset_json, definitief_op, aangemaakt_op)
     VALUES (?, ?, 'P', '2099-03-02', '2099-04-26', '2099-01-01T00:00', 'GEPUBLICEERD', ?, datetime('now'), datetime('now'))`
  ).run(periodId, poolId, JSON.stringify({ windowWeeks }));

  // Everyone takes part for the whole period unless a test says otherwise.
  const person = (label: string, geldig_vanaf = '2020-01-01', geldig_tot = '2100-12-31') => {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`
    ).run(id, `${label}-${id.slice(0, 6)}`);
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot) VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, poolId, geldig_vanaf, geldig_tot);
    created.people.push(id);
    return id;
  };
  const shift = (personId: string, datum: string, week: number, type = avond) => {
    const slotId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO dienstrooster_shift_slot (id, period_id, shift_type_id, datum, iso_jaar, iso_week)
       VALUES (?, ?, ?, ?, 2099, ?)`
    ).run(slotId, periodId, type, datum, week);
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
    ).run(crypto.randomUUID(), periodId, personId, slotId);
    return slotId;
  };
  const mark = (personId: string, slotId: string, level: string) =>
    db.prepare(
      `INSERT INTO dienstrooster_availability (id, person_id, slot_id, blocking_level, source, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'MANUAL', datetime('now'))`
    ).run(crypto.randomUUID(), personId, slotId, level);

  const requester = person('Aanvrager');
  const offered = shift(requester, '2099-03-03', 10);
  return { periodId, requester, offered, person, shift, mark, weekend };
}

afterEach(() => {
  for (const poolId of created.pools) {
    for (const { id } of db.prepare('SELECT id FROM dienstrooster_schedule_period WHERE pool_id = ?').all(poolId) as Array<{
      id: string;
    }>) {
      db.prepare('DELETE FROM dienstrooster_swap_request WHERE periode_id = ?').run(id);
      db.prepare(
        'DELETE FROM dienstrooster_availability WHERE slot_id IN (SELECT id FROM dienstrooster_shift_slot WHERE period_id = ?)'
      ).run(id);
      db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_shift_slot WHERE period_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(id);
    }
    db.prepare('DELETE FROM dienstrooster_shift_type WHERE pool_id = ?').run(poolId);
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE pool_id = ?').run(poolId);
    const pool = db.prepare('SELECT ruleset_id FROM dienstrooster_pool WHERE id = ?').get(poolId) as { ruleset_id: string };
    db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(poolId);
    db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(pool.ruleset_id);
  }
  for (const id of created.people) db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  created.pools = [];
  created.people = [];
});

// By slot, not by person: a colleague with two shifts is two candidates,
// and swapping for one of them can be fine while the other conflicts.
function categoryOf(result: ReturnType<typeof getSwapCandidates>, slotId: string) {
  if (!result.ok) throw new Error(result.message);
  return result.candidates.find((c) => c.slot_id === slotId)?.category;
}

describe('getSwapCandidates', () => {
  it("labels each colleague by how they stand towards the offered day", () => {
    const f = createFixture(2);
    const blocked = f.person('Blok');
    const likes = f.person('Graag');
    const ratherNot = f.person('Liever');
    const neutral = f.person('Neutraal');
    const tooClose = f.person('Dichtbij');

    const blockedShift = f.shift(blocked, '2099-04-06', 15);
    const likesShift = f.shift(likes, '2099-04-07', 15);
    const ratherNotShift = f.shift(ratherNot, '2099-04-08', 15);
    const neutralShift = f.shift(neutral, '2099-04-09', 15);
    const tooCloseShift = f.shift(tooClose, '2099-04-13', 16);
    // Giving up their week-16 shift for the offered week-10 one would put
    // them a week from their own week-11 shift. (Swapping that week-11
    // shift itself is fine: it goes away.)
    const tooCloseOther = f.shift(tooClose, '2099-03-09', 11);

    f.mark(blocked, f.offered, 'ABSOLUUT');
    f.mark(likes, f.offered, 'VOORKEUR');
    f.mark(ratherNot, f.offered, 'LIEVER_NIET');

    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    expect(categoryOf(result, blockedShift)).toBe('GEBLOKKEERD');
    expect(categoryOf(result, likesShift)).toBe('VOORKEUR');
    expect(categoryOf(result, ratherNotShift)).toBe('LIEVER_NIET');
    expect(categoryOf(result, neutralShift)).toBe('BESCHIKBAAR');
    expect(categoryOf(result, tooCloseShift)).toBe('KORT_OP_ELKAAR');
    expect(categoryOf(result, tooCloseOther)).toBe('BESCHIKBAAR');
  });

  it('flags a colleague who already works that week, when the window rule itself allows it', () => {
    const f = createFixture(0);
    const busy = f.person('Druk');
    const later = f.shift(busy, '2099-04-06', 15);
    f.shift(busy, '2099-03-05', 10);

    expect(categoryOf(getSwapCandidates(f.requester, f.periodId, f.offered), later)).toBe('KORT_OP_ELKAAR');
  });

  it('leaves out a swap that would give someone a day outside Geldig vanaf/tot', () => {
    const f = createFixture(2);
    // Leaves before the offered day (2099-03-03), so can't take it over.
    const leaves = f.person('Vertrekt', '2020-01-01', '2099-03-02');
    const leavesShift = f.shift(leaves, '2099-02-24', 9);
    // Starts later: fine for their own shift, but the requester can take it.
    const starts = f.person('Begint', '2099-03-01');
    const startsShift = f.shift(starts, '2099-04-06', 15);

    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    expect(categoryOf(result, leavesShift)).toBeUndefined();
    expect(categoryOf(result, startsShift)).toBe('BESCHIKBAAR');
  });

  it('leaves out past shifts and other shift types', () => {
    const f = createFixture(2);
    const past = f.person('Verleden');
    const weekendOnly = f.person('Weekend');
    const pastShift = f.shift(past, '2020-01-07', 2);
    const weekendShift = f.shift(weekendOnly, '2099-04-11', 15, f.weekend);

    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    expect(categoryOf(result, pastShift)).toBeUndefined();
    expect(categoryOf(result, weekendShift)).toBeUndefined();
  });

  it('flags the requester separately when they would end up with two shifts close together', () => {
    const f = createFixture(2);
    // The requester keeps a week-16 shift; asking for a colleague's week-15
    // shift puts those one week apart.
    f.shift(f.requester, '2099-04-13', 16);
    const colleague = f.person('Collega');
    const theirs = f.shift(colleague, '2099-04-06', 15);

    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    if (!result.ok) throw new Error(result.message);
    const candidate = result.candidates.find((c) => c.slot_id === theirs)!;
    expect(candidate.requester_te_dichtbij).toBe(true);
    expect(candidate.category).toBe('BESCHIKBAAR');
  });

  it("refuses a shift that isn't the requester's own", () => {
    const f = createFixture(2);
    const other = f.person('Ander');
    const theirs = f.shift(other, '2099-04-06', 15);
    const result = getSwapCandidates(f.requester, f.periodId, theirs);
    expect(result.ok).toBe(false);
  });

  // 1.3.0, the planner's choice: warn, do not refuse (lib/swapEigenBlokkade.ts).
  it("keeps a shift on a day the requester blocked, marked for the warning; liever niet is not marked", () => {
    const f = createFixture(2);
    const ander = f.person('Ander');
    const geblokkeerd = f.shift(ander, '2099-04-06', 15);
    const lieverNiet = f.shift(ander, '2099-04-13', 16);
    const vrij = f.shift(ander, '2099-04-20', 17);
    f.mark(f.requester, geblokkeerd, 'ABSOLUUT');
    f.mark(f.requester, lieverNiet, 'LIEVER_NIET');
    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    if (!result.ok) throw new Error(result.message);
    const merk = new Map(result.candidates.map((c) => [c.slot_id, c.requester_geblokkeerd]));
    expect(merk.get(geblokkeerd)).toBe(true);
    expect(merk.get(lieverNiet)).toBe(false);
    expect(merk.get(vrij)).toBe(false);
  });

  it('the dialog names it next to the shift and warns before the request goes out', () => {
    const bron = fs.readFileSync(path.resolve(__dirname, '../components/SwapRequestDialog.tsx'), 'utf-8');
    expect(bron).toContain("? ' (jij hebt die dag zelf geblokkeerd)'");
    expect(bron).toMatch(/requester_geblokkeerd && \(\s*<p[^>]*data-testid="eigen-blokkade">\s*⚠️ \{EIGEN_BLOKKADE_WAARSCHUWING\}/);
  });

  it('marks a colleague already asked for this shift, so they are not asked twice', () => {
    const f = createFixture(2);
    const gevraagd = f.person('Gevraagd');
    const ander = f.person('Ander');
    const hunDienst = f.shift(gevraagd, '2099-04-06', 15);
    const andereDienst = f.shift(ander, '2099-04-13', 16);
    db.prepare(
      `INSERT INTO dienstrooster_swap_request
         (id, periode_id, aanvrager_person_id, aangeboden_slot_id, gevraagde_slot_id, respondent_person_id, status, aangemaakt_op, row_version)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'), 1)`
    ).run(crypto.randomUUID(), f.periodId, f.requester, f.offered, hunDienst, gevraagd);

    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    if (!result.ok) throw new Error(result.message);
    expect(result.candidates.find((c) => c.slot_id === hunDienst)!.al_gevraagd).toBe(true);
    expect(result.candidates.find((c) => c.slot_id === andereDienst)!.al_gevraagd).toBe(false);
  });

  it('gives the shift and the group it is in, never who it is', () => {
    const f = createFixture(2);
    const ander = f.person('Ander');
    f.shift(ander, '2099-04-06', 15);
    f.mark(ander, f.offered, 'ABSOLUUT');
    const result = getSwapCandidates(f.requester, f.periodId, f.offered);
    if (!result.ok) throw new Error(result.message);
    expect(result.candidates.map((c) => Object.keys(c).sort())).toEqual([
      ['al_gevraagd', 'category', 'datum', 'requester_geblokkeerd', 'requester_te_dichtbij', 'slot_id', 'teller'],
    ]);
    expect(JSON.stringify(result)).not.toContain(ander);
  });
});
