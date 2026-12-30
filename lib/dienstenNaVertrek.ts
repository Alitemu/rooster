/**
 * Diensten of an achterwacht roster on the name of somebody who does not take part that day (2.103.0): their Geldig
 * tot moved forward, or their membership was removed, after the roster was made. The roster does not change with it,
 * so such a dienst is unmanned while it looks filled. The period page names them until each has somebody else, the
 * roster marks them and the start page counts them. The app proposes nobody: the planner decides.
 *
 * Only from today on: one that has been is history. The AIOS has its own copy (lib/aiosDienstenNaVertrek.ts).
 */

import { db } from '@/db/client';
import { localIsoDate } from './localDate';

export interface DienstNaVertrek {
  slot_id: string;
  datum: string;
  teller: string;
  codenaam: string;
}

export function dienstenNaVertrek(periodId: string, vanaf: string = localIsoDate()): DienstNaVertrek[] {
  return db
    .prepare(
      `SELECT s.id AS slot_id, s.datum, st.teller, p.codenaam
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       JOIN dienstrooster_person p ON p.id = a.person_id
       JOIN dienstrooster_schedule_period sp ON sp.id = a.schedule_version_id
       WHERE a.schedule_version_id = ? AND sp.status IN ('GEGENEREERD', 'GEPUBLICEERD') AND s.datum >= ?
         AND NOT EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership pm
           WHERE pm.pool_id = sp.pool_id AND pm.person_id = a.person_id AND pm.geldig_vanaf <= s.datum AND pm.geldig_tot >= s.datum)
       ORDER BY s.datum, st.teller`
    )
    .all(periodId, vanaf) as DienstNaVertrek[];
}
