import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { db } from '@/db/client';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosPersoonlijkeLink } from '@/lib/aiosUitnodigen';
import { normaal, verdwenen } from '../../scripts/indelingBehoud.mjs';
import { createTestPeriod, getBaseUrl, getPersonalLinkUrl, loginAsBeheerder, openSecties } from './setup';

/**
 * Nothing goes when the pages are arranged differently (2.13.0, the user's condition for the new
 * indeling): every button, link, heading, label, tab and table head of the planner's and the
 * participant's pages of both diensten, as they were before, is still somewhere. Where it is may
 * change: the check takes all pages of one side together, so a button that moved from one section or
 * page to another passes, and one that is gone fails with its text and where it stood.
 *
 * tests/fixtures/indeling-behoud.json holds what was there, written by this test on the version before
 * (INDELING_SCHRIJF=<file>). What changed on purpose is in tests/fixtures/indeling-hernoemd.json: a text
 * renamed (per part, old to new, and then the new one must be there) or moved to another part. INDELING_FOTOS=<folder> takes a screenshot of every
 * page it reads, for a person to look at.
 *
 * Its own periods and people, so it reads the same on any database with the seed: every status of the
 * achterwacht's period, an open and a definitief roster for the participant with a swap request of
 * their own, and an AIOS roster definitief with one.
 */

/**
 * The parts compared each on their own (scripts/indelingBehoud.mjs verdwenen): the AIOS has many of the
 * same buttons and so has every status of a period, and one gone from the achterwacht's open period must
 * show. Within a part a text may move from one section or page to another.
 */
const STATUSSEN = ['concept', 'open', 'gesloten', 'gegenereerd', 'voorlopig', 'definitief'] as const;
type Kant = string;
const KANTEN: Kant[] = ['planner', ...STATUSSEN.map((s) => `planner-${s}`), 'planner-aios', 'deelnemer-open', 'deelnemer-definitief', 'deelnemer-aios'];
type Gevonden = Map<string, Set<string>>;

const stamp = Date.now();
const gevonden: Record<Kant, Gevonden> = Object.fromEntries(KANTEN.map((k) => [k, new Map()]));
const vervang: Array<[RegExp, string]> = [];
let snapshot: Map<string, number>;
const fotos = process.env.INDELING_FOTOS;

const ids = {
  perioden: {} as Record<string, string>,
  open: { token: '' },
  def: { token: '' },
  aios: { period: '', link: '' },
};

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

async function lees(page: Page, kant: Kant, plek: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  const teksten = await page.evaluate(() => {
    const zichtbaar = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden';
    };
    const uit: string[] = [];
    const kies =
      'button, a[href], [role="tab"], [role="button"], [role="menuitem"], h1, h2, h3, h4, label, th, legend, summary, nav[aria-label="Onderdelen van de periode"] p';
    for (const el of Array.from(document.querySelectorAll(kies))) {
      if (!zichtbaar(el)) continue;
      const tekst = ((el as HTMLElement).innerText || el.getAttribute('aria-label') || '').trim();
      if (tekst) uit.push(tekst.split('\n')[0]);
      const label = el.getAttribute('aria-label');
      if (label && label !== tekst) uit.push(label);
    }
    return uit;
  });
  for (const ruw of teksten) {
    const t = normaal(ruw, vervang);
    if (t.length < 2) continue;
    if (!gevonden[kant].has(t)) gevonden[kant].set(t, new Set());
    gevonden[kant].get(t)!.add(plek);
  }
  if (fotos) {
    fs.mkdirSync(fotos, { recursive: true });
    await page.screenshot({ path: path.join(fotos, `${kant}-${plek.replace(/[^a-z0-9-]+/gi, '_')}.png`), fullPage: true });
  }
}

/** Every section of a period page of either dienst, by the links in its list. */
async function leesPeriode(page: Page, naam: string, id: string, kant: Kant = 'planner'): Promise<void> {
  await page.goto(`${getBaseUrl()}/planner/period/${id}`);
  await page.waitForLoadState('networkidle');
  await lees(page, kant, `${naam}`);
  const nav = page.locator('nav[aria-label="Onderdelen van de periode"]:visible').first();
  if ((await nav.count()) === 0) return;
  const adressen = await nav.locator('a').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  for (const adres of [...new Set(adressen)]) {
    await page.goto(adres);
    const onderdeel = new URL(adres).searchParams.get('onderdeel') ?? 'start';
    await lees(page, kant, `${naam}-${onderdeel}`);
  }
}

test.beforeAll(() => {
  snapshot = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));

  // The achterwacht: a period in every status, and a voorlopig one next to the definitief.
  const statussen: Array<[string, string]> = [
    ['concept', 'CONCEPT'],
    ['open', 'OPEN'],
    ['gesloten', 'GESLOTEN'],
    ['gegenereerd', 'GEGENEREERD'],
    ['voorlopig', 'GEPUBLICEERD'],
    ['definitief', 'GEPUBLICEERD'],
  ];
  for (const [naam, status] of statussen) {
    const data = createTestPeriod(status);
    ids.perioden[naam] = data.period.id;
    vervang.push([new RegExp(data.period.name, 'g'), '«periode»']);
    for (const u of data.users) vervang.push([new RegExp(u.codenaam, 'g'), '«codenaam»']);
    if (naam === 'voorlopig') db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(data.period.id);
    if (naam === 'open') ids.open.token = data.users[0].token;
    if (naam === 'definitief') {
      ids.def.token = data.users[0].token;
      // A swap request of their own, still open: "Herinnering sturen" is on the page then.
      const mijn = data.assignments.find((a) => a.personId === data.users[0].id)!;
      const ander = data.assignments.find((a) => a.personId === data.users[1].id)!;
      db.prepare(
        `INSERT INTO dienstrooster_swap_request
           (id, periode_id, aanvrager_person_id, respondent_person_id, aangeboden_slot_id, gevraagde_slot_id, status, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))`
      ).run(uuid(), data.period.id, data.users[0].id, data.users[1].id, mijn.slotId, ander.slotId);
    }
  }

  // The AIOS: a roster definitief, every dienst filled, with a swap request of the first AIOS.
  const START = '2094-08-04';
  const EIND = '2094-08-17';
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  ids.aios.period = uuid();
  const aiosNaam = `AIOS indeling e2e ${stamp}`;
  vervang.push([new RegExp(aiosNaam, 'g'), '«periode»']);
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, naam, pool_id, start_datum, eind_datum, deadline, status, auto_herinneren, gepubliceerd_op, definitief_op, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, ?, 'GEPUBLICEERD', 0, datetime('now'), datetime('now'), datetime('now'))`
  ).run(ids.aios.period, aiosNaam, pool, START, EIND, '2094-06-01T17:00');
  db.transaction(() => persistAiosSlots(ids.aios.period, aiosShiftTypes(pool)!, START, EIND))();
  const mensen: string[] = [];
  for (let i = 0; i < 4; i++) {
    const id = uuid();
    const codenaam = `ib${i}-${stamp % 100000}`;
    vervang.push([new RegExp(codenaam, 'g'), '«codenaam»']);
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(id, codenaam);
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, deelnamefactor, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, 1, '2094-01-01', '2094-12-31')`
    ).run(uuid(), id, pool);
    mensen.push(id);
  }
  const slots = db
    .prepare(
      `SELECT sl.id, sl.shift_block_id AS blok, COALESCE(sl.shift_block_id, sl.id) AS eenheid FROM dienstrooster_shift_slot sl
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id WHERE sl.period_id = ? ORDER BY sl.datum, st.start_tijd`
    )
    .all(ids.aios.period) as Array<{ id: string; blok: string | null; eenheid: string }>;
  const wie = new Map<string, string>();
  const los = new Map<string, string>();
  for (const s of slots) {
    if (!wie.has(s.eenheid)) wie.set(s.eenheid, mensen[wie.size % mensen.length]);
    const persoon = wie.get(s.eenheid)!;
    if (!s.blok && !los.has(persoon)) los.set(persoon, s.id);
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
    ).run(uuid(), ids.aios.period, persoon, s.id);
  }
  // As lib/aiosRuilen.ts vraagAiosRuilAan writes it: a single dienst a side.
  if (los.has(mensen[0]) && los.has(mensen[1])) {
    db.prepare(
      `INSERT INTO dienstrooster_aios_ruil (id, period_id, aanvrager_id, respondent_id, aangeboden_json, gevraagd_json, status, aangemaakt_op)
       VALUES (?, ?, ?, ?, ?, ?, 'IN_BEHANDELING', ?)`
    ).run(uuid(), ids.aios.period, mensen[0], mensen[1], JSON.stringify([los.get(mensen[0])]), JSON.stringify([los.get(mensen[1])]), new Date().toISOString());
  }
  ids.aios.link = aiosPersoonlijkeLink(mensen[0], ids.aios.period, getBaseUrl());
});

test.afterAll(() => {
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(snapshot.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

test('every button and text of before is still somewhere', async ({ browser }) => {
  test.setTimeout(600_000);

  // The planner: the beheerder sees everything a planner does and more.
  const planner = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await loginAsBeheerder(planner);
  await planner.goto(`${getBaseUrl()}/planner`);
  await lees(planner, 'planner', 'start');
  await planner.getByRole('button', { name: /Prullenbak/ }).click();
  await planner.getByRole('button', { name: '+ Nieuwe periode' }).or(planner.getByRole('button', { name: /Nieuwe periode/ })).first().click();
  await lees(planner, 'planner', 'start-open');
  // 2.13.0: the account and the beheerder's settings behind one button; a menu that is not there yet is skipped.
  const menu = planner.getByTestId('gebruikersmenu');
  if ((await menu.count()) > 0) {
    await menu.click();
    await lees(planner, 'planner', 'start-menu');
  }
  await planner.goto(`${getBaseUrl()}/planner/accounts`);
  await lees(planner, 'planner', 'accounts');
  const pool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'ACHTERWACHT' ORDER BY rowid LIMIT 1`).get() as { id: string }).id;
  await planner.goto(`${getBaseUrl()}/planner/pool/${pool}/staff`);
  await lees(planner, 'planner', 'personeel');
  await planner.goto(`${getBaseUrl()}/planner/setup/${ids.perioden.concept}`);
  await lees(planner, 'planner', 'wizard');
  for (const [naam, id] of Object.entries(ids.perioden)) await leesPeriode(planner, `achterwacht-${naam}`, id, `planner-${naam}`);
  await planner.goto(`${getBaseUrl()}/planner/period/${ids.perioden.gegenereerd}/fill-gaps`);
  await lees(planner, 'planner', 'lege-diensten');
  await planner.goto(`${getBaseUrl()}/planner/period/${ids.perioden.open}/prior-assignments`);
  await lees(planner, 'planner', 'eerdere-toewijzingen');
  await leesPeriode(planner, 'aios-definitief', ids.aios.period, 'planner-aios');
  await planner.close();

  // The participant of the achterwacht: preferences while open (every step), the roster when definitief.
  const open = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await open.goto(getPersonalLinkUrl(ids.open.token));
  await lees(open, 'deelnemer-open', 'achterwacht-open');
  for (const stap of ['Deeltijd', 'Voorkeuren', 'Bevestigen']) {
    const knop = open.getByRole('button', { name: new RegExp(`${stap}$`) }).first();
    if ((await knop.count()) && (await knop.isEnabled())) {
      await knop.click();
      await lees(open, 'deelnemer-open', `achterwacht-open-${stap.toLowerCase()}`);
    }
  }
  const meldingen = open.getByRole('button', { name: /^Meldingen/ }).first();
  if (await meldingen.count()) {
    await meldingen.click();
    await lees(open, 'deelnemer-open', 'achterwacht-open-meldingen');
  }
  const def = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await def.goto(getPersonalLinkUrl(ids.def.token));
  await lees(def, 'deelnemer-definitief', 'achterwacht-definitief');
  await openSecties(def);
  await lees(def, 'deelnemer-definitief', 'achterwacht-definitief-open');
  // 2.15.0: tabs, one panel at a time: the other tabs read too (Voorkeuren since 2.17.0).
  for (const sleutel of ['ruilen', 'voorkeuren']) {
    const tab = def.getByTestId(`deelnemer-tab-${sleutel}`);
    if ((await tab.count()) === 0) continue;
    await tab.click();
    await lees(def, 'deelnemer-definitief', `achterwacht-definitief-${sleutel}`);
  }

  // The AIOS.
  const aios = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
  await aios.goto(ids.aios.link);
  await lees(aios, 'deelnemer-aios', 'aios-definitief');
  await openSecties(aios);
  await lees(aios, 'deelnemer-aios', 'aios-definitief-open');
  // 2.16.0: tabs, one panel at a time: the other tabs read too.
  for (const sleutel of ['ruilen', 'voorkeuren']) {
    const tab = aios.getByTestId(`aios-tab-${sleutel}`);
    if ((await tab.count()) === 0) continue;
    await tab.click();
    await lees(aios, 'deelnemer-aios', `aios-definitief-${sleutel}`);
  }

  const schrijf = process.env.INDELING_SCHRIJF;
  if (schrijf) {
    const uit = Object.fromEntries(KANTEN.map((k) => [k, {}])) as Record<Kant, Record<string, string[]>>;
    for (const kant of KANTEN) {
      for (const t of [...gevonden[kant].keys()].sort()) uit[kant][t] = [...gevonden[kant].get(t)!].sort();
    }
    fs.writeFileSync(schrijf, JSON.stringify(uit, null, 1) + '\n');
    return;
  }

  const was = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/indeling-behoud.json'), 'utf8')) as Record<Kant, Record<string, string[]>>;
  // What changed on purpose: renamed texts per part, texts moved to another part, texts taken away.
  const bewust = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/indeling-hernoemd.json'), 'utf8')) as {
    hernoemd: Record<Kant, Record<string, string>>;
    verplaatst: string[];
    verwijderd?: Record<Kant, Record<string, string>>;
  };
  const weg = verdwenen(was, gevonden, bewust.hernoemd, bewust.verplaatst, bewust.verwijderd);
  expect(weg, `Verdwenen:\n${weg.join('\n')}`).toEqual([]);
});
