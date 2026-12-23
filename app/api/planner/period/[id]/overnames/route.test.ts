/** GET and PATCH .../overnames: what the planner is asked, and the choice changed (docs/overname-plan.md). */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { createRosterGenerationJob, failRosterGenerationJob } from '@/lib/rosterGenerationJobs';
import { softDeletePeriod } from '@/lib/periodTrash';
import { boekAfspraken } from '@/lib/overnameBoeking';
import { GET, PATCH } from './route';

let v: Verloop;
let a: string, b: string, periode: string;
beforeEach(async () => {
  v = await startVerloop();
  [a, b] = ['a', 'b'].map((n) => v.lid(n));
  periode = await v.open('2097-03-04', '2097-03-31', { windowWeeks: 0, bandAvond: [10, 11], bandWeekend: [4, 5], bandFeestdag: [0, 1], distributionMode: 'GELIJK' });
  await v.sluit(periode);
  v.solver((vraag) => vraag.slots.map((s, n) => ({ slot_id: s.id, person_id: [a, b][n % 2] })));
  await v.genereer(periode);
  await v.lukt(v.publiceer(periode));
});
afterEach(() => v.stop());

const definitief = () => db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = ? WHERE id = ?').run(new Date().toISOString(), periode);
const dienst = () => v.rooster(periode).find((r) => r.person_id === b && r.teller === 'AVOND')!;
const vraag = async (slot: string, naar: string) => {
  const res = await GET(v.vraag(`planner/period/${periode}/overnames?slot_id=${slot}&naar=${naar}`, 'GET'), v.ctx(periode));
  return { status: res.status, data: (await res.json()).data };
};
const lijst = async () => (await (await GET(v.vraag(`planner/period/${periode}/overnames`, 'GET'), v.ctx(periode))).json()).data;
const kies = async (body: unknown) => {
  const res = await PATCH(v.vraag(`planner/period/${periode}/overnames`, 'PATCH', body), v.ctx(periode));
  return { status: res.status, body: await res.json() };
};

describe('what is asked', () => {
  it('says who had it, also when it is empty, and that it goes back', async () => {
    definitief();
    const slot = dienst().slot_id;
    expect((await vraag(slot, a)).data).toMatchObject({ definitief: true, teller: 'AVOND', van: expect.stringContaining('verloop-b'), naar: expect.stringContaining('verloop-a'), terug: false });
    await v.lukt(v.leeg(periode, dienst()));
    expect((await vraag(slot, a)).data).toMatchObject({ van: expect.stringContaining('verloop-b'), terug: false });
    expect((await vraag(slot, b)).data).toMatchObject({ terug: true });
    await v.lukt(v.handmatig(periode, slot, a, 'OVERLEG'));
    expect((await vraag(slot, b)).data).toMatchObject({ van: expect.stringContaining('verloop-a'), terug: true });
  });

  it('says beforehand what lapses, and that the next roster is made already', async () => {
    definitief();
    const c = v.lid('c');
    const slot = dienst().slot_id;
    expect((await vraag(slot, a)).data).toMatchObject({ vervalt: false, verwerkt_in: null, volgende_gemaakt: false });
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    for (const naar of [b, c]) expect((await vraag(slot, naar)).data).toMatchObject({ terug: naar === b, vervalt: true, verwerkt_in: null });
    const volgende = await v.open('2097-04-01', '2097-04-28');
    boekAfspraken(v.pool, volgende);
    db.prepare("UPDATE dienstrooster_schedule_period SET status = 'GEGENEREERD', naam = 'Lente' WHERE id = ?").run(volgende);
    expect((await vraag(slot, b)).data).toMatchObject({ vervalt: true, verwerkt_in: 'Lente', volgende_gemaakt: true });
  });

  it('a voorlopig roster asks nothing, an unknown dienst or person is not found', async () => {
    expect((await vraag(dienst().slot_id, a)).data.definitief).toBe(false);
    expect((await vraag('bestaat-niet', a)).status).toBe(404);
    expect((await vraag(dienst().slot_id, 'bestaat-niet')).status).toBe(404);
  });
});

describe('another choice', () => {
  beforeEach(async () => {
    definitief();
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
  });

  it('is kept, logged and in the list', async () => {
    const [regel] = (await lijst()).regels;
    const res = await kies({ id: regel.id, slot_id: regel.slot_id, keuze: 'OVERMACHT' });
    expect(res.status).toBe(200);
    expect((await lijst()).regels[0].keuze).toBe('OVERMACHT');
    const log = db.prepare("SELECT oud_json, nieuw_json FROM dienstrooster_audit_log WHERE entiteit = 'overname' AND entiteit_id = ?").all(regel.slot_id) as Array<{ oud_json: string; nieuw_json: string }>;
    expect(log.map((l) => [JSON.parse(l.oud_json).keuze, JSON.parse(l.nieuw_json).keuze])).toEqual([['OVERLEG', 'OVERMACHT']]);
  });

  it('refuses odd input, a voorlopig roster and a period in the prullenbak', async () => {
    const [regel] = (await lijst()).regels;
    const goed = { id: regel.id, slot_id: regel.slot_id, keuze: 'ONDERLING' };
    expect((await kies({ ...goed, keuze: 'TERUG' })).status).toBe(400);
    expect((await kies({ ...goed, id: 5 })).status).toBe(400);
    expect((await kies({ ...goed, id: 'bestaat-niet' })).status).toBe(404);
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(periode);
    expect((await kies(goed)).status).toBe(409);
    definitief();
    softDeletePeriod(periode, v.planner);
    expect((await kies(goed)).status).toBe(409);
  });

  it('waits for a later roster that is being made', async () => {
    const volgende = await v.open('2097-04-01', '2097-04-28');
    // What the generation does as it starts (generate-roster).
    boekAfspraken(v.pool, volgende);
    const job = createRosterGenerationJob(volgende);
    const [regel] = (await lijst()).regels;
    expect(regel.open).toBe(false);
    failRosterGenerationJob(job, 'klaar');
    expect((await lijst()).regels[0].open).toBe(true);
  });
});
