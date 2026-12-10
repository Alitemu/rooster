/**
 * What an AIOS's own page says about their open swap requests (2.12.0), copied from the achterwacht's
 * lib/ruilWachtend.ts (docs/development/diensten.md, "Copied, not changed").
 *
 * No db import: components/AiosMijnRooster.tsx and app/aios/[token]/page.tsx import this in the browser.
 */

/** VERSTUURD: a dienst they offered in their own open request. ONTVANGEN: one a colleague asks of them. */
export type AiosLopendeRuil = 'VERSTUURD' | 'ONTVANGEN';

export interface AiosLopendeDienst {
  dienst_id: string;
  soort: AiosLopendeRuil;
}

/** The words in the row of a dienst in an open request. */
export const AIOS_LOPEND_TEKST: Record<AiosLopendeRuil, string> = {
  VERSTUURD: 'Ruilverzoek loopt',
  ONTVANGEN: 'Ruilverzoek ontvangen, wacht op je antwoord',
};

/** The words beside "Ruilverzoeken bekijken", or nothing when no request of a colleague waits for their answer. */
export function aiosWachtHint(aantal: number): string | undefined {
  if (aantal <= 0) return undefined;
  return aantal === 1 ? '1 verzoek wacht op je antwoord' : `${aantal} verzoeken wachten op je antwoord`;
}

/** The requests of colleagues not answered yet, from the received list. */
export function aiosAantalWachtend(ontvangen: ReadonlyArray<{ status: string }>): number {
  return ontvangen.filter((r) => r.status === 'IN_BEHANDELING').length;
}
