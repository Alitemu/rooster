/**
 * Which colleagues' shifts can someone ask to swap for, and how likely is
 * each colleague to say yes?
 *
 * A swap hands the colleague the requester's offered shift. How they stand
 * towards THAT day is what decides whether the request has a chance: a
 * colleague who blocked it will almost certainly decline, one who marked
 * it as a voorkeur may well be glad to. The swap dialog used to list every
 * same-type shift in date order with none of that visible, so a requester
 * had no way to aim for a colleague likely to agree.
 *
 * KORT_OP_ELKAAR: the colleague would end up with two shifts close
 * together - in the same week, or within the window between shifts. That
 * is allowed (their own call, see lib/swapWindowRule.ts), just less
 * likely to get a yes. Whether the REQUESTER would end up that way is
 * reported separately (requester_te_dichtbij): it is the requester's own
 * choice, so it doesn't say anything about the colleague.
 *
 * Without who it is (2.27.0, the user's choice): how a colleague stands
 * towards a day is their preference, so it never goes out next to their
 * codenaam or id. The requester sees the shift and the group it is in, and
 * learns who it was once the swap is approved.
 */

import { db } from '@/db/client';
import { checkSwapAllowed } from './swapEligibility';
import { swapWindowConflicts } from './swapWindowRule';
import { swapMembershipProblem } from './membershipWindow';
import { eigenBlokkadeOp } from './swapEigenBlokkade';

export type SwapCandidateCategory =
  | 'VOORKEUR'
  | 'BESCHIKBAAR'
  | 'LIEVER_NIET'
  | 'KORT_OP_ELKAAR'
  | 'GEBLOKKEERD';

/** Most promising first - the order the dialog groups them in. */
export const SWAP_CANDIDATE_ORDER: SwapCandidateCategory[] = [
  'VOORKEUR',
  'BESCHIKBAAR',
  'LIEVER_NIET',
  'KORT_OP_ELKAAR',
  'GEBLOKKEERD',
];

export interface SwapCandidate {
  slot_id: string;
  datum: string;
  teller: string;
  category: SwapCandidateCategory;
  /** The requester would end up with two shifts close together. */
  requester_te_dichtbij: boolean;
  /** The requester blocked that day themselves: allowed, with a warning (lib/swapEigenBlokkade.ts). */
  requester_geblokkeerd: boolean;
  /**
   * The requester already has an open request offering this same shift
   * for this one. Offering one shift to several colleagues is fine (first
   * to approve wins, lib/swapLifecycle.ts), asking the same one twice is
   * refused by the create route.
   */
  al_gevraagd: boolean;
}

export type SwapCandidatesResult =
  | { ok: true; candidates: SwapCandidate[] }
  | { ok: false; status: number; message: string };

export function getSwapCandidates(
  requesterId: string,
  periodId: string,
  offeredSlotId: string,
  now: Date = new Date()
): SwapCandidatesResult {
  const period = db
    .prepare('SELECT status, pool_id, definitief_op FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { status: string; pool_id: string; definitief_op: string | null } | undefined;
  if (!period) return { ok: false, status: 404, message: 'Periode niet gevonden' };

  const offered = db
    .prepare(
      `SELECT s.id, s.datum, s.iso_jaar, s.iso_week, st.teller
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ? AND a.person_id = ? AND a.slot_id = ?`
    )
    .get(periodId, requesterId, offeredSlotId) as
    | { id: string; datum: string; iso_jaar: number; iso_week: number; teller: string }
    | undefined;
  if (!offered) return { ok: false, status: 400, message: 'Je hebt de aangeboden dienst niet toegewezen gekregen' };

  const eligibility = checkSwapAllowed({ periodStatus: period.status, definitiefOp: period.definitief_op, slotDates: [offered.datum] }, now);
  if (!eligibility.allowed) return { ok: false, status: 403, message: eligibility.message! };

  const others = db
    .prepare(
      `SELECT a.slot_id, s.datum, st.teller, a.person_id
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE a.schedule_version_id = ? AND a.person_id != ? AND st.teller = ?
       ORDER BY s.datum, a.slot_id`
    )
    .all(periodId, requesterId, offered.teller) as Array<{ slot_id: string; datum: string; teller: string; person_id: string }>;

  const alGevraagd = new Set(
    (
      db
        .prepare(
          `SELECT gevraagde_slot_id FROM dienstrooster_swap_request
           WHERE periode_id = ? AND aanvrager_person_id = ? AND aangeboden_slot_id = ? AND status = 'PENDING'`
        )
        .all(periodId, requesterId, offered.id) as Array<{ gevraagde_slot_id: string }>
    ).map((r) => r.gevraagde_slot_id)
  );

  const preferenceStmt = db.prepare(
    'SELECT blocking_level FROM dienstrooster_availability WHERE person_id = ? AND slot_id = ?'
  );
  const sameWeekStmt = db.prepare(
    `SELECT 1 FROM dienstrooster_assignment a
     JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
     WHERE a.schedule_version_id = ? AND a.person_id = ? AND a.slot_id != ?
       AND s.iso_jaar = ? AND s.iso_week = ?
     LIMIT 1`
  );

  const candidates: SwapCandidate[] = [];
  for (const other of others) {
    // Same rule as the create route: a shift already behind us can't be
    // swapped, so it is not offered at all.
    if (!checkSwapAllowed({ periodStatus: period.status, definitiefOp: period.definitief_op, slotDates: [other.datum] }, now).allowed) continue;
    // Nor one that would hand a shift to someone not taking part that day.
    if (swapMembershipProblem(period.pool_id, requesterId, other.person_id, offered.datum, other.datum)) continue;
    const conflicts = swapWindowConflicts({
      periodId,
      requesterPersonId: requesterId,
      respondentPersonId: other.person_id,
      offeredSlotId: offered.id,
      requestedSlotId: other.slot_id,
    });
    const level = (preferenceStmt.get(other.person_id, offered.id) as { blocking_level: string | null } | undefined)
      ?.blocking_level;
    // Same week counts too, even when the window itself is set to 0.
    const sameWeek = Boolean(
      sameWeekStmt.get(periodId, other.person_id, other.slot_id, offered.iso_jaar, offered.iso_week)
    );

    const category: SwapCandidateCategory =
      level === 'ABSOLUUT'
        ? 'GEBLOKKEERD'
        : conflicts.respondentTooClose || sameWeek
          ? 'KORT_OP_ELKAAR'
          : level === 'LIEVER_NIET'
            ? 'LIEVER_NIET'
            : level === 'VOORKEUR'
              ? 'VOORKEUR'
              : 'BESCHIKBAAR';
    candidates.push({
      // Field by field: person_id stays here (see the top of this file).
      slot_id: other.slot_id,
      datum: other.datum,
      teller: other.teller,
      category,
      requester_te_dichtbij: conflicts.requesterTooClose,
      // A day the requester blocked stays in the list, marked: the dialog warns (lib/swapEigenBlokkade.ts).
      requester_geblokkeerd: eigenBlokkadeOp(requesterId, other.slot_id),
      al_gevraagd: alGevraagd.has(other.slot_id),
    });
  }

  return { ok: true, candidates };
}
