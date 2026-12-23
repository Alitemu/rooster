/**
 * The saldo of who comes into the pool or stays out of it between two periods (2.27.0, the audit of 2.26.0).
 *
 * - Added when the roster was already made: nothing was divided over them, so they owe nothing. They were booked
 *   their share of what was left of the period as diensten to make up, and nobody else got fewer for it.
 * - No member for a whole period: the saldo waits for them. It was gone, for better and for worse.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { computeCarryOver, doorgeschovenSaldo, refreshCarryOverForPeriod } from './carryOver';
import { bandCheckForPeriod } from './bandShortfall';
import { feestdagAchterstand } from './feestdagHistory';
import { computeMemberTargets } from './rosterBands';
import { streefbereikRij, uitkomstPerSoort } from './streefbereikPerPersoon';
import { insert, now } from '@/tests/fixtures/dienstWorlds';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';

let v: Verloop;
let leden: string[];
beforeEach(async () => {
  v = await startVerloop();
  leden = ['a', 'b', 'c', 'd'].map((n) => v.lid(n));
});
afterEach(() => v.stop());

/** 4 weeks of 4 people: 5 avonddiensten and 2 weekenddiensten each. */
const RUST = { windowWeeks: 0, bandAvond: [5, 6], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };
const DAGEN = [
  ['2097-03-04', '2097-03-31'],
  ['2097-04-01', '2097-04-28'],
  ['2097-04-29', '2097-05-26'],
] as const;

/** Every counter over `mensen` in turn; `krijgt` changes who gets the n-th dienst of a counter. */
function verdeel(mensen: string[], krijgt: (teller: string, n: number) => string | null = () => null) {
  v.solver((vraag) => {
    const beurt: Record<string, number> = {};
    return vraag.slots.map((s) => {
      const n = (beurt[s.shift_type_name] = (beurt[s.shift_type_name] ?? -1) + 1);
      return { slot_id: s.id, person_id: krijgt(s.shift_type_name, n) ?? mensen[n % mensen.length] };
    });
  });
}
async function gemaakt(nr: 0 | 1 | 2) {
  const [start, eind] = DAGEN[nr];
  const id = await v.open(start, eind, RUST);
  await v.sluit(id);
  if (nr > 0) await v.bevestigOverloop(id);
  expect((await v.genereer(id)).einde).toBe('DONE');
  return id;
}
const rij = (id: string) => db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(id) as Parameters<typeof computeCarryOver>[0];
const van = (id: string, persoon: string) => computeCarryOver(rij(id)).filter((e) => e.person_id === persoon).map((e) => [e.teller, e.delta]);
const saldo = (id: string, person_id: string, teller: string, delta: number) =>
  insert('dienstrooster_ledger_entry', {
    person_id, pool_id: v.pool, teller, geldt_voor_periode_id: id, delta, reden: 'Verloop', categorie: 'CORRECTIE', aangemaakt_door: v.planner, aangemaakt_op: now,
  });

describe('added when the roster was already made', () => {
  it('owes nothing for that period, and the others stay where they were', async () => {
    verdeel(leden);
    const id = await gemaakt(0);
    const voor = computeCarryOver(rij(id));
    const bereiken = computeMemberTargets(id);
    const nieuw = v.lid('nieuw', '2097-03-18');
    expect(van(id, nieuw)).toEqual([]);
    expect(computeCarryOver(rij(id))).toEqual(voor);
    const doel = computeMemberTargets(id);
    for (const p of leden) expect(doel.get(p)).toEqual(bereiken.get(p));
    // For the planner: up to half of what the others get, nothing short, and why.
    expect(doel.get(nieuw)!.AVOND).toMatchObject({ min: 0, max: 3, laterBij: true });
    expect(uitkomstPerSoort(doel.get(nieuw)!, { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 })).toEqual({ AVOND: 'goed', WEEKEND: 'goed', FEESTDAG: 'goed' });
    expect(streefbereikRij(doel.get(nieuw)!).AVOND).toEqual({ tekst: '0 tot en met 3', toelichting: 'kwam erbij toen het rooster er al was' });
  });

  it('leaves the others where they were also when the range is worked out from the diensten, in a roster of before 2.29.0', async () => {
    verdeel(leden);
    const id = await gemaakt(0);
    // No streefbereik held (lib/vastBereik.ts): worked out every time.
    db.prepare('UPDATE dienstrooster_period_factor SET dekking = NULL, bereik_json = NULL WHERE period_id = ?').run(id);
    db.prepare('UPDATE dienstrooster_schedule_period SET bevroren_ruleset_json = ? WHERE id = ?').run(JSON.stringify({ windowWeeks: 0 }), id);
    // 20 avonddiensten for 4 people is 5 of 6; for 4,5 it would be 4 of 5.
    expect(computeMemberTargets(id).get(leden[0])!.AVOND).toMatchObject({ min: 5, max: 6 });
    v.lid('nieuw', '2097-03-18');
    expect(computeMemberTargets(id).get(leden[0])!.AVOND).toMatchObject({ min: 5, max: 6 });
  });

  it('counts in what the planner is told before generating again', async () => {
    verdeel(leden);
    const id = await gemaakt(0);
    const tekort = () => bandCheckForPeriod(id, { bandAvond: [3, 4] })!.bereik_tekort.AVOND;
    // At most 4 each is 16 of the 20 avonddiensten. The next generation has a fifth person for them.
    expect(tekort()).toEqual({ maximaal: 16, diensten: 20, voorgesteld: [5, 6] });
    v.lid('nieuw');
    expect(tekort()).toEqual({ maximaal: 20, diensten: 20, voorgesteld: [4, 5] });
  });

  it('is an ordinary participant from the next generation on', async () => {
    verdeel(leden);
    const id = await gemaakt(0);
    const nieuw = v.lid('nieuw', '2097-03-18');
    expect((await v.genereer(id)).einde).toBe('DONE');
    // Now it was divided over them too, and they got nothing: 2 of 3 avonddiensten short.
    expect(v.vragen.at(-1)!.band_overrides[nieuw].AVOND).toEqual([2, 3]);
    expect(computeMemberTargets(id).get(nieuw)!.AVOND).toMatchObject({ min: 2, max: 3 });
    expect(van(id, nieuw)).toContainEqual(['AVOND', 2]);
  });

  it('keeps the saldo they brought in: a debt goes down by what they do, a credit waits', async () => {
    verdeel(leden);
    const id = await gemaakt(0);
    const schuld = v.lid('schuld', '2097-03-18');
    const tegoed = v.lid('tegoed', '2097-03-18');
    saldo(id, schuld, 'AVOND', 2);
    saldo(id, tegoed, 'AVOND', -2);
    expect(van(id, schuld)).toEqual([['AVOND', 2]]);
    expect(van(id, tegoed)).toEqual([['AVOND', -2]]);
    const doel = computeMemberTargets(id).get(schuld)!;
    expect(uitkomstPerSoort(doel, { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 }).AVOND).toBe('goed');
    expect(streefbereikRij(doel).AVOND).toEqual({
      tekst: '0 tot en met 5',
      toelichting: 'kwam erbij toen het rooster er al was, basis naar rato 0 tot en met 3, 2 diensten extra uit het saldo',
    });
    // Given diensten of the others by hand: first the debt, then up to their share (3), then it counts.
    const avonden = v.rooster(id).filter((d) => d.teller === 'AVOND');
    const zet = db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE id = ?');
    const krijgt = (persoon: string, n: number) => avonden.splice(0, n).forEach((d) => zet.run(persoon, d.id));
    krijgt(schuld, 1);
    expect(van(id, schuld)).toEqual([['AVOND', 1]]);
    krijgt(schuld, 1);
    expect(van(id, schuld)).toEqual([]);
    krijgt(schuld, 3);
    expect(van(id, schuld)).toEqual([]);
    krijgt(schuld, 1);
    expect(van(id, schuld)).toEqual([['AVOND', -1]]);
    krijgt(tegoed, 3);
    expect(van(id, tegoed)).toEqual([['AVOND', -2]]);
    krijgt(tegoed, 1);
    expect(van(id, tegoed)).toEqual([['AVOND', -3]]);
  });

  it('is not behind on feestdagdiensten either', async () => {
    verdeel(leden);
    // Goede Vrijdag and Pasen of 2097 are in this one.
    const id = await v.open('2097-04-01', '2097-04-28', RUST);
    await v.sluit(id);
    expect((await v.genereer(id)).einde).toBe('DONE');
    expect(v.diensten(id, 'FEESTDAG').length).toBeGreaterThan(0);
    await v.lukt(v.publiceer(id));
    const voor = feestdagAchterstand(v.pool, '2097-06-01');
    const nieuw = v.lid('nieuw', '2097-04-15');
    const na = feestdagAchterstand(v.pool, '2097-06-01');
    expect(na.get(nieuw)).toBe(0);
    for (const p of leden) expect(na.get(p)).toBe(voor.get(p));
  });
});

describe('no member for a whole period', () => {
  it('finds the saldo back afterwards, a debt as well as a credit', async () => {
    const [a, b, c, d] = leden;
    // The first period: a does 2 avonddiensten too few, b 2 more than the range.
    verdeel([c, d], (teller, n) => (teller === 'AVOND' ? (n < 3 ? a : n < 11 ? b : null) : [a, b, c, d][n % 4]));
    const een = await gemaakt(0);
    await v.lukt(v.publiceer(een));
    // Neither is a member in the second.
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2097-03-31' WHERE person_id IN (?, ?)`).run(a, b);
    verdeel([c, d]);
    const twee = await gemaakt(1);
    expect([v.saldo(twee, a), v.saldo(twee, b)]).toEqual([{ AVOND: 2 }, { AVOND: -2 }]);
    expect(v.vragen.at(-1)!.people).not.toContain(a);
    expect(doorgeschovenSaldo(twee)!.regels.filter((r) => !r.doet_mee).map((r) => r.tekst).sort()).toEqual([
      '2 avonddiensten in te halen van vorige periode',
      '2 avonddiensten te veel gehad in vorige periode',
    ]);
    await v.lukt(v.publiceer(twee));
    // Back in the third.
    for (const p of [a, b]) {
      insert('dienstrooster_pool_membership', { person_id: p, pool_id: v.pool, deelnamefactor: 1, geldig_vanaf: DAGEN[2][0], geldig_tot: '2099-12-31' });
    }
    verdeel(leden);
    const drie = await gemaakt(2);
    expect([v.saldo(drie, a), v.saldo(drie, b)]).toEqual([{ AVOND: 2 }, { AVOND: -2 }]);
    expect(v.vragen.at(-1)!.band_overrides[a].AVOND).toEqual([7, 8]);
    expect(v.vragen.at(-1)!.band_overrides[b].AVOND).toEqual([3, 4]);
    const regels = doorgeschovenSaldo(drie)!.regels.filter((r) => r.tekst.includes('eerdere'));
    expect(regels.map((r) => [r.tekst, r.doet_mee]).sort()).toEqual([
      ['2 avonddiensten in te halen van een eerdere periode', true],
      ['2 avonddiensten te veel gehad in een eerdere periode', true],
    ]);
    // Worked out again: the same rows, nothing booked twice.
    expect(refreshCarryOverForPeriod(drie, v.planner).changed).toBe(false);
  });
});
