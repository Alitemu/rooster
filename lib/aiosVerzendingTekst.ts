/** What a mailing's outcome says on the screen of the AIOS (lib/aiosVerzending.ts). Apart from it: this has no database. */
import { telwoord } from '@/lib/aiosTelwoord';
import type { AiosVerzending } from '@/lib/aiosVerzending';

/** "Alle 12 mails zijn verstuurd." or who was missed, and why. */
export function uitslagTekst(v: AiosVerzending): string {
  if (v.zonder_melding === 'GESTUURD') return 'Naar de stroom gestuurd.';
  if (v.zonder_melding === 'NOG' && v.pogingen > 0) {
    return `Het script in de stroom mislukte en er was nog niets verstuurd. De app heeft de ${v.aantal === 1 ? 'mail' : 'mails'} opnieuw naar de stroom gestuurd (poging ${v.pogingen + 1} van 3). Nog niet bevestigd.`;
  }
  if (v.zonder_melding === 'NOG') return 'Naar de stroom gestuurd. Nog niet bevestigd.';
  if (v.zonder_melding === 'NIET') return 'De stroom heeft niet bevestigd dat deze mails zijn verstuurd.';
  if (v.fout) return `Er is niets verstuurd. ${v.fout}`;
  if (v.verstuurd === v.aantal) return v.aantal === 1 ? 'De mail is verstuurd.' : `Alle ${v.aantal} mails zijn verstuurd.`;
  return [
    `${v.verstuurd} van de ${telwoord(v.aantal, 'mail', 'mails')} verstuurd.`,
    v.niet_in_lijst.length > 0 && `Geen geldig adres voor: ${v.niet_in_lijst.join(', ')}.`,
    v.mislukt.length > 0 && `Versturen mislukt: ${v.mislukt.join(', ')}.`,
    v.zonder_uitkomst.length > 0 && `Niet in het rapport van de stroom: ${v.zonder_uitkomst.join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** What to do about a mailing that needs a look. */
export function raadTekst(v: AiosVerzending): string {
  if (!v.gemeld) {
    return 'Kijk in het postvak van de stroom of het rapport er staat. Staat het er niet, vraag de beheerder dan of de stroom in Power Automate nog aan staat.';
  }
  // The mailing went out of the app but nobody got it (2.99.0).
  if (v.probeert_opnieuw) return 'De app probeert het binnen een uur vanzelf opnieuw. Verstuur de mail nu niet zelf, anders krijgt iedereen hem twee keer.';
  if (v.fout) {
    const geprobeerd = v.pogingen > 0 ? `De app heeft het ${v.pogingen} keer opnieuw geprobeerd. ` : '';
    return geprobeerd + (v.los ? 'Laat deze mensen zelf weten waar de mail over ging.' : 'Is het opgelost? Stuur de mail dan opnieuw.');
  }
  // A mail about a swap or a change can't be sent again from the app.
  if (v.los) {
    return v.niet_in_lijst.length > 0
      ? 'Vul het adres aan en laat deze mensen zelf weten waar de mail over ging.'
      : 'Laat deze mensen zelf weten waar de mail over ging.';
  }
  return v.niet_in_lijst.length > 0
    ? 'Vul het adres aan en stuur deze mensen de mail opnieuw.'
    : 'Kijk in het rapport van de stroom wat er misging en stuur deze mensen de mail opnieuw.';
}
