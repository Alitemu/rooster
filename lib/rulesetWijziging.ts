/**
 * The settings a planner changes for one period (window, streefbereik, budgets, search method and weights),
 * laid over the period's frozen ruleset. Two ways in: PATCH /api/periods/[id]/ruleset for a period without a
 * roster, and generate-roster itself, which makes the roster with them and saves them together with it (2.27.0).
 */

export interface BlockBudgetPerTeller {
  AVOND: { maxFraction: number };
  WEEKEND: { maxFraction: number };
  FEESTDAG: { maxFraction: number };
  parttimeExempt: boolean;
}

export interface RulesetWijziging {
  windowWeeks?: number;
  windowWeeksAvond?: number;
  windowWeeksWeekendFeestdag?: number;
  bandAvond?: [number, number];
  bandWeekend?: [number, number];
  bandFeestdag?: [number, number];
  blockBudget?: BlockBudgetPerTeller;
  softBlockBudget?: BlockBudgetPerTeller;
  softBlockPenalty?: number;
  bandDeviationPenalty?: number[];
  bandDeviationMultiplier?: number;
  shortfallWeight?: number;
  bandImbalanceWeight?: number;
  preferenceRewardWeight?: number;
  objectiveMode?: 'weighted' | 'lexicographic' | 'multi_start' | 'randomized';
  maxAttempts?: number;
  randomizedVariant?: 'medewerker' | 'dagen';
}

/** Every field a planner may change here; anything else in the request is left out, and the rest of the ruleset stays. */
const VELDEN = [
  'windowWeeks',
  'windowWeeksAvond',
  'windowWeeksWeekendFeestdag',
  'bandAvond',
  'bandWeekend',
  'bandFeestdag',
  'blockBudget',
  'softBlockBudget',
  'softBlockPenalty',
  'bandDeviationPenalty',
  'bandDeviationMultiplier',
  'shortfallWeight',
  'bandImbalanceWeight',
  'preferenceRewardWeight',
  'objectiveMode',
  'maxAttempts',
  'randomizedVariant',
] as const satisfies ReadonlyArray<keyof RulesetWijziging>;

/** The frozen settings as they are, and with the change over them. */
export function metWijziging(
  bevroren: string | null,
  wijziging: RulesetWijziging
): { oud: Record<string, unknown>; nieuw: Record<string, unknown> } {
  let oud: Record<string, unknown> = {};
  if (bevroren) {
    try {
      oud = JSON.parse(bevroren);
    } catch {
      // Corrupt frozen JSON - proceed with an empty base rather than fail.
    }
  }
  const nieuw = { ...oud };
  for (const veld of VELDEN) if (wijziging[veld] !== undefined) nieuw[veld] = wijziging[veld];
  return { oud, nieuw };
}
