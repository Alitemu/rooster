/**
 * The next step of an achterwacht period in a few words, for the list of periods on the start page
 * (2.13.0 step 3, the planner's choice: a short step for both diensten, no counts per period, so the
 * page stays fast). The full sentence with its counts is on the period page (lib/volgendeStap.ts); this
 * says only what the list knows for sure: the status, the deadline and whether the invitations went out.
 * The one count is of the empty diensten of a published roster (2.27.0): it said "Klaar" while one had nobody.
 *
 * The AIOS has its own copy (lib/aiosKortStap.ts): its steps and words are its own.
 */
import { deadlinePassed } from './periodInputGate';
import { isoNaarInvoer } from './datumInvoer';

export interface KortStapInvoer {
  status: string;
  deadline: string;
  uitgenodigd_op: string | null;
  definitief_op: string | null;
  /** Of a published roster (app/api/periods): voorlopig all of them, definitief those from today on. */
  lege_diensten: number;
  /** 2.103.0: diensten from today on, on the name of somebody who does not take part that day. */
  diensten_na_vertrek: number;
}

export function periodeKortStap(p: KortStapInvoer, nu: Date = new Date()): string | null {
  // Such a dienst looks filled and is not: before every other step of a roster, also before "Klaar" (2.103.0).
  if (p.diensten_na_vertrek > 0 && (p.status === 'GEGENEREERD' || p.status === 'GEPUBLICEERD')) {
    return p.diensten_na_vertrek === 1 ? '1 dienst opnieuw toewijzen' : `${p.diensten_na_vertrek} diensten opnieuw toewijzen`;
  }
  switch (p.status) {
    case 'CONCEPT':
      return 'Instellen afmaken';
    case 'OPEN':
      if (!p.uitgenodigd_op) return 'Uitnodigingen versturen';
      if (deadlinePassed(p.deadline, nu)) return 'Periode sluiten';
      return `Voorkeuren verzamelen tot ${isoNaarInvoer(p.deadline.slice(0, 10))}`;
    case 'GESLOTEN':
      return 'Rooster genereren';
    case 'GEGENEREERD':
      return 'Nakijken en voorlopig publiceren';
    case 'GEPUBLICEERD':
      if (p.lege_diensten > 0) return p.lege_diensten === 1 ? '1 lege dienst invullen' : `${p.lege_diensten} lege diensten invullen`;
      return p.definitief_op ? 'Klaar' : 'Definitief maken';
    default:
      return null;
  }
}
