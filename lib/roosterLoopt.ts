/**
 * Whether diensten of this roster have been (2.27.0): its publication is then not taken back any more. Taken
 * back, the roster could be made again, which put other names on diensten people had worked, and the saldo of
 * the next period moved with them. What is wrong is put right by hand, dienst by dienst. The AIOS has its own
 * copy (lib/aiosPublicatie.ts).
 */

import { db } from '@/db/client';
import { localIsoDate } from './localDate';

export const INTREKKEN_DICHT = 'Intrekken kan niet meer, want er zijn al diensten geweest. Een losse dienst wijzig je met de hand in het rooster.';

/** A dienst today may not have started yet, so it does not count (as in lib/swapEligibility.ts). */
export function dienstenGeweest(periodId: string, now: Date = new Date()): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM dienstrooster_assignment a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         WHERE a.schedule_version_id = ? AND s.datum < ? LIMIT 1`
      )
      .get(periodId, localIsoDate(now))
  );
}
