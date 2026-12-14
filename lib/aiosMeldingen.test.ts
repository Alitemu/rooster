import { describe, it, expect } from 'vitest';
import { aiosMeldingTekst, aiosMeldingType } from '@/lib/aiosMeldingen';

/** How an AIOS's swap mail reads as a melding (lib/aiosMeldingen.ts). */
describe('aiosMeldingType', () => {
  it('a request and its reminder ask for an answer', () => {
    expect(aiosMeldingType('RUILVERZOEK', 'Nieuw ruilverzoek AIOS')).toBe('RUILVERZOEK');
    expect(aiosMeldingType('RUIL_HERINNERING', 'Herinnering')).toBe('RUILVERZOEK');
  });
  it('an outcome went through or not; a withdrawal did not', () => {
    expect(aiosMeldingType('RUIL_UITKOMST', 'Je ruil is goedgekeurd')).toBe('RUIL_GOEDGEKEURD');
    expect(aiosMeldingType('RUIL_UITKOMST', 'Je hebt een ruil goedgekeurd')).toBe('RUIL_GOEDGEKEURD');
    expect(aiosMeldingType('RUIL_UITKOMST', 'Je ruilverzoek is afgewezen')).toBe('RUIL_AFGEWEZEN');
    expect(aiosMeldingType('RUIL_UITKOMST', 'Je ruilverzoek is ingetrokken')).toBe('RUIL_AFGEWEZEN');
    expect(aiosMeldingType('RUIL_INGETROKKEN', 'Ruilverzoek ingetrokken')).toBe('RUIL_AFGEWEZEN');
  });
});

describe('aiosMeldingTekst', () => {
  it('drops the greeting and shows names plain', () => {
    expect(aiosMeldingTekst('Beste {[aios03]},\n\n{[aios04]} heeft je ruil goedgekeurd.')).toBe('aios04 heeft je ruil goedgekeurd.');
  });
  it('a text without greeting stays as it is', () => {
    expect(aiosMeldingTekst('Je ruilverzoek is verstuurd.')).toBe('Je ruilverzoek is verstuurd.');
  });
});
