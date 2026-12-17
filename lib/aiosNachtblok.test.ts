import { describe, expect, it } from 'vitest';
import { nachtblokStand, nachtblokWaarschuwing, type NachtblokInvoer } from './aiosNachtblok';

/**
 * The page warns before the AIOS roster is made when too few part-timers are known for the night blocks of Sunday
 * to Tuesday (1.6.0). Since 2.24.0 nobody gets more nights than fair (aios-solver/model.py max_nachten), so the
 * page counts how many of those blocks the part-timers' fair nights hold, and says about how many stay empty.
 */
const KWARTAAL = { van: '2027-01-06', tot: '2027-04-06' };
const dag = (i: number) => new Date(Date.parse(`${KWARTAAL.van}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);

/** 13 weeks from Wednesday 6 January 2027: a night every day, and the night blocks zo-di of Sunday to Tuesday. */
function kwartaal(vorm = 'ZO_DI'): Pick<NachtblokInvoer, 'blokken' | 'diensten'> {
  const blokken = Array.from({ length: 13 }, (_, k) => ({ id: `b${k}`, soort: 'NACHT', vorm }));
  const diensten = Array.from({ length: 91 }, (_, i) => {
    const k = Math.floor(i / 7);
    const inBlok = i % 7 >= 4; // Sunday, Monday and Tuesday of week k
    return { datum: dag(i), code: 'ND', blok_id: inBlok ? `b${k}` : null };
  });
  return { blokken, diensten };
}
const aios = (fte: number, extra: Partial<NachtblokInvoer['aios'][number]> = {}) => ({ fte, beschikbaar: [KWARTAAL], onderbreking: null, inwerken: null, ...extra });
const voltijd = (n: number) => Array.from({ length: n }, () => aios(1));

describe('nachtblokStand', () => {
  it('the only part-timer among twenty: one block of their fair nights, the other twelve stay empty', () => {
    // 91 nights, 0,8 of 19,8 fte: 3,68 nights, so at most 4 and one block of three.
    expect(nachtblokStand({ ...kwartaal(), aios: [aios(0.8), ...voltijd(19)] })).toEqual({ blokken: 13, mogen: 1, leeg: 12, tekort: true });
  });

  it('rounds the fair nights up, as the range the planner sees: 5,78 nights is 6, two blocks', () => {
    // Two at 0,8 beside eleven at 1,0: 91 x 0,8 / 12,6 is 5,78 nights each.
    expect(nachtblokStand({ ...kwartaal(), aios: [aios(0.8), aios(0.8), ...voltijd(11)] }).leeg).toBe(9);
  });

  it('enough part-timers: no warning', () => {
    // Ten at 0,8 beside two at 1,0: 7,28 nights each, so 8 and two blocks each, 20 blocks for 13.
    expect(nachtblokStand({ ...kwartaal(), aios: [...Array.from({ length: 10 }, () => aios(0.8)), ...voltijd(2)] })).toEqual({
      blokken: 13,
      mogen: 10,
      leeg: 0,
      tekort: false,
    });
  });

  it('only who is below 0,9 fte may: 0,9 is full-time for these blocks', () => {
    const stand = nachtblokStand({ ...kwartaal(), aios: [aios(1), aios(0.9), aios(0.8), aios(0.8), aios(0.6)] });
    expect(stand.mogen).toBe(3);
  });

  it('a saldo of nights moves the fair range, as the solver counts it', () => {
    // 3,68 + 6 is 9,68: at most 10 nights, three blocks.
    expect(nachtblokStand({ ...kwartaal(), aios: [aios(0.8, { saldo_nachten: 6 }), ...voltijd(19)] }).leeg).toBe(10);
  });

  it('every block stays empty when nobody entered a part-time day', () => {
    expect(nachtblokStand({ ...kwartaal(), aios: voltijd(12) })).toEqual({ blokken: 13, mogen: 0, leeg: 13, tekort: true });
  });

  it('leaves out a block cut up around feestdagen, an evening block and a block of other days', () => {
    for (const geval of [kwartaal('LOS'), kwartaal('WO_VR')]) expect(nachtblokStand({ ...geval, aios: [] })).toEqual({ blokken: 0, mogen: 0, leeg: 0, tekort: false });
    const avond = { blokken: [{ id: 'a', soort: 'AVOND', vorm: 'ZO_DI' }], diensten: [{ datum: dag(4), code: 'AD', blok_id: 'a' }] };
    expect(nachtblokStand({ ...avond, aios: [] }).blokken).toBe(0);
  });

  it('leaves out who is worked in or has interrupted the training for every block', () => {
    const stand = nachtblokStand({ ...kwartaal(), aios: [aios(0.8, { inwerken: KWARTAAL }), aios(0.8, { onderbreking: KWARTAAL }), ...voltijd(10)] });
    expect(stand.mogen).toBe(0);
  });

  it('leaves out who is not in the pool on the days of any block', () => {
    const stand = nachtblokStand({ ...kwartaal(), aios: [aios(0.8, { beschikbaar: [{ van: dag(0), tot: dag(2) }] }), ...voltijd(5)] });
    expect(stand.mogen).toBe(0);
  });
});

describe('nachtblokWaarschuwing', () => {
  it('says nothing when there are enough part-timers', () => {
    expect(nachtblokWaarschuwing({ blokken: 13, mogen: 5, leeg: 0, tekort: false })).toBeNull();
  });

  it('names the blocks, who may do them, about how many stay empty and what the planner checks', () => {
    const tekst = nachtblokWaarschuwing({ blokken: 13, mogen: 2, leeg: 11, tekort: true })!;
    expect(tekst).toContain('Te weinig AIOS in deeltijd voor de nachtblokken van zondag tot en met dinsdag. Dit kwartaal heeft er 13.');
    expect(tekst).toContain('Maar 2 AIOS mogen die doen: alleen wie een deeltijdfactor lager dan 0,9 heeft, bijvoorbeeld 0,8.');
    expect(tekst).toContain('Niemand krijgt meer nachten dan eerlijk, dus ongeveer 11 van deze blokken blijven leeg.');
    expect(tekst).toContain('Controleer of alle AIOS hun parttimedagen juist hebben opgegeven. Wie niets heeft opgegeven, telt als voltijd.');
  });

  it('is in words for nobody, for one and for all', () => {
    expect(nachtblokWaarschuwing({ blokken: 13, mogen: 0, leeg: 13, tekort: true })).toContain('Geen enkele AIOS mag die doen');
    expect(nachtblokWaarschuwing({ blokken: 13, mogen: 0, leeg: 13, tekort: true })).toContain('dus deze blokken blijven allemaal leeg.');
    expect(nachtblokWaarschuwing({ blokken: 4, mogen: 1, leeg: 1, tekort: true })).toContain('Maar 1 AIOS mag die doen');
    expect(nachtblokWaarschuwing({ blokken: 4, mogen: 1, leeg: 1, tekort: true })).toContain('dus ongeveer 1 van deze blokken blijft leeg.');
  });
});
