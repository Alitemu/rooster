import { describe, expect, it } from 'vitest';
import { aiosActieMelding, aiosMailControleZin } from './AiosPubliceren';

/**
 * What the AIOS's publish card says after an action. "Rooster opnieuw mailen" says the mail went only when it did
 * (2.25.0, the audit: without mail set up it read "De mail is opnieuw verstuurd. Er is geen e-mail verstuurd, ...").
 */
const NIET_INGESTELD = 'Er is geen e-mail verstuurd, omdat de mail voor de AIOS nog niet is ingesteld. Dat doe je bij de mailinstellingen van de AIOS.';

describe('the notice after Rooster opnieuw mailen', () => {
  it('says how many AIOS got it again when it went', () => {
    const m = aiosActieMelding('opnieuw', { verstuurd: true, aantal: 12 }, undefined, 'stroom@example.test');
    expect(m).toEqual({ fout: false, tekst: `De mail aan 12 AIOS is opnieuw verstuurd. ${aiosMailControleZin('stroom@example.test')}` });
  });

  it('never says it went when it did not', () => {
    for (const melding of [NIET_INGESTELD, 'De e-mail is niet verstuurd: de server antwoordt niet.']) {
      const m = aiosActieMelding('opnieuw', { verstuurd: false, melding }, undefined, null);
      expect(m).toEqual({ fout: true, tekst: melding });
      expect(m.tekst).not.toMatch(/opnieuw verstuurd/);
    }
  });
});

describe('the notice after the other actions', () => {
  it('publiceren and definitief say what happened, also without mail', () => {
    expect(aiosActieMelding('publiceren', { verstuurd: false, melding: NIET_INGESTELD }, undefined, null)).toEqual({
      fout: true,
      tekst: `Voorlopig gepubliceerd. ${NIET_INGESTELD}`,
    });
    expect(aiosActieMelding('definitief', { verstuurd: true, aantal: 3 }, { verstuurd: true }, null).tekst).toBe(
      `Het rooster is definitief. De mail aan 3 AIOS is verstuurd. Het hele rooster is naar het roosterbureau gestuurd. ${aiosMailControleZin(null)}`
    );
  });

  it('intrekken says who was mailed, or only that when nobody had the roster by mail (2.32.0)', () => {
    expect(aiosActieMelding('intrekken', null, undefined, null)).toEqual({ fout: false, tekst: 'De publicatie is ingetrokken.' });
    expect(aiosActieMelding('intrekken', { verstuurd: true, aantal: 4, roosterbureau: true }, undefined, null, true)).toEqual({
      fout: false,
      tekst: 'De publicatie is ingetrokken. De mail daarover aan 4 AIOS en het roosterbureau is verstuurd. Of de mails echt zijn verstuurd, zie je binnen een uur bij Versturen.',
    });
    expect(aiosActieMelding('intrekken', { verstuurd: true, aantal: 4, roosterbureau: false }, undefined, null, true).tekst).toContain('aan 4 AIOS is verstuurd');
    expect(aiosActieMelding('intrekken', { verstuurd: false, melding: 'Niet gelukt.' }, undefined, null)).toEqual({ fout: true, tekst: 'De publicatie is ingetrokken. Niet gelukt.' });
  });
});
