import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import fc from 'fast-check';
import { gatenDoorNieuwePeriode, gatenTussenPerioden } from './periodeGaten';
import { addDays } from './holidays';

/**
 * Days between two periods that belong to none (2.27.0): named on the start page, and in the form for a new
 * period before it is made. Mondays and Sundays of 2027: 04-01 is a Monday.
 */
const p = (start_datum: string, eind_datum: string) => ({ start_datum, eind_datum });
const VANDAAG = '2027-01-01';

describe('gatenTussenPerioden', () => {
  it('none between two periods that join, in whichever order they are given', () => {
    const lijst = [p('2027-03-29', '2027-06-27'), p('2027-01-04', '2027-03-28')];
    expect(gatenTussenPerioden(lijst, VANDAAG, true)).toEqual([]);
    expect(gatenTussenPerioden([...lijst].reverse(), VANDAAG, true)).toEqual([]);
  });

  it('a week in between, a single day in between, and more than one gap', () => {
    expect(gatenTussenPerioden([p('2027-01-04', '2027-03-28'), p('2027-04-05', '2027-06-27')], VANDAAG, true)).toEqual([{ van: '2027-03-29', tot: '2027-04-04' }]);
    expect(gatenTussenPerioden([p('2027-01-06', '2027-04-06'), p('2027-04-08', '2027-07-06')], VANDAAG, false)).toEqual([{ van: '2027-04-07', tot: '2027-04-07' }]);
    expect(gatenTussenPerioden([p('2027-01-04', '2027-01-31'), p('2027-02-08', '2027-02-28'), p('2027-03-15', '2027-04-04')], VANDAAG, true)).toEqual([
      { van: '2027-02-01', tot: '2027-02-07' },
      { van: '2027-03-01', tot: '2027-03-14' },
    ]);
  });

  it('a draft of the achterwacht is read in whole weeks, as opening it makes it; a quarter of the AIOS is not', () => {
    // Typed from a Wednesday: opening makes it the Monday, so nothing is left out.
    const lijst = [p('2027-01-04', '2027-03-28'), p('2027-03-31', '2027-06-25')];
    expect(gatenTussenPerioden(lijst, VANDAAG, true)).toEqual([]);
    expect(gatenTussenPerioden(lijst, VANDAAG, false)).toEqual([{ van: '2027-03-29', tot: '2027-03-30' }]);
  });

  it('a gap that is over is history; one that is going on is not', () => {
    const lijst = [p('2027-01-04', '2027-03-28'), p('2027-04-05', '2027-06-27')];
    expect(gatenTussenPerioden(lijst, '2027-04-04', true)).toHaveLength(1);
    expect(gatenTussenPerioden(lijst, '2027-04-05', true)).toEqual([]);
  });

  it('a period inside another one hides no gap and makes none', () => {
    expect(gatenTussenPerioden([p('2027-01-04', '2027-06-27'), p('2027-02-01', '2027-02-28'), p('2027-07-05', '2027-08-01')], VANDAAG, true)).toEqual([
      { van: '2027-06-28', tot: '2027-07-04' },
    ]);
  });

  it('for any list: exactly the days between the first and the last that no period has', () => {
    const dag = (n: number) => addDays('2027-01-04', n);
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 40 })), { minLength: 1, maxLength: 6 }), (ruw) => {
        const lijst = ruw.map(([van, duur]) => p(dag(van), dag(van + duur)));
        const eerste = Math.min(...ruw.map(([van]) => van));
        const laatste = Math.max(...ruw.map(([van, duur]) => van + duur));
        const zonder: string[] = [];
        for (let n = eerste; n <= laatste; n++) if (!ruw.some(([van, duur]) => n >= van && n <= van + duur)) zonder.push(dag(n));
        const inGaten: string[] = [];
        for (const g of gatenTussenPerioden(lijst, VANDAAG, false)) for (let d = g.van; d <= g.tot; d = addDays(d, 1)) inGaten.push(d);
        expect(inGaten).toEqual(zonder);
      }),
      { numRuns: 200 }
    );
  });
});

describe('gatenDoorNieuwePeriode', () => {
  const bestaand = [p('2027-01-04', '2027-01-31'), p('2027-02-08', '2027-02-28'), p('2027-06-07', '2027-07-04')];

  it('the days before and after the new period, not a gap that was there already', () => {
    expect(gatenDoorNieuwePeriode(p('2027-03-15', '2027-05-30'), bestaand, VANDAAG, true)).toEqual([
      { van: '2027-03-01', tot: '2027-03-14' },
      { van: '2027-05-31', tot: '2027-06-06' },
    ]);
    expect(gatenDoorNieuwePeriode(p('2027-03-01', '2027-06-06'), bestaand, VANDAAG, true)).toEqual([]);
  });

  it('nothing while a date is missing or the two are the wrong way round', () => {
    expect(gatenDoorNieuwePeriode(p('', '2027-05-30'), bestaand, VANDAAG, true)).toEqual([]);
    expect(gatenDoorNieuwePeriode(p('2027-03-15', ''), bestaand, VANDAAG, true)).toEqual([]);
    expect(gatenDoorNieuwePeriode(p('2027-03-15', '2027-03-01'), bestaand, VANDAAG, true)).toEqual([]);
  });
});

describe('on the start page', () => {
  const bron = fs.readFileSync(path.resolve(__dirname, '../app/planner/page.tsx'), 'utf8');
  it('in the list of each pool and in the form for a new period, the AIOS\'s quarters not rounded', () => {
    expect(bron).toContain("gatenTussenPerioden(groep.periodes, localIsoDate(), groep.pool.type !== 'AIOS')");
    expect(bron).toMatch(/gatenDoorNieuwePeriode\(form, periods\.filter\(\(p\) => p\.pool_id === form\.pool_id\), localIsoDate\(\), !aiosGekozen\)/);
  });
});
