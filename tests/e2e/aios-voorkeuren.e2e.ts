import fs from 'fs';
import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { generateAccessToken, hashToken } from '@/lib/auth';
import { aiosQuarter } from '@/lib/aiosQuarter';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { syncAiosPersoon } from '@/lib/aiosSync';
import { readFirstSheet } from '@/lib/xlsx';
import { getBaseUrl, loginAsBeheerder, openAiosSectie } from './setup';

/**
 * The AIOS's preferences, step 2 (docs/aios-rooster.md): on their own page
 * (/aios/<token>), at 375 pixels, an AIOS passes Deeltijd, marks a whole evening block
 * with taps, finds geblokkeerd skipped on a feestdag, saves their requests
 * and hands in; the planner sees it under "Status voorkeuren".
 */

const q = aiosQuarter(2095, 2); // With Koningsdag and Hemelvaart in it.
const stamp = Date.now();
const ids = {} as { period: string; person: string; codenaam: string; token: string };
let snapshot: Map<string, number>;

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

test.beforeAll(() => {
  snapshot = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  ids.period = uuid();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 'OPEN', datetime('now'))`
  ).run(ids.period, `AIOS e2e ${stamp}`, pool, q.start_datum, q.eind_datum, '2095-02-01T17:00');
  db.transaction(() => persistAiosSlots(ids.period, aiosShiftTypes(pool)!, q.start_datum, q.eind_datum))();
  ids.person = uuid();
  ids.codenaam = `aios-e2e-${stamp}`;
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(
    ids.person,
    ids.codenaam
  );
  db.prepare(
    `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
     VALUES (?, ?, ?, 1, '2095-01-01', '2095-12-31')`
  ).run(uuid(), ids.person, pool);
  ids.token = generateAccessToken();
  db.prepare(
    `INSERT INTO dienstrooster_person_access_link (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op)
     VALUES (?, ?, ?, ?, datetime('now'))`
  ).run(uuid(), ids.person, ids.period, hashToken(ids.token));
});

test.afterAll(() => {
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(snapshot.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

const datumLang = (datum: string) =>
  new Date(`${datum}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });

test('an AIOS marks a block, finds no geblokkeerd on a feestdag, asks and hands in', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  // The AIOS's own page (app/aios/[token]), not the achterwacht's /person/.
  await page.goto(`${getBaseUrl()}/aios/${ids.token}`);

  // Deeltijd first, with what a part-time day means for the AIOS.
  await expect(page.getByText(/Je avond op die dag staat op liever niet/)).toBeVisible();

  // A new absence starts empty, not on the whole quarter; a "van" sets "tot en met" to the next day; onderwijs is a soort.
  const vanVeld = page.getByLabel('Van', { exact: true });
  // The deeltijd form has a "Tot en met" of its own: this is the absence form's.
  const totVeld = page.locator('input[id$="-tot"]');
  await expect(vanVeld).toHaveValue('');
  await expect(totVeld).toHaveValue('');
  await expect(page.getByLabel('Soort').getByRole('option', { name: 'Onderwijs' })).toHaveCount(1);
  await vanVeld.fill('06-05-2097');
  await expect(totVeld).toHaveValue('07-05-2097');

  await page.getByRole('button', { name: 'Volgende: voorkeuren opgeven' }).click();

  await expect(page.getByRole('heading', { name: 'Je voorkeuren per dienst' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // What a feestdag means, in a box of its own (components/AiosFeestdagUitleg.tsx).
  await expect(page.getByText('★ Let op bij feestdagen')).toBeVisible();
  await expect(page.getByText(/Ben je afwezig op een feestdag, dan telt die dag als liever niet/)).toBeVisible();

  // The first evening block of a whole week, Sunday to Tuesday: one box.
  const blok = page.getByRole('button', { name: /^Avonddienst \(blok zo .*: geen voorkeur/ }).first();
  const label = (await blok.getAttribute('aria-label'))!.split(':')[0];
  const zelfde = page.getByRole('button', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}:`) });
  await blok.click();
  await expect(zelfde).toHaveAttribute('aria-label', /: voorkeur/);
  await zelfde.click();
  await expect(zelfde).toHaveAttribute('aria-label', /: liever niet/);
  await zelfde.click();
  await expect(zelfde).toHaveAttribute('aria-label', /: geblokkeerd\. Tik voor geen voorkeur/);
  await expect(page.getByText(/^1 van de \d+ avondblokken geblokkeerd/).first()).toBeVisible();

  // A dagdienst on a feestdag: from liever niet straight back to none.
  const feestdag = db
    .prepare(
      `SELECT sl.datum FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       WHERE sl.period_id = ? AND sl.is_feestdag = 1 AND st.code = 'DD' ORDER BY sl.datum LIMIT 1`
    )
    .get(ids.period) as { datum: string };
  const dd = page.getByRole('button', { name: new RegExp(`^Dagdienst ${datumLang(feestdag.datum)}:`) });
  await dd.click();
  await expect(dd).toHaveAttribute('aria-label', /: voorkeur/);
  await dd.click();
  await expect(dd).toHaveAttribute('aria-label', /: liever niet\. Tik voor geen voorkeur/);

  // A line between the days, a double one where a weekend begins and ends.
  const week = page.locator('table').first();
  const dagKop = (dag: string) => week.locator('thead th[scope="col"]').filter({ hasText: new RegExp(`^${dag}\\d`) }).first();
  for (const [dag, stijl] of [['wo', 'solid'], ['vr', 'solid'], ['za', 'double'], ['zo', 'solid'], ['ma', 'double'], ['di', 'solid']]) {
    await expect(dagKop(dag)).toHaveCSS('border-left-style', stijl);
  }

  // The requests at the top.
  await page.getByLabel(/^4 nachten/).check();
  await page.getByLabel(/^Inwerken/).check();
  await page.locator('#aios-inwerken_van').fill(q.start_datum);
  await page.locator('#aios-inwerken_tot').fill(q.start_datum);
  // Saved at once, with no button: the roster would never see a request nobody saved. And no field for general requests, the solver does nothing with it.
  await expect(page.getByTestId('aios-verzoeken-status')).toHaveText('Je verzoeken zijn opgeslagen.');
  await expect(page.getByRole('button', { name: 'Verzoeken opslaan' })).toHaveCount(0);
  await expect(page.getByLabel('Algemene verzoeken')).toHaveCount(0);
  const opgeslagen = db.prepare('SELECT vier_nachten, inwerken_van, inwerken_tot FROM dienstrooster_aios_wens WHERE period_id = ? AND person_id = ?').get(ids.period, ids.person);
  expect(opgeslagen).toEqual({ vier_nachten: 1, inwerken_van: q.start_datum, inwerken_tot: q.start_datum });

  await page.getByRole('button', { name: 'Volgende: bevestigen' }).click();
  await expect(page.getByRole('heading', { name: 'Bevestigen' })).toBeVisible();
  await expect(page.getByText('1 dienst of blok geblokkeerd')).toBeVisible();
  await expect(page.getByText(/Verzoeken: 4 nachten, inwerken van/)).toBeVisible();
  await page.getByRole('button', { name: 'Bevestigen en indienen' }).click();
  await expect(page.getByRole('heading', { name: 'Voorkeuren ingediend' })).toBeVisible();

  const wens = db.prepare('SELECT vier_nachten, inwerken_van FROM dienstrooster_aios_wens WHERE period_id = ? AND person_id = ?').get(ids.period, ids.person);
  expect(wens).toEqual({ vier_nachten: 1, inwerken_van: q.start_datum });

  // The planner sees it.
  await loginAsBeheerder(page);
  await page.goto(`${getBaseUrl()}/planner/period/${ids.period}`);
  await openAiosSectie(page, 'Status voorkeuren');
  const rij = page.locator('li', { hasText: ids.codenaam });
  await expect(rij).toContainText('Ingediend');
  await expect(rij).toContainText('1 geblokkeerd');
  await expect(rij).toContainText('4 nachten');
  // Versturen, as the achterwacht's page has it (2.16.0). Without the mail the sending is off and says why (0.87.0).
  await openAiosSectie(page, 'Versturen');
  await expect(page.getByRole('button', { name: /Deadlineherinnering versturen/ })).toBeDisabled();
  await expect(page.getByTestId('aios-mail-nog-niet')).toContainText('kan pas als de mail voor de AIOS werkt');
  await page.getByRole('button', { name: /Uitnodigingen en herinneringen/ }).click();
  const uitnodigen = page.getByRole('button', { name: /Uitnodigingen versturen/ });
  await expect(uitnodigen).toBeDisabled();
  await expect(uitnodigen).toHaveCSS('opacity', '0.6');
  await expect(page.getByRole('button', { name: /Uitnodigingen downloaden/ })).toBeEnabled();
  // Exact: the status at the top has its own "Periode sluiten".
  await page.getByRole('button', { name: 'Sluiten', exact: true }).click();
  // 2.18.0: the beheerder sets the AIOS's mail up in Mailinstellingen in their menu, as for the achterwacht; not here.
  await expect(page.getByTestId('aios-versturen').getByRole('button', { name: /Mailinstellingen/ })).toHaveCount(0);
  await expect(page.getByTestId('aios-versturen').getByLabel('Verzendlijst van de AIOS sturen naar')).toHaveCount(0);
  // What the mail still waits for (2.102.0): the texts above point here.
  await expect(page.getByText('Mail naar de AIOS', { exact: true })).toBeVisible();
  // The AIOS's own automatic reminders, off while their mail is not set up.
  await expect(page.getByTestId('aios-auto-herinneringen')).toContainText('de mail voor de AIOS werkt nog niet');

  // The requests as a workbook, with this AIOS's 4 nachten in it (Downloads, 2.16.0).
  await openAiosSectie(page, 'Downloads');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Statusrapport downloaden/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^verzoeken-aios_.*\.xlsx$/);
  const [kop, ...rijen] = readFirstSheet(fs.readFileSync((await download.path())!));
  const mijn = rijen.find((r) => r[0] === ids.codenaam)!;
  expect(mijn[kop.indexOf('Status')]).toBe('Ingediend');
  expect(mijn[kop.indexOf('4 nachten (wo t/m za)')]).toBe('ja');
  expect(kop).not.toContain('Opmerking');
  const [perDienst] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Voorkeurenoverzicht downloaden/ }).click()]);
  const [dienstKop, ...diensten] = readFirstSheet(fs.readFileSync((await perDienst.path())!));
  const kolom = dienstKop.indexOf(ids.codenaam);
  expect(diensten.filter((r) => r[5]?.startsWith('avondblok zo t/m di') && r[kolom] === 'geblokkeerd').length).toBe(3);
});

test('a part-time day: its uitloopdienst PT✕, its evening PT~ and still theirs to change, also without colour', async ({ page }) => {
  const persoon = uuid();
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(persoon, `aios-e2e-pt-${stamp}`);
  const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(ids.period) as { pool_id: string }).pool_id;
  db.prepare(
    `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot) VALUES (?, ?, ?, 1, '2095-01-01', '2095-12-31')`
  ).run(uuid(), persoon, pool);
  const token = generateAccessToken();
  db.prepare(
    `INSERT INTO dienstrooster_person_access_link (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op) VALUES (?, ?, ?, ?, datetime('now'))`
  ).run(uuid(), persoon, ids.period, hashToken(token));
  // Part-time on Mondays: the uitloopdienst blocked, the evening (block) liever niet (lib/aiosSync.ts).
  db.prepare(
    `INSERT INTO dienstrooster_parttime_pattern (id, person_id, weekdag, frequentie, geldig_vanaf, geldig_tot, aangemaakt_door, aangemaakt_op)
     VALUES (?, ?, 'MA', 'ELKE_WEEK', '2095-01-01', '2095-12-31', ?, datetime('now'))`
  ).run(uuid(), persoon, persoon);
  syncAiosPersoon(persoon);
  const maandag = (
    db
      .prepare(
        `SELECT sl.datum FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
         WHERE sl.period_id = ? AND st.code = 'UD' AND strftime('%w', sl.datum) = '1' AND sl.is_feestdag = 0 ORDER BY sl.datum LIMIT 1`
      )
      .get(ids.period) as { datum: string }
  ).datum;

  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${getBaseUrl()}/aios/${token}`);
  await page.getByRole('button', { name: 'Volgende: voorkeuren opgeven' }).click();
  await expect(page.getByText('Parttimedag: geen uitloopdienst')).toBeVisible();
  const uitloop = page.getByRole('button', { name: new RegExp(`^Uitloopdienst ${datumLang(maandag)}: geblokkeerd, door je parttimedag`) });
  await expect(uitloop).toContainText('PT✕');
  await expect(uitloop).toBeDisabled();
  const avond = page.getByRole('button', { name: /^Avonddienst \(blok zo .*: liever niet, door je parttimedag/ }).first();
  await expect(avond).toContainText('PT~');
  const label = (await avond.getAttribute('aria-label'))!.split(':')[0];
  await avond.click();
  const zelfde = page.getByRole('button', { name: new RegExp(`^${label.replace(/[()]/g, '\\$&')}:`) });
  await expect(zelfde).toHaveAttribute('aria-label', /: voorkeur/);
  await expect(zelfde).not.toContainText('PT');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
