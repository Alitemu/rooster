/**
 * Days between two periods of one pool that belong to none (2.27.0). Every period rosters its own days, so
 * nobody is on duty on a day in between, and nothing in the app said so: a period that ends on a Sunday and a
 * next one that starts a week later looked fine on the start page.
 *
 * Only between two periods: before the first and after the last there is nothing to compare with. A gap that is
 * over is left out, the roster of those days is history.
 *
 * `heleWeken`: an achterwacht period runs from a Monday to a Sunday, but a draft still has the dates as typed;
 * opening rounds them (app/api/periods/[id]/open). A Wednesday typed after a Sunday is no gap then. An AIOS
 * quarter runs from a Wednesday to a Tuesday and is never rounded.
 */
import { addDays, dateToISO, parseISO, roundToMonday, roundToSunday } from './holidays';

export interface Gat {
  van: string;
  tot: string;
}

interface Dagen {
  start_datum: string;
  eind_datum: string;
}

const inWeken = (p: Dagen): Dagen => ({
  start_datum: dateToISO(roundToMonday(parseISO(p.start_datum))),
  eind_datum: dateToISO(roundToSunday(parseISO(p.eind_datum))),
});

export function gatenTussenPerioden(perioden: Dagen[], vandaag: string, heleWeken: boolean): Gat[] {
  const gaten: Gat[] = [];
  let laatste: string | null = null;
  for (const p of (heleWeken ? perioden.map(inWeken) : [...perioden]).sort((a, b) => a.start_datum.localeCompare(b.start_datum))) {
    if (laatste !== null && p.start_datum > addDays(laatste, 1)) gaten.push({ van: addDays(laatste, 1), tot: addDays(p.start_datum, -1) });
    if (laatste === null || p.eind_datum > laatste) laatste = p.eind_datum;
  }
  return gaten.filter((g) => g.tot >= vandaag);
}

/**
 * The days a new period would leave open next to itself, while its dates are filled in: nothing until both
 * dates are there and in order, and not a gap that was there already elsewhere.
 */
export function gatenDoorNieuwePeriode(nieuw: Dagen, perioden: Dagen[], vandaag: string, heleWeken: boolean): Gat[] {
  if (!nieuw.start_datum || !nieuw.eind_datum || nieuw.eind_datum < nieuw.start_datum) return [];
  const n = heleWeken ? inWeken(nieuw) : nieuw;
  return gatenTussenPerioden([...perioden, nieuw], vandaag, heleWeken).filter(
    (g) => g.tot === addDays(n.start_datum, -1) || g.van === addDays(n.eind_datum, 1)
  );
}
