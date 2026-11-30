import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, getBaseUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.7.0, the planner's wishes:
 * - from Dienstdoende through to one person's page, and there swap their diensten with others, also
 *   before the (voorlopige) publication; a swap that puts someone outside their range is said, never
 *   refused (the warning itself: app/api/planner/period/[id]/assignments/bereikWaarschuwing.test.ts);
 * - the list of sections stays on the left on the pages behind the period, and leads back;
 * - what was there stays: the tab Lijst keeps its codenaam filter, Personeel beheren opened from the
 *   start page has no list, the period page opens as before.
 */
let testData: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  testData = createTestPeriod('GEGENEREERD');
});
test.afterEach(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

const periodePagina = () => `${getBaseUrl()}/planner/period/${testData.period.id}`;
const lijst = (page: Page) => page.locator('nav[aria-label="Onderdelen van de periode"]:visible');

test('from Dienstdoende to one person, and Wisselen there moves their dienst to a colleague', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsPlanner(page);
  await page.goto(periodePagina());
  await page.waitForLoadState('networkidle');
  const rooster = await openOnderdeel(page, 'Dienstrooster');
  await rooster.getByRole('button', { name: /Dienstdoende/ }).click();

  // users[0] holds two of the seven diensten (createTestPeriod hands them out in turn).
  const persoon = testData.users[0];
  await page.getByTestId('dienstdoende-persoon').filter({ hasText: persoon.codenaam }).click();
  await expect(page).toHaveURL(new RegExp(`/planner/period/${testData.period.id}/person/${persoon.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: persoon.codenaam })).toBeVisible();

  // The list of sections stays, and the bar names the period (no heading there: the person is the heading).
  await expect(lijst(page)).toBeVisible();
  await expect(page.getByTestId('kop-periode')).toContainText(testData.period.name);
  await expect(page.getByTestId('kop-periode').getByRole('heading')).toHaveCount(0);

  const diensten = page.getByTestId('persoon-diensten');
  await expect(diensten.getByRole('heading', { name: 'Diensten in deze periode' })).toBeVisible();
  // Only this person's diensten, without the codenaam filter of the tab Lijst.
  await expect(diensten.getByLabel('Filter op codenaam')).toHaveCount(0);
  const rijen = diensten.locator('tbody tr');
  await expect(rijen).toHaveCount(2);
  for (const tekst of await rijen.allInnerTexts()) expect(tekst).toContain(persoon.codenaam);

  // Wisselen: the dienst goes to someone else, so it leaves this list. The warning about the range is shown
  // with it (here made sure of: what the route says depends on the bands of the seeded pool).
  await page.route('**/assignments/*/reassign', async (route) => {
    const antwoord = await route.fetch();
    const json = await antwoord.json();
    json.data.bereik_waarschuwing = 'Let op: proef heeft nu 1 avonddienst meer dan het eigen bereik (2).';
    await route.fulfill({ response: antwoord, json });
  });
  await rijen.first().getByRole('button', { name: 'Wisselen' }).click();
  const kies = diensten.getByLabel('Kies iemand voor deze dienst');
  await expect(kies.locator('option').nth(1)).toBeAttached();
  await kies.selectOption({ index: 1 });
  await expect(rijen).toHaveCount(1);
  await expect(diensten.getByText('Let op: proef heeft nu 1 avonddienst meer dan het eigen bereik (2).')).toBeVisible();

  // The calendar of preferences is still there, below.
  await expect(page.getByRole('heading', { name: 'Voorkeuren (alleen-lezen)' })).toBeVisible();

  // Back through the list: the period page on that section.
  await lijst(page).getByRole('link', { name: /^Status voorkeuren/ }).click();
  await expect(page).toHaveURL(new RegExp(`/planner/period/${testData.period.id}\\?onderdeel=status-voorkeuren$`));
  await expect(page.locator('[data-testid="onderdeel-status-voorkeuren"]')).toBeVisible();
});

test('Lege diensten aanvullen and Eerdere toewijzingen keep the list of sections; so does Personeel beheren opened from the period', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsPlanner(page);
  for (const pad of ['fill-gaps', 'prior-assignments']) {
    await page.goto(`${periodePagina()}/${pad}`);
    await page.waitForLoadState('networkidle');
    await expect(lijst(page), pad).toBeVisible();
    await expect(lijst(page).getByRole('link', { name: /^Periode/ }), pad).toBeVisible();
    await expect(page.getByTestId('kop-periode'), pad).toContainText(testData.period.name);
  }

  await page.goto(periodePagina());
  await page.waitForLoadState('networkidle');
  const beheren = await openOnderdeel(page, 'Personeel beheren');
  await beheren.getByRole('link', { name: /Personeel beheren/ }).click();
  await expect(page).toHaveURL(/\/planner\/pool\/[^/]+\/staff\?periode=/);
  await expect(lijst(page)).toBeVisible();
  await expect(page.getByTestId('kop-periode')).toContainText(testData.period.name);
});

test('what was there stays: Personeel beheren from the start page without a list, the tab Lijst with its filter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsPlanner(page);
  // Opened without a period: no list on the left, no period in the bar.
  const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { pool_id: string }).pool_id;
  await page.goto(`${getBaseUrl()}/planner/pool/${pool}/staff`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: 'Personeel beheren' })).toBeVisible();
  await expect(lijst(page)).toHaveCount(0);
  await expect(page.getByTestId('kop-periode')).toHaveCount(0);

  // The tab Lijst: everyone, with the codenaam filter.
  await page.goto(periodePagina());
  await page.waitForLoadState('networkidle');
  const rooster = await openOnderdeel(page, 'Dienstrooster');
  await expect(rooster.getByLabel('Filter op codenaam')).toBeVisible();
  const namen = new Set((await rooster.locator('tbody tr').allInnerTexts()).flatMap((t) => testData.users.filter((u) => t.includes(u.codenaam)).map((u) => u.codenaam)));
  expect(namen.size).toBe(testData.users.length);
});

test('on a phone the menu button stays in the bar on the person page', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await loginAsPlanner(page);
  await page.goto(`${periodePagina()}/person/${testData.users[1].id}`);
  await page.waitForLoadState('networkidle');
  const knop = page.getByTestId('onderdelen-menu');
  await expect(knop).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(knop).toBeInViewport();
  await knop.click();
  await expect(page.locator('nav[aria-label="Onderdelen van de periode"]:visible').getByRole('link', { name: /^Periode/ })).toBeVisible();
  // No horizontal scroll at 375 px.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
