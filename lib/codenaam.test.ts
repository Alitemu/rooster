import { describe, it, expect } from 'vitest';
import { validateCodenaam, CODENAAM_MAX_LENGTH, GERESERVEERDE_CODENAMEN, gereserveerdeCodenaamMelding } from './codenaam';
import { DOORGEVEN_AAN, DOORGEVEN_CC_PLANNER } from './swapMailDetails';
import { DOORGEVEN_AAN as AIOS_AAN, DOORGEVEN_CC_PLANNER as AIOS_PLANNER } from './aiosRuilen';

/**
 * The hard rule: a codenaam that reaches the database is always a trimmed,
 * non-empty, single-line string of at most CODENAAM_MAX_LENGTH characters.
 *
 * Each test below fails if that can be violated, rather than demonstrating
 * one well-formed example.
 */

describe('validateCodenaam', () => {
  it('accepts an ordinary codenaam unchanged', () => {
    const result = validateCodenaam('Persoon-01');
    expect(result).toEqual({ valid: true, codenaam: 'Persoon-01' });
  });

  it('returns the trimmed value, so padding cannot create a duplicate person', () => {
    // The UNIQUE constraint on codenaam compares exactly: " Persoon-01 "
    // and "Persoon-01" would be two rows for one person if the untrimmed
    // input were stored.
    const padded = validateCodenaam('  Persoon-01  ');
    const bare = validateCodenaam('Persoon-01');
    expect(padded.valid && bare.valid).toBe(true);
    expect(padded.valid ? padded.codenaam : null).toBe(bare.valid ? bare.codenaam : undefined);
  });

  it('rejects anything that is only whitespace', () => {
    for (const input of ['', '   ', '\t', '\n', ' \t\n ']) {
      expect(validateCodenaam(input).valid, JSON.stringify(input)).toBe(false);
    }
  });

  it('rejects a non-string, so a JSON body of the wrong shape cannot slip through', () => {
    for (const input of [null, undefined, 42, {}, ['Persoon-01']]) {
      expect(validateCodenaam(input).valid, JSON.stringify(input)).toBe(false);
    }
  });

  it('accepts exactly the maximum length and rejects one character more', () => {
    const atLimit = 'P'.repeat(CODENAAM_MAX_LENGTH);
    const overLimit = 'P'.repeat(CODENAAM_MAX_LENGTH + 1);
    expect(validateCodenaam(atLimit).valid).toBe(true);
    expect(validateCodenaam(overLimit).valid).toBe(false);
  });

  it('measures the length after trimming, not before', () => {
    const atLimit = `  ${'P'.repeat(CODENAAM_MAX_LENGTH)}  `;
    expect(validateCodenaam(atLimit).valid).toBe(true);
  });

  it('rejects control characters anywhere in the value', () => {
    // A trailing newline is caught by the trim; one in the middle is not,
    // and that is the one that breaks CSV rows and the Excel lookup in the
    // verzendlijst.
    for (const input of ['Persoon\n01', 'Persoon\t01', 'Persoon\r01', 'Persoon\u000001', 'Persoon\u202801']) {
      expect(validateCodenaam(input).valid, JSON.stringify(input)).toBe(false);
    }
  });

  it('rejects an e-mail address, which the app must never store', () => {
    const result = validateCodenaam('jan@organisatie.example');
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.message).toContain('geen e-mailadres');
  });

  it('still allows the punctuation real pseudonyms use', () => {
    for (const input of ['Persoon-01', 'AIOS 3', "O'Hara-01", 'Arts_A', 'Persoon (nacht)']) {
      expect(validateCodenaam(input).valid, input).toBe(true);
    }
  });
});

describe('the codenamen the mail flow keeps for itself (2.9.1)', () => {
  it('are exactly the rows both diensten mail to: Planner and Roosterbureau', () => {
    expect([...GERESERVEERDE_CODENAMEN].sort()).toEqual([DOORGEVEN_CC_PLANNER, DOORGEVEN_AAN].sort());
    expect([...GERESERVEERDE_CODENAMEN].sort()).toEqual([AIOS_PLANNER, AIOS_AAN].sort());
  });

  it('are found in any capitals and with spaces around, and nothing else is', () => {
    for (const naam of ['Planner', 'planner', ' PLANNER ', 'Roosterbureau', 'rOOSTERbureau']) expect(gereserveerdeCodenaamMelding(naam), naam).not.toBeNull();
    for (const naam of ['Planner2', 'staf01', 'Roosterbureau-1', 'Plan ner']) expect(gereserveerdeCodenaamMelding(naam), naam).toBeNull();
  });
});
