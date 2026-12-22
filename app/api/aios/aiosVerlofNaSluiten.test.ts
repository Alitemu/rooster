import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { ensureAiosShiftTypes } from '@/lib/aiosPool';
import { aiosShiftTypes, persistAiosSlots } from '@/lib/aiosSlots';
import { aiosQuarter } from '@/lib/aiosQuarter';
import { aiosPublicatieControle } from '@/lib/aiosPublicatie';
import { laadAiosRooster } from '@/lib/aiosRooster';
import { aiosUitnodigPeriode } from '@/lib/aiosUitnodigen';
import { aiosVerlofNaSluiten, inAiosVerlof } from '@/lib/aiosVerlofNaSluiten';
import { POST as nieuwPatroon } from './deelnemer/[id]/deeltijd/route';
import { DELETE as patroonWeg, PATCH as patroonAnders } from './deelnemer/[id]/deeltijd/[patternId]/route';
import { POST as nieuwVerlof } from './deelnemer/[id]/afwezigheid/route';
import { DELETE as verlofWeg, PATCH as verlofAnders } from './deelnemer/[id]/afwezigheid/[absenceId]/route';
import { POST as sluiten } from './periode/[id]/sluiten/route';
import { POST as heropenen } from './periode/[id]/heropenen/route';
import { PATCH as andereDeadline } from './periode/[id]/deadline/route';
import { POST as lidErbij } from '@/app/api/planner/pool/[id]/members/route';
import { PATCH as lidAnders } from '@/app/api/planner/pool/[id]/members/[membershipId]/route';
import { deleteRowsAfter, insert, now, personCookie, rowidSnapshot, staff, staffCookie, tag } from '../../../tests/fixtures/dienstWorlds';

/**
 * Leave and part-time days of an AIOS against a quarter that no longer takes preferences
 * (lib/aiosVerlofNaSluiten.ts, 2.27.0): the AIOS's side of lib/verlofNaSluiten.test.ts.
 * - whoever saves it hears what that quarter makes of it, with the diensten on those days;
 * - open again or with a later deadline the quarter catches up;
 * - an AIOS added after closing brings theirs along;
 * - before publishing the diensten on leave that came too late are named.
 * A part-time day is its own: the generation reads the pattern itself for the uitloopdienst, so before there is a
 * roster only the evening's "liever niet" is missed.
 *
 * 2097 Q2: Wednesday 3 April to Tuesday 2 July. June has no feestdag; the 3rd is a Monday. Pinksteren is 19 and 20 May.
 */

type Rij = Record<string, unknown>;
type Door = 'zelf' | 'planner';
const Q2 = aiosQuarter(2097, 2);
let snapshot: Map<string, number>;
let perTest: Map<string, number>;
const w = {} as { pool: string; planner: string; x: string; q: string };

beforeAll(() => {
  snapshot = rowidSnapshot();
  w.planner = staff('PLANNER', 'AIOS');
  const ruleset = insert('dienstrooster_ruleset', { naam: `AiosVns-${tag}`, config_json: '{}', aangemaakt_op: now });
  w.pool = insert('dienstrooster_pool', { naam: `AiosVns-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  ensureAiosShiftTypes(db, w.pool);
});
afterAll(() => deleteRowsAfter(snapshot));

beforeEach(() => {
  perTest = rowidSnapshot();
  w.x = insert('dienstrooster_person', { codenaam: `aiosvns-${crypto.randomUUID().slice(0, 6)}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
  insert('dienstrooster_person_access_link', { person_id: w.x, token_hash: `aiosvns-${w.x}`, aangemaakt_op: now });
  w.q = insert('dienstrooster_schedule_period', {
    pool_id: w.pool, naam: `Kwartaal-${tag}`, start_datum: Q2.start_datum, eind_datum: Q2.eind_datum,
    deadline: '2097-02-05T17:00', status: 'OPEN', auto_herinneren: 0, aangemaakt_op: now,
  });
  db.transaction(() => persistAiosSlots(w.q, aiosShiftTypes(w.pool)!, Q2.start_datum, Q2.eind_datum))();
});
afterEach(() => deleteRowsAfter(perTest));

const lid = (van = '2096-01-01', tot = '2098-12-31') =>
  insert('dienstrooster_pool_membership', { person_id: w.x, pool_id: w.pool, deelnamefactor: 1, geldig_vanaf: van, geldig_tot: tot });
const verzoek = (door: Door, method: string, body?: Rij) =>
  new NextRequest('http://localhost/api/x', {
    method,
    headers: { 'content-type': 'application/json', cookie: door === 'planner' ? staffCookie(w.planner) : personCookie(w.x) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const params = <P extends Rij>(waarden: P) => ({ params: Promise.resolve(waarden) }) as never;
const klaar = async (stap: Promise<Response>) => {
  const res = await stap;
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return ((await res.json()) as { data: { id: string; warning?: string } }).data;
};
const verlof = {
  nieuw: (van_datum: string, tot_datum: string, door: Door = 'zelf') =>
    klaar(nieuwVerlof(verzoek(door, 'POST', { van_datum, tot_datum, soort: 'VAKANTIE' }), params({ id: w.x }))),
  anders: (absenceId: string, body: Rij, door: Door = 'zelf') => klaar(verlofAnders(verzoek(door, 'PATCH', body), params({ id: w.x, absenceId }))),
  weg: (absenceId: string, door: Door = 'zelf') => klaar(verlofWeg(verzoek(door, 'DELETE'), params({ id: w.x, absenceId }))),
};
const deeltijd = {
  nieuw: (weekdag: string, door: Door = 'zelf') =>
    klaar(nieuwPatroon(verzoek(door, 'POST', { weekdag, frequentie: 'ELKE_WEEK', geldig_vanaf: '2097-06-01', geldig_tot: '2097-06-30' }), params({ id: w.x }))),
  anders: (patternId: string, body: Rij, door: Door = 'zelf') => klaar(patroonAnders(verzoek(door, 'PATCH', body), params({ id: w.x, patternId }))),
  weg: (patternId: string, door: Door = 'zelf') => klaar(patroonWeg(verzoek(door, 'DELETE'), params({ id: w.x, patternId }))),
};
const stap = {
  sluit: () => klaar(sluiten(verzoek('planner', 'POST', {}), params({ id: w.q }))),
  heropen: () => klaar(heropenen(verzoek('planner', 'POST', {}), params({ id: w.q }))),
  deadline: () => klaar(andereDeadline(verzoek('planner', 'PATCH', { deadline: '2097-02-10T17:00' }), params({ id: w.q }))),
};
const zet = (kolom: 'deadline' | 'verwijderd_op' | 'status', waarde: string | null) =>
  db.prepare(`UPDATE dienstrooster_schedule_period SET ${kolom} = ? WHERE id = ?`).run(waarde, w.q);
/** The marks of leave and part-time days, "05 UD PARTTIME" for the 5th of June. */
const marks = (maand = '06') =>
  (
    db
      .prepare(
        `SELECT substr(s.datum, 9) || ' ' || st.code || ' ' || a.source AS d FROM dienstrooster_availability a
         JOIN dienstrooster_shift_slot s ON s.id = a.slot_id JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
         WHERE s.period_id = ? AND a.person_id = ? AND substr(s.datum, 6, 2) = ? ORDER BY d`
      )
      .all(w.q, w.x, maand) as Array<{ d: string }>
  ).map((r) => r.d);
const verlofDagen = (maand?: string) => [...new Set(marks(maand).filter((d) => d.endsWith('ABSENCE')).map((d) => d.slice(0, 2)))];
const vrijeDagen = () => marks().filter((d) => d.endsWith('UD PARTTIME')).map((d) => d.slice(0, 2));
const dienst = (datum: string, code: string) => {
  const s = db
    .prepare(
      `SELECT s.id FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
       WHERE s.period_id = ? AND s.datum = ? AND st.code = ?`
    )
    .get(w.q, datum, code) as { id: string };
  insert('dienstrooster_assignment', { schedule_version_id: w.q, person_id: w.x, slot_id: s.id, bron: 'SOLVER', row_version: 1, aangemaakt_op: now });
};
const Q = `"Kwartaal-${tag}"`;

describe('what the one who saves it hears', () => {
  it('leave: nothing while the quarter takes preferences, after that what it makes of it and what can be done', async () => {
    lid();
    const eerste = await verlof.nieuw('2097-06-04', '2097-06-05');
    const pinksteren = await verlof.nieuw('2097-05-19', '2097-05-20');
    expect([eerste.warning, pinksteren.warning]).toEqual([undefined, undefined]);
    zet('deadline', '2020-01-01T17:00');
    expect((await verlof.nieuw('2097-06-10', '2097-06-12')).warning).toBe(
      `Let op: voor periode ${Q} is de deadline al verstreken. Daar zijn deze dagen niet geblokkeerd. Overleg met de planner als dat anders moet.`
    );
    expect((await verlof.nieuw('2097-06-20', '2097-06-20', 'planner')).warning).toBe(
      `Let op: voor periode ${Q} is de deadline al verstreken. Daar is deze dag niet geblokkeerd. Kies een latere deadline om dat bij te werken.`
    );
    await stap.sluit();
    expect((await verlof.anders(eerste.id, { notitie: 'Met de trein' })).warning).toBeUndefined();
    expect((await verlof.anders(eerste.id, { van_datum: '2097-06-05', tot_datum: '2097-06-06' }, 'planner')).warning).toBe(
      `Let op: periode ${Q} is al gesloten. Daar blijft het oude verlof bij de voorkeuren staan en zijn de nieuwe dagen niet geblokkeerd. Zet de periode terug naar open om dat bij te werken.`
    );
    // On a feestdag leave is liever niet, and stays that.
    expect((await verlof.weg(pinksteren.id)).warning).toBe(
      `Let op: periode ${Q} is al gesloten. Daar blijft dit verlof bij de voorkeuren staan. Overleg met de planner als dat anders moet.`
    );
    expect([verlofDagen(), verlofDagen('05')]).toEqual([['04', '05'], ['19', '20']]);
  });

  it('a part-time day: only the evening is missed before there is a roster', async () => {
    lid();
    const maandag = await deeltijd.nieuw('MA');
    expect(maandag.warning).toBeUndefined();
    await stap.sluit();
    expect((await deeltijd.nieuw('DO')).warning).toBe(
      `Let op: periode ${Q} is al gesloten. Daar staat de avond van de parttimedag niet op liever niet. Overleg met de planner als dat anders moet.`
    );
    expect((await deeltijd.weg(maandag.id, 'planner')).warning).toBe(
      `Let op: periode ${Q} is al gesloten. Daar blijft de oude parttimedag bij de voorkeuren staan. Zet de periode terug naar open om dat bij te werken.`
    );
    expect(vrijeDagen()).toEqual(['03', '10', '17', '24']);
  });

  it('the diensten on those days: the planner once there is a roster, the AIOS not before it is published', async () => {
    lid();
    await stap.sluit();
    for (const [d, code] of [['2097-06-10', 'AD'], ['2097-06-11', 'UD'], ['2097-06-18', 'UD'], ['2097-06-25', 'AD']] as const) dienst(d, code);
    zet('status', 'GEGENEREERD');
    expect((await verlof.nieuw('2097-06-10', '2097-06-12', 'planner')).warning).toBe(
      `Let op: van periode ${Q} is het rooster al gemaakt. Daar zijn deze dagen niet geblokkeerd. Op die dagen staan 2 diensten van deze AIOS. Geef die met de hand aan een ander.`
    );
    expect((await verlof.nieuw('2097-06-18', '2097-06-18')).warning).toBe(
      `Let op: periode ${Q} is al gesloten. Daar is deze dag niet geblokkeerd. Overleg met de planner als dat anders moet.`
    );
    // A Tuesday and a Tuesday later: the uitloopdiensten of the 11th and the 18th. An evening on a part-time day may be.
    expect((await deeltijd.nieuw('DI', 'planner')).warning).toBe(
      `Let op: van periode ${Q} is het rooster al gemaakt. Op die dagen staan 2 uitloopdiensten van deze AIOS. Geef die met de hand aan een ander.`
    );
    expect((await deeltijd.nieuw('MA')).warning).toBeUndefined();
    zet('status', 'GEPUBLICEERD');
    expect((await verlof.nieuw('2097-06-25', '2097-06-26')).warning).toBe(
      `Let op: het rooster van periode ${Q} is al gepubliceerd. Daar zijn deze dagen niet geblokkeerd. Je hebt op die dagen 1 dienst. Ruil die of overleg met de planner.`
    );
    expect((await verlof.nieuw('2097-06-27', '2097-06-28')).warning).toBeUndefined();
  });

  it('nothing about days that are over, days outside the membership, a draft or a quarter in the prullenbak', async () => {
    const membership = lid();
    await stap.sluit();
    const week = inAiosVerlof({ van_datum: '2097-06-10', tot_datum: '2097-06-12' });
    const op = (dag: string) => aiosVerlofNaSluiten(w.x, 'verlof', null, week, true, new Date(`${dag}T12:00:00`));
    expect(op('2097-03-01')).toBeDefined();
    expect(op('2097-06-12')).toContain('Daar is deze dag niet geblokkeerd.');
    expect([op('2097-06-13'), op('2097-07-04')]).toEqual([undefined, undefined]);
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2097-06-09' WHERE id = ?`).run(membership);
    expect(op('2097-03-01')).toBeUndefined();
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2098-12-31' WHERE id = ?`).run(membership);
    zet('verwijderd_op', now);
    expect(op('2097-03-01')).toBeUndefined();
    zet('verwijderd_op', null);
    zet('status', 'CONCEPT');
    expect(op('2097-03-01')).toBeUndefined();
    // Begun and past its deadline: there is no later deadline to choose.
    zet('status', 'OPEN');
    expect(op('2097-05-01')).toBe(`Let op: voor periode ${Q} is de deadline al verstreken. Daar zijn deze dagen niet geblokkeerd.`);
  });
});

describe('the check before publishing', () => {
  it('names the diensten on leave that came too late, not those blocked in time nor a feestdag', async () => {
    lid();
    await verlof.nieuw('2097-06-24', '2097-06-24');
    await stap.sluit();
    await verlof.nieuw('2097-06-10', '2097-06-12');
    await verlof.nieuw('2097-05-19', '2097-05-20');
    for (const [d, code] of [['2097-05-20', 'DD'], ['2097-06-10', 'AD'], ['2097-06-12', 'AD'], ['2097-06-13', 'UD'], ['2097-06-24', 'UD']] as const) dienst(d, code);
    zet('status', 'GEGENEREERD');
    const { waarschuwingen } = aiosPublicatieControle(laadAiosRooster(aiosUitnodigPeriode(w.q)!));
    const wie = (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(w.x) as { codenaam: string }).codenaam;
    expect(waarschuwingen.filter((r) => r.includes('te laat'))).toEqual([
      `${wie}: ingedeeld tijdens verlof dat te laat is opgegeven (ma 10 jun, wo 12 jun). Bij het genereren telde dat niet mee.`,
    ]);
  });
});

describe('a quarter that takes preferences again', () => {
  async function veranderdTijdens(dicht: () => unknown) {
    lid();
    const weg = await verlof.nieuw('2097-06-04', '2097-06-04');
    const verplaatst = await verlof.nieuw('2097-06-15', '2097-06-16');
    const eruit = await verlof.nieuw('2097-06-28', '2097-06-28');
    const [ma, wo, vr] = [await deeltijd.nieuw('MA'), await deeltijd.nieuw('WO'), await deeltijd.nieuw('VR')];
    const voor = marks();
    await dicht();
    await verlof.weg(weg.id);
    await verlof.anders(verplaatst.id, { van_datum: '2097-06-16', tot_datum: '2097-06-18' });
    await verlof.anders(eruit.id, { van_datum: '2097-09-01', tot_datum: '2097-09-02' });
    await verlof.nieuw('2097-06-22', '2097-06-22');
    await deeltijd.weg(ma.id);
    await deeltijd.anders(vr.id, { geldig_vanaf: '2096-01-01', geldig_tot: '2096-12-31' });
    await deeltijd.anders(wo.id, { weekdag: 'DO' });
    expect(marks()).toEqual(voor);
  }
  const klopt = () => {
    expect(verlofDagen()).toEqual(['16', '17', '18', '22']);
    expect(marks().filter((d) => d.endsWith('PARTTIME'))).toEqual(
      ['06', '13', '20', '27'].flatMap((d) => [`${d} AD PARTTIME`, `${d} UD PARTTIME`])
    );
  };

  it('back to open: the leave and the part-time days as they are now', async () => {
    await veranderdTijdens(stap.sluit);
    await stap.heropen();
    klopt();
  });

  it('with a later deadline: the same', async () => {
    await veranderdTijdens(() => zet('deadline', '2020-01-01T17:00'));
    await stap.deadline();
    klopt();
  });

  it('a day one gave up while another took it on is marked by that other, in whichever order they were entered', async () => {
    lid();
    const eerst = await verlof.nieuw('2097-06-10', '2097-06-12');
    await verlof.nieuw('2097-06-12', '2097-06-14');
    const vroeg = await verlof.nieuw('2097-06-20', '2097-06-21');
    const laat = await verlof.nieuw('2097-06-22', '2097-06-24');
    const [ma, wo, vr] = [await deeltijd.nieuw('MA'), await deeltijd.nieuw('WO'), await deeltijd.nieuw('VR')];
    await stap.sluit();
    await verlof.anders(eerst.id, { tot_datum: '2097-06-11' });
    await verlof.anders(vroeg.id, { tot_datum: '2097-06-22' });
    await verlof.anders(laat.id, { van_datum: '2097-06-23' });
    await deeltijd.anders(vr.id, { weekdag: 'DO' });
    await deeltijd.nieuw('VR');
    // Two that change places: whichever comes first finds its new day still taken by the other.
    await deeltijd.anders(ma.id, { weekdag: 'DI' });
    await deeltijd.anders(wo.id, { weekdag: 'MA' });
    await deeltijd.anders(ma.id, { weekdag: 'WO' });
    await stap.heropen();
    expect(verlofDagen()).toEqual(['10', '11', '12', '13', '14', '20', '21', '22', '23', '24']);
    // Monday, Wednesday, Thursday and Friday outside the leave.
    expect(vrijeDagen()).toEqual(['03', '05', '06', '07', '17', '19', '26', '27', '28']);
  });
});

describe('an AIOS who comes to take part after closing', () => {
  const codenaam = () => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(w.x) as { codenaam: string }).codenaam;
  const LATER = { verlof: ['10', '11', '12'], vrij: ['03', '17', '24'] };
  const nu = () => ({ verlof: verlofDagen(), vrij: vrijeDagen() });
  beforeEach(async () => {
    lid('2090-01-01', '2090-12-31');
    await verlof.nieuw('2097-06-10', '2097-06-12');
    await deeltijd.nieuw('MA');
  });
  const erbij = () =>
    klaar(lidErbij(verzoek('planner', 'POST', { codenaam: codenaam(), geldig_vanaf: '2097-06-01', geldig_tot: '2098-12-31' }), params({ id: w.pool })));

  it.each(['GESLOTEN', 'GEGENEREERD', 'GEPUBLICEERD'])('brings their leave and part-time days along (%s)', async (status) => {
    zet('status', status);
    await erbij();
    expect(nu()).toEqual(LATER);
  });

  it('with wider dates on the new days only, and not in a quarter in the prullenbak', async () => {
    zet('verwijderd_op', now);
    await stap.sluit().catch(() => zet('status', 'GESLOTEN'));
    const membershipId = ((await erbij()) as { id: string }).id;
    expect(nu()).toEqual({ verlof: [], vrij: [] });
    zet('verwijderd_op', null);
    await verlof.nieuw('2097-05-07', '2097-05-08');
    await verlof.nieuw('2097-06-20', '2097-06-20');
    await klaar(lidAnders(verzoek('planner', 'PATCH', { geldig_vanaf: '2097-04-01' }), params({ id: w.pool, membershipId })));
    expect(verlofDagen('05')).toEqual(['07', '08']);
    expect(nu()).toEqual({ verlof: [], vrij: [] });
  });
});
