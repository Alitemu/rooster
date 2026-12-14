import { test, expect } from '@playwright/test';
import { createTestPeriod, cleanupTestData, getPersonalLinkUrl } from './setup';

/**
 * The achterwacht participant's published page as tabs (2.15.0, step 4 of the planner's six points):
 * Jouw rooster chosen when the page comes up, Ruilverzoeken bekijken next to it; one panel shown at a
 * time; the arrow keys, Home and End move between the tabs; no accordion and no pin any more; on paper
 * the roster whatever tab is chosen, and neither the tabs nor the swap requests. Since 2.17.0 a third tab,
 * Voorkeuren: what was entered, to read only, as the AIOS's page has it.
 */

let testData: ReturnType<typeof createTestPeriod>;
test.beforeAll(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterAll(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

test('three tabs, the roster first, one panel at a time, and the keyboard moves between them', async ({ page }) => {
  await page.goto(getPersonalLinkUrl(testData.users[0].token));
  const tabs = page.getByRole('tablist', { name: 'Onderdelen van je pagina' }).getByRole('tab');
  await expect(tabs).toHaveCount(3);
  const rooster = page.getByRole('tab', { name: /^Jouw rooster/ });
  const ruilen = page.getByRole('tab', { name: /^Ruilverzoeken bekijken/ });
  const voorkeuren = page.getByRole('tab', { name: /^Voorkeuren/ });
  await expect(rooster).toHaveAttribute('aria-selected', 'true');
  await expect(ruilen).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByRole('tabpanel', { name: /^Jouw rooster/ })).toBeVisible();
  await expect(page.getByTestId('deelnemer-sectie-ruilen')).toBeHidden();
  // Only the chosen tab is in the Tab order.
  await expect(rooster).toHaveAttribute('tabindex', '0');
  await expect(ruilen).toHaveAttribute('tabindex', '-1');

  await ruilen.click();
  await expect(page.getByTestId('deelnemer-sectie-ruilen')).toBeVisible();
  await expect(page.getByTestId('deelnemer-sectie-rooster')).toBeHidden();

  await ruilen.press('ArrowLeft');
  await expect(rooster).toBeFocused();
  await expect(rooster).toHaveAttribute('aria-selected', 'true');
  await rooster.press('End');
  await expect(voorkeuren).toHaveAttribute('aria-selected', 'true');
  await voorkeuren.press('ArrowLeft');
  await expect(ruilen).toHaveAttribute('aria-selected', 'true');
  await ruilen.press('ArrowRight');
  await voorkeuren.press('ArrowRight');
  await expect(rooster).toHaveAttribute('aria-selected', 'true');
  await rooster.press('Home');
  await expect(rooster).toBeFocused();

  // The accordion and its pin are gone.
  await expect(page.getByRole('button', { name: 'Vastzetten' })).toHaveCount(0);
  await expect(page.locator('h2 button[aria-expanded]')).toHaveCount(0);
});

test('on paper the roster, whatever tab is chosen; no tabs and no swap requests', async ({ page }) => {
  await page.goto(getPersonalLinkUrl(testData.users[0].token));
  await page.getByRole('tab', { name: /^Ruilverzoeken bekijken/ }).click();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('deelnemer-sectie-rooster')).toBeVisible();
  await expect(page.getByTestId('deelnemer-sectie-ruilen')).toBeHidden();
  await expect(page.getByRole('tablist')).toBeHidden();
});

test('on a phone the tabs fit next to each other', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(getPersonalLinkUrl(testData.users[0].token));
  await expect(page.getByRole('tab', { name: /^Ruilverzoeken bekijken/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('Voorkeuren: the calendar of what was entered, to read only (2.17.0)', async ({ page }) => {
  // On a phone: the deeltijd and afwezigheid next to the calendar must fit too (2.18.0).
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(getPersonalLinkUrl(testData.users[0].token));
  await page.getByRole('tab', { name: /^Voorkeuren/ }).click();
  const paneel = page.getByTestId('deelnemer-sectie-voorkeuren');
  await expect(paneel).toBeVisible();
  await expect(page.getByTestId('deelnemer-sectie-rooster')).toBeHidden();
  await expect(paneel).toContainText('Wijzigen kan niet meer, want het rooster is gepubliceerd.');
  // Every day of the calendar there, and none of them a button that does something.
  const dagen = paneel.locator('button[aria-label*=", "]');
  await expect(dagen.first()).toBeVisible();
  expect(await dagen.count()).toBeGreaterThan(0);
  expect(await paneel.locator('button[aria-label*=", "]:enabled').count()).toBe(0);
  // Deeltijd and afwezigheid next to it, also to read only (2.18.0): no form, no button to add or change.
  await expect(paneel.getByTestId('deeltijd-alleen-lezen')).toContainText('Deeltijdpatronen kun je nu alleen nog bekijken.');
  await expect(paneel.getByTestId('afwezigheid-alleen-lezen')).toContainText('Afwezigheid kun je nu alleen nog bekijken.');
  await expect(paneel.getByRole('button', { name: /Toevoegen|Bewerken|Verwijderen|Opslaan/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // Not on paper unless chosen: the roster is what a printout is for.
  await page.getByRole('tab', { name: /^Jouw rooster/ }).click();
  await page.emulateMedia({ media: 'print' });
  await expect(paneel).toBeHidden();
  await expect(page.getByTestId('deelnemer-sectie-rooster')).toBeVisible();
});
