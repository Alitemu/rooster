/**
 * A change to a membership that reaches a period whose roster already
 * exists (GEGENEREERD or GEPUBLICEERD) needs the planner's say-so: the
 * roster does not change with it, so the person stays in a roster they are
 * no longer part of, or the other way round, and the saldo and the bereik
 * of everyone else were worked out with the old membership. The question names the diensten that stay on their name
 * (2.103.0): the period page keeps them on top until each has somebody else.
 */

import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { periodStatusLabel } from '@/lib/statusLabels';
import { isoNaarInvoer } from '@/lib/datumInvoer';
import { localIsoDate } from '@/lib/localDate';
import { DIENST_NAAM } from '@/lib/dienstNaVertrekTekst';

export const LIDMAATSCHAP_RAAKT_ROOSTER = 'LIDMAATSCHAP_RAAKT_ROOSTER';

interface Bereik {
  geldig_vanaf: string;
  geldig_tot: string;
}

function dagVoor(datum: string): string {
  return new Date(Date.parse(`${datum}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
}
function dagNa(datum: string): string {
  return new Date(Date.parse(`${datum}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

/**
 * The days on which the membership differs between `oud` and `nieuw`
 * (`nieuw` null: it is removed). Two stretches at most: the start moved
 * and the end moved.
 */
export function veranderdeDagen(oud: Bereik, nieuw: Bereik | null): Array<[string, string]> {
  if (!nieuw) return [[oud.geldig_vanaf, oud.geldig_tot]];
  const stukken: Array<[string, string]> = [];
  if (oud.geldig_vanaf !== nieuw.geldig_vanaf) {
    const [vroeg, laat] = [oud.geldig_vanaf, nieuw.geldig_vanaf].sort();
    stukken.push([vroeg, dagVoor(laat)]);
  }
  if (oud.geldig_tot !== nieuw.geldig_tot) {
    const [vroeg, laat] = [oud.geldig_tot, nieuw.geldig_tot].sort();
    stukken.push([dagNa(vroeg), laat]);
  }
  return stukken;
}

/** Of those days the ones the person takes part on from now on: added, not given up. */
export function bijgekomenDagen(oud: Bereik, nieuw: Bereik): Array<[string, string]> {
  return veranderdeDagen(oud, nieuw)
    .map(([van, tot]): [string, string] => [
      van > nieuw.geldig_vanaf ? van : nieuw.geldig_vanaf,
      tot < nieuw.geldig_tot ? tot : nieuw.geldig_tot,
    ])
    .filter(([van, tot]) => van <= tot);
}

export interface GetroffenPeriode {
  id: string;
  naam: string;
  status: string;
}

/** Periods of the pool with a roster that overlap a day on which the membership changes. */
export function getroffenRoosters(poolId: string, oud: Bereik, nieuw: Bereik | null): GetroffenPeriode[] {
  const gevonden = new Map<string, GetroffenPeriode>();
  const zoek = db.prepare(
    `SELECT id, naam, status FROM dienstrooster_schedule_period
     WHERE pool_id = ? AND verwijderd_op IS NULL AND status IN ('GEGENEREERD', 'GEPUBLICEERD')
       AND start_datum <= ? AND eind_datum >= ?
     ORDER BY start_datum`
  );
  for (const [van, tot] of veranderdeDagen(oud, nieuw)) {
    if (van > tot) continue;
    for (const p of zoek.all(poolId, tot, van) as GetroffenPeriode[]) gevonden.set(p.id, p);
  }
  return [...gevonden.values()];
}

const MEER_DAN = 8;

/**
 * The diensten from today on that stay on this person's name while no membership of theirs covers the day after the
 * change, as a sentence: "Zoë de Vries staat na 01-05-2027 nog op zo 06-06-2027, weekenddienst." Null when there are
 * none. `nieuw` null: the membership is removed.
 */
export function blijvendeDiensten(poolId: string, lid: Bereik & { id: string; person_id: string }, nieuw: Bereik | null, vandaag: string = localIsoDate()): string | null {
  const rijen = (
    db
      .prepare(
        `SELECT s.datum, st.teller, st.code, st.naam, p.codenaam
         FROM dienstrooster_assignment a
         JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         JOIN dienstrooster_schedule_period sp ON sp.id = a.schedule_version_id
         JOIN dienstrooster_person p ON p.id = a.person_id
         WHERE sp.pool_id = ? AND a.person_id = ? AND sp.verwijderd_op IS NULL AND sp.status IN ('GEGENEREERD', 'GEPUBLICEERD')
           AND s.datum >= ? AND s.datum BETWEEN ? AND ?
           AND NOT EXISTS (
             SELECT 1 FROM dienstrooster_pool_membership pm
             WHERE pm.pool_id = sp.pool_id AND pm.person_id = a.person_id AND pm.id != ? AND pm.geldig_vanaf <= s.datum AND pm.geldig_tot >= s.datum)
         ORDER BY s.datum`
      )
      .all(poolId, lid.person_id, vandaag, lid.geldig_vanaf, lid.geldig_tot, lid.id) as Array<{ datum: string; teller: string; code: string | null; naam: string; codenaam: string }>
  ).filter((r) => !nieuw || r.datum < nieuw.geldig_vanaf || r.datum > nieuw.geldig_tot);
  if (rijen.length === 0) return null;
  const dag = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'short' });
  // An AIOS dienst has a code and its own name, the achterwacht's goes by its teller.
  const woorden = rijen
    .slice(0, MEER_DAN)
    .map((r) => `${dag(r.datum)} ${isoNaarInvoer(r.datum)}, ${r.code ? r.naam.toLowerCase() : (DIENST_NAAM[r.teller] ?? 'dienst')}`);
  const rest = rijen.length - woorden.length;
  if (rest > 0) woorden.push(`nog ${rest} andere`);
  const na = nieuw && nieuw.geldig_vanaf === lid.geldig_vanaf ? ` na ${isoNaarInvoer(nieuw.geldig_tot)}` : '';
  return `${rijen[0].codenaam} staat${na} nog op ${woorden.length === 1 ? woorden[0] : `${woorden.slice(0, -1).join('; ')} en ${woorden[woorden.length - 1]}`}.`;
}

/** What the planner does about them. */
export const DIENSTEN_BLIJVEN = 'Geef elke dienst die blijft staan daarna aan iemand anders. De pagina van de periode houdt bij wat nog open staat.';

/** 409 asking for confirmation when a roster is reached; null when the change may go ahead. */
export function lidmaatschapRoosterDenial(
  poolId: string,
  oud: Bereik & { id: string; person_id: string },
  nieuw: Bereik | null,
  bevestigd: boolean
): NextResponse | null {
  if (bevestigd) return null;
  const getroffen = getroffenRoosters(poolId, oud, nieuw);
  if (getroffen.length === 0) return null;
  const blijft = blijvendeDiensten(poolId, oud, nieuw);
  const lijst = getroffen.map((p) => `"${p.naam}" (${periodStatusLabel(p.status).toLowerCase()})`).join(', ');
  return NextResponse.json(
    {
      success: false,
      error: {
        code: LIDMAATSCHAP_RAAKT_ROOSTER,
        message:
          `Dit raakt een periode met een rooster: ${lijst}. Het rooster verandert niet mee. ` +
          (blijft
            ? `${blijft} ${DIENSTEN_BLIJVEN} `
            : `Daardoor kan iemand in een rooster blijven staan of ontbreken terwijl het lidmaatschap anders zegt. `) +
          `Bevestig om toch door te gaan.`,
      },
    },
    { status: 409 }
  );
}
