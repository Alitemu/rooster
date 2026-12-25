import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import vm from 'vm';
import { db } from '@/db/client';
import { buildVerzendlijst, naamInMail, type VerzendlijstBericht, type VerzendlijstSoort } from './verzendlijst';
import { buildVerzendlijst as buildAios, type VerzendlijstBericht as AiosBericht } from './aiosVerzendlijst';
import { sendVerzendlijst, mailConfigStatus } from './verzendlijstMail';
import { bewaarAiosContactAdres, bewaarAiosStroomAdres, verstuurAiosVerzendlijst } from './aiosMail';
import { saveContactPlanner } from './appSettings';
import { hashToken } from './auth';
import { meldTerug, verzendingen } from './verzending';
import { aiosVerzendingen, meldAiosTerug } from './aiosVerzending';
import { raadTekst, uitslagTekst } from './verzendingTekst';
import { bewaarRoosterbureauAdres, maakStroomSleutel, stroomSleutel, VERSLEUTELD_SUBJECT, versleutel } from './stroomBericht';
import { bekijkProef, proef, stuurProef } from './stroomProef';
import { stroomFout } from './terugmeldPostvak';
import { stuurVersleuteld } from './verzendlijstMail';
import { zetNamenBijStart } from '@/db/namenZetten';
import { bijlageVan, ontsleutelMetScript, scriptContext } from '@/tests/officeScript';
import { startImapSink, stroomMail, type ImapSink } from '@/tests/imapSink';
import { clearSmtpConfig, configureSmtp, SMTP_SINK_USER, startSmtpSink, type SmtpSink } from '@/tests/smtpSink';
import { namenWereld, zetStand, type NamenWereld } from '@/tests/fixtures/namenWereld';

/**
 * The rules (2.99.0):
 * - with names in the app nothing leaves it readable: no name, no address, no link, no text, and without a key
 *   nothing goes out at all;
 * - what the app encrypts, the Office Script opens, and nothing else does;
 * - each mail goes to the address of its own person;
 * - the flow reports numbers, never names, and a failure reads as one.
 */
const ACTOR = crypto.randomUUID();
let smtp: SmtpSink;
let imap: ImapSink;
let w: NamenWereld;
let x: NamenWereld;
beforeAll(async () => {
  smtp = await startSmtpSink();
  imap = await startImapSink();
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, aangemaakt_op) VALUES (?, ?, 'ADMIN', '2026-01-01')`).run(ACTOR, `beheer-${ACTOR.slice(0, 6)}`);
});
afterAll(async () => {
  await smtp.close();
  await imap.close();
  db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(ACTOR);
  db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(ACTOR);
});
beforeEach(() => {
  configureSmtp(smtp);
  smtp.received.length = 0;
  imap.inbox = [];
  w = namenWereld('ACHTERWACHT');
  x = namenWereld('AIOS');
  w.mens('staf901', { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' });
  w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
  x.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
  saveContactPlanner('planner@ward.test', ACTOR);
  bewaarAiosStroomAdres('stroom@example.test', ACTOR);
  bewaarAiosContactAdres('planner-aios@ward.test', ACTOR);
  bewaarRoosterbureauAdres('ACHTERWACHT', 'bureau@ward.test', ACTOR);
  zetStand('ACHTERWACHT', 'NAMEN');
  zetStand('AIOS', 'NAMEN');
  zetNamenBijStart(db);
});
afterEach(() => {
  clearSmtpConfig();
  saveContactPlanner('', ACTOR);
  bewaarAiosStroomAdres('', ACTOR);
  bewaarAiosContactAdres('', ACTOR);
  w.ruimOp();
  x.ruimOp();
});

const LINK = 'https://rooster.test/person/geheim';
const bericht = (wie: string, ander: string, extra: Partial<VerzendlijstBericht> = {}): VerzendlijstBericht => ({
  soort: 'RUILVERZOEK',
  codenaam: wie,
  personen: [wie, ander],
  onderwerp: `Ruilen met ${naamInMail(ander)}`,
  tekst: `Beste ${naamInMail(wie)},\n\n${naamInMail(ander)} vraagt om te ruilen. <b>Let op</b>\n\n${LINK}`,
  ...extra,
});
const lijst = (berichten: VerzendlijstBericht[], soort: VerzendlijstSoort = 'RUILVERZOEK') => buildVerzendlijst({ soort, automatisch: false, periode: 'Voorjaar 2099' }, berichten);
const aiosLijst = (periode: string) => buildAios({ soort: 'RUILVERZOEK', automatisch: true, periode }, [bericht('Cas Kok', 'Cas Kok') as AiosBericht]);
const open = (n = 0) => JSON.parse(ontsleutelMetScript(stroomSleutel()!, bijlageVan(smtp.received[n].raw)));

describe('what leaves the app while a dienst works with names', () => {
  it('is encrypted, for both diensten', async () => {
    maakStroomSleutel(ACTOR);
    expect(await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode)).toEqual({ ok: true, aantal: 1 });
    expect((await verstuurAiosVerzendlijst(aiosLijst('Voorjaar 2099'), x.periode)).ok).toBe(true);
    expect(smtp.received).toHaveLength(2);
    for (const { raw } of smtp.received) {
      expect(raw).toContain(`Subject: ${VERSLEUTELD_SUBJECT}`);
      const leesbaar = raw + bijlageVan(raw);
      for (const geheim of ['Anna', 'Vries', 'Bo Bos', 'Cas', 'ward.test', 'geheim', 'ruilen', 'Voorjaar', 'staf901', 'aios901']) expect(leesbaar).not.toContain(geheim);
    }
    expect(open(0)).toMatchObject({ dienst: 'ACHTERWACHT', soort: 'RUILVERZOEK', periode: 'Voorjaar 2099', aantal: 1, automatisch: false });
    expect(open(1)).toMatchObject({ dienst: 'AIOS', berichten: [{ aan: 'cas@ward.test' }] });
  });

  it('is nothing at all without a key, and the planner reads why', async () => {
    for (const uit of [
      await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode),
      await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode),
    ]) {
      expect(uit.ok).toBe(false);
      expect((uit as { message: string }).message).toContain('sleutel');
    }
    expect(smtp.received).toHaveLength(0);
    expect(mailConfigStatus().laatste_fout?.melding).toContain('sleutel');
    expect([...verzendingen(w.periode), ...aiosVerzendingen(x.periode)]).toEqual([]);
  });

  it('goes to each person\'s own address, with names in the text and typed words harmless', async () => {
    maakStroomSleutel(ACTOR);
    await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos'), bericht('Bo Bos', 'Anna de Vries')]), w.periode);
    const [a, b] = open().berichten;
    expect(a).toEqual({
      nr: 0,
      aan: 'anna@ward.test',
      cc: '',
      onderwerp: 'Ruilen met Bo Bos',
      html: `Beste Anna,<br><br>Bo Bos vraagt om te ruilen. &lt;b&gt;Let op&lt;/b&gt;<br><br>${LINK}`,
    });
    expect(b).toMatchObject({ nr: 1, aan: 'bo@ward.test' });
  });

  it('names everyone in full to the roosterbureau, with the people themselves and the planner in the CC', async () => {
    maakStroomSleutel(ACTOR);
    const naarBureau = bericht('Roosterbureau', 'Anna de Vries', { soort: 'RUIL_DOORGEVEN', cc: ['Anna de Vries', 'Bo Bos', 'Planner'], tekst: `Beste ${naamInMail('Roosterbureau')},\n${naamInMail('Anna de Vries')} ruilt.` });
    await sendVerzendlijst(lijst([naarBureau], 'RUIL_DOORGEVEN'), w.periode);
    expect(open().berichten[0]).toMatchObject({ aan: 'bureau@ward.test', cc: 'anna@ward.test;bo@ward.test;planner@ward.test', html: 'Beste roosterbureau,<br>Anna de Vries ruilt.' });
  });

  it('still finds who a mail from before the switch names by codenaam', async () => {
    maakStroomSleutel(ACTOR);
    await sendVerzendlijst(lijst([bericht('staf901', 'staf902')]), w.periode);
    expect(open().berichten[0]).toMatchObject({ aan: 'anna@ward.test', onderwerp: 'Ruilen met Bo Bos' });
  });

  it('leaves out who has no address and says so', async () => {
    maakStroomSleutel(ACTOR);
    db.prepare(`UPDATE dienstrooster_person SET email = NULL WHERE codenaam = 'Anna de Vries'`).run();
    await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos'), bericht('Bo Bos', 'Anna de Vries')]), w.periode);
    expect(open()).toMatchObject({ aantal: 1, berichten: [{ nr: 1, aan: 'bo@ward.test' }] });
    meldTerug(JSON.parse(bijlageVan(smtp.received[0].raw)).terugmeld_code, '1#1');
    expect(verzendingen(w.periode)[0]).toMatchObject({ verstuurd: 1, niet_in_lijst: ['Anna de Vries'], aandacht: true });
    // Nobody left: nothing goes out and nothing waits for a report.
    expect((await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode)).ok).toBe(false);
    expect(verzendingen(w.periode)).toHaveLength(1);
  });
});

describe('the Office Script', () => {
  it('runs without Node or a browser', () => {
    for (const naam of ['Buffer', 'atob', 'TextDecoder', 'crypto', 'require', 'process']) expect(vm.runInContext(`typeof ${naam}`, scriptContext)).toBe('undefined');
  });
  it('knows AES-256-GCM as the standard has it (NIST SP 800-38D, test case 16)', () => {
    const uit = vm.runInContext(
      `gcmOntsleutel(vanHex('feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308'), vanHex('cafebabefacedbaddecaf888'),
        vanHex('522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f66276fc6ece0f4e1768cddf8853bb2d551b'),
        vanHex('feedfacedeadbeeffeedfacedeadbeefabaddad2'))`,
      scriptContext
    );
    expect(Buffer.from(uit).toString('hex')).toBe('d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39');
  });
  it('opens what the app encrypts, of any length and with any letter', () => {
    const k = 'ab'.repeat(32);
    for (const t of ['', 'a', 'é'.repeat(15), '😀€'.repeat(300), 'x'.repeat(16), 'Zoë van ’t Hof '.repeat(900)]) expect(ontsleutelMetScript(k, JSON.stringify(versleutel(t, k)))).toBe(t);
  });
  it('refuses another key and every changed byte', () => {
    const k = 'ab'.repeat(32);
    const goed = versleutel('geheim', k);
    expect(() => ontsleutelMetScript('cd'.repeat(32), JSON.stringify(goed))).toThrow('De sleutel klopt niet');
    const bytes = Buffer.from(goed.gegevens, 'base64');
    for (let i = 0; i < bytes.length; i++) {
      const stuk = Buffer.from(bytes);
      stuk[i] ^= 1;
      expect(() => ontsleutelMetScript(k, JSON.stringify({ ...goed, gegevens: stuk.toString('base64') }))).toThrow('De sleutel klopt niet');
    }
  });
});

describe('what the flow reports about an encrypted mailing', () => {
  const stuur = async () => {
    maakStroomSleutel(ACTOR);
    await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos'), bericht('Bo Bos', 'Anna de Vries')], 'HERINNERING'), w.periode);
    const e = JSON.parse(bijlageVan(smtp.received.at(-1)!.raw));
    expect(e).toMatchObject({ dienst: 'ACHTERWACHT', terugmeld_aan: SMTP_SINK_USER });
    return e.terugmeld_code as string;
  };
  const nu = () => verzendingen(w.periode)[0];

  it('counts per number', async () => {
    const code = await stuur();
    meldTerug(code, '1#0,0#1,1#7');
    expect(nu()).toMatchObject({ verstuurd: 1, mislukt: ['Bo Bos'], aandacht: true, fout: null });
  });

  it('reads as failed when the flow could not open the attachment, until it runs again', async () => {
    const code = await stuur();
    const melding = `!SCRIPT:${encodeURIComponent('{"error":{"message":"Line 41: De sleutel klopt niet of de bijlage is beschadigd."}}')}`;
    meldTerug(code, melding);
    expect(nu()).toMatchObject({ gemeld: true, verstuurd: 0, mislukt: ['Anna de Vries', 'Bo Bos'], aandacht: true });
    expect(uitslagTekst(nu())).toMatch(/^Er is niets verstuurd\. De sleutel in de stroom is niet dezelfde/);
    expect(raadTekst(nu())).toBe('Is het opgelost? Stuur de mail dan opnieuw.');
    meldTerug(code, '1#0,1#1');
    expect(uitslagTekst(nu())).toBe('Alle 2 mails zijn verstuurd.');
    // The mailbox is read again and still holds the old failure.
    meldTerug(code, melding);
    expect(nu()).toMatchObject({ verstuurd: 2, fout: null, aandacht: false });
  });

  it('does the same for the AIOS', async () => {
    maakStroomSleutel(ACTOR);
    await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode);
    const code = JSON.parse(bijlageVan(smtp.received[0].raw)).terugmeld_code as string;
    meldAiosTerug(code, '!LEZEN');
    expect(aiosVerzendingen(x.periode)[0]).toMatchObject({ verstuurd: 0, mislukt: ['Cas Kok'], aandacht: true });
    expect(aiosVerzendingen(x.periode)[0].fout).toContain('niet lezen');
    meldAiosTerug(code, '1#0');
    expect(aiosVerzendingen(x.periode)[0]).toMatchObject({ verstuurd: 1, fout: null, aandacht: false });
  });

  it.each([
    ['1#0', null],
    ['!LEZEN', 'niet lezen'],
    [`!SCRIPT:${encodeURIComponent('{"error":{"code":"BadGateway"}}')}`, 'tijdelijk'],
    [`!SCRIPT:${encodeURIComponent('De sleutel moet 64 tekens zijn')}`, 'geen goede sleutel'],
    ['!SCRIPT:iets%20anders', 'Power Automate meldt: iets anders'],
    ['!SCRIPT:afgekapt%2', 'Power Automate meldt: afgekapt%2'],
    ['!SCRIPT:', 'niet ontsleutelen.'],
  ])('%s reads as %s', (tekst, verwacht) => {
    if (verwacht === null) expect(stroomFout(tekst)).toBeNull();
    else expect(stroomFout(tekst)).toContain(verwacht);
  });
});

describe('the test mail', () => {
  it('goes encrypted to the planner, and its report says whether it worked', async () => {
    const sleutel = maakStroomSleutel(ACTOR);
    expect(await stuurProef('ACHTERWACHT', 'planner@ward.test', SMTP_SINK_USER, stuurVersleuteld, ACTOR)).toEqual({ ok: true });
    const e = bijlageVan(smtp.received[0].raw);
    expect(JSON.parse(ontsleutelMetScript(sleutel, e))).toMatchObject({ soort: 'PROEF', berichten: [{ nr: 0, aan: 'planner@ward.test' }] });
    const code = JSON.parse(e).terugmeld_code as string;
    await bekijkProef('ACHTERWACHT');
    expect(proef('ACHTERWACHT')?.uitslag).toBe('WACHT');
    imap.inbox = [stroomMail(code, '!LEZEN')];
    await bekijkProef('ACHTERWACHT');
    expect(proef('ACHTERWACHT')).toMatchObject({ uitslag: 'MISLUKT', fout: expect.stringContaining('niet lezen') });
    imap.inbox.push(stroomMail(code, '1#0'));
    await bekijkProef('ACHTERWACHT');
    expect(proef('ACHTERWACHT')).toMatchObject({ uitslag: 'GELUKT', fout: null });
    expect(JSON.stringify(proef('ACHTERWACHT'))).not.toContain(hashToken(code));
    // From here on a report that stays away is worth a warning.
    expect(mailConfigStatus().meldt_terug).toBe(true);
  });
});
