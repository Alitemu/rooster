import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, getPersonalLinkUrl, cleanupTestData, openSecties } from './setup';
import { localIsoDate } from '@/lib/localDate';

/**
 * 2.12.0, the planner's wish: a dienst already past cannot be swapped, and the participant's page says so. The
 * button stays where it was, grey and unusable, with "Al geweest" under it; a dienst today or later keeps the
 * working one. The bounds themselves: lib/ruilKnop.test.ts.
 */
/** 2.12.1: the button beside the dienst, not under it: their boxes share a height on the page. */
async function opEenRegel(a: import('@playwright/test').Locator, b: import('@playwright/test').Locator) {
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
  expect(x.y < y.y + y.height && y.y < x.y + x.height, `op een regel: ${JSON.stringify([x, y])}`).toBe(true);
}

let testData: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterEach(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

test('a past dienst: the button grey with Al geweest, the others still work', async ({ page }) => {
  const user = testData.users[1];
  const eigen = testData.assignments.filter((a) => a.personId === user.id).map((a) => a.slotId);
  expect(eigen.length).toBeGreaterThan(1);
  // Yesterday: the first of their diensten, and the period starting before it.
  const gisteren = localIsoDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
  db.prepare('UPDATE dienstrooster_shift_slot SET datum = ? WHERE id = ?').run(gisteren, eigen[0]);
  db.prepare('UPDATE dienstrooster_schedule_period SET start_datum = ? WHERE id = ? AND start_datum > ?').run(gisteren, testData.period.id, gisteren);

  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(getPersonalLinkUrl(user.token));
  await openSecties(page);
  const geweest = page.locator(`li[data-datum="${gisteren}"]`);
  await expect(geweest).toHaveCount(1);
  const knop = geweest.getByRole('button', { name: /^Dienst ruilen/ });
  await expect(knop).toBeDisabled();
  await expect(knop).toHaveAccessibleName(/kan niet meer: al geweest$/);
  await expect(geweest.getByTestId('ruilen-geweest')).toContainText('Al geweest');
  await opEenRegel(geweest.locator('span.font-bold').first(), knop);
  // The rest still has the working button.
  await expect(page.getByRole('button', { name: /^Dienst ruilen/, disabled: false })).toHaveCount(eigen.length - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
