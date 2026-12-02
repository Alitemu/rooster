/**
 * Validation for `person.codenaam`.
 *
 * The codenaam is the only identifier this application has for a person -
 * there are no names, e-mail addresses or phone numbers anywhere - so it
 * travels further than most fields. The rule itself lives in
 * lib/vrijeTekst.ts, which `schedule_period.naam` uses too; this module
 * only pins down what "short enough" means for a codenaam and keeps the
 * Dutch wording of its error messages.
 */

import { validateSingleLine } from './vrijeTekst';

/** Long enough for a real pseudonym, short enough for a mobile grid cell. */
export const CODENAAM_MAX_LENGTH = 40;

/**
 * The codenamen the mail flow's Excel lists keep for itself (2.9.1, audit of 2.9.0): Planner (the planner's
 * own mails, the CC of a swap passed on, the reminder for definitief) and Roosterbureau (a swap passed on).
 * The same in both diensten (lib/swapMailDetails.ts, lib/aiosRuilen.ts DOORGEVEN_AAN and DOORGEVEN_CC_PLANNER;
 * lib/codenaam.test.ts holds them equal). A staff member called so would have their mails, with their
 * personal link, sent to the planner's or the roosterbureau's address: never given to a staff member, in any
 * capitals, neither by Toevoegen nor by Codenaam wijzigen. A login may carry one (it gets no such mails).
 */
export const GERESERVEERDE_CODENAMEN = ['Planner', 'Roosterbureau'] as const;

/** The message when this codenaam is one of the flow's own, otherwise null. */
export function gereserveerdeCodenaamMelding(codenaam: string): string | null {
  const naam = GERESERVEERDE_CODENAMEN.find((g) => g.toLowerCase() === codenaam.trim().toLowerCase());
  if (!naam) return null;
  return naam === 'Planner'
    ? 'De codenaam Planner is voor de mails aan de planner. Kies een andere codenaam.'
    : 'De codenaam Roosterbureau is voor de mails aan het roosterbureau. Kies een andere codenaam.';
}

export type CodenaamValidation =
  | { valid: true; codenaam: string }
  | { valid: false; message: string };

/**
 * Normalise and validate a codenaam coming from user input.
 *
 * On success it returns the trimmed value to store - callers must use that
 * one rather than the raw input, so " Persoon-01 " and "Persoon-01" can
 * never end up as two different people with a UNIQUE constraint that sees
 * no conflict.
 */
export function validateCodenaam(raw: unknown): CodenaamValidation {
  const result = validateSingleLine(raw, 'Codenaam', CODENAAM_MAX_LENGTH);
  if (!result.valid) return result;
  // The app keeps no e-mail addresses (the Power Automate flow's own sheet
  // maps codenaam to address), so one must not slip in as a codenaam.
  if (result.value.includes('@')) {
    return {
      valid: false,
      message: 'Een codenaam mag geen e-mailadres zijn. Gebruik een schuilnaam, bijvoorbeeld staf31 of aios01.',
    };
  }
  return { valid: true, codenaam: result.value };
}
