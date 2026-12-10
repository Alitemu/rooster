import { describe, expect, it } from 'vitest';
import { aiosAantalWachtend, aiosWachtHint } from './aiosRuilLopend';

/** 2.12.0: the header of an AIOS's "Ruilverzoeken bekijken" says what waits for their answer (lib/aiosRuilLopend.ts). */
describe('aiosAantalWachtend', () => {
  it('counts the received requests still open, not the answered or withdrawn ones', () => {
    const r = (status: string) => ({ status });
    expect(aiosAantalWachtend([r('IN_BEHANDELING'), r('IN_BEHANDELING'), r('GOEDGEKEURD'), r('AFGEWEZEN'), r('INGETROKKEN')])).toBe(2);
    expect(aiosAantalWachtend([])).toBe(0);
  });
});

describe('aiosWachtHint', () => {
  it('says nothing when nothing waits; in words, singular and plural', () => {
    expect(aiosWachtHint(0)).toBeUndefined();
    expect(aiosWachtHint(1)).toBe('1 verzoek wacht op je antwoord');
    expect(aiosWachtHint(3)).toBe('3 verzoeken wachten op je antwoord');
  });
});
