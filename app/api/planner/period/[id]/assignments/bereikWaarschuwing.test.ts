import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { db } from '@/db/client';
import { createSessionToken, SESSION_COOKIE_NAME, STAFF_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { bereikWaarschuwingTekst } from '@/lib/wisselBereik';
import { POST as reassign } from './[assignment-id]/reassign/route';
import { POST as manualAssign } from './manual-assign/route';

/**
 * The rule (2.7.0, the planner's choice): a dienst moved by hand that puts someone outside their own
 * streefbereik is said after the move, never refused. Wisselen in the tab Lijst and on the page of one
 * person both go through these routes. What they did before stays as it was: the swap happens, the
 * warning about a blocked day or the window is the same, and inside the range nothing more is said.
 *
 * Four people with a fixed band of exactly two avonddiensten each (eight diensten): everyone at their
 * band, so any move puts the giver below it and the taker above it.
 */

const ids: Record<string, string> = {};
let rowidsBefore: Map<string, number>;
const RULES = { windowWeeks: 0, bandAvond: [2, 2], bandWeekend: [0, 0], bandFeestdag: [0, 0] };

function tables(): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`)
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
}

function insert(table: string, row: Record<string, unknown>): string {
  const id = crypto.randomUUID();
  const cols = ['id', ...Object.keys(row)];
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(
    id,
    ...Object.values(row).map((v) => v as never)
  );
  return id;
}

function cookie(): string {
  const token = createSessionToken({ kind: 'staff', personId: ids.planner, sessionVersion: getSessionVersion(ids.planner)! } as never, STAFF_SESSION_MAX_AGE_SECONDS);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

/** A period of eight weekday evenings, two per person, in a status where a planner may move diensten. */
function period(status: string, wie = ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D']) {
  const now = new Date().toISOString();
  const id = insert('dienstrooster_schedule_period', {
    pool_id: ids.pool,
    naam: `Bereik ${crypto.randomUUID().slice(0, 6)}`,
    start_datum: '2031-03-03',
    eind_datum: '2031-03-16',
    deadline: '2030-12-01T12:00:00.000Z',
    status,
    bevroren_ruleset_json: JSON.stringify(RULES),
    aangemaakt_op: now,
    ...(status === 'GEPUBLICEERD' ? { gepubliceerd_op: now } : {}),
  });
  const slots: string[] = [];
  const toewijzingen: string[] = [];
  const dagen = ['2031-03-03', '2031-03-04', '2031-03-05', '2031-03-06', '2031-03-10', '2031-03-11', '2031-03-12', '2031-03-13'];
  dagen.forEach((datum, i) => {
    const slot = insert('dienstrooster_shift_slot', { period_id: id, shift_type_id: ids.avond, datum, iso_jaar: 2031, iso_week: i < 4 ? 10 : 11, is_feestdag: 0, benodigd_aantal_personen: 1 });
    slots.push(slot);
    if (wie[i]) toewijzingen.push(insert('dienstrooster_assignment', { schedule_version_id: id, person_id: ids[wie[i]], slot_id: slot, bron: 'SOLVER', row_version: 1, aangemaakt_op: now }));
  });
  return { id, slots, toewijzingen };
}

const wieHeeft = (assignmentId: string) =>
  (db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE id = ?').get(assignmentId) as { person_id: string } | undefined)?.person_id;

async function wissel(periodId: string, assignmentId: string, naar: string, reason?: string) {
  const res = await reassign(
    new NextRequest(`http://localhost/api/planner/period/${periodId}/assignments/${assignmentId}/reassign`, {
      method: 'POST',
      headers: { Cookie: cookie(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ person_id: ids[naar], was_person_id: wieHeeft(assignmentId), reason: reason ?? null }),
    }),
    { params: Promise.resolve({ id: periodId, 'assignment-id': assignmentId }) }
  );
  return { status: res.status, body: (await res.json()) as { success: boolean; data?: { bereik_waarschuwing: string | null; warning: unknown }; error?: unknown } };
}

beforeAll(() => {
  rowidsBefore = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  const now = new Date().toISOString();
  const ruleset = insert('dienstrooster_ruleset', { naam: 'Bereik', config_json: JSON.stringify(RULES), aangemaakt_op: now });
  ids.pool = insert('dienstrooster_pool', { naam: 'Bereik', ruleset_id: ruleset, aangemaakt_op: now });
  ids.avond = insert('dienstrooster_shift_type', { pool_id: ids.pool, naam: 'Avond', teller: 'AVOND' });
  for (const wie of ['A', 'B', 'C', 'D']) {
    ids[wie] = insert('dienstrooster_person', { codenaam: `Bereik-${wie}-${crypto.randomUUID().slice(0, 6)}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: ids[wie], pool_id: ids.pool, deelnamefactor: 1, geldig_vanaf: '2020-01-01', geldig_tot: '2100-12-31' });
  }
  ids.planner = insert('dienstrooster_person', { codenaam: `Bereik-planner-${crypto.randomUUID().slice(0, 6)}`, rol: 'PLANNER', actief: 1, aangemaakt_op: now });
});

afterAll(() => {
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(rowidsBefore.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

const naam = (wie: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(ids[wie]) as { codenaam: string }).codenaam;

describe('the warning in words', () => {
  it('names who has more and who has fewer than their own range, in words', () => {
    expect(
      bereikWaarschuwingTekst('AVOND', { codenaam: 'staf07', aantal: 4, min: 2, max: 3 }, { codenaam: 'staf03', aantal: 1, min: 2, max: 3 })
    ).toBe('Let op: staf07 heeft nu 1 avonddienst meer dan het eigen bereik (2 of 3). staf03 heeft nu 1 avonddienst minder dan het eigen bereik (2 of 3).');
    expect(bereikWaarschuwingTekst('WEEKEND', { codenaam: 'x', aantal: 3, min: 0, max: 1 }, null)).toBe(
      'Let op: x heeft nu 2 weekenddiensten meer dan het eigen bereik (0 of 1).'
    );
  });

  it('says nothing inside the range, also on its edges', () => {
    expect(bereikWaarschuwingTekst('AVOND', { codenaam: 'a', aantal: 3, min: 2, max: 3 }, { codenaam: 'b', aantal: 2, min: 2, max: 3 })).toBeNull();
    expect(bereikWaarschuwingTekst('FEESTDAG', null, null)).toBeNull();
  });

  it('never shows a sign or a bare band', () => {
    const t = bereikWaarschuwingTekst('AVOND', { codenaam: 'a', aantal: 5, min: 2, max: 2 }, { codenaam: 'b', aantal: 0, min: 2, max: 2 })!;
    expect(t).not.toMatch(/-\d|\+\d|\[|band/);
    expect(t).toContain('3 avonddiensten meer');
    expect(t).toContain('2 avonddiensten minder');
  });
});

describe('Wisselen says when a swap puts someone outside their range, and still swaps', () => {
  it('a swap that moves one of A\'s two to B: B one more, A one fewer, both said', async () => {
    const p = period('GEGENEREERD');
    const { status, body } = await wissel(p.id, p.toewijzingen[0], 'B');
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data!.bereik_waarschuwing).toBe(
      `Let op: ${naam('B')} heeft nu 1 avonddienst meer dan het eigen bereik (2). ${naam('A')} heeft nu 1 avonddienst minder dan het eigen bereik (2).`
    );
    // The swap itself happened, as before.
    const nu = db.prepare('SELECT person_id FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?').get(p.id, p.slots[0]) as { person_id: string };
    expect(nu.person_id).toBe(ids.B);
    // No block, no window: the other warning stays empty, as before.
    expect(body.data!.warning).toBeNull();
  });

  it('a swap that keeps both inside their range says nothing more', async () => {
    // A has one, B three: moving one of B's to A brings both to two.
    const p = period('GEGENEREERD', ['A', 'B', 'B', 'B', 'C', 'C', 'D', 'D']);
    const { status, body } = await wissel(p.id, p.toewijzingen[1], 'A');
    expect(status).toBe(200);
    expect(body.data!.bereik_waarschuwing).toBeNull();
  });

  it('a published roster still asks a reason first, and then warns the same', async () => {
    const p = period('GEPUBLICEERD');
    expect((await wissel(p.id, p.toewijzingen[2], 'C')).status).toBe(400);
    const { status, body } = await wissel(p.id, p.toewijzingen[2], 'C', 'Ziek');
    expect(status).toBe(200);
    expect(body.data!.bereik_waarschuwing).toContain(`${naam('C')} heeft nu 1 avonddienst meer`);
    expect(body.data!.bereik_waarschuwing).toContain(`${naam('B')} heeft nu 1 avonddienst minder`);
  });

  it('an empty dienst that gets someone already at their range says so for that one only', async () => {
    const p = period('GEGENEREERD', ['A', 'A', 'B', 'B', 'C', 'C', 'D']);
    const res = await manualAssign(
      new NextRequest(`http://localhost/api/planner/period/${p.id}/assignments/manual-assign`, {
        method: 'POST',
        headers: { Cookie: cookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ person_id: ids.A, slot_id: p.slots[7] }),
      }),
      { params: Promise.resolve({ id: p.id }) }
    );
    const body = (await res.json()) as { data?: { bereik_waarschuwing: string | null } };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data!.bereik_waarschuwing).toBe(`Let op: ${naam('A')} heeft nu 1 avonddienst meer dan het eigen bereik (2).`);
  });

  it('filling an empty dienst for someone short of their range says nothing', async () => {
    const p = period('GEGENEREERD', ['A', 'A', 'B', 'B', 'C', 'C', 'D']);
    const res = await manualAssign(
      new NextRequest(`http://localhost/api/planner/period/${p.id}/assignments/manual-assign`, {
        method: 'POST',
        headers: { Cookie: cookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ person_id: ids.D, slot_id: p.slots[7] }),
      }),
      { params: Promise.resolve({ id: p.id }) }
    );
    const body = (await res.json()) as { data?: { bereik_waarschuwing: string | null } };
    expect(res.status).toBe(200);
    expect(body.data!.bereik_waarschuwing).toBeNull();
  });
});
