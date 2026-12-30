/**
 * A dienst of a definitief roster on the name of somebody who does not take part that day (2.104.0, the user's
 * choice), on the real routes: there is nobody to agree with, so it is an ordinary dienst for whoever takes it.
 * - inside their own range nothing is said about the next period, and nothing is booked;
 * - above it they get one fewer, and what is said beforehand, what the mail says and what is booked are the same;
 * - who left hears nothing about a saldo.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { GET as vraagRoute } from '@/app/api/planner/period/[id]/overnames/route';
import { startVerloop, type Dienst, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { staffCookie } from '@/tests/fixtures/dienstWorlds';
import { overnameLijst, wijzigKeuze } from '@/lib/overnameBoeking';
import { vertrokkenZin } from '@/lib/overnameKeuze';

/** 4 weeks: 20 avonddiensten and 8 weekenddiensten over 4 people. */
const START = '2097-03-04';
const EIND = '2097-03-31';
const REGELS = { windowWeeks: 0, bandAvond: [5, 6], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };
const [START2, EIND2] = ['2097-04-01', '2097-04-28'];

let v: Verloop;
let a: string, b: string, c: string, d: string;
beforeEach(async () => {
  v = await startVerloop();
  [a, b, c, d] = ['a', 'b', 'c', 'd'].map((n) => v.lid(n));
});
afterEach(() => v.stop());

/** Gives the avonddiensten out by these numbers, the rest in turn. */
const verdeel = (avond: number[], rest = [a, b, c, d]) =>
  v.solver((vraag) => {
    const lijst = avond.flatMap((n, i) => Array<string>(n).fill([a, b, c, d][i]));
    let beurt = 0;
    return vraag.slots
      .map((s) => ({ slot_id: s.id, person_id: s.shift_type_name === 'AVOND' ? lijst.shift()! : rest[beurt++ % rest.length] }))
      .filter((r) => r.person_id);
  });
const rooster = async (van: string, tot: string, avond = [5, 5, 5, 5], eerder = false) => {
  const id = await v.open(van, tot, REGELS);
  await maak(id, avond, eerder);
  return id;
};
const maak = async (id: string, avond = [5, 5, 5, 5], eerder = false) => {
  if (v.periode(id).status === 'OPEN') await v.sluit(id);
  if (eerder) await v.bevestigOverloop(id);
  verdeel(avond);
  expect(await v.genereer(id)).toMatchObject({ einde: 'DONE' });
};
const definitief = async (avond?: number[]) => {
  const id = await rooster(START, EIND, avond);
  await v.definitief(id);
  return id;
};
const dienstVan = (id: string, persoon: string, teller = 'AVOND', n = 0): Dienst => v.rooster(id).filter((r) => r.person_id === persoon && r.teller === teller)[n];
const avond = (id: string, persoon: string) => (v.saldo(id, persoon).AVOND as number | undefined) ?? 0;
const data = async (res: Response) => ((await v.lukt(Promise.resolve(res))).json() as Promise<{ data: { afspraak: string | null; bereik_waarschuwing: string | null } }>).then((j) => j.data);


/** b leaves, so their last avonddienst is on the name of somebody who is not there. */
const vertrek = (id: string): Dienst => {
  const laatste = v.rooster(id).filter((r) => r.person_id === b && r.teller === 'AVOND').at(-1)!;
  const dag = (db.prepare('SELECT date(datum, \'-1 day\') AS d FROM dienstrooster_shift_slot WHERE id = ?').get(laatste.slot_id) as { d: string }).d;
  db.prepare('UPDATE dienstrooster_pool_membership SET geldig_tot = ? WHERE person_id = ?').run(dag, b);
  return laatste;
};
const vraag = async (id: string, dienst: Dienst, naar: string) => {
  const res = await vraagRoute(new NextRequest(`https://rooster.test/x?slot_id=${dienst.slot_id}&naar=${naar}`, { headers: { Cookie: staffCookie(v.planner) } }), { params: Promise.resolve({ id }) });
  return (await res.json()).data as { vertrokken: boolean; minder: boolean; volgende_gemaakt: boolean };
};
const berichten = (persoon: string) =>
  (db.prepare("SELECT inhoud FROM dienstrooster_notification WHERE person_id = ? AND type = 'TOEWIJZING'").all(persoon) as Array<{ inhoud: string }>).map((r) => r.inhoud);

describe('a dienst of somebody who left', () => {
  it('inside the range of who takes it: nothing about the next period, whatever choice was sent', async () => {
    // This was b's only one, and their range of the days before leaving is 1 of 2: a warning about b would show.
    const eerste = await definitief([5, 1, 6, 8]);
    const dienst = vertrek(eerste);
    const volgende = await v.open(START2, EIND2, REGELS);
    const voor = avond(volgende, a);
    expect(await vraag(eerste, dienst, a)).toMatchObject({ vertrokken: true, minder: false });
    const antwoord = await data(await v.wijzig(eerste, dienst, a, 'OVERLEG'));
    // Neither an agreement nor a warning that b has too few.
    expect(antwoord).toMatchObject({ afspraak: null, bereik_waarschuwing: null });
    expect(avond(volgende, a)).toBe(voor);
    expect(overnameLijst(eerste)).toMatchObject([{ keuze: 'GEWOON', vertrokken: true }]);
    expect(berichten(a).join()).toContain('Deze dienst staat nu op jouw naam');
    expect(berichten(b).join()).toContain('staat niet meer op jouw naam');
    for (const tekst of [...berichten(a), ...berichten(b)]) expect(tekst).not.toMatch(/periode|minder|extra/);
  });

  it('above it: one fewer, said beforehand, in the mail and in the saldo', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const dienst = vertrek(eerste);
    const volgende = await v.open(START2, EIND2, REGELS);
    const voor = avond(volgende, a);
    expect(await vraag(eerste, dienst, a)).toMatchObject({ vertrokken: true, minder: true, volgende_gemaakt: false });
    await v.lukt(v.wijzig(eerste, dienst, a));
    expect(avond(volgende, a)).toBe(voor - 1);
    expect(berichten(a).join()).toContain('Blijft dat zo, dan krijg je in de volgende periode 1 avonddienst minder.');
    expect(berichten(b).join()).not.toMatch(/periode|extra/);
  });

  it('the same when the dienst was emptied first and is filled in by hand', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const dienst = vertrek(eerste);
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.leeg(eerste, dienst));
    const voor = avond(volgende, a);
    expect(await vraag(eerste, dienst, a)).toMatchObject({ vertrokken: true, minder: true });
    expect(await data(await v.handmatig(eerste, dienst.slot_id, a, 'OVERLEG'))).toMatchObject({ afspraak: null });
    expect(avond(volgende, a)).toBe(voor - 1);
    expect(berichten(a).join()).toContain('Blijft dat zo, dan krijg je in de volgende periode 1 avonddienst minder.');
    expect(berichten(b).join()).not.toMatch(/extra/);
  });

  it('says nothing about a next period whose roster is there already', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const dienst = vertrek(eerste);
    await rooster(START2, EIND2, undefined, true);
    expect(await vraag(eerste, dienst, a)).toMatchObject({ minder: true, volgende_gemaakt: true });
    await v.lukt(v.wijzig(eerste, dienst, a));
    expect(berichten(a).join()).not.toContain('volgende periode');
  });

  it('the list offers no agreement for it afterwards', async () => {
    const eerste = await definitief([5, 5, 5, 5]);
    const dienst = vertrek(eerste);
    await v.lukt(v.wijzig(eerste, dienst, a));
    const [regel] = overnameLijst(eerste);
    expect(wijzigKeuze(eerste, dienst.slot_id, regel.id, 'OVERLEG', v.planner)).toMatchObject({ ok: false, status: 409 });
    expect(overnameLijst(eerste)).toMatchObject([{ keuze: 'GEWOON' }]);
  });

  it('somebody who is still there that day is asked as before', async () => {
    const eerste = await definitief([5, 5, 5, 5]);
    vertrek(eerste);
    const eerder = dienstVan(eerste, b);
    expect(await vraag(eerste, eerder, a)).toMatchObject({ vertrokken: false, minder: false });
    expect((await data(await v.wijzig(eerste, eerder, a, 'OVERLEG'))).afspraak).toContain('1 avonddienst extra');
  });
});

it('says it in words', () => {
  expect(vertrokkenZin('AVOND', 'Anna', 'Bo', false, true)).toBe('Bo doet op die dag niet mee. De dienst telt gewoon mee voor Anna.');
  expect(vertrokkenZin('WEEKEND', 'Anna', 'Bo', true, false)).toContain('krijgt in de volgende periode 1 weekenddienst minder.');
  expect(vertrokkenZin('AVOND', 'Anna', 'Bo', true, true)).toContain('Het rooster van de volgende periode is al gemaakt');
});
