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
import { WIJZIGING_WACHT_MS } from '@/lib/wijzigingMelding';
import { overnameLijst } from '@/lib/overnameBoeking';
import { PATCH as kiezen } from '@/app/api/planner/period/[id]/overnames/route';

let sink: SmtpSink;
beforeAll(async () => {
  sink = await startSmtpSink();
});
afterAll(() => sink.close());

let v: Verloop;
let a: string, b: string, c: string, periode: string;
beforeEach(async () => {
  v = await startVerloop();
  [a, b, c] = ['a', 'b', 'c'].map((n) => v.lid(n));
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
/** Everything about the changes so far has gone out. */
const verstuurd = () =>
  db.prepare("UPDATE dienstrooster_mail_queue SET melding_json = json_set(melding_json, '$.wachtTot', '2020-01-01T00:00:00.000Z') WHERE period_id = ?").run(periode);
const kies = async (keuze: string) => {
  const [regel] = overnameLijst(periode);
  await v.lukt(kiezen(v.vraag(`planner/period/${periode}/overnames`, 'PATCH', { id: regel.id, slot_id: regel.slot_id, keuze }), v.ctx(periode)));
};
const volgendRooster = async () => {
  const id = await v.open('2097-04-01', '2097-04-28', { windowWeeks: 0, bandAvond: [6, 7], bandWeekend: [2, 3], bandFeestdag: [0, 1], distributionMode: 'GELIJK' });
  await v.sluit(id);
  await v.bevestigOverloop(id);
  expect(await v.genereer(id)).toMatchObject({ einde: 'DONE' });
  return id;
};
const naam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
const straks = () => new Date(Date.now() + WIJZIGING_WACHT_MS + 1000);

describe('a change by hand in a definitief roster', () => {
  it('tells both, each their own side and what was agreed, and nothing of the other or of the reason', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERMACHT', 'geheim'));
    const [bij] = meldingen(a);
    const [af] = meldingen(b);
    expect(bij.inhoud).toContain('Deze dienst staat nu op jouw naam:');
    expect(bij.inhoud).toContain('Je krijgt in een volgende periode 2 avonddiensten minder.');
    expect(af.inhoud).toContain('staat niet meer op jouw naam:');
    expect(af.inhoud).toContain('geen dienst extra of minder');
    expect(bij.inhoud).not.toContain(naam(b));
    expect(af.inhoud).not.toContain(naam(a));
    expect(bij.inhoud + af.inhoud).not.toContain('geheim');
  });

  it('mails them after a quarter of an hour (2.33.0), longer than it can be undone, and is no backlog until then', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'GEWOON'));
    configureSmtp(sink);
    expect(wachtend()).toEqual({ n: 2 });
    expect([queuedMailCount(), mailWachtrijItems().length, mailConfigStatus().wachtrij]).toEqual([0, 0, 0]);
    await flushMailQueue();
    await flushMailQueue(new Date(Date.now() + 14 * 60_000));
    expect(sink.received).toHaveLength(0);
    expect(WIJZIGING_WACHT_MS).toBe(15 * 60_000);
    expect(WIJZIGING_WACHT_MS).toBeGreaterThan(UNDO_VENSTER_MS);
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

  it('another choice says it replaces the one before, and nothing to who gets the same', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    await kies('OVERMACHT');
    expect(meldingen(b)[1].inhoud).toContain('Je krijgt hierdoor later geen dienst extra of minder. Dit komt in plaats van de eerdere afspraak.');
    expect(meldingen(a)[1].inhoud).toContain('2 avonddiensten minder. Dit komt in plaats van de eerdere afspraak.');
    verstuurd();
    await kies('ONDERLING');
    expect(meldingen(a)).toHaveLength(3);
    expect(meldingen(b)).toHaveLength(2);
  });

  it('an agreement that lapses is told to everyone it promised something, also who the dienst has passed', async () => {
    const slot = dienst().slot_id;
    const nu = () => v.rooster(periode).find((r) => r.slot_id === slot)!;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    // On to a third as an ordinary change: b gave it away long ago, and gets nothing extra after all.
    await v.lukt(v.wijzig(periode, nu(), c, 'GEWOON'));
    expect(meldingen(a)[1].inhoud).toContain('De eerdere afspraak over je saldo bij deze dienst is vervallen.');
    expect(meldingen(b)[1].inhoud).toContain('De afspraak over je saldo bij deze dienst is vervallen:');
    expect(meldingen(c)[0].inhoud).not.toContain('afspraak');
    await v.lukt(v.ongedaan(periode));
    expect([a, b, c].map((p) => meldingen(p).length)).toEqual([1, 1, 0]);
    // Back to b: both hear it with the dienst itself.
    await v.lukt(v.wijzig(periode, nu(), b));
    for (const p of [a, b]) expect(meldingen(p)[1].inhoud).toContain('De eerdere afspraak over je saldo bij deze dienst is vervallen.');
  });

  it('what a later roster was made with does not lapse, so nobody is told it does', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    db.prepare("UPDATE dienstrooster_overname SET verrekend_in_periode_id = ? WHERE period_id = ?").run(await volgendRooster(), periode);
    const slot = overnameLijst(periode)[0].slot_id;
    await v.lukt(v.wijzig(periode, v.rooster(periode).find((r) => r.slot_id === slot)!, b));
    for (const p of [a, b]) expect(meldingen(p)[1].inhoud).not.toContain('afspraak');
  });

  it('emptied: who took it over hears that the agreement waits', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    await v.lukt(v.leeg(periode, v.rooster(periode).find((r) => r.slot_id === slot)!));
    expect(meldingen(a)[1].inhoud).toContain('telt niet mee zolang niemand de dienst doet');
    expect(meldingen(b)).toHaveLength(1);
  });

  it('undoing puts back the messages of before it, and leaves none of its own', async () => {
    const slot = dienst().slot_id;
    const nu = () => v.rooster(periode).find((r) => r.slot_id === slot)!;
    const stand = () => db.prepare("SELECT id, melding_json FROM dienstrooster_mail_queue WHERE period_id = ? ORDER BY id").all(periode);
    // Filling in an empty dienst also says something to who had it: that goes with it.
    await v.lukt(v.leeg(periode, dienst()));
    const [leeg, gezegd] = [stand(), meldingen(b)];
    await v.lukt(v.handmatig(periode, slot, a, 'OVERLEG'));
    await v.lukt(v.ongedaan(periode));
    expect([stand(), meldingen(b), meldingen(a)]).toEqual([leeg, gezegd, []]);
    verstuurd();
    await v.lukt(v.handmatig(periode, slot, a, 'OVERLEG'));
    await v.lukt(v.ongedaan(periode));
    expect([meldingen(b), meldingen(a)]).toEqual([gezegd, []]);
    // Passed on within the time and that undone: a still reads what was agreed.
    await v.lukt(v.handmatig(periode, slot, a, 'OVERLEG'));
    const een = [stand(), meldingen(a)];
    await v.lukt(v.wijzig(periode, nu(), c, 'GEWOON'));
    await v.lukt(v.ongedaan(periode));
    expect([stand(), meldingen(a), meldingen(c)]).toEqual([...een, []]);
  });

  it('put back by hand before the mail went: neither hears of it', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    await v.lukt(v.wijzig(periode, v.rooster(periode).find((r) => r.slot_id === slot)!, b));
    expect([meldingen(a), meldingen(b)]).toEqual([[], []]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_mail_queue WHERE period_id = ?').get(periode)).toEqual({ n: 0 });
  });

  it('undoing leaves a message alone that went out in between', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    await v.lukt(v.wijzig(periode, v.rooster(periode).find((r) => r.slot_id === slot)!, c, 'OVERLEG'));
    // The first change's wait is over: b has had the mail.
    db.prepare("DELETE FROM dienstrooster_mail_queue WHERE period_id = ? AND json_extract(melding_json, '$.wijziging.meldingId') IN (SELECT id FROM dienstrooster_notification WHERE person_id = ?)").run(periode, b);
    await v.lukt(v.ongedaan(periode));
    expect([a, b, c].map((p) => meldingen(p).length)).toEqual([1, 1, 0]);
    expect(meldingen(a)[0].inhoud).toContain('1 avonddienst minder');
    expect(db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_mail_queue WHERE period_id = ?').get(periode)).toEqual({ n: 1 });
  });

  it('gone out already, undoing tells the opposite', async () => {
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    await v.lukt(v.ongedaan(periode));
    expect(meldingen(a)[1].inhoud).toContain('staat niet meer op jouw naam');
    expect(meldingen(b)[1].inhoud).toContain('staat nu op jouw naam');
  });

  it('a dienst that leaves someone is told, also while another message about it waits', async () => {
    const slot = dienst().slot_id;
    await v.lukt(v.wijzig(periode, dienst(), a, 'OVERLEG'));
    verstuurd();
    await kies('OVERMACHT');
    await v.lukt(v.leeg(periode, v.rooster(periode).find((r) => r.slot_id === slot)!));
    expect(meldingen(a).at(-1)!.inhoud).toContain('staat niet meer op jouw naam');
  });

  it('a voorlopig roster sends nothing', async () => {
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = NULL WHERE id = ?').run(periode);
    await v.lukt(v.wijzig(periode, dienst(), a));
    expect(wachtend()).toEqual({ n: 0 });
    expect(meldingen(a)).toEqual([]);
  });
});
