/**
 * The hard rule (2.29.0): a made roster is judged by the streefbereik it was made with. A membership or Niet in
 * dienst changed afterwards never gives anyone diensten to make up that the solver divided over the others. Only who
 * is there for less of the period owes less.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { computeCarryOver } from './carryOver';
import { feestdagShares } from './feestdagHistory';
import { computeMemberTargets, TELLERS } from './rosterBands';
import { vasteBereiken } from './vastBereik';
import { insert, now } from '@/tests/fixtures/dienstWorlds';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';

/** 4 weeks with 20 avonddiensten and 8 weekenddiensten. */
const START = '2097-03-04';
const EIND = '2097-03-31';
const REGELS = { windowWeeks: 0, bandAvond: [5, 6], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };

let v: Verloop;
let leden: string[];
beforeEach(async () => {
  v = await startVerloop();
  leden = ['a', 'b', 'c'].map((n) => v.lid(n));
});
afterEach(() => v.stop());

const sluitAf = async () => {
  const id = await v.open(START, EIND, REGELS);
  await v.sluit(id);
  return id;
};
/** Everyone in turn, `half` gets the first two avonddiensten only. */
const verdeel = (half: string | null) =>
  v.solver((vraag) => vraag.slots.map((s, n) => ({ slot_id: s.id, person_id: half && s.shift_type_name === 'AVOND' && n < 2 ? half : leden[n % 3] })));
const maak = async (half: string | null = null) => {
  const id = await sluitAf();
  verdeel(half);
  expect((await v.genereer(id)).einde).toBe('DONE');
  return id;
};
const rij = (id: string) => db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(id) as Parameters<typeof computeCarryOver>[0];
const lidmaatschap = (persoon: string, geldig_tot: string) => db.prepare('UPDATE dienstrooster_pool_membership SET geldig_tot = ? WHERE person_id = ?').run(geldig_tot, persoon);
/** Everything that says what the roster asked of whom. */
const oordeel = (id: string) => ({ doelen: [...computeMemberTargets(id)], overloop: computeCarryOver(rij(id)), feestdagen: [...feestdagShares(rij(id))] });
const bereik = (id: string, persoon: string) => {
  const { min, max } = computeMemberTargets(id).get(persoon)!.AVOND;
  return [min, max];
};

describe('a roster keeps the streefbereik it was made with', () => {
  it('holds for everyone what the solver was sent', async () => {
    const half = v.lid('half', START, '2097-03-17');
    const id = await maak(half);
    const vast = vasteBereiken(id);
    const gestuurd = v.vragen.at(-1)!.band_overrides;
    expect([...vast.keys()].sort()).toEqual([...leden, half].sort());
    for (const [persoon, b] of vast) for (const t of TELLERS) expect(b.basis[t], t).toEqual(gestuurd[persoon][t]);
    expect(vast.get(half)).toMatchObject({ dekking: 0.5, basis: { AVOND: [2, 3] }, fellow: null });
  });

  it('asks nothing more of someone whose Geldig tot is moved out after it was made', async () => {
    const half = v.lid('half', START, '2097-03-17');
    const id = await maak(half);
    const voor = oordeel(id);
    expect(voor.overloop.filter((e) => e.person_id === half && e.teller === 'AVOND')).toEqual([]);
    lidmaatschap(half, '2099-12-31');
    // Two of the 5 or 6 of a whole period: that was booked as 3 avonddiensten to make up.
    expect(oordeel(id)).toEqual(voor);
  });

  it('nor of someone whose Niet in dienst is taken back after it was made', async () => {
    const weg = v.lid('weg');
    const id = await v.open(START, EIND, REGELS);
    const verlof = insert('dienstrooster_absence', { person_id: weg, van_datum: '2097-03-18', tot_datum: EIND, soort: 'NIET_IN_DIENST', aangemaakt_door: weg, aangemaakt_op: now });
    await v.sluit(id);
    verdeel(weg);
    expect((await v.genereer(id)).einde).toBe('DONE');
    const voor = oordeel(id);
    expect(bereik(id, weg)).toEqual([2, 3]);
    db.prepare('DELETE FROM dienstrooster_absence WHERE id = ?').run(verlof);
    expect(oordeel(id)).toEqual(voor);
  });

  it('asks less of someone who leaves after it was made, and the same of the others', async () => {
    const id = await maak();
    // Worked out from the diensten, where one person less raised everyone else's.
    db.prepare('UPDATE dienstrooster_schedule_period SET bevroren_ruleset_json = ? WHERE id = ?').run(JSON.stringify({ windowWeeks: 0 }), id);
    const voor = leden.map((p) => bereik(id, p));
    expect(voor).toEqual([[5, 6], [5, 6], [5, 6]]);
    lidmaatschap(leden[0], '2097-03-17');
    expect(bereik(id, leden[0])[1]).toBeLessThan(6);
    expect([bereik(id, leden[1]), bereik(id, leden[2])]).toEqual([[5, 6], [5, 6]]);
  });

  it('keeps for a fellow the weekend days they had left open', async () => {
    const fellow = leden[0];
    const id = await v.open(START, EIND, REGELS);
    insert('dienstrooster_period_fellow', { period_id: id, person_id: fellow, aangemaakt_op: now });
    const dicht = v.diensten(id, 'WEEKEND').slice(1);
    for (const s of dicht) insert('dienstrooster_availability', { person_id: fellow, slot_id: s.id, blocking_level: 'ABSOLUUT', source: 'MANUAL', aangemaakt_op: now });
    await v.sluit(id);
    v.solver((vraag) => vraag.slots.map((s, n) => ({ slot_id: s.id, person_id: leden[1 + (n % 2)] })));
    expect((await v.genereer(id)).einde).toBe('DONE');
    const doel = () => computeMemberTargets(id).get(fellow)!.WEEKEND;
    expect(vasteBereiken(id).get(fellow)!.fellow).toBe(1);
    expect(doel()).toMatchObject({ min: 0, max: 1, fellow: true });
    db.prepare('DELETE FROM dienstrooster_availability WHERE person_id = ?').run(fellow);
    expect(doel()).toMatchObject({ min: 0, max: 1, fellow: true });
    expect(computeCarryOver(rij(id)).filter((e) => e.person_id === fellow && e.teller === 'WEEKEND')).toEqual([]);
  });

  it('takes the new one with a new roster, and the old one back when that fails', async () => {
    const half = v.lid('half', START, '2097-03-17');
    const id = await maak(half);
    const voor = oordeel(id);
    lidmaatschap(half, '2099-12-31');
    v.solver(() => null);
    expect((await v.genereer(id)).einde).toBe('ERROR');
    expect(oordeel(id)).toEqual(voor);
    verdeel(half);
    expect((await v.genereer(id)).einde).toBe('DONE');
    expect(bereik(id, half)).toEqual([5, 6]);
  });

  it('is worked out as before in a roster from before it was kept', async () => {
    const half = v.lid('half', START, '2097-03-17');
    const id = await maak(half);
    db.prepare('UPDATE dienstrooster_period_factor SET dekking = NULL, bereik_json = NULL WHERE period_id = ?').run(id);
    expect(bereik(id, half)).toEqual([2, 3]);
    lidmaatschap(half, '2099-12-31');
    expect(bereik(id, half)).toEqual([5, 6]);
  });
});
