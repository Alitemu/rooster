/**
 * Vooraf invullen for the AIOS (2.22.0): what the planner filled in by hand before the roster was made
 * stays, and the solver makes the rest around it (aios-solver/main.py `vaste_diensten`). What was filled in
 * or changed after it goes whenever the roster is removed, the period goes back to open or the roster is made
 * again ("terug naar A", as the achterwacht's since 2.19.0).
 *
 * The AIOS's own copy of lib/voorafAfspraken.ts (docs/development/diensten.md, "Copied, not changed"), on the
 * same table (dienstrooster_vooraf) and the same moment (schedule_period.vooraf_vastgelegd_op): the
 * afspraken are laid down when the roster is made from GESLOTEN, from the hand rows of that moment.
 *
 * One difference: an AIOS roster made before 2.22.0 has no afspraken, and a new generation replaced the whole
 * roster then. It still does: without afspraken, made again from GEGENEREERD, nothing is kept.
 */

import { randomUUID } from 'crypto';
import { db } from '@/db/client';

export interface AiosVoorafRij {
  slot_id: string;
  person_id: string;
  bron: string;
}

export function aiosVoorafVastgelegd(periodId: string): boolean {
  const r = db.prepare('SELECT vooraf_vastgelegd_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
    | { vooraf_vastgelegd_op: string | null }
    | undefined;
  return Boolean(r?.vooraf_vastgelegd_op);
}

/** Every row a person put there: before the roster is made, there is nothing else. */
function handRijen(periodId: string): AiosVoorafRij[] {
  return db
    .prepare(`SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ? AND bron != 'SOLVER'`)
    .all(periodId) as AiosVoorafRij[];
}

export function aiosVoorafRijen(periodId: string): AiosVoorafRij[] {
  return db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_vooraf WHERE period_id = ?').all(periodId) as AiosVoorafRij[];
}

/**
 * What a generation keeps and builds around: from GESLOTEN the hand rows as they are, made again the
 * afspraken laid down the first time, or nothing for a roster from before 2.22.0.
 */
export function aiosAfsprakenVoorGeneratie(periodId: string, status: string): AiosVoorafRij[] {
  if (status === 'GESLOTEN') return handRijen(periodId);
  return aiosVoorafVastgelegd(periodId) ? aiosVoorafRijen(periodId) : [];
}

/** Lays the afspraken down: these rows. Inside the caller's transaction. */
export function legAiosVoorafVast(periodId: string, rijen: AiosVoorafRij[], now = new Date().toISOString()): void {
  db.prepare('DELETE FROM dienstrooster_vooraf WHERE period_id = ?').run(periodId);
  const zet = db.prepare('INSERT INTO dienstrooster_vooraf (period_id, slot_id, person_id, bron, vastgelegd_op) VALUES (?, ?, ?, ?, ?)');
  for (const r of rijen) zet.run(periodId, r.slot_id, r.person_id, r.bron, now);
  db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = ? WHERE id = ?').run(now, periodId);
}

export function vergeetAiosVooraf(periodId: string): void {
  db.prepare('DELETE FROM dienstrooster_vooraf WHERE period_id = ?').run(periodId);
  db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = NULL WHERE id = ?').run(periodId);
}

/**
 * The roster back to these rows, inside the caller's transaction: every dienst goes and they come back as
 * they were (bron included). Returns how many rows there were before.
 */
export function zetAiosRoosterTerug(periodId: string, rijen: AiosVoorafRij[], op = new Date().toISOString()): number {
  const weg = db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(periodId).changes;
  const zet = db.prepare(
    `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  );
  for (const r of rijen) zet.run(randomUUID(), periodId, r.person_id, r.slot_id, r.bron, op);
  return weg;
}

/**
 * "Rooster verwijderen" and back to open from a made roster: back to the afspraken, or with `ookVooraf`
 * (or without afspraken) every dienst empty and the afspraken forgotten. Inside the caller's transaction.
 */
export function aiosRoosterNaarVooraf(periodId: string, ookVooraf: boolean): number {
  if (ookVooraf || !aiosVoorafVastgelegd(periodId)) {
    vergeetAiosVooraf(periodId);
    return db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(periodId).changes;
  }
  return zetAiosRoosterTerug(periodId, aiosVoorafRijen(periodId));
}

export interface AiosVoorafTerug {
  datum: string;
  dienst: string;
  vooraf: string;
  nu: string | null;
}

export interface AiosVoorafOverzicht {
  /** How many diensten were filled in vooraf: they stay (or come back) as agreed. */
  aantal: number;
  /** Diensten filled in or changed by hand after the roster was made, that go. */
  handWeg: number;
  /** Afspraken that do not stand as agreed now and come back. */
  terug: AiosVoorafTerug[];
}

/**
 * What removing the roster, going back to open or making it again would do to the hand work. Before the
 * roster is made (OPEN, GESLOTEN) every row is vooraf, so nothing goes.
 */
export function aiosVoorafOverzicht(periodId: string, status: string): AiosVoorafOverzicht {
  if (status === 'OPEN' || status === 'GESLOTEN') return { aantal: handRijen(periodId).length, handWeg: 0, terug: [] };
  if (!aiosVoorafVastgelegd(periodId)) return { aantal: 0, handWeg: 0, terug: [] };
  const afspraken = new Map(aiosVoorafRijen(periodId).map((a) => [a.slot_id, a.person_id]));
  const handWeg = handRijen(periodId).filter((r) => afspraken.get(r.slot_id) !== r.person_id).length;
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
    .all(periodId) as AiosVoorafTerug[];
  return { aantal: afspraken.size, handWeg, terug };
}
