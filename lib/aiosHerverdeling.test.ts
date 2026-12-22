import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { setAiosVoorkeur } from '@/lib/aiosPreferences';
import { aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { aiosHerverdelingVoorstellen, eenheidNaam } from '@/lib/aiosHerverdeling';
import { GET as herverdeling } from '@/app/api/aios/periode/[id]/herverdeling/route';
import { deleteRowsAfter, insert, now, rowidSnapshot, staff, staffCookie, tag } from '@/tests/fixtures/dienstWorlds';

/**
 * Voorstellen voor herverdeling for the AIOS (2.21.0, lib/aiosHerverdeling.ts): an AIOS with more of a
 * soort than is fair gives a dienst of it to one with room; never to one it would hurt (a hard rule or a
 * mark, above their own fair range), never taking the giver below theirs; a liever-niet day is said as a
 * warning; nothing before the roster is made; the AIOS's planner's only.
 */

let snapshot: Map<string, number>;
const w = {} as { pool: string; period: string; planner: string; achterwacht: string; x: string; y: string };
// A quarter of 13 weeks from a Wednesday.
const START = '2095-07-06';
const EIND = '2095-10-04';

const slot = (code: string, datum: string) =>
  (
    db
      .prepare(
        `SELECT sl.id FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
         WHERE sl.period_id = ? AND st.code = ? AND sl.datum = ?`
      )
      .get(w.period, code, datum) as { id: string }
  ).id;
const geef = (slotId: string, personId: string) =>
  insert('dienstrooster_assignment', { schedule_version_id: w.period, person_id: personId, slot_id: slotId, bron: 'SOLVER', row_version: 1, aangemaakt_op: now });
const doel = (personId: string, dagen: number) =>
  insert('dienstrooster_aios_doel', {
    period_id: w.period,
    person_id: personId,
    doel_punten: 5,
    doel_feestdagen: 0,
    doel_nachten: 0,
    doel_dagen: dagen,
    doel_weekendavonden: 0,
    doel_weekavonden: 0,
    doel_uitloopdiensten: 0,
  });
const periode = () => aiosUitnodigPeriode(w.period)!;
// Saturdays of the quarter: the dagdienst (DD) is a weekend dienst on its own.
const ZA1 = '2095-07-09';
const ZA2 = '2095-07-16';
const ZA3 = '2095-07-23';

beforeAll(() => {
  snapshot = rowidSnapshot();
  w.planner = staff('PLANNER', 'AIOS');
  w.achterwacht = staff('PLANNER', 'ACHTERWACHT');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosHerv-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosHerv-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
  w.period = insert('dienstrooster_schedule_period', {
    pool_id: w.pool,
    naam: `AiosHerv-${tag}`,
    start_datum: START,
    eind_datum: EIND,
    deadline: '2095-05-01T17:00',
    status: 'OPEN',
    auto_herinneren: 0,
    aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(w.period, aiosShiftTypes(w.pool)!, START, EIND))();
  const deelnemer = (n: string) => {
    const id = insert('dienstrooster_person', { codenaam: `aiosherv-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: id, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
    return id;
  };
  w.x = deelnemer('x');
  w.y = deelnemer('y');
});

afterAll(() => deleteRowsAfter(snapshot));

beforeEach(() => {
  db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(w.period);
  db.prepare('DELETE FROM dienstrooster_aios_doel WHERE period_id = ?').run(w.period);
  db.prepare('DELETE FROM dienstrooster_availability WHERE person_id IN (?, ?)').run(w.x, w.y);
  db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GEGENEREERD', definitief_op = NULL WHERE id = ?`).run(w.period);
  // x has three dagdiensten where one is fair, y none where one is fair.
  for (const d of [ZA1, ZA2, ZA3]) geef(slot('DD', d), w.x);
  doel(w.x, 1);
  doel(w.y, 1);
});

describe('aiosHerverdelingVoorstellen', () => {
  it('a dagdienst of x, who has more than is fair, to y, who has room: once, as y has room for one', () => {
    const v = aiosHerverdelingVoorstellen(periode());
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({
      diensten: [slot('DD', ZA1)],
      soort: 'dagdiensten',
      hoeveel: 1,
      van: { person_id: w.x, aantal: 3, bereik: { van: 1, tot: 1 } },
      naar: { person_id: w.y, aantal: 0, bereik: { van: 1, tot: 1 } },
      waarschuwingen: [],
    });
  });

  it('never a dienst the taker blocked: the next one instead', () => {
    expect(setAiosVoorkeur(w.y, w.period, slot('DD', ZA1), 'ABSOLUUT')).toEqual({ ok: true });
    const v = aiosHerverdelingVoorstellen(periode());
    expect(v.map((x) => x.diensten)).toEqual([[slot('DD', ZA2)]]);
  });

  it('a whole avondblok goes by its block name (2.24.0)', () => {
    db.prepare('DELETE FROM dienstrooster_aios_doel WHERE period_id = ?').run(w.period);
    const blok = [slot('ADW', '2095-07-10'), slot('AD', '2095-07-11'), slot('AD', '2095-07-12')];
    for (const id of blok) geef(id, w.x);
    const met = (personId: string, weekend: number, week: number) =>
      insert('dienstrooster_aios_doel', {
        period_id: w.period,
        person_id: personId,
        doel_punten: 5,
        doel_feestdagen: 0,
        doel_nachten: 0,
        doel_dagen: 3,
        doel_weekendavonden: weekend,
        doel_weekavonden: week,
        doel_uitloopdiensten: 0,
      });
    met(w.x, 0, 0);
    met(w.y, 1, 2);
    const v = aiosHerverdelingVoorstellen(periode()).find((x) => x.diensten.length === 3);
    expect(v?.naam).toBe('Avondblok zo t/m di');
  });

  it('a liever-niet day may be proposed, with the warning', () => {
    for (const d of [ZA1, ZA2, ZA3]) expect(setAiosVoorkeur(w.y, w.period, slot('DD', d), 'LIEVER_NIET')).toEqual({ ok: true });
    const v = aiosHerverdelingVoorstellen(periode());
    expect(v).toHaveLength(1);
    expect(v[0].waarschuwingen.join(' ')).toMatch(/^Liever niet op /);
  });

  it('never takes the giver below what is fair in another soort the dienst also counts for', () => {
    // The first Saturday a feestdag: its dagdienst is x's only feestdagdienst, where one is fair for x.
    db.prepare('UPDATE dienstrooster_shift_slot SET is_feestdag = 1 WHERE id = ?').run(slot('DD', ZA1));
    db.prepare('UPDATE dienstrooster_aios_doel SET doel_feestdagen = 1 WHERE period_id = ?').run(w.period);
    try {
      const v = aiosHerverdelingVoorstellen(periode());
      expect(v.map((x) => x.diensten)).toEqual([[slot('DD', ZA2)]]);
    } finally {
      db.prepare('UPDATE dienstrooster_shift_slot SET is_feestdag = 0 WHERE id = ?').run(slot('DD', ZA1));
    }
  });

  it('nobody with room: nothing proposed, and never above the taker\'s own fair range', () => {
    db.prepare('UPDATE dienstrooster_aios_doel SET doel_dagen = 0 WHERE period_id = ? AND person_id = ?').run(w.period, w.y);
    expect(aiosHerverdelingVoorstellen(periode())).toEqual([]);
  });

  it('within the fair range: nothing proposed', () => {
    db.prepare('UPDATE dienstrooster_aios_doel SET doel_dagen = 3 WHERE period_id = ? AND person_id = ?').run(w.period, w.x);
    expect(aiosHerverdelingVoorstellen(periode())).toEqual([]);
    // 2,5 is fair: 2 or 3. With 3 x is within it, even though giving one away keeps x within it too.
    db.prepare('UPDATE dienstrooster_aios_doel SET doel_dagen = 2.5 WHERE period_id = ? AND person_id = ?').run(w.period, w.x);
    expect(aiosHerverdelingVoorstellen(periode())).toEqual([]);
  });

  it('before the roster is made: nothing', () => {
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(w.period);
    expect(aiosHerverdelingVoorstellen(periode())).toEqual([]);
  });

  it('a definitief roster: nothing; a voorlopig one still gets them (2.26.0)', () => {
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GEPUBLICEERD' WHERE id = ?`).run(w.period);
    expect(aiosHerverdelingVoorstellen(periode())).toHaveLength(1);
    db.prepare(`UPDATE dienstrooster_schedule_period SET definitief_op = '2095-06-01T10:00:00Z' WHERE id = ?`).run(w.period);
    expect(aiosHerverdelingVoorstellen(periode())).toEqual([]);
  });
});

describe('GET /api/aios/periode/[id]/herverdeling', () => {
  const vraag = (cookie: string) =>
    herverdeling(new NextRequest(`http://localhost/api/aios/periode/${w.period}/herverdeling`, { headers: { cookie } }), {
      params: Promise.resolve({ id: w.period }),
    });

  it("the AIOS's planner gets the suggestions; the achterwacht's planner does not", async () => {
    const res = await vraag(staffCookie(w.planner));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveLength(1);
    expect((await vraag(staffCookie(w.achterwacht))).status).toBeGreaterThanOrEqual(403);
  });
});

describe('eenheidNaam (2.24.0)', () => {
  it('names a block of more days by its block, not by its first dienst', () => {
    expect(eenheidNaam({ naam: 'Avonddienst weekend', blok: { id: 'b', soort: 'AVOND', vorm: 'ZO_DI' } })).toBe('Avondblok zo t/m di');
    expect(eenheidNaam({ naam: 'Nachtdienst', blok: { id: 'b', soort: 'NACHT', vorm: 'WO_VR' } })).toBe('Nachtblok wo t/m vr');
  });

  it('keeps the dienst for a Saturday, a cut-up block and a loose dienst', () => {
    expect(eenheidNaam({ naam: 'Nachtdienst', blok: { id: 'b', soort: 'NACHT', vorm: 'ZA' } })).toBe('Nachtdienst');
    expect(eenheidNaam({ naam: 'Avonddienst', blok: { id: 'b', soort: 'AVOND', vorm: 'LOS' } })).toBe('Avonddienst');
    expect(eenheidNaam({ naam: 'Uitloopdienst', blok: null })).toBe('Uitloopdienst');
  });
});
