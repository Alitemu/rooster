import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fc from 'fast-check';
import { db } from '@/db/client';
import {
  afsprakenVoorGeneratie,
  herstelNaarVooraf,
  legVoorafVast,
  vergeetVooraf,
  voorafOverzicht,
  voorafVastgelegd,
} from '@/lib/voorafAfspraken';
import { voorafGevolgen } from '@/lib/voorafTekst';
import { deleteRowsAfter, insert, now, rowidSnapshot, tag } from '@/tests/fixtures/dienstWorlds';

/**
 * The planner's rule (2.19.0, lib/voorafAfspraken.ts): what was filled in by hand before the roster was
 * generated stays; what was filled in or changed after it goes, when the roster is removed, the period
 * goes back to open or the roster is generated again. A vooraf dienst changed after generation comes
 * back as it was agreed. A period without afspraken (generated before 2.19.0) keeps every hand row.
 */

let snapshot: Map<string, number>;
const w = {} as { pool: string; type: string; mensen: string[]; period: string; slots: string[] };

type Rij = { slot_id: string; person_id: string; bron: string };
const rooster = (): Rij[] =>
  db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ? ORDER BY slot_id').all(w.period) as Rij[];
const zet = (slot: number, wie: number, bron: 'SOLVER' | 'MANUAL' | 'OVERRIDE') => {
  db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?').run(w.period, w.slots[slot]);
  insert('dienstrooster_assignment', { schedule_version_id: w.period, person_id: w.mensen[wie], slot_id: w.slots[slot], bron, row_version: 1, aangemaakt_op: now });
};
const leeg = (slot: number) => db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?').run(w.period, w.slots[slot]);

beforeAll(() => {
  snapshot = rowidSnapshot();
  const ruleset = insert('dienstrooster_ruleset', { naam: `Vooraf-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `Vooraf-${tag}`, ruleset_id: ruleset, aangemaakt_op: now });
  w.type = insert('dienstrooster_shift_type', { pool_id: w.pool, naam: 'Avond', teller: 'AVOND' });
  w.mensen = ['a', 'b', 'c'].map((n) => insert('dienstrooster_person', { codenaam: `vooraf-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now }));
  w.period = insert('dienstrooster_schedule_period', {
    pool_id: w.pool,
    naam: `Vooraf-${tag}`,
    start_datum: '2097-03-02',
    eind_datum: '2097-03-08',
    deadline: '2097-01-01T12:00',
    status: 'GESLOTEN',
    aangemaakt_op: now,
  });
  w.slots = [2, 3, 4, 5, 6].map((d) =>
    insert('dienstrooster_shift_slot', {
      period_id: w.period,
      shift_type_id: w.type,
      datum: `2097-03-0${d}`,
      iso_jaar: 2097,
      iso_week: 10,
      is_feestdag: 0,
      benodigd_aantal_personen: 1,
    })
  );
});

afterAll(() => deleteRowsAfter(snapshot));

beforeEach(() => {
  db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(w.period);
  vergeetVooraf(w.period);
});

describe('vooraf-afspraken', () => {
  it('are laid down from the hand rows only, the solver left out', () => {
    zet(0, 0, 'MANUAL');
    zet(1, 1, 'OVERRIDE');
    zet(2, 2, 'SOLVER');
    expect(voorafVastgelegd(w.period)).toBe(false);
    expect(legVoorafVast(w.period)).toBe(2);
    expect(voorafVastgelegd(w.period)).toBe(true);
    expect(afsprakenVoorGeneratie(w.period, 'GEGENEREERD').map((a) => a.slot_id).sort()).toEqual([w.slots[0], w.slots[1]].sort());
  });

  it('back to them: the solver and what was added after go, a changed vooraf dienst comes back as agreed', () => {
    zet(0, 0, 'MANUAL');
    legVoorafVast(w.period);
    zet(1, 1, 'SOLVER');
    zet(2, 2, 'SOLVER');
    // After generation: the vooraf dienst to someone else, a solver dienst changed, a new one filled in.
    zet(0, 1, 'MANUAL');
    zet(2, 0, 'MANUAL');
    zet(3, 2, 'MANUAL');
    const o = voorafOverzicht(w.period);
    expect(o.handWeg).toBe(3);
    expect(o.terug).toEqual([{ datum: '2097-03-02', dienst: 'Avond', vooraf: `vooraf-a-${tag}`, nu: `vooraf-b-${tag}` }]);
    expect(voorafGevolgen(o)).toEqual([
      'Wat je vóór het genereren met de hand hebt ingevuld, blijft staan.',
      '3 diensten die je na het genereren met de hand hebt ingevuld of aangepast, gaan weg.',
      `1 vooraf ingevulde dienst komt terug zoals je die vooraf invulde: 02-03-2097 Avond vooraf-a-${tag} (nu vooraf-b-${tag}).`,
    ]);
    expect(herstelNaarVooraf(w.period)).toEqual({ weg: 4, terug: 1 });
    expect(rooster()).toEqual([{ slot_id: w.slots[0], person_id: w.mensen[0], bron: 'MANUAL' }]);
  });

  it('a vooraf dienst that still stands as agreed is not counted as going', () => {
    zet(0, 0, 'MANUAL');
    zet(1, 1, 'OVERRIDE');
    legVoorafVast(w.period);
    zet(2, 2, 'SOLVER');
    zet(3, 2, 'MANUAL');
    expect(voorafOverzicht(w.period)).toEqual({ vastgelegd: true, handWeg: 1, terug: [] });
    expect(voorafGevolgen(voorafOverzicht(w.period))[1]).toBe('1 dienst die je na het genereren met de hand hebt ingevuld of aangepast, gaat weg.');
  });

  it('a vooraf dienst made empty after generation comes back too', () => {
    zet(4, 2, 'OVERRIDE');
    legVoorafVast(w.period);
    leeg(4);
    expect(voorafOverzicht(w.period).terug[0].nu).toBeNull();
    expect(voorafGevolgen(voorafOverzicht(w.period))[1]).toContain('(nu leeg)');
    herstelNaarVooraf(w.period);
    expect(rooster()).toEqual([{ slot_id: w.slots[4], person_id: w.mensen[2], bron: 'OVERRIDE' }]);
  });

  it('without afspraken (a period from before 2.19.0) every hand row stays, the solver goes', () => {
    zet(0, 0, 'MANUAL');
    zet(1, 1, 'SOLVER');
    expect(voorafOverzicht(w.period)).toEqual({ vastgelegd: false, handWeg: 0, terug: [] });
    expect(voorafGevolgen(voorafOverzicht(w.period))).toEqual(['Wat je zelf hebt ingevuld of aangepast, blijft staan.']);
    expect(afsprakenVoorGeneratie(w.period, 'GEGENEREERD')).toHaveLength(1);
    expect(herstelNaarVooraf(w.period)).toEqual({ weg: 1, terug: 0 });
    expect(rooster()).toEqual([{ slot_id: w.slots[0], person_id: w.mensen[0], bron: 'MANUAL' }]);
  });

  it('a first generation (from GESLOTEN) starts from the hand rows as they are, not from old afspraken', () => {
    zet(0, 0, 'MANUAL');
    legVoorafVast(w.period);
    zet(1, 1, 'MANUAL');
    expect(afsprakenVoorGeneratie(w.period, 'GESLOTEN')).toHaveLength(2);
    expect(afsprakenVoorGeneratie(w.period, 'GEGENEREERD')).toHaveLength(1);
  });

  it('for any changes after generation, the roster comes back to exactly the afspraken', () => {
    const stap = fc.record({ slot: fc.integer({ min: 0, max: 4 }), wie: fc.integer({ min: -1, max: 2 }), bron: fc.constantFrom('SOLVER', 'MANUAL', 'OVERRIDE') as fc.Arbitrary<'SOLVER' | 'MANUAL' | 'OVERRIDE'> });
    fc.assert(
      fc.property(fc.array(stap, { maxLength: 6 }), fc.array(stap, { maxLength: 8 }), (vooraf, daarna) => {
        db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(w.period);
        for (const s of vooraf) (s.wie < 0 ? leeg(s.slot) : zet(s.slot, s.wie, s.bron === 'SOLVER' ? 'MANUAL' : s.bron));
        const afgesproken = rooster();
        legVoorafVast(w.period);
        for (const s of daarna) (s.wie < 0 ? leeg(s.slot) : zet(s.slot, s.wie, s.bron));
        herstelNaarVooraf(w.period);
        expect(rooster()).toEqual(afgesproken);
      }),
      { numRuns: 60 }
    );
  });
});
