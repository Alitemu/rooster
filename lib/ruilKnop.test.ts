import { describe, it, expect } from 'vitest';
import { ruilKnop } from './ruilKnop';
import { checkSwapAllowed } from './swapEligibility';

describe('ruilKnop: "Dienst ruilen" behind a dienst (2.11.0), grey once the dienst is past (2.12.0)', () => {
  it('only on a definitief roster', () => {
    expect(ruilKnop('2027-03-04', true, '2027-03-01')).toBe('RUILEN');
    expect(ruilKnop('2027-03-04', false, '2027-03-01')).toBe('GEEN');
    // A voorlopig roster: not even the grey one, a past dienst there is no reason to say anything.
    expect(ruilKnop('2027-02-01', false, '2027-03-01')).toBe('GEEN');
  });

  it('today still counts, yesterday is grey', () => {
    expect(ruilKnop('2027-03-01', true, '2027-03-01')).toBe('RUILEN');
    expect(ruilKnop('2027-02-28', true, '2027-03-01')).toBe('GEWEEST');
  });

  it('across a year boundary', () => {
    expect(ruilKnop('2028-01-01', true, '2027-12-31')).toBe('RUILEN');
    expect(ruilKnop('2027-12-31', true, '2028-01-01')).toBe('GEWEEST');
  });

  it('agrees with what the server allows on the date', () => {
    const nu = new Date(2027, 2, 1, 10, 0);
    for (const datum of ['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']) {
      const server = checkSwapAllowed({ periodStatus: 'GEPUBLICEERD', definitiefOp: '2027-01-01T00:00:00Z', slotDates: [datum, '2027-03-10'] }, nu);
      expect(ruilKnop(datum, true, '2027-03-01') === 'RUILEN', datum).toBe(server.allowed);
    }
  });
});
