import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { addDays } from '@/lib/holidays';
import { createTestPeriod, cleanupTestData, getBaseUrl, getPersonalLinkUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.9.0, the planner's wishes, in the browser (the rules: lib/nietInDienst.test.ts):
 * - a staff member chooses Niet in dienst under Afwezigheid opgeven and reads what it does;
 * - the planner sees it in Status voorkeuren and removes it there;
 * - Personeel beheren explains what to do with a colleague who is not in service the whole period.
 */
let testData: ReturnType<typeof createTestPeriod>;
test.afterEach(() => {
  db.prepare(`DELETE FROM dienstrooster_audit_log WHERE entiteit_id IN (${testData.users.map(() => '?').join(',')})`).run(...testData.users.map((u) => u.id));
  for (const u of testData.users) {
    db.prepare('DELETE FROM dienstrooster_availability WHERE person_id = ?').run(u.id);
    db.prepare('DELETE FROM dienstrooster_absence WHERE person_id = ?').run(u.id);
  }
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

const periodeStart = () => (db.prepare('SELECT start_datum FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { start_datum: string }).start_datum;
const poolId = () => (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { pool_id: string }).pool_id;

/**
 * createTestPeriod lays its period over the seed's own periods of the pool, which the app never allows
 * (one period per day per pool). Niet in dienst looks at every period of the pool the range touches and
 * refuses when one of them is closed (lib/nietInDienst.ts), so the fixture moves its period to four weeks
 * after the pool's last other period, on a Monday, inside the members' Geldig tot.
 */
function eigenDagen() {
  const { laatste } = db
    .prepare('SELECT MAX(eind_datum) AS laatste FROM dienstrooster_schedule_period WHERE pool_id = ? AND id <> ?')
    .get(poolId(), testData.period.id) as { laatste: string | null };
  let start = addDays(laatste ?? '2027-01-03', 1);
  while (new Date(`${start}T12:00:00Z`).getUTCDay() !== 1) start = addDays(start, 1);
  expect(start < '2030-01-01').toBe(true);
  db.prepare('UPDATE dienstrooster_schedule_period SET start_datum = ?, eind_datum = ? WHERE id = ?').run(start, addDays(start, 27), testData.period.id);
}

test('the staff member chooses Niet in dienst and reads what it does; the planner sees it in Status voorkeuren and removes it', async ({ page, browser }) => {
  testData = createTestPeriod('OPEN');
  eigenDagen();
  const user = testData.users[0];
  const start = periodeStart();

  const deelnemer = await (await browser.newContext()).newPage();
  await deelnemer.goto(getPersonalLinkUrl(user.token));
  await deelnemer.getByRole('button', { name: /Deeltijd/ }).first().click();
  await expect(deelnemer.getByRole('heading', { name: 'Afwezigheid opgeven' })).toBeVisible();
  const soort = deelnemer.locator('select').filter({ has: deelnemer.locator('option[value="NIET_IN_DIENST"]') });
  await expect(deelnemer.getByTestId('niet-in-dienst-uitleg')).toHaveCount(0);
  await soort.selectOption('NIET_IN_DIENST');
  await expect(deelnemer.getByTestId('niet-in-dienst-uitleg')).toContainText('Je streefbereik wordt dan naar rato kleiner.');
  await deelnemer.getByLabel('Van', { exact: true }).fill(isoNaarInvoer(start));
  await deelnemer.getByLabel('Tot en met').nth(1).fill(isoNaarInvoer(addDays(start, 6)));
  await deelnemer.getByRole('button', { name: 'Toevoegen' }).nth(1).click();
  // The added absence in the list, not the option of the select.
  await expect(deelnemer.locator('span', { hasText: /^Niet in dienst$/ })).toBeVisible({ timeout: 10000 });
  await deelnemer.context().close();
  expect(db.prepare("SELECT COUNT(*) AS n FROM dienstrooster_absence WHERE person_id = ? AND soort = 'NIET_IN_DIENST'").get(user.id)).toEqual({ n: 1 });

  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}`);
  await page.waitForLoadState('networkidle');
  const sectie = await openOnderdeel(page, 'Status voorkeuren');
  const regel = sectie.getByTestId('niet-in-dienst');
  await expect(regel).toHaveCount(1);
  await expect(regel).toContainText(`Niet in dienst ${isoNaarInvoer(start)} t/m ${isoNaarInvoer(addDays(start, 6))}`);
  await sectie.getByRole('button', { name: `Niet in dienst van ${user.codenaam} weghalen` }).click();
  await expect(regel).toContainText('Het streefbereik telt die dagen dan weer mee.');
  await regel.getByRole('button', { name: 'Ja, weghalen' }).click();
  await expect(sectie.getByTestId('niet-in-dienst')).toHaveCount(0, { timeout: 10000 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM dienstrooster_absence WHERE person_id = ? AND soort = 'NIET_IN_DIENST'").get(user.id)).toEqual({ n: 0 });
});

test('Personeel beheren explains a colleague not in service the whole period, and leads to the names', async ({ page }) => {
  testData = createTestPeriod('OPEN');
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/pool/${poolId()}/staff`);
  await page.waitForLoadState('networkidle');

  const uitleg = page.getByTestId('uitleg-niet-hele-periode');
  await uitleg.getByText('Een collega die niet de hele periode in dienst is').click();
  await expect(uitleg).toContainText('soort Niet in dienst');
  // A name is changed where the names are, not here.
  await expect(page.getByRole('button', { name: /Codenaam van .* wijzigen/ })).toHaveCount(0);
  await page.getByRole('link', { name: /Namen en adressen/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Namen en adressen' })).toBeVisible();
});
