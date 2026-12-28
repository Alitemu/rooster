import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { standSleutel, zetCodenamenTerug, zetNamen } from '@/db/namenZetten';
import { createTestPeriod, cleanupTestData, getBaseUrl, getPersonalLinkUrl, loginAsBeheerder, loginAsPlanner } from './setup';

/**
 * 2.99.0: the planner fills in names and addresses while nothing changes yet, the beheerder makes the key and sees
 * what is missing, and with names on the screens stay readable on a phone, also with a long one, and somebody is
 * added by name. The mail itself, and the switch with a real mail server: app/api/admin/stroom/route.test.ts.
 */
const LANG = { voornaam: 'Anna-Maria', achternaam: 'van den Voorbeeld-Proefmans' };
let data: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  data = createTestPeriod('GEPUBLICEERD');
});
test.afterEach(() => {
  zetCodenamenTerug(db, 'ACHTERWACHT');
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.%' OR sleutel LIKE 'stroom.%'`).run();
  db.prepare('UPDATE dienstrooster_person SET voornaam = NULL, achternaam = NULL, email = NULL WHERE email IS NOT NULL OR voornaam IS NOT NULL').run();
  cleanupTestData(data.period.id, data.users.map((u) => u.id));
});

const pastOpScherm = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('the planner fills in a name, and nothing else changes yet', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/namen`);
  const wie = data.users[0].codenaam;
  const rij = page.getByTestId('naam-rij').filter({ has: page.getByLabel(`Voornaam van ${wie}`, { exact: true }) });
  await expect(rij).toContainText('Nog niet ingevuld');
  await rij.getByLabel(`Voornaam van ${wie}`).fill(LANG.voornaam);
  await rij.getByLabel(`Achternaam van ${wie}`).fill(LANG.achternaam);
  await rij.getByLabel(`E-mailadres van ${wie}`).fill('geen adres');
  await rij.getByRole('button', { name: 'Opslaan' }).click();
  await expect(rij.getByRole('alert')).toContainText('e-mailadres');
  await rij.getByLabel(`E-mailadres van ${wie}`).fill('Anna@ward.test');
  await rij.getByRole('button', { name: 'Opslaan' }).click();
  await expect(rij).toContainText('Klaar');
  await expect(rij.getByLabel(`E-mailadres van ${wie}`)).toHaveValue('anna@ward.test');
  expect(db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(data.users[0].id)).toEqual({ codenaam: wie });
  await pastOpScherm(page);
  // The steps and the key are the beheerder's.
  await expect(page.getByTestId('namen-overstap')).toHaveCount(0);
});

test('a name an AIOS has too can be filled in, and the list says how it will read (2.101.0)', async ({ page }) => {
  const aios = crypto.randomUUID();
  const naam = `${LANG.voornaam} ${LANG.achternaam}`;
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, dienst_type, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 'AIOS', '2026-01-01')`).run(aios, naam);
  try {
    await page.setViewportSize({ width: 375, height: 800 });
    await loginAsPlanner(page);
    await page.goto(`${getBaseUrl()}/planner/namen`);
    const wie = data.users[0].codenaam;
    const rij = page.getByTestId('naam-rij').filter({ has: page.getByLabel(`Voornaam van ${wie}`, { exact: true }) });
    await rij.getByLabel(`Voornaam van ${wie}`).fill(LANG.voornaam);
    await rij.getByLabel(`Achternaam van ${wie}`).fill(LANG.achternaam);
    await rij.getByLabel(`E-mailadres van ${wie}`).fill('anna@ward.test');
    await rij.getByRole('button', { name: 'Opslaan' }).click();
    await expect(rij).toContainText(`op de schermen: ${naam} (staf)`);
    await pastOpScherm(page);
  } finally {
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(aios);
  }
});

test('the planner erases the name and address of somebody who left, after a question', async ({ page }) => {
  const weg = data.users[0];
  db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?').run(LANG.voornaam, LANG.achternaam, 'weg@ward.test', weg.id);
  db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_vanaf = '2020-01-01', geldig_tot = '2020-12-31' WHERE person_id = ?`).run(weg.id);
  db.prepare('DELETE FROM dienstrooster_assignment WHERE person_id = ?').run(weg.id);
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsPlanner(page);
  const antwoord = page.waitForResponse((r) => r.url().includes('/api/planner/namen'));
  await page.goto(`${getBaseUrl()}/planner/namen`);
  expect((await antwoord).headers()['cache-control']).toBe('no-store');
  const rij = page.getByTestId('naam-rij').filter({ has: page.getByLabel(`Voornaam van ${weg.codenaam}`, { exact: true }) });
  await expect(rij).toContainText(/wordt gewist op \d{2}-\d{2}-\d{4}/);
  await rij.getByRole('button', { name: /wissen$/ }).click();
  await expect(rij).toContainText('verdwijnen voorgoed');
  await pastOpScherm(page);
  await rij.getByRole('button', { name: 'Niet wissen' }).click();
  expect(db.prepare('SELECT email FROM dienstrooster_person WHERE id = ?').get(weg.id)).toEqual({ email: 'weg@ward.test' });
  await rij.getByRole('button', { name: /wissen$/ }).click();
  await rij.getByRole('button', { name: 'Ja, wissen' }).click();
  await expect(rij).toContainText('Geen naam en adres');
  await expect(rij.getByLabel(`E-mailadres van ${weg.codenaam}`)).toHaveValue('');
  expect(db.prepare('SELECT voornaam, achternaam, email FROM dienstrooster_person WHERE id = ?').get(weg.id)).toEqual({ voornaam: null, achternaam: null, email: null });
});

test('the beheerder makes the key, sees it once and reads what is missing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner/namen?dienst=ACHTERWACHT`);
  const stappen = page.getByTestId('namen-overstap');
  await expect(stappen.getByTestId('overstap-ontbreekt')).toContainText('Maak de sleutel');
  await expect(stappen.getByRole('button', { name: 'Overstappen op namen' })).toBeDisabled();
  await stappen.getByRole('button', { name: 'Sleutel maken' }).click();
  await expect(stappen.getByTestId('stroom-sleutel')).toHaveText(/^[0-9a-f]{64}$/);
  await stappen.getByRole('button', { name: 'Verbergen' }).click();
  await expect(stappen.getByTestId('stroom-sleutel')).toHaveCount(0);
  await expect(stappen.getByTestId('overstap-ontbreekt')).not.toContainText('Maak de sleutel');
  // A second key asks first: the flow stops working until it has the new one.
  await stappen.getByRole('button', { name: 'Nieuwe sleutel maken' }).click();
  await expect(stappen.getByRole('alert')).toContainText('De oude sleutel werkt dan niet meer');
  await stappen.getByRole('button', { name: 'Annuleren' }).click();
  await stappen.getByLabel('E-mailadres van het roosterbureau').fill('bureau@ward.test');
  await stappen.getByRole('button', { name: 'Adres opslaan' }).click();
  await expect(stappen.getByRole('status')).toContainText('opgeslagen');
  await pastOpScherm(page);
  // The other dienst has its own people and its own steps.
  await page.getByRole('button', { name: 'AIOS', exact: true }).click();
  await expect(page.getByLabel(`Voornaam van ${data.users[0].codenaam}`, { exact: true })).toHaveCount(0);
});

test('with names every screen still fits a phone, and somebody is added by name', async ({ page, browser }) => {
  const zet = db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?');
  data.users.forEach((u, i) => zet.run(`${LANG.voornaam} ${'ABCDEFGH'[i]}.`, LANG.achternaam, `lang${i}@ward.test`, u.id));
  db.prepare(`INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, 'NAMEN', datetime('now'))`).run(standSleutel('ACHTERWACHT'));
  zetNamen(db, 'ACHTERWACHT');
  const naam = `${LANG.voornaam} A. ${LANG.achternaam}`;

  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsBeheerder(page);
  for (const onderdeel of ['', '?onderdeel=dienstrooster', '?onderdeel=status-voorkeuren', '?onderdeel=versturen']) {
    await page.goto(`${getBaseUrl()}/planner/period/${data.period.id}${onderdeel}`);
    await page.waitForLoadState('networkidle');
    await pastOpScherm(page);
  }
  await page.goto(`${getBaseUrl()}/planner/period/${data.period.id}/person/${data.users[0].id}`);
  await expect(page.getByRole('heading', { level: 1, name: naam })).toBeVisible();
  await pastOpScherm(page);

  const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(data.period.id) as { pool_id: string }).pool_id;
  await page.goto(`${getBaseUrl()}/planner/pool/${pool}/staff`);
  await expect(page.getByText(naam).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Codenaam wijzigen' })).toHaveCount(0);
  await pastOpScherm(page);
  await page.getByLabel('Voornaam', { exact: true }).fill('Bo');
  await page.getByLabel('Tussenvoegsel en achternaam').fill('Bos');
  // The address is somebody's who is here: asked first, never silently the same person.
  await page.getByLabel('E-mailadres').fill('lang0@ward.test');
  await page.getByRole('button', { name: /Toevoegen/ }).first().click();
  await expect(page.getByTestId('persoon-bestaat')).toContainText(naam);
  await page.getByTestId('persoon-bestaat').getByRole('button', { name: 'Annuleren' }).click();
  await page.getByLabel('E-mailadres').fill('bo@ward.test');
  await page.getByRole('button', { name: /Toevoegen/ }).first().click();
  await expect(page.getByText('Bo Bos').first()).toBeVisible();
  const bo = db.prepare(`SELECT id, schuilnaam FROM dienstrooster_person WHERE codenaam = 'Bo Bos'`).get() as { id: string; schuilnaam: string };
  try {
    expect(bo.schuilnaam).toMatch(/^staf\d+$/);
    // A participant's own page, on a phone.
    const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, ignoreHTTPSErrors: true });
    const p = await ctx.newPage();
    await p.goto(getPersonalLinkUrl(data.users[0].token));
    await expect(p.getByRole('heading').first()).toBeVisible();
    await p.waitForLoadState('networkidle');
    await pastOpScherm(p);
    expect(await p.content()).not.toContain('ward.test');
    await ctx.close();
  } finally {
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(bo.id);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(bo.id);
  }
});
