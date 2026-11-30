/**
 * The date the planner means to make the roster definitief (2.8.0, the planner's wish): entered before the
 * mail with the voorlopig roster goes out, it is the staff's deadline for remarks and errors. The app never
 * makes the roster definitief by itself: once the date has passed it says so on the period page (Volgende
 * stap) and mails the planner once (lib/autoReminders.ts), nothing more.
 *
 * Remarks are welcome up to and including the date ("uiterlijk"): it has passed the day after.
 */
import { isoNaarInvoer } from './datumInvoer';

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

/** The date from the publish request: required, a real date, today or later. */
export function leesDefinitiefDeadline(waarde: unknown, vandaag: string): { ok: true; datum: string } | { ok: false; melding: string } {
  if (typeof waarde !== 'string' || !waarde.trim()) {
    return { ok: false, melding: 'Vul eerst de datum in waarop je het rooster definitief maakt.' };
  }
  const datum = waarde.trim();
  const d = new Date(`${datum}T00:00:00Z`);
  if (!ISO_DATUM.test(datum) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== datum) {
    return { ok: false, melding: 'Die datum bestaat niet. Gebruik dd-mm-jjjj, bijvoorbeeld 23-04-2027.' };
  }
  if (datum < vandaag) return { ok: false, melding: 'De datum voor definitief ligt in het verleden. Kies vandaag of later.' };
  return { ok: true, datum };
}

/** Whether the deadline for remarks has passed: from the day after it. */
export function deadlineVoorbij(deadline: string | null | undefined, vandaag: string): boolean {
  return Boolean(deadline) && vandaag > (deadline as string);
}

/** In the mail of the voorlopig roster, after "Kijk je diensten goed na." */
export function deadlineZinVoorlopig(deadline: string, contact: string | null): string {
  return (
    `Klopt er iets niet? Laat het de planner uiterlijk ${isoNaarInvoer(deadline)} weten${contact ? `: mail naar ${contact}` : ''}. ` +
    'Daarna wordt het rooster definitief gemaakt. Je krijgt dan nog een bericht.'
  );
}
