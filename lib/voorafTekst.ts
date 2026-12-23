/**
 * What removing the roster, going back to open or generating again does to the hand work, in words
 * (2.19.0): the planner reads it before they choose (components/VoorafGevolgen.tsx).
 */

import { isoNaarInvoer } from '@/lib/datumInvoer';
import type { VoorafOverzicht } from '@/lib/voorafAfspraken';

export function voorafGevolgen(o: VoorafOverzicht): string[] {
  if (!o.vastgelegd) return ['Wat je zelf hebt ingevuld of aangepast, blijft staan.'];
  const uit = ['Wat je vóór het genereren met de hand hebt ingevuld, blijft staan.'];
  if (o.handWeg === 1) uit.push('1 dienst die je na het genereren met de hand hebt ingevuld of aangepast, gaat weg.');
  else if (o.handWeg > 1) uit.push(`${o.handWeg} diensten die je na het genereren met de hand hebt ingevuld of aangepast, gaan weg.`);
  if (o.terug.length > 0) {
    const lijst = o.terug.map((t) => `${isoNaarInvoer(t.datum)} ${t.dienst} ${t.vooraf} (nu ${t.nu ?? 'leeg'})`).join('; ');
    uit.push(
      o.terug.length === 1
        ? `1 vooraf ingevulde dienst komt terug zoals je die vooraf invulde: ${lijst}.`
        : `${o.terug.length} vooraf ingevulde diensten komen terug zoals je ze vooraf invulde: ${lijst}.`
    );
  }
  return uit;
}

/** The agreements about diensten taken over go with the roster they are about (docs/overname-plan.md). */
export function overnamesVervallen(aantal: number): string | null {
  if (aantal === 0) return null;
  return aantal === 1
    ? 'De afspraak over 1 overgenomen dienst vervalt.'
    : `De afspraken over ${aantal} overgenomen diensten vervallen.`;
}

/** True when going back to the afspraken changes anything the planner did by hand. */
export function voorafVerandertIets(o: VoorafOverzicht): boolean {
  return o.vastgelegd && (o.handWeg > 0 || o.terug.length > 0);
}
