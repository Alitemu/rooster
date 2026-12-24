/**
 * The date the planner means to make the roster definitief (2.9.0, the planner's wish): entered before the
 * mail with the voorlopig roster goes out, it is the staff's deadline for remarks and errors. The app never
 * makes the roster definitief by itself: once the date has passed it says so on the period page (Volgende
 * stap) and mails the planner once (lib/autoReminders.ts), nothing more.
 *
 * Remarks are welcome up to and including the date ("uiterlijk"): it has passed the day after.
 *
 * Not later than the day before the period starts (2.27.0): it could be a date months into the period, even
 * years after it, and until then the roster people were already working stayed voorlopig, without a word to
 * the planner. A roster published late, in a period that has begun: at most the period's last day.
 */
import { isoNaarInvoer } from './datumInvoer';
import { formatSwapDate } from './swapMailDetails';
import { addDays } from './holidays';

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

interface Periode {
  start_datum: string;
  eind_datum: string;
}

/** The last day the date can be; for a period that is over, today. */
export function laatsteDefinitiefDeadline(vandaag: string, periode: Periode): string {
  if (vandaag < periode.start_datum) return addDays(periode.start_datum, -1);
  return vandaag < periode.eind_datum ? periode.eind_datum : vandaag;
}

/** Until when the date can be, and why: under the field, and what the route answers to a later one. */
export function uiterlijkZin(laatste: string, periode: Periode): string {
  if (laatste > periode.eind_datum) return 'De periode is al voorbij. Kies vandaag.';
  return `Kies uiterlijk ${isoNaarInvoer(laatste)}, ${laatste < periode.start_datum ? 'de dag voordat de periode begint' : 'de laatste dag van de periode'}.`;
}

/** The date from the publish request: required, a real date, today or later, and not after `laatsteDefinitiefDeadline`. */
export function leesDefinitiefDeadline(
  waarde: unknown,
  vandaag: string,
  periode: Periode
): { ok: true; datum: string } | { ok: false; melding: string } {
  if (typeof waarde !== 'string' || !waarde.trim()) {
    return { ok: false, melding: 'Vul eerst de datum in waarop je het rooster definitief maakt.' };
  }
  const datum = waarde.trim();
  const d = new Date(`${datum}T00:00:00Z`);
  if (!ISO_DATUM.test(datum) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== datum) {
    return { ok: false, melding: 'Die datum bestaat niet. Gebruik dd-mm-jjjj, bijvoorbeeld 23-04-2027.' };
  }
  if (datum < vandaag) return { ok: false, melding: 'De datum voor definitief ligt in het verleden. Kies vandaag of later.' };
  const laatste = laatsteDefinitiefDeadline(vandaag, periode);
  if (datum > laatste) return { ok: false, melding: `De datum voor definitief is te laat. ${uiterlijkZin(laatste, periode)}` };
  return { ok: true, datum };
}

/** Whether the deadline for remarks has passed: from the day after it. */
export function deadlineVoorbij(deadline: string | null | undefined, vandaag: string): boolean {
  return Boolean(deadline) && vandaag > (deadline as string);
}

/** In the mail of the voorlopig roster, after "Kijk je diensten goed na." */
export function deadlineZinVoorlopig(deadline: string, contact: string | null): string {
  return (
    `Klopt er iets niet? Laat het de planner uiterlijk ${formatSwapDate(deadline)} weten${contact ? `: mail naar ${contact}` : ''}. ` +
    'Daarna wordt het rooster definitief gemaakt. Je krijgt dan nog een bericht.'
  );
}
