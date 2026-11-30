import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import fs from 'fs';
import path from 'path';
import { bereikXofXplus1 } from '@/lib/bereikRegel';
import { resolveBands } from '@/lib/rosterBands';
import { leesBereikInvoer, type BereikInvoer } from '@/components/streefbereikAanpassen';
import { kanOpenen, wizardControles } from '@/components/wizardControles';

/**
 * Het streefbereik is altijd x of x+1 (2.9.0, the planner's rule, lib/bereikRegel.ts), at every entry point. The
 * route is held in lib/rulesetValidation.test.ts and the band-check route test; here the rule itself, the app's
 * own default, and the screens.
 */

describe('x or x+1', () => {
  it('holds exactly for x or x+1, and for 0 and 0', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 60 }), (min, max) => {
        expect(bereikXofXplus1(min, max)).toBe(max === min + 1 || (min === 0 && max === 0));
      })
    );
    expect(bereikXofXplus1(-1, 0)).toBe(false);
    expect(bereikXofXplus1(7.5, 8.5)).toBe(false);
  });

  it("the app's own default always keeps it, whatever the diensten and the headcount (nothing it proposes is refused)", () => {
    fc.assert(
      fc.property(
        fc.record({ AVOND: fc.integer({ min: 0, max: 200 }), WEEKEND: fc.integer({ min: 0, max: 80 }), FEESTDAG: fc.integer({ min: 0, max: 20 }) }),
        // The effective headcount: 0, or at least one day of a year at factor 0,2 (lib/rosterBands.ts effectiveHeadcount).
        fc.oneof(fc.constant(0), fc.double({ min: 0.0005, max: 45, noNaN: true })),
        (diensten, mensen) => {
          const bands = resolveBands({}, diensten, mensen);
          for (const [min, max] of Object.values(bands)) expect(bereikXofXplus1(min, max)).toBe(true);
        }
      )
    );
  });
});

describe('the screens', () => {
  const invoer = (a: [string, string], w: [string, string] = ['1', '2'], f: [string, string] = ['0', '1']): BereikInvoer => ({
    AVOND: { van: a[0], tot: a[1] },
    WEEKEND: { van: w[0], tot: w[1] },
    FEESTDAG: { van: f[0], tot: f[1] },
  });

  it('Streefbereik aanpassen sends x or x+1 and refuses a wider range before the round trip', () => {
    expect(leesBereikInvoer(invoer(['7', '8'])).ok).toBe(true);
    expect(leesBereikInvoer(invoer(['7', '8'], ['0', '0'], ['0', '0'])).ok).toBe(true);
    for (const fout of [invoer(['7', '9']), invoer(['8', '8']), invoer(['7', '8'], ['1', '4']), invoer(['7', '8'], ['1', '2'], ['1', '1'])]) {
      const uit = leesBereikInvoer(fout);
      expect(uit.ok).toBe(false);
      if (!uit.ok) expect(uit.fout).toContain('het streefbereik is altijd x of x+1');
    }
  });

  it('the wizard does not open with a range that is not x or x+1, and says where', () => {
    const stand = {
      naam: 'Q1',
      start_datum: '2097-01-04',
      eind_datum: '2097-03-28',
      deadline: '2096-12-01T17:00',
      personeelGeladen: true,
      aantalActief: 20,
      capaciteitGoed: true,
      capaciteitMislukt: false,
      voorstelGeladen: true,
      zelfIngevuld: true,
    };
    expect(kanOpenen(wizardControles(stand))).toBe(true);
    const fout = wizardControles({ ...stand, bereikNietXofXplus1: true });
    expect(kanOpenen(fout)).toBe(false);
    expect(fout.find((c) => c.naam === 'Streefbereik')?.tekst).toBe('het streefbereik is altijd x of x+1, bijvoorbeeld 7 of 8. Pas het aan in stap 3');
  });

  it('the wizard and Rooster genereren check every kind with the rule, and the wizard no longer invites a wider range', () => {
    const wizard = fs.readFileSync(path.resolve(__dirname, '../components/SetupWizard.tsx'), 'utf8');
    expect(wizard).toContain(".filter((t) => !bereikXofXplus1(windowConfig.band_min[t] ?? 0, windowConfig.band_max[t] ?? 0))");
    expect(wizard).toContain('bereikNietXofXplus1: bereikFout !== null,');
    expect(wizard).not.toContain('Pas het gerust ruimer aan');
    const dialoog = fs.readFileSync(path.resolve(__dirname, '../components/RosterGenerationDialog.tsx'), 'utf8');
    expect(dialoog).toContain('[ruleset.bandAvond, ruleset.bandWeekend, ruleset.bandFeestdag].some(([min, max]) => !bereikXofXplus1(min, max))');
  });
});
