import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { saveContactPlanner } from '@/lib/appSettings';
import { checkRateLimit, clearRateLimit, LINK_AANVRAAG_PER_DAG, LINK_NAMEN_PER_DAG, LINK_PER_PERSOON, recordAttempt } from '@/lib/rateLimit';
import { bijlageVan, ontsleutelMetScript } from '@/tests/officeScript';
import { startImapSink, stroomMail, type ImapSink } from '@/tests/imapSink';
import { clearSmtpConfig, configureSmtp, startSmtpSink, waitForMails, type SmtpSink } from '@/tests/smtpSink';
import { namenWereld, persoonRij, type NamenWereld } from '@/tests/fixtures/namenWereld';
import { bewaarAiosContactAdres, bewaarAiosStroomAdres } from '@/lib/aiosMail';
import { staff, staffCookie } from '@/tests/fixtures/dienstWorlds';
import { GET as standGet, POST as stap } from './route';
import { GET as namenGet, PUT as namenPut } from '../../planner/namen/route';
import { POST as voegToe } from '../../planner/pool/[id]/members/route';
import { POST as reeks } from '../../planner/pool/[id]/members/reeks/route';
import { GET as pools } from '../../planner/pools/route';
import { POST as linkAanvragen } from '../../link-aanvragen/route';
import { POST as aiosLinkAanvragen } from '../../aios/link-aanvragen/route';

/**
 * The rules (2.99.0): a dienst switches to names only with everything in place and only by the beheerder; the key
 * is the beheerder's alone and never in the logboek; and once switched, people are added by name, and "Link
 * kwijt?" answers a known address with one mail to that person and an unknown one with none, saying the same.
 */
let smtp: SmtpSink;
let imap: ImapSink;
let w: NamenWereld;
let x: NamenWereld;
let beheer: string;
let planner: string;
let plannerAios: string;
let viteBase: string | undefined;

beforeAll(async () => {
  smtp = await startSmtpSink();
  imap = await startImapSink();
  beheer = staff('ADMIN', 'ACHTERWACHT');
  planner = staff('PLANNER', 'ACHTERWACHT');
  plannerAios = staff('PLANNER', 'AIOS');
  viteBase = process.env.BASE_URL;
  delete process.env.BASE_URL;
});
afterAll(async () => {
  await smtp.close();
  await imap.close();
  if (viteBase !== undefined) process.env.BASE_URL = viteBase;
  for (const id of [beheer, planner, plannerAios]) {
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  }
});
beforeEach(() => {
  configureSmtp(smtp);
  smtp.received.length = 0;
  imap.inbox = [];
  w = namenWereld('ACHTERWACHT');
  x = namenWereld('AIOS');
  saveContactPlanner('planner@ward.test', beheer);
  bewaarAiosStroomAdres('stroom@example.test', beheer);
  bewaarAiosContactAdres('planner-aios@ward.test', beheer);
});
afterEach(() => {
  clearSmtpConfig();
  saveContactPlanner('', beheer);
  bewaarAiosStroomAdres('', beheer);
  bewaarAiosContactAdres('', beheer);
  w.ruimOp();
  x.ruimOp();
  for (const k of ['link-aanvraag:alle', 'aios-link-aanvraag:alle', LINK_AANVRAAG_PER_DAG.key, LINK_NAMEN_PER_DAG.key]) clearRateLimit(k);
});

const verzoek = (wie: string | null, method: string, pad: string, body?: unknown, ip = '10.0.0.1') =>
  new NextRequest(`http://localhost${pad}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...(wie ? { Cookie: staffCookie(wie) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const doe = async (actie: string, extra: object = {}, wie = beheer, dienst = 'ACHTERWACHT') => {
  const res = await stap(verzoek(wie, 'POST', '/api/admin/stroom', { dienst, actie, ...extra }));
  return { status: res.status, ...(await res.json()) };
};
const zetNaam = async (id: string, voornaam: string, wie = planner, dienst = 'ACHTERWACHT') =>
  (await namenPut(verzoek(wie, 'PUT', '/api/planner/namen', { dienst, person_id: id, voornaam, achternaam: 'de Vries', email: `${voornaam}@ward.test`.toLowerCase() }))).status;

/** Everything in place for the achterwacht, and switched over. Returns the key. */
async function overgestapt(): Promise<string> {
  const { data } = await doe('sleutel_maken');
  await doe('roosterbureau', { adres: 'bureau@ward.test' });
  await doe('proef');
  expect((await doe('overstappen', { proef_ontvangen: true })).status).toBe(200);
  smtp.received.length = 0;
  return data.sleutel;
}

describe('the steps to work with names', () => {
  it('refuses the switch until everything is there, and says what is missing', async () => {
    const a = w.mens('staf901');
    const eerst = await doe('overstappen', { proef_ontvangen: true });
    expect(eerst.status).toBe(409);
    for (const deel of ['sleutel', 'roosterbureau', 'staf901', 'proefbericht']) expect(eerst.error.message).toContain(deel);

    const { data } = await doe('sleutel_maken');
    expect(data.sleutel).toMatch(/^[0-9a-f]{64}$/);
    await doe('roosterbureau', { adres: 'bureau@ward.test' });
    await doe('proef');
    expect((await doe('overstappen', { proef_ontvangen: true })).error.message).toContain('staf901');
    expect(await zetNaam(a.id, 'Anna')).toBe(200);
    // The test mail is out, but nobody said it came.
    expect(await doe('overstappen')).toMatchObject({ status: 409, error: { code: 'PROEF_ONZEKER' } });
    expect(persoonRij(a.id).codenaam).toBe('staf901');

    imap.inbox = [stroomMail(JSON.parse(bijlageVan(smtp.received[0].raw)).terugmeld_code, '1#0')];
    expect((await doe('proef_bekijken')).data.proef.uitslag).toBe('GELUKT');
    expect((await doe('overstappen')).data.met_namen).toBe(true);
    expect(persoonRij(a.id).codenaam).toBe('Anna de Vries');
    expect((await doe('terug')).data.met_namen).toBe(false);
    expect(persoonRij(a.id).codenaam).toBe('staf901');
  });

  it('a new key asks for a new test mail', async () => {
    await doe('sleutel_maken');
    await doe('proef');
    expect((await doe('sleutel_maken')).data.proef).toBeNull();
  });

  it('lets only the beheerder make and see the key, and never logs it', async () => {
    const { data } = await doe('sleutel_maken');
    expect((await doe('sleutel_tonen')).data.sleutel).toBe(data.sleutel);
    for (const wie of [planner, plannerAios]) {
      expect((await doe('sleutel_tonen', {}, wie)).status).toBe(401);
      expect((await doe('sleutel_maken', {}, wie)).status).toBe(401);
      expect((await standGet(verzoek(wie, 'GET', '/api/admin/stroom?dienst=ACHTERWACHT'))).status).toBe(401);
    }
    // Refused, so the key is still the one the beheerder made.
    expect((await doe('sleutel_tonen')).data.sleutel).toBe(data.sleutel);
    expect(await (await standGet(verzoek(beheer, 'GET', '/api/admin/stroom?dienst=ACHTERWACHT'))).text()).not.toContain(data.sleutel);
    const opgeslagen = JSON.stringify([db.prepare('SELECT * FROM dienstrooster_audit_log').all(), db.prepare('SELECT * FROM dienstrooster_app_setting').all()]);
    expect(opgeslagen).toContain('sleutel van de stroom bekeken');
    expect(opgeslagen).not.toContain(data.sleutel);
  });

  it('answers odd input with a 400', async () => {
    expect((await doe('weg')).status).toBe(400);
    expect((await doe('proef', {}, beheer, 'KINDER')).status).toBe(400);
    expect((await doe('roosterbureau', { adres: 'geen adres' })).status).toBe(400);
    expect((await doe('roosterbureau', { adres: 5 })).status).toBe(400);
  });
});

describe('the names of a dienst', () => {
  it('are the business of its own planner', async () => {
    const a = w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    const res = await namenGet(verzoek(planner, 'GET', '/api/planner/namen'));
    expect((await res.json()).data).toMatchObject({ dienst: 'ACHTERWACHT', beheerder: false, mensen: expect.arrayContaining([expect.objectContaining({ codenaam: 'staf901', email: 'anna@ward.test' })]) });
    expect((await namenGet(verzoek(plannerAios, 'GET', '/api/planner/namen?dienst=ACHTERWACHT'))).status).toBe(404);
    expect(await zetNaam(a.id, 'Bo', plannerAios)).toBe(404);
    // Nor by naming their own dienst with someone of the other.
    expect(await zetNaam(a.id, 'Bo', plannerAios, 'AIOS')).toBe(404);
    expect(persoonRij(a.id).voornaam).toBe('Anna');
  });

  it('are asked when someone is added, once the dienst works with them', async () => {
    const lid = (body: object) => voegToe(verzoek(planner, 'POST', `/api/planner/pool/${w.pool}/members`, { geldig_vanaf: '2099-01-01', geldig_tot: '2099-12-31', ...body }), { params: Promise.resolve({ id: w.pool }) });
    await overgestapt();
    expect((await lid({ codenaam: 'staf950' })).status).toBe(400);
    const res = await lid({ voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    expect(res.status).toBe(201);
    expect((await res.json()).data.codenaam).toBe('Bo Bos');
    expect((await (await lid({ voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' })).json()).error.code).toBe('PERSOON_BESTAAT');
    const r = await reeks(verzoek(planner, 'POST', '/x', { van: 'staf960', tot: 'staf961', geldig_vanaf: '2099-01-01', geldig_tot: '2099-12-31' }), { params: Promise.resolve({ id: w.pool }) });
    expect(r.status).toBe(409);
    const lijst = (await (await pools(verzoek(planner, 'GET', '/api/planner/pools'))).json()).data as Array<{ id: string; met_namen: boolean }>;
    expect(lijst.find((p) => p.id === w.pool)?.met_namen).toBe(true);
  });
});

describe('"Link kwijt?" once the app knows the addresses', () => {
  it('mails one person their own link, and an unknown address nobody, with the same answer', async () => {
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    const sleutel = await overgestapt();
    const links = () => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').get(w.periode) as { n: number }).n;

    const onbekend = await linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email: 'wie@ward.test' }, '10.0.1.1'));
    const bekend = await linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email: 'Anna@Ward.test' }, '10.0.1.2'));
    expect([onbekend.status, await onbekend.text()]).toEqual([bekend.status, await bekend.text()]);
    await waitForMails(smtp, 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.received).toHaveLength(1);
    const { berichten, soort } = JSON.parse(ontsleutelMetScript(sleutel, bijlageVan(smtp.received[0].raw)));
    expect(soort).toBe('LINK_AANVRAAG');
    expect(berichten).toEqual([expect.objectContaining({ aan: 'anna@ward.test', html: expect.stringContaining('Beste Anna,') })]);
    expect(links()).toBe(1);
  });

  it('an outsider with made-up addresses keeps nobody from their link (2.101.0)', async () => {
    const a = w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    await overgestapt();
    const vraag = (email: string, ip: string) => linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email }, ip));
    const proxy = process.env.TRUST_PROXY_HEADERS;
    process.env.TRUST_PROXY_HEADERS = 'true';
    const van = (email: string, n: number) =>
      linkAanvragen(new NextRequest('http://localhost/api/link-aanvragen', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': `10.9.${n >> 8}.${n & 255}` }, body: JSON.stringify({ email }) }));
    try {
      for (let i = 0; i < 120; i++) expect((await van(`verzonnen${i}@ward.test`, i)).status).toBe(200);
      // The requests to a dienst with codenamen have filled their own limits as well.
      for (let i = 0; i < 100; i++) {
        recordAttempt('link-aanvraag:alle');
        recordAttempt(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.windowMs);
      }
      expect(smtp.received).toHaveLength(0);
      const antwoorden = new Set<string>();
      for (let i = 0; i < LINK_PER_PERSOON.max + 2; i++) antwoorden.add(await (await van('anna@ward.test', 1000 + i)).text());
      antwoorden.add(await (await van('wie@ward.test', 2000)).text());
      await waitForMails(smtp, LINK_PER_PERSOON.max);
      await new Promise((r) => setTimeout(r, 200));
      // Five a day for one person, and past that the same answer.
      expect(smtp.received).toHaveLength(LINK_PER_PERSOON.max);
      expect(antwoorden.size).toBe(1);

      // The Gmail account's day is spared too, in silence.
      clearRateLimit(LINK_PER_PERSOON.key(a.id));
      while (checkRateLimit(LINK_NAMEN_PER_DAG.key, LINK_NAMEN_PER_DAG.max).allowed) recordAttempt(LINK_NAMEN_PER_DAG.key, LINK_NAMEN_PER_DAG.windowMs);
      expect((await van('anna@ward.test', 3000)).status).toBe(200);
      await new Promise((r) => setTimeout(r, 200));
      expect(smtp.received).toHaveLength(LINK_PER_PERSOON.max);
    } finally {
      if (proxy === undefined) delete process.env.TRUST_PROXY_HEADERS;
      else process.env.TRUST_PROXY_HEADERS = proxy;
    }
    // One caller stays limited.
    for (let i = 0; i < 3; i++) await vraag('wie@ward.test', '');
    expect((await vraag('wie@ward.test', '')).status).toBe(429);
    clearRateLimit('link-aanvraag:unknown');
  });

  it('does the same for the AIOS, which knows only its own people', async () => {
    x.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    x.mens('aios902', { voornaam: 'Dee', achternaam: 'Dijk', email: 'dee@ward.test' });
    const { data } = await doe('sleutel_maken');
    for (const [actie, extra] of [['roosterbureau', { adres: 'bureau@ward.test' }], ['proef', {}], ['overstappen', { proef_ontvangen: true }]] as const) {
      expect((await doe(actie, extra, beheer, 'AIOS')).status).toBe(200);
    }
    smtp.received.length = 0;
    const vraag = (email: string, ip: string) => aiosLinkAanvragen(verzoek(null, 'POST', '/api/aios/link-aanvragen', { email }, ip));
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    expect((await vraag('anna@ward.test', '10.0.2.1')).status).toBe(200);
    // An unknown address counts for no one's limit but the caller's (2.101.0), and the full one of codenamen says nothing here.
    expect(checkRateLimit('aios-link-aanvraag:alle', 1).allowed).toBe(true);
    expect(checkRateLimit(LINK_NAMEN_PER_DAG.key, 1).allowed).toBe(true);
    for (let i = 0; i < LINK_AANVRAAG_PER_DAG.max; i++) {
      recordAttempt('aios-link-aanvraag:alle');
      recordAttempt(LINK_AANVRAAG_PER_DAG.key, LINK_AANVRAAG_PER_DAG.windowMs);
    }
    expect((await vraag('cas@ward.test', '10.0.2.2')).status).toBe(200);
    await waitForMails(smtp, 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.received).toHaveLength(1);
    expect(JSON.parse(ontsleutelMetScript(data.sleutel, bijlageVan(smtp.received[0].raw))).berichten).toEqual([expect.objectContaining({ aan: 'cas@ward.test' })]);
    expect(checkRateLimit(LINK_NAMEN_PER_DAG.key, 1).allowed).toBe(false);
  });
});
