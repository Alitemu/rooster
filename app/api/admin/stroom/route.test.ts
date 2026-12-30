import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { saveContactPlanner, zetInstelling } from '@/lib/appSettings';
import { clearRateLimit, LINK_PER_DAG } from '@/lib/rateLimit';
import { bijlageVan, ontsleutelMetScript } from '@/tests/officeScript';
import { startImapSink, stroomMail, type ImapSink } from '@/tests/imapSink';
import { clearSmtpConfig, configureSmtp, startSmtpSink, waitForMails, type SmtpSink } from '@/tests/smtpSink';
import { namenWereld, persoonRij, type NamenWereld } from '@/tests/fixtures/namenWereld';
import { bewaarAiosContactAdres, bewaarAiosStroomAdres } from '@/lib/aiosMail';
import { staff, staffCookie } from '@/tests/fixtures/dienstWorlds';
import { GET as standGet, POST as stap } from './route';
import { GET as namenGet, POST as namenPost, PUT as namenPut } from '../../planner/namen/route';
import { PUT as bureauPut } from '../../planner/namen/roosterbureau/route';
import { POST as voegToe } from '../../planner/pool/[id]/members/route';
import { POST as linkAanvragen } from '../../link-aanvragen/route';
import { POST as aiosLinkAanvragen } from '../../aios/link-aanvragen/route';

/**
 * The rules:
 * - the beheerder sets the flow up; the key is theirs alone and never in the logboek (2.99.0);
 * - the planner of a dienst fills in the names, and confirms the list that makes the codenamen names (2.102.0);
 * - until then the dienst mails nothing, and says why;
 * - "Link kwijt?" answers a known address with one mail to that person and an unknown one with none, saying the same.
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
  // An installation from before the names: nothing of the flow is there yet.
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.%' OR sleutel LIKE 'stroom.%'`).run();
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
  for (const k of [LINK_PER_DAG.key, 'link-aanvraag:unknown', 'aios-link-aanvraag:unknown']) clearRateLimit(k);
});

const verzoek = (wie: string | null, method: string, pad: string, body?: unknown) =>
  new NextRequest(`http://localhost${pad}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(wie ? { Cookie: staffCookie(wie) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const doe = async (actie: string, extra: object = {}, wie = beheer, dienst = 'ACHTERWACHT') => {
  const res = await stap(verzoek(wie, 'POST', '/api/admin/stroom', { dienst, actie, ...extra }));
  return { status: res.status, ...(await res.json()) };
};
const zetBureau = async (adres: unknown, wie = planner, dienst = 'ACHTERWACHT') =>
  (await bureauPut(verzoek(wie, 'PUT', '/api/planner/namen/roosterbureau', { dienst, adres }))).status;
const zetNaam = async (id: string, voornaam: string, wie = planner, dienst = 'ACHTERWACHT') =>
  (await namenPut(verzoek(wie, 'PUT', '/api/planner/namen', { dienst, person_id: id, voornaam, achternaam: 'de Vries', email: `${voornaam}@ward.test`.toLowerCase() }))).status;

const naamlijst = async (wie = planner, dienst = 'ACHTERWACHT') =>
  ((await (await namenGet(verzoek(wie, 'GET', `/api/planner/namen?dienst=${dienst}`))).json()).data.mensen as Array<{ person_id: string; codenaam: string; scherm_naam: string | null; email: string | null; doet_mee: boolean }>)
    .filter((p) => p.doet_mee || p.scherm_naam)
    .map((p) => ({ person_id: p.person_id, van: p.codenaam, naar: p.scherm_naam, email: p.email }));
const zetOm = async (lijst: unknown, wie = planner, dienst = 'ACHTERWACHT') => {
  const res = await namenPost(verzoek(wie, 'POST', '/api/planner/namen', { dienst, lijst }));
  return { status: res.status, ...(await res.json()) };
};

/** Everything in place for a dienst, its codenamen names. Returns the key. */
async function klaar(dienst = 'ACHTERWACHT'): Promise<string> {
  const { data } = await doe('sleutel_maken');
  expect(await zetBureau('bureau@ward.test', beheer, dienst)).toBe(200);
  expect((await zetOm(await naamlijst(beheer, dienst), beheer, dienst)).status).toBe(200);
  smtp.received.length = 0;
  return data.sleutel;
}

describe('the steps of the beheerder', () => {
  it('names what is missing, and is empty once every mail can arrive', async () => {
    const stand = async () => (await (await standGet(verzoek(beheer, 'GET', '/api/admin/stroom?dienst=ACHTERWACHT'))).json()).data;
    const eerst = (await stand()).ontbreekt.join(' ');
    for (const deel of ['sleutel', 'roosterbureau', 'proefbericht']) expect(eerst).toContain(deel);
    await doe('sleutel_maken');
    expect(await zetBureau('bureau@ward.test')).toBe(200);
    // The test mail goes before a single name is in: that is what it is for.
    expect((await doe('proef')).status).toBe(200);
    expect((await stand()).ontbreekt).toEqual([]);
    clearSmtpConfig();
    expect((await stand()).ontbreekt.join(' ')).toContain('Gmail');

    configureSmtp(smtp);
    imap.inbox = [stroomMail(JSON.parse(bijlageVan(smtp.received[0].raw)).terugmeld_code, '1#0')];
    expect((await doe('proef_bekijken')).data.proef.uitslag).toBe('GELUKT');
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
    for (const actie of ['weg', 'overstappen', 'terug', 'roosterbureau']) expect((await doe(actie)).status).toBe(400);
    expect((await doe('proef', {}, beheer, 'KINDER')).status).toBe(400);
    for (const adres of ['geen adres', 5, '', null]) expect(await zetBureau(adres)).toBe(400);
    expect(await zetBureau('bureau@ward.test', beheer, 'KINDER')).toBe(400);
  });
});

describe('the address of the roosterbureau (2.103.0)', () => {
  it('is filled in by the planner of the dienst, changed but not emptied, and never in the log', async () => {
    expect(await zetBureau('bureau@ward.test')).toBe(200);
    const bureau = async (wie = planner, dienst = 'ACHTERWACHT') => (await (await namenGet(verzoek(wie, 'GET', `/api/planner/namen?dienst=${dienst}`))).json()).data.roosterbureau;
    expect(await bureau()).toBe('bureau@ward.test');
    expect(await bureau(plannerAios, 'AIOS')).toBeNull();
    // Not of the other dienst, nor without a login.
    expect(await zetBureau('ander@ward.test', plannerAios)).toBe(404);
    expect((await bureauPut(verzoek(null, 'PUT', '/api/planner/namen/roosterbureau', { dienst: 'ACHTERWACHT', adres: 'ander@ward.test' }))).status).toBe(401);
    expect(await zetBureau('')).toBe(400);
    expect(await bureau()).toBe('bureau@ward.test');
    expect(await zetBureau('nieuw@ward.test')).toBe(200);
    expect(await bureau()).toBe('nieuw@ward.test');
    const log = JSON.stringify(db.prepare('SELECT * FROM dienstrooster_audit_log WHERE actor_id = ?').all(planner));
    expect(log).toContain('adres van het roosterbureau gewijzigd');
    expect(log).not.toContain('nieuw@ward.test');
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

  it('are what someone is added by, never a codenaam', async () => {
    const lid = (body: object) => voegToe(verzoek(planner, 'POST', `/api/planner/pool/${w.pool}/members`, { geldig_vanaf: '2099-01-01', geldig_tot: '2099-12-31', ...body }), { params: Promise.resolve({ id: w.pool }) });
    const bo = { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' };
    for (const omgezet of [false, true]) {
      if (omgezet) await klaar();
      expect((await lid({ codenaam: 'staf950' })).status).toBe(400);
    }
    const res = await lid(bo);
    expect(res.status).toBe(201);
    expect((await res.json()).data.codenaam).toBe('Bo Bos');
    expect((await (await lid(bo)).json()).error.code).toBe('PERSOON_BESTAAT');
  });

  it('become the names on the screen when the planner confirms the list', async () => {
    const a = w.mens('staf901');
    const nogNiet = await zetOm(await naamlijst());
    expect(nogNiet).toMatchObject({ status: 409, error: { code: 'NOG_NIET_KLAAR', message: expect.stringContaining('staf901') } });
    expect(await zetNaam(a.id, 'Anna')).toBe(200);
    // Not before the roosterbureau has an address (2.103.0): every swap and the definitieve roster go there.
    expect(await zetOm(await naamlijst())).toMatchObject({ status: 409, error: { code: 'NOG_NIET_KLAAR', message: expect.stringContaining('roosterbureau') } });
    expect(persoonRij(a.id).codenaam).toBe('staf901');
    expect(await zetBureau('bureau@ward.test')).toBe(200);
    // Without the list, with an older one and with an odd one.
    for (const lijst of [undefined, [], 'x', [null], [{ person_id: a.id, van: 'staf901', naar: 'Anna Bakker', email: 'anna@ward.test' }]]) {
      expect(await zetOm(lijst)).toMatchObject({ status: 409, error: { code: 'LIJST_GEWIJZIGD' } });
    }
    expect(persoonRij(a.id).codenaam).toBe('staf901');
    const lijst = await naamlijst();
    expect(lijst).toEqual([{ person_id: a.id, van: 'staf901', naar: 'Anna de Vries', email: 'anna@ward.test' }]);
    expect(await zetOm(lijst)).toMatchObject({ status: 200, data: { aantal: 1 } });
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
    expect(await zetOm(lijst)).toMatchObject({ status: 409, error: { code: 'AL_OMGEZET' } });
  });

  it('are confirmed by the planner of the dienst itself or the beheerder', async () => {
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    await zetBureau('bureau@ward.test');
    const lijst = await naamlijst();
    expect((await namenPost(verzoek(null, 'POST', '/api/planner/namen', { dienst: 'ACHTERWACHT', lijst }))).status).toBe(401);
    expect((await zetOm(lijst, plannerAios)).status).toBe(404);
    expect((await zetOm(lijst, planner, 'KINDER')).status).toBe(400);
    // The list of the other dienst is not the AIOS's list.
    expect((await zetOm(lijst, plannerAios, 'AIOS')).status).toBe(409);
    expect((await zetOm(lijst)).status).toBe(200);
  });
});

describe('"Link kwijt?"', () => {
  it('mails one person their own link, and an unknown address nobody, with the same answer', async () => {
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    const sleutel = await klaar();
    const links = () => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').get(w.periode) as { n: number }).n;

    const onbekend = await linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email: 'wie@ward.test' }));
    const bekend = await linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email: 'Anna@Ward.test' }));
    expect([onbekend.status, await onbekend.text()]).toEqual([bekend.status, await bekend.text()]);
    await waitForMails(smtp, 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.received).toHaveLength(1);
    const { berichten, soort } = JSON.parse(ontsleutelMetScript(sleutel, bijlageVan(smtp.received[0].raw)));
    expect(soort).toBe('LINK_AANVRAAG');
    expect(berichten).toEqual([expect.objectContaining({ aan: 'anna@ward.test', html: expect.stringContaining('Beste Anna,') })]);
    expect(links()).toBe(1);
  });

  it('does the same for the AIOS, which knows only its own people', async () => {
    x.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    x.mens('aios902', { voornaam: 'Dee', achternaam: 'Dijk', email: 'dee@ward.test' });
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    const sleutel = await klaar('AIOS');
    const vraag = (email: string) => aiosLinkAanvragen(verzoek(null, 'POST', '/api/aios/link-aanvragen', { email }));
    expect((await vraag('anna@ward.test')).status).toBe(200);
    expect((await vraag('cas@ward.test')).status).toBe(200);
    await waitForMails(smtp, 1);
    await new Promise((r) => setTimeout(r, 200));
    expect(smtp.received).toHaveLength(1);
    expect(JSON.parse(ontsleutelMetScript(sleutel, bijlageVan(smtp.received[0].raw))).berichten).toEqual([expect.objectContaining({ aan: 'cas@ward.test' })]);
  });

  it('answers that it cannot be done while the names are not in, for that dienst alone', async () => {
    w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
    x.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    await klaar();
    zetInstelling('namen.stand.AIOS', null, null);
    expect((await linkAanvragen(verzoek(null, 'POST', '/api/link-aanvragen', { email: 'wie@ward.test' }))).status).toBe(200);
    expect((await aiosLinkAanvragen(verzoek(null, 'POST', '/api/aios/link-aanvragen', { email: 'cas@ward.test' }))).status).toBe(503);
  });
});
