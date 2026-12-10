import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, getPersonalLinkUrl, cleanupTestData, openSecties, openRuilvenster } from './setup';

/**
 * 2.12.0, from the audit of 2.11.0: after "Verzoek versturen" the confirmation stood at the top of the card, out of
 * sight of the row whose button was pressed, and nothing in the roster said a request ran. Now the confirmation is in
 * that row, the row says "Ruilverzoek loopt", and the colleague's row of the dienst asked of them says it waits for
 * their answer. On a wide screen the button stays near its dienst; on paper "Ruilverzoeken bekijken" is not there.
 * The marking itself: lib/ruilWachtend.test.ts.
 */
/** 2.12.1: the button beside the dienst, not under it: their boxes share a height on the page. */
async function opEenRegel(a: import('@playwright/test').Locator, b: import('@playwright/test').Locator) {
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
  expect(x.y < y.y + y.height && y.y < x.y + x.height, `op een regel: ${JSON.stringify([x, y])}`).toBe(true);
}

let testData: ReturnType<typeof createTestPeriod>;
test.beforeAll(() => {
  testData = createTestPeriod('GEPUBLICEERD');
});
test.afterAll(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

test('the confirmation in the row, the request in both rosters, the button near its dienst', async ({ page, browser }) => {
  const user = testData.users[1];
  const avond = testData.assignments.find(
    (a) => a.personId === user.id && testData.slots.find((s) => s.id === a.slotId)?.type === 'AVOND'
  )!.slotId;
  const datum = testData.slots.find((s) => s.id === avond)!.datum;

  // Wide: the list keeps "Dienst ruilen" near the dienst, not at the far edge of the card.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(getPersonalLinkUrl(user.token));
  await openSecties(page);
  const lijst = page.getByTestId('mijn-diensten').first();
  await expect(lijst).toBeVisible();
  expect((await lijst.boundingBox())!.width).toBeLessThanOrEqual(672);

  await page.setViewportSize({ width: 375, height: 800 });
  await openRuilvenster(page, datum);
  await page.waitForFunction(() => document.querySelectorAll('select[name="requested-slot"] option:not([disabled])').length > 1);
  const gevraagd = page.locator('select[name="requested-slot"]');
  await gevraagd.selectOption((await gevraagd.locator('option:not([disabled])').nth(1).getAttribute('value'))!);
  await page.getByRole('button', { name: 'Verzoek versturen' }).click();

  const rij = page.locator(`li[data-datum="${datum}"]`);
  await expect(rij.getByTestId('ruil-bevestiging')).toContainText('Ruilverzoek aangemaakt.');
  await expect(rij.getByTestId('ruil-bevestiging')).toHaveAttribute('role', 'status');
  await expect(rij.getByTestId('ruil-lopend')).toHaveText('⇄ Ruilverzoek loopt');
  await expect(page.getByTestId('ruil-lopend')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // At 375 pixels too, with the confirmation under it, the button stays beside the dienst: in every row, the
  // longer ones ("weekenddienst") first of all.
  const rijen = page.locator('li[data-datum]');
  expect(await rijen.count()).toBeGreaterThan(1);
  for (const r of await rijen.all()) await opEenRegel(r.locator('span.font-bold').first(), r.getByRole('button', { name: /^Dienst ruilen/ }));

  // On paper: the roster, not the empty card of the requests.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('deelnemer-sectie-ruilen')).toBeHidden();
  // The confirmation is for the screen (2.12.1); the row's own words about the request stay.
  await expect(rij.getByTestId('ruil-bevestiging')).toBeHidden();
  await expect(rij.getByTestId('ruil-lopend')).toBeVisible();
  await expect(page.getByTestId('mijn-diensten').first()).toBeVisible();
  await page.emulateMedia({ media: 'screen' });

  // The colleague: the header says a request waits, the row of the dienst asked of them says so too.
  const verzoek = db
    .prepare(
      `SELECT r.respondent_person_id AS wie, sl.datum FROM dienstrooster_swap_request r
       JOIN dienstrooster_shift_slot sl ON sl.id = r.gevraagde_slot_id
       WHERE r.periode_id = ? AND r.aanvrager_person_id = ? AND r.status = 'PENDING'`
    )
    .get(testData.period.id, user.id) as { wie: string; datum: string };
  const collega = testData.users.find((u) => u.id === verzoek.wie)!;
  const ctx = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const ander = await ctx.newPage();
  try {
    await ander.goto(getPersonalLinkUrl(collega.token));
    await openSecties(ander);
    await expect(ander.getByTestId('deelnemer-sectie-ruilen')).toContainText('1 verzoek wacht op je antwoord');
    await expect(ander.locator(`li[data-datum="${verzoek.datum}"]`).getByTestId('ruil-lopend')).toHaveText(
      '⇄ Ruilverzoek ontvangen, wacht op je antwoord'
    );
    await expect(ander.getByTestId('ruil-lopend')).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});
