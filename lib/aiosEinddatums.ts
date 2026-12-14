/**
 * The check of the AIOS's end dates (2.23.0, the planner's wish): when the period is opened and when its roster
 * is made, the page names who stops soon according to the app, and who has no end date at all.
 *
 * Geldig tot is the only end date the app knows. An AIOS who stops earlier or later than it says is invited for
 * the wrong quarter, and a saldo that is not worked off before they leave is lost. So:
 * - `vertrek`: whose last membership of the pool ends before the end of the quarter after this one. Their saldo
 *   goes with it, in words, so the planner sees what is left to work off. Opening the period and making the
 *   roster wait for a tick: "Ik heb deze einddatums gecontroleerd" (both routes refuse without it).
 * - `zonder`: whose membership runs to the default 31-12-2099. Every AIOS stops one day, so that is almost always
 *   an end date nobody filled in. A warning only: it blocks nothing.
 *
 * The saldo itself is not spread over the quarters that are left (option b of the discussion of December 2026):
 * the solver already asks the whole saldo every quarter, so spreading it would ask less of who leaves soon, not
 * more (docs/development/aios-solver.md).
 */

import { db } from '@/db/client';
import { addDays } from '@/lib/holidays';
import { aiosDeelnemers, type AiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { aiosSaldi, aiosSaldoWoorden } from '@/lib/aiosSaldo';

/** The default of Geldig tot: no end date filled in. */
export const GEEN_EINDDATUM = '2099-12-31';

/** How far ahead "soon" is: to the end of the quarter after this one. */
export const VERTREK_DAGEN_NA_KWARTAAL = 92;

export interface AiosVertrek {
  person_id: string;
  codenaam: string;
  geldig_tot: string;
  saldo: string;
}

export interface AiosEinddatumControle {
  vertrek: AiosVertrek[];
  zonder: Array<{ person_id: string; codenaam: string }>;
}

export const EINDDATUMS_CONTROLEREN =
  'Controleer eerst de einddatums van de AIOS die binnenkort stoppen en zet het vinkje dat je dat gedaan hebt.';

export function aiosEinddatumControle(period: AiosUitnodigPeriode): AiosEinddatumControle {
  const deelnemers = aiosDeelnemers(period);
  const laatste = db.prepare('SELECT MAX(geldig_tot) AS tot FROM dienstrooster_pool_membership WHERE person_id = ? AND pool_id = ?');
  const grens = addDays(period.eind_datum, VERTREK_DAGEN_NA_KWARTAAL);
  const metEinde = deelnemers.map((p) => ({ ...p, tot: (laatste.get(p.id, period.pool_id) as { tot: string }).tot }));
  const vertrekkers = metEinde.filter((p) => p.tot < GEEN_EINDDATUM && p.tot <= grens);
  const saldi = vertrekkers.length > 0 ? aiosSaldi(period, vertrekkers.map((p) => p.id)) : new Map();
  return {
    vertrek: vertrekkers.map((p) => ({ person_id: p.id, codenaam: p.codenaam, geldig_tot: p.tot, saldo: aiosSaldoWoorden(saldi.get(p.id)!) })),
    zonder: metEinde.filter((p) => p.tot >= GEEN_EINDDATUM).map((p) => ({ person_id: p.id, codenaam: p.codenaam })),
  };
}

/** Refused while someone stops soon and the planner did not tick that they checked it. */
export function einddatumsNietGecontroleerd(period: AiosUitnodigPeriode, gecontroleerd: unknown): boolean {
  return gecontroleerd !== true && aiosEinddatumControle(period).vertrek.length > 0;
}
