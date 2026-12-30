/**
 * The verzendlijst of the AIOS: the ready mails before they are encrypted for the flow (lib/stroomBericht.ts, sent
 * by lib/aiosMail.ts). A copy of lib/verzendlijst.ts, not an import of it (docs/development/diensten.md, "Copied, not
 * changed"): a change for the achterwacht's mails never changes the AIOS's.
 */

/** What a bericht is about. */
export type VerzendlijstSoort =
  | 'UITNODIGING'
  | 'HERINNERING'
  | 'LAATSTE_HERINNERING'
  | 'RUILVERZOEK'
  | 'RUIL_BEVESTIGING'
  | 'RUIL_UITKOMST'
  | 'RUIL_INGETROKKEN'
  | 'RUIL_HERINNERING'
  | 'RUIL_HERINNERING_BEVESTIGING'
  | 'LINK_AANVRAAG'
  | 'ROOSTER_VOORLOPIG'
  | 'ROOSTER_DEFINITIEF'
  | 'RUIL_DOORGEVEN'
  // 2.10.0: the definitieve roster to the codenaam Roosterbureau, as text with a line per dienst since 2.11.0.
  | 'ROOSTER_ROOSTERBUREAU'
  // 2.30.0: to the AIOS of a change by hand in a definitief roster (lib/aiosWijzigingMelding.ts).
  | 'ROOSTER_WIJZIGING'
  // 2.32.0: a withdrawn roster (lib/aiosPublicatie.ts) and a moved deadline (lib/aiosDeadlineMail.ts).
  | 'ROOSTER_INGETROKKEN'
  | 'DEADLINE_GEWIJZIGD';

export interface VerzendlijstBericht {
  soort: VerzendlijstSoort;
  codenaam: string;
  onderwerp: string;
  tekst: string;
  /**
   * Who is in the CC, only on RUIL_DOORGEVEN (the two who swapped and the
   * Planner). Never an address, like `codenaam`. Absent on every other bericht.
   */
  cc?: string[];
}

export interface Verzendlijst {
  /** Which dienst this mailing is of. Set by buildVerzendlijst: a mailing cannot claim to be the other dienst's. */
  dienst: 'AIOS';
  /** What this mailing is. Every bericht in it has the same soort. */
  soort: VerzendlijstSoort;
  /** Sent without the planner pressing a button (a scheduled reminder, a swap). */
  automatisch: boolean;
  periode: string;
  aantal: number;
  verstuurd_op: string;
  berichten: VerzendlijstBericht[];
}

export function buildVerzendlijst(
  meta: { soort: VerzendlijstSoort; automatisch: boolean; periode: string },
  berichten: VerzendlijstBericht[],
  now: Date = new Date()
): Verzendlijst {
  return { dienst: 'AIOS', ...meta, aantal: berichten.length, verstuurd_op: now.toISOString(), berichten };
}

/** "donderdag 24 september 2026 om 22:00" */
export function deadlineTekst(deadline: string): string {
  return new Date(deadline).toLocaleString('nl-NL', { dateStyle: 'full', timeStyle: 'short' });
}

/**
 * Somebody in a mail's onderwerp or tekst, marked (2.12.0): `{[aios03]}`. Just before the mail leaves,
 * lib/stroomBericht.ts puts today's name in its place. The AIOS's own copy of naamInMail in lib/verzendlijst.ts
 * (docs/development/diensten.md, "Copied, not changed").
 */
export function aiosNaamInMail(codenaam: string): string {
  // No one named, nothing to mark: an empty "{[]}" would reach the reader.
  return codenaam ? `{[${codenaam}]}` : '';
}

/**
 * Where to go with a question, at the end of a mail (2.32.0): with the contactadres of the AIOS's planner when
 * there is one. A reply to the mail itself ends up in the flow's mailbox.
 */
export function aiosContactZin(contact: string | null | undefined): string {
  return contact ? `Neem dan contact op met de planner: mail naar ${contact}.` : 'Neem dan contact op met de planner.';
}

/** Under a link in a mail: whoever has it can do what that person can. */
export const AIOS_LINK_WAARSCHUWING = 'Deze link is alleen voor jou. Stuur hem niet door.';
