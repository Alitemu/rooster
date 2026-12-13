import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, loginAsBeheerder, loginAsPlanner, getBaseUrl, openGebruikersmenu } from './setup';

/**
 * The planner's start page since 2.13.0 (step 3 of the planner's six points):
 * - the periods per dienst, each with its staff link on top and per period its next step in a few words
 *   (lib/periodeKortStap.ts), from what the list knows: the status, the deadline, the invitations;
 * - the account and the beheerder's settings behind one button (components/GebruikersMenu.tsx): Escape
 *   and a click next to it close it with the focus back on the button, and a phone does not scroll sideways.
 */

let testData: ReturnType<typeof createTestPeriod>;

test.beforeAll(() => {
  testData = createTestPeriod('OPEN');
});
test.afterAll(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

const zet = (kolommen: string, ...waarden: unknown[]) =>
  db.prepare(`UPDATE dienstrooster_schedule_period SET ${kolommen} WHERE id = ?`).run(...(waarden as never[]), testData.period.id);
const rij = (page: Page) => page.getByRole('row').filter({ hasText: testData.period.name });

test('the periods per dienst, each with its staff and per period its next step', async ({ page }) => {
  zet('uitgenodigd_op = NULL, deadline = ?', '2099-03-01T17:00');
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner`);

  // The beheerder sees both diensten, each a block with its name, its staff and its periods.
  const groepen = page.getByTestId('periodes-per-dienst');
  await expect(groepen.first()).toBeVisible();
  expect(await groepen.count()).toBeGreaterThanOrEqual(2);
  const eigen = groepen.filter({ has: page.getByRole('row').filter({ hasText: testData.period.name }) });
  await expect(eigen).toHaveCount(1);
  const poolId = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { pool_id: string }).pool_id;
  await expect(eigen.getByRole('link', { name: '👥 Personeel beheren →' })).toHaveAttribute('href', new RegExp(`/planner/pool/${poolId}/staff$`));
  await expect(eigen.getByRole('columnheader', { name: 'Volgende stap' })).toBeVisible();
  // No card "Personeel" above the periods any more: the staff is in each dienst's block.
  await expect(page.getByRole('heading', { name: 'Personeel', exact: true })).toHaveCount(0);

  // The next step follows what the list knows.
  await expect(rij(page).getByTestId('volgende-stap')).toHaveText('Uitnodigingen versturen');
  zet('uitgenodigd_op = ?', new Date().toISOString());
  await page.reload();
  await expect(rij(page).getByTestId('volgende-stap')).toHaveText('Voorkeuren verzamelen tot 01-03-2099');
  zet('deadline = ?', '2000-01-01T17:00');
  await page.reload();
  await expect(rij(page).getByTestId('volgende-stap')).toHaveText('Periode sluiten');
});

test('the account button: everything for the beheerder, Escape and a click next to it close it', async ({ page }) => {
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner`);
  const knop = page.getByTestId('gebruikersmenu');
  await expect(knop).toHaveText(/Account en beheer/);
  // Closed, the row holds only what is about the periods.
  for (const naam of ['Wachtwoord wijzigen', 'Mailinstellingen', 'Back-up', 'Uitloggen']) {
    await expect(page.getByRole('button', { name: naam, exact: true })).toHaveCount(0);
  }

  await openGebruikersmenu(page);
  for (const naam of ['Wachtwoord wijzigen', 'Mailinstellingen', 'Back-up', 'Uitloggen']) {
    await expect(page.getByRole('button', { name: naam, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'Accounts beheren' })).toHaveAttribute('href', /\/planner\/accounts$/);

  await page.keyboard.press('Escape');
  await expect(knop).toHaveAttribute('aria-expanded', 'false');
  await expect(knop).toBeFocused();

  await openGebruikersmenu(page);
  await page.getByRole('heading', { name: 'Periodes' }).click();
  await expect(knop).toHaveAttribute('aria-expanded', 'false');

  // An item closes the list and does its work.
  await openGebruikersmenu(page);
  await page.getByRole('button', { name: 'Wachtwoord wijzigen' }).click();
  await expect(page.getByRole('dialog', { name: 'Wachtwoord wijzigen' })).toBeVisible();
  await expect(knop).toHaveAttribute('aria-expanded', 'false');
});

test('on a phone the open list fits on the screen, and Uitloggen leaves the page', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner`);
  await openGebruikersmenu(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const uitloggen = page.getByRole('button', { name: 'Uitloggen' });
  const vak = (await uitloggen.boundingBox())!;
  expect(vak.x).toBeGreaterThanOrEqual(0);
  expect(vak.x + vak.width).toBeLessThanOrEqual(375);
  await uitloggen.click();
  await expect(page).not.toHaveURL(/\/planner$/);
});
