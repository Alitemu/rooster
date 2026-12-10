import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * A change by hand to a definitief roster goes to the roosterbureau as that change alone (2.12.0): the period
 * page asks after the change what the roosterbureau does not have yet, and offers it in a pop-up. That works only
 * when every screen that changes who has a dienst says so after it succeeded:
 * - the achterwacht's screens that call a route changing the roster (manual-assign, reassign, delete, undo-last)
 *   call meldRoosterGewijzigd (lib/roosterGewijzigd.ts);
 * - the AIOS's screens that call /rooster/wijzigen call onHandmatig or onGewijzigd, which the period page turns
 *   into `versie` of components/AiosRoosterbureauWijzigingen.tsx.
 * Read from the sources: a screen added later that changes the roster without saying so fails here.
 */

const ROOT = path.resolve(__dirname, '..');

function bronnen(): Array<{ rel: string; src: string }> {
  const uit: Array<{ rel: string; src: string }> = [];
  const loop = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !e.name.startsWith('.')) loop(rel);
      } else if (/\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name)) {
        uit.push({ rel, src: fs.readFileSync(path.join(ROOT, rel), 'utf8') });
      }
    }
  };
  loop('components');
  loop('app');
  return uit;
}

/** A route of the achterwacht that changes who has a dienst. */
const ACHTERWACHT_WIJZIGT = /\/assignments\/(?:manual-assign|undo-last|\$\{[^}]+\}\/(?:reassign|delete))`/;
const AIOS_WIJZIGT = /\/rooster\/wijzigen`/;

describe('every screen that changes the roster by hand says so (2.12.0)', () => {
  const alle = bronnen();

  it('finds the screens it holds to the rule', () => {
    const achterwacht = alle.filter((b) => ACHTERWACHT_WIJZIGT.test(b.src)).map((b) => b.rel);
    expect(achterwacht).toEqual(
      expect.arrayContaining(['components/AssignmentGrid.tsx', 'components/AssignmentCalendar.tsx', 'components/FillGapsPanel.tsx', 'components/PlannerDashboard.tsx', 'components/RebalanceSuggestions.tsx'])
    );
    const aios = alle.filter((b) => AIOS_WIJZIGT.test(b.src)).map((b) => b.rel);
    expect(aios).toEqual(expect.arrayContaining(['components/AiosRoosterWijzigen.tsx', 'components/AiosDienstrooster.tsx']));
  });

  it('the achterwacht: each one calls meldRoosterGewijzigd', () => {
    const zonder = alle
      .filter((b) => ACHTERWACHT_WIJZIGT.test(b.src))
      .filter((b) => (b.src.match(/meldRoosterGewijzigd\(/g) ?? []).length === 0)
      .map((b) => b.rel);
    expect(zonder).toEqual([]);
  });

  it('the AIOS: each one tells the period page', () => {
    const zonder = alle
      .filter((b) => AIOS_WIJZIGT.test(b.src))
      .filter((b) => !/\bon(?:Handmatig|Gewijzigd)\(/.test(b.src))
      .map((b) => b.rel);
    expect(zonder).toEqual([]);
    const pagina = alle.find((b) => b.rel === 'components/AiosPeriodOverview.tsx')!.src;
    expect(pagina).toMatch(/<AiosRoosterbureauWijzigingen periodId=\{period\.id\} versie=\{handmatigVersie\} \/>/);
    expect(pagina).toMatch(/onHandmatig=\{\(\) => \{\s*setHandmatigVersie\(/);
  });
});
