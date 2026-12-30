import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import vm from 'vm';
import { db } from '@/db/client';
import { buildVerzendlijst, naamInMail, type VerzendlijstBericht, type VerzendlijstSoort } from './verzendlijst';
import { buildVerzendlijst as buildAios, type VerzendlijstBericht as AiosBericht } from './aiosVerzendlijst';
import { sendVerzendlijst, mailConfigStatus, verzendlijstMailConfigured } from './verzendlijstMail';
import { aiosMailIngesteld, bewaarAiosContactAdres, bewaarAiosStroomAdres, verstuurAiosVerzendlijst } from './aiosMail';
import { saveContactPlanner } from './appSettings';
import { hashToken } from './auth';
import { controleerVerzendingen, meldTerug, verzendingen } from './verzending';
import { aiosVerzendingen, controleerAiosVerzendingen, meldAiosTerug } from './aiosVerzending';
import { raadTekst, uitslagTekst } from './verzendingTekst';
import { bewaarRoosterbureauAdres } from './roosterbureauAdres';
import { maakStroomSleutel, stroomSleutel, VERSLEUTELD_SUBJECT, versleutel } from './stroomBericht';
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

describe('a dienst with codenamen', () => {
  it('mails nothing, and the other dienst does not notice (2.102.0)', () => {
    if (!stroomSleutel()) maakStroomSleutel(ACTOR);
    expect([verzendlijstMailConfigured(), aiosMailIngesteld()]).toEqual([true, true]);
    zetStand('AIOS', 'CODENAMEN');
    expect([verzendlijstMailConfigured(), aiosMailIngesteld()]).toEqual([true, false]);
    zetStand('AIOS', 'NAMEN');
    zetStand('ACHTERWACHT', 'CODENAMEN');
    expect([verzendlijstMailConfigured(), aiosMailIngesteld()]).toEqual([false, true]);
  });
});
const bericht = (wie: string, ander: string, extra: Partial<VerzendlijstBericht> = {}): VerzendlijstBericht => ({
  soort: 'RUILVERZOEK',
  codenaam: wie,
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
      // Never three or four letters: random base64 holds those by chance now and then.
      for (const geheim of ['Anna de', 'Vries', 'Bo Bos', 'Cas Kok', 'ward.test', 'geheim', 'ruilen', 'Voorjaar', 'staf901', 'aios901']) expect(leesbaar).not.toContain(geheim);
    }
    expect(open(0)).toMatchObject({ dienst: 'ACHTERWACHT', soort: 'RUILVERZOEK', periode: 'Voorjaar 2099', aantal: 1, automatisch: false });
    expect(open(1)).toMatchObject({ dienst: 'AIOS', berichten: [{ aan: 'cas@ward.test' }] });
  });

  it('is nothing at all without a key, and the planner reads why', async () => {
    db.prepare("DELETE FROM dienstrooster_app_setting WHERE sleutel = 'stroom.sleutel'").run();
    for (const uit of [
      await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode),
      await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode),
    ]) {
      expect(uit.ok).toBe(false);
      expect((uit as { message: string }).message).toContain('sleutel');
    }
    expect(smtp.received).toHaveLength(0);
    expect(mailConfigStatus().tegengehouden).toContain('sleutel');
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
    // Nobody left: nothing goes out and nothing waits for a report. The message goes into the server's log: no name (2.101.0).
    const uit = await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode);
    expect(uit).toMatchObject({ ok: false, message: expect.stringContaining('Namen en adressen') });
    expect(JSON.stringify(uit)).not.toContain('Anna');
    expect(verzendingen(w.periode)).toHaveLength(1);
  });
});

describe('a dienst whose codenamen are not names yet (2.102.0)', () => {
  it('mails nothing, a key or not, and says where to go; the other dienst just mails', async () => {
    maakStroomSleutel(ACTOR);
    zetStand('ACHTERWACHT', 'CODENAMEN');
    const uit = await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode);
    expect(uit).toMatchObject({ ok: false, message: expect.stringContaining('Namen en adressen') });
    expect(mailConfigStatus()).toMatchObject({ tegengehouden: expect.stringContaining('Namen en adressen') });
    expect([smtp.received.length, verzendingen(w.periode).length]).toEqual([0, 0]);
    expect((await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode)).ok).toBe(true);

    zetStand('AIOS', 'CODENAMEN');
    zetStand('ACHTERWACHT', 'NAMEN');
    expect((await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode)).ok).toBe(false);
    expect((await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos')]), w.periode)).ok).toBe(true);
    expect(smtp.received).toHaveLength(2);
  });

  it('still sends the test mail: that is how the beheerder tries the flow first', async () => {
    maakStroomSleutel(ACTOR);
    zetStand('ACHTERWACHT', 'CODENAMEN');
    expect((await stuurProef('ACHTERWACHT', 'planner@ward.test', SMTP_SINK_USER, stuurVersleuteld, ACTOR)).ok).toBe(true);
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0].raw).toContain(`Subject: ${VERSLEUTELD_SUBJECT}`);
  });
});

describe('the time in the message (2.101.0)', () => {
  it('is when it was encrypted, however long the mail waited: the flow refuses an old one', async () => {
    maakStroomSleutel(ACTOR);
    await sendVerzendlijst({ ...lijst([bericht('Anna de Vries', 'Bo Bos')]), verstuurd_op: '2026-01-01T00:00:00.000Z' }, w.periode);
    expect(Math.abs(Date.now() - Date.parse(open().verstuurd_op))).toBeLessThan(60_000);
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
    ['!OUD', 'na meer dan twee dagen'],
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

describe('a mailing whose script failed (2.100.0)', () => {
  const BAD = `!SCRIPT:${encodeURIComponent('{"error":{"code":"BadGateway"}}')}`;
  const SLEUTELFOUT = `!SCRIPT:${encodeURIComponent('De sleutel klopt niet of de bijlage is beschadigd.')}`;
  const start = Date.now();
  const na = (minuten: number) => new Date(start + minuten * 60_000);
  const envelop = (n = -1) => JSON.parse(bijlageVan(smtp.received.at(n)!.raw)) as { terugmeld_code: string; gegevens: string };
  const HERINNERING = () => lijst([bericht('Anna de Vries', 'Bo Bos', { soort: 'HERINNERING' }), bericht('Bo Bos', 'Bo Bos', { soort: 'HERINNERING' })], 'HERINNERING');
  const stuur = async (l = HERINNERING()) => {
    maakStroomSleutel(ACTOR);
    await sendVerzendlijst(l, w.periode);
    return envelop();
  };
  const nu = () => verzendingen(w.periode).at(-1)!;
  const bewaard = () => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_verzending WHERE opnieuw_json IS NOT NULL').get() as { n: number }).n;

  it('goes again by itself with another code, twice at most, and a later success still counts', async () => {
    const eerste = await stuur();
    imap.inbox = [stroomMail(eerste.terugmeld_code, BAD)];
    await controleerVerzendingen(na(31));
    expect(smtp.received).toHaveLength(2);
    const tweede = envelop();
    expect(tweede.gegevens).toBe(eerste.gegevens);
    expect(tweede.terugmeld_code).not.toBe(eerste.terugmeld_code);
    expect(nu()).toMatchObject({ gemeld: false, fout: null, pogingen: 1, zonder_melding: 'NOG', aandacht: false });
    expect(uitslagTekst(nu())).toContain('poging 2 van 3');

    // The old failure is still in the mailbox and says nothing about this try.
    imap.inbox.push(stroomMail(tweede.terugmeld_code, BAD));
    await controleerVerzendingen(na(62));
    expect(smtp.received).toHaveLength(3);
    const derde = envelop();
    imap.inbox.push(stroomMail(derde.terugmeld_code, BAD));
    await controleerVerzendingen(na(93));
    expect(smtp.received).toHaveLength(3);
    expect(nu()).toMatchObject({ gemeld: true, pogingen: 2, probeert_opnieuw: false, mislukt: ['Anna de Vries', 'Bo Bos'], aandacht: true });
    expect(raadTekst(nu())).toBe('De app heeft het 2 keer opnieuw geprobeerd. Is het opgelost? Stuur de mail dan opnieuw.');

    // Somebody ran the flow again by hand, hours later.
    imap.inbox.push(stroomMail(derde.terugmeld_code, '1#0,1#1'));
    await controleerVerzendingen(na(124));
    expect(nu()).toMatchObject({ verstuurd: 2, fout: null, aandacht: false });
    expect(bewaard()).toBe(0);
  });

  it('does not go again when a second run succeeded, for a wrong key, or when the mailbox cannot be read', async () => {
    const goed = await stuur();
    imap.inbox = [stroomMail(goed.terugmeld_code, BAD), stroomMail(goed.terugmeld_code, '1#0,1#1')];
    await controleerVerzendingen(na(31));
    expect(nu()).toMatchObject({ verstuurd: 2, pogingen: 0 });
    const fout = await stuur();
    imap.inbox = [stroomMail(fout.terugmeld_code, SLEUTELFOUT)];
    await controleerVerzendingen(na(31));
    expect(smtp.received).toHaveLength(2);
    expect(bewaard()).toBe(0);
    const derde = await stuur();
    meldTerug(derde.terugmeld_code, BAD);
    expect(verzendingen(w.periode)[0].probeert_opnieuw).toBe(true);
    expect(raadTekst(verzendingen(w.periode)[0])).toContain('Verstuur de mail nu niet zelf');
    const poort = process.env.IMAP_PORT;
    process.env.IMAP_PORT = '1';
    await controleerVerzendingen(na(31));
    process.env.IMAP_PORT = poort;
    expect(smtp.received).toHaveLength(3);
  });

  it('stays as it was when Gmail refuses, and goes at the next look', async () => {
    const e = await stuur();
    imap.inbox = [stroomMail(e.terugmeld_code, BAD)];
    const poort = process.env.SMTP_PORT;
    process.env.SMTP_PORT = '1';
    await controleerVerzendingen(na(31));
    process.env.SMTP_PORT = poort;
    expect(nu()).toMatchObject({ pogingen: 0, probeert_opnieuw: true, aandacht: true });
    await controleerVerzendingen(na(62));
    expect(nu()).toMatchObject({ pogingen: 1, gemeld: false });
  });

  it('does not go again when it is out of date', async () => {
    // The planner sent the same reminder again; the request was withdrawn; the roster was withdrawn.
    for (const [soort, later] of [['HERINNERING', 'HERINNERING'], ['RUILVERZOEK', 'RUIL_INGETROKKEN'], ['ROOSTER_VOORLOPIG', 'ROOSTER_INGETROKKEN']] as const) {
      smtp.received.length = 0;
      const e = await stuur(lijst([bericht('Anna de Vries', 'Bo Bos', { soort })], soort));
      await sendVerzendlijst(lijst([bericht('Anna de Vries', 'Bo Bos', { soort: later })], later), w.periode);
      imap.inbox = [stroomMail(e.terugmeld_code, BAD)];
      await controleerVerzendingen(na(31));
      expect(smtp.received, soort).toHaveLength(2);
    }
    // Withdrawn and published again: "ingetrokken" now would send people the wrong way.
    smtp.received.length = 0;
    const weg = await stuur(lijst([bericht('Anna de Vries', 'Bo Bos', { soort: 'ROOSTER_INGETROKKEN' })], 'ROOSTER_INGETROKKEN'));
    await sendVerzendlijst(lijst([bericht('Bo Bos', 'Bo Bos', { soort: 'ROOSTER_VOORLOPIG' })], 'ROOSTER_VOORLOPIG'), w.periode);
    imap.inbox = [stroomMail(weg.terugmeld_code, BAD)];
    await controleerVerzendingen(na(31));
    expect(smtp.received).toHaveLength(2);
  });

  it('does go again when only some of them got it since, or when it is about something else', async () => {
    const gevallen = [
      // The reminder to both failed; one of them got it again by hand.
      [HERINNERING(), lijst([bericht('Bo Bos', 'Bo Bos', { soort: 'HERINNERING' })], 'HERINNERING')],
      // A withdrawn roster is told to the staff and to the roosterbureau in two mailings.
      [
        lijst([bericht('Anna de Vries', 'Bo Bos', { soort: 'ROOSTER_INGETROKKEN' })], 'ROOSTER_INGETROKKEN'),
        lijst([bericht('Bo Bos', 'Bo Bos', { soort: 'ROOSTER_INGETROKKEN' })], 'ROOSTER_INGETROKKEN'),
      ],
      // Another request to the same person.
      [lijst([bericht('Bo Bos', 'Anna de Vries')]), lijst([bericht('Bo Bos', 'Anna de Vries')])],
    ];
    for (const [eerst, later] of gevallen) {
      smtp.received.length = 0;
      const e = await stuur(eerst);
      await sendVerzendlijst(later, w.periode);
      imap.inbox = [stroomMail(e.terugmeld_code, BAD)];
      await controleerVerzendingen(na(31));
      expect(smtp.received, eerst.soort).toHaveLength(3);
    }
  });

  it('is kept without the code its report comes back with, in both diensten (2.102.0)', async () => {
    const code = (await stuur()).terugmeld_code;
    await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode);
    const codes = [code, envelop().terugmeld_code];
    const rijen = db.prepare('SELECT opnieuw_json FROM dienstrooster_verzending WHERE opnieuw_json IS NOT NULL').all() as Array<{ opnieuw_json: string }>;
    expect(rijen).toHaveLength(2);
    for (const r of rijen) for (const c of codes) expect(r.opnieuw_json).not.toContain(c);
  });

  it('is kept no longer than a day, nor past a new key', async () => {
    await stuur();
    expect(bewaard()).toBe(1);
    maakStroomSleutel(ACTOR);
    expect(bewaard()).toBe(0);
    await stuur();
    await controleerVerzendingen(na(25 * 60));
    expect(bewaard()).toBe(0);
  });

  it('does the same for the AIOS', async () => {
    maakStroomSleutel(ACTOR);
    await verstuurAiosVerzendlijst(aiosLijst('V'), x.periode);
    const aios = () => aiosVerzendingen(x.periode)[0];
    for (const [n, minuut] of [[1, 31], [2, 62], [2, 93]] as const) {
      imap.inbox.push(stroomMail(envelop().terugmeld_code, BAD));
      await controleerAiosVerzendingen(na(minuut));
      expect(aios().pogingen).toBe(n);
    }
    expect(smtp.received).toHaveLength(3);
    expect(aios()).toMatchObject({ mislukt: ['Cas Kok'], aandacht: true });
    imap.inbox.push(stroomMail(envelop().terugmeld_code, '1#0'));
    await controleerAiosVerzendingen(na(124));
    expect(aios()).toMatchObject({ verstuurd: 1, fout: null });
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
