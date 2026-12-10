/**
 * The AIOS's roster went to the roosterbureau as a whole (2.12.0): components/AiosPubliceren.tsx and
 * components/AiosRoosterbureauVersturen.tsx say it after a send succeeded, and
 * components/AiosRoosterbureauWijzigingen.tsx reads again what the roosterbureau does not have yet. A change by
 * hand reaches it through the period page (`versie`, raised by onHandmatig of components/AiosDienstrooster.tsx).
 * The AIOS's own copy of lib/roosterGewijzigd.ts (docs/development/diensten.md, "Copied, not changed").
 */

export const AIOS_ROOSTERBUREAU_VERSTUURD = 'dienstrooster:aios-roosterbureau-verstuurd';

export function meldAiosRoosterbureauVerstuurd(periodId: string): void {
  window.dispatchEvent(new CustomEvent(AIOS_ROOSTERBUREAU_VERSTUURD, { detail: { periodId } }));
}
