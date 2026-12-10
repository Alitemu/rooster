/**
 * A change by hand to the achterwacht's roster, said on the page (2.12.0): every screen that changes who has
 * a dienst calls meldRoosterGewijzigd after it succeeded, and components/RoosterbureauWijzigingen.tsx asks
 * then what the roosterbureau does not have yet. app/roosterGewijzigdSweep.test.ts holds every screen to it.
 */

export const ROOSTER_GEWIJZIGD = 'dienstrooster:rooster-gewijzigd';
/** The whole roster went to the roosterbureau, or the roster became definitief or was withdrawn: read the notice again, without the pop-up. */
export const ROOSTERBUREAU_VERSTUURD = 'dienstrooster:roosterbureau-verstuurd';

export function meldRoosterGewijzigd(periodId: string): void {
  window.dispatchEvent(new CustomEvent(ROOSTER_GEWIJZIGD, { detail: { periodId } }));
}

export function meldRoosterbureauVerstuurd(periodId: string): void {
  window.dispatchEvent(new CustomEvent(ROOSTERBUREAU_VERSTUURD, { detail: { periodId } }));
}
