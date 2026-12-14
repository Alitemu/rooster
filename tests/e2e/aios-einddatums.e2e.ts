import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { getBaseUrl, loginAsBeheerder, openAiosSectie } from './setup';

/**
 * The check of the end dates (2.23.0), at 375 pixels: an AIOS who stops soon is named with the date, and
 * "Periode openen" waits for the tick; an AIOS without an end date is named as a warning. Once closed, "Rooster
 * maken" waits for the tick as well.
 */

const START = '2098-07-02'; // a Wednesday
const EIND = '2098-07-15';
const stamp = Date.now();
const ids = {} as { period: string };
let snapshot: Map<string, number>;

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

const snel = `aes-${stamp % 100000}`;
const zonder = `aez-${stamp % 100000}`;

test.beforeAll(() => {
  snapshot = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  ids.period = uuid();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, auto_herinneren, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 'CONCEPT', 0, datetime('now'))`
  ).run(ids.period, `AIOS einddatums e2e ${stamp}`, pool, START, EIND, '2098-06-20T17:00');
  db.transaction(() => persistAiosSlots(ids.period, aiosShiftTypes(pool)!, START, EIND))();
  for (const [codenaam, tot] of [
    [snel, '2098-09-30'],
    [zonder, '2099-12-31'],
  ]) {
    const id = uuid();
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(id, codenaam);
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot) VALUES (?, ?, ?, 1, '2098-01-01', ?)`
    ).run(uuid(), id, pool, tot);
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

const status = () => (db.prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ?').get(ids.period) as { status: string }).status;

test('opening and making the roster wait for the tick while an AIOS stops soon', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);
  await openAiosSectie(page, 'Voorkeuren van de AIOS');

  const blok = page.getByTestId('aios-einddatums');
  await expect(blok).toContainText(`${snel} stopt volgens de app op 30-09-2098.`);
  await expect(blok.getByTestId('aios-zonder-einddatum')).toContainText(`Van ${zonder} staat geen einddatum in de app.`);
  const openen = page.getByRole('button', { name: 'Periode openen' });
  await expect(openen).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await blok.getByTestId('aios-einddatums-vinkje').check();
  await openen.click();
  await expect.poll(status).toBe('OPEN');

  db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(ids.period);
  await page.reload();
  await openAiosSectie(page, 'Periode');
  const paneel = page.getByTestId('aios-rooster-maken');
  await expect(paneel.getByTestId('aios-einddatums')).toContainText(`${snel} stopt volgens de app op 30-09-2098.`);
  await expect(paneel.getByRole('button', { name: 'Rooster maken' })).toBeDisabled();
  await paneel.getByTestId('aios-einddatums-vinkje').check();
  await expect(paneel.getByRole('button', { name: 'Rooster maken' })).toBeEnabled();
});
