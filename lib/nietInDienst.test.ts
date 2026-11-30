import { describe, it, expect, afterAll } from 'vitest';
import fc from 'fast-check';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { combinedMembership, computeCoverageFactor, nietInDienstDagen } from '@/lib/coverageFactor';
import { laadNietInDienst, nietInDienstRanges } from '@/lib/nietInDienst';
import { computeMemberTargets, effectiveHeadcount, loadPeriodMembers } from '@/lib/rosterBands';
import { addDays } from '@/lib/holidays';
import { deleteRowsAfter, insert, now, personCookie, rowidSnapshot, staff, staffCookie, tag } from '@/tests/fixtures/dienstWorlds';
import { POST as voegToe, GET as lijst } from '@/app/api/person/[id]/absences/route';
import { PATCH as wijzig, DELETE as haalWeg } from '@/app/api/person/[id]/absences/[absenceId]/route';
import { GET as voortgang } from '@/app/api/planner/period/[id]/progress/route';

/**
 * Niet in dienst (2.9.0, the planner's wish, lib/nietInDienst.ts): a soort of absence a staff member of the
 * achterwacht enters, whose days come off their dekking as if their membership had a gap there, so their
 * streefbereik shrinks naar rato and the others share the rest. The planner sees it in Status voorkeuren
 * and can remove it.
 *
 * And what it must not change: without a Niet in dienst everything counts as before, and a vacation,
 * congres or overig never touches the dekking.
 */

const VAN = '2097-03-02'; // a Monday
const TOT = '2097-03-29'; // a Sunday: four weeks, 28 days
const dagen = (van: string, tot: string) => {
  const uit: string[] = [];
  for (let d = van; d <= tot; d = addDays(d, 1)) uit.push(d);
  return uit;
};

describe('the days not in service', () => {
  it('are every day of every range within the period, each once', () => {
    expect([...nietInDienstDagen([{ van_datum: '2097-02-20', tot_datum: '2097-03-04' }], VAN, TOT)]).toEqual(['2097-03-02', '2097-03-03', '2097-03-04']);
    // Two ranges over the same days: counted once.
    const dubbel = nietInDienstDagen(
      [
        { van_datum: '2097-03-10', tot_datum: '2097-03-14' },
        { van_datum: '2097-03-12', tot_datum: '2097-03-16' },
      ],
      VAN,
      TOT
    );
    expect(dubbel.size).toBe(7);
    expect(nietInDienstDagen([{ van_datum: '2097-05-01', tot_datum: '2097-05-31' }], VAN, TOT).size).toBe(0);
  });

  it('cross a year boundary and a leap day', () => {
    expect(nietInDienstDagen([{ van_datum: '2096-12-30', tot_datum: '2097-01-02' }], '2096-12-01', '2097-01-31').size).toBe(4);
    expect([...nietInDienstDagen([{ van_datum: '2096-02-28', tot_datum: '2096-03-01' }], '2096-02-01', '2096-03-31')]).toEqual([
      '2096-02-28',
      '2096-02-29',
      '2096-03-01',
    ]);
  });
});

describe('the dekking with days not in service', () => {
  const lid = { geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31', deelnamefactor: 1 };

  it('half the period not in service is half the dekking, as a Geldig vanaf halfway would be', () => {
    const helft = nietInDienstDagen([{ van_datum: VAN, tot_datum: '2097-03-15' }], VAN, TOT);
    expect(combinedMembership([lid], VAN, TOT, helft).dekking).toBe(0.5);
    expect(combinedMembership([lid], VAN, TOT, helft).dekking).toBe(computeCoverageFactor('2097-03-16', '2099-12-31', VAN, TOT));
  });

  it('the whole period not in service is no dekking at all', () => {
    expect(combinedMembership([lid], VAN, TOT, new Set(dagen(VAN, TOT))).dekking).toBe(0);
  });

  it('a day outside the membership is not taken off twice', () => {
    // A member from the 16th on, not in service from the 9th to the 22nd: only the 16th to the 22nd count.
    const later = { ...lid, geldig_vanaf: '2097-03-16' };
    const nid = nietInDienstDagen([{ van_datum: '2097-03-09', tot_datum: '2097-03-22' }], VAN, TOT);
    expect(combinedMembership([later], VAN, TOT, nid).dekking).toBeCloseTo(7 / 28, 12);
  });

  it('without any, every result is exactly what it was (the old call, no fourth argument)', () => {
    const datum = fc.integer({ min: -40, max: 60 }).map((n) => addDays(VAN, n));
    const lidmaatschap = fc
      .record({ a: datum, b: datum, f: fc.constantFrom(null, 0.5, 0.8, 1) })
      .map(({ a, b, f }) => ({ geldig_vanaf: a < b ? a : b, geldig_tot: a < b ? b : a, deelnamefactor: f }));
    fc.assert(
      fc.property(fc.array(lidmaatschap, { minLength: 1, maxLength: 3 }), (lijst) => {
        expect(combinedMembership(lijst, VAN, TOT, new Set())).toEqual(combinedMembership(lijst, VAN, TOT));
      })
    );
  });

  it('only ever lowers the dekking, by exactly the days within the membership, and keeps it between 0 and 1', () => {
    const dag = fc.integer({ min: 0, max: 27 }).map((n) => addDays(VAN, n));
    fc.assert(
      fc.property(fc.array(fc.tuple(dag, dag), { maxLength: 4 }), fc.integer({ min: 0, max: 27 }), (ranges, startNa) => {
        const m = { ...lid, geldig_vanaf: addDays(VAN, startNa) };
        const nid = nietInDienstDagen(
          ranges.map(([a, b]) => ({ van_datum: a < b ? a : b, tot_datum: a < b ? b : a })),
          VAN,
          TOT
        );
        const zonder = combinedMembership([m], VAN, TOT).dekking;
        const met = combinedMembership([m], VAN, TOT, nid).dekking;
        const binnen = [...nid].filter((d) => d >= m.geldig_vanaf).length;
        expect(met).toBeLessThanOrEqual(zonder);
        expect(met).toBeGreaterThanOrEqual(0);
        expect(met).toBeCloseTo(zonder - binnen / 28, 12);
      })
    );
  });

  it('leaves the deelnamefactor of one membership as it is: the part-time days are another matter', () => {
    const nid = nietInDienstDagen([{ van_datum: VAN, tot_datum: '2097-03-08' }], VAN, TOT);
    expect(combinedMembership([{ ...lid, deelnamefactor: 0.8 }], VAN, TOT, nid).deelnamefactor).toBe(0.8);
  });
});

describe('in the database, the routes and Status voorkeuren', () => {
  const snapshot = rowidSnapshot();
  afterAll(() => deleteRowsAfter(snapshot));

  const ruleset = insert('dienstrooster_ruleset', { naam: `Nid-${tag}`, config_json: '{}', aangemaakt_op: now });
  const pool = insert('dienstrooster_pool', { naam: `Nid-${tag}`, type: 'ACHTERWACHT', ruleset_id: ruleset, aangemaakt_op: now });
  const avond = insert('dienstrooster_shift_type', { pool_id: pool, naam: 'Avond', teller: 'AVOND' });
  const periode = insert('dienstrooster_schedule_period', {
    pool_id: pool,
    naam: `Nid-${tag}`,
    start_datum: VAN,
    eind_datum: TOT,
    deadline: '2097-02-20T17:00',
    status: 'OPEN',
    auto_herinneren: 0,
    bevroren_ruleset_json: JSON.stringify({ windowWeeks: 0, distributionMode: 'GELIJK' }),
    aangemaakt_op: now,
  });
  for (const datum of dagen(VAN, TOT)) {
    insert('dienstrooster_shift_slot', { period_id: periode, shift_type_id: avond, datum, iso_jaar: 2097, iso_week: 10, is_feestdag: 0, benodigd_aantal_personen: 1 });
  }
  const persoon = (n: string) => {
    const id = insert('dienstrooster_person', { codenaam: `nid-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: id, pool_id: pool, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
    // A working link: what a participant's session rests on.
    insert('dienstrooster_person_access_link', { person_id: id, token_hash: crypto.randomBytes(32).toString('hex'), geldt_voor_periode_id: periode, aangemaakt_op: now });
    return id;
  };
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(persoon);
  const planner = staff('PLANNER', 'ACHTERWACHT');

  const verzoek = (url: string, method: string, cookie: string, body?: unknown) =>
    new NextRequest(`http://localhost${url}`, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const toevoegen = async (wie: string, body: Record<string, unknown>, cookie = personCookie(wie)) => {
    const res = await voegToe(verzoek(`/api/person/${wie}/absences`, 'POST', cookie, body), { params: Promise.resolve({ id: wie }) });
    return { status: res.status, body: (await res.json()) as { data?: { id: string }; error?: { code: string } } };
  };
  const dekking = (wie: string) => loadPeriodMembers({ id: periode, pool_id: pool, start_datum: VAN, eind_datum: TOT }).find((m) => m.id === wie)?.dekking;
  const geblokkeerd = (wie: string) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM dienstrooster_availability av JOIN dienstrooster_shift_slot s ON s.id = av.slot_id
           WHERE av.person_id = ? AND s.period_id = ? AND av.blocking_level = 'ABSOLUUT' AND av.source = 'ABSENCE'`
        )
        .get(wie, periode) as { n: number }
    ).n;

  it('before anything is entered, everyone counts for the whole period', () => {
    expect([a, b, c, d].map(dekking)).toEqual([1, 1, 1, 1]);
  });

  it('a vacation, congres or overig blocks the days and leaves the dekking alone (as it always did)', async () => {
    const soorten = ['VAKANTIE', 'CONGRES', 'OVERIG'];
    for (const [i, soort] of soorten.entries()) {
      const r = await toevoegen(b, { van_datum: addDays(VAN, i * 7), tot_datum: addDays(VAN, i * 7 + 6), soort });
      expect(r.status, soort).toBe(201);
    }
    expect(geblokkeerd(b)).toBe(21);
    expect(dekking(b)).toBe(1);
    expect(laadNietInDienst([b], VAN, TOT).size).toBe(0);
  });

  it('the staff member enters Niet in dienst: the days are blocked and come off their dekking', async () => {
    const r = await toevoegen(a, { van_datum: VAN, tot_datum: '2097-03-15', soort: 'NIET_IN_DIENST' });
    expect(r.status).toBe(201);
    expect(geblokkeerd(a)).toBe(14);
    expect(dekking(a)).toBe(0.5);
    // Nobody else's.
    expect([b, c, d].map(dekking)).toEqual([1, 1, 1]);
  });

  it('their streefbereik shrinks naar rato and the others share what they do not do', () => {
    const leden = loadPeriodMembers({ id: periode, pool_id: pool, start_datum: VAN, eind_datum: TOT });
    expect(effectiveHeadcount(leden, 'GELIJK')).toBe(3.5);
    const doel = computeMemberTargets(periode);
    // 28 evenings over 3,5: 8 for someone the whole period, half that for a.
    expect(doel.get(a)?.AVOND.basis).toEqual([4, 5]);
    for (const wie of [b, c, d]) expect(doel.get(wie)?.AVOND.basis?.[0], wie).toBe(8);
  });

  it('a range outside the period changes nothing for it', async () => {
    expect((await toevoegen(c, { van_datum: '2097-06-01', tot_datum: '2097-06-30', soort: 'NIET_IN_DIENST' })).status).toBe(201);
    expect(dekking(c)).toBe(1);
    expect(nietInDienstRanges([c], VAN, TOT)).toEqual([]);
  });

  it('a vacation can be changed into Niet in dienst, and back', async () => {
    const id = (await toevoegen(d, { van_datum: '2097-03-23', tot_datum: '2097-03-29', soort: 'VAKANTIE' })).body.data!.id;
    const patch = (soort: string) => wijzig(verzoek(`/api/person/${d}/absences/${id}`, 'PATCH', personCookie(d), { soort }), { params: Promise.resolve({ id: d, absenceId: id }) });
    expect((await patch('NIET_IN_DIENST')).status).toBe(200);
    expect(dekking(d)).toBe(0.75);
    expect((await patch('VAKANTIE')).status).toBe(200);
    expect(dekking(d)).toBe(1);
    expect(geblokkeerd(d)).toBe(7);
  });

  it("onderwijs stays the AIOS's: the achterwacht's route refuses it, as it did", async () => {
    const r = await toevoegen(c, { van_datum: VAN, tot_datum: VAN, soort: 'ONDERWIJS' });
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe('INVALID_SOORT');
  });

  it('the staff member sees it in their own list under its soort', async () => {
    const res = await lijst(verzoek(`/api/person/${a}/absences?period_id=${periode}`, 'GET', personCookie(a)), { params: Promise.resolve({ id: a }) });
    const data = ((await res.json()) as { data: Array<{ soort: string; van_datum: string }> }).data;
    expect(data.map((x) => x.soort)).toEqual(['NIET_IN_DIENST']);
  });

  it('Status voorkeuren gives the planner every Niet in dienst in the period, per person, and nothing else', async () => {
    const res = await voortgang(verzoek(`/api/planner/period/${periode}/progress`, 'GET', staffCookie(planner)), { params: Promise.resolve({ id: periode }) });
    expect(res.status).toBe(200);
    const rijen = ((await res.json()) as { data: Array<{ person_id: string; niet_in_dienst: Array<{ van_datum: string; tot_datum: string }> }> }).data;
    const van = (wie: string) => rijen.find((r) => r.person_id === wie)?.niet_in_dienst;
    expect(van(a)).toEqual([expect.objectContaining({ van_datum: VAN, tot_datum: '2097-03-15' })]);
    // b's vacation, c's range outside the period: not shown as Niet in dienst.
    expect(van(b)).toEqual([]);
    expect(van(c)).toEqual([]);
  });

  it('the planner removes it: the dekking is whole again, and the log says what went', async () => {
    const [r] = nietInDienstRanges([a], VAN, TOT);
    const res = await haalWeg(verzoek(`/api/person/${a}/absences/${r.id}`, 'DELETE', staffCookie(planner)), { params: Promise.resolve({ id: a, absenceId: r.id }) });
    expect(res.status).toBe(200);
    expect(dekking(a)).toBe(1);
    // Removed while the period is open: the days are open again too.
    expect(geblokkeerd(a)).toBe(0);
    const log = db
      .prepare(`SELECT nieuw_json FROM dienstrooster_audit_log WHERE actor_id = ? AND entiteit_id = ? ORDER BY rowid DESC LIMIT 1`)
      .get(planner, a) as { nieuw_json: string } | undefined;
    expect(log?.nieuw_json).toContain('niet in dienst weggehaald door planner');
  });

  it('a planner of the AIOS cannot remove it', async () => {
    const id = (await toevoegen(a, { van_datum: VAN, tot_datum: VAN, soort: 'NIET_IN_DIENST' })).body.data!.id;
    const aiosPlanner = staff('PLANNER', 'AIOS');
    const res = await haalWeg(verzoek(`/api/person/${a}/absences/${id}`, 'DELETE', staffCookie(aiosPlanner)), { params: Promise.resolve({ id: a, absenceId: id }) });
    expect(res.status).toBeGreaterThanOrEqual(403);
    expect(nietInDienstRanges([a], VAN, TOT)).toHaveLength(1);
  });

  describe('only while the period takes preferences (the planner\'s choice)', () => {
    const zetStatus = (status: string, deadline = '2097-02-20T17:00') =>
      db.prepare('UPDATE dienstrooster_schedule_period SET status = ?, deadline = ? WHERE id = ?').run(status, deadline, periode);
    afterAll(() => zetStatus('OPEN'));

    it('past the deadline or with a roster, the staff member cannot enter it; a vacation still goes, as always', async () => {
      for (const [status, deadline] of [
        ['OPEN', '2020-01-01T17:00'],
        ['GESLOTEN', '2097-02-20T17:00'],
        ['GEGENEREERD', '2097-02-20T17:00'],
        ['GEPUBLICEERD', '2097-02-20T17:00'],
      ]) {
        zetStatus(status, deadline);
        const r = await toevoegen(c, { van_datum: '2097-03-10', tot_datum: '2097-03-11', soort: 'NIET_IN_DIENST' });
        expect(r.status, status).toBe(409);
        expect(r.body.error?.code).toBe('NIET_IN_DIENST_DICHT');
        // The planner on their behalf neither: Geldig vanaf and Geldig tot are theirs for that.
        expect((await toevoegen(c, { van_datum: '2097-03-10', tot_datum: '2097-03-11', soort: 'NIET_IN_DIENST' }, staffCookie(planner))).status).toBe(409);
      }
      expect((await toevoegen(c, { van_datum: '2097-03-10', tot_datum: '2097-03-11', soort: 'VAKANTIE' })).status).toBe(201);
      expect(dekking(c)).toBe(1);
    });

    it('a range that only touches another time, outside the closed period, still goes', async () => {
      zetStatus('GEGENEREERD');
      expect((await toevoegen(c, { van_datum: '2097-07-01', tot_datum: '2097-07-31', soort: 'NIET_IN_DIENST' })).status).toBe(201);
    });

    it('the staff member cannot change or take it back once closed; the planner can take it back', async () => {
      zetStatus('OPEN');
      const id = (await toevoegen(d, { van_datum: '2097-03-16', tot_datum: '2097-03-17', soort: 'NIET_IN_DIENST' })).body.data!.id;
      zetStatus('GEGENEREERD');
      const patch = (body: Record<string, unknown>) =>
        wijzig(verzoek(`/api/person/${d}/absences/${id}`, 'PATCH', personCookie(d), body), { params: Promise.resolve({ id: d, absenceId: id }) });
      expect((await patch({ tot_datum: '2097-03-20' })).status).toBe(409);
      expect((await patch({ soort: 'VAKANTIE' })).status).toBe(409);
      // A note changes no day: that goes.
      expect((await patch({ notitie: 'detachering' })).status).toBe(200);
      const weg = (cookie: string) => haalWeg(verzoek(`/api/person/${d}/absences/${id}`, 'DELETE', cookie), { params: Promise.resolve({ id: d, absenceId: id }) });
      expect((await weg(personCookie(d))).status).toBe(409);
      expect(nietInDienstRanges([d], VAN, TOT)).toHaveLength(1);
      expect((await weg(staffCookie(planner))).status).toBe(200);
      expect(nietInDienstRanges([d], VAN, TOT)).toHaveLength(0);
    });

    it('a vacation into Niet in dienst is refused once closed too, and a vacation changes as it always did', async () => {
      zetStatus('OPEN');
      const id = (await toevoegen(d, { van_datum: '2097-03-18', tot_datum: '2097-03-18', soort: 'VAKANTIE' })).body.data!.id;
      zetStatus('OPEN', '2020-01-01T17:00');
      const patch = (body: Record<string, unknown>) =>
        wijzig(verzoek(`/api/person/${d}/absences/${id}`, 'PATCH', personCookie(d), body), { params: Promise.resolve({ id: d, absenceId: id }) });
      expect((await patch({ soort: 'NIET_IN_DIENST' })).status).toBe(409);
      expect((await patch({ tot_datum: '2097-03-19' })).status).toBe(200);
    });
  });
});
