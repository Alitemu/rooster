/**
 * Everyone's streefbereik as the roster was made with (2.29.0), held next to their deelnamefactor
 * (dienstrooster_period_factor, lib/deelnamefactor.ts).
 *
 * It was worked out again every time it was asked for, from the memberships of that moment. Someone whose Geldig
 * tot was moved out after the roster was made, or who was in service again after all, then owed diensten for weeks
 * the solver had divided over the others: a debt for the next period nobody had done fewer for. Held: the band per
 * counter before the saldo (that is in the ledger, which takes no changes once there is a roster), the part of the
 * period they were counted for, and for a fellow the weekend days they had left open.
 *
 * Someone who takes part in less of the period than the roster was made with is the exception: they owe their part
 * of it only (lib/rosterBands.ts eigenBereiken). A roster from before 2.29.0 holds nothing here and is worked out
 * as it always was.
 */

import { db } from '@/db/client';
import type { Band, Teller } from './rosterBands';

export interface VastBereik {
  /** The part of the period the roster counted them for. */
  dekking: number;
  /** Per counter the band before the saldo. */
  basis: Record<Teller, Band>;
  /** A fellow: how many weekend days they had left open. Null for the others. */
  fellow: number | null;
}

/** What the period's roster was made with, per person. Empty without a roster, as bevrorenFactoren. */
export function vasteBereiken(periodId: string): Map<string, VastBereik> {
  const rijen = db
    .prepare(
      `SELECT f.person_id, f.dekking, f.bereik_json FROM dienstrooster_period_factor f
       JOIN dienstrooster_schedule_period p ON p.id = f.period_id
       WHERE f.period_id = ? AND p.status IN ('GEGENEREERD', 'GEPUBLICEERD') AND f.bereik_json IS NOT NULL`
    )
    .all(periodId) as Array<{ person_id: string; dekking: number; bereik_json: string }>;
  return new Map(rijen.map((r) => [r.person_id, { dekking: r.dekking, ...(JSON.parse(r.bereik_json) as Omit<VastBereik, 'dekking'>) }]));
}

/**
 * Holds them for the roster being made, on the rows legFactorenVast just wrote. A generation that comes to
 * nothing puts the earlier ones back with the factors (zetFactorenTerug).
 */
export function legBereikenVast(periodId: string, bereiken: ReadonlyMap<string, VastBereik>): void {
  const zet = db.prepare('UPDATE dienstrooster_period_factor SET dekking = ?, bereik_json = ? WHERE period_id = ? AND person_id = ?');
  db.transaction(() => {
    for (const [personId, { dekking, basis, fellow }] of bereiken) zet.run(dekking, JSON.stringify({ basis, fellow }), periodId, personId);
  })();
}
