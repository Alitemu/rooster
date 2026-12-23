/**
 * The hard rules of the message about a change by hand in a definitief roster (2.30.0): the two people of it
 * hear of it, nobody of the other or of a reason, and nobody of a change that was taken back in time.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/client';
import { startVerloop, type Verloop } from '@/tests/fixtures/achterwachtVerloop';
import { clearSmtpConfig, configureSmtp, startSmtpSink, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';
import { flushMailQueue, mailWachtrijItems, queuedMailCount } from '@/lib/meldingMail';
import { mailConfigStatus } from '@/lib/verzendlijstMail';
import { UNDO_VENSTER_MS } from '@/lib/pendingUndo';
import { overnameLijst } from '@/lib/overnameBoeking';
import { PATCH as kiezen } from '@/app/api/planner/period/[id]/overnames/route';

let sink: SmtpSink;
beforeAll(async () => {
  sink = await startSmtpSink();
});
afterAll(() => sink.close());

let v: Verloop;
let a: string, b: string, periode: string;
beforeEach(async () => {
  v = await startVerloop();
  [a, b] = ['a', 'b'].map((n) => v.lid(n));
  periode = await v.open('2097-03-04', '2097-03-31', { windowWeeks: 0, bandAvond: [10, 11], bandWeekend: [4, 5], bandFeestdag: [0, 1], distributionMode: 'GELIJK' });
  await v.sluit(periode);
  v.solver((vraag) => vraag.slots.map((s, n) => ({ slot_id: s.id, person_id: [a, b][n % 2] })));
  await v.genereer(periode);
  await v.definitief(periode);
  db.prepare('DELETE FROM dienstrooster_notification WHERE periode_id = ?').run(periode);
  sink.received.length = 0;
});
afterEach(async () => {
  clearSmtpConfig();
  await v.stop();
});

const dienst = () => v.rooster(periode).find((r) => r.person_id === b && r.teller === 'AVOND')!;
const meldingen = (persoon: string) =>
  db.prepare('SELECT onderwerp, inhoud FROM dienstrooster_notification WHERE periode_id = ? AND person_id = ? ORDER BY aangemaakt_op').all(periode, persoon) as Array<{
    onderwerp: string;
    inhoud: string;
  }>;
const wachtend = () => db.prepare("SELECT COUNT(*) AS n FROM dienstrooster_mail_queue WHERE period_id = ? AND soort = 'ROOSTER_WIJZIGING'").get(periode);
const naam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
const straks = () => new Date(Date.now() + UNDO_VENSTER_MS + 1000);

describe('a change by hand in a definitief roster', () => {
  it('tells both, each their own side and what was agreed, and nothing of the other or of the reason', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERMACHT', 'geheim'));
    const [bij] = meldingen(a);
    const [af] = meldingen(b);
    expect(bij.inhoud).toContain('Deze dienst staat nu op jouw naam:');
    expect(bij.inhoud).toContain('Je krijgt in een volgende periode 2 avonddiensten minder.');
    expect(af.inhoud).toContain('staat niet meer op jouw naam:');
    expect(af.inhoud).toContain('verandert er niets');
    expect(bij.inhoud).not.toContain(naam(b));
    expect(af.inhoud).not.toContain(naam(a));
    expect(bij.inhoud + af.inhoud).not.toContain('geheim');
  });

  it('mails them once it can no longer be undone, and is no backlog until then', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'GEWOON'));
    configureSmtp(sink);
    expect(wachtend()).toEqual({ n: 2 });
    expect([queuedMailCount(), mailWachtrijItems().length, mailConfigStatus().wachtrij]).toEqual([0, 0, 0]);
    await flushMailQueue();
    expect(sink.received).toHaveLength(0);
    await flushMailQueue(straks());
    const berichten = sink.received.flatMap((m) => verzendlijstPayload(m.raw).berichten);
    expect(berichten.map((x) => [x.soort, x.codenaam]).sort()).toEqual([a, b].map((p) => ['ROOSTER_WIJZIGING', naam(p)]).sort());
    // An ordinary change says nothing about a saldo.
    expect(JSON.stringify(berichten)).not.toContain('volgende periode');
    expect(wachtend()).toEqual({ n: 0 });
  });

  it('undone in time nobody hears of it', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    await v.lukt(v.ongedaan(periode));
    expect(wachtend()).toEqual({ n: 0 });
    expect([...meldingen(a), ...meldingen(b)]).toEqual([]);
  });

  it('changed back after that is a message of its own', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    db.prepare("UPDATE dienstrooster_mail_queue SET melding_json = json_set(melding_json, '$.wachtTot', '2020-01-01T00:00:00.000Z') WHERE period_id = ?").run(periode);
    await v.lukt(v.wijzig(periode, v.rooster(periode).find((r) => r.slot_id === slot)!, b));
    expect(wachtend()).toEqual({ n: 4 });
    expect(meldingen(b)[1].inhoud).toContain('staat nu op jouw naam');
  });

  it('emptied and filled in after: who had it reads the agreement in one message', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.leeg(periode, dienst()));
    await v.lukt(v.handmatig(periode, slot, a, 'OVERLEG'));
    expect(meldingen(b)).toHaveLength(1);
    expect(meldingen(b)[0].inhoud).toContain('staat niet meer op jouw naam');
    expect(meldingen(b)[0].inhoud).toContain('1 avonddienst extra');
  });

  it('another choice later tells both what it is now', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    db.prepare("UPDATE dienstrooster_mail_queue SET melding_json = json_set(melding_json, '$.wachtTot', '2020-01-01T00:00:00.000Z') WHERE period_id = ?").run(periode);
    const [regel] = overnameLijst(periode);
    await v.lukt(kiezen(v.vraag(`planner/period/${periode}/overnames`, 'PATCH', { id: regel.id, slot_id: regel.slot_id, keuze: 'GEWOON' }), v.ctx(periode)));
    expect(meldingen(a)[1].onderwerp).toBe('Afspraak over een overgenomen dienst');
    expect(meldingen(a)[1].inhoud).toContain('Er is geen afspraak meer over je saldo.');
    expect(meldingen(b)).toHaveLength(2);
  });

  it('a voorlopig roster sends nothing', async () => {
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(periode);
    await v.lukt(v.wijzig(periode, dienst(), a));
    expect(wachtend()).toEqual({ n: 0 });
    expect(meldingen(a)).toEqual([]);
  });
});
