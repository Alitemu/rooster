/**
 * The next step of an achterwacht period in a few words, for the list of periods on the start page
 * (2.13.0 step 3, the planner's choice: a short step for both diensten, no counts per period, so the
 * page stays fast). The full sentence with its counts is on the period page (lib/volgendeStap.ts); this
 * says only what the list knows for sure: the status, the deadline and whether the invitations went out.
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
}

export function periodeKortStap(p: KortStapInvoer, nu: Date = new Date()): string | null {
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
      return p.definitief_op ? 'Klaar' : 'Definitief maken';
    default:
      return null;
  }
}
