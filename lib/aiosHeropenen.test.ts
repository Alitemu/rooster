import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { heropenAiosPeriode } from '@/lib/aiosStatus';
import { EERST_VERWIJDEREN } from '@/lib/aiosTeksten';
import { deleteRowsAfter, insert, now, rowidSnapshot, staff, tag } from '@/tests/fixtures/dienstWorlds';

/**
 * Back to open for the AIOS (2.19.0, the planner's rule for both diensten): from a roster made but not
 * published the roster goes in the same step. Without afspraken (a roster made before 2.22.0, as here) every
 * dienst is empty again; with them, they stay (app/api/aios/aiosGenereren.test.ts, vooraf invullen). From a
 * published roster it is refused: the publication is taken back first.
 */

const START = '2093-07-01';
const EIND = '2093-09-29';
let snapshot: Map<string, number>;
const w = {} as { pool: string; planner: string; aios: string };

function periode(status: string): string {
  const id = insert('dienstrooster_schedule_period', {
    pool_id: w.pool,
    naam: `AiosHeropen-${status}-${tag}`,
    start_datum: START,
    eind_datum: EIND,
    deadline: '2093-05-01T17:00',
    status,
    aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(id, aiosShiftTypes(w.pool)!, START, EIND))();
  const slots = db.prepare('SELECT id FROM dienstrooster_shift_slot WHERE period_id = ? LIMIT 3').all(id) as { id: string }[];
  for (const [i, s] of slots.entries()) {
    insert('dienstrooster_assignment', { schedule_version_id: id, person_id: w.aios, slot_id: s.id, bron: i === 0 ? 'MANUAL' : 'SOLVER', row_version: 1, aangemaakt_op: now });
  }
  insert('dienstrooster_aios_doel', { period_id: id, person_id: w.aios, doel_punten: 10, doel_feestdagen: 0 });
  return id;
}
const status = (id: string) => (db.prepare('SELECT status FROM dienstrooster_schedule_period WHERE id = ?').get(id) as { status: string }).status;
const diensten = (id: string) => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_assignment WHERE schedule_version_id = ?').get(id) as { n: number }).n;

beforeAll(() => {
  snapshot = rowidSnapshot();
  w.planner = staff('PLANNER', 'AIOS');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosHeropen-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosHeropen-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
  w.aios = insert('dienstrooster_person', { codenaam: `aiosheropen-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
});

afterAll(() => deleteRowsAfter(snapshot));

describe('heropenAiosPeriode', () => {
  it('from a made roster: the roster goes and the period is open, in one step', () => {
    const id = periode('GEGENEREERD');
    expect(heropenAiosPeriode(aiosUitnodigPeriode(id)!, w.planner)).toEqual({ ok: true });
    expect(status(id)).toBe('OPEN');
    expect(diensten(id)).toBe(0);
    expect(db.prepare('SELECT 1 FROM dienstrooster_aios_doel WHERE period_id = ?').get(id)).toBeUndefined();
    const log = (db.prepare('SELECT nieuw_json FROM dienstrooster_audit_log WHERE entiteit_id = ? ORDER BY tijdstip, rowid').all(id) as { nieuw_json: string }[]).map(
      (r) => JSON.parse(r.nieuw_json).wijziging
    );
    expect(log).toEqual(['rooster AIOS verwijderd', 'terug naar open']);
  });

  it('from a published roster: refused, the publication first, nothing changes', () => {
    const id = periode('GEPUBLICEERD');
    expect(heropenAiosPeriode(aiosUitnodigPeriode(id)!, w.planner)).toMatchObject({ ok: false, status: 409, message: EERST_VERWIJDEREN.GEPUBLICEERD });
    expect(status(id)).toBe('GEPUBLICEERD');
    expect(diensten(id)).toBe(3);
  });
});
