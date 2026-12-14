import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The achterwacht participant's tab Voorkeuren (2.17.0, the planner's wish, as the AIOS's page has it): the
 * calendar of what was entered, to read only. The routes refuse a change once the roster is published
 * (lib/periodInputGate.ts); the screen must not offer one that would only fail.
 */
describe('het tabblad Voorkeuren van de achterwacht', () => {
  const bron = readFileSync('components/PersonalRosterView.tsx', 'utf8');
  const tab = bron.slice(bron.indexOf('<DeelnemerTab sleutel="voorkeuren"'), bron.indexOf('</DeelnemerTab>', bron.indexOf('<DeelnemerTab sleutel="voorkeuren"')));

  it('staat als derde tabblad, na het rooster en de ruilverzoeken', () => {
    expect(bron).toMatch(/\{ sleutel: 'rooster', titel: 'Jouw rooster' \},\s*\{ sleutel: 'ruilen'[^}]*\},\s*\{ sleutel: 'voorkeuren', titel: 'Voorkeuren' \},/);
    expect(tab.length).toBeGreaterThan(0);
  });

  it('toont de kalender alleen om te lezen', () => {
    const kalender = tab.slice(tab.indexOf('<PreferencesCalendar'), tab.indexOf('/>', tab.indexOf('<PreferencesCalendar')));
    expect(kalender).toMatch(/\n\s*readOnly\n/);
    expect(tab).toContain('Wijzigen kan niet meer, want het rooster is gepubliceerd.');
  });

  it('komt niet op papier als het niet gekozen is', () => {
    expect(tab).not.toContain('printOpen');
  });

  it('toont deeltijd en afwezigheid ernaast, ook alleen om te lezen (2.18.0)', () => {
    for (const naam of ['ParttimePatternEditor', 'AbsenceManager']) {
      const blok = tab.slice(tab.indexOf(`<${naam}`), tab.indexOf('/>', tab.indexOf(`<${naam}`)));
      expect(blok.length, naam).toBeGreaterThan(0);
      expect(blok, naam).toMatch(/ readOnly /);
    }
  });
});
