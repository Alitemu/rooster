import { test, expect, type Page } from '@playwright/test';
import crypto from 'crypto';
import { db } from '@/db/client';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { addDays } from '@/lib/holidays';
import { createTestPeriod, cleanupTestData, getBaseUrl, getPersonalLinkUrl, loginAsBeheerder, loginAsPlanner, openOnderdeel } from './setup';

/**
 * 2.9.0, the planner's wishes, in the browser (the routes: app/api/planner/period/[id]/publish/mailsEnLinks.test.ts):
 * - the publish dialog asks for the date it becomes definitief, the participant reads it as the deadline for
 *   remarks, the planner sees it in Periode and in Volgende stap;
 * - the withdraw dialog says whether a mail goes;
 * - the beheerder sees each link's kind, and a link a newer one replaced.
 */
let testData: ReturnType<typeof createTestPeriod>;
test.afterEach(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
});

const zet = (velden: Record<string, unknown>) => {
  const sets = Object.keys(velden).map((k) => `${k} = ?`).join(', ');
  db.prepare(`UPDATE dienstrooster_schedule_period SET ${sets} WHERE id = ?`).run(...Object.values(velden).map((v) => v as never), testData.period.id);
};
const periode = (page: Page) => page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}`);

test('the publish dialog does not publish without the date for definitief, and keeps it', async ({ page }) => {
  testData = createTestPeriod('GEGENEREERD');
  await loginAsPlanner(page);
  await periode(page);
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await page.getByRole('button', { name: '✅ Voorlopig publiceren' }).click();
  const knop = page.getByRole('button', { name: /^Voorlopig publiceren/ });
  await expect(page.getByText('Tot en met die dag kan iedereen opmerkingen en fouten doorgeven.')).toBeVisible();
  await expect(knop).toBeDisabled();
  // A date in the past is not taken.
  await page.getByLabel('Datum waarop je het rooster definitief maakt').fill('01-01-2020');
  await expect(knop).toBeDisabled();
  // Nor one after the period has begun (2.27.0): the dialog says until when it can be.
  const { start } = db.prepare('SELECT start_datum AS start FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { start: string };
  const ervoor = addDays(start, -1);
  await expect(page.getByTestId('definitief-deadline')).toContainText(`Kies uiterlijk ${isoNaarInvoer(ervoor)}, de dag voordat de periode begint.`);
  await page.getByLabel('Datum waarop je het rooster definitief maakt').fill(isoNaarInvoer(start));
  await expect(knop).toBeDisabled();
  await page.getByLabel('Datum waarop je het rooster definitief maakt').fill(isoNaarInvoer(ervoor));
  await expect(knop).toBeEnabled();
  await knop.click();
  await expect(page.getByText('Het rooster is voorlopig gepubliceerd.')).toBeVisible({ timeout: 10000 });
  const rij = db.prepare('SELECT status, definitief_deadline FROM dienstrooster_schedule_period WHERE id = ?').get(testData.period.id) as { status: string; definitief_deadline: string };
  expect(rij).toEqual({ status: 'GEPUBLICEERD', definitief_deadline: ervoor });
});

test('the participant reads the date as the deadline for remarks; the planner sees it, and that it passed', async ({ page, browser }) => {
  testData = createTestPeriod('GEPUBLICEERD');
  zet({ definitief_op: null, definitief_deadline: '2099-12-31' });
  // The participant, in a context of their own (a link sets a participant session).
  const deelnemer = await (await browser.newContext()).newPage();
  await deelnemer.goto(getPersonalLinkUrl(testData.users[0].token));
  await expect(deelnemer.getByTestId('definitief-deadline-deelnemer')).toContainText('uiterlijk 31-12-2099 weten');
  await expect(deelnemer.getByTestId('voorlopig-rooster')).not.toContainText('ongeveer twee weken');
  await deelnemer.context().close();

  await loginAsPlanner(page);
  await periode(page);
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('volgende-stap')).toContainText('Opmerkingen kunnen tot en met 31-12-2099.');
  await openOnderdeel(page, 'Periode');
  await expect(page.getByTestId('definitief-deadline-periode')).toContainText('31-12-2099');

  // The day after the date: Volgende stap says it passed, and still the roster is voorlopig.
  zet({ definitief_deadline: '2020-01-01' });
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('volgende-stap')).toContainText('De deadline voor opmerkingen (01-01-2020) is voorbij.');
  await expect(page.getByTestId('kop-periode')).toContainText('Voorlopig gepubliceerd');
});

test('the withdraw dialog says whether a mail goes', async ({ page }) => {
  testData = createTestPeriod('GEPUBLICEERD');
  zet({ definitief_op: null, voorlopig_gemaild_op: null });
  await loginAsPlanner(page);
  await periode(page);
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await page.getByRole('button', { name: /Publicatie intrekken/ }).first().click();
  await expect(page.getByTestId('intrekken-mail')).toContainText('Er ging geen mail met het rooster rond, dus de deelnemers krijgen nu ook geen mail.');
  await page.getByRole('button', { name: 'Annuleren' }).click();

  zet({ voorlopig_gemaild_op: new Date().toISOString() });
  await page.reload();
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await page.getByRole('button', { name: /Publicatie intrekken/ }).first().click();
  await expect(page.getByTestId('intrekken-mail')).toContainText('Iedereen die de mail met het rooster kreeg, krijgt een mail dat het is ingetrokken.');
});

test('the beheerder sees each link\'s kind, and a link a newer one replaced', async ({ page }) => {
  testData = createTestPeriod('GEPUBLICEERD');
  const user = testData.users[0];
  const nu = new Date().toISOString();
  // Besides the link the fixture made: a swap link, and the fixture's link replaced by a newer roster link.
  db.prepare('UPDATE dienstrooster_person_access_link SET ingetrokken_op = ?, vervangen_op = ? WHERE person_id = ? AND geldt_voor_periode_id = ?').run(nu, nu, user.id, testData.period.id);
  for (const soort of ['ROOSTER', 'RUIL']) {
    db.prepare(
      'INSERT INTO dienstrooster_person_access_link (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op, soort) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), user.id, testData.period.id, crypto.randomBytes(32).toString('hex'), nu, soort);
  }
  await loginAsBeheerder(page);
  await periode(page);
  await page.waitForLoadState('networkidle');
  const sectie = await openOnderdeel(page, 'Persoonlijke links');
  await expect(sectie).toContainText('Zonder bevestiging blijven oudere links werken.');
  await sectie.getByRole('button', { name: `Toon de links van ${user.codenaam}` }).click();
  const rijen = sectie.getByTestId('toegangslink').filter({ hasText: user.codenaam });
  await expect(rijen).toHaveCount(3);
  await expect(rijen.filter({ hasText: 'Vervangen door een nieuwere link' })).toHaveCount(1);
  await expect(rijen.filter({ hasText: 'Link uit een mail over ruilen' })).toHaveCount(1);
  await expect(rijen.filter({ hasText: 'Link voor het rooster' })).toHaveCount(2);
  await expect(rijen.filter({ hasText: 'Werkt' })).toHaveCount(2);
});

test('a deadline that moves after the invitations: said before, and what the mail did after it (2.32.0)', async ({ page }) => {
  testData = createTestPeriod('OPEN');
  zet({ uitgenodigd_op: null });
  await loginAsPlanner(page);
  await periode(page);
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await page.getByRole('button', { name: 'Aanpassen', exact: true }).first().click();
  await expect(page.getByTestId('deadline-mailt')).toHaveCount(0);

  zet({ uitgenodigd_op: '2026-01-02T09:00:00.000Z' });
  await periode(page);
  await page.waitForLoadState('networkidle');
  await openOnderdeel(page, 'Periode');
  await page.getByRole('button', { name: 'Aanpassen', exact: true }).first().click();
  await expect(page.getByTestId('deadline-mailt')).toContainText('krijgt iedereen meteen een mail met de nieuwe deadline');
});
