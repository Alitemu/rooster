/**
 * The AIOS's own message about a change by hand in a definitief roster (2.30.0): one message about everything
 * the planner changed for someone within the wait, nothing about what was taken back, nobody else's name.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { wijzigAiosRooster } from '@/lib/aiosHandmatig';
import { aiosMailWachtrijAantal, flushAiosMailWachtrij } from '@/lib/aiosRuilMail';
import { AIOS_WIJZIGING_WACHT_MS } from '@/lib/aiosWijzigingMelding';
import { bewaarAiosStroomAdres } from '@/lib/aiosMail';
import { deleteRowsAfter, insert, now, rowidSnapshot, staff, tag } from '@/tests/fixtures/dienstWorlds';
import { clearSmtpConfig, configureSmtp, startSmtpSink, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';

const w = {} as { period: string; planner: string; x: string; y: string };
let sink: SmtpSink;
let voor: Map<string, number>;

beforeAll(async () => {
  sink = await startSmtpSink();
  voor = rowidSnapshot();
  w.planner = staff('PLANNER', 'AIOS');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosWijz-${tag}`, config_json: '{}', aangemaakt_op: now });
  const pool = insert('dienstrooster_pool', { naam: `AiosWijz-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, pool);
  w.period = insert('dienstrooster_schedule_period', {
    pool_id: pool, naam: `AiosWijz-${tag}`, start_datum: '2094-07-07', eind_datum: '2094-10-05', deadline: '2094-05-01T17:00',
    status: 'GEPUBLICEERD', definitief_op: now, auto_herinneren: 0, aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(w.period, aiosShiftTypes(pool)!, '2094-07-07', '2094-10-05'))();
  for (const n of ['x', 'y'] as const) {
    w[n] = insert('dienstrooster_person', { codenaam: `aioswijz-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: w[n], pool_id: pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
  }
});
afterAll(async () => {
  clearSmtpConfig();
  deleteRowsAfter(voor);
  await sink.close();
});
beforeEach(() => {
  for (const t of ['dienstrooster_assignment WHERE schedule_version_id', 'dienstrooster_notification WHERE periode_id', 'dienstrooster_aios_mail_queue WHERE period_id'])
    db.prepare(`DELETE FROM ${t} = ?`).run(w.period);
});

const diensten = (code: string) =>
  (
    db
      .prepare(
        `SELECT sl.id FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
         WHERE sl.period_id = ? AND st.code = ? ORDER BY sl.datum`
      )
      .all(w.period, code) as Array<{ id: string }>
  ).map((r) => r.id);
const zet = (wijzigingen: Array<{ dienst_id: string; was: string | null; aios_id: string | null }>) => {
  const uit = wijzigAiosRooster(aiosUitnodigPeriode(w.period)!, wijzigingen, 'geheim', w.planner);
  expect(uit).toMatchObject({ ok: true });
};
const meldingen = (p: string) =>
  (db.prepare('SELECT inhoud FROM dienstrooster_notification WHERE periode_id = ? AND person_id = ?').all(w.period, p) as Array<{ inhoud: string }>).map((r) => r.inhoud);
const wachtend = () => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_aios_mail_queue WHERE period_id = ?').get(w.period) as { n: number }).n;

describe('a change by hand in a definitief AIOS roster', () => {
  it('is one message per person, with everything changed within the wait', () => {
    const [d1, d2] = diensten('DD');
    const { blok } = db.prepare('SELECT shift_block_id AS blok FROM dienstrooster_shift_slot WHERE id = ?').get(diensten('ND')[0]) as { blok: string };
    const nachten = (db.prepare('SELECT id FROM dienstrooster_shift_slot WHERE shift_block_id = ?').all(blok) as Array<{ id: string }>).map((r) => r.id);
    expect(nachten.length).toBeGreaterThan(1);
    // A whole block in one go, then two diensten.
    zet(nachten.map((id) => ({ dienst_id: id, was: null, aios_id: w.x })));
    for (const id of [d1, d2]) zet([{ dienst_id: id, was: null, aios_id: w.x }]);
    expect(meldingen(w.x)).toHaveLength(1);
    expect(meldingen(w.x)[0].match(/2094/g)).toHaveLength(nachten.length + 2);
    zet([{ dienst_id: d2, was: w.x, aios_id: w.y }]);
    expect(meldingen(w.x)[0].match(/2094/g)).toHaveLength(nachten.length + 1);
    expect(meldingen(w.y)).toHaveLength(1);
    expect(meldingen(w.y)[0]).not.toContain(`aioswijz-x-${tag}`);
    expect(meldingen(w.y)[0]).not.toContain('geheim');
    expect(wachtend()).toBe(2);
  });

  it('taken back again: nobody hears of it', () => {
    const [d1] = diensten('DD');
    zet([{ dienst_id: d1, was: null, aios_id: w.x }]);
    zet([{ dienst_id: d1, was: w.x, aios_id: null }]);
    expect(wachtend()).toBe(0);
    expect(meldingen(w.x)).toEqual([]);
  });

  it('goes by mail after the wait, and is no backlog until then', async () => {
    zet([{ dienst_id: diensten('DD')[0], was: null, aios_id: w.x }]);
    configureSmtp(sink);
    expect(bewaarAiosStroomAdres('stroom-aios@example.test', w.planner)).toEqual({ ok: true });
    expect(aiosMailWachtrijAantal()).toBe(0);
    await flushAiosMailWachtrij();
    await flushAiosMailWachtrij(new Date(Date.now() + 14 * 60_000));
    expect(sink.received).toHaveLength(0);
    expect(AIOS_WIJZIGING_WACHT_MS).toBe(15 * 60_000);
    await flushAiosMailWachtrij(new Date(Date.now() + AIOS_WIJZIGING_WACHT_MS + 1000));
    const berichten = sink.received.flatMap((m) => verzendlijstPayload(m.raw).berichten);
    expect(berichten.map((b) => [b.soort, b.codenaam])).toEqual([['ROOSTER_WIJZIGING', `aioswijz-x-${tag}`]]);
    expect(wachtend()).toBe(0);
  });

  it('a voorlopig roster sends nothing', () => {
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(w.period);
    zet([{ dienst_id: diensten('DD')[0], was: null, aios_id: w.x }]);
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = ? WHERE id = ?').run(now, w.period);
    expect(meldingen(w.x)).toEqual([]);
    expect(wachtend()).toBe(0);
  });
});
