import { test, expect, type Route } from '@playwright/test';
import { createTestPeriod, getPersonalLinkUrl, cleanupTestData, openSecties, openRuilvenster } from './setup';

/**
 * The swap dialog is fresh at every opening (2.6.3, components/SwapRequestDialogOpenen.test.ts). It used to
 * show the previous choice again until an effect wiped it: a choice made in that moment was lost
 * (tests/e2e/swap-multi.e2e.ts hung on it once in a full run), and the colleague's field said "Collega's
 * laden…" while nothing loaded. Since 2.11.0 it opens from "Dienst ruilen" behind a dienst, with that dienst
 * offered: never the one chosen at the previous opening.
 */
test.describe('het ruilvenster bij elke opening', () => {
  let testData: ReturnType<typeof createTestPeriod>;
  test.beforeAll(() => {
    testData = createTestPeriod('GEPUBLICEERD');
  });
  test.afterAll(() => {
    cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
  });

  // users[1] holds an evening shift (swap-multi.e2e.ts offers the same one) and a weekend shift.
  const aanbod = () => {
    const user = testData.users[1];
    const eigen = testData.assignments.filter((a) => a.personId === user.id).map((a) => testData.slots.find((s) => s.id === a.slotId)!);
    const avond = eigen.find((s) => s.type === 'AVOND')!;
    const ander = eigen.find((s) => s.id !== avond.id)!;
    return { user, slotId: avond.id, datum: avond.datum, anderSlot: ander.id };
  };

  test('opent met de dienst waar je op klikte, opnieuw geopend nooit met de vorige keuze', async ({ page }) => {
    const { user, slotId, datum, anderSlot } = aanbod();
    await page.goto(getPersonalLinkUrl(user.token));
    await openSecties(page);
    await page.waitForLoadState('networkidle');

    // "Dienst ruilen" behind the evening shift: that one is offered, its colleagues load by themselves.
    await openRuilvenster(page, datum);
    await expect(page.locator('select[name="offered-slot"]')).toHaveValue(slotId);
    await page.waitForFunction(() => document.querySelectorAll('select[name="requested-slot"] option').length > 2);
    // Another shift chosen in the dialog, then cancelled.
    await page.locator('select[name="offered-slot"]').selectOption(anderSlot);
    await page.getByRole('button', { name: 'Annuleren' }).click();
    await expect(page.getByRole('dialog', { name: 'Ruilverzoek indienen' })).toHaveCount(0);

    // Every "Dienst die je aanbiedt" that enters the page, with the choice it shows at that very moment:
    // a look after the opening would come too late to see a wipe that follows it.
    await page.evaluate(() => {
      const gezien: string[] = [];
      (window as unknown as { gezien: string[] }).gezien = gezien;
      new MutationObserver((records) => {
        for (const r of records) {
          for (const n of Array.from(r.addedNodes)) {
            if (!(n instanceof Element)) continue;
            const veld = n.matches('select[name="offered-slot"]') ? n : n.querySelector('select[name="offered-slot"]');
            if (veld) gezien.push((veld as HTMLSelectElement).value);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await openRuilvenster(page, datum);
    const veld = page.locator('select[name="offered-slot"]');
    await expect(veld).toHaveValue(slotId);
    const gezien = await page.evaluate(() => (window as unknown as { gezien: string[] }).gezien);
    expect(gezien.length).toBeGreaterThan(0);
    expect(gezien.filter((waarde) => waarde !== '' && waarde !== slotId)).toEqual([]);
  });

  test('is de aangeboden dienst weer weg terwijl de collega’s laden, dan vraagt het veld weer om een keuze', async ({ page }) => {
    const { user, slotId } = aanbod();
    await page.goto(getPersonalLinkUrl(user.token));
    await openSecties(page);
    await page.waitForLoadState('networkidle');

    // The colleagues stay underway until the test lets them through.
    const onderweg: Route[] = [];
    await page.route('**/swap-requests/candidates**', (route) => {
      onderweg.push(route);
    });
    await openRuilvenster(page);
    const veld = page.locator('select[name="offered-slot"]');
    const collega = page.locator('select[name="requested-slot"]');
    await veld.selectOption('');
    await veld.selectOption(slotId);
    await expect(collega.locator('option').first()).toHaveText("Collega's laden…");
    await veld.selectOption('');
    await expect(collega.locator('option').first()).toHaveText('Kies een dienst');
    await expect(collega).toBeDisabled();

    // Through after all: a shift chosen again loads its colleagues as always.
    for (const route of onderweg) await route.continue();
    await page.unroute('**/swap-requests/candidates**');
    await veld.selectOption(slotId);
    await page.waitForFunction(() => document.querySelectorAll('select[name="requested-slot"] option').length > 2);
    await expect(collega).toBeEnabled();
  });
});
