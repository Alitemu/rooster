import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { bewaarAiosStroomAdres } from '@/lib/aiosMail';
import { aiosPersoonlijkeLink, aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { legAiosStandVast } from '@/lib/aiosRoosterbureauStand';
import { vraagAiosRuilAan, keurAiosRuilGoed } from '@/lib/aiosRuilen';
import { aiosMailWachtrijAantal } from '@/lib/aiosRuilMail';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';
import { GET as lees, POST as stuur } from './periode/[id]/roosterbureau-wijzigingen/route';
import { POST as heleRooster } from './periode/[id]/roosterbureau-mail/route';
import { POST as wijzigen } from './periode/[id]/rooster/wijzigen/route';
import { buildWorld, deleteRowsAfter, insert, now, personCookie, rowidSnapshot, staff, staffCookie, tag } from '../../../tests/fixtures/dienstWorlds';

/**
 * What the roosterbureau does not have yet of the AIOS's definitief roster (2.12.0, lib/aiosRoosterbureauStand.ts):
 * - the whole roster sent: nothing open; a change by hand is one line, and only that line goes out;
 * - a change undone, or two changes to one dienst, is no line or one line: the difference with what was sent;
 * - only the lines the planner saw go out, and a line already undone does not;
 * - a swap passed on to the roosterbureau is known to it; one whose mail waits is still open;
 * - not known what the roosterbureau has: only the whole roster helps, a partial send is refused;
 * - a voorlopig roster has nothing for the roosterbureau; the AIOS's planner's only.
 */

const AAN_AIOS = 'stroom-aios-rb@example.test';
const START = '2094-07-07';
const EIND = '2094-10-05';

let snapshot: Map<string, number>;
let sink: SmtpSink;
const w = {} as { pool: string; period: string; planner: string; x: string; y: string; anderePlanner: string };
const cn = (n: string) => `aiosrb-${n}-${tag}`;
const XD = ['2094-08-10', '2094-08-17'];
const YD = ['2094-09-01', '2094-09-08'];

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (pad: string, method = 'GET', body?: unknown, cookie = staffCookie(w.planner)) =>
  new NextRequest(`http://localhost/api/aios/periode/${w.period}/${pad}`, {
    method,
    headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const slot = (datum: string) =>
  (db
    .prepare(
      `SELECT sl.id FROM dienstrooster_shift_slot sl JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id
       WHERE sl.period_id = ? AND st.code = 'UD' AND sl.datum = ?`
    )
    .get(w.period, datum) as { id: string }).id;
const open = async () => {
  const res = await lees(req('roosterbureau-wijzigingen'), ctx(w.period));
  expect(res.status).toBe(200);
  return (await res.json()).data as {
    definitief: boolean;
    bekend: boolean;
    mail_ingesteld: boolean;
    wijzigingen: Array<{ slot_id: string; datum: string; dienst: string; was: string | null; nu: string | null }>;
  };
};
const versturen = async (slotIds: unknown) => {
  const res = await stuur(req('roosterbureau-wijzigingen', 'POST', { slot_ids: slotIds }), ctx(w.period));
  return { status: res.status, json: await res.json() };
};
const zet = async (datum: string, wie: string | null, was: string | null) => {
  const res = await wijzigen(
    req('rooster/wijzigen', 'POST', { wijzigingen: [{ dienst_id: slot(datum), aios_id: wie, was }], reden: 'onderwijs' }),
    ctx(w.period)
  );
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
};
async function stil() {
  let n = '';
  let gelijk = 0;
  while (gelijk < 3) {
    const nu = `${sink.received.length}/${aiosMailWachtrijAantal()}`;
    gelijk = nu === n ? gelijk + 1 : 0;
    n = nu;
    await new Promise((r) => setTimeout(r, 250));
  }
}

beforeAll(async () => {
  snapshot = rowidSnapshot();
  sink = await startSmtpSink();
  configureSmtp(sink, { aan: 'stroom@example.test' });
  w.anderePlanner = buildWorld('ACHTERWACHT').planner;
  w.planner = staff('PLANNER', 'AIOS');
  bewaarAiosStroomAdres(AAN_AIOS, w.planner);
  process.env.BASE_URL = 'http://localhost:3000';
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosRb-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosRb-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
  w.period = insert('dienstrooster_schedule_period', {
    pool_id: w.pool,
    naam: `AiosRb-${tag}`,
    start_datum: START,
    eind_datum: EIND,
    deadline: '2094-05-01T17:00',
    status: 'GEPUBLICEERD',
    gepubliceerd_op: now,
    definitief_op: now,
    auto_herinneren: 0,
    aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(w.period, aiosShiftTypes(w.pool)!, START, EIND))();
  const deelnemer = (n: string) => {
    const id = insert('dienstrooster_person', { codenaam: cn(n), rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: id, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
    aiosPersoonlijkeLink(id, w.period, 'http://localhost:3000');
    return id;
  };
  w.x = deelnemer('x');
  w.y = deelnemer('y');
  const geef = (id: string, wie: string) =>
    insert('dienstrooster_assignment', { schedule_version_id: w.period, person_id: wie, slot_id: id, bron: 'SOLVER', row_version: 1, aangemaakt_op: now });
  XD.forEach((d) => geef(slot(d), w.x));
  YD.forEach((d) => geef(slot(d), w.y));
});

afterAll(async () => {
  await stil();
  delete process.env.BASE_URL;
  bewaarAiosStroomAdres('', w.planner);
  clearSmtpConfig();
  await sink.close();
  db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(w.period);
  deleteRowsAfter(snapshot);
});

beforeEach(async () => {
  await stil();
  sink.received.length = 0;
});

describe('not known what the roosterbureau has', () => {
  it('a definitief roster nobody sent: no lines, and a partial send is refused', async () => {
    const stand = await open();
    expect(stand).toMatchObject({ definitief: true, bekend: false, mail_ingesteld: true, wijzigingen: [] });
    const r = await versturen([slot(XD[0])]);
    expect(r.status).toBe(200);
    expect(r.json.data.roosterbureau).toMatchObject({ verstuurd: false, reden: 'ONBEKEND' });
    expect(sink.received).toHaveLength(0);
    // Nothing to build on: a swap passed on or a send of lines writes nothing either.
    legAiosStandVast(w.period, [{ slot_id: slot(XD[0]), person_id: w.y }]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').get(w.period) as { n: number }).n).toBe(0);
  });

  it('the whole roster sent makes it known: nothing is open', async () => {
    const res = await heleRooster(req('roosterbureau-mail', 'POST'), ctx(w.period));
    expect(res.status).toBe(200);
    expect((await res.json()).data.roosterbureau).toEqual({ verstuurd: true });
    expect(await open()).toMatchObject({ bekend: true, wijzigingen: [] });
  });
});

describe('a change by hand', () => {
  it('is one line; Versturen mails only that line and closes it, with an audit row', async () => {
    await zet(XD[0], w.y, w.x);
    const stand = await open();
    expect(stand.wijzigingen).toEqual([
      { slot_id: slot(XD[0]), datum: XD[0], dienst: expect.stringMatching(/^uitloopdienst \d\d:\d\d tot \d\d:\d\d$/), feestdag_naam: null, was: cn('x'), nu: cn('y') },
    ]);
    const r = await versturen([slot(XD[0])]);
    expect(r.status).toBe(200);
    expect(r.json.data.roosterbureau).toEqual({ verstuurd: true, aantal: 1 });
    expect(sink.received).toHaveLength(1);
    expect(sink.received[0].to).toEqual([AAN_AIOS]);
    const lijst = verzendlijstPayload(sink.received[0].raw);
    expect(lijst.soort).toBe('ROOSTER_ROOSTERBUREAU');
    expect(lijst.berichten.map((b) => b.codenaam)).toEqual(['Roosterbureau']);
    const b = lijst.berichten[0];
    expect(b.onderwerp).toMatch(/^Wijziging rooster /);
    expect(b.tekst).toContain('Hieronder staat de wijziging sinds de vorige versie die je kreeg');
    expect(b.tekst).toMatch(new RegExp(`^dinsdag 10 augustus 2094, uitloopdienst \\d\\d:\\d\\d tot \\d\\d:\\d\\d: was \\{\\[${cn('x')}\\]\\}, nu \\{\\[${cn('y')}\\]\\}$`, 'm'));
    // Only the change: the other diensten are not in it.
    expect(b.tekst).not.toContain('2094-09');
    expect(b.tekst).not.toContain('17 augustus');
    expect([...b.personen].sort()).toEqual([cn('x'), cn('y')].sort());
    expect((await open()).wijzigingen).toEqual([]);
    const audit = db
      .prepare(`SELECT nieuw_json FROM dienstrooster_audit_log WHERE entiteit_id = ? AND nieuw_json LIKE '%wijzigingen rooster AIOS%' ORDER BY rowid DESC`)
      .get(w.period) as { nieuw_json: string };
    expect(JSON.parse(audit.nieuw_json)).toMatchObject({ verstuurd: true, aantal: 1 });
  });

  it('undone before Versturen is no line, and Versturen then sends nothing', async () => {
    await zet(XD[1], w.y, w.x);
    expect((await open()).wijzigingen).toHaveLength(1);
    await zet(XD[1], w.x, w.y);
    expect((await open()).wijzigingen).toEqual([]);
    const r = await versturen([slot(XD[1])]);
    expect(r.json.data.roosterbureau).toMatchObject({ verstuurd: false, reden: 'NIETS' });
    expect(sink.received).toHaveLength(0);
  });

  it('two changes to one dienst are one line, from what the roosterbureau had; an emptied dienst reads nog niemand', async () => {
    await zet(XD[1], w.y, w.x);
    await zet(XD[1], null, w.y);
    expect((await open()).wijzigingen).toEqual([expect.objectContaining({ slot_id: slot(XD[1]), was: cn('x'), nu: null })]);
    const r = await versturen([slot(XD[1])]);
    expect(r.json.data.roosterbureau).toEqual({ verstuurd: true, aantal: 1 });
    expect(verzendlijstPayload(sink.received[0].raw).berichten[0].tekst).toMatch(new RegExp(`: was \\{\\[${cn('x')}\\]\\}, nu nog niemand$`, 'm'));
    await zet(XD[1], w.x, null);
    sink.received.length = 0;
    await versturen([slot(XD[1])]);
    expect((await open()).wijzigingen).toEqual([]);
  });

  it('only the lines the planner saw go out', async () => {
    await zet(YD[0], w.x, w.y);
    await zet(YD[1], w.x, w.y);
    expect((await open()).wijzigingen).toHaveLength(2);
    const r = await versturen([slot(YD[0])]);
    expect(r.json.data.roosterbureau).toEqual({ verstuurd: true, aantal: 1 });
    expect(verzendlijstPayload(sink.received[0].raw).berichten[0].tekst).not.toContain('8 september');
    expect((await open()).wijzigingen.map((x) => x.slot_id)).toEqual([slot(YD[1])]);
    // Back as they were: the roosterbureau has y on 1 september now, so that one is open again.
    await zet(YD[0], w.y, w.x);
    await zet(YD[1], w.y, w.x);
    expect((await open()).wijzigingen.map((x) => x.slot_id)).toEqual([slot(YD[0])]);
    sink.received.length = 0;
    await versturen([slot(YD[0])]);
    expect((await open()).wijzigingen).toEqual([]);
  });
});

describe('a swap', () => {
  it('passed on to the roosterbureau is known to it: nothing open after', async () => {
    const periode = aiosUitnodigPeriode(w.period)!;
    const v = vraagAiosRuilAan(periode, w.x, `dienst:${slot(XD[1])}`, `dienst:${slot(YD[1])}`, 'cursus');
    expect(v.ok, JSON.stringify(v)).toBe(true);
    const g = keurAiosRuilGoed(periode, w.y, (v as { id: string }).id);
    expect(g.ok, JSON.stringify(g)).toBe(true);
    await stil();
    const doorgegeven = sink.received.map((m) => verzendlijstPayload(m.raw)).filter((l) => l.soort === 'RUIL_DOORGEVEN');
    expect(doorgegeven).toHaveLength(1);
    expect((await open()).wijzigingen).toEqual([]);
  });
});

describe('the rest', () => {
  it('a voorlopig roster: nothing for the roosterbureau, Versturen refused', async () => {
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(w.period);
    try {
      expect((await open()).definitief).toBe(false);
      const r = await versturen([slot(XD[0])]);
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('NOT_FINAL');
    } finally {
      db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = ? WHERE id = ?').run(now, w.period);
    }
  });

  it('an odd body is a 400 in Dutch', async () => {
    for (const body of [[], 'x', [1], null]) {
      const r = await versturen(body);
      expect(r.status).toBe(400);
      expect(r.json.error.message).toBe('Kies de wijzigingen die naar het roosterbureau gaan.');
    }
  });

  it("the AIOS's planner's only", async () => {
    const deelnemer = await lees(req('roosterbureau-wijzigingen', 'GET', undefined, personCookie(w.x)), ctx(w.period));
    expect(deelnemer.status).toBe(401);
    const ander = await stuur(req('roosterbureau-wijzigingen', 'POST', { slot_ids: [slot(XD[0])] }, staffCookie(w.anderePlanner)), ctx(w.period));
    expect([403, 404]).toContain(ander.status);
    expect(sink.received).toHaveLength(0);
  });
});
