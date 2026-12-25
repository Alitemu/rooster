/**
 * Someone's name and address as the planner types them (2.99.0). Pure: the screens use it too.
 *
 * Two fields, as in the flow's old Excel list: the voornaam, and the achternaam with the tussenvoegsel in front
 * ("de Vries"). Together they make the name the app shows and sorts by.
 */

import { validateSingleLine } from './vrijeTekst';
import { gereserveerdeCodenaamMelding } from './codenaam';

/** The whole name. "Anna-Maria van den Voorbeeld-Proefmans" is 38. */
export const NAAM_MAX_LENGTH = 80;

export const volledigeNaam = (voornaam: string, achternaam: string) => `${voornaam} ${achternaam}`;

/** What marks a name in a mail ({[...]}), what ends one in a list or an address, and what HTML or a mail header reads. */
const VERBODEN = /[[\]{}<>"@;,|\\]/;
const EMAIL = /^[^\s@;,<>"']+@[^\s@;,<>"']+\.[^\s@;,<>"']+$/;

export type NaamUitkomst = { ok: true; voornaam: string; achternaam: string; naam: string } | { ok: false; melding: string };

export function controleerNaam(ruweVoornaam: unknown, ruweAchternaam: unknown): NaamUitkomst {
  const delen: string[] = [];
  for (const [ruw, label] of [[ruweVoornaam, 'Voornaam'], [ruweAchternaam, 'Achternaam']] as const) {
    const r = validateSingleLine(ruw, label, NAAM_MAX_LENGTH);
    if (!r.valid) return { ok: false, melding: `${r.message}.` };
    if (VERBODEN.test(r.value)) return { ok: false, melding: `${label} mag geen haakjes, komma, puntkomma of apenstaartje bevatten.` };
    delen.push(r.value.replace(/\s+/g, ' '));
  }
  const [voornaam, achternaam] = delen;
  const naam = volledigeNaam(voornaam, achternaam);
  if (naam.length > NAAM_MAX_LENGTH) return { ok: false, melding: `De naam mag samen maximaal ${NAAM_MAX_LENGTH} tekens lang zijn.` };
  const gereserveerd = gereserveerdeCodenaamMelding(naam);
  if (gereserveerd) return { ok: false, melding: gereserveerd };
  return { ok: true, voornaam, achternaam, naam };
}

/** An address of one person: lower case, so the same address is never there twice. */
export function controleerAdres(ruw: unknown): { ok: true; email: string } | { ok: false; melding: string } {
  const email = typeof ruw === 'string' ? ruw.trim().toLowerCase() : '';
  if (email === '') return { ok: false, melding: 'E-mailadres is verplicht.' };
  if (email.length > 254 || !EMAIL.test(email)) return { ok: false, melding: 'Dit is geen geldig e-mailadres.' };
  return { ok: true, email };
}
