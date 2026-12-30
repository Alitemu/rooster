/**
 * The beheerder's steps to let a dienst mail through the flow (2.99.0, app/api/admin/stroom): make the key and
 * send the test mail. Knows both diensten's mail, so it belongs to neither. The
 * names and the address of the roosterbureau are the planner's (lib/namen.ts zetOm, lib/roosterbureauAdres.ts).
 */

import { getContactPlanner, getStoredMailSettings } from './appSettings';
import { aiosContactAdres, stuurAiosVersleuteld } from './aiosMail';
import type { NaamDienst } from './namen';
import { roosterbureauAdres } from './roosterbureauAdres';
import { logSleutelGetoond, maakStroomSleutel, stroomSleutel } from './stroomBericht';
import { bekijkProef, proef, stuurProef, vergeetProeven, type Proef } from './stroomProef';
import { stuurVersleuteld } from './verzendlijstMail';

const ACTIES = ['sleutel_maken', 'sleutel_tonen', 'proef', 'proef_bekijken'] as const;
export type StroomActie = (typeof ACTIES)[number];
export const isActie = (v: unknown): v is StroomActie => ACTIES.includes(v as StroomActie);

const contactVan = (dienst: NaamDienst) => (dienst === 'AIOS' ? aiosContactAdres() : getContactPlanner());

export interface StroomStand {
  /** A key is there and can be read. */
  sleutel: boolean;
  contact_planner: string | null;
  proef: Proef | null;
  /** What the beheerder still has to do before every mail of this dienst arrives; empty: nothing. */
  ontbreekt: string[];
}

export function stroomStand(dienst: NaamDienst): StroomStand {
  const sleutel = stroomSleutel() !== null;
  const contact = contactVan(dienst);
  return {
    sleutel,
    contact_planner: contact,
    proef: proef(dienst),
    ontbreekt: [
      !sleutel && 'Maak de sleutel en zet die in de stroom.',
      !getStoredMailSettings() && 'Stel het Gmail-account in bij Mailinstellingen.',
      !contact && 'Vul het contactadres van de planner in bij Mailinstellingen.',
      !roosterbureauAdres(dienst) && 'Vul het e-mailadres van het roosterbureau in, bovenaan deze pagina.',
      !proef(dienst) && 'Stuur het proefbericht.',
    ].filter((r): r is string => Boolean(r)),
  };
}

type Uitkomst = { ok: true; sleutel?: string } | { ok: false; status: number; code: string; melding: string };
const fout = (status: number, code: string, melding: string): Uitkomst => ({ ok: false, status, code, melding });

/** One step. Every one that changes something writes the audit log itself, never with the key or an address. */
export async function voerUit(dienst: NaamDienst, actie: StroomActie, actorId: string): Promise<Uitkomst> {
  if (actie === 'sleutel_maken') {
    const sleutel = maakStroomSleutel(actorId);
    vergeetProeven();
    return { ok: true, sleutel };
  }
  if (actie === 'sleutel_tonen') {
    const sleutel = stroomSleutel();
    if (!sleutel) return fout(409, 'GEEN_SLEUTEL', 'De app heeft geen leesbare sleutel. Maak een nieuwe.');
    logSleutelGetoond(actorId);
    return { ok: true, sleutel };
  }
  if (actie === 'proef') {
    const contact = contactVan(dienst);
    const gmail = getStoredMailSettings()?.gebruiker;
    if (!contact) return fout(409, 'GEEN_CONTACT', 'Vul eerst het contactadres van de planner in bij Mailinstellingen. Daar gaat het proefbericht heen.');
    if (!gmail) return fout(409, 'GEEN_GMAIL', 'Stel eerst het Gmail-account in bij Mailinstellingen.');
    const uit = await stuurProef(dienst, contact, gmail, dienst === 'AIOS' ? stuurAiosVersleuteld : stuurVersleuteld, actorId);
    return uit.ok ? { ok: true } : fout(502, 'MAIL_FAILED', uit.message);
  }
  const uit = await bekijkProef(dienst);
  return uit.ok ? { ok: true } : fout(502, 'POSTVAK', uit.message);
}
