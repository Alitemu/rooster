import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { answerText, buildWorld, deleteRowsAfter, fill, fingerprint, insert, now, personCookie, routesFrom, rowidSnapshot, tag, type Route, type World } from '../../tests/fixtures/dienstWorlds';

/**
 * The rule: a participant with their own id in the url gets nowhere with the
 * id of someone else's absence, part-time pattern, notice or swap request
 * further on, and no page of theirs names a colleague they have nothing to do
 * with. routeAccess.test.ts covers the id in the url itself.
 *
 * Every route under app/api/person and app/api/aios/deelnemer, so a new one is
 * covered from the start.
 */

const routes = routesFrom(import.meta.glob('./**/route.ts', { eager: true }) as unknown as Record<string, Record<string, unknown>>);
const VAN_IEMAND = /\[(absenceId|patternId|notif-id|meldingId|swap-id|ruilId)\]/;
const werelden: Array<{ w: World; derde: string }> = [];
let begin: Map<string, number>;

beforeAll(() => {
  begin = rowidSnapshot();
  for (const dienst of ['ACHTERWACHT', 'AIOS'] as const) {
    const w = buildWorld(dienst);
    // A third participant of the same pool, who holds none of it.
    const derde = insert('dienstrooster_person', { codenaam: `${dienst === 'AIOS' ? 'aios' : 'staf'}-z-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_person_access_link', { person_id: derde, token_hash: crypto.randomBytes(32).toString('hex'), aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: derde, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2098-01-01', geldig_tot: '2098-12-31' });
    werelden.push({ w, derde });
  }
});
afterAll(() => deleteRowsAfter(begin));

const vanDienst = (w: World) => routes.filter((r) => r.path.startsWith(w.dienst === 'AIOS' ? 'aios/deelnemer/' : 'person/'));

/** `derde` asks for themselves; everything else in the call (absence, pattern, notice, swap, slot) is x's. */
async function vraagAls(route: Route, w: World, derde: string) {
  const { url, params } = fill(route.path, w);
  params.id = derde;
  const eigen = url.replace(`/person/${w.x}`, `/person/${derde}`).replace(`/deelnemer/${w.x}`, `/deelnemer/${derde}`);
  expect(eigen, route.path).toContain(derde);
  const request = new NextRequest(`${eigen}?period_id=${w.period}&periodId=${w.period}&periode_id=${w.period}&slot_id=${w.slot}&slotId=${w.slot}&offered_slot_id=${w.slot}`, {
    method: route.method,
    headers: { 'Content-Type': 'application/json', Cookie: personCookie(derde) },
    body:
      route.method === 'GET'
        ? undefined
        : JSON.stringify({
            van_datum: '2098-03-05', tot_datum: '2098-03-06', soort: 'VAKANTIE', weekdag: 'MA', frequentie: 'ELKE_WEEK',
            geldig_vanaf: '2098-01-01', geldig_tot: '2098-12-31', bevestigd: true,
          }),
  });
  const res = await route.handler(request, { params: Promise.resolve(params) });
  return { status: res.status, tekst: await answerText(res) };
}

describe("a participant with someone else's id further on in the call", () => {
  it.each(['ACHTERWACHT', 'AIOS'])('is refused, and nothing changes (%s)', async (dienst) => {
    const { w, derde } = werelden.find((v) => v.w.dienst === dienst)!;
    const vanX = vanDienst(w).filter((r) => VAN_IEMAND.test(r.path));
    // Absence, pattern, notice and swap, each with something to do: an empty list would prove nothing.
    expect(vanX.length).toBeGreaterThanOrEqual(6);
    const voor = fingerprint(w);
    for (const route of vanX) {
      const { status } = await vraagAls(route, w, derde);
      expect([403, 404], `${route.method} ${route.path}: ${status}`).toContain(status);
    }
    expect(fingerprint(w)).toBe(voor);
  });

  it.each(['ACHTERWACHT', 'AIOS'])('reads no codenaam, absence or preference of a colleague anywhere (%s)', async (dienst) => {
    const { w, derde } = werelden.find((v) => v.w.dienst === dienst)!;
    const lijsten = vanDienst(w).filter((r) => r.method === 'GET' && !VAN_IEMAND.test(r.path));
    expect(lijsten.length).toBeGreaterThanOrEqual(5);
    let gelukt = 0;
    for (const route of lijsten) {
      const { status, tekst } = await vraagAls(route, w, derde);
      if (status === 200) gelukt++;
      for (const vanAnder of [w.x, w.y, w.xCodenaam, w.yCodenaam, w.absence, w.pattern]) {
        expect(tekst.includes(vanAnder), `GET ${route.path} shows ${vanAnder}`).toBe(false);
      }
    }
    expect(gelukt).toBeGreaterThanOrEqual(4);
  });
});
