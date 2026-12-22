import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { getBaseUrl, loginAsBeheerder, openAiosSectie } from './setup';

/**
 * Voorstellen voor herverdeling for the AIOS (2.21.0): an AIOS with more dagdiensten than is fair, a
 * colleague with room. The section is in the list with the suggestion in words; Toepassen moves the dienst
 * and, nothing left to propose, the section leaves the list. At 375 pixels nothing goes sideways.
 */

const START = '2095-09-07'; // a Wednesday
const EIND = '2095-09-20';
const stamp = Date.now();
const ids = {} as { period: string; x: string; y: string; za1: string; za2: string };
let snapshot: Map<string, number>;

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

const dd = (datum: string) =>
  (
    db
      .prepare(
        `SELECT sl.id FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
         WHERE sl.period_id = ? AND st.code = 'DD' AND sl.datum = ?`
      )
      .get(ids.period, datum) as { id: string }
  ).id;
const wieHeeft = (slot: string) => (db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE slot_id = ?').get(slot) as { person_id: string }).person_id;

test.beforeAll(() => {
  snapshot = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  ids.period = uuid();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, auto_herinneren, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 'GEGENEREERD', 0, datetime('now'))`
  ).run(ids.period, `AIOS herverdeling e2e ${stamp}`, pool, START, EIND, '2095-07-01T17:00');
  db.transaction(() => persistAiosSlots(ids.period, aiosShiftTypes(pool)!, START, EIND))();
  const persoon = (n: string) => {
    const id = uuid();
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(
      id,
      `ah${n}-${stamp % 100000}`
    );
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, 1, '2095-01-01', '2095-12-31')`
    ).run(uuid(), id, pool);
    db.prepare(
      `INSERT INTO dienstrooster_aios_doel (id, period_id, person_id, doel_punten, doel_feestdagen, doel_nachten, doel_dagen, doel_weekendavonden, doel_weekavonden, doel_uitloopdiensten)
       VALUES (?, ?, ?, 2, 0, 0, 1, 0, 0, 0)`
    ).run(uuid(), ids.period, id);
    return id;
  };
  ids.x = persoon('x');
  ids.y = persoon('y');
  // x both Saturday dagdiensten, where one is fair; y none, where one is fair.
  ids.za1 = dd('2095-09-10');
  ids.za2 = dd('2095-09-17');
  for (const slot of [ids.za1, ids.za2]) {
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
    ).run(uuid(), ids.period, ids.x, slot);
  }
});

test.afterAll(() => {
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(snapshot.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

test('a suggestion in words, Toepassen moves the dienst, and the section leaves the list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const page = await ctx.newPage();
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);
  await openAiosSectie(page, 'Voorstellen voor herverdeling');
  const sectie = page.getByTestId('aios-herverdeling');
  const voorstel = sectie.getByTestId('aios-voorstel');
  await expect(voorstel).toHaveCount(1);
  const x = `ahx-${stamp % 100000}`;
  const y = `ahy-${stamp % 100000}`;
  await expect(voorstel).toContainText(`van ${x} naar ${y}`);
  await expect(voorstel).toContainText(`${x} heeft nu 2 dagdiensten. Eerlijk is 1.`);
  await expect(voorstel).toContainText(`${y} heeft nu 0 dagdiensten. Eerlijk is 1.`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await voorstel.getByRole('button', { name: 'Toepassen' }).click();
  await expect.poll(() => wieHeeft(ids.za1)).toBe(ids.y);
  expect(wieHeeft(ids.za2)).toBe(ids.x);
  // Nothing left to propose: the section is gone from the page and its list.
  await expect(page.getByTestId('aios-herverdeling')).toHaveCount(0);
  await ctx.close();
});

test('a definitief roster: no suggestion in the list, a voorlopig one still has it (2.26.0)', async ({ browser }) => {
  // Back to x with two dagdiensten where one is fair, whatever the first test left.
  db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE schedule_version_id = ?').run(ids.x, ids.period);
  const zet = (definitief: string | null) =>
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GEPUBLICEERD', gepubliceerd_op = datetime('now'), definitief_op = ? WHERE id = ?`).run(definitief, ids.period);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await loginAsBeheerder(page);
  zet(null);
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);
  await openAiosSectie(page, 'Voorstellen voor herverdeling');
  await expect(page.getByTestId('aios-voorstel')).toHaveCount(1);
  zet(new Date().toISOString());
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);
  await openAiosSectie(page, 'Dienstrooster (gepubliceerd)');
  // The roster is there, with the same two dagdiensten for x; the tab Lijst has the name too, but hidden.
  await expect(page.getByRole('button', { name: `Dagdienst za 10 sep: ahx-${stamp % 100000}.` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Dagdienst za 17 sep: ahx-${stamp % 100000}.` })).toBeVisible();
  await expect(page.getByTestId('aios-herverdeling')).toHaveCount(0);
  await ctx.close();
});
