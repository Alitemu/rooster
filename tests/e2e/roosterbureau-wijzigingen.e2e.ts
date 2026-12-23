import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, getBaseUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.12.0, the planner's wish: a change by hand to a definitief roster goes to the roosterbureau as that change
 * alone. Right after the change a pop-up lists it with Versturen and Later; Later keeps a notice at the top of
 * the period's pages until it went out. A change undone is gone from the list. Not known which version the
 * roosterbureau has: the notice offers the whole roster. The send itself, and what the roosterbureau then has:
 * app/api/planner/period/[id]/roosterbureau-wijzigingen/route.test.ts (this suite has no mail set up).
 */
let testData: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterEach(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

/** What a send of the whole roster keeps (lib/roosterbureauStand.ts): this is what the roosterbureau has. */
function roosterbureauHeeftAlles() {
  const op = new Date().toISOString();
  db.prepare(
    `INSERT INTO dienstrooster_roosterbureau_stand (period_id, slot_id, person_id, verstuurd_op)
     SELECT s.period_id, s.id, a.person_id, ? FROM dienstrooster_shift_slot s
     LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.schedule_version_id = s.period_id
     WHERE s.period_id = ?`
  ).run(op, testData.period.id);
}

async function naarPersoon(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsPlanner(page);
  const persoon = testData.users[0];
  await page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}/person/${persoon.id}`);
  await page.waitForLoadState('networkidle');
  return persoon;
}

test('a change by hand: the pop-up names it, Later keeps the notice, the roosterbureau having it clears it', async ({ page }) => {
  roosterbureauHeeftAlles();
  const persoon = await naarPersoon(page);
  // Nothing open yet: no notice.
  await expect(page.getByTestId('roosterbureau-open')).toHaveCount(0);
  await expect(page.getByTestId('roosterbureau-onbekend')).toHaveCount(0);

  const diensten = page.getByTestId('persoon-diensten');
  const rijen = diensten.locator('tbody tr');
  await expect(rijen).toHaveCount(2);
  await rijen.first().getByRole('button', { name: 'Wijzigen' }).click();
  const kies = diensten.getByLabel('Kies iemand voor deze dienst');
  await expect(kies.locator('option').nth(1)).toBeAttached();
  const nieuw = (await kies.locator('option').nth(1).innerText()).trim();
  await kies.selectOption({ index: 1 });
  // Definitief: what it means for the saldo first, which is the reason as well (2.30.0), then Bevestigen.
  await expect(diensten.getByRole('button', { name: 'Bevestigen' })).toBeDisabled();
  await diensten.getByRole('radio', { name: /Ingevallen door overmacht/ }).check();
  await diensten.getByRole('button', { name: 'Bevestigen' }).click();

  const venster = page.getByTestId('roosterbureau-venster');
  await expect(venster).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Wijziging naar het roosterbureau' })).toBeVisible();
  const regels = venster.getByTestId('roosterbureau-regels').locator('li');
  await expect(regels).toHaveCount(1);
  await expect(regels.first()).toContainText(`Was ${persoon.codenaam}, nu ${nieuw.split(' ')[0]}`);
  await expect(venster).toContainText('Het roosterbureau krijgt per e-mail alleen deze wijziging, niet het hele rooster.');
  // This suite has no mail set up: said, and no Versturen.
  await expect(venster.getByTestId('roosterbureau-geen-mail')).toBeVisible();
  await expect(venster.getByRole('button', { name: 'Versturen' })).toHaveCount(0);

  await venster.getByRole('button', { name: 'Later' }).click();
  await expect(venster).toHaveCount(0);
  const melding = page.getByTestId('roosterbureau-open');
  await expect(melding).toContainText('Een wijziging in het definitieve rooster is nog niet naar het roosterbureau gestuurd.');

  // Still there on the period page itself, and it opens the same list.
  await page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}`);
  await page.waitForLoadState('networkidle');
  await page.getByTestId('roosterbureau-open').getByRole('button', { name: 'Wijziging bekijken en versturen' }).click();
  await expect(page.getByTestId('roosterbureau-venster').getByTestId('roosterbureau-regels').locator('li')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('roosterbureau-venster')).toHaveCount(0);

  // What a send keeps: the roosterbureau has the roster as it is now. The notice is gone.
  db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(testData.period.id);
  roosterbureauHeeftAlles();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await expect(page.getByTestId('roosterbureau-open')).toHaveCount(0);
});

test('not known what the roosterbureau has: the notice offers the whole roster', async ({ page }) => {
  await naarPersoon(page);
  const melding = page.getByTestId('roosterbureau-onbekend');
  await expect(melding).toContainText('Het is niet bekend of het roosterbureau dit definitieve rooster heeft.');
  await melding.getByRole('button', { name: 'Hele rooster versturen' }).click();
  const venster = page.getByTestId('roosterbureau-venster');
  await expect(page.getByRole('dialog', { name: 'Rooster naar het roosterbureau' })).toBeVisible();
  await expect(venster).toContainText('Stuur het hele definitieve rooster');
  await venster.getByRole('button', { name: 'Later' }).click();
  await expect(melding).toBeVisible();
});

test('a voorlopig roster: no notice, no pop-up after a change', async ({ page }) => {
  db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(testData.period.id);
  await naarPersoon(page);
  const diensten = page.getByTestId('persoon-diensten');
  await diensten.locator('tbody tr').first().getByRole('button', { name: 'Wijzigen' }).click();
  const kies = diensten.getByLabel('Kies iemand voor deze dienst');
  await expect(kies.locator('option').nth(1)).toBeAttached();
  await kies.selectOption({ index: 1 });
  // Not definitief yet: nothing is asked about the saldo.
  await expect(diensten.getByTestId('overname-vraag')).toHaveCount(0);
  await diensten.getByLabel('Reden voor het wijzigen').fill('ruil afgesproken');
  await diensten.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(diensten.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByTestId('roosterbureau-venster')).toHaveCount(0);
  await expect(page.getByTestId('roosterbureau-onbekend')).toHaveCount(0);
});
