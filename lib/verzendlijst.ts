/**
 * The "verzendlijst": the ready mails of one mailing, before they are encrypted for the Power Automate flow
 * (lib/stroomBericht.ts, sent by lib/verzendlijstMail.ts). A bericht says who it is for and who it names by what the
 * app shows them as (`codenaam`, with names in the app the name); the addresses and today's names go in at the last
 * moment. Every mail to a participant goes this way.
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
  // 2.9.0: to Planner once the deadline for remarks passed (lib/definitiefHerinnering.ts), and to everyone
  // who got the voorlopig roster when it is withdrawn (lib/publication.ts).
  | 'DEADLINE_DEFINITIEF'
  | 'ROOSTER_INGETROKKEN'
  // 2.10.0: the definitieve roster to the codenaam Roosterbureau, as text with a line per dienst since 2.11.0.
  | 'ROOSTER_ROOSTERBUREAU'
  // 2.30.0: to the two people of a change by hand in a definitief roster (lib/wijzigingMelding.ts).
  | 'ROOSTER_WIJZIGING'
  // 2.32.0: to everyone who was invited, when the planner moves the deadline (lib/deadlineMail.ts).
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
  dienst: 'ACHTERWACHT';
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
  return { dienst: 'ACHTERWACHT', ...meta, aantal: berichten.length, verstuurd_op: now.toISOString(), berichten };
}

/** "donderdag 24 september 2026 om 22:00" */
export function deadlineTekst(deadline: string): string {
  return new Date(deadline).toLocaleString('nl-NL', { dateStyle: 'full', timeStyle: 'short' });
}

/**
 * Somebody in a mail's onderwerp or tekst, marked (2.12.0): `{[staf07]}`. Just before the mail leaves,
 * lib/stroomBericht.ts puts today's name in its place, the reader's own as their voornaam. Every name in a mail goes
 * through here where the text is made. tests/smtpSink.ts checks every mail a test reads: nobody reads their own whole
 * name in a text, the sign of a name that was not marked.
 */
export function naamInMail(codenaam: string): string {
  // No one named, nothing to mark: an empty "{[]}" would reach the reader.
  return codenaam ? `{[${codenaam}]}` : '';
}

/**
 * The same for a text someone typed (the planner's reminder text, components/ExportDialog.tsx): the codenaam
 * as a whole word, the way lib/reminderText.ts put it in. Never part of a longer word or another codenaam.
 */
export function markeerCodenaam(tekst: string, codenaam: string): string {
  if (!codenaam) return tekst;
  const veilig = codenaam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return tekst.replace(new RegExp(`(?<![\\p{L}\\p{N}_\\-{\\[])${veilig}(?![\\p{L}\\p{N}_\\-\\]}])`, 'gu'), () => naamInMail(codenaam));
}

/**
 * Where to go with a question, at the end of a mail (2.32.0): with the planner's contactadres of
 * Mailinstellingen when there is one. A reply to the mail itself ends up in the flow's mailbox.
 */
export function contactZin(contact: string | null | undefined): string {
  return contact ? `Neem dan contact op met de planner: mail naar ${contact}.` : 'Neem dan contact op met de planner.';
}
