/**
 * Leave and part-time days against a period that no longer takes preferences (lib/verlofNaSluiten.ts, 2.27.0, the
 * audit of 2.26.0). On the real routes, for the achterwacht:
 * - whoever saves, changes or removes it hears what the period makes of it: nothing is blocked or freed there any
 *   more. It was told for a passed deadline only, so leave entered after closing looked as if it counted;
 * - back to open or with a later deadline the period catches up, also on what was removed or moved out of it;
 * - someone added after closing brings their leave and part-time days along. The generation put them on their vacation;
 * - before publishing the diensten on leave or a part-time day that came too late are named. They were not counted.
 *
 * March 2098: the 3rd is a Monday, the 30th a Sunday.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { POST as nieuwVerlof } from '@/app/api/person/[id]/absences/route';
import { DELETE as verlofWeg, PATCH as verlofAnders } from '@/app/api/person/[id]/absences/[absenceId]/route';
import { POST as nieuwPatroon } from '@/app/api/person/[id]/parttime-patterns/route';
import { DELETE as patroonWeg, PATCH as patroonAnders } from '@/app/api/person/[id]/parttime-patterns/[patternId]/route';
import { PATCH as andereDeadline } from '@/app/api/periods/[id]/deadline/route';
import { POST as lidErbij } from '@/app/api/planner/pool/[id]/members/route';
import { DELETE as lidWeg, PATCH as lidAnders } from '@/app/api/planner/pool/[id]/members/[membershipId]/route';
import { POST as lidTerug } from '@/app/api/planner/pool/[id]/members/undo-last/route';
import { insert, now, personCookie, staffCookie } from '@/tests/fixtures/dienstWorlds';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { runPublicationCheck } from './publicationCheck';
import { formatSwapDate } from './swapMailDetails';
import { inVerlof, verlofNaSluiten } from './verlofNaSluiten';

const REGELS = { windowWeeks: 0, bandAvond: [5, 6], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };
type Door = 'zelf' | 'planner';
type Rij = Record<string, unknown>;

let v: Verloop;
let p: string;
let anderen: string[];
beforeEach(async () => {
  v = await startVerloop();
  p = v.lid('p');
  insert('dienstrooster_person_access_link', { person_id: p, token_hash: `verlof-${p}`, aangemaakt_op: now });
  anderen = ['a', 'b', 'c'].map((n) => v.lid(n));
});
afterEach(() => v.stop());

const verzoek = (door: Door, method: string, body?: Rij) =>
  new NextRequest('http://localhost/api/x', {
    method,
    headers: { 'content-type': 'application/json', cookie: door === 'planner' ? staffCookie(v.planner) : personCookie(p) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const params = <P extends Rij>(waarden: P) => ({ params: Promise.resolve(waarden) }) as never;
const klaar = async (stap: Promise<Response>) => ((await (await v.lukt(stap)).json()) as { data: { id: string; warning?: string } }).data;

const verlof = {
  nieuw: (van_datum: string, tot_datum: string, door: Door = 'zelf') =>
    klaar(nieuwVerlof(verzoek(door, 'POST', { van_datum, tot_datum, soort: 'VAKANTIE' }), params({ id: p }))),
  anders: (absenceId: string, body: Rij, door: Door = 'zelf') => klaar(verlofAnders(verzoek(door, 'PATCH', body), params({ id: p, absenceId }))),
  weg: (absenceId: string, door: Door = 'zelf') => klaar(verlofWeg(verzoek(door, 'DELETE'), params({ id: p, absenceId }))),
};
const deeltijd = {
  nieuw: (weekdag: string, door: Door = 'zelf') =>
    klaar(nieuwPatroon(verzoek(door, 'POST', { weekdag, frequentie: 'ELKE_WEEK', geldig_vanaf: '2098-01-01', geldig_tot: '2098-12-31' }), params({ id: p }))),
  anders: (patternId: string, body: Rij, door: Door = 'zelf') => klaar(patroonAnders(verzoek(door, 'PATCH', body), params({ id: p, patternId }))),
  weg: (patternId: string, door: Door = 'zelf') => klaar(patroonWeg(verzoek(door, 'DELETE'), params({ id: p, patternId }))),
};

const maart = () => v.open('2098-03-03', '2098-03-30', REGELS);
const zet = (id: string, kolom: 'deadline' | 'verwijderd_op', waarde: string | null) =>
  db.prepare(`UPDATE dienstrooster_schedule_period SET ${kolom} = ? WHERE id = ?`).run(waarde, id);
const naam = (id: string) => (db.prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?').get(id) as { naam: string }).naam;
/** What keeps someone off a day of March, "05 ABSENCE". */
const dagen = (id: string, persoon = p) =>
  (
    db
      .prepare(
        `SELECT DISTINCT substr(s.datum, 9) || ' ' || CASE WHEN a.fellow_blok = 1 THEN 'FELLOW' ELSE a.source END AS d
         FROM dienstrooster_availability a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         WHERE s.period_id = ? AND a.person_id = ? AND a.blocking_level = 'ABSOLUUT' ORDER BY d`
      )
      .all(id, persoon) as Array<{ d: string }>
  ).map((r) => r.d);
/** A roster with `p` on these days of March and the others on the rest. */
async function roosterMet(id: string, ...dagenVanP: string[]) {
  v.solver((vraag) =>
    vraag.slots.map((s, i) => ({ slot_id: s.id, person_id: dagenVanP.includes(s.datum.slice(8)) ? p : anderen[i % anderen.length] }))
  );
  expect((await v.genereer(id)).einde).toBe('DONE');
}

describe('what the one who saves it hears', () => {
  it('nothing while the period takes preferences; after its deadline and once closed that nothing is blocked there, and what can be done', async () => {
    const id = await maart();
    const eerste = await verlof.nieuw('2098-03-04', '2098-03-05');
    expect(eerste.warning).toBeUndefined();
    zet(id, 'deadline', '2020-01-01T12:00');
    expect((await verlof.nieuw('2098-03-10', '2098-03-12')).warning).toBe(
      `Let op: voor periode "${naam(id)}" is de deadline al verstreken. Daar zijn deze dagen niet geblokkeerd. Overleg met de planner als dat anders moet.`
    );
    expect((await verlof.nieuw('2098-03-20', '2098-03-20', 'planner')).warning).toBe(
      `Let op: voor periode "${naam(id)}" is de deadline al verstreken. Daar is deze dag niet geblokkeerd. Kies een latere deadline om dat bij te werken.`
    );
    await v.sluit(id);
    const gesloten = `Let op: periode "${naam(id)}" is al gesloten.`;
    expect((await verlof.nieuw('2098-03-25', '2098-03-26', 'planner')).warning).toBe(
      `${gesloten} Daar zijn deze dagen niet geblokkeerd. Zet de periode terug naar open om dat bij te werken.`
    );
    // A note says nothing about days. Moved: the old days stay blocked, the new ones are not. Removed: they stay blocked.
    expect((await verlof.anders(eerste.id, { notitie: 'Met de trein' })).warning).toBeUndefined();
    expect((await verlof.anders(eerste.id, { van_datum: '2098-03-05', tot_datum: '2098-03-06' })).warning).toBe(
      `${gesloten} Daar blijven de oude dagen geblokkeerd en zijn de nieuwe dagen dat niet. Overleg met de planner als dat anders moet.`
    );
    expect((await verlof.weg(eerste.id, 'planner')).warning).toBe(
      `${gesloten} Daar blijft deze dag geblokkeerd. Zet de periode terug naar open om dat bij te werken.`
    );
    expect(dagen(id)).toEqual(['04 ABSENCE', '05 ABSENCE']);
  });

  it('the same for a part-time day', async () => {
    const id = await maart();
    const maandag = await deeltijd.nieuw('MA');
    expect(maandag.warning).toBeUndefined();
    await v.sluit(id);
    const gesloten = `Let op: periode "${naam(id)}" is al gesloten.`;
    expect((await deeltijd.nieuw('DO')).warning).toBe(`${gesloten} Daar zijn deze dagen niet geblokkeerd. Overleg met de planner als dat anders moet.`);
    expect((await deeltijd.anders(maandag.id, { weekdag: 'WO' }, 'planner')).warning).toBe(
      `${gesloten} Daar blijven de oude dagen geblokkeerd en zijn de nieuwe dagen dat niet. Zet de periode terug naar open om dat bij te werken.`
    );
    // Fridays they want to work: a part-time day leaves those, open or closed.
    for (const d of v.diensten(id).filter((s) => ['07', '14', '21', '28'].includes(s.datum.slice(8)))) {
      insert('dienstrooster_availability', { person_id: p, slot_id: d.id, blocking_level: 'VOORKEUR', source: 'MANUAL', aangemaakt_op: now });
    }
    expect((await deeltijd.nieuw('VR')).warning).toBeUndefined();
    // Wednesday never got in, so taking it away changes nothing there.
    expect((await deeltijd.weg(maandag.id)).warning).toBeUndefined();
    expect(dagen(id)).toEqual(['03 PARTTIME', '10 PARTTIME', '17 PARTTIME', '24 PARTTIME']);
  });

  it('the diensten on those days: the planner once there is a roster, the staff member not before it is published', async () => {
    const id = await maart();
    await v.sluit(id);
    await roosterMet(id, '11', '12', '17', '25');
    expect((await verlof.nieuw('2098-03-10', '2098-03-12', 'planner')).warning).toBe(
      `Let op: van periode "${naam(id)}" is het rooster al gemaakt. Daar zijn deze dagen niet geblokkeerd. Op die dagen staan 2 diensten van deze persoon. Geef die met de hand aan een ander.`
    );
    expect((await verlof.nieuw('2098-03-17', '2098-03-18')).warning).toBe(
      `Let op: periode "${naam(id)}" is al gesloten. Daar zijn deze dagen niet geblokkeerd. Overleg met de planner als dat anders moet.`
    );
    await v.lukt(v.publiceer(id));
    expect((await verlof.nieuw('2098-03-25', '2098-03-26')).warning).toBe(
      `Let op: het rooster van periode "${naam(id)}" is al gepubliceerd. Daar zijn deze dagen niet geblokkeerd. Je hebt op die dagen 1 dienst. Ruil die of overleg met de planner.`
    );
    // Nobody has to do anything when there is no dienst on it.
    expect((await verlof.nieuw('2098-03-27', '2098-03-28')).warning).toBeUndefined();
  });

  it('nothing about days that are over, days outside the membership, a draft or a period in the prullenbak', async () => {
    const id = await maart();
    await v.sluit(id);
    const week = inVerlof({ van_datum: '2098-03-10', tot_datum: '2098-03-12' });
    const op = (dag: string) => verlofNaSluiten(p, 'verlof', null, week, true, new Date(`${dag}T12:00:00`));
    expect(op('2098-03-02')).toContain('Zet de periode terug naar open');
    // Begun: back to open is no longer possible, a day still to come is still worth a word.
    expect(op('2098-03-12')).toBe(`Let op: periode "${naam(id)}" is al gesloten. Daar is deze dag niet geblokkeerd.`);
    expect([op('2098-03-13'), op('2098-04-02')]).toEqual([undefined, undefined]);
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2098-03-09' WHERE person_id = ?`).run(p);
    expect(op('2098-03-02')).toBeUndefined();
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_tot = '2098-12-31' WHERE person_id = ?`).run(p);
    zet(id, 'verwijderd_op', now);
    expect(op('2098-03-02')).toBeUndefined();
    zet(id, 'verwijderd_op', null);
    expect(op('2098-03-02')).toBeDefined();
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'CONCEPT' WHERE id = ?`).run(id);
    expect(op('2098-03-02')).toBeUndefined();
  });
});

describe('the check before publishing', () => {
  it('names the diensten on leave and part-time days that came too late, not those blocked in time or wanted', async () => {
    const id = await maart();
    await deeltijd.nieuw('MA');
    await v.sluit(id);
    await verlof.nieuw('2098-03-11', '2098-03-12');
    await deeltijd.nieuw('DO');
    // The 20th is a Thursday they would like to work, the 10th a Monday blocked in time, the 14th nothing at all.
    const twintig = v.diensten(id).find((s) => s.datum === '2098-03-20')!.id;
    insert('dienstrooster_availability', { person_id: p, slot_id: twintig, blocking_level: 'VOORKEUR', source: 'MANUAL', aangemaakt_op: now });
    await roosterMet(id, '10', '11', '13', '14', '20');
    const periode = db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(id) as Parameters<typeof runPublicationCheck>[0];
    const wie = (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(p) as { codenaam: string }).codenaam;
    const check = runPublicationCheck(periode);
    expect(check.valid).toBe(true);
    expect(check.warnings.filter((w) => w.includes('te laat'))).toEqual([
      `2 diensten staan op een dag met afwezigheid of deeltijd die te laat is opgegeven (${wie} op ${formatSwapDate('2098-03-11')}, ` +
        `${wie} op ${formatSwapDate('2098-03-13')}). Bij het genereren telde die niet mee. ` +
        `Geef die diensten aan een ander of controleer of dit zo is afgesproken.`,
    ]);
    expect(check.warnings.filter((w) => w.includes('geblokkeerd'))).toHaveLength(1);
  });
});

describe('a period that takes preferences again', () => {
  /** Leave and part-time days, and what became of them while the period took none: removed, moved, shorter, new, out of the period. */
  async function veranderdTijdens(id: string, dicht: () => Promise<unknown> | unknown) {
    const weg = await verlof.nieuw('2098-03-04', '2098-03-04');
    const verplaatst = await verlof.nieuw('2098-03-15', '2098-03-16');
    const eruit = await verlof.nieuw('2098-03-28', '2098-03-28');
    const [ma, wo, vr] = [await deeltijd.nieuw('MA'), await deeltijd.nieuw('WO'), await deeltijd.nieuw('VR')];
    const voor = dagen(id);
    await dicht();
    await verlof.weg(weg.id);
    await verlof.anders(verplaatst.id, { van_datum: '2098-03-16', tot_datum: '2098-03-18' });
    await verlof.anders(eruit.id, { van_datum: '2098-05-01', tot_datum: '2098-05-02' });
    await verlof.nieuw('2098-03-22', '2098-03-22');
    await deeltijd.weg(ma.id);
    await deeltijd.anders(vr.id, { geldig_tot: '2098-02-28' });
    await deeltijd.anders(wo.id, { weekdag: 'DO' });
    // Frozen meanwhile, all of it.
    expect(dagen(id)).toEqual(voor);
  }
  const DAARNA = [
    '06 PARTTIME', '13 PARTTIME', '16 ABSENCE', '17 ABSENCE', '18 ABSENCE', '20 PARTTIME', '22 ABSENCE', '27 PARTTIME',
  ];

  it('back to open: the leave and the part-time days as they are now', async () => {
    const id = await maart();
    await veranderdTijdens(id, () => v.sluit(id));
    await v.lukt(v.heropen(id));
    expect(dagen(id)).toEqual(DAARNA);
  });

  it('with a later deadline: the same', async () => {
    const id = await maart();
    await veranderdTijdens(id, () => zet(id, 'deadline', '2020-01-01T12:00'));
    await v.lukt(andereDeadline(v.vraag(`periods/${id}/deadline`, 'PATCH', { deadline: '2098-01-15T12:00' }), v.ctx(id)));
    expect(dagen(id)).toEqual(DAARNA);
  });

  it('a day one gave up while another took it on is blocked by that other, in whichever order they were entered', async () => {
    const id = await maart();
    const eerst = await verlof.nieuw('2098-03-10', '2098-03-12');
    await verlof.nieuw('2098-03-12', '2098-03-14');
    const vroeg = await verlof.nieuw('2098-03-20', '2098-03-21');
    const laat = await verlof.nieuw('2098-03-22', '2098-03-24');
    // Two weekends that change places. The order the database gives them in is that of their ids, which are random:
    // this pair needs the second round in either order.
    const [dezeWeek, volgendeWeek] = [await verlof.nieuw('2098-03-08', '2098-03-09'), await verlof.nieuw('2098-03-15', '2098-03-16')];
    const [ma, wo, vr] = [await deeltijd.nieuw('MA'), await deeltijd.nieuw('WO'), await deeltijd.nieuw('VR')];
    await v.sluit(id);
    await verlof.anders(dezeWeek.id, { van_datum: '2098-03-15', tot_datum: '2098-03-16' });
    await verlof.anders(volgendeWeek.id, { van_datum: '2098-03-08', tot_datum: '2098-03-09' });
    await verlof.anders(eerst.id, { tot_datum: '2098-03-11' });
    await verlof.anders(vroeg.id, { tot_datum: '2098-03-22' });
    await verlof.anders(laat.id, { van_datum: '2098-03-23' });
    await deeltijd.anders(vr.id, { weekdag: 'DO' });
    await deeltijd.nieuw('VR');
    // Two that change places: whichever comes first finds its new day still taken by the other.
    await deeltijd.anders(ma.id, { weekdag: 'DI' });
    await deeltijd.anders(wo.id, { weekdag: 'MA' });
    await deeltijd.anders(ma.id, { weekdag: 'WO' });
    await v.lukt(v.heropen(id));
    // Monday, Wednesday, Thursday and Friday, and the leave without a hole on the 12th or the 22nd.
    const vrij = ['03', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '19', '20', '21', '22', '23', '24', '26', '27', '28'];
    expect(dagen(id).map((d) => d.slice(0, 2))).toEqual(vrij);
  });

  it('a weekend a fellow gave up for leave that was cancelled is a fellow block again, not a day they released', async () => {
    const id = await maart();
    const vakantie = await verlof.nieuw('2098-03-08', '2098-03-09');
    insert('dienstrooster_period_fellow', { period_id: id, person_id: p, aangemaakt_op: now });
    await v.sluit(id);
    await verlof.weg(vakantie.id);
    await v.lukt(v.heropen(id));
    expect(dagen(id)).toEqual(['08 FELLOW', '09 FELLOW']);
  });
});

describe('while the period is open', () => {
  it('a day one stretch of leave lets go of stays blocked when another covers it, in whichever order they were entered', async () => {
    const id = await maart();
    const eerst = await verlof.nieuw('2098-03-10', '2098-03-12');
    await verlof.nieuw('2098-03-12', '2098-03-14');
    const vroeg = await verlof.nieuw('2098-03-20', '2098-03-21');
    const laat = await verlof.nieuw('2098-03-22', '2098-03-24');
    await verlof.anders(vroeg.id, { tot_datum: '2098-03-22' });
    await verlof.anders(eerst.id, { tot_datum: '2098-03-11' });
    await verlof.anders(laat.id, { van_datum: '2098-03-23' });
    expect(dagen(id).map((d) => d.slice(0, 2))).toEqual(['10', '11', '12', '13', '14', '20', '21', '22', '23', '24']);
  });
});

describe('someone who comes to take part after closing', () => {
  const codenaam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
  const lidmaatschap = (persoon: string) =>
    (db.prepare('SELECT id FROM dienstrooster_pool_membership WHERE person_id = ? AND pool_id = ? ORDER BY geldig_tot DESC').get(persoon, v.pool) as { id: string }).id;
  const wijzigLid = (body: Rij) => v.lukt(lidAnders(verzoek('planner', 'PATCH', body), params({ id: v.pool, membershipId: lidmaatschap(p) })));
  const LATER = ['03 PARTTIME', '10 ABSENCE', '11 ABSENCE', '12 ABSENCE', '17 PARTTIME', '24 PARTTIME'];
  beforeEach(async () => {
    // Took part years ago; the leave and the part-time day are of now.
    db.prepare(`UPDATE dienstrooster_pool_membership SET geldig_vanaf = '2090-01-01', geldig_tot = '2090-12-31' WHERE person_id = ?`).run(p);
    await verlof.nieuw('2098-03-10', '2098-03-12');
    await deeltijd.nieuw('MA');
  });
  const erbij = (vanaf = '2098-01-01') =>
    v.lukt(lidErbij(verzoek('planner', 'POST', { codenaam: codenaam(p), geldig_vanaf: vanaf, geldig_tot: '2098-12-31' }), params({ id: v.pool })));

  it('brings their leave and part-time days along, and the solver knows them', async () => {
    const id = await maart();
    await v.sluit(id);
    expect(dagen(id)).toEqual([]);
    await erbij();
    expect(dagen(id)).toEqual(LATER);
    expect((await v.genereer(id)).einde).toBe('DONE');
    const geblokkeerd = v.vragen.at(-1)!.person_preferences[p].filter((x) => x.blocking_level === 'ABSOLUUT').map((x) => x.slot_id);
    expect(geblokkeerd).toHaveLength(LATER.length);
  });

  it('also in a period past its deadline and one with a roster, but not in one in the prullenbak', async () => {
    const [laat, roosterEr, weg] = [await maart(), await v.open('2098-03-31', '2098-04-27', REGELS), await v.open('2098-04-28', '2098-05-25', REGELS)];
    await verlof.nieuw('2098-04-10', '2098-04-10');
    await verlof.nieuw('2098-05-10', '2098-05-10');
    zet(laat, 'deadline', '2020-01-01T12:00');
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GEPUBLICEERD' WHERE id = ?`).run(roosterEr);
    db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'GESLOTEN', verwijderd_op = ? WHERE id = ?`).run(now, weg);
    await erbij();
    expect(dagen(laat)).toEqual(LATER);
    expect(dagen(roosterEr)).toContain('10 ABSENCE');
    expect(dagen(weg)).toEqual([]);
  });

  it('with wider dates: on the new days only, what was entered late for the days before stays out', async () => {
    const id = await maart();
    await erbij('2098-03-11');
    await v.sluit(id);
    // Entered after closing, for days they already took part on and days they did not.
    await verlof.nieuw('2098-03-04', '2098-03-05');
    await verlof.nieuw('2098-03-20', '2098-03-21');
    expect(dagen(id)).toEqual(LATER);
    await wijzigLid({ geldig_vanaf: '2098-01-01' });
    expect(dagen(id)).toEqual(['03 PARTTIME', '04 ABSENCE', '05 ABSENCE', '10 ABSENCE', '11 ABSENCE', '12 ABSENCE', '17 PARTTIME', '24 PARTTIME']);
    // Shorter gives nothing new.
    await wijzigLid({ geldig_tot: '2098-06-30' });
    expect(dagen(id)).not.toContain('20 ABSENCE');
  });

  it('and so does someone taken out and brought back while it was closed', async () => {
    const id = await maart();
    await erbij();
    await v.sluit(id);
    await verlof.nieuw('2098-03-20', '2098-03-20');
    await v.lukt(lidWeg(verzoek('planner', 'DELETE'), params({ id: v.pool, membershipId: lidmaatschap(p) })));
    await v.lukt(lidTerug(verzoek('planner', 'POST'), params({ id: v.pool })));
    expect(dagen(id)).toEqual([...LATER.slice(0, 5), '20 ABSENCE', '24 PARTTIME']);
  });
});
