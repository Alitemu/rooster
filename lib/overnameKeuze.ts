/**
 * What the planner can choose when a dienst of a definitief roster goes to someone else without a swap
 * (docs/overname-plan.md), in words, for the screens and the server alike. No database here.
 */

import type { Teller } from '@/lib/rosterBands';

export type Afspraak = 'OVERLEG' | 'OVERMACHT' | 'ONDERLING';
export type OvernameKeuze = Afspraak | 'GEWOON';

export const AFSPRAKEN: Afspraak[] = ['OVERLEG', 'OVERMACHT', 'ONDERLING'];
export const OVERNAME_KEUZES: OvernameKeuze[] = [...AFSPRAKEN, 'GEWOON'];

export const KEUZE_LABEL: Record<OvernameKeuze, string> = {
  OVERLEG: 'Overgenomen in overleg',
  OVERMACHT: 'Ingevallen door overmacht',
  ONDERLING: 'Onderling geregeld, geen gevolg voor het saldo',
  GEWOON: 'Gewone wijziging van het rooster',
};

/** The agreed difference in a later period: < 0 fewer diensten, > 0 more. */
export const VERSCHIL: Record<Afspraak, { van: number; naar: number }> = {
  OVERLEG: { van: 1, naar: -1 },
  OVERMACHT: { van: 0, naar: -2 },
  ONDERLING: { van: 0, naar: 0 },
};

export function isAfspraak(soort: unknown): soort is Afspraak {
  return AFSPRAKEN.includes(soort as Afspraak);
}

export function isOvernameKeuze(waarde: unknown): waarde is OvernameKeuze {
  return OVERNAME_KEUZES.includes(waarde as OvernameKeuze);
}

const WOORD: Record<Teller, [string, string]> = {
  AVOND: ['avonddienst', 'avonddiensten'],
  WEEKEND: ['weekenddienst', 'weekenddiensten'],
  FEESTDAG: ['feestdagdienst', 'feestdagdiensten'],
};

export function dienstWoord(teller: Teller, aantal: number, hoofdletter = false): string {
  const woord = WOORD[teller][aantal === 1 ? 0 : 1];
  return hoofdletter ? woord[0].toUpperCase() + woord.slice(1) : woord;
}

function gevolg(teller: Teller, delta: number): string {
  const n = Math.abs(delta);
  return `${n} ${dienstWoord(teller, n)} ${delta < 0 ? 'minder' : 'extra'}`;
}

/** "staf01 krijgt later 1 avonddienst minder, staf12 1 avonddienst extra." */
export function saldoZin(keuze: OvernameKeuze, teller: Teller, naar: string, van: string): string {
  if (keuze === 'GEWOON') return `De dienst telt gewoon mee voor ${naar} en niet meer voor ${van}.`;
  const v = VERSCHIL[keuze];
  if (v.naar === 0 && v.van === 0) return `Voor het saldo van ${naar} en ${van} verandert er niets.`;
  const eerste = `${naar} krijgt later ${gevolg(teller, v.naar)}`;
  return v.van === 0 ? `${eerste}. Voor ${van} verandert er niets.` : `${eerste}, ${van} ${gevolg(teller, v.van)}.`;
}

/** The same for one of the two, in the message they get. Null: nothing changes for them. */
export function saldoVoorJou(keuze: OvernameKeuze, teller: Teller, kant: 'van' | 'naar'): string | null {
  if (!isAfspraak(keuze)) return null;
  const delta = VERSCHIL[keuze][kant];
  return delta === 0
    ? 'Voor het aantal diensten dat je later krijgt, verandert er niets.'
    : `Je krijgt in een volgende periode ${gevolg(teller, delta)}.`;
}

/**
 * Under Uitkomst in Dienstdoende: the number in the bar is who does the dienst, the outcome counts without the
 * takeover. `telling` is lib/overname.ts's: < 0 for who took one over.
 */
export function overnameKort(telling: number): string | null {
  if (telling === 0) return null;
  return `${Math.abs(telling)} ${telling < 0 ? 'overgenomen' : 'afgegeven'}, het saldo is afgesproken`;
}
