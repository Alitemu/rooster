/**
 * What a participant of the achterwacht has to answer (1.5.0).
 *
 * A request from a colleague sat behind two taps: open Ruilen, then
 * "Ruilverzoeken bekijken". Nothing on the page said it was there, and
 * Goedkeuren moved both shifts at one tap with no way back. The header of
 * Ruilen now says how many wait, the list is open when one does, and
 * approving asks first.
 *
 * No db import: components/PersonalRosterView.tsx and
 * components/SwapManagementPanel.tsx import this in the browser.
 */

export interface RuilVerzoekKort {
  status: string;
  respondent_person_id: string | null;
}

/** The requests of colleagues this person has not answered yet. */
export function aantalWachtend(verzoeken: ReadonlyArray<RuilVerzoekKort>, personId: string): number {
  return verzoeken.filter((v) => v.status === 'PENDING' && v.respondent_person_id === personId).length;
}

/** A request as the page reads it to mark the diensten in it (2.12.0). */
export interface RuilVerzoekLopend extends RuilVerzoekKort {
  aanvrager_person_id: string;
  aangeboden_datum: string;
  aangeboden_type: string;
  gevraagde_datum: string;
  gevraagde_type: string;
}

export type LopendeRuil = 'VERSTUURD' | 'ONTVANGEN';

/**
 * The person's own diensten in a request still open, keyed "datum/teller" as the roster lists them (2.12.0):
 * the one they offered (VERSTUURD) and the one a colleague asks of them (ONTVANGEN). The row says so, so a
 * second request for the same dienst is not made by mistake and a waiting answer is in sight.
 */
export function lopendeRuilen(verzoeken: ReadonlyArray<RuilVerzoekLopend>, personId: string): Map<string, LopendeRuil> {
  const lopend = new Map<string, LopendeRuil>();
  for (const v of verzoeken) {
    if (v.status !== 'PENDING') continue;
    // Received first: what waits for their answer is what the row should say.
    if (v.respondent_person_id === personId) lopend.set(`${v.gevraagde_datum}/${v.gevraagde_type}`, 'ONTVANGEN');
    else if (v.aanvrager_person_id === personId && !lopend.has(`${v.aangeboden_datum}/${v.aangeboden_type}`)) {
      lopend.set(`${v.aangeboden_datum}/${v.aangeboden_type}`, 'VERSTUURD');
    }
  }
  return lopend;
}

/** The words in the row of a dienst in an open request. */
export const LOPEND_TEKST: Record<LopendeRuil, string> = {
  VERSTUURD: 'Ruilverzoek loopt',
  ONTVANGEN: 'Ruilverzoek ontvangen, wacht op je antwoord',
};

/** The words beside "Ruilen", or nothing when no request waits. */
export function wachtHint(aantal: number): string | undefined {
  if (aantal <= 0) return undefined;
  return aantal === 1 ? '1 verzoek wacht op je antwoord' : `${aantal} verzoeken wachten op je antwoord`;
}

/**
 * The question before a swap is approved, from the side of the one who
 * approves: they give the shift that was asked for and get the one that
 * was offered.
 */
export function goedkeurVraag(ruil: { geef: string; krijg: string; van: string }): string {
  return `Je geeft je dienst op ${ruil.geef} aan ${ruil.van} en krijgt de dienst op ${ruil.krijg}. Daarna is de ruil definitief.`;
}
