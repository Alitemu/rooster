import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, getBaseUrl, loginAsBeheerder, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.31.0: what the flow reported back about a mailing. Under Versturen every mailing says by itself whether it
 * was sent; one that is not confirmed after two looks, or that missed someone, stands above the sections until
 * the planner says it was looked into. Both diensten, on a phone. Looking in the mailbox: lib/verzending.test.ts.
 */
function verzending(periodId: string, dienst: 'ACHTERWACHT' | 'AIOS', uitslag: Record<string, string> | null, minutenGeleden: number) {
  const op = new Date(Date.now() - minutenGeleden * 60_000).toISOString();
  db.prepare(
    `INSERT INTO dienstrooster_verzending (id, period_id, dienst, code_hash, soort, automatisch, codenamen_json, verstuurd_op, gemeld_op, uitslag_json, controles)
     VALUES (?, ?, ?, ?, 'HERINNERING', 0, '["staf01","staf02"]', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), periodId, dienst, crypto.randomUUID(), op, uitslag ? op : null, uitslag ? JSON.stringify(uitslag) : null, uitslag ? 1 : 0);
}

async function nalopen(page: Page, url: string, periodId: string) {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  // Above the sections: only the one that missed someone.
  const aandacht = page.getByTestId('verzendingen-aandacht');
  await expect(aandacht.locator('li')).toHaveCount(1);
  await expect(aandacht).toContainText('1 van de 2 mails verstuurd. Geen geldig adres in de adressenlijst: staf02.');

  await openOnderdeel(page, 'Versturen');
  const lijst = page.getByTestId('verzendingen').locator('li');
  await expect(lijst).toHaveCount(3);
  await expect(lijst.nth(0)).toContainText('Naar de stroom gestuurd.');
  await expect(lijst.nth(1)).toContainText('Alle 2 mails zijn verstuurd.');
  // The outcome comes in while the page is open: it shows by itself.
  db.prepare('UPDATE dienstrooster_verzending SET gemeld_op = verstuurd_op, uitslag_json = ? WHERE period_id = ? AND gemeld_op IS NULL').run('{"staf01":"1","staf02":"1"}', periodId);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(lijst.nth(0)).toContainText('Alle 2 mails zijn verstuurd.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await aandacht.getByRole('button', { name: 'Ik heb het gecontroleerd' }).click();
  await expect(aandacht).toHaveCount(0);
  // The outcome itself stays in the list.
  await expect(lijst.nth(2)).toContainText('Geen geldig adres');
  await expect(lijst.nth(2).getByRole('button')).toHaveCount(0);
}

function drieVerzendingen(periodId: string, dienst: 'ACHTERWACHT' | 'AIOS') {
  verzending(periodId, dienst, { staf01: '1', staf02: '2' }, 180);
  verzending(periodId, dienst, { staf01: '1', staf02: '1' }, 90);
  verzending(periodId, dienst, null, 5);
}

test('achterwacht: every mailing says what became of it, and a missed one asks for a look', async ({ page }) => {
  const data = createTestPeriod('OPEN');
  try {
    drieVerzendingen(data.period.id, 'ACHTERWACHT');
    await loginAsPlanner(page);
    await nalopen(page, `${getBaseUrl()}/planner/period/${data.period.id}`, data.period.id);
  } finally {
    cleanupTestData(data.period.id, data.users.map((u) => u.id));
  }
});

test('AIOS: the same on their own page', async ({ page }) => {
  const id = crypto.randomUUID();
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, auto_herinneren, aangemaakt_op)
     VALUES (?, ?, ?, '2093-08-03', '2093-08-16', '2093-06-01T17:00', 'OPEN', 0, datetime('now'))`
  ).run(id, `AIOS verzendingen e2e ${id.slice(0, 6)}`, pool);
  try {
    drieVerzendingen(id, 'AIOS');
    await loginAsBeheerder(page);
    await nalopen(page, `${getBaseUrl()}/planner/period/${id}`, id);
  } finally {
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE entiteit_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(id);
  }
});
