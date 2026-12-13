import { test, expect } from '@playwright/test';
import { createTestPeriod, cleanupTestData, getPersonalLinkUrl } from './setup';

/**
 * The achterwacht participant's published page as tabs (2.15.0, step 4 of the planner's six points):
 * Jouw rooster chosen when the page comes up, Ruilverzoeken bekijken next to it; one panel shown at a
 * time; the arrow keys, Home and End move between the tabs; no accordion and no pin any more; on paper
 * the roster whatever tab is chosen, and neither the tabs nor the swap requests.
 */

let testData: ReturnType<typeof createTestPeriod>;
test.beforeAll(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterAll(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

test('two tabs, the roster first, one panel at a time, and the keyboard moves between them', async ({ page }) => {
  await page.goto(getPersonalLinkUrl(testData.users[0].token));
  const tabs = page.getByRole('tablist', { name: 'Onderdelen van je pagina' }).getByRole('tab');
  await expect(tabs).toHaveCount(2);
  const rooster = page.getByRole('tab', { name: /^Jouw rooster/ });
  const ruilen = page.getByRole('tab', { name: /^Ruilverzoeken bekijken/ });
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
  await expect(ruilen).toHaveAttribute('aria-selected', 'true');
  await ruilen.press('ArrowRight');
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
