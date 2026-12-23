import { test, expect } from '@playwright/test';
import { createTestPeriod, getPersonalLinkUrl, getBaseUrl, cleanupTestData, openSecties, toonRuilverzoeken, openRuilvenster, kiesDeelnemerTab } from './setup';
import { db } from '@/db/client';
import { v4 as uuid } from 'uuid';

/**
 * Shift swaps, end to end through the real UI.
 *
 * Rewritten to assert unconditionally. The previous version guarded every
 * step with `if (await locator.isVisible(...))` and looked for text the app
 * never renders - "Swap request created", "Swap approved", "Pending
 * Approval" - so the bodies were skipped and the tests passed having
 * checked nothing.
 *
 * The assertions that matter are about state, not chrome: a swap must
 * actually move the two assignments between the two people.
 */

test.describe('Swap Request Workflow - E2E', () => {
  let testData: ReturnType<typeof createTestPeriod>;

  test.describe.configure({ mode: 'serial' });

  test.beforeAll(() => {
    testData = createTestPeriod();
  });

  test.afterAll(() => {
    cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
  });

  const swapsFor = (personId: string) =>
    db
      .prepare(
        `SELECT id, status, aanvrager_person_id, respondent_person_id,
                aangeboden_slot_id, gevraagde_slot_id
         FROM dienstrooster_swap_request
         WHERE periode_id = ? AND (aanvrager_person_id = ? OR respondent_person_id = ?)`
      )
      .all(testData.period.id, personId, personId) as Array<{
      id: string;
      status: string;
      aanvrager_person_id: string;
      respondent_person_id: string;
      aangeboden_slot_id: string;
      gevraagde_slot_id: string;
    }>;

  /** Slot ids whose *current* holder matches the predicate. */
  const currentSlotsOf = (pred: (personId: string) => boolean) =>
    (
      db
        .prepare(
          'SELECT slot_id, person_id FROM dienstrooster_assignment WHERE schedule_version_id = ?'
        )
        .all(testData.period.id) as Array<{ slot_id: string; person_id: string }>
    )
      .filter((r) => pred(r.person_id))
      .map((r) => r.slot_id);

  /**
   * Two shifts a swap is actually allowed to trade, as the roster stands now.
   *
   * Picking fixture rows by index does not work for this. A swap may only
   * trade like for like (an avonddienst for an avonddienst), and it may not
   * leave either person with two shifts too close together - and which
   * counter a given index lands on, like who holds what after the earlier
   * tests in this file have run, is not something an index knows. So: ask
   * the database, and only consider people holding exactly one shift, for
   * whom a trade cannot put two shifts near each other whatever the window
   * happens to be.
   */
  const sameCounterPair = () => {
    const rows = db
      .prepare(
        `SELECT a.person_id, a.slot_id, st.teller
         FROM dienstrooster_assignment a
         JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE a.schedule_version_id = ?`
      )
      .all(testData.period.id) as Array<{ person_id: string; slot_id: string; teller: string }>;

    const shiftsPerPerson = new Map<string, number>();
    for (const row of rows) {
      shiftsPerPerson.set(row.person_id, (shiftsPerPerson.get(row.person_id) ?? 0) + 1);
    }
    const singles = rows.filter((r) => shiftsPerPerson.get(r.person_id) === 1);

    for (const first of singles) {
      const second = singles.find(
        (r) => r.teller === first.teller && r.person_id !== first.person_id
      );
      if (second) {
        return {
          requester: testData.users.find((u) => u.id === first.person_id)!,
          requesterSlot: first.slot_id,
          respondent: testData.users.find((u) => u.id === second.person_id)!,
          respondentSlot: second.slot_id,
        };
      }
    }
    throw new Error('fixture holds no swappable pair: two single-shift holders on the same counter');
  };

  const ownerOfSlot = (slotId: string) =>
    (
      db
        .prepare(
          'SELECT person_id FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?'
        )
        .get(testData.period.id, slotId) as { person_id: string } | undefined
    )?.person_id;

  test('a staff member can create a swap request', async ({ browser }) => {
    const requester = testData.users[0];
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(requester.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      // Open the list of own swap requests first - with it already open,
      // a new request used to appear only after reloading the page.
      await toonRuilverzoeken(page);

      await openRuilvenster(page);
      await expect(page.getByRole('heading', { name: 'Ruilverzoek indienen' })).toBeVisible();

      // Offer one of my own shifts, ask for one of someone else's.
      const offered = page.locator('select[name="offered-slot"]');
      const requested = page.locator('select[name="requested-slot"]');
      await expect(offered).toBeVisible();

      // Offered first, then requested. The second list is disabled until a
      // shift is offered and only then filled with the shifts of the same
      // counter someone else holds ("Kies eerst een dienst die je aanbiedt"),
      // so reading its options up front picks up the placeholder and the
      // real options replace it mid-click.
      const offeredValue = await offered.locator('option').nth(1).getAttribute('value');
      expect(offeredValue).toBeTruthy();
      await offered.selectOption(offeredValue!);

      await expect(requested).toBeEnabled();
      // Grouped by how the colleague stands towards the offered day; a
      // swap the window rule would refuse is listed but disabled.
      const requestedOption = requested.locator('option[value]:not([value=""]):not([disabled])').first();
      await expect(requestedOption).toHaveCount(1);
      const requestedValue = await requestedOption.getAttribute('value');
      expect(requestedValue).toBeTruthy();
      // The same shifts in the same groups, without who they belong to (2.27.0).
      const anderen = testData.users.filter((u) => u.id !== requester.id).map((u) => u.codenaam);
      const opties = (await requested.locator('option:not([value=""])').allTextContents()).join(' ');
      expect(opties).toMatch(/\d{2}-\d{2}-\d{4} - /);
      expect(anderen.filter((naam) => opties.includes(naam))).toEqual([]);
      await requested.selectOption(requestedValue!);
      await expect(page.getByTestId('zonder-namen')).toContainText('Je ziet geen namen');
      const venster = await page.getByRole('dialog', { name: 'Ruilverzoek indienen' }).innerText();
      expect(venster).toContain('Voorbeeld van de ruil');
      expect(anderen.filter((naam) => venster.includes(naam))).toEqual([]);
      await page.fill('textarea[name="notes"]', 'Family event that weekend');

      await page.getByRole('button', { name: 'Verzoek versturen' }).click();

      // The dialog closes on success; the request must exist and be pending.
      await expect(page.getByRole('heading', { name: 'Ruilverzoek indienen' })).toBeHidden({
        timeout: 10000,
      });

      const swaps = swapsFor(requester.id);
      expect(swaps.length).toBeGreaterThan(0);
      expect(swaps[0].status).toBe('PENDING');
      expect(swaps[0].aangeboden_slot_id).toBe(offeredValue);
      expect(swaps[0].gevraagde_slot_id).toBe(requestedValue);

      // ...and it shows up in the list straight away, on its tab, without a reload (2.15.0: the list
      // stays mounted behind the tab Jouw rooster).
      await kiesDeelnemerTab(page, 'ruilen');
      await expect(page.getByText('Family event that weekend')).toBeVisible({ timeout: 5000 });
      await expect(page.getByTestId('swap-verzonden')).toContainText('Jij → een collega');
    } finally {
      await context.close();
    }
  });

  test('the respondent sees the pending request in their swap panel', async ({ browser }) => {
    const pending = db
      .prepare(
        `SELECT respondent_person_id FROM dienstrooster_swap_request
         WHERE periode_id = ? AND status = 'PENDING' LIMIT 1`
      )
      .get(testData.period.id) as { respondent_person_id: string };
    expect(pending).toBeTruthy();

    const respondent = testData.users.find((u) => u.id === pending.respondent_person_id)!;
    expect(respondent).toBeTruthy();

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(respondent.token));
      // Before anything is opened the tab of Ruilverzoeken bekijken says a request waits (1.5.0; a tab since 2.15.0), in words.
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId('deelnemer-tab-ruilen')).toContainText(/\d+ verzoek(en)? wacht(en)? op je antwoord/);
      await kiesDeelnemerTab(page, 'ruilen');
      // And the list is there once the tab is chosen: no button inside to find first (2.11.0).
      await expect(page.getByTestId('swap-ontvangen')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Ruilverzoeken verbergen' })).toHaveCount(0);

      const pendingRow = page.locator('[data-status="PENDING"]');
      await expect(pendingRow.first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Goedkeuren' }).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('the requester reminds the colleague: only after the yes, and the page shows when it went', async ({ browser }) => {
    const pending = db
      .prepare(
        `SELECT id, aanvrager_person_id FROM dienstrooster_swap_request
         WHERE periode_id = ? AND status = 'PENDING' LIMIT 1`
      )
      .get(testData.period.id) as { id: string; aanvrager_person_id: string };
    expect(pending).toBeTruthy();
    const requester = testData.users.find((u) => u.id === pending.aanvrager_person_id)!;
    const laatste = () =>
      (db.prepare('SELECT laatste_herinnering_op AS op FROM dienstrooster_swap_request WHERE id = ?').get(pending.id) as { op: string | null }).op;

    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(getPersonalLinkUrl(requester.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');
      await toonRuilverzoeken(page);
      const herinnering = page.getByTestId('swap-verzonden').getByTestId('ruil-herinnering').first();
      await expect(herinnering).toContainText('Er is nog geen herinnering gestuurd.');
      await herinnering.getByRole('button', { name: 'Herinnering sturen' }).click();
      await expect(herinnering.getByRole('alertdialog')).toContainText('Weet je zeker dat je een herinnering wilt sturen');
      // Cancelling sends nothing.
      await herinnering.getByRole('button', { name: 'Annuleren' }).click();
      expect(laatste()).toBeNull();
      await herinnering.getByRole('button', { name: 'Herinnering sturen' }).click();
      await herinnering.getByRole('button', { name: 'Ja, stuur herinnering' }).click();
      await expect(herinnering).toContainText('Laatste herinnering:');
      expect(laatste()).not.toBeNull();
      // Not again within 24 hours.
      await expect(herinnering.getByRole('button', { name: 'Herinnering sturen' })).toBeDisabled();
    } finally {
      db.prepare('UPDATE dienstrooster_swap_request SET laatste_herinnering_op = NULL, laatste_herinnering_door = NULL WHERE id = ?').run(pending.id);
      await context.close();
    }
  });

  test('approving a swap actually exchanges the two shifts', async ({ browser }) => {
    const swap = db
      .prepare(
        `SELECT id, aanvrager_person_id, respondent_person_id, aangeboden_slot_id, gevraagde_slot_id
         FROM dienstrooster_swap_request
         WHERE periode_id = ? AND status = 'PENDING' LIMIT 1`
      )
      .get(testData.period.id) as {
      id: string;
      aanvrager_person_id: string;
      respondent_person_id: string;
      aangeboden_slot_id: string;
      gevraagde_slot_id: string;
    };
    expect(swap).toBeTruthy();

    // Who holds what before the swap.
    expect(ownerOfSlot(swap.aangeboden_slot_id)).toBe(swap.aanvrager_person_id);
    expect(ownerOfSlot(swap.gevraagde_slot_id)).toBe(swap.respondent_person_id);

    const respondent = testData.users.find((u) => u.id === swap.respondent_person_id)!;
    const requester = testData.users.find((u) => u.id === swap.aanvrager_person_id)!;
    const context = await browser.newContext();
    const page = await context.newPage();
    // The requester has their own list open, filtered on "In afwachting",
    // while the colleague approves somewhere else.
    const requesterContext = await browser.newContext();
    const requesterPage = await requesterContext.newPage();

    try {
      await requesterPage.goto(getPersonalLinkUrl(requester.token));
      await openSecties(requesterPage);
      await requesterPage.waitForLoadState('networkidle');
      await toonRuilverzoeken(requesterPage);
      const pendingOwn = requesterPage.getByRole('button', { name: 'Intrekken' });
      await expect(pendingOwn.first()).toBeVisible();
      const pendingBefore = await pendingOwn.count();

      await page.goto(getPersonalLinkUrl(respondent.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');
      await toonRuilverzoeken(page);

      // Goedkeuren asks first (1.5.0): what you give, to whom, what comes back. Annuleren changes nothing.
      await page.getByRole('button', { name: 'Goedkeuren' }).first().click();
      const vraag = page.getByTestId('ruil-goedkeuren-vraag');
      await expect(vraag).toContainText(/Je geeft je dienst op .+ aan .+ en krijgt de dienst op .+\. Daarna is de ruil definitief\./);
      await vraag.getByRole('button', { name: 'Annuleren' }).click();
      await expect(vraag).toHaveCount(0);
      expect((db.prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?').get(swap.id) as { status: string }).status).toBe('PENDING');
      await page.getByRole('button', { name: 'Goedkeuren' }).first().click();
      await page.getByTestId('ruil-goedkeuren-vraag').getByRole('button', { name: 'Ja, ruilen' }).click();

      await expect
        .poll(
          () =>
            (
              db
                .prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?')
                .get(swap.id) as { status: string }
            ).status,
          { timeout: 10000 }
        )
        .toBe('GOEDGEKEURD');

      // The whole point: the shifts changed hands.
      expect(ownerOfSlot(swap.aangeboden_slot_id)).toBe(swap.respondent_person_id);
      expect(ownerOfSlot(swap.gevraagde_slot_id)).toBe(swap.aanvrager_person_id);

      // The requester's open list drops the approved request from "In
      // behandeling" without a reload - here on coming back to the tab,
      // otherwise within its 20-second refresh.
      await requesterPage.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(pendingOwn).toHaveCount(pendingBefore - 1, { timeout: 5000 });
    } finally {
      await context.close();
      await requesterContext.close();
    }
  });

  test('a swap can be rejected with a reason, leaving the shifts untouched', async ({ browser }) => {
    // Build a fresh pending swap between two people holding the same
    // counter, via the API.
    const { requester, requesterSlot, respondent, respondentSlot } = sameCounterPair();

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(requester.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      const created = await page.request.post(
        `${getBaseUrl()}/api/person/${requester.id}/swap-requests`,
        {
          data: {
            period_id: testData.period.id,
            offered_slot_id: requesterSlot,
            requested_slot_id: respondentSlot,
            notes: null,
          },
        }
      );
      // The body is the message: a refused swap says exactly which rule
      // stopped it, which a bare "expected true" does not.
      expect(created.ok(), await created.text()).toBeTruthy();

      const swapId = (await created.json()).data.swap_request_id as string;

      await page.goto(getPersonalLinkUrl(respondent.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');
      await toonRuilverzoeken(page);

      await page.getByRole('button', { name: 'Afwijzen' }).first().click();
      // The inline reason form appears below the row; its own Reject button
      // is the one that submits.
      await page.fill('textarea[name="rejection-reason"]', 'Already covering another shift that day');
      await page.getByRole('button', { name: 'Afwijzen' }).last().click();

      await expect
        .poll(
          () =>
            (
              db
                .prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?')
                .get(swapId) as { status: string }
            ).status,
          { timeout: 10000 }
        )
        .toBe('AFGEWEZEN');

      // A rejected swap must not move anything.
      expect(ownerOfSlot(requesterSlot)).toBe(requester.id);
      expect(ownerOfSlot(respondentSlot)).toBe(respondent.id);
    } finally {
      await context.close();
    }
  });

  test('you cannot ask for a shift you already hold', async ({ browser }) => {
    const user = testData.users[4];
    const ownSlot = testData.assignments.find((a) => a.personId === user.id)!.slotId;

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(user.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');
      await openRuilvenster(page);

      const requested = page.locator('select[name="requested-slot"]');
      await expect(requested).toBeVisible();

      // Colleagues are loaded once a shift is offered - they depend on it.
      const offered = page.locator('select[name="offered-slot"]');
      await offered.selectOption((await offered.locator('option').nth(1).getAttribute('value'))!);
      await expect(requested).toBeEnabled();

      // Structurally impossible rather than validated after the fact: the
      // "requested" list only contains other people's shifts.
      await expect(requested.locator(`option[value="${ownSlot}"]`)).toHaveCount(0);
      expect(await requested.locator('option').count()).toBeGreaterThan(1);
    } finally {
      await context.close();
    }
  });

  test('you cannot offer a shift that is not yours', async ({ browser }) => {
    const user = testData.users[1];
    // Live ownership, not the setup snapshot: earlier tests in this serial
    // suite approve swaps, so who holds which slot has already changed.
    const someoneElsesSlot = currentSlotsOf((id) => id !== user.id)[0];
    const ownSlot = currentSlotsOf((id) => id === user.id)[0];
    expect(someoneElsesSlot).toBeTruthy();
    expect(ownSlot).toBeTruthy();

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(user.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      const res = await page.request.post(`${getBaseUrl()}/api/person/${user.id}/swap-requests`, {
        data: {
          period_id: testData.period.id,
          offered_slot_id: someoneElsesSlot,
          requested_slot_id: ownSlot,
          notes: null,
        },
      });
      expect(res.status()).toBe(400);
    } finally {
      await context.close();
    }
  });

  test('only the respondent can approve a swap', async ({ browser }) => {
    const requester = testData.users[1];
    const respondent = testData.users[2];
    const bystander = testData.users[4];
    const requesterSlot = currentSlotsOf((id) => id === requester.id)[0];
    const respondentSlot = currentSlotsOf((id) => id === respondent.id)[0];
    expect(requesterSlot).toBeTruthy();
    expect(respondentSlot).toBeTruthy();

    const swapId = uuid();
    db.prepare(
      `INSERT INTO dienstrooster_swap_request
         (id, periode_id, aanvrager_person_id, respondent_person_id,
          aangeboden_slot_id, gevraagde_slot_id, status, aangemaakt_op)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))`
    ).run(swapId, testData.period.id, requester.id, respondent.id, requesterSlot, respondentSlot);

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      // A third party with a valid session of their own must not be able to
      // approve someone else's swap.
      await page.goto(getPersonalLinkUrl(bystander.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      const res = await page.request.post(
        `${getBaseUrl()}/api/person/${bystander.id}/swap-requests/${swapId}/approve`
      );
      expect(res.status()).toBe(403);

      // Nothing moved.
      expect(ownerOfSlot(requesterSlot)).toBe(requester.id);
      expect(ownerOfSlot(respondentSlot)).toBe(respondent.id);
      const status = (
        db
          .prepare('SELECT status FROM dienstrooster_swap_request WHERE id = ?')
          .get(swapId) as { status: string }
      ).status;
      expect(status).toBe('PENDING');
    } finally {
      db.prepare('DELETE FROM dienstrooster_swap_request WHERE id = ?').run(swapId);
      await context.close();
    }
  });

  test('a swap goes stale if the requested shift changed hands first', async ({ browser }) => {
    // Two pending swaps can name the same shift. If the first one is settled,
    // the second is about a shift its respondent no longer holds - approving
    // it anyway took the shift off an uninvolved third person, who never
    // agreed to anything.
    const requester = testData.users[0];
    const respondent = testData.users[1];
    const thirdParty = testData.users[2];

    const requesterSlot = currentSlotsOf((id) => id === requester.id)[0];
    const respondentSlot = currentSlotsOf((id) => id === respondent.id)[0];
    const thirdSlot = currentSlotsOf((id) => id === thirdParty.id)[0];
    expect(requesterSlot).toBeTruthy();
    expect(respondentSlot).toBeTruthy();
    expect(thirdSlot).toBeTruthy();

    const staleSwapId = uuid();
    db.prepare(
      `INSERT INTO dienstrooster_swap_request
         (id, periode_id, aanvrager_person_id, respondent_person_id,
          aangeboden_slot_id, gevraagde_slot_id, status, aangemaakt_op)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))`
    ).run(
      staleSwapId,
      testData.period.id,
      requester.id,
      respondent.id,
      requesterSlot,
      respondentSlot
    );

    // Meanwhile the respondent's shift moves to the third party.
    db.prepare(
      'UPDATE dienstrooster_assignment SET person_id = ? WHERE schedule_version_id = ? AND slot_id = ?'
    ).run(thirdParty.id, testData.period.id, respondentSlot);

    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(respondent.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');

      const res = await page.request.post(
        `${getBaseUrl()}/api/person/${respondent.id}/swap-requests/${staleSwapId}/approve`
      );
      expect(res.ok()).toBeFalsy();

      // The third party keeps the shift they were given and gains nothing.
      expect(ownerOfSlot(respondentSlot)).toBe(thirdParty.id);
      expect(ownerOfSlot(requesterSlot)).toBe(requester.id);
      expect(ownerOfSlot(thirdSlot)).toBe(thirdParty.id);
    } finally {
      db.prepare('DELETE FROM dienstrooster_swap_request WHERE id = ?').run(staleSwapId);
      db.prepare(
        'UPDATE dienstrooster_assignment SET person_id = ? WHERE schedule_version_id = ? AND slot_id = ?'
      ).run(respondent.id, testData.period.id, respondentSlot);
      await context.close();
    }
  });

  test('the swap panel has two categories, each with its own filter and the number behind every status', async ({ browser }) => {
    const user = testData.users[0];
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(getPersonalLinkUrl(user.token));
      await openSecties(page);
      await page.waitForLoadState('networkidle');
      await toonRuilverzoeken(page);

      const verzonden = page.getByTestId('swap-verzonden');
      const ontvangen = page.getByTestId('swap-ontvangen');
      await expect(verzonden.getByRole('heading', { name: 'Jouw ruilverzoeken' })).toBeVisible();
      await expect(ontvangen.getByRole('heading', { name: 'Ontvangen ruilverzoeken' })).toBeVisible();
      for (const categorie of [verzonden, ontvangen]) {
        const opties = await categorie.locator('select option').allTextContents();
        expect(opties).toHaveLength(5);
        expect(opties[0]).toMatch(/^Alle statussen \(\d+\)$/);
        expect(opties[1]).toMatch(/^In afwachting \(\d+\)$/);
        expect(opties[2]).toMatch(/^Goedgekeurd \(\d+\)$/);
        expect(opties[3]).toMatch(/^Afgewezen \(\d+\)$/);
        expect(opties[4]).toMatch(/^Ingetrokken \(\d+\)$/);
      }

      // This user's swap was approved earlier in the file: in one of the two categories.
      for (const categorie of [verzonden, ontvangen]) await categorie.locator('select').selectOption('GOEDGEKEURD');
      await expect(page.locator('[data-status="GOEDGEKEURD"]').first()).toBeVisible();

      // ...and is therefore no longer pending.
      for (const categorie of [verzonden, ontvangen]) await categorie.locator('select').selectOption('PENDING');
      await expect(page.locator('[data-status="PENDING"]')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
