/**
 * Quarters of the AIOS follow each other (2.27.0): the AIOS's own copy of lib/periodVolgorde.ts
 * (docs/development/diensten.md, "Copied, not changed"). What an AIOS carries into a quarter comes from the last
 * published quarter before it (lib/aiosSaldo.ts). Made or published while the quarter before is not published yet,
 * this one passed over that quarter, and so did every one after it: what it left someone short was never made up.
 *
 * The quarter before is the latest one of the pool that ends before this one starts and is not in the prullenbak,
 * whatever its status.
 */

import { db } from '@/db/client';
import { periodStatusLabel } from '@/lib/aiosTeksten';

export const VORIG_KWARTAAL_CODE = 'VORIG_KWARTAAL_NIET_GEPUBLICEERD';

/** Why this quarter cannot be made or published yet, or null. */
export function vorigKwartaalOpen(period: { id: string; pool_id: string; start_datum: string }): string | null {
  const vorig = db
    .prepare(
      `SELECT naam, status FROM dienstrooster_schedule_period
       WHERE pool_id = ? AND eind_datum < ? AND verwijderd_op IS NULL AND id <> ?
       ORDER BY eind_datum DESC, start_datum DESC LIMIT 1`
    )
    .get(period.pool_id, period.start_datum, period.id) as { naam: string; status: string } | undefined;
  if (!vorig || vorig.status === 'GEPUBLICEERD') return null;
  return `Publiceer eerst het vorige kwartaal "${vorig.naam}" (nu ${periodStatusLabel(vorig.status)}) of zet het in de prullenbak. Anders klopt het saldo van dit kwartaal niet.`;
}
