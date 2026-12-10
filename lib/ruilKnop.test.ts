import { describe, it, expect } from 'vitest';
import { dienstRuilbaar } from './ruilKnop';
import { checkSwapAllowed } from './swapEligibility';

describe('dienstRuilbaar: "Dienst ruilen" behind a dienst (2.11.0)', () => {
  it('only on a definitief roster', () => {
    expect(dienstRuilbaar('2027-03-04', true, '2027-03-01')).toBe(true);
    expect(dienstRuilbaar('2027-03-04', false, '2027-03-01')).toBe(false);
  });

  it('today still counts, yesterday does not', () => {
    expect(dienstRuilbaar('2027-03-01', true, '2027-03-01')).toBe(true);
    expect(dienstRuilbaar('2027-02-28', true, '2027-03-01')).toBe(false);
  });

  it('across a year boundary', () => {
    expect(dienstRuilbaar('2028-01-01', true, '2027-12-31')).toBe(true);
    expect(dienstRuilbaar('2027-12-31', true, '2028-01-01')).toBe(false);
  });

  it('agrees with what the server allows on the date', () => {
    const nu = new Date(2027, 2, 1, 10, 0);
    for (const datum of ['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']) {
      const server = checkSwapAllowed({ periodStatus: 'GEPUBLICEERD', definitiefOp: '2027-01-01T00:00:00Z', slotDates: [datum, '2027-03-10'] }, nu);
      expect(dienstRuilbaar(datum, true, '2027-03-01'), datum).toBe(server.allowed);
    }
  });
});
