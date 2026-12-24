import { describe, it, expect } from 'vitest';
import { deadlineVoorbij, deadlineZinVoorlopig, laatsteDefinitiefDeadline, leesDefinitiefDeadline, uiterlijkZin } from './definitiefDeadline';
import { volgendeStap, type PeriodeStand } from './volgendeStap';

/**
 * The date for definitief (2.9.0, the planner's wish): required before the voorlopig roster goes out, the
 * staff's deadline for remarks up to and including that day, and never acted on by the app itself.
 */
describe('the date for definitief', () => {
  const periode = { start_datum: '2027-03-29', eind_datum: '2027-06-27' };

  it('is required, a real date in YYYY-MM-DD, today or later', () => {
    for (const fout of [undefined, '  ', 20270201, '2027-02-29', '2027-01-09']) {
      expect(leesDefinitiefDeadline(fout, '2027-01-10', periode), String(fout)).toMatchObject({ ok: false });
    }
    expect(leesDefinitiefDeadline('2027-01-10', '2027-01-10', periode)).toEqual({ ok: true, datum: '2027-01-10' });
    expect(leesDefinitiefDeadline(' 2027-03-01 ', '2027-01-10', periode)).toEqual({ ok: true, datum: '2027-03-01' });
  });

  it('is before the period starts, and at most its last day once it has begun (2.27.0)', () => {
    const lees = (datum: string, vandaag: string) => leesDefinitiefDeadline(datum, vandaag, periode);
    expect(lees('2027-03-28', '2027-01-10')).toEqual({ ok: true, datum: '2027-03-28' });
    expect(lees('2027-03-29', '2027-01-10')).toEqual({
      ok: false,
      melding: 'De datum voor definitief is te laat. Kies uiterlijk 28-03-2027, de dag voordat de periode begint.',
    });
    expect(lees('2031-01-01', '2027-01-10')).toMatchObject({ ok: false });
    // The day before the start: that day itself still.
    expect(lees('2027-03-28', '2027-03-28')).toEqual({ ok: true, datum: '2027-03-28' });
    // Published late: the start day and later, up to the last day.
    expect(lees('2027-06-27', '2027-03-29')).toEqual({ ok: true, datum: '2027-06-27' });
    expect(lees('2027-06-28', '2027-03-29')).toEqual({
      ok: false,
      melding: 'De datum voor definitief is te laat. Kies uiterlijk 27-06-2027, de laatste dag van de periode.',
    });
    // After the period: today, so the roster can still be published.
    expect(laatsteDefinitiefDeadline('2027-07-05', periode)).toBe('2027-07-05');
    expect(lees('2027-07-05', '2027-07-05')).toEqual({ ok: true, datum: '2027-07-05' });
    expect(uiterlijkZin('2027-07-05', periode)).toBe('De periode is al voorbij. Kies vandaag.');
    // Today is always a choice, whenever it is.
    for (const vandaag of ['2027-01-01', '2027-03-28', '2027-03-29', '2027-06-27', '2027-06-28', '2028-01-01']) {
      expect(lees(vandaag, vandaag), vandaag).toEqual({ ok: true, datum: vandaag });
    }
  });

  it('has passed from the day after it, not on the day itself', () => {
    expect(deadlineVoorbij('2027-02-01', '2027-02-01')).toBe(false);
    expect(deadlineVoorbij('2027-02-01', '2027-02-02')).toBe(true);
    expect(deadlineVoorbij(null, '2027-02-02')).toBe(false);
  });

  it('is said in words in the mail, the date written out (2.32.0), with the contactadres when there is one', () => {
    expect(deadlineZinVoorlopig('2027-02-01', null)).toBe(
      'Klopt er iets niet? Laat het de planner uiterlijk maandag 1 februari 2027 weten. Daarna wordt het rooster definitief gemaakt. Je krijgt dan nog een bericht.'
    );
    expect(deadlineZinVoorlopig('2027-02-01', 'planner@rooster.test')).toContain('weten: mail naar planner@rooster.test.');
  });
});

describe('Volgende stap with the date', () => {
  const stand = (extra: Partial<PeriodeStand>): PeriodeStand => ({
    status: 'GEPUBLICEERD',
    deadline: '2026-12-01T12:00',
    uitgenodigd_op: '2026-11-01T10:00:00Z',
    gepubliceerd_op: '2027-01-20T10:00:00Z',
    definitief_op: null,
    submission_stats: { not_started: 0, in_progress: 0, confirmed: 5 },
    lege_diensten: 0,
    mail_ingesteld: true,
    ...extra,
  });

  it('before the date: until when remarks can come, and that the planner makes it definitief', () => {
    const s = volgendeStap(stand({ definitief_deadline: '2027-02-01' }), new Date('2027-02-01T12:00:00Z'))!;
    expect(s.tekst).toBe('Voorlopig gepubliceerd. Opmerkingen kunnen tot en met 01-02-2027. Daarna maak je het rooster definitief.');
    expect(s.doel).toBe('definitief');
  });

  it('after the date: it has passed, make it definitief, by hand', () => {
    const s = volgendeStap(stand({ definitief_deadline: '2027-02-01' }), new Date('2027-02-02T12:00:00Z'))!;
    expect(s.tekst).toBe('De deadline voor opmerkingen (01-02-2027) is voorbij. Verwerk wat er binnenkwam en maak het rooster definitief.');
    expect(s.doel).toBe('definitief');
  });

  it('a roster published before 2.9.0, without a date, reads as before', () => {
    expect(volgendeStap(stand({}), new Date('2027-02-02T12:00:00Z'))!.tekst).toContain('Komen er geen reacties meer, maak het rooster dan definitief.');
    expect(volgendeStap(stand({ definitief_deadline: '2027-02-01', definitief_op: '2027-02-03T10:00:00Z', lege_diensten_komend: 0 }))!.tekst).toContain('Klaar');
  });
});
