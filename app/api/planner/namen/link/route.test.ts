import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { clearSmtpConfig, configureSmtp, startSmtpSink, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';
import { namenWereld, zetStand, type Mens, type NamenWereld } from '@/tests/fixtures/namenWereld';
import { personCookie, staff, staffCookie } from '@/tests/fixtures/dienstWorlds';
import { issuePersonLink } from '@/lib/periodInvitations';
import { bewaarAiosStroomAdres } from '@/lib/aiosMail';
import { aiosPersoonlijkeLink } from '@/lib/aiosUitnodigen';
import { getSessionVersion } from '@/lib/sessionVersion';
import { personen, type NaamDienst } from '@/lib/namen';
import { GET as verifyLink } from '@/app/api/auth/verify-link/route';
import { PUT as opslaan } from '../route';
import { POST as stuurLink } from './route';

/**
 * The rules (2.104.0):
 * - another e-mail address withdraws every link that went to the one before it and ends the sessions they made;
 *   another name does not;
 * - the new link is sent when the planner asks for it, to the new address, and only to that person;
 * - when that mail fails the person still counts as somebody without a working link.
 */
const ANNA = { voornaam: 'Anna', achternaam: 'de Vries', email: 'fout@ward.test' };
let smtp: SmtpSink;
const werelden = {} as Record<NaamDienst, NamenWereld>;
const planners = {} as Record<NaamDienst, string>;
let basis: string | undefined;

beforeAll(async () => {
  smtp = await startSmtpSink();
  planners.ACHTERWACHT = staff('PLANNER', 'ACHTERWACHT');
  planners.AIOS = staff('PLANNER', 'AIOS');
  basis = process.env.BASE_URL;
  delete process.env.BASE_URL;
});
afterAll(async () => {
  await smtp.close();
  if (basis !== undefined) process.env.BASE_URL = basis;
  for (const id of Object.values(planners)) {
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  }
});
beforeEach(() => {
  werelden.ACHTERWACHT = namenWereld('ACHTERWACHT');
  werelden.AIOS = namenWereld('AIOS');
  configureSmtp(smtp);
  bewaarAiosStroomAdres('stroom@example.test', planners.AIOS);
  zetStand('ACHTERWACHT', 'NAMEN');
  zetStand('AIOS', 'NAMEN');
  smtp.received.length = 0;
});
afterEach(() => {
  clearSmtpConfig();
  bewaarAiosStroomAdres('', planners.AIOS);
  werelden.ACHTERWACHT.ruimOp();
  werelden.AIOS.ruimOp();
});

const verzoek = (dienst: NaamDienst, method: string, body: unknown) =>
  new NextRequest('https://rooster.test/api/planner/namen', {
    method,
    headers: { Cookie: staffCookie(planners[dienst]), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const bewaar = async (dienst: NaamDienst, p: Mens, velden: Partial<typeof ANNA>) => {
  const res = await opslaan(verzoek(dienst, 'PUT', { dienst, person_id: p.id, ...ANNA, ...velden }));
  expect(res.status).toBe(200);
  return (await res.json()).data as { link: string };
};
const nieuweLink = (dienst: NaamDienst, p: Mens, planner: NaamDienst = dienst) => stuurLink(verzoek(planner, 'POST', { dienst, person_id: p.id }));
const logtIn = async (link: string) => (await verifyLink(new NextRequest(`https://rooster.test/api/auth/verify-link?token=${link.split('/').pop()}`))).status;
const maakLink = (dienst: NaamDienst, p: Mens, soort: 'ROOSTER' | 'RUIL' = 'ROOSTER') =>
  (dienst === 'AIOS' ? aiosPersoonlijkeLink : issuePersonLink)(p.id, werelden[dienst].periode, 'https://rooster.test', soort);
const stand = (dienst: NaamDienst, p: Mens) => personen(dienst).find((x) => x.person_id === p.id)!.link;

describe.each(['ACHTERWACHT', 'AIOS'] as const)('another address, %s', (dienst) => {
  it('withdraws every link that went to the old one, of every kind, and ends the sessions', async () => {
    const p = werelden[dienst].mens('Anna de Vries', ANNA);
    const ander = werelden[dienst].mens('Bo Bos', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    expect(stand(dienst, p)).toBe('GEEN');
    const links = [maakLink(dienst, p), maakLink(dienst, p, 'RUIL')];
    const vanAnder = maakLink(dienst, ander);
    expect(stand(dienst, p)).toBe('WERKT');
    const sessie = getSessionVersion(p.id)!;

    // A name, or the same address typed another way: nothing is withdrawn.
    expect((await bewaar(dienst, p, { voornaam: 'Annie', email: ' Fout@Ward.test ' })).link).toBe('WERKT');
    expect(getSessionVersion(p.id)).toBe(sessie);

    expect((await bewaar(dienst, p, { email: 'goed@ward.test' })).link).toBe('VERVALLEN');
    for (const l of links) expect(await logtIn(l)).toBe(401);
    expect(getSessionVersion(p.id)).toBe(sessie + 1);
    expect(await logtIn(vanAnder)).toBe(200);
    // Not sent by itself: a second typing mistake would send it to a stranger again.
    expect(smtp.received).toHaveLength(0);
  });

  it('sends the new link to the new address when the planner asks', async () => {
    const p = werelden[dienst].mens('Anna de Vries', ANNA);
    werelden[dienst].mens('Bo Bos', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    maakLink(dienst, p);
    await bewaar(dienst, p, { email: 'goed@ward.test' });
    const res = await nieuweLink(dienst, p);
    expect([res.status, (await res.json()).data.link]).toEqual([200, 'WERKT']);
    expect(smtp.received).toHaveLength(1);
    const { berichten } = verzendlijstPayload(smtp.received[0].raw);
    // Read back by the address it goes to: the new one is Anna's now.
    expect(berichten.map((b) => b.codenaam)).toEqual(['Anna de Vries']);
    expect(berichten[0].tekst).toContain('Hierbij je nieuwe persoonlijke link voor het dienstrooster. Een eerdere link werkt niet meer.');
    expect(berichten[0].tekst).not.toContain('aangevraagd');
    expect(await logtIn(berichten[0].tekst.match(/https:\S+\/(?:person|aios)\/\S+/)![0])).toBe(200);
    const log = db.prepare(`SELECT nieuw_json FROM dienstrooster_audit_log WHERE actor_id = ? AND entiteit_id = ?`).all(planners[dienst], p.id) as Array<{ nieuw_json: string }>;
    expect(log.map((l) => l.nieuw_json).join()).toContain('nieuwe persoonlijke link verstuurd');
    expect(log.map((l) => l.nieuw_json).join()).not.toContain('@');
  });

  it('a mail that fails leaves nobody with a link that seems to work', async () => {
    const p = werelden[dienst].mens('Anna de Vries', ANNA);
    maakLink(dienst, p);
    await bewaar(dienst, p, { email: 'goed@ward.test' });
    clearSmtpConfig();
    expect((await nieuweLink(dienst, p)).status).toBe(502);
    expect(stand(dienst, p)).toBe('VERVALLEN');
  });

  it('is only for somebody of the own dienst, with a period to give a link for', async () => {
    const andere: NaamDienst = dienst === 'AIOS' ? 'ACHTERWACHT' : 'AIOS';
    const p = werelden[dienst].mens('Anna de Vries', ANNA);
    expect((await nieuweLink(dienst, p, andere)).status).toBe(404);
    expect((await nieuweLink(andere, p, andere)).status).toBe(404);
    expect((await stuurLink(new NextRequest('https://rooster.test/x', { method: 'POST', headers: { Cookie: personCookie(p.id) }, body: '{}' }))).status).toBe(401);
    const weg = werelden[dienst].mens('Cas Cos', { voornaam: 'Cas', achternaam: 'Cos', email: 'cas@ward.test' }, '2098-12-31');
    const res = await nieuweLink(dienst, weg);
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'GEEN_PERIODE']);
    expect(smtp.received).toHaveLength(0);
  });
});

it('while a dienst still has codenamen an address withdraws nothing: the links did not go there', async () => {
  const p = werelden.ACHTERWACHT.mens('staf901', ANNA);
  zetStand('ACHTERWACHT', 'CODENAMEN');
  const link = maakLink('ACHTERWACHT', p);
  await bewaar('ACHTERWACHT', p, { email: 'goed@ward.test' });
  expect(await logtIn(link)).toBe(200);
});
