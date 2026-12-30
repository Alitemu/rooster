/**
 * Overgenomen diensten (docs/overname-plan.md, 2.30.0): a colleague takes over a dienst of a definitief
 * roster without giving one back, and the planner says at once what that means for the saldo of both.
 *
 * What is stored is what happened to a dienst, one row per step (dienstrooster_overname). What counts is
 * worked out from those rows, never stored next to them (telt below):
 *
 * - OVERLEG, OVERMACHT and ONDERLING are agreements between two people. The carry-over then counts with
 *   the numbers of before the takeover (telling: one more for who gave it, one fewer for who took it) and
 *   only the agreed difference (saldo) goes to the next period.
 * - GEWOON is an ordinary change: the dienst simply counts for who does it now. An agreement that led to
 *   the person it leaves lapses with it, also when that one came from an earlier one.
 * - TERUG gives the dienst back to someone who had it: every agreement since lapses.
 * - LEEG: nobody has it. The agreements that led there wait. A next takeover, or the same person again,
 *   brings them back.
 *
 * An agreement belongs to two people, not to the dienst: a swap between participants writes no row, and an
 * agreement made before it stays. That is why a chain is only followed as far as its last agreement led
 * to the person the dienst now leaves.
 *
 * Reading only: the carry-over and the feestdagdiensten over the years ask here. Keeping a change and booking
 * the agreements is lib/overnameBoeking.ts.
 *
 * Sign convention (db/schema.ts): delta < 0 = fewer diensten later, > 0 = more.
 */

import { db } from '@/db/client';
import { isMemberOnDate } from '@/lib/membershipWindow';
import type { OvernameKeuze } from '@/lib/overnameKeuze';

export type OvernameSoort = OvernameKeuze | 'TERUG' | 'LEEG';

export interface OvernameRij {
  id: string;
  period_id: string;
  slot_id: string;
  volgnummer: number;
  van_person_id: string;
  naar_person_id: string | null;
  soort: OvernameSoort;
  delta_van: number;
  delta_naar: number;
  verrekend_in_periode_id: string | null;
  aangemaakt_door: string;
  aangemaakt_op: string;
}

type Stap = Pick<OvernameRij, 'id' | 'van_person_id' | 'naar_person_id' | 'soort'>;

/** From where in `lopend` the agreements lead, one after the other, to `persoon`: its length when none does. */
function beginKeten(lopend: Stap[], persoon: string): number {
  let begin = lopend.length;
  let wie = persoon;
  while (begin > 0 && lopend[begin - 1].naar_person_id === wie) {
    begin--;
    wie = lopend[begin].van_person_id;
  }
  return begin;
}

/** Which agreements count, of the steps of ONE dienst in the order they were taken. Pure. */
export function telt(stappen: Stap[]): Set<string> {
  let lopend: Stap[] = [];
  let leegBij: string | null = null;
  for (const stap of stappen) {
    leegBij = null;
    const begin = beginKeten(lopend, stap.van_person_id);
    if (stap.soort === 'LEEG') {
      leegBij = stap.van_person_id;
    } else if (stap.soort === 'GEWOON') {
      lopend = lopend.slice(0, begin);
    } else if (stap.soort === 'TERUG') {
      const vanaf = lopend.findIndex((a, i) => i >= begin && a.van_person_id === stap.naar_person_id);
      if (vanaf >= 0) lopend = lopend.slice(0, vanaf);
    } else {
      lopend.push(stap);
    }
  }
  if (leegBij !== null) lopend = lopend.slice(0, beginKeten(lopend, leegBij));
  return new Set(lopend.map((a) => a.id));
}

/** The agreements among `eerder` that stop counting with this next step. What waits while a dienst is empty counts as counting. Pure. */
export function vervaltDoor<T extends Stap>(eerder: T[], stap: Omit<Stap, 'id'>): T[] {
  const zonderLeeg = eerder.at(-1)?.soort === 'LEEG' ? eerder.slice(0, -1) : eerder;
  const voor = telt(zonderLeeg);
  const na = telt([...eerder, { ...stap, id: '' }]);
  return zonderLeeg.filter((s) => voor.has(s.id) && !na.has(s.id));
}

export function overnameRijen(periodId: string, slotId?: string): OvernameRij[] {
  return db
    .prepare(
      `SELECT * FROM dienstrooster_overname WHERE period_id = ? AND (? IS NULL OR slot_id = ?) ORDER BY slot_id, volgnummer`
    )
    .all(periodId, slotId ?? null, slotId ?? null) as OvernameRij[];
}

export function perDienst(alle: OvernameRij[]): Map<string, OvernameRij[]> {
  const uit = new Map<string, OvernameRij[]>();
  for (const r of alle) uit.set(r.slot_id, [...(uit.get(r.slot_id) ?? []), r]);
  return uit;
}

/** The agreements of a period that count now. */
export function tellendeAfspraken(periodId: string): OvernameRij[] {
  return [...perDienst(overnameRijen(periodId)).values()].flatMap((stappen) => {
    const ids = telt(stappen);
    return stappen.filter((s) => ids.has(s.id));
  });
}

export interface Verschil {
  /** To add to the number of diensten someone has: the numbers of before the takeovers. */
  telling: number;
  /** What was agreed for a later period. */
  saldo: number;
}

/**
 * What the agreements of a period change, by `${person_id}|${teller}`. The one place the carry-over, the
 * feestdagdiensten over the years and the overviews read them.
 */
export function overnameVerschil(periodId: string): Map<string, Verschil> {
  const uit = new Map<string, Verschil>();
  const teller = db.prepare('SELECT st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.id = ?');
  for (const a of tellendeAfspraken(periodId)) {
    const soort = (teller.get(a.slot_id) as { teller: string } | undefined)?.teller;
    if (!soort) continue;
    const bij = (persoon: string, telling: number, saldo: number) => {
      const sleutel = `${persoon}|${soort}`;
      const was = uit.get(sleutel) ?? { telling: 0, saldo: 0 };
      uit.set(sleutel, { telling: was.telling + telling, saldo: was.saldo + saldo });
    };
    bij(a.van_person_id, 1, a.delta_van);
    bij(a.naar_person_id!, -1, a.delta_naar);
  }
  return uit;
}

export function isDefinitiefRooster(periodId: string): boolean {
  const p = db.prepare('SELECT status, definitief_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as
    | { status: string; definitief_op: string | null }
    | undefined;
  return p?.status === 'GEPUBLICEERD' && p.definitief_op !== null;
}

/**
 * Whether this person does not take part on the day of this dienst (left the dienst, or not there yet). Then there
 * is nobody to make an agreement with: whoever takes it has an ordinary dienst, inside their own range or not
 * (2.104.0, the user's choice).
 */
export function doetDanNietMee(periodId: string, slotId: string, personId: string | null): boolean {
  if (personId === null) return false;
  const s = db
    .prepare(
      `SELECT s.datum, p.pool_id FROM dienstrooster_shift_slot s JOIN dienstrooster_schedule_period p ON p.id = s.period_id
       WHERE s.id = ? AND p.id = ?`
    )
    .get(slotId, periodId) as { datum: string; pool_id: string } | undefined;
  return s !== undefined && !isMemberOnDate(s.pool_id, personId, s.datum);
}

/** Who had an empty dienst last, while its agreements wait. Null when nobody had it or it is not empty. */
export function hadDienstLaatst(periodId: string, slotId: string): string | null {
  const laatste = overnameRijen(periodId, slotId).at(-1);
  return laatste?.soort === 'LEEG' ? laatste.van_person_id : null;
}

/** Whether the dienst goes back to someone it was taken over from, with an agreement that then lapses. */
export function gaatTerug(periodId: string, slotId: string, vanId: string, naarId: string): boolean {
  if (vanId === naarId) return true;
  const stappen = overnameRijen(periodId, slotId);
  // What waits while the dienst is empty counts here too: it is what would lapse.
  const zonderLeeg = stappen.at(-1)?.soort === 'LEEG' ? stappen.slice(0, -1) : stappen;
  const ids = telt(zonderLeeg);
  const lopend = zonderLeeg.filter((s) => ids.has(s.id));
  return lopend.slice(beginKeten(lopend, vanId)).some((a) => a.van_person_id === naarId);
}
