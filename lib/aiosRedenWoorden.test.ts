import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REDEN_WOORDEN } from './aiosGenereren';

/**
 * Why a dienst stayed empty reaches the planner in words (2.24.0: PLAFOND and NACHTEN_EERLIJK came with the
 * solver's limits). Every reason aios-solver/model.py can give an empty dienst has words in both maps: the server's
 * (lib/aiosGenereren.ts) and the page's copy (components/AiosRoosterMaken.tsx). A code without words would show raw.
 */
const root = join(__dirname, '..');
const model = readFileSync(join(root, 'aios-solver/model.py'), 'utf8');

function redenenVanHetModel(): string[] {
  // From the first rule per option on: the group names of the 50% rule above it are not reasons.
  const regels = model.slice(model.indexOf('def regel_1_beschikbaar'));
  const codes = new Set<string>();
  for (const m of regels.matchAll(/(?:return|or|else) '([A-Z_]+)'/g)) codes.add(m[1]);
  for (const m of regels.matchAll(/return '([A-Z_]+)' if/g)) codes.add(m[1]);
  // A wish is never a reason for an empty dienst: the reasons are asked of a single dienst, not of a 4-block.
  codes.delete('GEEN_WENS');
  return [...codes].sort();
}

function paginaWoorden(): Record<string, string> {
  const bron = readFileSync(join(root, 'components/AiosRoosterMaken.tsx'), 'utf8');
  const blok = bron.slice(bron.indexOf('const REDEN: Record<string, string> = {'), bron.indexOf('};', bron.indexOf('const REDEN: Record<string, string> = {')));
  return Object.fromEntries([...blok.matchAll(/^\s+([A-Z_]+): '([^']+)',/gm)].map((m) => [m[1], m[2]]));
}

describe('the words for why a dienst stayed empty', () => {
  it('reads the reasons of the model, the new limits among them', () => {
    const codes = redenenVanHetModel();
    expect(codes).toEqual(expect.arrayContaining(['PLAFOND', 'NACHTEN_EERLIJK', 'BEZET', 'FULLTIME_NACHTBLOK', 'AFWEZIG']));
  });

  it('has words for every one of them, on the server and on the page alike', () => {
    const pagina = paginaWoorden();
    for (const code of redenenVanHetModel()) {
      expect(REDEN_WOORDEN[code], code).toBeTruthy();
      expect(pagina[code], code).toBe(REDEN_WOORDEN[code]);
    }
  });
});
