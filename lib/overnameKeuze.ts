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

/**
 * "staf01 krijgt later 1 avonddienst minder, staf12 1 avonddienst extra."
 *
 * `volgendeGemaakt`: the roster of the next period is there already. It was made with the carry-over of before
 * an ordinary change, so that one no longer reaches a saldo. Only a feestdagdienst still counts, over the years.
 */
export function saldoZin(keuze: OvernameKeuze, teller: Teller, naar: string, van: string, volgendeGemaakt = false): string {
  if (keuze === 'GEWOON' && volgendeGemaakt && teller !== 'FEESTDAG') {
    return `Het rooster van de volgende periode is al gemaakt. Voor het saldo van ${naar} en ${van} telt deze wijziging daarom niet mee.`;
  }
  if (keuze === 'GEWOON') return `De dienst telt gewoon mee voor ${naar} en niet meer voor ${van}.`;
  const v = VERSCHIL[keuze];
  if (v.naar === 0 && v.van === 0) return `Voor het saldo van ${naar} en ${van} verandert er niets.`;
  const eerste = `${naar} krijgt later ${gevolg(teller, v.naar)}`;
  return v.van === 0 ? `${eerste}. Voor ${van} verandert er niets.` : `${eerste}, ${van} ${gevolg(teller, v.van)}.`;
}

/** The reason kept with a change that needs none typed: nobody has to explain why somebody who left gives a dienst away. */
export const REDEN_VERTREK = 'Deze persoon doet op die dag niet mee';

/**
 * For a dienst of somebody who does not take part that day (2.104.0): nothing to choose. The next period is only
 * named when `naar` gets above their own range with it (lib/carryOver.ts krijgtMinder).
 */
export function vertrokkenZin(teller: Teller, naar: string, van: string, minder: boolean, volgendeGemaakt: boolean): string {
  const basis = `${van} doet op die dag niet mee. De dienst telt gewoon mee voor ${naar}.`;
  if (!minder) return basis;
  if (volgendeGemaakt) {
    return `${basis} ${naar} komt daarmee boven het eigen bereik. Het rooster van de volgende periode is al gemaakt, dus daar telt dat niet meer in mee.`;
  }
  return `${basis} ${naar} komt daarmee boven het eigen bereik en krijgt in de volgende periode ${gevolg(teller, -1)}.`;
}

/** The same in the message to who takes it, only when they get above their range. It may still change before the period is over. */
export function vertrokkenVoorJou(teller: Teller): string {
  return `Je hebt daarmee meer ${dienstWoord(teller, 2)} dan je eigen bereik. Blijft dat zo, dan krijg je in de volgende periode ${gevolg(teller, -1)}.`;
}

/** The same for one of the two, in the message they get. Null: nothing changes for them. */
export function saldoVoorJou(keuze: OvernameKeuze, teller: Teller, kant: 'van' | 'naar'): string | null {
  if (!isAfspraak(keuze)) return null;
  const delta = VERSCHIL[keuze][kant];
  return delta === 0
    ? 'Je krijgt hierdoor later geen dienst extra of minder.'
    : `Je krijgt in een volgende periode ${gevolg(teller, delta)}.`;
}

/** After "De eerdere afspraak over deze dienst vervalt": a saldo a later roster was made with does not go with it. */
export function vervaltSlot(verwerktIn: string | null): string {
  return verwerktIn === null
    ? '.'
    : `, maar het saldo is al verwerkt in het rooster van ${verwerktIn}. Herstel dat zo nodig met een correctie in de periode daarna.`;
}

/**
 * Under Uitkomst in Dienstdoende: the number in the bar is who does the dienst, the outcome counts without the
 * takeover. `telling` is lib/overname.ts's: < 0 for who took one over.
 */
export function overnameKort(telling: number): string | null {
  if (telling === 0) return null;
  return `${Math.abs(telling)} ${telling < 0 ? 'overgenomen' : 'afgegeven'}, het saldo is afgesproken`;
}
