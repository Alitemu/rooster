import { test, expect } from '@playwright/test';
import { db } from '@/db/client';
import { createTestPeriod, cleanupTestData, getBaseUrl, loginAsPlanner, openOnderdeel } from './setup';

/**
 * "Rooster verwijderen" in the period header removes a generated roster and
 * takes the period back to gesloten, ready to generate again
 * (POST /api/periods/[id]/reset-roster). A shift filled in by hand stays
 * unless the planner ticks it along.
 */

let testData: ReturnType<typeof createTestPeriod>;
let afspraken: ReturnType<typeof createTestPeriod>;

test.beforeAll(() => {
  testData = createTestPeriod('GEGENEREERD');
  // One of the seven filled in by hand: it stays.
  db.prepare(`UPDATE dienstrooster_assignment SET bron = 'MANUAL' WHERE id = ?`).run(testData.assignments[0].id);

  // 2.19.0: a period whose vooraf-afspraken were laid down at its first generation. The first dienst was
  // filled in vooraf; after generation it went to someone else and a solver dienst was changed by hand.
  afspraken = createTestPeriod('GEGENEREERD');
  const [eerste, tweede] = afspraken.assignments;
  const r = db.prepare('SELECT slot_id, person_id FROM dienstrooster_assignment WHERE id = ?').get(eerste.id) as { slot_id: string; person_id: string };
  const ander = afspraken.users.find((u) => u.id !== r.person_id)!.id;
  db.prepare(`INSERT INTO dienstrooster_vooraf (period_id, slot_id, person_id, bron, vastgelegd_op) VALUES (?, ?, ?, 'MANUAL', ?)`).run(
    afspraken.period.id,
    r.slot_id,
    r.person_id,
    '2026-01-01T00:00:00.000Z'
  );
  db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', afspraken.period.id);
  db.prepare(`UPDATE dienstrooster_assignment SET bron = 'MANUAL', person_id = ? WHERE id = ?`).run(ander, eerste.id);
  db.prepare(`UPDATE dienstrooster_assignment SET bron = 'MANUAL' WHERE id = ?`).run(tweede.id);
  afspraak = r;
});
let afspraak: { slot_id: string; person_id: string };

test.afterAll(() => {
  cleanupTestData(testData.period.id, testData.users.map((u) => u.id));
  db.prepare('DELETE FROM dienstrooster_vooraf WHERE period_id = ?').run(afspraken.period.id);
  cleanupTestData(afspraken.period.id, afspraken.users.map((u) => u.id));
});

test('removes the generated roster and keeps what was filled in by hand', async ({ page }) => {
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/period/${testData.period.id}`);
  // The period's header and its buttons are in the section "Periode" (1.12.0).
  await openOnderdeel(page, 'Periode');
  await expect(page.getByText('Status: Gegenereerd').first()).toBeVisible();

  await page.getByRole('button', { name: '🗑️ Rooster verwijderen' }).click();
  const panel = page.getByTestId('rooster-verwijderen');
  await expect(panel).toContainText('De periode gaat terug naar gesloten');
  // Annuleren leaves everything as it was.
  await panel.getByRole('button', { name: 'Annuleren' }).click();
  await expect(panel).toBeHidden();
  expect((db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_assignment WHERE schedule_version_id = ?').get(testData.period.id) as { n: number }).n).toBe(7);

  await page.getByRole('button', { name: '🗑️ Rooster verwijderen' }).click();
  await page.getByTestId('rooster-verwijderen').getByRole('button', { name: 'Verwijderen' }).click();

  await expect(page.getByTestId('rooster-verwijderd')).toHaveText(
    '6 diensten verwijderd. De periode staat weer op gesloten, klaar om opnieuw te genereren.'
  );
  await expect(page.getByText('Status: Gesloten').first()).toBeVisible();
  const left = db.prepare('SELECT bron FROM dienstrooster_assignment WHERE schedule_version_id = ?').all(testData.period.id) as Array<{ bron: string }>;
  expect(left).toEqual([{ bron: 'MANUAL' }]);
});

test('with vooraf-afspraken: it says what goes and what comes back, then the roster is the afspraken again (2.19.0)', async ({ page }) => {
  await loginAsPlanner(page);
  await page.goto(`${getBaseUrl()}/planner/period/${afspraken.period.id}`);
  await openOnderdeel(page, 'Periode');
  await expect(page.getByText('Status: Gegenereerd').first()).toBeVisible();

  // Terug naar open says the same before the planner confirms; Annuleren leaves it.
  await page.getByRole('button', { name: /Rooster verwijderen en terug naar open/ }).click();
  const terug = page.getByTestId('terug-naar-open-vooraf');
  await expect(terug).toContainText('Wat je vóór het genereren met de hand hebt ingevuld, blijft staan.');
  await expect(terug).toContainText('2 diensten die je na het genereren met de hand hebt ingevuld of aangepast, gaan weg.');
  await expect(terug).toContainText('1 vooraf ingevulde dienst komt terug zoals je die vooraf invulde');
  await page.getByRole('button', { name: 'Annuleren' }).click();

  await page.getByRole('button', { name: '🗑️ Rooster verwijderen' }).click();
  const panel = page.getByTestId('rooster-verwijderen');
  await expect(panel.getByTestId('rooster-verwijderen-vooraf')).toContainText('1 vooraf ingevulde dienst komt terug zoals je die vooraf invulde');
  // Ticking the box removes the afspraken too: then the sentences about them go.
  await panel.getByRole('checkbox').check();
  await expect(panel.getByTestId('rooster-verwijderen-vooraf')).toHaveCount(0);
  await panel.getByRole('checkbox').uncheck();
  await panel.getByRole('button', { name: 'Verwijderen' }).click();

  await expect(page.getByText('Status: Gesloten').first()).toBeVisible();
  const left = db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ?').all(afspraken.period.id);
  expect(left).toEqual([{ ...afspraak, bron: 'MANUAL' }]);
});
