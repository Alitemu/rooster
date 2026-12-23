/** Dienstdoende after a dienst taken over by agreement (2.30.0): the bar counts who does it, Uitkomst blames nobody. */

import { afterEach, beforeEach, expect, it } from 'vitest';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { GET } from './route';

let v: Verloop;
beforeEach(async () => {
  v = await startVerloop();
});
afterEach(() => v.stop());

it('says it was agreed instead of too many or too few', async () => {
  const [a, b] = ['a', 'b'].map((n) => v.lid(n));
  const id = await v.open('2097-03-04', '2097-03-31', { windowWeeks: 0, bandAvond: [10, 11], bandWeekend: [4, 5], bandFeestdag: [0, 1], distributionMode: 'GELIJK' });
  await v.sluit(id);
  let n = 0;
  v.solver((vraag) => vraag.slots.map((s) => ({ slot_id: s.id, person_id: [a, b][n++ % 2] })));
  await v.genereer(id);
  await v.definitief(id);
  const stand = async () => {
    const { data } = await (await v.lukt(GET(v.vraag(`planner/period/${id}/staffing-overview`, 'GET'), v.ctx(id)))).json();
    const rijen = JSON.stringify(data).includes('"staff"') ? data.staff : (Object.values(data).find((x) => Array.isArray(x)) as unknown);
    return new Map((rijen as Array<{ person_id: string; AVOND: number; uitkomst: { AVOND: string }; overname: { AVOND: string | null } }>).map((r) => [r.person_id, r]));
  };
  const voor = await stand();
  await v.lukt(v.wijzig(id, v.rooster(id).find((r) => r.person_id === b && r.teller === 'AVOND')!, a, 'OVERMACHT'));
  const na = await stand();
  expect([na.get(a)!.AVOND - voor.get(a)!.AVOND, na.get(b)!.AVOND - voor.get(b)!.AVOND]).toEqual([1, -1]);
  for (const p of [a, b]) expect(na.get(p)!.uitkomst.AVOND).toBe(voor.get(p)!.uitkomst.AVOND);
  expect([na.get(a)!.overname.AVOND, na.get(b)!.overname.AVOND]).toEqual(['1 overgenomen, het saldo is afgesproken', '1 afgegeven, het saldo is afgesproken']);
});
