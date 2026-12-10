/**
 * What a dienst on a participant's page of the achterwacht gets behind it (2.11.0, 2.12.0): "Dienst ruilen" on
 * a definitief roster for a dienst today or later; for one already past the same button, grey and unusable,
 * with "Al geweest" under it (the planner's wish: swapping a past dienst cannot be done, and the page says
 * why); on a voorlopig roster nothing. The same bounds the server holds a request to
 * (lib/swapEligibility.ts checkSwapAllowed: a dienst today may not have started yet), so the button never
 * opens a request the server refuses on the date alone. A past dienst taken over at the last minute is the
 * planner's to put right, by hand.
 */
export type RuilKnop = 'RUILEN' | 'GEWEEST' | 'GEEN';

export function ruilKnop(datum: string, definitief: boolean, vandaag: string): RuilKnop {
  if (!definitief) return 'GEEN';
  return datum >= vandaag ? 'RUILEN' : 'GEWEEST';
}
