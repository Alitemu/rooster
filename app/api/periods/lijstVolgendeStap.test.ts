import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { db } from '@/db/client';
import { createSessionToken, SESSION_COOKIE_NAME, STAFF_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { ensureAiosPool } from '@/lib/aiosPool';
import { GET } from './route';

/**
 * The list of periods says per period whether its invitations went out (2.13.0 step 3: the next step on
 * the start page). The achterwacht's is schedule_period.uitgenodigd_op, the AIOS's its own column in
 * dienstrooster_aios_periode: an AIOS period never reads the achterwacht's, nor the other way round.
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

describe('GET /api/periods', () => {
  it('gives each period whether its invitations went out, from its own dienst\'s column', async () => {
    const token = createSessionToken({ kind: 'staff', personId: ids.beheerder, sessionVersion: getSessionVersion(ids.beheerder)! } as never, STAFF_SESSION_MAX_AGE_SECONDS);
    const res = await GET(new NextRequest('http://localhost/api/periods', { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } }));
    expect(res.status).toBe(200);
    const lijst = (await res.json()).data as Array<{ id: string; uitgenodigd_op: string | null }>;
    const van = (id: string) => lijst.find((p) => p.id === id)?.uitgenodigd_op;
    expect(van(ids.aw)).toBe('2093-01-05T09:00:00Z');
    expect(van(ids.awNiet)).toBeNull();
    expect(van(ids.aios)).toBe('2093-03-02T09:00:00Z');
    expect(van(ids.aiosNiet)).toBeNull();
  });
});
