/**
 * Whether a dienst on a participant's page of the achterwacht gets "Dienst ruilen" behind it (2.11.0): only
 * on a definitief roster, and only today or later. The same bounds the server holds a request to
 * (lib/swapEligibility.ts checkSwapAllowed: a dienst today may not have started yet), so the button never
 * opens a request the server refuses on the date alone.
 */
export function dienstRuilbaar(datum: string, definitief: boolean, vandaag: string): boolean {
  return definitief && datum >= vandaag;
}
