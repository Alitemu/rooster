import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * 1.6.0: the wizard reads the proposal and the staff on every step and
 * opens only on the checks of components/wizardControles.ts. What the
 * browser shows is in tests/e2e/wizard-openen.e2e.ts; this holds the three
 * places in the source that made step 7 wrong, so a mutation of one fails
 * without a browser (scripts/mutation-check.mjs).
 */
const bron = fs.readFileSync(path.resolve(__dirname, 'SetupWizard.tsx'), 'utf-8');

describe('the wizard before a period opens', () => {
  it('asks for the proposal on every step, not only while step 3 is on screen', () => {
    expect(bron).not.toMatch(/currentStep !== 'window' \|\| !period\?\.id/);
    expect(bron).toContain('if (result?.suggested_band) setVoorstelGeladen(true);');
  });

  it('starts without a streefbereik of its own', () => {
    expect(bron).toContain('band_min: { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 },');
    expect(bron).toContain('band_max: { AVOND: 0, WEEKEND: 0, FEESTDAG: 0 },');
  });

  it('reads the staff outside steps 2 and 6 too, for the dates on screen', () => {
    expect(bron).toMatch(/if \(currentStep === 'staff' \|\| currentStep === 'corrections'\) return;\s+loadStaff\(\{ silent: true \}\);/);
    expect(bron).toContain('setStaffGeladenVoor(`${periodData.pool_id}|${periodData.start_datum}|${periodData.eind_datum}`);');
  });

  it('after opening it promises no invitations that did not go out, and points to where a failed import still can (2.27.0)', () => {
    // It made a link for everyone, showed them to nobody and said "15 uitnodigingen verstuurd".
    expect(bron).not.toMatch(/method: 'POST'[^}]*person_id: member\.person_id/);
    expect(bron).not.toMatch(/uitnodigingen'\)\} verstuurd/);
    // The wizard's own steps are over once the period is open.
    expect(bron).not.toMatch(/opnieuw bij stap Saldi/);
    expect(bron).toContain("const ALSNOG_IMPORTEREN = 'Importeer het bestand alsnog op de pagina van de periode, onder Import en correcties.';");
    expect(bron.match(/\$\{ALSNOG_IMPORTEREN\}/g)).toHaveLength(2);
    expect(bron.match(/\$\{ALSNOG_CORRIGEREN\}/g)).toHaveLength(1);
    // The section is called that, and takes both until the roster is made.
    expect(fs.readFileSync(path.resolve(__dirname, '../lib/periodeIndeling.ts'), 'utf-8')).toMatch(/importcorrecties: \{\s+titel: 'Import en correcties',\s+hint: kanSaldoWijzigen\(i\.status\) \? 'kan tot het genereren'/);
  });

  it('stays when the beginsaldo or a correction did not get in, instead of going on to the period page (2.27.0)', () => {
    expect(bron).toMatch(/if \(mislukt\.length > 0\) setNietGelukt\(mislukt\);\s+else onComplete\?\.\(\);/);
    // The corrections by name and in words: the wizard's own list is gone on the next page.
    expect(bron).toContain('corrections.map((c) => `${c.codenaam}: ${saldoInWoorden(c.type, c.aantal)} (${c.reden})`)');
  });

  it('opens on the checks, and shows the streefbereik in words', () => {
    expect(bron).toContain('disabled={loading || !magOpenen}');
    expect(bron).toContain('const magOpenen = kanOpenen(controles);');
    expect(bron).toContain('streefbereikInWoorden(windowConfig.band_min as Bereik, windowConfig.band_max as Bereik)');
  });
});
