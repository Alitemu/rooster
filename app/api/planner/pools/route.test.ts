import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { addDays } from '@/lib/holidays';
import { localIsoDate } from '@/lib/localDate';
import { buildWorld, deleteRowsAfter, insert, now, rowidSnapshot, staffCookie, tag, type World } from '../../../../tests/fixtures/dienstWorlds';
import { GET } from './route';

/**
 * The rule (2.27.0): the start page's "N leden" is who is in the pool now or
 * will be. It counted every membership there ever was, so whoever had left
 * stayed a member and whoever came back counted twice.
 */
let snapshot: Map<string, number>;
let w: World;
const vandaag = localIsoDate();

beforeAll(() => {
  snapshot = rowidSnapshot();
  w = buildWorld('ACHTERWACHT');
});
afterAll(() => deleteRowsAfter(snapshot));

const lid = (naam: string, vanaf: string, tot: string, actief = 1) => {
  const id = insert('dienstrooster_person', { codenaam: `PoolTel-${naam}-${tag}`, rol: 'DEELNEMER', actief, aangemaakt_op: now });
  insert('dienstrooster_pool_membership', { person_id: id, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: vanaf, geldig_tot: tot });
  return id;
};

const aantal = async () => {
  const res = await GET(new NextRequest('http://localhost/api/planner/pools', { headers: { cookie: staffCookie(w.planner) } }));
  expect(res.status).toBe(200);
  return ((await res.json()).data as Array<{ id: string; member_count: number }>).find((p) => p.id === w.pool)!.member_count;
};

describe('GET /api/planner/pools', () => {
  it('counts each person once, and only who is in the pool now or later', async () => {
    const begin = await aantal();
    lid('vertrokken', '2020-01-01', addDays(vandaag, -1));
    expect(await aantal()).toBe(begin);
    lid('uitgezet', '2020-01-01', '2100-12-31', 0);
    expect(await aantal()).toBe(begin);
    lid('laatste-dag', '2020-01-01', vandaag);
    lid('begint-nog', addDays(vandaag, 30), '2100-12-31');
    expect(await aantal()).toBe(begin + 2);
    // Back after a break, or in two stretches: one person.
    const twee = lid('twee', '2020-01-01', addDays(vandaag, 10));
    insert('dienstrooster_pool_membership', { person_id: twee, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: addDays(vandaag, 60), geldig_tot: '2100-12-31' });
    expect(await aantal()).toBe(begin + 3);
  });
});
