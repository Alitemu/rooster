/**
 * The next step of an AIOS period in a few words, for the list of periods on the start page (2.13.0
 * step 3). A copy of lib/periodeKortStap.ts in the AIOS's own words (docs/development/diensten.md,
 * "Copied, not changed"): a concept is opened on its own page (no wizard), the roster is made there.
 * Whether the invitations went out is the AIOS's own column (dienstrooster_aios_periode.uitgenodigd_op).
 * An empty dienst of a published roster comes first (2.27.0): it said "Klaar" while one had nobody.
 */
import { isoNaarInvoer } from './datumInvoer';

export interface AiosKortStapInvoer {
  status: string;
  deadline: string;
  uitgenodigd_op: string | null;
  definitief_op: string | null;
  /** Of a published roster (app/api/periods): voorlopig all of them, definitief those from today on. */
  lege_diensten: number;
  /** 2.103.0: diensten from today on, on the name of somebody who does not take part that day. */
  diensten_na_vertrek: number;
}

/** A deadline that cannot be read counts as passed, as the AIOS's own input gate does. */
function aiosDeadlineVoorbij(deadline: string, nu: Date): boolean {
  const moment = new Date(deadline).getTime();
  return isNaN(moment) || nu.getTime() > moment;
}

export function aiosKortStap(p: AiosKortStapInvoer, nu: Date = new Date()): string | null {
  // Such a dienst looks filled and is not: before every other step of a roster, also before "Klaar" (2.103.0).
  if (p.diensten_na_vertrek > 0 && (p.status === 'GEGENEREERD' || p.status === 'GEPUBLICEERD')) {
    return p.diensten_na_vertrek === 1 ? '1 dienst opnieuw toewijzen' : `${p.diensten_na_vertrek} diensten opnieuw toewijzen`;
  }
  switch (p.status) {
    case 'CONCEPT':
      return 'Periode openen';
    case 'OPEN':
      if (!p.uitgenodigd_op) return 'Uitnodigingen versturen';
      if (aiosDeadlineVoorbij(p.deadline, nu)) return 'Periode sluiten';
      return `Voorkeuren verzamelen tot ${isoNaarInvoer(p.deadline.slice(0, 10))}`;
    case 'GESLOTEN':
      return 'Rooster maken';
    case 'GEGENEREERD':
      return 'Nakijken en voorlopig publiceren';
    case 'GEPUBLICEERD':
      if (p.lege_diensten > 0) return p.lege_diensten === 1 ? '1 lege dienst invullen' : `${p.lege_diensten} lege diensten invullen`;
      return p.definitief_op ? 'Klaar' : 'Definitief maken';
    default:
      return null;
  }
}
