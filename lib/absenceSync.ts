/**
 * Absence -> availability sync
 *
 * An absence (vacation/sick leave/leave) is a date range; the actual
 * blocking happens as ABSOLUUT availability rows with source=ABSENCE, one
 * per matching shift_slot, linked back via bron_absence_id. This mirrors
 * lib/parttimeSync.ts exactly - the same reconcile-by-date-range approach,
 * just against a fixed [van_datum, tot_datum] range instead of a recurring
 * weekday rule. Without this, registering an absence recorded nothing
 * against any shift slot and could never actually keep someone off the
 * roster during it.
 *
 * Shared by the absences routes (create/update/delete) and the period
 * open/generate-slots routes (backfill for existing absences when a
 * period's slots are first created).
 */

import { db } from '@/db/client';
import { getOpenPeriodsForPerson, releaseSourceAvailability, type DagBereik } from '@/lib/parttimeSync';
import { isAiosPool } from '@/lib/aiosPeriod';
import { restoreFellowBlocks } from '@/lib/fellowBlocks';

export interface AbsenceRow {
  id: string;
  person_id: string;
  van_datum: string;
  tot_datum: string;
}

interface SlotForMatching {
  id: string;
  datum: string;
}

export interface SyncResult {
  inserted: number;
  deleted: number;
  skippedManualConflicts: number;
  periodsAffected: string[];
}

const ALLE_DAGEN: DagBereik = ['0000-00-00', '9999-99-99'];

/** Pure matching: which of these slots fall within the absence's date range? */
export function matchSlotsToAbsence(absence: Pick<AbsenceRow, 'van_datum' | 'tot_datum'>, slots: SlotForMatching[]): string[] {
  return slots
    .filter((slot) => slot.datum >= absence.van_datum && slot.datum <= absence.tot_datum)
    .map((slot) => slot.id);
}

/**
 * Reconciles one absence's ABSENCE rows against one period's slots: deletes
 * stale rows this absence owns, inserts missing ones, and takes over or
 * skips a slot that already has a row (a person can only have one per
 * slot, availability_uniq): a part-time or fellow block, and a softer
 * marking the person made by hand (liever niet, voorkeur), become this
 * absence's block; a day the person blocked by hand, or another absence's
 * day, is left as it is - it is blocked already.
 *
 * The softer marking has to give way: left alone, a vacation day marked
 * "liever niet" earlier stayed soft, and the solver could put someone on
 * it during their vacation. What they marked there is gone once the
 * absence is removed again; the day is then simply open.
 *
 * `alleen`: these days of the period and no others (lib/verlofNaSluiten.ts).
 */
export function reconcileAbsenceForPeriod(absence: AbsenceRow, periodId: string, alleen: DagBereik = ALLE_DAGEN): SyncResult {
  const slots = db
    .prepare('SELECT id, datum FROM dienstrooster_shift_slot WHERE period_id = ? AND datum BETWEEN ? AND ?')
    .all(periodId, ...alleen) as SlotForMatching[];

  const targetSlotIds = new Set(matchSlotsToAbsence(absence, slots));

  const currentRows = db
    .prepare(
      `SELECT a.slot_id FROM dienstrooster_availability a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       WHERE a.bron_absence_id = ? AND s.period_id = ? AND s.datum BETWEEN ? AND ?`
    )
    .all(absence.id, periodId, ...alleen) as Array<{ slot_id: string }>;
  const currentSlotIds = new Set(currentRows.map((r) => r.slot_id));

  const toDelete = [...currentSlotIds].filter((id) => !targetSlotIds.has(id));
  if (toDelete.length > 0) {
    const placeholders = toDelete.map(() => '?').join(',');
    db.prepare(
      `DELETE FROM dienstrooster_availability WHERE bron_absence_id = ? AND slot_id IN (${placeholders})`
    ).run(absence.id, ...toDelete);
    restoreFellowBlocks(absence.person_id, toDelete);
  }

  const toCheck = [...targetSlotIds].filter((id) => !currentSlotIds.has(id));
  let skippedManualConflicts = 0;
  let inserted = 0;

  if (toCheck.length > 0) {
    const existingStmt = db.prepare(
      'SELECT source, fellow_blok, blocking_level FROM dienstrooster_availability WHERE person_id = ? AND slot_id = ?'
    );
    const insertStmt = db.prepare(
      `INSERT INTO dienstrooster_availability
       (id, person_id, slot_id, blocking_level, source, bron_absence_id, aangemaakt_op)
       VALUES (?, ?, ?, 'ABSOLUUT', 'ABSENCE', ?, ?)`
    );
    // A part-time pattern's block is a standing weekly rule with no date
    // of its own; a registered absence is the more specific, more
    // informative reason for that particular day. Re-tagging the slot
    // (instead of leaving it looking like an ordinary recurring pattern
    // day) is what makes a vacation that happens to fall on a pattern day
    // actually show up as a vacation - without it, the day stays blocked
    // either way, but the participant sees no sign their absence was ever
    // registered. bron_pattern_id is cleared so the pattern's own
    // reconcile no longer treats this slot as one of its own (it would
    // otherwise delete this now-ABSENCE row the next time the pattern is
    // edited, since the slot would look "stale" from the pattern's side).
    const takeOverStmt = db.prepare(
      `UPDATE dienstrooster_availability
       SET blocking_level = 'ABSOLUUT', source = 'ABSENCE', bron_absence_id = ?, bron_pattern_id = NULL, fellow_blok = 0
       WHERE person_id = ? AND slot_id = ?`
    );
    const now = new Date().toISOString();

    for (const slotId of toCheck) {
      const existing = existingStmt.get(absence.person_id, slotId) as
        | { source: string; fellow_blok: number; blocking_level: string | null }
        | undefined;
      if (existing) {
        // A fellow's weekend block (lib/fellows.ts) is taken over the same
        // way: otherwise unticking "fellow" would delete it and leave the
        // vacation day open. So is a softer marking made by hand (see the
        // doc comment above).
        const softManual = existing.source === 'MANUAL' && existing.blocking_level !== 'ABSOLUUT';
        if (existing.source === 'PARTTIME' || existing.fellow_blok || softManual) {
          takeOverStmt.run(absence.id, absence.person_id, slotId);
          inserted++;
        } else {
          skippedManualConflicts++;
        }
        continue;
      }
      insertStmt.run(crypto.randomUUID(), absence.person_id, slotId, absence.id, now);
      inserted++;
    }
  }

  return {
    inserted,
    deleted: toDelete.length,
    skippedManualConflicts,
    periodsAffected: inserted > 0 || toDelete.length > 0 ? [periodId] : [],
  };
}

/**
 * Reconciles one absence's availability rows across every OPEN period the
 * absence's person currently belongs to. Idempotent - safe to call after
 * every absence create/update.
 */
export function syncAvailabilityForAbsence(absenceId: string): SyncResult {
  const absence = db
    .prepare('SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence WHERE id = ?')
    .get(absenceId) as AbsenceRow | undefined;

  if (!absence) {
    return { inserted: 0, deleted: 0, skippedManualConflicts: 0, periodsAffected: [] };
  }

  const periodIds = getOpenPeriodsForPerson(absence.person_id);

  const result: SyncResult = { inserted: 0, deleted: 0, skippedManualConflicts: 0, periodsAffected: [] };

  const run = db.transaction(() => {
    for (const periodId of periodIds) {
      const periodResult = reconcileAbsenceForPeriod(absence, periodId);
      result.inserted += periodResult.inserted;
      result.deleted += periodResult.deleted;
      result.skippedManualConflicts += periodResult.skippedManualConflicts;
      result.periodsAffected.push(...periodResult.periodsAffected);
    }
  });
  run();

  return result;
}

/**
 * Reconciles every one of a person's own absences - the absence-side
 * counterpart to lib/parttimeSync.ts's syncPatternsForPerson. Clearing a
 * MANUAL block (or anything else) can free up a slot a still-registered
 * absence would otherwise cover but was skipped for when that block got
 * there first; nothing else re-runs the absence side of that
 * reconciliation, so without this the slot is left with no availability
 * row at all even though the absence still nominally applies to it.
 */
export function syncAbsencesForPerson(personId: string): SyncResult {
  const absences = db
    .prepare('SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence WHERE person_id = ?')
    .all(personId) as AbsenceRow[];

  const result: SyncResult = { inserted: 0, deleted: 0, skippedManualConflicts: 0, periodsAffected: [] };
  const ronde = () => {
    for (const absence of absences) {
      const absenceResult = syncAvailabilityForAbsence(absence.id);
      result.inserted += absenceResult.inserted;
      result.deleted += absenceResult.deleted;
      result.skippedManualConflicts += absenceResult.skippedManualConflicts;
      result.periodsAffected.push(...absenceResult.periodsAffected);
    }
  };
  ronde();
  // A day one absence let go of may be in another that came earlier in the round and found it taken (2.27.0).
  if (result.deleted > 0) ronde();
  return result;
}

/**
 * Releases this absence's availability rows before the absence row itself
 * is deleted - removed where the period still accepts input, kept (just
 * unlinked) where its input is already frozen. See
 * lib/parttimeSync.ts's releaseSourceAvailability.
 */
export function removeAbsenceAvailability(absenceId: string): { deleted: number; kept: number } {
  return releaseSourceAvailability('bron_absence_id', absenceId);
}

/**
 * Backfills ABSENCE rows for every pool member's absences, scoped to one
 * period. Called after a period's slots are (re)generated so absences
 * registered before the period opened still take effect - mirrors
 * lib/parttimeSync.ts's syncAvailabilityForPeriod. Also an absence that has
 * days here but was moved out of the period while it was closed (2.27.0).
 */
export function syncAvailabilityForPeriod(periodId: string): { inserted: number; absencesProcessed: number } {
  const period = db
    .prepare('SELECT pool_id, status, start_datum, eind_datum FROM dienstrooster_schedule_period WHERE id = ?')
    .get(periodId) as { pool_id: string; status: string; start_datum: string; eind_datum: string } | undefined;

  // Not an AIOS period (lib/parttimeSync.ts openPeriodsForPerson).
  if (!period || period.status !== 'OPEN' || isAiosPool(period.pool_id)) {
    return { inserted: 0, absencesProcessed: 0 };
  }

  const absences = db
    .prepare(
      `SELECT DISTINCT ab.id, ab.person_id, ab.van_datum, ab.tot_datum
       FROM dienstrooster_absence ab
       JOIN dienstrooster_pool_membership pm ON pm.person_id = ab.person_id
       JOIN dienstrooster_person p ON p.id = ab.person_id
       WHERE pm.pool_id = ?
         AND ((ab.van_datum <= ? AND ab.tot_datum >= ?) OR EXISTS (
           SELECT 1 FROM dienstrooster_availability av JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
           WHERE av.bron_absence_id = ab.id AND s.period_id = ?))
         AND pm.geldig_vanaf <= ? AND pm.geldig_tot >= ?
         AND p.actief = 1`
    )
    .all(period.pool_id, period.eind_datum, period.start_datum, periodId, period.eind_datum, period.start_datum) as AbsenceRow[];

  let inserted = 0;
  const run = db.transaction(() => {
    let losgelaten = 0;
    const ronde = () => {
      for (const absence of absences) {
        const r = reconcileAbsenceForPeriod(absence, periodId);
        inserted += r.inserted;
        losgelaten += r.deleted;
      }
    };
    ronde();
    // As in syncAbsencesForPerson: a day let go of may be in another absence.
    if (losgelaten > 0) ronde();
  });
  run();

  return { inserted, absencesProcessed: absences.length };
}
