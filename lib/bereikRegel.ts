/**
 * Het streefbereik is altijd x of x+1 (2.9.0, the planner's rule): the maximum exactly one above the minimum,
 * or 0 and 0 for a kind of dienst a period does not have. The app's own default is that already
 * (lib/rosterBands.ts resolveBands: [n, n + 1], [0, 0] without diensten); a range the planner types is held to
 * it at every entry point (lib/rulesetValidation.ts, the wizard, Streefbereik aanpassen, Rooster genereren).
 * A wider range said "je krijgt 3 tot 5" and let the solver hand one person two more than another.
 *
 * No imports: client components use it too.
 */
export function bereikXofXplus1(min: number, max: number): boolean {
  return Number.isInteger(min) && Number.isInteger(max) && min >= 0 && (max === min + 1 || (min === 0 && max === 0));
}

/** The message, in the words of the screen. */
export function bereikRegelMelding(label: string): string {
  return `${label}: het streefbereik is altijd x of x+1, bijvoorbeeld 7 of 8. Het maximum is dus precies één hoger dan het minimum. Alleen 0 en 0 mag ook, als er geen diensten van die soort zijn.`;
}
