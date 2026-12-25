import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { answerText, buildWorld, deleteRowsAfter, fill, personCookie, routesFrom, rowidSnapshot, staff, staffCookie, type World } from '../../tests/fixtures/dienstWorlds';

/**
 * The rule (2.99.0, lib/namen.ts): an e-mail address is for the planner of the dienst on Namen en adressen and for
 * the encrypted mail, nowhere else. Every GET under app/api is asked by a participant with their own ids and by the
 * planner; nobody's address may be in an answer, their own included, but for the one route that is about it.
 */
const MAG = new Set(['planner/namen']);
const ADRES = 'adreslek-merkteken@ward.test';
const routes = routesFrom(import.meta.glob('./**/route.ts', { eager: true }) as unknown as Record<string, Record<string, unknown>>).filter((r) => r.method === 'GET');

let voor: Map<string, number>;
const worlds: World[] = [];
let admin = '';
beforeAll(() => {
  voor = rowidSnapshot();
  for (const d of ['ACHTERWACHT', 'AIOS'] as const) {
    const w = buildWorld(d);
    worlds.push(w);
    for (const id of [w.x, w.y]) db.prepare('UPDATE dienstrooster_person SET email = ? WHERE id = ?').run(ADRES, id);
  }
  admin = staff('ADMIN', 'ACHTERWACHT');
});
afterAll(() => deleteRowsAfter(voor));

const vraag = async (route: (typeof routes)[number], w: World, cookie: string) => {
  const { url, params } = fill(route.path, w);
  const res = await route.handler(new NextRequest(`${url}?period_id=${w.period}&dienst=${w.dienst}`, { headers: { Cookie: cookie } }), { params: Promise.resolve(params) });
  return { status: res.status, tekst: await answerText(res) };
};

describe('nobody reads an e-mail address where they should not', () => {
  it.each(routes.map((r) => [r.path, r] as const))('%s', async (pad, route) => {
    for (const w of worlds) {
      expect((await vraag(route, w, personCookie(w.x))).tekst).not.toContain(ADRES);
      if (MAG.has(pad)) continue;
      for (const wie of [w.planner, admin]) expect((await vraag(route, w, staffCookie(wie))).tekst).not.toContain(ADRES);
    }
  });

  it('sees an address when one is there', async () => {
    const namen = routes.find((r) => r.path === 'planner/namen')!;
    expect((await vraag(namen, worlds[0], staffCookie(worlds[0].planner))).tekst).toContain(ADRES);
  });
});
