import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The same names for the same thing at both diensten (2.20.0, the planner's wish): a dienst given to
 * someone else is "Wijzigen" and a dienst made empty is "Niemand toewijzen", at the achterwacht and the
 * AIOS alike. The old names ("Wisselen" at the achterwacht, "Leeg laten" at the AIOS) are gone from every
 * screen: a planner who works both rosters reads one word for one action.
 */

const root = process.cwd();
const lees = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function bronnen(dir: string): string[] {
  const uit: string[] = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) uit.push(...bronnen(p));
    else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) uit.push(p);
  }
  return uit;
}

/** Text a person reads: JSX text between tags, and string literals. Comments are left out. */
function zichtbaar(src: string): string {
  const zonderCommentaar = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const tekst = [...zonderCommentaar.matchAll(/>([^<>{}]+)</g)].map((m) => m[1]);
  const strings = [...zonderCommentaar.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  return [...tekst, ...strings].join('\n');
}

describe('the same names at both diensten', () => {
  it('the achterwacht changes a dienst with Wijzigen and empties it with Niemand toewijzen', () => {
    const grid = zichtbaar(lees('components/AssignmentGrid.tsx'));
    expect(grid).toMatch(/^\s*Wijzigen\s*$/m);
    expect(grid).toMatch(/^\s*Niemand toewijzen\s*$/m);
    expect(zichtbaar(lees('app/planner/period/[id]/prior-assignments/page.tsx'))).toMatch(/^\s*Wijzigen\s*$/m);
  });

  it('the AIOS changes a dienst with Wijzigen and empties it with Niemand toewijzen', () => {
    expect(zichtbaar(lees('components/AiosDienstrooster.tsx'))).toMatch(/^\s*Wijzigen\s*$/m);
    const wijzigen = zichtbaar(lees('components/AiosRoosterWijzigen.tsx'));
    expect(wijzigen).toMatch(/^\s*Niemand toewijzen\s*$/m);
    expect(wijzigen).toContain('Ja, niemand toewijzen');
  });

  it('no screen says Wisselen or Leeg laten any more', () => {
    const fout: string[] = [];
    for (const f of [...bronnen('components'), ...bronnen('app')]) {
      const z = zichtbaar(lees(f));
      // "te wisselen tussen" (a preference tapped from one state to the next) is another thing and stays.
      if (/\bWisselen\b|te wisselen of te verwijderen|\b[Ll]eeg laten\b/.test(z)) fout.push(f);
    }
    expect(fout).toEqual([]);
  });
});
