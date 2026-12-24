import { test, expect } from '@playwright/test';
import { createTestPeriod, getBaseUrl, cleanupTestData, loginAsPlanner, openSecties, openOnderdeel } from './setup';
import { db } from '@/db/client';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { localIsoDate } from '@/lib/localDate';

/**
 * Roster publication, end to end through the real UI.
 *
 * Every assertion here runs unconditionally. The previous version wrapped
 * each one in `if (await locator.isVisible(...))`, so when an element was
 * missing the body was skipped and the test passed having checked nothing -
 * and the elements were in fact always missing, because the fixture created
 * an already-GEPUBLICEERD period while the tests looked for the "Publish
 * Roster" button that only a GEGENEREERD period shows. They also targeted
 * markup that does not exist (a "Roster Publication" heading, a
 * validation-checks test id, a "Confirm" button).
 *
 * Tests run in declaration order within a describe, and publishing is a
 * one-way transition, so the ordering below is deliberate: everything that
 * needs GEGENEREERD comes before the publish, and the published-state
 * checks come after.
 */

test.describe('Roster Publication Workflow - E2E', () => {
  let testData: ReturnType<typeof createTestPeriod>;

  test.describe.configure({ mode: 'serial' });

  test.beforeAll(() => {
    testData = createTestPeriod('GEGENEREERD');
  });

  test.afterAll(() => {
    cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
  });

  test.beforeEach(async ({ page }) => {
    await loginAsPlanner(page);
  });

  const gotoPlanner = async (page: import('@playwright/test').Page) => {
    await page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}`);
    // The period's header and its buttons are in the section "Periode" (1.12.0).
    await openOnderdeel(page, 'Periode');
    await page.waitForLoadState('networkidle');
  };

  test('planner sees the publish button for a generated period', async ({ page }) => {
    await gotoPlanner(page);

    const publishButton = page.getByRole('button', { name: '✅ Voorlopig publiceren' });
    await expect(publishButton).toBeVisible();
    await expect(publishButton).toBeEnabled();
  });

  test('publication dialog reports the roster is ready and lists its checks', async ({ page }) => {
    await gotoPlanner(page);
    await page.getByRole('button', { name: '✅ Voorlopig publiceren' }).click();

    const dialogHeading = page.getByRole('heading', { name: 'Rooster voorlopig publiceren' });
    await expect(dialogHeading).toBeVisible();

    // The fixture is a complete roster: 7 slots, 7 assignments, no blocks.
    await expect(page.getByText('Klaar om te publiceren')).toBeVisible();

    // Coverage tiles must report the real counts, not placeholders. Scope to
    // the tile's own container: a bare getByText('Diensten ingevuld') also
    // matches the "Alle diensten ingevuld" check label further down.
    const tile = (label: string) =>
      page.locator('div.text-center', { has: page.getByText(label, { exact: true }) });

    await expect(tile('Diensten ingevuld')).toContainText('7');
    await expect(tile('Diensten totaal')).toContainText('7');

    // All four validation checks are listed, and none is marked failed.
    // Substring, not exact: each label's text node starts with its own
    // status glyph, e.g. "✓Alle diensten ingevuld".
    await expect(page.getByText('Alle diensten ingevuld')).toBeVisible();
    await expect(page.getByText('Geen overtredingen van blokkades')).toBeVisible();
    await expect(page.getByText('Geen overtredingen van het venster')).toBeVisible();
    await expect(page.getByText('Binnen bereik')).toBeVisible();
    await expect(page.getByText('✗', { exact: true })).toHaveCount(0);
  });

  test('publish is blocked while the roster still has an unfilled slot', async ({ page }) => {
    // Free one slot, so publication-check must fail on coverage.
    const removed = db
      .prepare(
        `SELECT id, person_id, slot_id FROM dienstrooster_assignment
         WHERE schedule_version_id = ? LIMIT 1`
      )
      .get(testData.period.id) as { id: string; person_id: string; slot_id: string };
    db.prepare('DELETE FROM dienstrooster_assignment WHERE id = ?').run(removed.id);

    try {
      await gotoPlanner(page);
      await page.getByRole('button', { name: '✅ Voorlopig publiceren' }).click();

      await expect(page.getByText('Problemen gevonden')).toBeVisible();
      await expect(page.getByText(/6 van 7 ingevuld/)).toBeVisible();
      await expect(page.getByRole('button', { name: /^Voorlopig publiceren/ })).toBeDisabled();

      // The disabled button is convenience only - the API has to refuse it
      // too, or a direct POST publishes an incomplete roster and notifies
      // every member that it is final.
      const res = await page.request.post(
        `${getBaseUrl()}/api/planner/period/${testData.period.id}/publish`
      );
      expect(res.status()).toBe(400);
      expect(String((await res.json()).error)).toMatch(/nog niet klaar om te publiceren/i);

      const stillGenerated = db
        .prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ?')
        .get(testData.period.id) as { status: string };
      expect(stillGenerated.status).toBe('GEGENEREERD');
    } finally {
      db.prepare(
        `INSERT INTO dienstrooster_assignment
           (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
      ).run(removed.id, testData.period.id, removed.person_id, removed.slot_id);
    }
  });

  test('publishing flips the period and notifies every pool member', async ({ page }) => {
    const notifiedBefore = (
      db
        .prepare('SELECT COUNT(*) as c FROM dienstrooster_notification WHERE periode_id = ?')
        .get(testData.period.id) as { c: number }
    ).c;

    await gotoPlanner(page);
    await page.getByRole('button', { name: '✅ Voorlopig publiceren' }).click();

    // 2.9.0: not before the date for definitief is filled in, the deadline for remarks in the mail.
    const publishNow = page.getByRole('button', { name: /^Voorlopig publiceren/ });
    await expect(publishNow).toBeDisabled();
    await page.getByLabel('Datum waarop je het rooster definitief maakt').fill(isoNaarInvoer(localIsoDate()));
    await expect(publishNow).toBeEnabled();
    await publishNow.click();

    // The dialog stays open on its outcome; closing it, BOTH the dashboard's
    // status line and the page's own header badge reflect the new state -
    // they hold separate copies of the period, so a stale badge after
    // publishing is a real regression. Regex, not an exact string: the
    // badge carries a nested span with the publication timestamp.
    await expect(page.getByText('Het rooster is voorlopig gepubliceerd.')).toBeVisible({ timeout: 10000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
    await expect(page.getByText(/📝 Status: Voorlopig gepubliceerd/)).toBeVisible();
    // The dashboard's own copy is the status in the blue bar since 1.12.0.
    await expect(page.getByTestId('kop-periode')).toContainText('Voorlopig gepubliceerd');

    const period = db
      .prepare(
        'SELECT status, gepubliceerd_op, gepubliceerd_door_person_id FROM dienstrooster_schedule_period WHERE id = ?'
      )
      .get(testData.period.id) as {
      status: string;
      gepubliceerd_op: string | null;
      gepubliceerd_door_person_id: string | null;
    };

    expect(period.status).toBe('GEPUBLICEERD');
    expect(period.gepubliceerd_op).toBeTruthy();
    expect(period.gepubliceerd_door_person_id).toBeTruthy();

    const notifiedAfter = (
      db
        .prepare('SELECT COUNT(*) as c FROM dienstrooster_notification WHERE periode_id = ?')
        .get(testData.period.id) as { c: number }
    ).c;
    expect(notifiedAfter).toBeGreaterThan(notifiedBefore);
  });

  test('the publish button is gone once the period is published', async ({ page }) => {
    await gotoPlanner(page);

    await expect(page.getByTestId('kop-periode')).toContainText('Voorlopig gepubliceerd');
    await expect(page.getByRole('button', { name: '✅ Voorlopig publiceren' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '🔏 Definitief maken' })).toBeVisible();
    // 2.10.0: a voorlopig roster goes nowhere outside the app, so no button to the roosterbureau yet.
    const downloads = await openOnderdeel(page, 'Downloads');
    await expect(downloads.getByRole('link', { name: '📅 Rooster downloaden (Excel)' })).toBeVisible();
    await openOnderdeel(page, 'Versturen');
    await expect(page.getByTestId('roosterbureau-versturen')).toHaveCount(0);
  });

  test('making the roster definitief warns about the mail and is a one-time step', async ({ page }) => {
    await gotoPlanner(page);
    await page.getByRole('button', { name: '🔏 Definitief maken' }).click();
    await expect(page.getByRole('heading', { name: 'Rooster definitief maken' })).toBeVisible();
    await expect(page.getByTestId('mail-waarschuwing')).toBeVisible();

    await page.getByRole('button', { name: /^Definitief maken/ }).click();
    await expect(page.getByText('Het rooster is definitief.')).toBeVisible({ timeout: 10000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();

    await expect(page.getByTestId('kop-periode')).toContainText('Definitief');
    await expect(page.getByRole('button', { name: '🔏 Definitief maken' })).toHaveCount(0);
    const row = db
      .prepare('SELECT definitief_op FROM dienstrooster_schedule_period WHERE id = ?')
      .get(testData.period.id) as { definitief_op: string | null };
    expect(row.definitief_op).toBeTruthy();

    // 2.10.0: once definitief the roster can go to the roosterbureau again, after a yes.
    await openOnderdeel(page, 'Versturen');
    const roosterbureau = page.getByTestId('roosterbureau-versturen');
    await roosterbureau.getByRole('button', { name: '📨 Naar het roosterbureau sturen' }).click();
    await expect(roosterbureau.getByText('De deelnemers krijgen niets.', { exact: false })).toBeVisible();
    await roosterbureau.getByRole('button', { name: 'Ja, versturen' }).click();
    await expect(roosterbureau.locator('[role=status], [role=alert]')).toContainText('roosterbureau');
  });

  test('republishing a published period is refused by the API', async ({ page }) => {
    const res = await page.request.post(
      `${getBaseUrl()}/api/planner/period/${testData.period.id}/publish`
    );

    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(String(body.error)).toMatch(/status "gepubliceerd"/);
  });

  test('staff see their own shifts on a published roster', async ({ browser }) => {
    // users[0] holds two of the fixture's assignments.
    const user = testData.users[0];
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(`${getBaseUrl()}/person/${user.token}`);
      await page.waitForLoadState('networkidle');

      // Tabs (2.15.0): the roster chosen from the start (2.1.0, R2-02), the swapping next to it.
      for (const [id, titel, gekozen] of [['rooster', 'Jouw rooster', 'true'], ['ruilen', 'Ruilverzoeken bekijken', 'false']]) {
        await expect(page.getByRole('tab', { name: new RegExp(`^${titel}`) })).toHaveAttribute('aria-selected', gekozen);
        await expect(page.getByTestId(`deelnemer-sectie-${id}`)).toBeVisible({ visible: gekozen === 'true' });
      }

      const expected = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM dienstrooster_assignment WHERE schedule_version_id = ? AND person_id = ?'
          )
          .get(testData.period.id, user.id) as { c: number }
      ).c;
      expect(expected).toBeGreaterThan(0);

      // Balance summary is rendered in words, never as a raw signed number
      // or a [min,max] pair (CLAUDE.md) - "2 of 3 avonddiensten", "hoogstens 1 feestdagdienst" (2.1.0: the range,
      // as the planner sees it; "ongeveer 3" read as a shortfall next to the 2 someone got).
      await expect(page.getByText('Overzicht saldo')).toBeVisible();
      await expect(
        page.getByText(/Je streefbereik is (\d+ (of|tot en met) \d+ \w+diensten|hoogstens \d+ \w+dienst(en)?|\d+ \w+dienst(en)?)\.|Je hoeft deze periode geen \w+diensten te doen\./).first()
      ).toBeVisible();
      await expect(page.getByText(/streefaantal is ongeveer/)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('staff receive a publication notification', async ({ browser }) => {
    const user = testData.users[1];
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(`${getBaseUrl()}/person/${user.token}`);
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      const stored = db
        .prepare(
          `SELECT onderwerp FROM dienstrooster_notification
           WHERE periode_id = ? AND person_id = ?`
        )
        .all(testData.period.id, user.id) as Array<{ onderwerp: string }>;
      expect(stored.length).toBeGreaterThan(0);

      await page.getByRole('button', { name: '🔔 Meldingen' }).click();
      await expect(page.getByText(stored[0].onderwerp).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
  // Audit 1.2.2: "Publicatie intrekken" promised every participant a melding, but the Meldingen
  // button and panel were only there while the roster was published, so nobody could read it; and
  // the page then said both "wijzigen kan niet meer" and "Wijzigingen die je nu opslaat, worden
  // bewaard". Runs last: it takes the publication back.
  test('after Publicatie intrekken the participant can read the melding, under one honest banner', async ({ page, browser }) => {
    await gotoPlanner(page);
    await page.getByRole('button', { name: '↩️ Publicatie intrekken' }).click();
    const dialoog = page.getByRole('dialog', { name: 'Publicatie intrekken' });
    // 2.8.0: says why no mail goes (components/mailsEnLinks.test.ts).
    await expect(dialoog).toContainText('Er ging geen mail met het rooster rond, dus de deelnemers krijgen nu ook geen mail.');
    await dialoog.getByRole('button', { name: 'Ja, publicatie intrekken' }).click();
    // The status reads in the header and in the period's own block.
    await expect(page.getByText(/Status: Gegenereerd/).first()).toBeVisible();

    const context = await browser.newContext();
    const deelnemer = await context.newPage();
    try {
      await deelnemer.goto(`${getBaseUrl()}/person/${testData.users[1].token}`);
      await deelnemer.waitForLoadState('networkidle');
      await expect(deelnemer.getByTestId('rooster-nog-niet-gepubliceerd')).toContainText('nog niet gepubliceerd');
      // One banner: not also "De planner heeft deze periode gesloten" (audit 1.3.0).
      await expect(deelnemer.getByText(/De planner heeft deze periode gesloten/)).toHaveCount(0);
      await expect(deelnemer.getByText(/Wijzigingen die je nu opslaat/)).toHaveCount(0);
      await deelnemer.getByRole('button', { name: '🔔 Meldingen' }).click();
      await expect(deelnemer.getByText(/het (voorlopige|definitieve) rooster is ingetrokken/).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
