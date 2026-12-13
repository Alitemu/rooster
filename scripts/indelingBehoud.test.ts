import { describe, expect, it } from 'vitest';
import { normaal, verdwenen } from './indelingBehoud.mjs';

describe('indeling-behoud: what counts as the same text', () => {
  it('drops numbers, dates by name, signs around it and the names of the test', () => {
    expect(normaal('📋 Statusrapport downloaden')).toBe('Statusrapport downloaden');
    expect(normaal('Herinnering sturen aan iedereen die nog niet heeft ingediend (12)')).toBe(
      'Herinnering sturen aan iedereen die nog niet heeft ingediend (#)'
    );
    expect(normaal('maandag 4 januari, Avonddiensten: beschikbaar')).toBe('«dag» # «maand», Avonddiensten: beschikbaar');
    expect(normaal('Uitloopdienst di 5 aug: staf07. Wijzigen', [[/staf07/g, '«codenaam»']])).toBe('Uitloopdienst di # «maand»: «codenaam». Wijzigen');
    expect(normaal('  Dienst   ruilen  →')).toBe('Dienst ruilen');
  });

  it('keeps the words: a different word is a different text', () => {
    expect(normaal('Rooster verwijderen')).not.toBe(normaal('Rooster versturen'));
  });
});

describe('indeling-behoud: what is gone', () => {
  const was = {
    planner: { 'Statusrapport downloaden': ['periode-exporteren'], Mailinstellingen: ['periode-exporteren', 'start'] },
    deelnemer: { 'Herinnering sturen': ['definitief'] },
  };

  it('a text that moved to another page is not gone', () => {
    const nu = { planner: new Set(['Statusrapport downloaden', 'Mailinstellingen']), deelnemer: new Set(['Herinnering sturen']) };
    expect(verdwenen(was, nu, {})).toEqual([]);
  });

  it('a text that is nowhere is gone, with where it stood', () => {
    const nu = { planner: new Set(['Mailinstellingen']), deelnemer: new Set<string>() };
    expect(verdwenen(was, nu, {})).toEqual([
      'planner: "Statusrapport downloaden" (stond op periode-exporteren)',
      'deelnemer: "Herinnering sturen" (stond op definitief)',
    ]);
  });

  it('a text renamed on purpose counts when the new one is there, and only then', () => {
    const hernoemd = { planner: { 'Statusrapport downloaden': 'Statusrapport' } };
    const met = { planner: new Set(['Statusrapport', 'Mailinstellingen']), deelnemer: new Set(['Herinnering sturen']) };
    expect(verdwenen(was, met, hernoemd)).toEqual([]);
    const zonder = { planner: new Set(['Mailinstellingen']), deelnemer: new Set(['Herinnering sturen']) };
    expect(verdwenen(was, zonder, hernoemd)).toEqual([
      'planner: "Statusrapport downloaden" (stond op periode-exporteren) en ook "Statusrapport" is er niet',
    ]);
  });

  it('a text moved on purpose to another part counts there, and only when it is listed', () => {
    const nu = { planner: new Set(['Statusrapport downloaden']), deelnemer: new Set(['Herinnering sturen', 'Mailinstellingen']) };
    expect(verdwenen(was, nu, {}, ['Mailinstellingen'])).toEqual([]);
    expect(verdwenen(was, nu, {})).toEqual(['planner: "Mailinstellingen" (stond op periode-exporteren, start)']);
    const nergens = { planner: new Set(['Statusrapport downloaden']), deelnemer: new Set(['Herinnering sturen']) };
    expect(verdwenen(was, nergens, {}, ['Mailinstellingen'])).toHaveLength(1);
  });

  it('a text taken away on purpose counts as there only for the part it is listed under', () => {
    const nu = { planner: new Set(['Statusrapport downloaden', 'Mailinstellingen']), deelnemer: new Set<string>() };
    expect(verdwenen(was, nu, {}, [], { deelnemer: { 'Herinnering sturen': 'weg' } })).toEqual([]);
    expect(verdwenen(was, nu, {}, [], { planner: { 'Herinnering sturen': 'weg' } })).toHaveLength(1);
  });

  it('the participant side is not the planner side: a text on the other side does not count', () => {
    const nu = { planner: new Set(['Statusrapport downloaden', 'Mailinstellingen', 'Herinnering sturen']), deelnemer: new Set<string>() };
    expect(verdwenen(was, nu, {})).toHaveLength(1);
  });
});
