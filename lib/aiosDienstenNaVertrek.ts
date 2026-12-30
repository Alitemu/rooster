/**
 * Diensten of an AIOS roster on the name of an AIOS who does not take part that day (2.103.0): Geldig tot moved
 * forward, or the membership was removed, after the roster was made. The AIOS's own copy of lib/dienstenNaVertrek.ts
 * (docs/development/diensten.md, "Copied, not changed"). The app proposes nobody: the planner decides.
 *
 * Only from today on: one that has been is history.
 */

import { db } from '@/db/client';
import { localIsoDate } from '@/lib/localDate';

export interface AiosDienstNaVertrek {
  slot_id: string;
  datum: string;
  naam: string;
  codenaam: string;
}

export function aiosDienstenNaVertrek(periodId: string, vanaf: string = localIsoDate()): AiosDienstNaVertrek[] {
  return db
    .prepare(
      `SELECT s.id AS slot_id, s.datum, st.naam, p.codenaam
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       JOIN dienstrooster_person p ON p.id = a.person_id
       JOIN dienstrooster_schedule_period sp ON sp.id = a.schedule_version_id
       WHERE a.schedule_version_id = ? AND sp.status IN ('GEGENEREERD', 'GEPUBLICEERD') AND s.datum >= ?
         AND NOT EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership pm
           WHERE pm.pool_id = sp.pool_id AND pm.person_id = a.person_id AND pm.geldig_vanaf <= s.datum AND pm.geldig_tot >= s.datum)
       ORDER BY s.datum, st.start_tijd`
    )
    .all(periodId, vanaf) as AiosDienstNaVertrek[];
}
