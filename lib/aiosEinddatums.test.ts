import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { aiosEinddatumControle, einddatumsNietGecontroleerd, EINDDATUMS_CONTROLEREN } from '@/lib/aiosEinddatums';
import { POST as openen } from '@/app/api/aios/periode/[id]/openen/route';
import { POST as genereren } from '@/app/api/aios/periode/[id]/genereren/route';
import { GET as einddatums } from '@/app/api/aios/periode/[id]/einddatums/route';
import { buildWorld, deleteRowsAfter, insert, now, rowidSnapshot, staff, staffCookie, tag, type World } from '@/tests/fixtures/dienstWorlds';

/**
 * The check of the end dates (2.23.0): who stops before the end of the quarter after this one is named with
 * their saldo, and opening the period and making the roster wait for the tick; who has no end date (31-12-2099)
 * is named as a warning only; an end date further on is no concern.
 */

const START = '2093-07-01'; // a Wednesday
const EIND = '2093-09-29';
let snapshot: Map<string, number>;
let staf: World;
const w = {} as { pool: string; planner: string; snel: string; laat: string; zonder: string };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (pad: string, body: unknown, cookie = staffCookie(w.planner)) =>
  new NextRequest(`http://localhost/api/aios/periode/${pad}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

function periode(status: string): string {
  const id = insert('dienstrooster_schedule_period', {
    pool_id: w.pool,
    naam: `AiosEinde-${status}-${tag}`,
    start_datum: START,
    eind_datum: EIND,
    deadline: '2093-05-01T17:00',
    status,
    aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(id, aiosShiftTypes(w.pool)!, START, EIND))();
  return id;
}

beforeAll(() => {
  snapshot = rowidSnapshot();
  staf = buildWorld('ACHTERWACHT');
  w.planner = staff('PLANNER', 'AIOS');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosEinde-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosEinde-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
  const aios = (naam: string, tot: string) => {
    const id = insert('dienstrooster_person', { codenaam: `${naam}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: id, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: tot });
    return id;
  };
  // Stops at the end of the next quarter, the last day that counts as soon.
  w.snel = aios('einde-snel', '2093-12-30');
  w.laat = aios('einde-laat', '2094-01-01');
  w.zonder = aios('einde-zonder', '2099-12-31');
});

afterAll(() => deleteRowsAfter(snapshot));

describe('aiosEinddatumControle', () => {
  it('names who stops before the end of the next quarter with the saldo, and who has no end date', () => {
    const c = aiosEinddatumControle(aiosUitnodigPeriode(periode('CONCEPT'))!);
    expect(c.vertrek.map((v) => [v.person_id, v.geldig_tot])).toEqual([[w.snel, '2093-12-30']]);
    expect(c.vertrek[0].saldo).toBe('niets in te halen');
    expect(c.zonder.map((z) => z.person_id)).toEqual([w.zonder]);
  });

  it('takes the last membership: a new one after the first is no departure', () => {
    insert('dienstrooster_pool_membership', { person_id: w.snel, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2093-12-31', geldig_tot: '2096-06-30' });
    try {
      expect(aiosEinddatumControle(aiosUitnodigPeriode(periode('CONCEPT'))!).vertrek).toEqual([]);
    } finally {
      db.prepare(`DELETE FROM dienstrooster_pool_membership WHERE person_id = ? AND geldig_vanaf = '2093-12-31'`).run(w.snel);
    }
  });

  it('only a real true is the tick', () => {
    const p = aiosUitnodigPeriode(periode('CONCEPT'))!;
    for (const x of [undefined, false, 'true', 1]) expect(einddatumsNietGecontroleerd(p, x)).toBe(true);
    expect(einddatumsNietGecontroleerd(p, true)).toBe(false);
  });
});

describe('the routes wait for the tick', () => {
  it('opening the period: refused without it, opened with it', async () => {
    const id = periode('CONCEPT');
    const nee = await openen(post(`${id}/openen`, {}), ctx(id));
    expect(nee.status).toBe(409);
    expect((await nee.json()).error).toMatchObject({ code: 'EINDDATUMS_CONTROLEREN', message: EINDDATUMS_CONTROLEREN });
    const ja = await openen(post(`${id}/openen`, { einddatums_gecontroleerd: true }), ctx(id));
    expect(ja.status).toBe(200);
    expect((db.prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ?').get(id) as { status: string }).status).toBe('OPEN');
  });

  it('making the roster: refused without it', async () => {
    const id = periode('GESLOTEN');
    const nee = await genereren(post(`${id}/genereren`, {}), ctx(id));
    expect(nee.status).toBe(409);
    expect((await nee.json()).error.code).toBe('EINDDATUMS_CONTROLEREN');
  });

  it("the list is the AIOS's planner's only", async () => {
    const id = periode('CONCEPT');
    const req = (cookie: string) => new NextRequest(`http://localhost/api/aios/periode/${id}/einddatums`, { headers: { cookie } });
    const ja = await einddatums(req(staffCookie(w.planner)), ctx(id));
    expect((await ja.json()).data.vertrek).toHaveLength(1);
    expect((await einddatums(req(staffCookie(staf.planner)), ctx(id))).status).toBe(404);
  });
});
