import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, getBaseUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.30.0, docs/overname-plan.md: in a definitief roster the planner says what a dienst that goes to someone else
 * means for the saldo of both: in the list, in the calendar and when an empty dienst is filled in. What was
 * agreed is in the tab Overgenomen, where it can change. The rules themselves: lib/overname.test.ts.
 */
let testData: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterEach(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

const periodePagina = () => `${getBaseUrl()}/planner/period/${testData.period.id}`;
async function opRooster(page: Page) {
  await loginAsPlanner(page);
  await page.goto(periodePagina());
  await page.waitForLoadState('networkidle');
  return openOnderdeel(page, 'Dienstrooster');
}
const later = async (page: Page) => {
  const venster = page.getByTestId('roosterbureau-venster');
  await expect(venster).toBeVisible();
  await venster.getByRole('button', { name: 'Later' }).click();
};
const rijVan = (slotId: string) => db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE slot_id = ?').get(slotId) as { person_id: string } | undefined;

test('the list asks, the tab Overgenomen shows it and changes it, giving it back ends it', async ({ page }) => {
  const rooster = await opRooster(page);
  const [van, naar] = testData.users;
  const dienst = testData.assignments[0];
  const rij = rooster.locator('tbody tr').filter({ hasText: van.codenaam }).first();
  await rij.getByRole('button', { name: 'Wijzigen' }).click();
  await rooster.getByLabel('Kies iemand voor deze dienst').selectOption(naar.id);
  const vraag = rooster.getByTestId('overname-vraag');
  await expect(vraag).toContainText(`Wat betekent dit voor het saldo van ${naar.codenaam} en ${van.codenaam}?`);
  await expect(rooster.getByText('Schrijf hier geen medische reden op.')).toBeVisible();
  const bevestig = rooster.getByRole('button', { name: 'Bevestigen' });
  // An ordinary change needs a reason, an agreement does not.
  await vraag.getByRole('radio', { name: /Gewone wijziging/ }).check();
  await expect(bevestig).toBeDisabled();
  await vraag.getByRole('radio', { name: /Overgenomen in overleg/ }).check();
  await bevestig.click();
  await expect(rooster.getByTestId('overname-melding')).toHaveText(
    `${naar.codenaam} krijgt later 1 weekenddienst minder, ${van.codenaam} 1 weekenddienst extra.`
  );
  await later(page);

  await rooster.getByRole('button', { name: /Overgenomen/ }).click();
  const regel = rooster.getByTestId('overname-regel');
  await expect(regel).toHaveCount(1);
  await expect(regel).toContainText(`Eerst ${van.codenaam}, daarna ${naar.codenaam}.`);
  await expect(regel).toContainText('Telt mee in');
  await regel.getByRole('combobox').selectOption({ label: 'Ingevallen door overmacht' });
  await expect(regel).toContainText(`${naar.codenaam} krijgt later 2 weekenddiensten minder.`);

  // Back to who had it: nothing to choose, only a reason.
  await rooster.getByRole('button', { name: /Lijst/ }).click();
  const terug = rooster.locator('tbody tr').filter({ hasText: naar.codenaam }).first();
  await terug.getByRole('button', { name: 'Wijzigen' }).click();
  await rooster.getByLabel('Kies iemand voor deze dienst').selectOption(van.id);
  await expect(rooster.getByTestId('overname-terug')).toHaveText(`${van.codenaam} krijgt de dienst terug. De eerdere afspraak over deze dienst vervalt.`);
  await rooster.getByLabel('Reden voor het wijzigen').fill('toch niet');
  await bevestig.click();
  await expect(rooster.getByTestId('overname-melding')).toHaveText('De eerdere afspraak over deze dienst is vervallen.');
  expect(rijVan(dienst.slotId)?.person_id).toBe(van.id);
});

test('on a phone the calendar asks it within the screen, and an empty dienst asks about who had it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  const rooster = await opRooster(page);
  const [van, naar] = testData.users;
  const slot = testData.assignments[0].slotId;
  await rooster.getByRole('button', { name: /Kalender/ }).click();
  await rooster.getByTitle(new RegExp(`${van.codenaam} \\(klik om te wijzigen\\)`)).first().click();
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem', { name: new RegExp(naar.codenaam) }).click();
  await menu.getByRole('radio', { name: /Onderling geregeld/ }).check();
  const vak = (await menu.boundingBox())!;
  expect(vak.x).toBeGreaterThanOrEqual(0);
  expect(vak.x + vak.width).toBeLessThanOrEqual(375);
  expect(vak.y + vak.height).toBeLessThanOrEqual(700);
  await menu.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(rooster.getByTestId('overname-melding')).toContainText('verandert er niets');
  await later(page);

  // Emptied: the agreement waits. Filling it in on the page for empty diensten asks before it applies.
  await rooster.getByTitle(new RegExp(`${naar.codenaam} \\(klik om te wijzigen\\)`)).first().click();
  await menu.getByRole('menuitem', { name: /Niemand toewijzen/ }).click();
  await menu.getByPlaceholder(/Reden/).fill('kan niet');
  await menu.getByRole('button', { name: 'Bevestigen' }).click();
  await later(page);
  await page.goto(`${periodePagina()}/fill-gaps`);
  const derde = testData.users[2];
  await page.getByLabel('Kies iemand voor deze dienst').first().selectOption(derde.id);
  const toepassen = page.getByRole('button', { name: /Alle toewijzingen toepassen/ });
  await expect(page.getByText('Kies eerst bij elke dienst wat het voor het saldo betekent.')).toBeVisible();
  await expect(toepassen).toBeDisabled();
  await expect(page.getByTestId('overname-vraag')).toContainText(naar.codenaam);
  await page.getByRole('radio', { name: /Overgenomen in overleg/ }).check();
  await toepassen.click();
  await expect.poll(() => rijVan(slot)?.person_id).toBe(derde.id);
  const soorten = db.prepare('SELECT soort FROM dienstrooster_overname WHERE slot_id = ? ORDER BY volgnummer').all(slot) as Array<{ soort: string }>;
  expect(soorten.map((s) => s.soort)).toEqual(['ONDERLING', 'LEEG', 'OVERLEG']);
});
