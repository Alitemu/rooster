import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { getBaseUrl, loginAsBeheerder, openAiosSectie, openDienstrooster } from './setup';

/**
 * Vooraf invullen for the AIOS (2.22.0), with the real AIOS-solver: in a closed period the planner gives a
 * night block to an AIOS before the roster is made. The card says it stays; the solver makes the rest around
 * it and the block is that AIOS's still. "Rooster verwijderen" keeps it, unless the planner ticks that it
 * goes too. At 375 pixels.
 */

const START = '2097-07-03'; // a Wednesday
const EIND = '2097-07-16';
const stamp = Date.now();
const ids = {} as { period: string; mensen: string[] };
let snapshot: Map<string, number>;

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

const rijen = () =>
  db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ?').all(ids.period) as Array<{
    slot_id: string;
    person_id: string;
    bron: string;
  }>;

test.beforeAll(() => {
  snapshot = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  ids.period = uuid();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, auto_herinneren, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 'GESLOTEN', 0, datetime('now'))`
  ).run(ids.period, `AIOS vooraf e2e ${stamp}`, pool, START, EIND, '2097-05-01T17:00');
  db.transaction(() => persistAiosSlots(ids.period, aiosShiftTypes(pool)!, START, EIND))();
  ids.mensen = [];
  for (let i = 0; i < 6; i++) {
    const id = uuid();
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(
      id,
      `av${String(i).padStart(2, '0')}-${stamp % 100000}`
    );
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, 1, '2097-01-01', '2097-12-31')`
    ).run(uuid(), id, pool);
    ids.mensen.push(id);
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

test('a block filled in before the roster is made stays through making and removing it', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);

  // Before the roster is made the diensten can be filled in, and the page says what that means.
  await openDienstrooster(page);
  await expect(page.getByTestId('aios-dienstrooster-vooraf')).toContainText('Wat je hier nu invult, is vooraf ingevuld');
  await page.getByRole('button', { name: /^Nachtblok .*Wijzigen$/ }).first().click();
  const wijzig = page.getByTestId('aios-wijzigen');
  await expect(wijzig.getByLabel('Het hele blok')).toBeChecked();
  const kies = wijzig.getByRole('button', { name: /^Kies / }).first();
  const codenaam = (await kies.getAttribute('aria-label'))!.replace(/^Kies /, '');
  await kies.click();
  const toch = wijzig.getByRole('button', { name: /^Ja, (toch indelen|dit is echt de bedoeling)$/ });
  const klaar = page.getByTestId('aios-laatste-wijziging');
  await expect(klaar.or(toch)).toBeVisible();
  if (await toch.isVisible()) await toch.click();
  await expect(klaar).toContainText(`nu ${codenaam}.`);
  const vooraf = rijen();
  expect(vooraf).toHaveLength(3);
  expect(new Set(vooraf.map((r) => r.person_id)).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  // The card says they stay, and the solver makes the rest around them.
  await openAiosSectie(page, 'Periode');
  const paneel = page.getByTestId('aios-rooster-maken');
  await expect(paneel.getByTestId('aios-vooraf')).toContainText('3 diensten zijn vooraf ingevuld. Die blijven staan');
  await paneel.getByLabel('Hoe lang zoeken').selectOption('eigen');
  await paneel.getByLabel(/Aantal minuten/).fill('1');
  await paneel.getByRole('button', { name: 'Rooster maken' }).click();
  await expect(paneel.getByTestId('aios-lege-diensten').getByText(/^Gemaakt op .*: \d+ diensten ingedeeld/)).toBeVisible({ timeout: 200_000 });
  const na = rijen();
  expect(na.length).toBeGreaterThan(3);
  for (const v of vooraf) expect(na.find((r) => r.slot_id === v.slot_id)).toEqual(v);
  expect(na.filter((r) => r.bron === 'SOLVER').every((r) => !vooraf.some((v) => v.slot_id === r.slot_id))).toBe(true);

  // Removed: the block stays, the rest goes. With the box ticked, the block goes too.
  await paneel.getByRole('button', { name: 'Rooster verwijderen' }).click();
  await expect(paneel.getByTestId('aios-verwijderen-uitleg')).toContainText('Wat vooraf was ingevuld, blijft staan zoals afgesproken.');
  await paneel.getByRole('button', { name: 'Ja, rooster verwijderen' }).click();
  await expect(paneel.getByRole('button', { name: 'Rooster maken' })).toBeVisible();
  await expect.poll(() => rijen().length).toBe(3);
  expect(rijen().map((r) => r.slot_id).sort()).toEqual(vooraf.map((r) => r.slot_id).sort());

  await paneel.getByRole('button', { name: 'Rooster maken' }).click();
  await expect(paneel.getByRole('button', { name: 'Rooster verwijderen' })).toBeVisible({ timeout: 200_000 });
  await paneel.getByRole('button', { name: 'Rooster verwijderen' }).click();
  await paneel.getByTestId('aios-verwijderen-vooraf').check();
  await expect(paneel.getByTestId('aios-verwijderen-uitleg')).toContainText('Alle diensten worden weer leeg');
  await paneel.getByRole('button', { name: 'Ja, rooster verwijderen' }).click();
  await expect.poll(() => rijen().length).toBe(0);
  expect((db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_vooraf WHERE period_id = ?').get(ids.period) as { n: number }).n).toBe(0);
});
