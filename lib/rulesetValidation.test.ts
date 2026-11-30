import { describe, it, expect } from 'vitest';
import { validateRulesetFields, MAX_WINDOW_WEEKS } from './rulesetValidation';

/**
 * The hard rule: a ruleset value is judged the same way no matter which
 * route writes it.
 *
 * POST .../open freezes the ruleset onto the period and PATCH .../ruleset
 * edits it afterwards. They used to carry separate copies of this check,
 * and the freeze route's copy was the weaker one - it looked at the bands
 * only, and accepted fractional ones at that. Both now call this, so the
 * table below is the single place that decides.
 */

/** A ruleset with every field set to something acceptable. */
const VALID = {
  windowWeeks: 2,
  windowWeeksAvond: 2,
  windowWeeksWeekendFeestdag: 3,
  bandAvond: [7, 8],
  bandWeekend: [1, 2],
  bandFeestdag: [0, 1],
  blockBudget: {
    AVOND: { maxFraction: 0.5 },
    WEEKEND: { maxFraction: 0.5 },
    FEESTDAG: { maxFraction: 0.5 },
    parttimeExempt: true,
  },
  softBlockBudget: {
    AVOND: { maxFraction: 0.3 },
    WEEKEND: { maxFraction: 0.3 },
    FEESTDAG: { maxFraction: 0.3 },
    parttimeExempt: false,
  },
  softBlockPenalty: 10,
  bandDeviationPenalty: [1, 4, 9],
  bandDeviationMultiplier: 2,
  shortfallWeight: 1000,
  bandImbalanceWeight: 0,
  preferenceRewardWeight: 5,
  objectiveMode: 'lexicographic',
  maxAttempts: 3,
  randomizedVariant: 'medewerker',
};

/** Every value that must be refused, and the code it must be refused with. */
const REJECTED: Array<[string, Record<string, unknown>, string]> = [
  ['fractional windowWeeks', { windowWeeks: 2.5 }, 'INVALID_WINDOW'],
  ['negative windowWeeks', { windowWeeks: -1 }, 'INVALID_WINDOW'],
  ['windowWeeks past the cap', { windowWeeks: MAX_WINDOW_WEEKS + 1 }, 'INVALID_WINDOW'],
  ['windowWeeks as a string', { windowWeeks: '2' }, 'INVALID_WINDOW'],
  ['fractional windowWeeksAvond', { windowWeeksAvond: 1.5 }, 'INVALID_WINDOW'],
  ['fractional windowWeeksWeekendFeestdag', { windowWeeksWeekendFeestdag: 1.5 }, 'INVALID_WINDOW'],
  ['fractional band', { bandAvond: [7.5, 8.5] }, 'INVALID_BAND'],
  ['inverted band', { bandAvond: [9, 3] }, 'INVALID_BAND'],
  ['negative band', { bandAvond: [-2, 3] }, 'INVALID_BAND'],
  ['band of one element', { bandAvond: [3] }, 'INVALID_BAND'],
  ['band that is not an array', { bandWeekend: 5 }, 'INVALID_BAND'],
  ['band of strings', { bandFeestdag: ['1', '2'] }, 'INVALID_BAND'],
  [
    'budget fraction above 1',
    { blockBudget: { ...VALID.blockBudget, AVOND: { maxFraction: 2 } } },
    'INVALID_BUDGET',
  ],
  [
    'negative budget fraction',
    { blockBudget: { ...VALID.blockBudget, AVOND: { maxFraction: -0.1 } } },
    'INVALID_BUDGET',
  ],
  ['budget missing a teller', { blockBudget: { AVOND: { maxFraction: 0.5 }, parttimeExempt: true } }, 'INVALID_BUDGET'],
  [
    'budget without parttimeExempt',
    {
      blockBudget: {
        AVOND: { maxFraction: 0.5 },
        WEEKEND: { maxFraction: 0.5 },
        FEESTDAG: { maxFraction: 0.5 },
      },
    },
    'INVALID_BUDGET',
  ],
  ['soft budget out of range', { softBlockBudget: { ...VALID.softBlockBudget, WEEKEND: { maxFraction: 5 } } }, 'INVALID_BUDGET'],
  ['negative softBlockPenalty', { softBlockPenalty: -5 }, 'INVALID_WEIGHT'],
  ['empty bandDeviationPenalty', { bandDeviationPenalty: [] }, 'INVALID_WEIGHT'],
  ['bandDeviationPenalty with a zero tier', { bandDeviationPenalty: [1, 0] }, 'INVALID_WEIGHT'],
  ['bandDeviationMultiplier below 1', { bandDeviationMultiplier: 0.5 }, 'INVALID_WEIGHT'],
  ['shortfallWeight of 0', { shortfallWeight: 0 }, 'INVALID_WEIGHT'],
  ['negative bandImbalanceWeight', { bandImbalanceWeight: -1 }, 'INVALID_WEIGHT'],
  ['negative preferenceRewardWeight', { preferenceRewardWeight: -1 }, 'INVALID_WEIGHT'],
  ['maxAttempts of 0', { maxAttempts: 0 }, 'INVALID_WEIGHT'],
  ['fractional maxAttempts', { maxAttempts: 2.5 }, 'INVALID_WEIGHT'],
  ['unknown objectiveMode', { objectiveMode: 'magie' }, 'INVALID_OBJECTIVE_MODE'],
  ['unknown randomizedVariant', { randomizedVariant: 'willekeurig' }, 'INVALID_OBJECTIVE_MODE'],
  ['infinite weight', { softBlockPenalty: Infinity }, 'INVALID_WEIGHT'],
  ['NaN weight', { shortfallWeight: NaN }, 'INVALID_WEIGHT'],
];

describe('validateRulesetFields', () => {
  it('accepts a ruleset with every field set to a sane value', () => {
    expect(validateRulesetFields(VALID)).toBeNull();
  });

  it('accepts a ruleset that sets nothing at all', () => {
    expect(validateRulesetFields({})).toBeNull();
  });

  it.each(REJECTED)('rejects %s', (_label, override, expectedCode) => {
    const result = validateRulesetFields({ ...VALID, ...override });
    expect(result).not.toBeNull();
    expect(result!.code).toBe(expectedCode);
    // The message is what a planner reads, so it must not be empty.
    expect(result!.message.length).toBeGreaterThan(0);
  });

  it('accepts a window of exactly 0 and exactly the cap', () => {
    expect(validateRulesetFields({ windowWeeks: 0 })).toBeNull();
    expect(validateRulesetFields({ windowWeeks: MAX_WINDOW_WEEKS })).toBeNull();
  });

  it('accepts x or x+1, and 0 and 0 for a kind without diensten (2.9.0)', () => {
    expect(validateRulesetFields({ bandAvond: [8, 9] })).toBeNull();
    expect(validateRulesetFields({ bandFeestdag: [0, 0] })).toBeNull();
    expect(validateRulesetFields({ bandWeekend: [0, 1] })).toBeNull();
  });

  it('refuses every other range: wider, or equal ends above 0, in the words of the screen (2.9.0)', () => {
    for (const band of [[8, 8], [3, 5], [0, 2], [7, 10], [1, 1]]) {
      const fout = validateRulesetFields({ bandAvond: band });
      expect(fout?.code, String(band)).toBe('INVALID_BAND');
      expect(fout?.message).toBe('Streefbereik avond: het streefbereik is altijd x of x+1, bijvoorbeeld 7 of 8. Het maximum is dus precies één hoger dan het minimum. Alleen 0 en 0 mag ook, als er geen diensten van die soort zijn.');
    }
  });

  it('accepts a budget at exactly 0 and exactly 1', () => {
    const budget = (f: number) => ({
      AVOND: { maxFraction: f },
      WEEKEND: { maxFraction: f },
      FEESTDAG: { maxFraction: f },
      parttimeExempt: false,
    });
    expect(validateRulesetFields({ blockBudget: budget(0) })).toBeNull();
    expect(validateRulesetFields({ blockBudget: budget(1) })).toBeNull();
  });

  describe('requireBands', () => {
    it('demands all three bands when the caller freezes a ruleset', () => {
      // POST .../open has always required these - a frozen ruleset with no
      // band leaves the solver nothing to aim at.
      expect(validateRulesetFields({ bandAvond: [7, 8] }, { requireBands: true })?.code).toBe('INVALID_BAND');
      expect(
        validateRulesetFields(
          { bandAvond: [7, 8], bandWeekend: [1, 2], bandFeestdag: [0, 1] },
          { requireBands: true }
        )
      ).toBeNull();
    });

    it('leaves a missing band alone when the caller is editing', () => {
      // PATCH .../ruleset is a partial update: not sending a band means
      // "leave it as it was", not "clear it".
      expect(validateRulesetFields({ windowWeeks: 2 })).toBeNull();
    });
  });
});

/**
 * What a planner reads when the wizard's "Periode openen" or the
 * generation dialog is refused (audit 15): the words of the screen, never
 * a field name from the code. "bandAvond: min en max moeten hele getallen
 * zijn (min <= max, min >= 0)" and "blockBudget: percentage per teller"
 * reached the wizard as they were, where nobody calls it a band, a
 * teller or min <= max (CLAUDE.md: never "band" to users, it is "bereik").
 */
describe('every refusal is worded for the planner', () => {
  const invalid: Array<Record<string, unknown>> = [
    { bandAvond: [6, 5] },
    { bandWeekend: [-1, 2] },
    { bandFeestdag: [0.5, 1] },
    { bandAvond: 'x' },
    { blockBudget: { AVOND: { maxFraction: 2 } } },
    { softBlockBudget: { WEEKEND: { maxFraction: -0.1 } } },
    { windowWeeksAvond: 99 },
  ];

  it.each(invalid)('%j', (input) => {
    const result = validateRulesetFields(input);
    expect(result).not.toBeNull();
    const message = result!.message;
    expect(message).not.toMatch(/\b[a-z]+[A-Z][A-Za-z]*\b/); // a camelCase field name
    expect(message).not.toMatch(/\bband\b|teller|<=|>=/i);
  });

  it('names the streefbereik it is about', () => {
    expect(validateRulesetFields({ bandWeekend: [3, 2] })!.message).toMatch(/streefbereik weekend/i);
    expect(validateRulesetFields({}, { requireBands: true })!.message).toMatch(/streefbereik avond/i);
  });
});
