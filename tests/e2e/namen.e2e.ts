import { test, expect, type Page } from '@playwright/test';
import { db } from '@/db/client';
import { standSleutel, zetCodenaamVoor, zetNamen } from '@/db/namenZetten';
import { createTestPeriod, cleanupTestData, getBaseUrl, getPersonalLinkUrl, loginAsBeheerder, loginAsPlanner } from './setup';

/**
 * Namen en adressen (2.99.0, 2.102.0): the planner fills in names and addresses while nothing changes yet, looks at
 * the whole list and confirms it, and from then on the names are everywhere; the beheerder makes the key and sees
 * what is missing; screens stay readable on a phone, also with a long name, and somebody is added by name. The mail
 * itself: app/api/admin/stroom/route.test.ts. The demo data has names already, so a test that needs codenamen says so.
 */
const LANG = { voornaam: 'Anna-Maria', achternaam: 'van den Voorbeeld-Proefmans' };
let data: ReturnType<typeof createTestPeriod>;
test.beforeEach(() => {
  data = createTestPeriod('GEPUBLICEERD');
});
test.afterEach(() => {
  // The people the seed made go by the name they have; only this file's names are taken out again.
  const anderen = db.prepare(`SELECT id, codenaam, schuilnaam FROM dienstrooster_person WHERE rol = 'DEELNEMER' AND schuilnaam IS NOT NULL AND COALESCE(achternaam, '') <> 'Demo'`).all() as Array<{ id: string; codenaam: string; schuilnaam: string }>;
  zetCodenaamVoor(db, 'ACHTERWACHT', anderen);
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.%' OR sleutel LIKE 'stroom.%'`).run();
  for (const dienst of ['ACHTERWACHT', 'AIOS'] as const) {
    zetStand(dienst, 'NAMEN');
    zetBureau(dienst, 'roosterbureau@demo.test');
  }
  db.prepare(`UPDATE dienstrooster_person SET voornaam = NULL, achternaam = NULL, email = NULL WHERE (email IS NOT NULL OR voornaam IS NOT NULL) AND COALESCE(achternaam, '') <> 'Demo'`).run();
  cleanupTestData(data.period.id, data.users.map((u) => u.id));
});
const zetStand = (dienst: 'ACHTERWACHT' | 'AIOS', stand: 'NAMEN' | 'CODENAMEN') =>
  db.prepare(`INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, ?, datetime('now')) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde`).run(standSleutel(dienst), stand);

const zetBureau = (dienst: 'ACHTERWACHT' | 'AIOS', adres: string | null) => {
  db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(`namen.roosterbureau.${dienst}`);
  if (adres) db.prepare(`INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, ?, datetime('now'))`).run(`namen.roosterbureau.${dienst}`, adres);
};

const pastOpScherm = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('the planner fills in a name, and nothing else changes yet', async ({ page }) => {
  zetStand('ACHTERWACHT', 'CODENAMEN');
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
  await expect(page.getByTestId('omzetten-ontbreekt')).toContainText(data.users[1].codenaam);
  await expect(page.getByTestId('omzetten-ontbreekt')).not.toContainText(wie);
  await expect(page.getByRole('button', { name: 'Bekijk de lijst' })).toHaveCount(0);
  // The flow and the key are the beheerder's.
  await expect(page.getByTestId('stroom-instellen')).toHaveCount(0);
});

test('a name an AIOS has too can be filled in, and the list says how it will read (2.101.0)', async ({ page }) => {
  zetStand('ACHTERWACHT', 'CODENAMEN');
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

test('the planner looks at the whole list and confirms it, and every codenaam is a name', async ({ page }) => {
  zetStand('ACHTERWACHT', 'CODENAMEN');
  // Everyone who takes part has a name and an address: this test's people too.
  const zet = db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?');
  data.users.forEach((u, i) => zet.run(`${LANG.voornaam} ${'ABCDEFGH'[i]}.`, LANG.achternaam, `lang${i}@ward.test`, u.id));
  const rest = db.prepare(`SELECT p.id FROM dienstrooster_person p WHERE p.rol = 'DEELNEMER' AND p.email IS NULL`).all() as Array<{ id: string }>;
  rest.forEach((r, i) => zet.run(`Rest ${i}`, 'Proef', `rest${i}@ward.test`, r.id));
  const naam = `${LANG.voornaam} A. ${LANG.achternaam}`;
  // Two whose addresses are each other's (2.103.0), and no address of the roosterbureau yet.
  zet.run('Bram', 'de Wit', 'c.smeets@ward.test', data.users[1].id);
  zet.run('Carla', 'Smeets', 'b.dewit@ward.test', data.users[2].id);
  zetBureau('ACHTERWACHT', null);

  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsPlanner(page);
  // The period list says that nothing is mailed yet, and leads here.
  await page.goto(`${getBaseUrl()}/planner`);
  await page.getByTestId('namen-waarschuwing').getByRole('link', { name: 'Namen invullen' }).click();
  const bramRij = page.getByTestId('naam-rij').filter({ has: page.getByLabel(`Voornaam van ${data.users[1].codenaam}`, { exact: true }) });
  await expect(bramRij.getByTestId('adres-waarschuwing')).toHaveText('⚠ Dit adres lijkt van Carla Smeets. Klopt het?');
  await expect(page.getByTestId('omzetten-roosterbureau')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bekijk de lijst' })).toHaveCount(0);
  await pastOpScherm(page);
  const bureau = page.getByTestId('roosterbureau-adres-vak');
  await expect(bureau).toContainText('Zonder dit adres krijgt het roosterbureau niets.');
  await bureau.getByLabel('E-mailadres van het roosterbureau').fill('geen adres');
  await bureau.getByRole('button', { name: 'Adres opslaan' }).click();
  await expect(bureau.getByRole('alert')).toContainText('e-mailadres');
  await bureau.getByLabel('E-mailadres van het roosterbureau').fill('bureau@ward.test');
  await bureau.getByRole('button', { name: 'Adres opslaan' }).click();
  await expect(bureau.getByRole('status')).toContainText('opgeslagen');
  await page.getByRole('button', { name: 'Bekijk de lijst' }).click();
  await expect(page.getByTestId('omzetten-twijfel')).toBeVisible();
  await expect(page.getByTestId('omzetten-lijst').locator('tbody tr').filter({ hasText: '⚠' }).filter({ hasText: 'Carla Smeets' })).not.toHaveCount(0);
  await expect(page.getByTestId('omzetten-lijst').locator('tbody tr').first()).toContainText('⚠');
  const regel = page.getByTestId('omzetten-lijst').locator('tr', { hasText: data.users[0].codenaam });
  await expect(regel).toContainText(naam);
  await expect(regel).toContainText('lang0@ward.test');
  await pastOpScherm(page);
  expect(db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(data.users[0].id)).toEqual({ codenaam: data.users[0].codenaam });

  await page.getByRole('button', { name: 'De lijst klopt, zet om' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'De codenamen zijn omgezet' })).toBeVisible();
  await expect(page.getByTestId('namen-omzetten')).toHaveCount(0);
  expect(db.prepare('SELECT codenaam, schuilnaam FROM dienstrooster_person WHERE id = ?').get(data.users[0].id)).toEqual({ codenaam: naam, schuilnaam: data.users[0].codenaam });
  await page.goto(`${getBaseUrl()}/planner`);
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('namen-waarschuwing')).toHaveCount(0);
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
  const stappen = page.getByTestId('stroom-instellen');
  await expect(stappen.getByTestId('stroom-ontbreekt')).toContainText('Maak de sleutel');
  await stappen.getByRole('button', { name: 'Sleutel maken' }).click();
  await expect(stappen.getByTestId('stroom-sleutel')).toHaveText(/^[0-9a-f]{64}$/);
  await stappen.getByRole('button', { name: 'Verbergen' }).click();
  await expect(stappen.getByTestId('stroom-sleutel')).toHaveCount(0);
  await expect(stappen.getByTestId('stroom-ontbreekt')).not.toContainText('Maak de sleutel');
  // A second key asks first: the flow stops working until it has the new one.
  await stappen.getByRole('button', { name: 'Nieuwe sleutel maken' }).click();
  await expect(stappen.getByRole('alert')).toContainText('De oude sleutel werkt dan niet meer');
  await stappen.getByRole('button', { name: 'Annuleren' }).click();
  // The address of the roosterbureau is above the names since 2.103.0, not among these steps.
  await expect(stappen.getByRole('textbox')).toHaveCount(0);
  await pastOpScherm(page);
  // The other dienst has its own people and its own steps.
  await page.getByRole('button', { name: 'AIOS', exact: true }).click();
  await expect(page.getByLabel(`Voornaam van ${data.users[0].codenaam}`, { exact: true })).toHaveCount(0);
});

test('with names every screen still fits a phone, and somebody is added by name', async ({ page, browser }) => {
  const zet = db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?');
  data.users.forEach((u, i) => zet.run(`${LANG.voornaam} ${'ABCDEFGH'[i]}.`, LANG.achternaam, `lang${i}@ward.test`, u.id));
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
  await expect(page.getByTestId('adres-waarschuwing')).toHaveText(/^⚠ Bo Bos is toegevoegd\. De achternaam komt niet terug in dit adres\./);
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
    // Whose page it is: the voornaam only (2.103.0).
    await expect(p.getByTestId('pagina-van')).toHaveText(`${LANG.voornaam} A.`);
    await ctx.close();
  } finally {
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(bo.id);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(bo.id);
  }
});

test('another address withdraws the link, and the planner sends a new one from the same row (2.104.0)', async ({ page }) => {
  const wie = data.users[0];
  db.prepare('UPDATE dienstrooster_person SET voornaam = ?, achternaam = ?, email = ? WHERE id = ?').run('Anna', 'Bakker', 'a.baker@ward.test', wie.id);
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/namen`);
  const rij = page.getByTestId('naam-rij').filter({ has: page.getByLabel(`Voornaam van ${wie.codenaam}`, { exact: true }) });
  await expect(rij.getByTestId('link-vervallen')).toHaveCount(0);
  await rij.getByLabel(`E-mailadres van ${wie.codenaam}`).fill('a.bakker@ward.test');
  await expect(rij.getByTestId('adres-links')).toContainText('De links die naar a.baker@ward.test gingen, werken na het opslaan niet meer.');
  await rij.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByTestId('link-vervallen')).toContainText('De persoonlijke link werkt niet meer.');
  await pastOpScherm(page);
  // No mail is set up here: the row says so and the button stays.
  await page.getByRole('button', { name: 'Nieuwe link sturen' }).click();
  await expect(page.getByTestId('naam-rij').getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nieuwe link sturen' })).toBeVisible();
  // The link that went to the wrong address opens nothing.
  const ander = await page.context().browser()!.newContext();
  const oud = await ander.newPage();
  await oud.goto(getPersonalLinkUrl(wie.token));
  await expect(oud.getByText('Ongeldige of verlopen toegangslink')).toBeVisible();
  await ander.close();
  // It is still there after coming back later.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Nieuwe link sturen' })).toBeVisible();
});
