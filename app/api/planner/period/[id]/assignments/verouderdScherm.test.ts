/**
 * A dienst changes hands only from the person the planner saw on it (lib/toewijzingStand.ts, 2.27.0). A swap
 * keeps the assignment's id, so a page a minute old took the dienst from whoever had just got it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { POST as wisselen } from './[assignment-id]/reassign/route';
import { DELETE as verwijderen } from './[assignment-id]/delete/route';
import { deleteRowsAfter, insert, now, rowidSnapshot, staffCookie, staff } from '../../../../../../tests/fixtures/dienstWorlds';

const ids: Record<string, string> = {};
let rijen: Map<string, number>;

beforeAll(() => {
  rijen = rowidSnapshot();
  const los = crypto.randomUUID().slice(0, 6);
  ids.planner = staff('PLANNER', 'ACHTERWACHT');
  const RULES = { windowWeeks: 0, bandAvond: [1, 2], bandWeekend: [0, 1], bandFeestdag: [0, 0] };
  const ruleset = insert('dienstrooster_ruleset', { naam: `Verouderd ${los}`, versie: 1, config_json: JSON.stringify(RULES), aangemaakt_op: now });
  ids.pool = insert('dienstrooster_pool', { naam: `Verouderd ${los}`, ruleset_id: ruleset, aangemaakt_op: now });
  const type = insert('dienstrooster_shift_type', { pool_id: ids.pool, naam: 'Avond', teller: 'AVOND' });
  ids.period = insert('dienstrooster_schedule_period', {
    pool_id: ids.pool,
    naam: `Verouderd ${los}`,
    start_datum: '2098-03-03',
    eind_datum: '2098-03-09',
    deadline: '2098-02-01T12:00',
    status: 'GEPUBLICEERD',
    gepubliceerd_op: now,
    bevroren_ruleset_json: JSON.stringify(RULES),
    row_version: 1,
    aangemaakt_op: now,
  });
  ids.slot = insert('dienstrooster_shift_slot', {
    period_id: ids.period,
    datum: '2098-03-04',
    shift_type_id: type,
    iso_jaar: 2098,
    iso_week: 10,
    is_feestdag: 0,
    benodigd_aantal_personen: 1,
  });
  for (const p of ['a', 'b', 'c']) {
    ids[p] = insert('dienstrooster_person', { codenaam: `verouderd-${p}-${los}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: ids[p], pool_id: ids.pool, deelnamefactor: 1, geldig_vanaf: '2098-01-01', geldig_tot: '2098-12-31' });
  }
  ids.dienst = insert('dienstrooster_assignment', {
    schedule_version_id: ids.period,
    person_id: ids.a,
    slot_id: ids.slot,
    bron: 'SOLVER',
    row_version: 1,
    aangemaakt_op: now,
  });
  // The swap both colleagues agreed: b has the dienst now, under the same id.
  db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE id = ?').run(ids.b, ids.dienst);
});
afterAll(() => deleteRowsAfter(rijen));

const wie = () => (db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE slot_id = ?').get(ids.slot) as { person_id: string } | undefined)?.person_id;
const vraag = (stap: 'reassign' | 'delete', body: unknown) =>
  [
    new NextRequest(`http://localhost/api/planner/period/${ids.period}/assignments/${ids.dienst}/${stap}`, {
      method: stap === 'delete' ? 'DELETE' : 'POST',
      headers: { 'content-type': 'application/json', cookie: staffCookie(ids.planner) },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: ids.period, 'assignment-id': ids.dienst }) },
  ] as const;

describe('a planner whose page is older than a swap', () => {
  it.each([
    ['the page still shows the one who swapped it away', () => ids.a],
    ['a page from before the app sent who it showed', () => undefined],
    ['something else than an id', () => ({ id: ids.b })],
  ])('changes nothing: %s', async (_naam, was) => {
    const gegeven = await wisselen(...vraag('reassign', { person_id: ids.c, was_person_id: was(), reason: 'Ziek' }));
    expect(gegeven.status).toBe(409);
    expect((await gegeven.json()).error).toMatch(/intussen veranderd. Laad de pagina opnieuw/);
    const weg = await verwijderen(...vraag('delete', { was_person_id: was(), reason: 'Ziek' }));
    expect(weg.status).toBe(409);
    expect(wie()).toBe(ids.b);
  });

  it('goes through once the page shows who has it', async () => {
    const gegeven = await wisselen(...vraag('reassign', { person_id: ids.c, was_person_id: ids.b, reason: 'Ziek' }));
    expect(gegeven.status, await gegeven.clone().text()).toBe(200);
    expect(wie()).toBe(ids.c);
  });
});
