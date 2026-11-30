/**
 * Niet in dienst (2.9.0, the planner's wish): a soort of absence a staff member of the achterwacht enters
 * for days they are not in service, a stretch of unpaid leave or a secondment. Unlike a vacation those
 * days come off their dekking, as if their membership had a gap there: their streefbereik shrinks with
 * it, naar rato, and the others share what they do not do (lib/coverageFactor.ts combinedMembership,
 * lib/rosterBands.ts loadPeriodMembers). The days are blocked like any absence (lib/absenceSync.ts).
 *
 * The planner sees it in Status voorkeuren and can remove it, which gives the days back to the dekking.
 * The AIOS has no such soort: its roster counts by Geldig vanaf and Geldig tot only.
 */
import { db } from '@/db/client';
import { nietInDienstDagen } from './coverageFactor';
import { deadlinePassed } from './periodInputGate';

export const NIET_IN_DIENST = 'NIET_IN_DIENST';

export interface NietInDienstRange {
  id: string;
  person_id: string;
  van_datum: string;
  tot_datum: string;
}

/** The NIET_IN_DIENST absences of these people overlapping [van, tot], oldest first. */
export function nietInDienstRanges(personIds: string[], van: string, tot: string): NietInDienstRange[] {
  if (personIds.length === 0) return [];
  return db
    .prepare(
      `SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence
       WHERE soort = 'NIET_IN_DIENST' AND van_datum <= ? AND tot_datum >= ?
         AND person_id IN (${personIds.map(() => '?').join(',')})
       ORDER BY van_datum, id`
    )
    .all(tot, van, ...personIds) as NietInDienstRange[];
}

/** Per person the days of [van, tot] they are not in service; someone without any is not in the map. */
export function laadNietInDienst(personIds: string[], van: string, tot: string): Map<string, Set<string>> {
  const perPersoon = new Map<string, NietInDienstRange[]>();
  for (const r of nietInDienstRanges(personIds, van, tot)) perPersoon.set(r.person_id, [...(perPersoon.get(r.person_id) ?? []), r]);
  return new Map([...perPersoon].map(([id, ranges]) => [id, nietInDienstDagen(ranges, van, tot)]));
}

/**
 * The first period this range touches whose preferences are no longer open (2.9.0, the planner's choice:
 * "alleen zolang de periode open staat"): past its deadline, closed, or with a roster. Niet in dienst
 * changes the streefbereik of everyone in it, so it is entered, changed or taken back by the staff member
 * only while that period takes preferences. The planner can still remove it (Status voorkeuren), or set
 * Geldig vanaf and Geldig tot. A period in setup or in the prullenbak, or an AIOS period, does not count.
 */
export function nietInDienstGeslotenPeriode(personId: string, van: string, tot: string, now: Date = new Date()): string | null {
  const perioden = db
    .prepare(
      `SELECT DISTINCT sp.naam, sp.status, sp.deadline, sp.start_datum
       FROM dienstrooster_schedule_period sp
       JOIN dienstrooster_pool_membership pm ON pm.pool_id = sp.pool_id
       JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       WHERE pm.person_id = ? AND pl.type = 'ACHTERWACHT' AND sp.verwijderd_op IS NULL
         AND sp.status <> 'CONCEPT' AND sp.start_datum <= ? AND sp.eind_datum >= ?
       ORDER BY sp.start_datum`
    )
    .all(personId, tot, van) as Array<{ naam: string; status: string; deadline: string }>;
  const dicht = perioden.find((p) => p.status !== 'OPEN' || deadlinePassed(p.deadline, now));
  return dicht ? dicht.naam : null;
}

export function nietInDienstDichtMelding(periode: string): string {
  return `Niet in dienst kan alleen zolang je voorkeuren voor de periode ${periode} kunt opgeven. Neem contact op met de planner.`;
}
