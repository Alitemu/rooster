import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import http from 'http';
import type { AddressInfo } from 'net';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosQuarter } from '@/lib/aiosQuarter';
import { syncAiosPeriode } from '@/lib/aiosSync';
import { blokkadeTellers, loadAiosPeriode, loadAiosVoorkeurDagen, loadAiosWens, saveAiosWens, setAiosVoorkeur } from '@/lib/aiosPreferences';
import { aiosGeneratieJob } from '@/lib/aiosGenereren';
import { aiosFeestdagVragen, bewaarAiosFeestdagKeuzes, verwijderSlot } from '@/lib/aiosFeestdagBlokken';
import { POST as genereren } from './periode/[id]/genereren/route';
import { GET as status } from './periode/[id]/genereren/status/route';
import { GET as rooster } from './periode/[id]/rooster/route';
import { POST as verwijderen } from './periode/[id]/rooster-verwijderen/route';
import { POST as heropenen } from './periode/[id]/heropenen/route';
import { buildWorld, deleteRowsAfter, insert, now, rowidSnapshot, staff, staffCookie, tag, type World } from '../../../tests/fixtures/dienstWorlds';

/**
 * The rules of making an AIOS roster from the app (lib/aiosGenereren.ts,
 * lib/aiosSolverInvoer.ts), against a fake AIOS-solver that records what
 * the app sends (the real one is aios-solver/, with its own tests):
 * - only a gesloten (or already gegenereerd) period, one generation at a time;
 * - the request is the contract: every dienst and block, every AIOS taking
 *   part with the fte from their part-time days, those days, inwerken, the
 *   marks with where they came from, and per counter the part above half the
 *   AIOS's screen promised;
 * - what the solver answers is written and the period is gegenereerd; an
 *   error, or a period changed meanwhile, writes nothing;
 * - making it again replaces the roster; "Rooster verwijderen" empties it;
 * - the roster shows who has what and each AIOS's dienstpercentage;
 * - all of it the AIOS's planner's, not the achterwacht's.
 */

let snapshot: Map<string, number>;
let staf: World;
let server: http.Server;
const opgevangen: Array<Record<string, any>> = [];
let antwoordVan: (invoer: Record<string, any>) => { status: number; body: unknown; vertraging?: number };
const bewaardeUrl = process.env.AIOS_SOLVER_URL;
const w = {} as { pool: string; period: string; planner: string; x: string; y: string; open: string };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (pad: string, cookie: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost/api/aios/periode/${pad}`, {
    method,
    headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const slotsVan = (periodId: string) =>
  db
    .prepare(
      `SELECT sl.id, sl.datum, st.code, st.punten, sl.shift_block_id AS blok FROM dienstrooster_shift_slot sl
       JOIN dienstrooster_shift_type st ON st.id = sl.shift_type_id WHERE sl.period_id = ? ORDER BY sl.datum, st.start_tijd`
    )
    .all(periodId) as Array<{ id: string; datum: string; code: string; punten: number; blok: string | null }>;

const toewijzingen = () =>
  db.prepare('SELECT slot_id, person_id, bron FROM dienstrooster_assignment WHERE schedule_version_id = ? ORDER BY slot_id').all(w.period) as Array<{
    slot_id: string;
    person_id: string;
    bron: string;
  }>;

const periodeStatus = () =>
  db.prepare('SELECT status, row_version FROM dienstrooster_schedule_period WHERE id = ?').get(w.period) as { status: string; row_version: number };

async function klaar(jobId: string) {
  for (let i = 0; i < 200; i++) {
    const job = aiosGeneratieJob(jobId, w.period)!;
    if (job.status !== 'BEZIG') return job;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('generation did not finish');
}

async function maak(tijdslimiet?: number) {
  const res = await genereren(req(`${w.period}/genereren`, staffCookie(w.planner), 'POST', tijdslimiet ? { tijdslimiet_seconden: tijdslimiet } : {}), ctx(w.period));
  expect(res.status).toBe(202);
  return (await res.json()).data.job_id as string;
}

/** The fake solver's usual answer: the first night block to x, the Saturday dagdiensten to y, one UD empty. */
function gewoon(invoer: Record<string, any>) {
  const nacht = invoer.blokken.find((b: any) => b.soort === 'NACHT' && b.vorm === 'ZO_DI').id;
  const toew = invoer.diensten
    .filter((d: any) => d.blok_id === nacht)
    .map((d: any) => ({ dienst_id: d.id, aios_id: w.x }))
    .concat(invoer.diensten.filter((d: any) => d.code === 'DD' && new Date(`${d.datum}T12:00:00`).getDay() === 6).map((d: any) => ({ dienst_id: d.id, aios_id: w.y })));
  const ud = invoer.diensten.find((d: any) => d.code === 'UD');
  return { status: 200, body: { status: 'HAALBAAR', toewijzingen: toew, leeg: [{ dienst_id: ud.id, redenen: { GEBLOKKEERD: 1, BEZET: 1 } }], per_aios: [], tijd_seconden: 1.2 } };
}

beforeAll(async () => {
  snapshot = rowidSnapshot();
  staf = buildWorld('ACHTERWACHT');
  w.planner = staff('PLANNER', 'AIOS');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosGen-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosGen-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
  // 2096 Q2: Pasen, Koningsdag and Hemelvaart in it.
  const q = aiosQuarter(2096, 2);
  const periode = (status: string, naam: string) =>
    insert('dienstrooster_schedule_period', {
      pool_id: w.pool,
      naam,
      start_datum: q.start_datum,
      eind_datum: q.eind_datum,
      deadline: '2096-02-10T17:00',
      status,
      auto_herinneren: 0,
      aangemaakt_op: now,
    });
  w.period = periode('OPEN', `AiosGen-${tag}`);
  db.transaction(() => persistAiosSlots(w.period, aiosShiftTypes(w.pool)!, q.start_datum, q.eind_datum))();
  const deelnemer = (n: string) => {
    const id = insert('dienstrooster_person', { codenaam: `aiosgen-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: id, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
    return id;
  };
  w.x = deelnemer('x');
  w.y = deelnemer('y');
  // x: a part-time Monday every week, a week of leave, inwerken, the Saturday nights blocked by hand.
  insert('dienstrooster_parttime_pattern', { person_id: w.x, weekdag: 'MA', frequentie: 'ELKE_WEEK', geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31', aangemaakt_door: w.x, aangemaakt_op: now });
  insert('dienstrooster_absence', { person_id: w.x, van_datum: '2096-05-04', tot_datum: '2096-05-08', soort: 'VAKANTIE', aangemaakt_door: w.x, aangemaakt_op: now });
  syncAiosPeriode(w.period);
  const p = loadAiosPeriode(w.period)!;
  expect(saveAiosWens(w.x, p, { inwerken_van: q.start_datum, inwerken_tot: '2096-04-14', vier_nachten: true })).toEqual({ ok: true });
  const zaterdagNachten = db
    .prepare(
      `SELECT MIN(s.id) AS slot FROM dienstrooster_shift_block b JOIN dienstrooster_shift_slot s ON s.shift_block_id = b.id
       WHERE b.period_id = ? AND b.soort = 'NACHT' AND b.vorm = 'ZA'
         AND NOT EXISTS (SELECT 1 FROM dienstrooster_shift_slot f WHERE f.shift_block_id = b.id AND f.is_feestdag = 1)
       GROUP BY b.id`
    )
    .all(w.period) as Array<{ slot: string }>;
  for (const z of zaterdagNachten) expect(setAiosVoorkeur(w.x, w.period, z.slot, 'ABSOLUUT')).toEqual({ ok: true });
  db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(w.period);
  // Pasen and Pinksteren: every block whole (aiosFeestdagBlokken.test.ts asks and cuts them).
  const vragen = aiosFeestdagVragen(p);
  const heel = vragen.groepen.flatMap((g) => g.blokken).map((b) => ({ blok_id: b.blok_id, keuze: 'HEEL' }));
  expect(bewaarAiosFeestdagKeuzes(p, heel, undefined)).toEqual({ ok: true });
  w.open = periode('OPEN', `AiosGen-open-${tag}`);

  server = http.createServer((rq, rs) => {
    let body = '';
    rq.on('data', (c) => (body += c));
    rq.on('end', () => {
      const invoer = JSON.parse(body);
      opgevangen.push(invoer);
      const a = antwoordVan(invoer);
      setTimeout(() => {
        rs.writeHead(a.status, { 'content-type': 'application/json' });
        rs.end(JSON.stringify(a.body));
      }, a.vertraging ?? 0);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  process.env.AIOS_SOLVER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  process.env.AIOS_SOLVER_URL = bewaardeUrl;
  await new Promise((r) => server.close(r));
  deleteRowsAfter(snapshot);
});

beforeEach(() => {
  opgevangen.length = 0;
  antwoordVan = gewoon;
});

describe('making the AIOS roster', () => {
  it('only from a closed period, at a time limit on offer', async () => {
    const open = await genereren(req(`${w.open}/genereren`, staffCookie(w.planner), 'POST', {}), ctx(w.open));
    expect(open.status).toBe(409);
    expect((await open.json()).error.message).toMatch(/Sluit eerst de periode/);
    const vreemd = await genereren(req(`${w.period}/genereren`, staffCookie(w.planner), 'POST', { tijdslimiet_seconden: 45 }), ctx(w.period));
    expect(vreemd.status).toBe(400);
    expect(opgevangen).toHaveLength(0);
  });

  it('looks ten minutes unless told otherwise, and takes whole minutes up to an hour only (0.902.0)', async () => {
    await klaar(await maak());
    expect(opgevangen.at(-1)!.tijdslimiet_seconden).toBe(600);
    await klaar(await maak(3600));
    expect(opgevangen.at(-1)!.tijdslimiet_seconden).toBe(3600);
    const aantal = opgevangen.length;
    for (const fout of [0, 30, 90, 3660, 7200, '600', 600.5, -60]) {
      const res = await genereren(req(`${w.period}/genereren`, staffCookie(w.planner), 'POST', { tijdslimiet_seconden: fout }), ctx(w.period));
      expect(res.status, String(fout)).toBe(400);
      expect((await res.json()).error.message).toBe('Kies een tijd van 1 tot 60 minuten, in hele minuten.');
    }
    expect(opgevangen).toHaveLength(aantal);
  });

  it('sends the quarter as the contract says', async () => {
    await klaar(await maak(120));
    expect(opgevangen).toHaveLength(1);
    const invoer = opgevangen[0];
    expect(invoer.tijdslimiet_seconden).toBe(120);
    expect(invoer.diensten.map((d: any) => d.id).sort()).toEqual(slotsVan(w.period).map((s) => s.id).sort());
    expect(invoer.diensten.every((d: any) => /^\d{2}:\d{2}$/.test(d.start_tijd) && d.punten > 0 && 'blok_id' in d)).toBe(true);
    expect(invoer.blokken.length).toBe((db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_shift_block WHERE period_id = ?').get(w.period) as { n: number }).n);
    // A week either side: Koningsdag and Hemelvaart in, and nothing far away.
    expect(invoer.feestdagen).toEqual(expect.arrayContaining(['2096-04-27', '2096-05-24']));
    expect(invoer.aios.map((a: any) => a.id).sort()).toEqual([w.x, w.y].sort());

    const x = invoer.aios.find((a: any) => a.id === w.x);
    const y = invoer.aios.find((a: any) => a.id === w.y);
    expect(x.fte).toBe(0.8);
    expect(y.fte).toBe(1);
    expect(x.parttime_dagen.length).toBe(13);
    expect(x.parttime_dagen.every((d: string) => new Date(`${d}T12:00:00`).getDay() === 1)).toBe(true);
    expect(x.inwerken).toEqual({ van: invoer.periode.van, tot: '2096-04-14' });
    expect(x.vier_nachten).toBe(true);
    expect(x.beschikbaar).toEqual([invoer.periode]);
    const bronnen = new Set(x.markeringen.map((m: any) => m.bron));
    expect(bronnen).toEqual(new Set(['MANUAL', 'PARTTIME', 'ABSENCE']));
    // The part above half the AIOS's screen promised.
    const tellers = blokkadeTellers(loadAiosVoorkeurDagen(w.x, w.period), loadAiosWens(w.x, w.period));
    expect(x.erboven).toEqual(Object.fromEntries(tellers.filter((t) => t.erboven > 0).map((t) => [t.groep, t.erboven])));
    expect(x.erboven.ZATERDAG_NACHT).toBeGreaterThan(0);
  });

  it('writes what the solver answers and marks the period gegenereerd', async () => {
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(w.period);
    const job = await klaar(await maak());
    expect(job.status).toBe('KLAAR');
    expect(job.uitkomst!.leeg).toEqual([expect.objectContaining({ code: 'UD', redenen: { GEBLOKKEERD: 1, BEZET: 1 } })]);
    expect(periodeStatus().status).toBe('GEGENEREERD');
    const t = toewijzingen();
    expect(t.length).toBe(gewoon(opgevangen[0]).body.toewijzingen.length);
    expect(t.every((r) => r.bron === 'SOLVER')).toBe(true);

    const res = await status(req(`${w.period}/genereren/status?job_id=${job.id}`, staffCookie(w.planner)), ctx(w.period));
    expect((await res.json()).data).toMatchObject({ status: 'KLAAR', fout: null });
  });

  it('keeps what it told about the empty diensten: after a refresh, and less what is filled by hand since', async () => {
    const lees = async () => (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data.generatie;
    const g = await lees();
    const leeg = slotsVan(w.period).filter((s) => !toewijzingen().some((t) => t.slot_id === s.id));
    expect(g).toMatchObject({ gevuld: toewijzingen().length, leeg_bij_maken: 1, status: 'HAALBAAR' });
    // What is empty is counted from the roster: the one the solver told about, with its reasons, and the
    // diensten this stub of a solver simply left without one (the real one tells every one it leaves).
    expect(g.nog_leeg).toHaveLength(leeg.length);
    const doorSolver = g.nog_leeg.find((l: any) => Object.keys(l.redenen).length > 0);
    expect(doorSolver).toMatchObject({ code: 'UD', redenen: { GEBLOKKEERD: 1, BEZET: 1 } });
    // The planner fills it by hand: it is no longer empty, but still counted as left empty when it was made.
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'MANUAL', 1, ?)`
    ).run(`hand-${tag}`, w.period, w.y, doorSolver.dienst_id, now);
    try {
      const na = await lees();
      expect(na).toMatchObject({ leeg_bij_maken: 1 });
      expect(na.nog_leeg.map((l: any) => l.dienst_id)).not.toContain(doorSolver.dienst_id);
      expect(na.nog_leeg).toHaveLength(leeg.length - 1);
    } finally {
      db.prepare('DELETE FROM dienstrooster_assignment WHERE id = ?').run(`hand-${tag}`);
    }
    expect((await lees()).nog_leeg).toHaveLength(leeg.length);
  });

  it('a dienst made empty by hand after the roster was made is counted too, without a reason of the solver', async () => {
    const lees = async () => (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data.generatie;
    const vooraf = (await lees()).nog_leeg.length;
    const gevuld = toewijzingen()[0];
    const rij = db.prepare('SELECT * FROM dienstrooster_assignment WHERE slot_id = ? AND schedule_version_id = ?').get(gevuld.slot_id, w.period) as Record<string, unknown>;
    db.prepare('DELETE FROM dienstrooster_assignment WHERE slot_id = ? AND schedule_version_id = ?').run(gevuld.slot_id, w.period);
    try {
      const na = await lees();
      expect(na.nog_leeg).toHaveLength(vooraf + 1);
      expect(na.nog_leeg.find((l: any) => l.dienst_id === gevuld.slot_id)).toMatchObject({ redenen: {} });
      // What the solver told when it was made is history and does not change.
      expect(na.leeg_bij_maken).toBe(1);
    } finally {
      db.prepare(
        `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      ).run(rij.id, w.period, rij.person_id, rij.slot_id, rij.bron, rij.aangemaakt_op);
    }
    expect((await lees()).nog_leeg).toHaveLength(vooraf);
  });

  // Back to open from a made roster removes it in the same step since 2.19.0: lib/aiosHeropenen.test.ts.

  it('back to open is refused while a roster is being made, whatever the status', async () => {
    const opslag = globalThis as unknown as { __aiosGeneratieJobs?: Map<string, unknown> };
    opslag.__aiosGeneratieJobs!.set('loopt-heropenen', { id: 'loopt-heropenen', periodId: w.period, status: 'BEZIG', gestart: Date.now() });
    const voor = periodeStatus();
    try {
      const res = await heropenen(req(`${w.period}/heropenen`, staffCookie(w.planner), 'POST', {}), ctx(w.period));
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe('GENERATION_RUNNING');
      db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(w.period);
      const gesloten = await heropenen(req(`${w.period}/heropenen`, staffCookie(w.planner), 'POST', {}), ctx(w.period));
      expect(gesloten.status).toBe(409);
      expect((await gesloten.json()).error.code).toBe('GENERATION_RUNNING');
      expect(periodeStatus().status).toBe('GESLOTEN');
    } finally {
      opslag.__aiosGeneratieJobs!.delete('loopt-heropenen');
      db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GEGENEREERD' WHERE id = ?`).run(w.period);
    }
    expect(periodeStatus()).toEqual(voor);
  });

  it('shows who has what, and each AIOS their points and dienstpercentage', async () => {
    const res = await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period));
    const data = (await res.json()).data;
    const x = data.per_aios.find((a: any) => a.person_id === w.x);
    const mijn = slotsVan(w.period).filter((s) => toewijzingen().some((t) => t.slot_id === s.id && t.person_id === w.x));
    expect(x.punten).toBeCloseTo(mijn.reduce((som, s) => som + s.punten, 0));
    expect(x.dienstpercentage).toBeCloseTo(x.punten / (x.werkdagen * 0.8));
    expect(x.nachten).toBe(3);
    const dienst = data.dagen.flatMap((d: any) => d.diensten).find((d: any) => d.slot_id === mijn[0].id);
    expect(dienst.aios.codenaam).toBe(`aiosgen-x-${tag}`);
    expect(data.leeg).toBe(slotsVan(w.period).length - toewijzingen().length);
  });

  it('warns before the roster is made when too few part-timers are known for the night blocks zo-di (1.6.0)', async () => {
    const lees = async () =>
      (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data.nachtblok_waarschuwing as string | null;
    // One of the two has a part-time day (0,8 fte), for the thirteen night blocks of a quarter.
    const een = await lees();
    expect(een).toContain('Te weinig AIOS in deeltijd voor de nachtblokken van zondag tot en met dinsdag.');
    expect(een).toContain('Maar 1 AIOS mag die doen');
    expect(een).toContain('Controleer of alle AIOS hun parttimedagen juist hebben opgegeven.');
    // Nobody with a part-time day: everyone counts as full-time.
    db.prepare(`UPDATE dienstrooster_parttime_pattern SET geldig_tot = '2000-01-01' WHERE person_id = ?`).run(w.x);
    try {
      expect(await lees()).toContain('Geen enkele AIOS mag die doen');
    } finally {
      db.prepare(`UPDATE dienstrooster_parttime_pattern SET geldig_tot = '2099-12-31' WHERE person_id = ?`).run(w.x);
    }
  });

  it('stores the share of every soort and shows each as a fair range; an older solver without the new two shows none for them (0.903.0)', async () => {
    const doelen = { doel_punten: 5, doel_feestdagdiensten: 0.4, doel_nachten: 2.6, doel_dagen: 0, doel_weekendavonden: -0.3, doel_weekavonden: 1.5, doel_uitloopdiensten: 4 };
    antwoordVan = (invoer) => {
      const g = gewoon(invoer);
      (g.body as any).per_aios = [{ aios_id: w.x, ...doelen }];
      return g;
    };
    await klaar(await maak());
    expect(
      db.prepare('SELECT doel_weekavonden, doel_uitloopdiensten FROM dienstrooster_aios_doel WHERE period_id = ? AND person_id = ?').get(w.period, w.x)
    ).toEqual({ doel_weekavonden: 1.5, doel_uitloopdiensten: 4 });
    const lees = async () => (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data.per_aios;
    const eerst = await lees();
    let x = eerst.find((a: any) => a.person_id === w.x);
    const y = eerst.find((a: any) => a.person_id === w.y);
    expect(x.eerlijk).toEqual({
      nachten: { van: 2, tot: 3 },
      dagdiensten: { van: 0, tot: 0 },
      weekendavonden: { van: 0, tot: 0 },
      weekavonden: { van: 1, tot: 2 },
      uitloopdiensten: { van: 4, tot: 4 },
      feestdagdiensten: { van: 0, tot: 1 },
    });
    expect(x.nachten).toBe(3);
    expect(x.weekavonden + x.weekendavonden).toBe(x.avonden);
    // y got no share from the solver: no range, not a range of none.
    expect(Object.values(y.eerlijk).every((b) => b === null)).toBe(true);
    expect(y.dagdiensten).toBeGreaterThan(0);

    antwoordVan = (invoer) => {
      const g = gewoon(invoer);
      const { doel_weekavonden: _a, doel_uitloopdiensten: _u, ...ouder } = doelen;
      (g.body as any).per_aios = [{ aios_id: w.x, ...ouder }];
      return g;
    };
    await klaar(await maak());
    x = (await lees()).find((a: any) => a.person_id === w.x);
    expect(x.eerlijk.weekavonden).toBeNull();
    expect(x.eerlijk.uitloopdiensten).toBeNull();
    expect(x.eerlijk.nachten).toEqual({ van: 2, tot: 3 });
  });

  it('every [value] under a bar is the share of that soort itself, never of another (2.4.0)', async () => {
    // A different range for every soort, so a soort that reads another's share shows the wrong value here.
    const doelen = {
      doel_punten: 16.5,
      doel_nachten: 7.58,
      doel_dagen: 2.42,
      doel_weekendavonden: 4,
      doel_weekavonden: 5.17,
      doel_uitloopdiensten: 9.3,
      doel_feestdagdiensten: 1.4,
    };
    const eigen: Record<string, number> = {
      nachten: doelen.doel_nachten,
      dagdiensten: doelen.doel_dagen,
      weekendavonden: doelen.doel_weekendavonden,
      weekavonden: doelen.doel_weekavonden,
      uitloopdiensten: doelen.doel_uitloopdiensten,
      feestdagdiensten: doelen.doel_feestdagdiensten,
    };
    antwoordVan = (invoer) => {
      const g = gewoon(invoer);
      (g.body as any).per_aios = [{ aios_id: w.x, ...doelen }];
      return g;
    };
    await klaar(await maak());
    const x = (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data.per_aios.find(
      (a: any) => a.person_id === w.x
    );
    // Worked out here, apart from lib/aiosEerlijk.ts: the whole numbers either side of the share.
    for (const [soort, doel] of Object.entries(eigen)) {
      expect(x.eerlijk[soort], soort).toEqual({ van: Math.floor(doel), tot: Math.ceil(doel) });
    }
    const bereiken = Object.values(x.eerlijk).map((b: any) => `${b.van}-${b.tot}`);
    expect(new Set(bereiken).size).toBe(6);
  });

  it('one generation at a time, and the roster stays as it is meanwhile', async () => {
    antwoordVan = (i) => ({ ...gewoon(i), vertraging: 300 });
    const job = await maak();
    const tweede = await genereren(req(`${w.period}/genereren`, staffCookie(w.planner), 'POST', {}), ctx(w.period));
    expect(tweede.status).toBe(409);
    expect((await tweede.json()).error.code).toBe('GENERATION_RUNNING');
    const weg = await verwijderen(req(`${w.period}/rooster-verwijderen`, staffCookie(w.planner), 'POST'), ctx(w.period));
    expect(weg.status).toBe(409);
    await klaar(job);
  });

  it('making it again replaces the whole roster', async () => {
    const voor = toewijzingen();
    antwoordVan = (i) => {
      const g = gewoon(i);
      return { ...g, body: { ...(g.body as any), toewijzingen: (g.body as any).toewijzingen.map((t: any) => ({ ...t, aios_id: t.aios_id === w.x ? w.y : w.x })) } };
    };
    await klaar(await maak());
    const na = toewijzingen();
    expect(na.map((r) => r.slot_id)).toEqual(voor.map((r) => r.slot_id));
    expect(na.every((r, i) => r.person_id !== voor[i].person_id)).toBe(true);
  });

  it('says so when nobody takes part, instead of asking the solver for a roster of no one', async () => {
    const lidmaatschappen = db.prepare('SELECT id, geldig_tot FROM dienstrooster_pool_membership WHERE pool_id = ?').all(w.pool) as Array<{ id: string; geldig_tot: string }>;
    const voor = toewijzingen();
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2000-01-01' WHERE pool_id = ?`).run(w.pool);
    try {
      const job = await klaar(await maak());
      expect(job.status).toBe('FOUT');
      expect(job.fout).toBe('Geen enkele AIOS doet mee in dit kwartaal. Zet de deelnemers eerst in de pool, met een lidmaatschap dat het kwartaal raakt.');
      expect(toewijzingen()).toEqual(voor);
    } finally {
      for (const l of lidmaatschappen) db.prepare('UPDATE dienstrooster_pool_membership SET geldig_tot = ? WHERE id = ?').run(l.geldig_tot, l.id);
    }
  });

  it('writes nothing when the solver fails or the period changed meanwhile', async () => {
    const voor = toewijzingen();
    const rv = periodeStatus().row_version;
    antwoordVan = () => ({ status: 500, body: { detail: 'kapot' } });
    let job = await klaar(await maak());
    expect(job.status).toBe('FOUT');
    expect(job.fout).toMatch(/kon geen rooster maken/);
    expect(toewijzingen()).toEqual(voor);
    expect(periodeStatus().row_version).toBe(rv);

    antwoordVan = (i) => ({ ...gewoon(i), vertraging: 200 });
    const id = await maak();
    db.prepare('UPDATE dienstrooster_schedule_period SET row_version = row_version + 1 WHERE id = ?').run(w.period);
    job = await klaar(id);
    expect(job.status).toBe('FOUT');
    expect(job.fout).toMatch(/intussen gewijzigd/);
    expect(toewijzingen()).toEqual(voor);
  });

  it('tells when the solver is still busy with an earlier roster, and writes nothing', async () => {
    const voor = toewijzingen();
    antwoordVan = () => ({ status: 429, body: { detail: 'Er loopt al een rooster.' } });
    const job = await klaar(await maak());
    expect(job.status).toBe('FOUT');
    expect(job.fout).toBe('De solver van de AIOS is nog bezig met een eerder rooster. Wacht een minuut en probeer het opnieuw.');
    expect(toewijzingen()).toEqual(voor);
  });

  // The prullenbak bumps no row_version, so the check on status and version alone let the roster in.
  it('writes nothing into a period that went to the prullenbak meanwhile', async () => {
    const voor = toewijzingen();
    antwoordVan = (i) => ({ ...gewoon(i), vertraging: 200 });
    const id = await maak();
    db.prepare("UPDATE dienstrooster_schedule_period SET verwijderd_op = datetime('now') WHERE id = ?").run(w.period);
    try {
      const job = await klaar(id);
      expect(job.status).toBe('FOUT');
      expect(job.fout).toMatch(/intussen gewijzigd/);
      expect(toewijzingen()).toEqual(voor);
    } finally {
      db.prepare('UPDATE dienstrooster_schedule_period SET verwijderd_op = NULL WHERE id = ?').run(w.period);
    }
  });

  it('says what failed: no solver there, a connection that broke, or the app itself (0.87.1)', async () => {
    const voor = toewijzingen();
    const rv = periodeStatus().row_version;
    const url = process.env.AIOS_SOLVER_URL;
    const stil = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Nothing listens: the container is not running (or not in the compose file).
      const dicht = http.createServer();
      await new Promise<void>((r) => dicht.listen(0, '127.0.0.1', () => r()));
      const poort = (dicht.address() as AddressInfo).port;
      await new Promise((r) => dicht.close(r));
      process.env.AIOS_SOLVER_URL = `http://127.0.0.1:${poort}`;
      let job = await klaar(await maak());
      expect(job.fout).toBe('De solver van de AIOS is niet bereikbaar. Probeer het later opnieuw of neem contact op met de beheerder.');

      // It answers, then the connection goes: the container stopped or was killed while solving.
      const afbreker = http.createServer((rq) => {
        rq.on('data', () => {});
        rq.on('end', () => rq.socket.destroy());
      });
      await new Promise<void>((r) => afbreker.listen(0, '127.0.0.1', () => r()));
      process.env.AIOS_SOLVER_URL = `http://127.0.0.1:${(afbreker.address() as AddressInfo).port}`;
      job = await klaar(await maak());
      expect(job.fout).toBe(
        'De solver van de AIOS stopte tijdens het maken van het rooster. Probeer het opnieuw. Gebeurt dat steeds, neem dan contact op met de beheerder.'
      );
      await new Promise((r) => afbreker.close(r));

      // An answer the app cannot read is the app's own: a foutcode, and the solver is not blamed.
      const rommel = http.createServer((rq, rs) => {
        rq.on('data', () => {});
        rq.on('end', () => rs.writeHead(200, { 'content-type': 'application/json' }).end('geen json'));
      });
      await new Promise<void>((r) => rommel.listen(0, '127.0.0.1', () => r()));
      process.env.AIOS_SOLVER_URL = `http://127.0.0.1:${(rommel.address() as AddressInfo).port}`;
      job = await klaar(await maak());
      expect(job.fout).toMatch(/^Er ging iets mis op de server \(foutcode [0-9A-F]{6}\)\./);
      expect(job.fout).not.toMatch(/niet bereikbaar/);
      // The code is in the log beside the real error.
      expect(stil.mock.calls.some((c) => String(c[0]).includes(`foutcode ${/foutcode ([0-9A-F]{6})/.exec(job.fout!)![1]}`))).toBe(true);
      await new Promise((r) => rommel.close(r));
    } finally {
      process.env.AIOS_SOLVER_URL = url;
      stil.mockRestore();
    }
    expect(toewijzingen()).toEqual(voor);
    expect(periodeStatus().row_version).toBe(rv);
  });

  it('holds the fte each AIOS had when the roster was made: part-time days that change later do not rewrite its percentages', async () => {
    const factoren = () =>
      Object.fromEntries(
        (db.prepare('SELECT person_id, factor FROM dienstrooster_period_factor WHERE period_id = ?').all(w.period) as Array<{ person_id: string; factor: number }>).map(
          (r) => [r.person_id, r.factor]
        )
      );
    expect(factoren()).toEqual({ [w.x]: 0.8, [w.y]: 1 });
    const fteVan = async () => {
      const res = await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period));
      return (await res.json()).data.per_aios.find((a: any) => a.person_id === w.x);
    };
    const voor = await fteVan();
    expect(voor.fte).toBe(0.8);
    // x stops being part-time (the pattern ends before the quarter): the next quarter is 1,0, this one stays 0,8.
    db.prepare(`UPDATE dienstrooster_parttime_pattern SET geldig_tot = '2000-01-01' WHERE person_id = ?`).run(w.x);
    try {
      const na = await fteVan();
      expect(na.fte).toBe(0.8);
      expect(na.dienstpercentage).toBe(voor.dienstpercentage);
    } finally {
      db.prepare(`UPDATE dienstrooster_parttime_pattern SET geldig_tot = '2099-12-31' WHERE person_id = ?`).run(w.x);
    }
  });

  it('"Rooster verwijderen" empties it and takes the period back to gesloten, once', async () => {
    const res = await verwijderen(req(`${w.period}/rooster-verwijderen`, staffCookie(w.planner), 'POST'), ctx(w.period));
    expect(res.status).toBe(200);
    expect(toewijzingen()).toEqual([]);
    expect(periodeStatus().status).toBe('GESLOTEN');
    // What it told about the empty diensten goes with the roster.
    expect(db.prepare('SELECT 1 FROM dienstrooster_aios_generatie WHERE period_id = ?').get(w.period)).toBeUndefined();
    // And the fte held with it: without a roster the fte follows the part-time days as they are.
    expect(db.prepare('SELECT 1 FROM dienstrooster_period_factor WHERE period_id = ?').get(w.period)).toBeUndefined();
    const leeg = await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period));
    expect((await leeg.json()).data.generatie).toBeNull();
    const nogEens = await verwijderen(req(`${w.period}/rooster-verwijderen`, staffCookie(w.planner), 'POST'), ctx(w.period));
    expect(nogEens.status).toBe(409);
  });

  it("is the AIOS's planner's: the achterwacht's planner gets nothing, nor an achterwacht period", async () => {
    const stafCookie = staffCookie(staf.planner);
    expect((await genereren(req(`${w.period}/genereren`, stafCookie, 'POST', {}), ctx(w.period))).status).toBe(404);
    expect((await rooster(req(`${w.period}/rooster`, stafCookie), ctx(w.period))).status).toBe(404);
    expect((await verwijderen(req(`${w.period}/rooster-verwijderen`, stafCookie, 'POST'), ctx(w.period))).status).toBe(404);
    expect((await genereren(req(`${staf.period}/genereren`, staffCookie(w.planner), 'POST', {}), ctx(staf.period))).status).toBe(404);
    expect(opgevangen).toHaveLength(0);
  });
});

describe('vooraf invullen (2.22.0)', () => {
  const vooraf = () => db.prepare('SELECT slot_id, person_id FROM dienstrooster_vooraf WHERE period_id = ? ORDER BY slot_id').all(w.period) as Array<{ slot_id: string; person_id: string }>;
  const hand = (slot: string, person: string) =>
    insert('dienstrooster_assignment', { schedule_version_id: w.period, person_id: person, slot_id: slot, bron: 'MANUAL', row_version: 1, aangemaakt_op: now });
  const roosterData = async () => (await (await rooster(req(`${w.period}/rooster`, staffCookie(w.planner)), ctx(w.period))).json()).data;
  const weg = async (body?: unknown) => verwijderen(req(`${w.period}/rooster-verwijderen`, staffCookie(w.planner), 'POST', body), ctx(w.period));

  // A night block zo-di filled in whole for y, an uitloopdienst and one evening of a block wo-vr for x.
  const kies = () => {
    const slots = slotsVan(w.period);
    const blokken = db.prepare('SELECT id, soort, vorm FROM dienstrooster_shift_block WHERE period_id = ? ORDER BY start_datum').all(w.period) as Array<{
      id: string;
      soort: string;
      vorm: string;
    }>;
    const nacht = blokken.find((b) => b.soort === 'NACHT' && b.vorm === 'ZO_DI')!.id;
    const avond = blokken.find((b) => b.soort === 'AVOND' && b.vorm === 'WO_VR' && slotsVan(w.period).filter((s) => s.blok === b.id).length === 3)!.id;
    return {
      nacht,
      avond,
      nachten: slots.filter((s) => s.blok === nacht).map((s) => s.id),
      avondDeel: slots.filter((s) => s.blok === avond)[1].id,
      ud: slots.filter((s) => s.code === 'UD' && s.datum > '2096-05-20')[0].id,
    };
  };

  it('sends what was filled in as vaste diensten, not among the diensten, keeps it and lays it down', async () => {
    expect(periodeStatus().status).toBe('GESLOTEN');
    const k = kies();
    for (const n of k.nachten) hand(n, w.y);
    hand(k.ud, w.x);
    hand(k.avondDeel, w.x);
    const vasteIds = [...k.nachten, k.ud, k.avondDeel];
    expect((await roosterData()).vooraf).toEqual({ aantal: 5, handWeg: 0, terug: [] });

    await klaar(await maak());
    const invoer = opgevangen[0];
    expect(invoer.diensten.map((d: any) => d.id)).not.toEqual(expect.arrayContaining([k.ud]));
    expect(invoer.diensten.filter((d: any) => vasteIds.includes(d.id))).toEqual([]);
    const y = invoer.aios.find((a: any) => a.id === w.y);
    expect(y.vaste_diensten.map((d: any) => [d.id, d.blok_id, d.blok_vorm])).toEqual(k.nachten.map((n) => [n, k.nacht, 'ZO_DI']));
    expect(y.vaste_diensten.every((d: any) => d.punten === 1)).toBe(true);
    const x = invoer.aios.find((a: any) => a.id === w.x);
    expect(x.vaste_diensten.map((d: any) => d.id).sort()).toEqual([k.ud, k.avondDeel].sort());
    // Half a block is no block: the evening filled in and the two left of its block go loose.
    expect(x.vaste_diensten.every((d: any) => d.blok_id === null && d.blok_vorm === null)).toBe(true);
    expect(invoer.diensten.filter((d: any) => slotsVan(w.period).some((s) => s.id === d.id && s.blok === k.avond)).map((d: any) => d.blok_id)).toEqual([null, null]);
    // A mark on a dienst filled in is not sent: the solver would refuse it as a mark on no dienst of its own.
    expect(x.markeringen.some((m: any) => vasteIds.includes(m.dienst_id))).toBe(false);

    expect(periodeStatus().status).toBe('GEGENEREERD');
    const rijen = toewijzingen();
    for (const id of vasteIds) expect(rijen.find((r) => r.slot_id === id)).toMatchObject({ bron: 'MANUAL', person_id: id === k.ud || id === k.avondDeel ? w.x : w.y });
    expect(vooraf().map((v) => v.slot_id).sort()).toEqual([...vasteIds].sort());
  });

  it('made again or removed, the afspraken come back as agreed and what was done by hand after goes', async () => {
    const k = kies();
    // After the roster was made: the uitloopdienst to y, and a dienst more by hand.
    db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE schedule_version_id = ? AND slot_id = ?').run(w.y, w.period, k.ud);
    const extra = slotsVan(w.period).find((s) => s.code === 'UD' && !toewijzingen().some((r) => r.slot_id === s.id))!.id;
    hand(extra, w.x);
    const stand = (await roosterData()).vooraf;
    expect(stand.aantal).toBe(5);
    expect(stand.handWeg).toBe(2);
    expect(stand.terug).toHaveLength(1);

    antwoordVan = (i) => ({ ...gewoon(i), body: { ...(gewoon(i).body as any), toewijzingen: [] } });
    await klaar(await maak());
    expect(toewijzingen().map((r) => [r.slot_id, r.person_id]).sort()).toEqual(vooraf().map((v) => [v.slot_id, v.person_id]).sort());
    expect(opgevangen[0].aios.find((a: any) => a.id === w.x).vaste_diensten.map((d: any) => d.id)).toContain(k.ud);

    hand(extra, w.x);
    expect((await weg()).status).toBe(200);
    expect(periodeStatus().status).toBe('GESLOTEN');
    expect(toewijzingen().map((r) => [r.slot_id, r.person_id]).sort()).toEqual(vooraf().map((v) => [v.slot_id, v.person_id]).sort());
  });

  it('back to open from a made roster keeps the afspraken too', async () => {
    antwoordVan = gewoon;
    await klaar(await maak());
    const res = await heropenen(req(`${w.period}/heropenen`, staffCookie(w.planner), 'POST', {}), ctx(w.period));
    expect(res.status).toBe(200);
    expect(periodeStatus().status).toBe('OPEN');
    expect(toewijzingen()).toHaveLength(5);
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN' WHERE id = ?`).run(w.period);
  });

  it('"Rooster verwijderen" with ook_vooraf: every dienst empty and the afspraken forgotten', async () => {
    await klaar(await maak());
    const fout = await weg({ ook_vooraf: 'ja' });
    expect(fout.status).toBe(400);
    expect(toewijzingen().length).toBeGreaterThan(5);
    expect((await weg({ ook_vooraf: true })).status).toBe(200);
    expect(toewijzingen()).toEqual([]);
    expect(vooraf()).toEqual([]);
    expect((db.prepare('SELECT vooraf_vastgelegd_op AS v FROM dienstrooster_schedule_period WHERE id = ?').get(w.period) as { v: string | null }).v).toBeNull();
  });

  it('a roster made before 2.22.0 has no afspraken: made again, nothing is kept, as before', async () => {
    await klaar(await maak());
    db.prepare('UPDATE dienstrooster_schedule_period SET vooraf_vastgelegd_op = NULL WHERE id = ?').run(w.period);
    hand(kies().ud, w.x);
    antwoordVan = (i) => ({ ...gewoon(i), body: { ...(gewoon(i).body as any), toewijzingen: [] } });
    await klaar(await maak());
    expect(toewijzingen()).toEqual([]);
    expect(opgevangen[0].aios.every((a: any) => a.vaste_diensten.length === 0)).toBe(true);
    expect((await weg()).status).toBe(200);
  });

  /**
   * A dienst filled in vooraf can leave the quarter after the roster was made: the night before a voortgangstoets
   * (lib/aiosVoortgangstoets.ts) or the second night of oudjaar. Its afspraak goes with it, or bringing the afspraken
   * back would write a row for a dienst that is not there, and "Rooster verwijderen", back to open and making it
   * again would all fail until the planner removed the afspraken too.
   */
  it('a dienst filled in vooraf that leaves the quarter takes its afspraak with it', async () => {
    expect(periodeStatus().status).toBe('GESLOTEN');
    const [nacht, ander] = kies().nachten;
    hand(nacht, w.y);
    hand(ander, w.y);
    antwoordVan = gewoon;
    await klaar(await maak());
    expect(vooraf().map((v) => v.slot_id).sort()).toEqual([nacht, ander].sort());
    verwijderSlot(nacht);
    expect(vooraf().map((v) => v.slot_id)).toEqual([ander]);
    await klaar(await maak());
    expect(periodeStatus().status).toBe('GEGENEREERD');
    expect((await weg()).status).toBe(200);
    expect(toewijzingen().map((r) => [r.slot_id, r.person_id])).toEqual([[ander, w.y]]);
  });
});
