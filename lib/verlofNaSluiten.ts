/**
 * Leave and part-time days against a period that no longer takes preferences (2.27.0).
 *
 * They reach a period only while it is open and before its deadline (lib/parttimeSync.ts
 * getOpenPeriodsForPerson). After that its input is frozen: what is entered later is saved but blocks nothing
 * there, and what is taken away stays blocked there. Three things follow, and each went wrong without a word
 * until 2.27.0:
 * - whoever saves it is told so, for every period it concerns, with the diensten on those days
 *   (`verlofNaSluiten`; until then only for a passed deadline, not for a closed period or one with a roster);
 * - a period that takes preferences again, back to open or with a later deadline, catches up (`haalVerlofIn`);
 * - someone who comes to take part on days the period has no input of gets their leave and part-time days there
 *   whatever its status (`zetVerlofOpNieuweDagen`): of them nothing was frozen.
 * And the check before publishing names the diensten that ended up on it (`dienstenOpLaatVerlof`).
 *
 * The AIOS has its own copy (lib/aiosVerlofNaSluiten.ts).
 */

import { db } from '@/db/client';
import { reconcileAbsenceForPeriod, syncAvailabilityForPeriod as syncVerlof, type AbsenceRow } from './absenceSync';
import { restoreFellowBlocks } from './fellowBlocks';
import { localIsoDate } from './localDate';
import {
  dateMatchesPattern,
  reconcilePatternForPeriod,
  syncAvailabilityForPeriod as syncDeeltijd,
  type DagBereik,
  type ParttimePatternRow,
  type PatternRule,
} from './parttimeSync';
import { deadlinePassed } from './periodInputGate';

/** Whether leave or a part-time pattern covers this day. */
export type DagTest = (datum: string, isoWeek: number) => boolean;

export const inVerlof =
  (a: { van_datum: string; tot_datum: string }): DagTest =>
  (datum) =>
    datum >= a.van_datum && datum <= a.tot_datum;

export const inPatroon =
  (p: PatternRule): DagTest =>
  (datum, isoWeek) =>
    dateMatchesPattern(p, datum, isoWeek);

const NOOIT: DagTest = () => false;

interface Periode {
  id: string;
  pool_id: string;
  naam: string;
  status: string;
  deadline: string;
  start_datum: string;
}

/**
 * What to say after leave or a part-time day was saved, changed or removed (`was` and `wordt`, null for none), or
 * undefined when every period it touches took it. Looks at the days as they are blocked now, so call it after the
 * change. A participant is not told about diensten in a roster they have not seen yet.
 */
export function verlofNaSluiten(
  personId: string,
  soort: 'verlof' | 'deeltijd',
  was: DagTest | null,
  wordt: DagTest | null,
  doorPlanner: boolean,
  now: Date = new Date()
): string | undefined {
  const vandaag = localIsoDate(now);
  const perioden = (
    db
      .prepare(
        `SELECT DISTINCT sp.id, sp.pool_id, sp.naam, sp.status, sp.deadline, sp.start_datum
         FROM dienstrooster_schedule_period sp
         JOIN dienstrooster_pool_membership pm ON pm.pool_id = sp.pool_id
         JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
         WHERE pm.person_id = ? AND pl.type <> 'AIOS' AND sp.verwijderd_op IS NULL
           AND sp.status <> 'CONCEPT' AND sp.eind_datum >= ?
           AND pm.geldig_vanaf <= sp.eind_datum AND pm.geldig_tot >= sp.start_datum
         ORDER BY sp.start_datum`
      )
      .all(personId, vandaag) as Periode[]
  ).filter((p) => p.status !== 'OPEN' || deadlinePassed(p.deadline, now));

  const zinnen: string[] = [];
  let naarPlanner = false;
  for (const p of perioden) {
    const slots = db
      .prepare(
        `SELECT s.datum, s.iso_week, av.blocking_level AS niveau, av.source AS bron, a.id AS dienst
         FROM dienstrooster_shift_slot s
         LEFT JOIN dienstrooster_availability av ON av.slot_id = s.id AND av.person_id = ?
         LEFT JOIN dienstrooster_assignment a ON a.slot_id = s.id AND a.person_id = ? AND a.schedule_version_id = s.period_id
         WHERE s.period_id = ? AND s.datum >= ? AND EXISTS (
           SELECT 1 FROM dienstrooster_pool_membership pm
           WHERE pm.pool_id = ? AND pm.person_id = ? AND s.datum BETWEEN pm.geldig_vanaf AND pm.geldig_tot)`
      )
      .all(personId, personId, p.id, vandaag, p.pool_id, personId) as Array<{
      datum: string;
      iso_week: number;
      niveau: string | null;
      bron: string | null;
      dienst: string | null;
    }>;
    // A part-time day marked voorkeur is a day they do want: an open period leaves that too (lib/parttimeSync.ts).
    const erbij = slots.filter(
      (s) =>
        (wordt ?? NOOIT)(s.datum, s.iso_week) &&
        !(was ?? NOOIT)(s.datum, s.iso_week) &&
        s.niveau !== 'ABSOLUUT' &&
        !(soort === 'deeltijd' && s.niveau === 'VOORKEUR')
    );
    const eraf = slots.filter(
      (s) =>
        (was ?? NOOIT)(s.datum, s.iso_week) &&
        !(wordt ?? NOOIT)(s.datum, s.iso_week) &&
        s.niveau === 'ABSOLUUT' &&
        (s.bron === 'ABSENCE' || s.bron === 'PARTTIME')
    );
    const diensten = p.status === 'GEPUBLICEERD' || doorPlanner ? erbij.filter((s) => s.dienst).length : 0;
    // A published roster without a dienst on the new days: nothing there changes and there is nothing to do.
    if (p.status === 'GEPUBLICEERD' ? diensten === 0 : erbij.length === 0 && eraf.length === 0) continue;

    zinnen.push(kop(p, doorPlanner));
    if (erbij.length > 0 && eraf.length > 0) {
      zinnen.push('Daar blijven de oude dagen geblokkeerd en zijn de nieuwe dagen dat niet.');
    } else if (erbij.length > 0) {
      zinnen.push(aantalDagen(erbij) === 1 ? 'Daar is deze dag niet geblokkeerd.' : 'Daar zijn deze dagen niet geblokkeerd.');
    } else {
      zinnen.push(aantalDagen(eraf) === 1 ? 'Daar blijft deze dag geblokkeerd.' : 'Daar blijven deze dagen geblokkeerd.');
    }

    if (diensten > 0) {
      zinnen.push(
        doorPlanner
          ? diensten === 1
            ? 'Op die dagen staat 1 dienst van deze persoon. Geef die met de hand aan een ander.'
            : `Op die dagen staan ${diensten} diensten van deze persoon. Geef die met de hand aan een ander.`
          : diensten === 1
            ? 'Je hebt op die dagen 1 dienst. Ruil die of overleg met de planner.'
            : `Je hebt op die dagen ${diensten} diensten. Ruil die of overleg met de planner.`
      );
    } else if (!doorPlanner) {
      naarPlanner = true;
    } else if (p.start_datum > vandaag) {
      // Neither can be done once the period has begun (app/api/periods/[id]/deadline and reopen).
      if (p.status === 'OPEN') zinnen.push('Kies een latere deadline om dat bij te werken.');
      if (p.status === 'GESLOTEN') zinnen.push('Zet de periode terug naar open om dat bij te werken.');
    }
  }
  if (zinnen.length === 0) return undefined;
  if (naarPlanner) zinnen.push('Overleg met de planner als dat anders moet.');
  const tekst = zinnen.join(' ');
  return `Let op: ${tekst[0].toLowerCase()}${tekst.slice(1)}`;
}

const aantalDagen = (slots: Array<{ datum: string }>) => new Set(slots.map((s) => s.datum)).size;

function kop(p: Periode, doorPlanner: boolean): string {
  if (p.status === 'OPEN') return `Voor periode "${p.naam}" is de deadline al verstreken.`;
  if (p.status === 'GEPUBLICEERD') return `Het rooster van periode "${p.naam}" is al gepubliceerd.`;
  // For a participant a roster that is not published yet is not there.
  if (p.status === 'GEGENEREERD' && doorPlanner) return `Van periode "${p.naam}" is het rooster al gemaakt.`;
  return `Periode "${p.naam}" is al gesloten.`;
}

/**
 * Diensten of the roster on leave or a part-time day that is not in the period, because it was entered after the
 * deadline or after closing: the generation did not know of it. A part-time day marked voorkeur is not one.
 */
export function dienstenOpLaatVerlof(periodId: string): Array<{ codenaam: string; datum: string }> {
  const zonderBlok = db
    .prepare(
      `SELECT a.person_id, p.codenaam, s.datum, s.iso_week, av.blocking_level AS niveau,
              EXISTS (SELECT 1 FROM dienstrooster_absence ab
                      WHERE ab.person_id = a.person_id AND s.datum BETWEEN ab.van_datum AND ab.tot_datum) AS verlof
       FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_person p ON p.id = a.person_id
       LEFT JOIN dienstrooster_availability av ON av.slot_id = a.slot_id AND av.person_id = a.person_id
       WHERE a.schedule_version_id = ? AND av.blocking_level IS NOT 'ABSOLUUT'
       ORDER BY s.datum, p.codenaam`
    )
    .all(periodId) as Array<{ person_id: string; codenaam: string; datum: string; iso_week: number; niveau: string | null; verlof: number }>;
  const patronen = db.prepare('SELECT weekdag, frequentie, geldig_vanaf, geldig_tot FROM dienstrooster_parttime_pattern WHERE person_id = ?');
  return zonderBlok
    .filter(
      (d) =>
        d.verlof ||
        (d.niveau !== 'VOORKEUR' && (patronen.all(d.person_id) as PatternRule[]).some((p) => dateMatchesPattern(p, d.datum, d.iso_week)))
    )
    .map((d) => ({ codenaam: d.codenaam, datum: d.datum }));
}

/**
 * The period takes preferences again: the leave and part-time days as they are now. What was removed while it was
 * closed left a block without a source (lib/parttimeSync.ts releaseSourceAvailability), which goes; the syncs bring
 * in what was added and move what was moved. Leave before part-time days: a day leave lets go of may be a day off.
 */
export function haalVerlofIn(periodId: string): void {
  db.transaction(() => {
    const zonderBron = db
      .prepare(
        `SELECT a.id, a.person_id, a.slot_id FROM dienstrooster_availability a
         JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         WHERE s.period_id = ? AND a.source IN ('ABSENCE', 'PARTTIME') AND a.bron_absence_id IS NULL AND a.bron_pattern_id IS NULL`
      )
      .all(periodId) as Array<{ id: string; person_id: string; slot_id: string }>;
    const weg = db.prepare('DELETE FROM dienstrooster_availability WHERE id = ?');
    for (const r of zonderBron) {
      weg.run(r.id);
      restoreFellowBlocks(r.person_id, [r.slot_id]);
    }
    syncVerlof(periodId);
    syncDeeltijd(periodId);
  })();
}

/** The person takes part on these days from now on (added, wider dates, brought back): what they have on them goes into every period of the pool that is not over. */
export function zetVerlofOpNieuweDagen(personId: string, poolId: string, dagen: DagBereik[], now: Date = new Date()): void {
  const perioden = db
    .prepare(
      `SELECT sp.id FROM dienstrooster_schedule_period sp JOIN dienstrooster_pool pl ON pl.id = sp.pool_id
       WHERE sp.pool_id = ? AND pl.type <> 'AIOS' AND sp.verwijderd_op IS NULL AND sp.status <> 'CONCEPT' AND sp.eind_datum >= ?`
    )
    .all(poolId, localIsoDate(now)) as Array<{ id: string }>;
  const verlof = db
    .prepare('SELECT id, person_id, van_datum, tot_datum FROM dienstrooster_absence WHERE person_id = ?')
    .all(personId) as AbsenceRow[];
  const patronen = db
    .prepare('SELECT id, person_id, weekdag, frequentie, geldig_vanaf, geldig_tot FROM dienstrooster_parttime_pattern WHERE person_id = ?')
    .all(personId) as ParttimePatternRow[];
  db.transaction(() => {
    for (const { id } of perioden) {
      for (const bereik of dagen) {
        for (const a of verlof) reconcileAbsenceForPeriod(a, id, bereik);
        for (const p of patronen) reconcilePatternForPeriod(p, id, bereik);
      }
    }
  })();
}
