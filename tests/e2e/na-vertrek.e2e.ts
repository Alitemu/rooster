import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { cleanupTestData, createTestPeriod, getBaseUrl, loginAsBeheerder, loginAsPlanner, openAiosSectie, openDienstrooster } from './setup';

/**
 * Somebody leaves while their diensten are in the roster (2.103.0). The app names those diensten when the end date is
 * saved, keeps them on top of the period page and marks them in the roster until each has somebody else, and the start
 * page counts them. It appoints nobody. The same for the AIOS. On a phone nothing goes sideways.
 */
const pastOpScherm = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const dagEerder = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

test('achterwacht: named on saving the end date, on top of the period, marked, and gone once solved', async ({ page }) => {
  const data = createTestPeriod('GEPUBLICEERD');
  try {
    // Users 0 and 1 have two diensten each: 0 in the first and the sixth week.
    const [weg, , ander] = data.users;
    const laat = data.slots[5].datum;
    const naam = weg.codenaam;
    await page.setViewportSize({ width: 375, height: 800 });
    await loginAsPlanner(page);
    const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(data.period.id) as { pool_id: string }).pool_id;
    await page.goto(`${getBaseUrl()}/planner/pool/${pool}/staff`);
    const rij = page.locator('tr', { hasText: naam }).first();
    await rij.getByRole('button', { name: 'Bewerken' }).click();
    await page.getByLabel(`Geldig tot voor ${naam}`).fill(isoNaarInvoer(dagEerder(laat)));
    await page.getByRole('button', { name: 'Opslaan' }).first().click();
    const zin = `${naam} staat na ${isoNaarInvoer(dagEerder(laat))} nog op ma ${isoNaarInvoer(laat)}, avonddienst.`;
    await expect(page.getByTestId('rooster-bevestiging')).toContainText(zin);
    await pastOpScherm(page);
    await page.getByRole('button', { name: 'Toch doorgaan' }).click();
    await expect(page.getByTestId('rooster-bevestiging')).toHaveCount(0);

    await page.goto(`${getBaseUrl()}/planner`);
    await expect(page.getByRole('row').filter({ hasText: data.period.name }).getByTestId('volgende-stap')).toHaveText('1 dienst opnieuw toewijzen');

    await page.goto(`${getBaseUrl()}/planner/period/${data.period.id}`);
    const lijst = page.getByTestId('diensten-na-vertrek');
    await expect(lijst).toContainText(`ma ${isoNaarInvoer(laat)}, avonddienst: ${naam}`);
    await expect(page.getByTestId('volgende-stap')).toContainText('1 dienst staat bij iemand die dan niet meedoet.');
    await pastOpScherm(page);
    await openDienstrooster(page);
    await page.getByRole('button', { name: '📋 Lijst' }).click();
    await expect(page.locator('tr', { hasText: isoNaarInvoer(laat) }).getByTestId('na-vertrek')).toHaveText('⚠ doet dan niet mee');
    await page.getByRole('button', { name: '📅 Kalender' }).click();
    await expect(page.getByTestId('na-vertrek')).toHaveCount(1);
    await expect(page.getByTestId('na-vertrek')).toContainText('⚠');
    await pastOpScherm(page);

    // Definitief: nothing to agree with somebody who left, so nothing is asked and no reason is needed (2.104.0).
    db.prepare(`UPDATE dienstrooster_schedule_period SET definitief_op = datetime('now') WHERE id = ?`).run(data.period.id);
    await page.reload();
    await openDienstrooster(page);
    await page.getByRole('button', { name: '📋 Lijst' }).click();
    await page.locator('tr', { hasText: isoNaarInvoer(laat) }).getByRole('button', { name: 'Wijzigen' }).click();
    await page.getByLabel('Kies iemand voor deze dienst').selectOption(ander.id);
    await expect(page.getByTestId('overname-vertrokken')).toContainText(`${naam} doet op die dag niet mee. De dienst telt gewoon mee voor ${ander.codenaam}.`);
    await expect(page.getByTestId('overname-vraag')).toHaveCount(0);
    await pastOpScherm(page);
    await page.getByRole('button', { name: 'Bevestigen' }).click();

    // Somebody else has it: everything about it is gone.
    await expect.poll(() => (db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE slot_id = ?').get(data.slots[5].id) as { person_id: string }).person_id).toBe(ander.id);
    await page.reload();
    await expect(page.getByTestId('volgende-stap')).toBeVisible();
    await expect(page.getByTestId('volgende-stap')).not.toContainText('niet meedoet');
    await expect(lijst).toHaveCount(0);
  } finally {
    cleanupTestData(data.period.id, data.users.map((u) => u.id));
  }
});

test('AIOS: on top of its page, marked in both views, and counted on the start page', async ({ page }) => {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`).all() as Array<{ name: string }>).map((t) => t.name);
  const voor = new Map(tables.map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  try {
    const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
    const period = crypto.randomUUID();
    const naam = `na-vertrek-${Date.now() % 100000}`;
    const periodeNaam = `AIOS na vertrek ${Date.now()}`;
    db.prepare(
      `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, definitief_op, auto_herinneren, aangemaakt_op)
       VALUES (?, ?, ?, '2095-09-07', '2095-09-20', '2095-07-01T17:00', 'GEPUBLICEERD', datetime('now'), 0, datetime('now'))`
    ).run(period, periodeNaam, pool);
    db.transaction(() => persistAiosSlots(period, aiosShiftTypes(pool)!, '2095-09-07', '2095-09-20'))();
    const wie = crypto.randomUUID();
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, dienst_type, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 'AIOS', 1, datetime('now'))`).run(wie, naam);
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot) VALUES (?, ?, ?, 1, '2095-01-01', '2095-09-12')`
    ).run(crypto.randomUUID(), wie, pool);
    const slots = db
      .prepare(`SELECT sl.id FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id WHERE sl.period_id = ? AND st.code = 'DD' AND sl.datum IN ('2095-09-10', '2095-09-17')`)
      .all(period) as Array<{ id: string }>;
    for (const s of slots) {
      db.prepare(`INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op) VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`).run(crypto.randomUUID(), period, wie, s.id);
    }

    await page.setViewportSize({ width: 375, height: 800 });
    await loginAsBeheerder(page);
    await page.goto(`${getBaseUrl()}/planner/period/${period}`);
    const lijst = page.getByTestId('aios-diensten-na-vertrek');
    await expect(lijst.getByRole('listitem')).toHaveText([`za 17-09-2095, dagdienst: ${naam}`]);
    await pastOpScherm(page);
    await openDienstrooster(page);
    const rooster = page.getByTestId('aios-dienstrooster');
    for (const tab of ['📋 Lijst', '📅 Kalender']) {
      await rooster.getByRole('tab', { name: tab }).click();
      await expect(rooster.getByTestId('na-vertrek')).toHaveCount(1);
    }
    await pastOpScherm(page);
    // From the other section back to the roster with its own link.
    await openAiosSectie(page, 'Versturen');
    await lijst.getByRole('button', { name: 'Naar het dienstrooster' }).click();
    await expect(rooster).toBeVisible();

    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2095-12-31' WHERE person_id = ?`).run(wie);
    await page.reload();
    await expect(rooster).toBeVisible();
    await expect(lijst).toHaveCount(0);
  } finally {
    db.pragma('foreign_keys = OFF');
    for (const t of tables) db.prepare(`DELETE FROM ${t} WHERE rowid > ?`).run(voor.get(t) ?? 0);
    db.pragma('foreign_keys = ON');
  }
});
