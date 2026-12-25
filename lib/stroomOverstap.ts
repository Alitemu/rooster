/**
 * The beheerder's steps to let a dienst work with names (2.99.0, app/api/admin/stroom): make the key, fill in the
 * addresses, send the test mail, switch over and back. Knows both diensten's mail, so it belongs to neither.
 */

import { getContactPlanner, getStoredMailSettings } from './appSettings';
import { aiosContactAdres, stuurAiosVersleuteld } from './aiosMail';
import { metNamen, ontbrekendeNamen, stapOver, terugNaarCodenamen, type NaamDienst } from './namen';
import { bewaarRoosterbureauAdres, logSleutelGetoond, maakStroomSleutel, roosterbureauAdres, stroomSleutel } from './stroomBericht';
import { bekijkProef, proef, stuurProef, vergeetProeven, type Proef } from './stroomProef';
import { stuurVersleuteld } from './verzendlijstMail';

const ACTIES = ['sleutel_maken', 'sleutel_tonen', 'roosterbureau', 'proef', 'proef_bekijken', 'overstappen', 'terug'] as const;
export type StroomActie = (typeof ACTIES)[number];
export const isActie = (v: unknown): v is StroomActie => ACTIES.includes(v as StroomActie);

const contactVan = (dienst: NaamDienst) => (dienst === 'AIOS' ? aiosContactAdres() : getContactPlanner());

export interface OverstapStand {
  met_namen: boolean;
  /** A key is there and can be read. */
  sleutel: boolean;
  contact_planner: string | null;
  roosterbureau: string | null;
  proef: Proef | null;
  /** Why this dienst cannot switch yet; empty: it can (with the tick when the report of the test mail stays away). */
  ontbreekt: string[];
}

export function overstapStand(dienst: NaamDienst): OverstapStand {
  const sleutel = stroomSleutel() !== null;
  const contact = contactVan(dienst);
  const roosterbureau = roosterbureauAdres(dienst);
  const wie = ontbrekendeNamen(dienst);
  return {
    met_namen: metNamen(dienst),
    sleutel,
    contact_planner: contact,
    roosterbureau,
    proef: proef(dienst),
    ontbreekt: [
      !sleutel && 'Maak de sleutel en zet die in de stroom.',
      !contact && 'Vul het contactadres van de planner in bij Mailinstellingen.',
      !roosterbureau && 'Vul het adres van het roosterbureau in.',
      wie.length > 0 && `Vul de naam en het e-mailadres in van ${wie.length === 1 ? wie[0] : `deze ${wie.length} mensen: ${wie.join(', ')}`}.`,
      !proef(dienst) && 'Stuur het proefbericht.',
    ].filter((r): r is string => Boolean(r)),
  };
}

type Uitkomst = { ok: true; sleutel?: string } | { ok: false; status: number; code: string; melding: string };
const fout = (status: number, code: string, melding: string): Uitkomst => ({ ok: false, status, code, melding });

/** One step. Every one that changes something writes the audit log itself, never with the key or an address. */
export async function voerUit(dienst: NaamDienst, actie: StroomActie, body: Record<string, unknown>, actorId: string): Promise<Uitkomst> {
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
  if (actie === 'roosterbureau') {
    const uit = bewaarRoosterbureauAdres(dienst, body.adres, actorId);
    return uit.ok ? { ok: true } : fout(400, 'INVALID_INPUT', uit.melding);
  }
  if (actie === 'proef') {
    const contact = contactVan(dienst);
    const gmail = getStoredMailSettings()?.gebruiker;
    if (!contact) return fout(409, 'GEEN_CONTACT', 'Vul eerst het contactadres van de planner in bij Mailinstellingen. Daar gaat het proefbericht heen.');
    if (!gmail) return fout(409, 'GEEN_GMAIL', 'Stel eerst het Gmail-account in bij Mailinstellingen.');
    const uit = await stuurProef(dienst, contact, gmail, dienst === 'AIOS' ? stuurAiosVersleuteld : stuurVersleuteld, actorId);
    return uit.ok ? { ok: true } : fout(502, 'MAIL_FAILED', uit.message);
  }
  if (actie === 'proef_bekijken') {
    const uit = await bekijkProef(dienst);
    return uit.ok ? { ok: true } : fout(502, 'POSTVAK', uit.message);
  }
  if (actie === 'overstappen') {
    const stand = overstapStand(dienst);
    if (stand.ontbreekt.length > 0) return fout(409, 'NOG_NIET_KLAAR', stand.ontbreekt.join(' '));
    // The app may not be able to read the mailbox (port 993 closed): then whoever got the test mail says so.
    if (stand.proef?.uitslag !== 'GELUKT' && body.proef_ontvangen !== true) return fout(409, 'PROEF_ONZEKER', 'De stroom heeft het proefbericht nog niet bevestigd. Heb je het ontvangen? Zet dan het vinkje aan.');
    const uit = stapOver(dienst, actorId);
    return uit.ok ? { ok: true } : uit;
  }
  const uit = terugNaarCodenamen(dienst, actorId);
  return uit.ok ? { ok: true } : uit;
}
