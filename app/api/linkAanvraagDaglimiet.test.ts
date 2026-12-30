import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { checkRateLimit, clearRateLimit, LINK_PER_DAG, LINK_PER_PERSOON, recordAttempt } from '@/lib/rateLimit';
import { zetInstelling } from '@/lib/appSettings';
import { startSmtpSink, configureSmtp, clearSmtpConfig, waitForMails, type SmtpSink } from '@/tests/smtpSink';
import { namenWereld, type NamenWereld } from '@/tests/fixtures/namenWereld';
import { POST as achterwacht } from './link-aanvragen/route';
import { POST as aios } from './aios/link-aanvragen/route';

/**
 * "Link kwijt?" has a cap per day, the achterwacht's and the AIOS's routes together (2.25.0, the security audit):
 * every link costs a mail from the one Gmail account the app shares, whose own daily limit the invitations, the
 * reminders and the back-up need too. Only a mail that goes counts (2.101.0): an outsider with made-up addresses
 * keeps nobody from their link, and past a limit the answer stays the same.
 */
let sink: SmtpSink;
let w: NamenWereld;
let x: NamenWereld;
beforeAll(async () => {
  sink = await startSmtpSink();
});
afterAll(async () => {
  await sink.close();
});
beforeEach(() => {
  w = namenWereld('ACHTERWACHT');
  x = namenWereld('AIOS');
  configureSmtp(sink);
  zetInstelling('aios.mail.verzendlijst_aan', 'stroom@example.test', null);
  sink.received.length = 0;
  process.env.TRUST_PROXY_HEADERS = 'true';
});
afterEach(() => {
  delete process.env.TRUST_PROXY_HEADERS;
  w.ruimOp();
  x.ruimOp();
  zetInstelling('aios.mail.verzendlijst_aan', null, null);
  clearSmtpConfig();
  clearRateLimit(LINK_PER_DAG.key);
});

let beller = 0;
/** Each request from a computer of its own, unless one is given. */
const vraag = async (route: typeof achterwacht, email: string, ip = `10.${(++beller >> 16) & 255}.${(beller >> 8) & 255}.${beller & 255}`) => {
  const res = await route(
    new NextRequest('https://rooster.test/api/link-aanvragen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-real-ip': ip },
      body: JSON.stringify({ email }),
    })
  );
  return `${res.status} ${await res.text()}`;
};
const rust = () => new Promise((r) => setTimeout(r, 200));
const GOED = '200 {"success":true}';

describe('the caps on Link kwijt', () => {
  it('stay far below the daily limit of the Gmail account, and last a day', () => {
    expect(LINK_PER_DAG).toMatchObject({ max: 100, windowMs: 24 * 60 * 60 * 1000 });
    expect(LINK_PER_PERSOON).toMatchObject({ max: 5, windowMs: 24 * 60 * 60 * 1000 });
  });

  it('count the mails of both diensten together, and past them the answer says nothing', async () => {
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    x.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    for (let i = 0; i < LINK_PER_DAG.max - 1; i++) recordAttempt(LINK_PER_DAG.key, LINK_PER_DAG.windowMs);
    expect(await vraag(achterwacht, 'anna@ward.test')).toBe(GOED);
    await waitForMails(sink, 1);
    expect(await vraag(aios, 'cas@ward.test')).toBe(GOED);
    expect(await vraag(achterwacht, 'anna@ward.test')).toBe(GOED);
    await rust();
    expect(sink.received).toHaveLength(1);
  });

  it('are not touched by made-up addresses', async () => {
    const a = w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    for (let i = 0; i < LINK_PER_DAG.max + 10; i++) expect(await vraag(i % 2 ? aios : achterwacht, `verzonnen${i}@ward.test`)).toBe(GOED);
    expect(checkRateLimit(LINK_PER_DAG.key, 1).allowed).toBe(true);
    // Five a day for one person, and past that the same answer.
    for (let i = 0; i < LINK_PER_PERSOON.max + 2; i++) expect(await vraag(achterwacht, 'anna@ward.test')).toBe(GOED);
    await waitForMails(sink, LINK_PER_PERSOON.max);
    await rust();
    expect(sink.received).toHaveLength(LINK_PER_PERSOON.max);
    clearRateLimit(LINK_PER_PERSOON.key(a.id));
  });

  it('stop one computer after three in an hour, in both diensten', async () => {
    for (const route of [achterwacht, aios]) {
      for (let i = 0; i < 3; i++) expect(await vraag(route, 'wie@ward.test', '203.0.113.1')).toBe(GOED);
      expect(await vraag(route, 'wie@ward.test', '203.0.113.1')).toMatch(/^429 /);
    }
  });
});
