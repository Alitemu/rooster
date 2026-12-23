/**
 * The hard rules of a dienst taken over in a definitief roster (docs/overname-plan.md, 2.30.0), on the real
 * routes: what was agreed is what both get later, exactly once, wherever they were in their range.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { GET as eigenRooster } from '@/app/api/person/[id]/roster/[period-id]/route';
import { insert, now, personCookie } from '@/tests/fixtures/dienstWorlds';
import { startVerloop, type Dienst, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { softDeletePeriod, restorePeriod } from '@/lib/periodTrash';
import { computeMemberTargets } from '@/lib/rosterBands';
import { feestdagAchterstand } from '@/lib/feestdagHistory';
import { runPublicationCheck } from '@/lib/publicationCheck';
import { overnameLijst, wijzigKeuze } from '@/lib/overnameBoeking';
import { AFSPRAKEN, VERSCHIL, saldoZin, type Afspraak, type OvernameKeuze } from '@/lib/overnameKeuze';

/** 4 weeks: 20 avonddiensten and 8 weekenddiensten over 4 people. */
const START = '2097-03-04';
const EIND = '2097-03-31';
const REGELS = { windowWeeks: 0, bandAvond: [5, 6], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };
const [START2, EIND2] = ['2097-04-01', '2097-04-28'];
const [START3, EIND3] = ['2097-04-29', '2097-05-26'];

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
const saldi = (id: string) => [a, b, c, d].map((p) => avond(id, p));
const boekingen = (periode?: string) =>
  db
    .prepare('SELECT person_id, delta, geldt_voor_periode_id AS periode FROM dienstrooster_ledger_entry WHERE overname_id IS NOT NULL AND (? IS NULL OR geldt_voor_periode_id = ?)')
    .all(periode ?? null, periode ?? null) as Array<{ person_id: string; delta: number; periode: string }>;
const data = async (res: Response) => ((await v.lukt(Promise.resolve(res))).json() as Promise<{ data: { afspraak: string | null; bereik_waarschuwing: string | null } }>).then((j) => j.data);

describe('what was agreed is what both get', () => {
  // b gives to a. Where they are in their range decides nothing: before 2.30.0 it decided everything.
  it.each([
    ['both at the lower end', [5, 5, 5, 5]],
    ['a at the top, b at the bottom', [6, 5, 5, 4]],
    ['a at the bottom, b at the top', [5, 6, 5, 4]],
    ['both outside it', [7, 4, 5, 4]],
  ])('%s', async (_naam, verdeling) => {
    const eerste = await definitief(verdeling);
    const volgende = await v.open(START2, EIND2, REGELS);
    const voor = saldi(volgende);
    for (const keuze of AFSPRAKEN) {
      await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, keuze));
      const na = saldi(volgende);
      expect(na.map((n, i) => n - voor[i]), keuze).toEqual([VERSCHIL[keuze].naar, VERSCHIL[keuze].van, 0, 0]);
      await v.lukt(v.ongedaan(eerste));
      expect(saldi(volgende), `${keuze}, undone`).toEqual(voor);
    }
  });

  it('is the same when the next period is only opened later, and generating counts it once', async () => {
    const eerste = await definitief();
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    expect(boekingen()).toEqual([]);
    const volgende = await v.open(START2, EIND2, REGELS);
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
    await maak(volgende, undefined, true);
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
    const gestuurd = v.vragen.at(-1)!.balances;
    expect([gestuurd[a].AVOND, gestuurd[b].AVOND]).toEqual([-1, 1]);
    // Generated again, and once more after the roster was removed: still once.
    await maak(volgende);
    await v.lukt(v.roosterWeg(volgende));
    await maak(volgende);
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
    expect(boekingen()).toHaveLength(2);
  });

  it('an ordinary change is what it was: the dienst counts for who does it now', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'GEWOON'));
    // a is above 5 of 6 now, b under it: the carry-over itself.
    expect([avond(volgende, a), avond(volgende, b)]).toEqual([-1, 1]);
    expect(boekingen()).toEqual([]);
  });

  it('says it in words, with the names', () => {
    expect(saldoZin('OVERLEG', 'AVOND', 'staf01', 'staf12')).toBe('staf01 krijgt later 1 avonddienst minder, staf12 1 avonddienst extra.');
    expect(saldoZin('OVERMACHT', 'WEEKEND', 'staf01', 'staf12')).toBe('staf01 krijgt later 2 weekenddiensten minder. Voor staf12 verandert er niets.');
  });

  it('is said after the change, instead of a warning about the range', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const rij = db.prepare('SELECT * FROM dienstrooster_schedule_period WHERE id = ?').get(eerste) as Parameters<typeof runPublicationCheck>[0];
    const buiten = () => runPublicationCheck(rij).warnings.filter((w) => w.includes('streefbereik'));
    const voor = buiten();
    expect(voor).toHaveLength(1);
    const gezegd = await data(await v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERMACHT', null));
    expect(gezegd.bereik_waarschuwing).toBeNull();
    expect(gezegd.afspraak).toContain('krijgt later 2 avonddiensten minder');
    // The check before publishing sees nobody more outside the range either.
    expect(buiten()).toEqual(voor);
    // Someone else's ordinary change is judged with the numbers of before the takeover too.
    const gewoon = await data(await v.wijzig(eerste, dienstVan(eerste, c), a, 'GEWOON'));
    expect(gewoon.bereik_waarschuwing).toContain('1 avonddienst meer');
    expect(gewoon.afspraak).toBeNull();
  });

  it('the one who took it over reads on their own page that it is settled', async () => {
    const eerste = await definitief();
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    const eigen = async (p: string) => {
      insert('dienstrooster_person_access_link', { person_id: p, token_hash: `overname-${p}`, aangemaakt_op: now });
      const req = new NextRequest(`http://localhost/api/person/${p}/roster/${eerste}`, { headers: { cookie: personCookie(p) } });
      return (await (await v.lukt(eigenRooster(req, { params: Promise.resolve({ id: p, 'period-id': eerste }) }))).json()).data.summary.overnames;
    };
    expect(await eigen(a)).toEqual({ AVOND: '1 overgenomen, het saldo is afgesproken', WEEKEND: null, FEESTDAG: null });
    expect((await eigen(b)).AVOND).toBe('1 afgegeven, het saldo is afgesproken');
    expect((await eigen(c)).AVOND).toBeNull();
  });

  it('an ordinary change still needs a reason, an agreement is one', async () => {
    const eerste = await definitief();
    const dienst = dienstVan(eerste, b);
    expect((await v.wijzig(eerste, dienst, a, 'GEWOON', null)).status).toBe(400);
    expect((await v.wijzig(eerste, dienst, a, undefined, null)).status).toBe(400);
    expect((await v.wijzig(eerste, dienst, a, 'VERZONNEN', null)).status).toBe(400);
    expect((await v.wijzig(eerste, dienst, a, 'ONDERLING', null)).status).toBe(200);
  });
});

describe('only in a definitief roster', () => {
  it('a voorlopig roster makes no agreement, whatever the request says', async () => {
    const eerste = await rooster(START, EIND);
    await v.lukt(v.publiceer(eerste));
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    expect(db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_overname WHERE period_id = ?').get(eerste)).toEqual({ n: 0 });
    expect(overnameLijst(eerste)).toEqual([]);
  });

  it('after withdrawing the agreement stands, and a change then ends it', async () => {
    const eerste = await definitief();
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    await v.lukt(v.trekIn(eerste));
    const [regel] = overnameLijst(eerste);
    expect(regel.vervallen).toBe(false);
    await v.lukt(v.wijzig(eerste, v.rooster(eerste).find((r) => r.slot_id === regel.slot_id)!, c));
    expect(overnameLijst(eerste)[0].vervallen).toBe(true);
  });
});

describe('a dienst that moves on', () => {
  let eerste: string;
  let volgende: string;
  let slot: string;
  const nu = () => v.rooster(eerste).find((r) => r.slot_id === slot)!;
  beforeEach(async () => {
    eerste = await definitief();
    volgende = await v.open(START2, EIND2, REGELS);
    slot = dienstVan(eerste, b).slot_id;
    await v.lukt(v.wijzig(eerste, nu(), a, 'OVERLEG'));
  });

  it('back to who had it: the agreement lapses, also when a choice is sent along', async () => {
    const gezegd = await data(await v.wijzig(eerste, nu(), b, 'OVERLEG'));
    expect(gezegd.afspraak).toBe('De eerdere afspraak over deze dienst is vervallen.');
    expect(saldi(volgende)).toEqual([0, 0, 0, 0]);
  });

  it('on to a third: both agreements stand, and an ordinary change ends them', async () => {
    await v.lukt(v.wijzig(eerste, nu(), c, 'OVERMACHT'));
    expect(saldi(volgende)).toEqual([-1, 1, -2, 0]);
    await v.lukt(v.wijzig(eerste, nu(), d, 'GEWOON'));
    // d has 6 now, still in the range; b has 4 and makes one up.
    expect(saldi(volgende)).toEqual([0, 1, 0, 0]);
  });

  it('emptied it waits, and filling it in asks about who had it', async () => {
    const weg = await data(await v.leeg(eerste, nu()));
    expect(weg.afspraak).toContain('zolang de dienst leeg is');
    expect(boekingen()).toEqual([]);
    await v.lukt(v.handmatig(eerste, slot, c, 'OVERLEG'));
    expect(saldi(volgende)).toEqual([0, 1, -1, 0]);
  });

  it('emptied and given to the same person again: the agreement is back', async () => {
    await v.lukt(v.leeg(eerste, nu()));
    await v.lukt(v.handmatig(eerste, slot, a, 'GEWOON'));
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
  });

  it('a swap after it changes nothing between the two, and a takeover of the swapped dienst is its own', async () => {
    // What an approved swap does (lib/swap): the two diensten change people, no row about a takeover.
    const ander = dienstVan(eerste, c);
    const zet = db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE id = ?');
    zet.run(c, nu().id);
    zet.run(a, ander.id);
    await v.lukt(v.wijzig(eerste, nu(), d, 'OVERLEG'));
    expect(saldi(volgende)).toEqual([-1, 1, 1, -1]);
    await v.lukt(v.wijzig(eerste, nu(), c));
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
  });

  it('an ordinary change of a dienst that was swapped leaves what two others agreed about it', async () => {
    const ander = dienstVan(eerste, c);
    const zet = db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE id = ?');
    zet.run(c, nu().id);
    zet.run(a, ander.id);
    await v.lukt(v.wijzig(eerste, nu(), d, 'GEWOON'));
    expect(saldi(volgende).slice(0, 2)).toEqual([-1, 1]);
  });

  it('the last weeks taken along follow who really does it', async () => {
    const laatste = v.rooster(eerste).filter((r) => r.teller === 'AVOND').at(-1)!;
    const ontvanger = [a, b, c, d].find((p) => p !== laatste.person_id)!;
    db.prepare(`UPDATE dienstrooster_schedule_period SET bevroren_ruleset_json = json_set(bevroren_ruleset_json, '$.windowWeeks', 1) WHERE id = ?`).run(volgende);
    await v.lukt(v.wijzig(eerste, laatste, ontvanger, 'ONDERLING'));
    await maak(volgende, undefined, true);
    expect(v.vragen.at(-1)!.prior_assignments.filter((p) => p.datum === laatste.datum).map((p) => p.person_id)).toEqual([ontvanger]);
  });
});

describe('booked once, in the first period without a roster', () => {
  it('goes to the period after, when the next one has a roster', async () => {
    const eerste = await definitief();
    const tweede = await rooster(START2, EIND2, undefined, true);
    await v.definitief(tweede);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    expect(boekingen()).toEqual([]);
    const derde = await v.open(START3, EIND3, REGELS);
    expect(boekingen(derde)).toHaveLength(2);
    expect(boekingen(tweede)).toEqual([]);
  });

  it('an ordinary change after the next roster was made reaches no saldo, and says so', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, c), d, 'GEWOON'));
    const tweede = await rooster(START2, EIND2, undefined, true);
    await v.definitief(tweede);
    const voor = saldi(tweede);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'GEWOON'));
    const derde = await v.open(START3, EIND3, REGELS);
    expect(saldi(tweede)).toEqual(voor);
    // a has 7 of 5 or 6 in the first, b 4.
    expect([avond(derde, a), avond(derde, b)]).toEqual([0, 0]);
    // The one of before it did count.
    expect(overnameLijst(eerste).map((r) => [r.te_laat, r.naar.includes('-a-')]).sort()).toEqual([[false, false], [true, true]]);
    expect(saldoZin('GEWOON', 'AVOND', 'staf01', 'staf12', true)).toContain('telt deze wijziging daarom niet mee');
    // A feestdagdienst still counts, over the years.
    expect(saldoZin('GEWOON', 'FEESTDAG', 'staf01', 'staf12', true)).toContain('telt gewoon mee');
  });

  it('counted in a roster it can change no more, and it can again when that roster goes', async () => {
    const eerste = await definitief();
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    const regel = () => overnameLijst(eerste)[0];
    const kies = (keuze: OvernameKeuze) => wijzigKeuze(eerste, regel().slot_id, regel().id, keuze, v.planner);
    expect(kies('OVERMACHT')).toMatchObject({ ok: true, was: 'OVERLEG' });
    expect(saldi(volgende)).toEqual([-2, 0, 0, 0]);
    await maak(volgende, undefined, true);
    expect(regel().open).toBe(false);
    expect(kies('ONDERLING')).toMatchObject({ ok: false, status: 409 });
    // Taken back in the roster itself: what the next one was made with stays, and the planner reads that.
    const terug = await data(await v.wijzig(eerste, v.rooster(eerste).find((r) => r.slot_id === regel().slot_id)!, b));
    expect(terug.afspraak).toMatch(/is vervallen, maar het saldo is al verwerkt in het rooster van Verloop .*\. Herstel dat zo nodig met een correctie/);
    expect(regel()).toMatchObject({ vervallen: true, verwerkt_in: expect.stringContaining('Verloop') });
    expect(saldi(volgende)).toEqual([-2, 0, 0, 0]);
    await v.lukt(v.ongedaan(eerste));
    await v.lukt(v.roosterWeg(volgende));
    expect(kies('ONDERLING')).toMatchObject({ ok: true });
    expect(saldi(volgende)).toEqual([0, 0, 0, 0]);
  });

  it('removing a roster by itself puts right what changed meanwhile, and its own agreements go', async () => {
    const eerste = await definitief();
    const volgende = await v.open(START2, EIND2, REGELS);
    const dienst = dienstVan(eerste, b);
    const nu = () => v.rooster(eerste).find((r) => r.slot_id === dienst.slot_id)!;
    await v.lukt(v.wijzig(eerste, dienst, a, 'OVERMACHT'));
    await maak(volgende, undefined, true);
    await v.lukt(v.wijzig(eerste, nu(), b));
    expect(saldi(volgende)).toEqual([-2, 0, 0, 0]);
    await v.lukt(v.roosterWeg(volgende));
    expect(saldi(volgende)).toEqual([0, 0, 0, 0]);

    await v.lukt(v.wijzig(eerste, nu(), a, 'OVERMACHT'));
    expect(saldi(volgende)).toEqual([-2, 0, 0, 0]);
    await v.lukt(v.trekIn(eerste));
    await v.lukt(v.roosterWeg(eerste));
    expect(overnameLijst(eerste)).toEqual([]);
    expect(boekingen()).toEqual([]);
  });

  it('the prullenbak: a period in it neither gives nor holds an agreement', async () => {
    const eerste = await definitief();
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    softDeletePeriod(volgende, v.planner);
    const derde = await v.open(START3, EIND3, REGELS);
    expect(boekingen()).toEqual(expect.arrayContaining([{ person_id: a, delta: -1, periode: derde }]));
    expect(boekingen()).toHaveLength(2);
    restorePeriod(volgende, v.planner);
    expect(boekingen().map((r) => r.periode)).toEqual([volgende, volgende]);
    softDeletePeriod(eerste, v.planner);
    expect(boekingen()).toEqual([]);
  });

  it('a roster that is made again loses its agreements', async () => {
    const eerste = await definitief();
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERLEG'));
    await v.lukt(v.trekIn(eerste));
    await maak(eerste);
    expect(overnameLijst(eerste)).toEqual([]);
    expect(boekingen(volgende)).toEqual([]);
  });

  it('who takes no part in the next period keeps it', async () => {
    const eerste = await definitief();
    db.prepare('UPDATE dienstrooster_pool_membership SET geldig_tot = ? WHERE person_id = ?').run(EIND, a);
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a, 'OVERMACHT'));
    expect(overnameLijst(eerste)[0]).toMatchObject({ wacht: [expect.stringContaining('verloop-a-')] });
    verdeel([0, 7, 7, 6], [b, c, d]);
    await v.sluit(volgende);
    await v.bevestigOverloop(volgende);
    expect(await v.genereer(volgende)).toMatchObject({ einde: 'DONE' });
    await v.definitief(volgende);
    db.prepare("UPDATE dienstrooster_pool_membership SET geldig_tot = '2099-12-31' WHERE person_id = ?").run(a);
    expect(avond(await v.open(START3, EIND3, REGELS), a)).toBe(-2);
  });
});

describe('a change of before 2.30.0', () => {
  it('is in the list and can still get its agreement', async () => {
    const eerste = await definitief();
    const volgende = await v.open(START2, EIND2, REGELS);
    await v.lukt(v.wijzig(eerste, dienstVan(eerste, b), a));
    db.prepare('DELETE FROM dienstrooster_overname WHERE period_id = ?').run(eerste);
    const [regel] = overnameLijst(eerste);
    expect(regel).toMatchObject({ id: null, keuze: 'GEWOON', open: true });
    expect(wijzigKeuze(eerste, regel.slot_id, null, 'OVERLEG', v.planner)).toMatchObject({ ok: true });
    expect(saldi(volgende)).toEqual([-1, 1, 0, 0]);
    expect(overnameLijst(eerste)).toHaveLength(1);
  });
});

describe('feestdagdiensten, over the years', () => {
  it('what was agreed stays, period after period', async () => {
    // Christmas 2097, and a takeover of one of its diensten.
    const id = await v.open('2097-12-09', '2098-01-05', REGELS);
    await v.sluit(id);
    v.solver((vraag) => vraag.slots.map((s, n) => ({ slot_id: s.id, person_id: [a, b, c, d][n % 4] })));
    expect(await v.genereer(id)).toMatchObject({ einde: 'DONE' });
    await v.definitief(id);
    const achter = (op: string) => [a, b, c, d].map((p) => Math.round((feestdagAchterstand(v.pool, op).get(p) ?? 0) * 100) / 100);
    const voor = achter('2098-01-06');
    const dienst = v.rooster(id).find((r) => r.teller === 'FEESTDAG')!;
    const naar = [a, b, c, d].find((p) => p !== dienst.person_id)!;
    await v.lukt(v.wijzig(id, dienst, naar, 'OVERMACHT'));
    const verschil = (op: string) => achter(op).map((n, i) => Math.round((n - voor[i]) * 100) / 100);
    const verwacht = [a, b, c, d].map((p) => (p === naar ? -2 : 0));
    expect(verschil('2098-01-06')).toEqual(verwacht);
    const later = await v.open('2098-01-06', '2098-02-02', REGELS);
    await maak(later, undefined, true);
    await v.definitief(later);
    expect(verschil('2098-02-03').map((n, i) => n - (achter('2098-02-03')[i] - achter('2098-01-06')[i]))).toEqual(verwacht);
  });
});

describe('a series of changes', () => {
  /** Worked out apart from the code: who a dienst counts for, and what was agreed on the way. */
  interface Kaart {
    houder: string | null;
    laatst: string;
    keten: Array<{ van: string; keuze: Afspraak }>;
  }
  const stap = fc.record({
    dienst: fc.nat(2),
    naar: fc.nat(3),
    wat: fc.constantFrom('OVERLEG', 'OVERMACHT', 'ONDERLING', 'OVERLEG', 'GEWOON', 'LEEG', 'ONGEDAAN') as fc.Arbitrary<OvernameKeuze | 'LEEG' | 'ONGEDAAN'>,
  });

  it('comes out at what was agreed, also when one dienst moves several times', async () => {
    const eerste = await definitief([6, 5, 5, 4]);
    const volgende = await v.open(START2, EIND2, REGELS);
    const mensen = [a, b, c, d];
    const slots = [dienstVan(eerste, a), dienstVan(eerste, b), dienstVan(eerste, b, 'AVOND', 1)];
    const doelen = computeMemberTargets(eerste);
    const vast = new Map(mensen.map((p) => [p, v.rooster(eerste).filter((r) => r.teller === 'AVOND' && r.person_id === p && !slots.some((s) => s.slot_id === r.slot_id)).length]));

    await fc.assert(
      fc.asyncProperty(fc.array(stap, { minLength: 2, maxLength: 9 }), async (stappen) => {
        db.exec('BEGIN');
        try {
          let kaarten: Kaart[] = slots.map((s) => ({ houder: s.person_id, laatst: s.person_id, keten: [] }));
          let vorige: Kaart[] | null = null;
          for (const s of stappen) {
            const voor = structuredClone(kaarten);
            const k = kaarten[s.dienst];
            const slot = slots[s.dienst].slot_id;
            const rij = v.rooster(eerste).find((r) => r.slot_id === slot);
            const naar = mensen[s.naar];
            if (s.wat === 'ONGEDAAN') {
              if (!vorige) continue;
              await v.lukt(v.ongedaan(eerste));
              kaarten = vorige;
              vorige = null;
            } else if (s.wat === 'LEEG') {
              if (!rij) continue;
              await v.lukt(v.leeg(eerste, rij));
              k.houder = null;
              vorige = voor;
            } else {
              if (rij?.person_id === naar) continue;
              await v.lukt(rij ? v.wijzig(eerste, rij, naar, s.wat) : v.handmatig(eerste, slot, naar, s.wat));
              const terug = k.keten.findIndex((x) => x.van === naar);
              if (naar === k.laatst) {
                // The same person again: as it was.
              } else if (terug >= 0) k.keten = k.keten.slice(0, terug);
              else if (s.wat === 'GEWOON') k.keten = [];
              else k.keten.push({ van: k.laatst, keuze: s.wat });
              k.houder = naar;
              k.laatst = naar;
              vorige = voor;
            }
            const aantal = new Map(vast);
            const afgesproken = new Map(mensen.map((p) => [p, 0]));
            for (const kaart of kaarten.filter((x) => x.houder !== null)) {
              const teltVoor = kaart.keten[0]?.van ?? kaart.houder!;
              aantal.set(teltVoor, aantal.get(teltVoor)! + 1);
              kaart.keten.forEach((x, i) => {
                const ontvanger = kaart.keten[i + 1]?.van ?? kaart.houder!;
                afgesproken.set(x.van, afgesproken.get(x.van)! + VERSCHIL[x.keuze].van);
                afgesproken.set(ontvanger, afgesproken.get(ontvanger)! + VERSCHIL[x.keuze].naar);
              });
            }
            const verwacht = mensen.map((p) => {
              const { min, max } = doelen.get(p)!.AVOND;
              const n = aantal.get(p)!;
              return (n < min ? min - n : n > max ? max - n : 0) + afgesproken.get(p)!;
            });
            expect(saldi(volgende)).toEqual(verwacht);
          }
        } finally {
          db.exec('ROLLBACK');
        }
      }),
      { numRuns: 40 }
    );
  }, 60_000);
});
