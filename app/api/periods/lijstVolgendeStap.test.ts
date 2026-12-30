import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { db } from '@/db/client';
import { createSessionToken, SESSION_COOKIE_NAME, STAFF_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { ensureAiosPool } from '@/lib/aiosPool';
import { addDays } from '@/lib/holidays';
import { localIsoDate } from '@/lib/localDate';
import { dienstenNaVertrek } from '@/lib/dienstenNaVertrek';
import { aiosDienstenNaVertrek } from '@/lib/aiosDienstenNaVertrek';
import { GET as slotsGet } from '@/app/api/planner/period/[id]/slots/route';
import { GET as toewijzingenGet } from '@/app/api/planner/period/[id]/assignments/route';
import { GET as dashboardGet } from '@/app/api/planner/period/[id]/dashboard/route';
import { GET as aiosPeriodeGet } from '@/app/api/aios/periode/[id]/route';
import { laadAiosRooster } from '@/lib/aiosRooster';
import { GET } from './route';

/**
 * The list of periods says per period whether its invitations went out (2.13.0 step 3: the next step on
 * the start page). The achterwacht's is schedule_period.uitgenodigd_op, the AIOS's its own column in
 * dienstrooster_aios_periode: an AIOS period never reads the achterwacht's, nor the other way round.
 *
 * And of a published roster how many diensten have nobody (2.27.0): all of them while it is voorlopig, which
 * they keep from becoming definitief, those from today on once it is.
 */
const ids: Record<string, string> = {};
let rowidsBefore: Map<string, number>;

const tables = () =>
  (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`).all() as Array<{ name: string }>).map((t) => t.name);

function insert(table: string, row: Record<string, unknown>): string {
  const id = (row.id as string) ?? crypto.randomUUID();
  const rest = { ...row };
  delete rest.id;
  const cols = ['id', ...Object.keys(rest)];
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(id, ...Object.values(rest).map((v) => v as never));
  return id;
}

beforeAll(() => {
  rowidsBefore = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const now = new Date().toISOString();
  ids.beheerder = insert('dienstrooster_person', { codenaam: `lijst-beheerder-${crypto.randomUUID().slice(0, 6)}`, rol: 'ADMIN', actief: 1, dienst_type: 'ACHTERWACHT', aangemaakt_op: now });
  ensureAiosPool(db, now);
  const aiosPool = (db.prepare(`SELECT id FROM dienstrooster_pool WHERE type = 'AIOS' ORDER BY aangemaakt_op LIMIT 1`).get() as { id: string }).id;
  const ruleset = insert('dienstrooster_ruleset', { naam: 'lijst-test', config_json: '{}', aangemaakt_op: now });
  const staffPool = insert('dienstrooster_pool', { naam: 'lijst-test-staf', type: 'ACHTERWACHT', ruleset_id: ruleset, aangemaakt_op: now });
  const periode = (pool: string, start: string, uitgenodigd: string | null) =>
    insert('dienstrooster_schedule_period', { pool_id: pool, naam: `lijst-${start}`, start_datum: start, eind_datum: start.replace(/-01$/, '-28'), deadline: `${start}T17:00`, status: 'OPEN', uitgenodigd_op: uitgenodigd, aangemaakt_op: now });
  ids.aw = periode(staffPool, '2093-02-01', '2093-01-05T09:00:00Z');
  ids.awNiet = periode(staffPool, '2093-03-01', null);
  // The AIOS's invitations are in its own table; its schedule_period column says otherwise on purpose.
  ids.aios = periode(aiosPool, '2093-04-01', '2000-01-01T00:00:00Z');
  db.prepare('INSERT INTO dienstrooster_aios_periode (period_id, uitgenodigd_op) VALUES (?, ?)').run(ids.aios, '2093-03-02T09:00:00Z');
  ids.aiosNiet = periode(aiosPool, '2093-05-01', '2000-01-01T00:00:00Z');
});

afterAll(() => {
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(rowidsBefore.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

const haal = async () => {
  const token = createSessionToken({ kind: 'staff', personId: ids.beheerder, sessionVersion: getSessionVersion(ids.beheerder)! } as never, STAFF_SESSION_MAX_AGE_SECONDS);
  const res = await GET(new NextRequest('http://localhost/api/periods', { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } }));
  expect(res.status).toBe(200);
  return (await res.json()).data as Array<{ id: string; uitgenodigd_op: string | null; lege_diensten: number; diensten_na_vertrek: number }>;
};

describe('the empty diensten of a published roster (2.27.0)', () => {
  /** Three diensten: yesterday, today and tomorrow. The first two empty unless `wie` has them. */
  function rooster(period: string, soort: string, bezet: Array<'gisteren' | 'vandaag' | 'morgen'>) {
    const vandaag = localIsoDate();
    for (const [naam, datum] of [['gisteren', addDays(vandaag, -1)], ['vandaag', vandaag], ['morgen', addDays(vandaag, 1)]] as const) {
      const slot = insert('dienstrooster_shift_slot', { period_id: period, shift_type_id: soort, datum, iso_jaar: 2026, iso_week: 1, benodigd_aantal_personen: 1 });
      if (bezet.includes(naam)) insert('dienstrooster_assignment', { schedule_version_id: period, person_id: ids.beheerder, slot_id: slot, bron: 'SOLVER', aangemaakt_op: new Date().toISOString() });
    }
  }
  const zet = (period: string, status: string, definitief: string | null) =>
    db.prepare('UPDATE dienstrooster_schedule_period SET status = ?, definitief_op = ? WHERE id = ?').run(status, definitief, period);
  const leeg = async (period: string) => (await haal()).find((p) => p.id === period)?.lege_diensten;

  it('voorlopig all of them, definitief from today on, and none are counted before it is published', async () => {
    const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(ids.aw) as { pool_id: string }).pool_id;
    const soort = insert('dienstrooster_shift_type', { pool_id: pool, naam: 'Avond', teller: 'AVOND', start_tijd: '17:00', eind_tijd: '08:00' });
    rooster(ids.aw, soort, ['morgen']);
    zet(ids.aw, 'GEGENEREERD', null);
    expect(await leeg(ids.aw)).toBe(0);
    zet(ids.aw, 'GEPUBLICEERD', null);
    expect(await leeg(ids.aw)).toBe(2);
    zet(ids.aw, 'GEPUBLICEERD', '2093-01-20T09:00:00Z');
    expect(await leeg(ids.aw)).toBe(1);
    // Another period of the same pool keeps its own count.
    zet(ids.awNiet, 'GEPUBLICEERD', '2093-01-20T09:00:00Z');
    expect(await leeg(ids.awNiet)).toBe(0);
  });

  it('the AIOS\'s the same, on the diensten of its own roster', async () => {
    const pool = (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(ids.aios) as { pool_id: string }).pool_id;
    const soort = (db.prepare(`SELECT id FROM dienstrooster_shift_type WHERE pool_id = ? AND code = 'UD'`).get(pool) as { id: string }).id;
    rooster(ids.aios, soort, []);
    zet(ids.aios, 'GEPUBLICEERD', null);
    expect(await leeg(ids.aios)).toBe(3);
    zet(ids.aios, 'GEPUBLICEERD', '2093-01-20T09:00:00Z');
    expect(await leeg(ids.aios)).toBe(2);
  });
});

describe('diensten on the name of somebody who does not take part that day (2.103.0)', () => {
  const morgen = addDays(localIsoDate(), 1);
  const poolVan = (period: string) => (db.prepare('SELECT pool_id FROM dienstrooster_schedule_period WHERE id = ?').get(period) as { pool_id: string }).pool_id;
  /** Three diensten of one person: yesterday, today and tomorrow. They take part until `tot` (null: not at all). */
  function wereld(period: string, soort: string) {
    const wie = insert('dienstrooster_person', { codenaam: `Vertrek-${crypto.randomUUID().slice(0, 6)}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: new Date().toISOString() });
    db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(period);
    db.prepare('DELETE FROM dienstrooster_shift_slot WHERE period_id = ?').run(period);
    for (const n of [-1, 0, 1]) {
      const slot = insert('dienstrooster_shift_slot', { period_id: period, shift_type_id: soort, datum: addDays(localIsoDate(), n), iso_jaar: 2026, iso_week: 1, benodigd_aantal_personen: 1 });
      insert('dienstrooster_assignment', { schedule_version_id: period, person_id: wie, slot_id: slot, bron: 'SOLVER', aangemaakt_op: new Date().toISOString() });
    }
    return (tot: string | null) => {
      db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(wie);
      if (tot) insert('dienstrooster_pool_membership', { person_id: wie, pool_id: poolVan(period), deelnamefactor: 1, geldig_vanaf: '2020-01-01', geldig_tot: tot });
    };
  }
  const zet = (period: string, status: string) => db.prepare('UPDATE dienstrooster_schedule_period SET status = ? WHERE id = ?').run(status, period);
  const teller = async (period: string) => (await haal()).find((p) => p.id === period)?.diensten_na_vertrek;
  const lees = async (route: (r: NextRequest, p: { params: Promise<{ id: string }> }) => Promise<Response>, period: string, query = '') => {
    const token = createSessionToken({ kind: 'staff', personId: ids.beheerder, sessionVersion: getSessionVersion(ids.beheerder)! } as never, STAFF_SESSION_MAX_AGE_SECONDS);
    const res = await route(new NextRequest(`http://localhost/x${query}`, { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } }), { params: Promise.resolve({ id: period }) });
    expect(res.status).toBe(200);
    return (await res.json()).data;
  };

  it('are counted and marked from today on, until somebody else has them', async () => {
    const soort = insert('dienstrooster_shift_type', { pool_id: poolVan(ids.aw), naam: 'Weekend', teller: 'WEEKEND' });
    const tot = wereld(ids.aw, soort);
    zet(ids.aw, 'GEPUBLICEERD');
    // Not at all: yesterday's has been.
    tot(null);
    expect(await teller(ids.aw)).toBe(2);
    expect(dienstenNaVertrek(ids.aw)).toMatchObject([{ datum: localIsoDate(), teller: 'WEEKEND' }, { datum: morgen }]);
    // The last day counts as taking part.
    tot(localIsoDate());
    expect(await teller(ids.aw)).toBe(1);
    expect((await lees(dashboardGet, ids.aw)).diensten_na_vertrek.map((d: { datum: string }) => d.datum)).toEqual([morgen]);
    const slots = (await lees(slotsGet, ids.aw)) as Array<{ datum: string; assignment: { na_vertrek: boolean } }>;
    expect(slots.filter((s) => s.assignment.na_vertrek).map((s) => s.datum)).toEqual([morgen]);
    const rijen = (await lees(toewijzingenGet, ids.aw, '?met_lege=1')).assignments as Array<{ datum: string; na_vertrek: boolean }>;
    expect(rijen.filter((r) => r.na_vertrek).map((r) => r.datum)).toEqual([morgen]);
    // Before there is a roster it is no step.
    zet(ids.aw, 'GESLOTEN');
    expect(await teller(ids.aw)).toBe(0);
    expect(dienstenNaVertrek(ids.aw)).toEqual([]);
    zet(ids.aw, 'GEGENEREERD');
    expect(await teller(ids.aw)).toBe(1);
    tot('2099-12-31');
    expect(await teller(ids.aw)).toBe(0);
    expect(dienstenNaVertrek(ids.aw)).toEqual([]);
  });

  it('the AIOS\'s the same, on its own page and in its own roster', async () => {
    const soort = (db.prepare(`SELECT id FROM dienstrooster_shift_type WHERE pool_id = ? AND code = 'UD'`).get(poolVan(ids.aios)) as { id: string }).id;
    const tot = wereld(ids.aios, soort);
    zet(ids.aios, 'GEPUBLICEERD');
    tot(localIsoDate());
    expect(await teller(ids.aios)).toBe(1);
    expect(aiosDienstenNaVertrek(ids.aios)).toMatchObject([{ datum: morgen, naam: 'Uitloopdienst' }]);
    expect((await lees(aiosPeriodeGet, ids.aios)).diensten_na_vertrek.map((d: { datum: string }) => d.datum)).toEqual([morgen]);
    const period = db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(ids.aios) as Parameters<typeof laadAiosRooster>[0];
    expect(laadAiosRooster(period).dagen.flatMap((d) => d.diensten.filter((x) => x.na_vertrek).map(() => d.datum))).toEqual([morgen]);
    tot(null);
    expect(aiosDienstenNaVertrek(ids.aios)).toHaveLength(2);
    zet(ids.aios, 'GESLOTEN');
    expect(aiosDienstenNaVertrek(ids.aios)).toEqual([]);
    zet(ids.aios, 'GEPUBLICEERD');
    tot('2099-12-31');
    expect(aiosDienstenNaVertrek(ids.aios)).toEqual([]);
    expect(await teller(ids.aios)).toBe(0);
  });
});

describe('GET /api/periods', () => {
  it('gives each period whether its invitations went out, from its own dienst\'s column', async () => {
    const lijst = await haal();
    const van = (id: string) => lijst.find((p) => p.id === id)?.uitgenodigd_op;
    expect(van(ids.aw)).toBe('2093-01-05T09:00:00Z');
    expect(van(ids.awNiet)).toBeNull();
    expect(van(ids.aios)).toBe('2093-03-02T09:00:00Z');
    expect(van(ids.aiosNiet)).toBeNull();
  });
});
