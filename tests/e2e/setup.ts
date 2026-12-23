/**
 * E2E Test Setup Utilities
 *
 * Provides seeded data, authentication tokens, and URL helpers for E2E tests
 */

import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';
import { expect, type Locator, type Page } from '@playwright/test';
import { generateAccessToken, hashToken, hashPassword } from '@/lib/auth';
import { getISOWeek, parseISO } from '@/lib/holidays';
import { verschuifDagen, verschuif } from '../../scripts/demoKalender.mjs';

/**
 * The fixtures were written for January 2027. A period in the past reads
 * "alleen nog bekijken" and a past shift cannot be swapped, so every date
 * moves along with the real date in whole weeks (scripts/demoKalender.mjs).
 */
const DEMO_SHIFT = verschuifDagen();
export function demoDatum(basis: string): string {
  return verschuif(basis, DEMO_SHIFT);
}
/** The ISO year and week a (shifted) date falls in, for the slot columns. */
export function isoJaarWeek(datum: string): [number, number] {
  return getISOWeek(parseISO(datum));
}

interface TestUser {
  id: string;
  codenaam: string;
  token: string;
}

interface TestData {
  period: { id: string; name: string; status: string };
  users: TestUser[];
  slots: Array<{ id: string; datum: string; type: string }>;
  assignments: Array<{ id: string; personId: string; slotId: string }>;
}

/**
 * Create test users and return working personal access link tokens.
 * When periodId is given, each link is scoped to that period (matching how
 * real invitation links are created) so /api/auth/verify-link resolves it
 * directly instead of falling back to auto-detecting an OPEN period.
 */
// Two calls in one millisecond (createTestPeriod, then createTestUsers in the
// same beforeAll) gave the same codenaam and a UNIQUE error: the batch number
// keeps them apart.
let batches = 0;

export function createTestUsers(count: number = 5, periodId?: string): TestUser[] {
  const users: TestUser[] = [];
  const batch = ++batches;

  for (let i = 0; i < count; i++) {
    const id = uuid();
    const codenaam = `E2ETest-${Date.now()}-${batch}-${i}`;
    const token = generateAccessToken();

    db.prepare(`
      INSERT INTO dienstrooster_person (id, codenaam, rol, wachtwoord_hash, aangemaakt_op)
      VALUES (?, ?, 'DEELNEMER', 'hash', datetime('now'))
    `).run(id, codenaam);

    db.prepare(`
      INSERT INTO dienstrooster_person_access_link
        (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(uuid(), id, periodId ?? null, hashToken(token));

    users.push({ id, codenaam, token });
  }

  return users;
}

/**
 * Create a test period with slots and assignments.
 *
 * `status` matters: the planner dashboard only offers "Publish Roster" for a
 * GEGENEREERD period, so publication tests have to start there. Defaults to
 * GEPUBLICEERD, which is what the staff-facing tests need.
 */
export function createTestPeriod(status: string = 'GEPUBLICEERD'): TestData {
  const periodId = uuid();
  const timestamp = Date.now();

  // Get existing pool ID from database
  const pool = db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'ACHTERWACHT' ORDER BY rowid LIMIT 1`).get() as any;
  if (!pool) {
    throw new Error('No pool found in database. Run npm run seed first.');
  }

  // Create period
  // A published period is definitief (swapping needs that, 0.102.0): the planner's publication tests start from GEGENEREERD.
  db.prepare(`
    INSERT INTO dienstrooster_schedule_period (
      id, pool_id, naam, status, start_datum, eind_datum, deadline, definitief_op, aangemaakt_op
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(periodId, pool.id, `E2E-Period-${timestamp}`, status,
    demoDatum('2027-01-04'), demoDatum('2027-02-21'), demoDatum('2026-12-31T23:59:59Z'), status === 'GEPUBLICEERD' ? new Date().toISOString() : null);

  // Create test users
  const users = createTestUsers(5, periodId);

  // Put them in the pool: anything scoped to pool membership (the planner
  // dashboard's progress list, band compliance in publication-check) skips
  // people who aren't members, which would make those views silently empty.
  for (const user of users) {
    db.prepare(`
      INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot)
      VALUES (?, ?, ?, '2020-01-01', '2030-12-31')
    `).run(uuid(), user.id, pool.id);
  }

  // Get shift type IDs
  const shiftTypes = db.prepare(`SELECT id, teller FROM dienstrooster_shift_type WHERE pool_id = ?`).all(pool.id) as Array<{ id: string; teller: string }>;
  const eveningShiftType = shiftTypes.find(s => s.teller === 'AVOND') || shiftTypes[0];
  const weekendShiftType = shiftTypes.find(s => s.teller === 'WEEKEND') || shiftTypes[1];

  // Create slots: one per ISO week, Monday of weeks 1 through 7 of 2027.
  //
  // One slot per week, not seven in a single week. Assignments below are
  // round-robin over five people, so seven same-week slots gave two of them
  // two shifts in the same ISO week - which the window rule correctly flags,
  // and which no solver would ever produce. That turned every fixture into a
  // roster with a standing rule violation in it, and the publication dialog
  // rightly refused to call it ready.
  const WEEK_MONDAYS = [
    demoDatum('2027-01-04'), demoDatum('2027-01-11'), demoDatum('2027-01-18'), demoDatum('2027-01-25'),
    demoDatum('2027-02-01'), demoDatum('2027-02-08'), demoDatum('2027-02-15'),
  ];
  const slots: Array<{ id: string; datum: string; type: string }> = [];
  for (let i = 0; i < WEEK_MONDAYS.length; i++) {
    const slotId = uuid();
    const datum = WEEK_MONDAYS[i];
    const shiftTypeId = i % 3 === 0 ? weekendShiftType.id : eveningShiftType.id;

    db.prepare(`
      INSERT INTO dienstrooster_shift_slot (
        id, period_id, datum, iso_jaar, iso_week, shift_type_id
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(slotId, periodId, datum, ...isoJaarWeek(datum), shiftTypeId);

    slots.push({ id: slotId, datum, type: i % 3 === 0 ? 'WEEKEND' : 'AVOND' });
  }

  // Create assignments
  const assignments: Array<{ id: string; personId: string; slotId: string }> = [];
  for (let i = 0; i < slots.length; i++) {
    const assignmentId = uuid();
    const personId = users[i % users.length].id;
    const slotId = slots[i].id;

    db.prepare(`
      INSERT INTO dienstrooster_assignment (
        id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op
      ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(assignmentId, periodId, personId, slotId, 'SOLVER', 1);

    assignments.push({ id: assignmentId, personId, slotId });
  }

  return {
    period: { id: periodId, name: `E2E-Period-${timestamp}`, status },
    users,
    slots,
    assignments
  };
}

/**
 * Get base URL for E2E tests
 */
export function getBaseUrl(): string {
  // Includes the app's sub-folder when it was built with one (lib/basePath.ts).
  return process.env.APP_URL || process.env.E2E_BASE_URL || 'http://localhost:3000';
}

/**
 * Log in as the seeded planner account (see scripts/seed.ts) so the page's
 * browser context carries a valid staff session cookie. Planner pages are
 * protected by middleware.ts and their data comes from routes gated by
 * requirePlannerAccess, so tests that visit /planner/* must call this first.
 */
export async function loginAsPlanner(page: Page): Promise<void> {
  await loginAsStaff(page, process.env.E2E_PLANNER_CODENAAM || 'planner');
}

/** The seeded beheerder 'admin' (ADMIN, the same seed password; scripts/seed.ts addAdminIfNone). */
export async function loginAsBeheerder(page: Page): Promise<void> {
  await loginAsStaff(page, process.env.E2E_BEHEERDER_CODENAAM || 'admin');
}

async function loginAsStaff(page: Page, codenaam: string): Promise<void> {
  // Must match DEFAULT_TEST_PASSWORD in lib/seedPassword.ts, which planner is
  // seeded with directly.
  const password = process.env.E2E_PLANNER_PASSWORD || 'Password123!';

  // Fallback only - planner is normally already seeded with the password
  // above (scripts/seed.ts). This just covers a database that predates
  // that (wachtwoord_hash still NULL), writing the hash straight into the
  // DB rather than calling the first-run-setup API, which keeps this fast
  // and skips the setup UI entirely - that flow gets its own coverage in
  // scripts/full-check.mjs.
  const existing = db
    .prepare(`SELECT wachtwoord_hash FROM dienstrooster_person WHERE codenaam = ?`)
    .get(codenaam) as { wachtwoord_hash: string | null } | undefined;
  if (existing && existing.wachtwoord_hash === null) {
    const hash = await hashPassword(password);
    db.prepare(`UPDATE dienstrooster_person SET wachtwoord_hash = ? WHERE codenaam = ?`).run(hash, codenaam);
  }

  const res = await page.request.post(`${getBaseUrl()}/api/auth/staff-login`, {
    data: { codenaam, password },
  });

  if (!res.ok()) {
    throw new Error(
      `E2E staff login failed (${res.status()}): run npm run seed, or set E2E_PLANNER_CODENAAM/E2E_PLANNER_PASSWORD`
    );
  }
}

/**
 * Opens one section of a period page, of either dienst, as a planner does since 2.0.0: the item in the list
 * on the left, or in the menu behind the button in the blue bar on a narrow screen. Returns the section
 * that is then on screen. A title is matched at the start of the item, so "Dienstrooster" finds
 * "Dienstrooster (automatisch ingevuld)".
 */
/**
 * The account and the beheerder's settings on the start page are behind one button since 2.13.0
 * (components/GebruikersMenu.tsx): opens it, unless it is open already.
 */
export async function openGebruikersmenu(page: Page): Promise<void> {
  const knop = page.getByTestId('gebruikersmenu');
  if ((await knop.getAttribute('aria-expanded')) !== 'true') await knop.click();
  await expect(knop).toHaveAttribute('aria-expanded', 'true');
}

export async function openOnderdeel(page: Page, titel: string | RegExp): Promise<Locator> {
  const patroon = typeof titel === 'string' ? new RegExp(`^${titel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : titel;
  const lijst = page.locator('nav[aria-label="Onderdelen van de periode"]:visible');
  const menu = page.getByTestId('onderdelen-menu');
  // The list, or the menu below 1100 px: whichever this screen has.
  await expect(lijst.or(menu.locator('visible=true')).first()).toBeVisible();
  if ((await lijst.count()) === 0) await menu.click();
  const item = lijst.getByRole('link').filter({ has: page.locator('span.block.font-medium', { hasText: patroon }) }).first();
  await item.click();
  const sectie = huidigOnderdeel(page);
  await expect(sectie.getByRole('heading', { level: 2 }).first()).toHaveText(patroon);
  return sectie;
}

/** The titles in the list of sections of a period page, in order (the menu below 1100 px is opened and closed for it). */
export async function onderdelenInLijst(page: Page): Promise<string[]> {
  const lijst = page.locator('nav[aria-label="Onderdelen van de periode"]:visible');
  const menu = page.getByTestId('onderdelen-menu');
  await expect(lijst.or(menu.locator('visible=true')).first()).toBeVisible();
  const viaMenu = (await lijst.count()) === 0;
  if (viaMenu) await menu.click();
  const titels = (await lijst.locator('a span.block.font-medium').allInnerTexts()).map((t) => t.trim());
  if (viaMenu) await page.keyboard.press('Escape');
  return titels;
}

/** The section on screen in a period page (both diensten). */
export function huidigOnderdeel(page: Page): Locator {
  return page.locator('[data-testid^="onderdeel-"], [data-onderdeel]').filter({ has: page.getByRole('heading', { level: 2 }) }).first();
}

/** One section of the AIOS period page (since 2.0.0 through the list; openOnderdeel). */
export async function openAiosSectie(page: Page, titel: string): Promise<void> {
  await openOnderdeel(page, new RegExp(`^${titel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
}

/**
 * Opens the section "Dienstrooster (...)": the brackets say how the roster stands (nog niet gegenereerd,
 * automatisch ingevuld, handmatig aangepast, gepubliceerd), which a test should not have to know to open it.
 */
export async function openDienstrooster(page: Page): Promise<void> {
  await openOnderdeel(page, /^Dienstrooster( \(|$)/);
}

/**
 * The participant's page once it has loaded. A published roster puts both diensten's pages in tabs, one
 * shown at a time (the achterwacht's since 2.15.0, the AIOS's since 2.16.0; foldable sections before): a
 * test chooses one (`kiesDeelnemerTab`, `kiesAiosTab`); the first, Jouw rooster, is chosen when the page
 * comes up.
 */
export async function openSecties(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}

/** A tab of the AIOS participant's published page (2.16.0): 'rooster', 'ruilen' or 'voorkeuren'. */
export async function kiesAiosTab(page: Page, sleutel: 'rooster' | 'ruilen' | 'voorkeuren'): Promise<void> {
  await page.waitForLoadState('networkidle');
  const tab = page.getByTestId(`aios-tab-${sleutel}`);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(`aios-sectie-${sleutel}`)).toBeVisible();
}

/**
 * Get personal link URL for a user
 */
export function getPersonalLinkUrl(token: string): string {
  return `${getBaseUrl()}/person/${token}`;
}

/**
 * Clean up test data
 */
export function cleanupTestData(periodId: string, userIds: string[]): void {
  // Delete all Phase 3 related data
  db.prepare('DELETE FROM dienstrooster_swap_request WHERE periode_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_notification WHERE periode_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_assignment_edit WHERE periode_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(periodId);
  // A test that picks a level in the preferences calendar leaves an
  // availability row (and marks the submission started) - both point at
  // this period's slots/row and would block deleting them.
  db.prepare(
    'DELETE FROM dienstrooster_availability WHERE slot_id IN (SELECT id FROM dienstrooster_shift_slot WHERE period_id = ?)'
  ).run(periodId);
  db.prepare('DELETE FROM dienstrooster_submission WHERE schedule_period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_pending_undo WHERE scope_id = ?').run(periodId);
  // A dienst taken over (2.30.0): what was booked for it, then the row itself.
  db.prepare('DELETE FROM dienstrooster_ledger_entry WHERE overname_id IN (SELECT id FROM dienstrooster_overname WHERE period_id = ?)').run(periodId);
  db.prepare('DELETE FROM dienstrooster_overname WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_shift_slot WHERE period_id = ?').run(periodId);
  // An invitations/reminders export issues links for everyone in the pool,
  // not just the fixture's users, and each one points at this period.
  db.prepare('DELETE FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').run(periodId);
  // A reminder sent from the export dialog is logged per person and period.
  db.prepare('DELETE FROM dienstrooster_notification_log WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_reminder_run WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_period_fellow WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_mail_queue WHERE period_id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_verzending WHERE period_id = ?').run(periodId);

  // Delete test users (access links and audit log entries first - approving
  // or rejecting a swap writes an audit_log row with actor_id = the acting
  // user, which would otherwise block the person delete below)
  for (const userId of userIds) {
    db.prepare('DELETE FROM dienstrooster_person_access_link WHERE person_id = ?').run(userId);
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(userId);
    db.prepare('DELETE FROM dienstrooster_ledger_entry WHERE person_id = ?').run(userId);
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(userId);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(userId);
  }

  db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(periodId);
}

/**
 * The list of swap requests on a participant's page of the achterwacht: the tab "Ruilverzoeken bekijken"
 * (2.15.0; a foldable section from 2.11.0, until then "Ruilen", with a button inside to show the list).
 */
export async function toonRuilverzoeken(page: Page): Promise<void> {
  await kiesDeelnemerTab(page, 'ruilen');
  await expect(page.getByTestId('swap-verzonden')).toBeVisible();
}

/** A tab of the achterwacht participant's published page (2.15.0; Voorkeuren since 2.17.0). */
export async function kiesDeelnemerTab(page: Page, sleutel: 'rooster' | 'ruilen' | 'voorkeuren'): Promise<void> {
  await page.waitForLoadState('networkidle');
  const tab = page.getByTestId(`deelnemer-tab-${sleutel}`);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(`deelnemer-sectie-${sleutel}`)).toBeVisible();
}

/**
 * "Dienst ruilen" behind a dienst in Jouw rooster (2.11.0): the dienst of that date, or the first one with
 * the button that works (a past dienst has it grey, 2.12.0). The dialog opens with that dienst offered.
 */
export async function openRuilvenster(page: Page, datum?: string): Promise<void> {
  // The swap buttons are on the achterwacht's Jouw rooster tab (2.15.0).
  if ((await page.getByTestId('deelnemer-tab-rooster').count()) > 0) await kiesDeelnemerTab(page, 'rooster');
  if ((await page.getByTestId('aios-tab-rooster').count()) > 0) await kiesAiosTab(page, 'rooster');
  const knoppen = datum
    ? page.locator(`li[data-datum="${datum}"]`).getByRole('button', { name: /^Dienst ruilen/, disabled: false })
    : page.getByRole('button', { name: /^Dienst ruilen/, disabled: false });
  await knoppen.first().click();
  await expect(page.getByRole('dialog', { name: 'Ruilverzoek indienen' })).toBeVisible();
}
