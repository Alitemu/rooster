import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { addDays } from '@/lib/holidays';
import { createTestPeriod, cleanupTestData, getBaseUrl, getPersonalLinkUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.9.0, the planner's wishes, in the browser (the rules: lib/nietInDienst.test.ts, lib/codenaamWijzigen.test.ts):
 * - a staff member chooses Niet in dienst under Afwezigheid opgeven and reads what it does;
 * - the planner sees it in Status voorkeuren and removes it there;
 * - Personeel beheren changes a codenaam and says the Excel list of the mail flow changes too;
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

test('Personeel beheren changes a codenaam, says the Excel list changes too, and explains a colleague not in service the whole period', async ({ page }) => {
  testData = createTestPeriod('OPEN');
  const user = testData.users[1];
  const nieuw = `Merel-${Date.now()}`;
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/pool/${poolId()}/staff`);
  await page.waitForLoadState('networkidle');

  const uitleg = page.getByTestId('uitleg-niet-hele-periode');
  await uitleg.getByText('Een collega die niet de hele periode in dienst is').click();
  await expect(uitleg).toContainText('Kies daarna Toevoegen met dezelfde codenaam');
  await expect(uitleg).toContainText('soort Niet in dienst');

  await page.getByRole('button', { name: `Codenaam van ${user.codenaam} wijzigen` }).click();
  const vak = page.getByTestId('codenaam-wijzigen');
  await expect(vak).toContainText('Pas de codenaam daar dus ook aan.');
  // Another staff member's codenaam in other capitals: refused, under the row.
  await page.getByLabel(`Nieuwe codenaam voor ${user.codenaam}`).fill(testData.users[2].codenaam.toLowerCase());
  await vak.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByTestId('rij-fout')).toContainText('is al in gebruik');

  await page.getByLabel(`Nieuwe codenaam voor ${user.codenaam}`).fill(nieuw);
  await vak.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByTestId('codenaam-excel')).toContainText(`Pas ${user.codenaam} ook aan in het Excelbestand van de mailflow`);
  await expect(page.getByRole('cell', { name: nieuw, exact: true })).toBeVisible();
  expect(db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(user.id)).toEqual({ codenaam: nieuw });
});

test('2.9.1: on a phone the box of Codenaam wijzigen stays on the screen, and Roosterbureau is refused there', async ({ browser }) => {
  testData = createTestPeriod('OPEN');
  const user = testData.users[2];
  const page = await (await browser.newContext({ viewport: { width: 375, height: 800 } })).newPage();
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/pool/${poolId()}/staff`);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: `Codenaam van ${user.codenaam} wijzigen` }).click();
  const vak = page.getByTestId('codenaam-wijzigen');
  await vak.scrollIntoViewIfNeeded();
  // The table scrolls sideways on a phone; the box under the row is held at its left edge, no wider than the screen.
  const box = (await vak.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await expect(vak.getByText('Pas de codenaam daar dus ook aan.')).toBeInViewport();

  await page.getByLabel(`Nieuwe codenaam voor ${user.codenaam}`).fill('Roosterbureau');
  await vak.getByRole('button', { name: 'Opslaan' }).click();
  const fout = page.getByTestId('rij-fout');
  await expect(fout).toContainText('De codenaam Roosterbureau is voor de mails aan het roosterbureau.');
  const foutBox = (await fout.boundingBox())!;
  expect(foutBox.x + foutBox.width).toBeLessThanOrEqual(375);
  expect(db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(user.id)).toEqual({ codenaam: user.codenaam });
  await page.context().close();
});
