/**
 * The vooraf-afspraken of an achterwacht period (2.19.0, the planner's rule): what a planner filled in by
 * hand before the roster was generated stays; what was filled in or changed after it goes, whenever the
 * roster is removed, the period goes back to open, or the roster is generated again.
 *
 * The rows in dienstrooster_assignment cannot say which is which: a hand change is MANUAL (or OVERRIDE)
 * either way. So the afspraken are laid down when the roster is first generated from GESLOTEN: the hand
 * rows of that moment, in dienstrooster_vooraf, and the moment in schedule_period.vooraf_vastgelegd_op.
 * From then on the roster starts again from those rows: a dienst filled in after generation is gone, and a
 * vooraf dienst changed after generation comes back as it was agreed ("terug naar A"). A period without
 * them (generated before 2.19.0) keeps every hand row, as before.
 *
 * Back to open, closed again and generated: from GESLOTEN, so the afspraken are laid down anew, from the
 * hand rows of then (the restored afspraken and whatever the planner filled in while it was open).
 */

import { db } from '@/db/client';
import { clearSolverAssignments } from '@/lib/rosterGaps';

export interface VoorafRij {
  slot_id: string;
  person_id: string;
  bron: 'MANUAL' | 'OVERRIDE';
}

/** True once the afspraken were laid down for this period. */
export function voorafVastgelegd(periodId: string): boolean {
  const r = db.prepare('SELECT vooraf_vastgelegd_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
    | { vooraf_vastgelegd_op: string | null }
    | undefined;
  return Boolean(r?.vooraf_vastgelegd_op);
}

function handRijen(periodId: string): VoorafRij[] {
  return db
    .prepare(`SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ? AND bron IN ('MANUAL', 'OVERRIDE')`)
    .all(periodId) as VoorafRij[];
}

export function voorafRijen(periodId: string): VoorafRij[] {
  return db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_vooraf WHERE period_id = ?').all(periodId) as VoorafRij[];
}

/** Lays the afspraken down: the hand rows as they are now. Inside the caller's transaction. */
export function legVoorafVast(periodId: string, now = new Date().toISOString()): number {
  const rijen = handRijen(periodId);
  db.prepare('DELETE FROM dienstrooster_vooraf WHERE period_id = ?').run(periodId);
  const zet = db.prepare('INSERT INTO dienstrooster_vooraf (period_id, slot_id, person_id, bron, vastgelegd_op) VALUES (?, ?, ?, ?, ?)');
  for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, r.bron, now);
  db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = ? WHERE id = ?').run(now, periodId);
  return rijen.length;
}

/** Forgets them: "Rooster verwijderen" with the hand rows too is a clean start. */
export function vergeetVooraf(periodId: string): void {
  db.prepare('DELETE FROM dienstrooster_vooraf WHERE period_id = ?').run(periodId);
  db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = NULL WHERE id = ?').run(periodId);
}

/**
 * What a generation starts from: the afspraken when the roster is generated again and they were laid
 * down, otherwise the hand rows as they are (the first generation, or a period from before 2.19.0).
 */
export function afsprakenVoorGeneratie(periodId: string, status: string): VoorafRij[] {
  return status === 'GEGENEREERD' && voorafVastgelegd(periodId) ? voorafRijen(periodId) : handRijen(periodId);
}

/**
 * The roster back to the afspraken, inside the caller's transaction: every dienst goes and the afspraken
 * come back. Without afspraken only the solver's diensten go, as before 2.19.0. Counts what went that
 * was not an afspraak as it stands, and how many afspraken came back changed or gone.
 */
export function herstelNaarVooraf(periodId: string): { weg: number; terug: number } {
  if (!voorafVastgelegd(periodId)) return { weg: clearSolverAssignments(periodId), terug: 0 };
  const nu = db.prepare('SELECT slot_id, person_id FROM dienstrooster_assignment WHERE schedule_version_id = ?').all(periodId) as Array<{
    slot_id: string;
    person_id: string;
  }>;
  const afspraken = voorafRijen(periodId);
  const sleutel = (r: { slot_id: string; person_id: string }) => `${r.slot_id}|${r.person_id}`;
  const afgesproken = new Set(afspraken.map(sleutel));
  const staat = new Set(nu.map(sleutel));
  db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(periodId);
  const zet = db.prepare(
    `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  );
  const op = new Date().toISOString();
  for (const a of afspraken) zet.run(crypto.randomUUID(), periodId, a.person_id, a.slot_id, a.bron, op);
  return { weg: nu.filter((r) => !afgesproken.has(sleutel(r))).length, terug: afspraken.filter((a) => !staat.has(sleutel(a))).length };
}

export interface VoorafTerug {
  datum: string;
  dienst: string;
  vooraf: string;
  nu: string | null;
}

export interface VoorafOverzicht {
  vastgelegd: boolean;
  /** Diensten filled in or changed by hand after generation that go (not the solver's). */
  handWeg: number;
  /** Afspraken that do not stand as agreed now and come back. */
  terug: VoorafTerug[];
}

/** What removing the roster, going back to open or generating again would do to the hand work. */
export function voorafOverzicht(periodId: string): VoorafOverzicht {
  if (!voorafVastgelegd(periodId)) return { vastgelegd: false, handWeg: 0, terug: [] };
  const afspraken = new Map(voorafRijen(periodId).map((a) => [a.slot_id, a.person_id]));
  const hand = handRijen(periodId).filter((r) => afspraken.get(r.slot_id) !== r.person_id);
  const terug = db
    .prepare(
      `SELECT sl.datum, st.naam AS dienst, pv.codenaam AS vooraf, pn.codenaam AS nu
       FROM dienstrooster_vooraf v
       JOIN dienstrooster_shift_slot sl ON sl.id = v.slot_id
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       JOIN dienstrooster_person pv ON pv.id = v.person_id
       LEFT JOIN dienstrooster_assignment a ON a.schedule_version_id = v.period_id AND a.slot_id = v.slot_id
       LEFT JOIN dienstrooster_person pn ON pn.id = a.person_id
       WHERE v.period_id = ? AND (a.person_id IS NULL OR a.person_id != v.person_id)
       ORDER BY sl.datum, st.naam`
    )
    .all(periodId) as VoorafTerug[];
  return { vastgelegd: true, handWeg: hand.length, terug };
}
