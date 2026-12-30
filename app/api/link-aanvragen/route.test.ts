import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { standSleutel } from '@/db/namenZetten';
import { zetInstelling } from '@/lib/appSettings';
import { clearRateLimit, LINK_PER_DAG } from '@/lib/rateLimit';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload, waitForMails, type SmtpSink } from '@/tests/smtpSink';
import { POST } from './route';

/**
 * The rules:
 * - a request mails the person whose address was typed their own link for the active period, and nobody else;
 * - only the active period: the one invited last. Its text says what the link is good for now (preferences, only
 *   looking, the roster).
 * - the answer never says whether the address is known;
 * - limited per caller.
 */

let sink: SmtpSink;
let viteBase: string | undefined;
beforeAll(async () => {
  sink = await startSmtpSink();
  // Vitest sets BASE_URL to "/" for its own purposes; the links here must
  // come from each period's own basis_url.
  viteBase = process.env.BASE_URL;
  delete process.env.BASE_URL;
});
afterAll(async () => {
  await sink.close();
  if (viteBase !== undefined) process.env.BASE_URL = viteBase;
});

const created = { pools: [] as string[], people: [] as string[], periods: [] as string[], rulesets: [] as string[] };

function createPool(): string {
  const rulesetId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', datetime('now'))`
  ).run(rulesetId);
  created.rulesets.push(rulesetId);
  const poolId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_pool (id, naam, ruleset_id, aangemaakt_op) VALUES (?, 'Pool', ?, datetime('now'))`
  ).run(poolId, rulesetId);
  created.pools.push(poolId);
  return poolId;
}

function createPeriod(
  poolId: string,
  naam: string,
  status: string,
  uitgenodigdOp: string | null,
  opts: { basisUrl?: string | null; deadline?: string } = {}
): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period
       (id, pool_id, naam, start_datum, eind_datum, deadline, status, basis_url, uitgenodigd_op, aangemaakt_op)
     VALUES (?, ?, ?, '2099-01-05', '2099-06-28', ?, ?, ?, ?, datetime('now'))`
  ).run(
    id,
    poolId,
    naam,
    opts.deadline ?? '2098-12-11T17:00',
    status,
    opts.basisUrl === undefined ? 'https://rooster.test' : opts.basisUrl,
    uitgenodigdOp
  );
  created.periods.push(id);
  return id;
}

function createPerson(poolId: string | null): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`
  ).run(id, `LA-${id.slice(0, 8)}`);
  if (poolId) {
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, '2020-01-01', '2100-12-31')`
    ).run(crypto.randomUUID(), id, poolId);
  }
  created.people.push(id);
  return id;
}

function codenaam(id: string): string {
  return (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
}

const adres = (id: string) => (db.prepare('SELECT email FROM dienstrooster_person WHERE id = ?').get(id) as { email: string }).email;
/** Long enough for a mail that is not waited for to have gone. */
const rust = () => new Promise((r) => setTimeout(r, 200));

async function request(email: unknown) {
  const res = await POST(
    new NextRequest('https://rooster.test/api/link-aanvragen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
  );
  return { status: res.status, body: await res.json() };
}

afterEach(() => {
  clearSmtpConfig();
  sink.received.length = 0;
  clearRateLimit('link-aanvraag:unknown');
  clearRateLimit(LINK_PER_DAG.key);
  for (const id of created.periods) {
    db.prepare('DELETE FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(id);
  }
  for (const id of created.pools) {
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE pool_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(id);
  }
  for (const id of created.rulesets) db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(id);
  for (const id of created.people) db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  created.pools = [];
  created.people = [];
  created.periods = [];
  created.rulesets = [];
});

describe('POST /api/link-aanvragen', () => {
  it('mails whoever has this address their own link for the active period, and nobody else', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Eerder uitgenodigd', 'GEPUBLICEERD', '2098-01-01T10:00:00.000Z');
    createPeriod(poolId, 'Najaar 2099', 'OPEN', '2098-06-01T10:00:00.000Z');
    createPeriod(poolId, 'Nog in opbouw', 'CONCEPT', null);
    const deelnemer = createPerson(poolId);
    createPerson(poolId);

    // Whatever the capitals and the spaces around it.
    const res = await request(`  ${adres(deelnemer).toUpperCase()} `);

    expect(res).toEqual({ status: 200, body: { success: true } });
    await waitForMails(sink, 1);
    const lijst = verzendlijstPayload(sink.received[0].raw);
    expect(lijst).toMatchObject({ dienst: 'ACHTERWACHT', soort: 'LINK_AANVRAAG', periode: 'Najaar 2099', aantal: 1 });
    const [eigen] = lijst.berichten;
    expect(eigen.codenaam).toBe(codenaam(deelnemer));
    expect(eigen.html).toContain('<br>');
    expect(eigen.tekst).toContain('Via deze link geef je je voorkeuren voor Najaar 2099 door');
    expect(eigen.tekst).not.toContain('Eerder uitgenodigd');
    expect(eigen.tekst.match(/https:\/\/rooster\.test\/person\/[0-9a-f]{64}/g)).toHaveLength(1);
    // The flow reports back about it like about any mailing.
    expect(lijst.terugmeld_code).toMatch(/^[0-9a-f]{64}$/);
    // 2.32.0: the warning under the link, where to go with a question.
    expect(eigen.tekst).toContain('Deze link is alleen voor jou. Stuur hem niet door.');
    expect(eigen.tekst).toContain('Heb je vragen? Neem dan contact op met de planner');
  });

  it('sends nothing to somebody who does not take part in the active period', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Najaar 2099', 'OPEN', '2098-06-01T10:00:00.000Z');
    const buitenstaander = createPerson(null);
    db.prepare("UPDATE dienstrooster_person SET dienst_type = 'ACHTERWACHT' WHERE id = ?").run(buitenstaander);

    expect(await request(adres(buitenstaander))).toEqual({ status: 200, body: { success: true } });
    await rust();
    expect(sink.received).toHaveLength(0);
  });

  it('says changing is no longer possible once the deadline has passed', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Voorbij deadline', 'OPEN', '2098-06-01T10:00:00.000Z', { deadline: '2020-01-01T17:00' });

    await request(adres(createPerson(poolId)));

    await waitForMails(sink, 1);
    const [{ tekst }] = verzendlijstPayload(sink.received[0].raw).berichten;
    expect(tekst).toContain('De deadline voor Voorbij deadline is verstreken en de periode is gesloten.');
    expect(tekst).toContain('Je kunt je voorkeuren niet meer wijzigen.');
  });

  it('points to the roster once it is published, and to swapping only once it is definitief (2.27.0)', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    const id = createPeriod(poolId, 'Voorjaar', 'GEPUBLICEERD', '2098-06-01T10:00:00.000Z');
    const deelnemer = createPerson(poolId);

    await request(adres(deelnemer));
    await waitForMails(sink, 1);
    db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = ? WHERE id = ?').run('2098-07-01T10:00:00.000Z', id);
    await request(adres(deelnemer));
    await waitForMails(sink, 2);

    const [voorlopig, definitief] = sink.received.map((m) => verzendlijstPayload(m.raw).berichten[0].tekst);
    expect(voorlopig).toContain('Het voorlopige rooster voor Voorjaar staat klaar. Via deze link bekijk je je diensten. Ruilen kan als het rooster definitief is.');
    expect(voorlopig).not.toContain('kun je ruilen');
    expect(definitief).toContain('Het rooster voor Voorjaar is definitief. Via deze link bekijk je je diensten en kun je ruilen.');
  });

  it('sends nothing while no period is active, or no address for links is known', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Open maar niet uitgenodigd', 'OPEN', null);
    const deelnemer = createPerson(poolId);

    expect((await request(adres(deelnemer))).status).toBe(200);
    createPeriod(poolId, 'Zonder adres', 'OPEN', '2098-06-01T10:00:00.000Z', { basisUrl: null });
    expect((await request(adres(deelnemer))).status).toBe(200);
    await rust();
    expect(sink.received).toHaveLength(0);
  });

  it('gives the same answer for any address, and sends nothing for an unknown one', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Najaar 2099', 'OPEN', '2098-06-01T10:00:00.000Z');
    createPerson(poolId);

    const res = await request('onbekend@elders.example');

    expect(res).toEqual({ status: 200, body: { success: true } });
    await rust();
    expect(sink.received).toHaveLength(0);
  });

  it('refuses something that is not an address, without sending', async () => {
    configureSmtp(sink);
    const poolId = createPool();
    createPeriod(poolId, 'Najaar 2099', 'OPEN', '2098-06-01T10:00:00.000Z');
    createPerson(poolId);

    for (const email of ['geen-adres', '', 42, 'a@b']) {
      expect((await request(email)).status).toBe(400);
    }
    expect(sink.received).toHaveLength(0);
  });

  it('limits how often one caller can ask', async () => {
    configureSmtp(sink);

    for (let i = 0; i < 3; i++) expect((await request(`iemand${i}@werk.example`)).status).toBe(200);
    const res = await request('nogmaals@werk.example');

    expect(res.status).toBe(429);
    expect(res.body.error.message).toContain('Te veel pogingen');
    // One caller waits an hour.
    expect(res.body.error.message).toContain('60 minuten');
  });

  it('says so when sending is not set up, or the names are not in yet', async () => {
    configureSmtp(sink);
    zetInstelling(standSleutel('ACHTERWACHT'), null, null);
    try {
      expect((await request('iemand@werk.example')).status).toBe(503);
    } finally {
      zetInstelling(standSleutel('ACHTERWACHT'), 'NAMEN', null);
    }
    clearSmtpConfig();
    const res = await request('iemand@werk.example');

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NOT_CONFIGURED');
  });
});
