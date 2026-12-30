import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';
import { db } from '@/db/client';
import { hashToken } from '@/lib/auth';
import { buildVerzendlijst, type VerzendlijstSoort } from './aiosVerzendlijst';
import { bewaarAiosStroomAdres, verstuurAiosVerzendlijst } from './aiosMail';
import { aiosControleNodig, aiosStroomMeldtTerug, aiosVerzendingen, aiosVoorlopigeMailOpen, beginAiosVerzending, controleerAiosVerzendingen, leesAiosUitslag, markeerAiosGecontroleerd, meldAiosTerug } from './aiosVerzending';
import { aiosLinkGrens, aiosPersoonlijkeLink } from './aiosUitnodigen';
import { meldTerug } from './verzending';
import { raadTekst, uitslagTekst } from './aiosVerzendingTekst';
import { postvakFout, vindTerugmeldingen } from './terugmeldPostvak';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload, mensenMetAdres, SMTP_SINK_USER, type SmtpSink } from '@/tests/smtpSink';
import { startImapSink, stroomMail, type ImapSink } from '@/tests/imapSink';

/**
 * The rules (2.31.0), the AIOS's own copy of lib/verzending.test.ts, plus that neither dienst takes the other's report:
 * - the app looks for the flow's report half an hour after a mailing, half an hour later once more, and only
 *   then warns, once, by mail to the flow's own mailbox;
 * - a report with the code of the mailing changes what the planner sees by itself; nobody has to click;
 * - as long as no report ever came in, nothing is warned about (a flow that does not know the code yet);
 * - the mailbox is only read: nothing is marked, moved or removed.
 *
 * Real servers on localhost for sending and for reading.
 */

let smtp: SmtpSink;
let imap: ImapSink;
const MIN = 60_000;
const START = Date.parse('2026-11-02T09:00:00.000Z');
const na = (minuten: number) => new Date(START + minuten * MIN);
let periodId: string;
let poolId: string;
let rulesetId: string;
let mensen: { weg: () => void };

beforeAll(async () => {
  smtp = await startSmtpSink();
  imap = await startImapSink();
});
afterAll(async () => {
  await smtp.close();
  await imap.close();
});

function ruimOp() {
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel IN ('aios.terugmelding.eerste_op', 'mail.postvak_fout', 'aios.mail.verzendlijst_aan', 'aios.mail.laatste_fout')`).run();
}

beforeEach(() => {
  configureSmtp(smtp);
  mensen = mensenMetAdres(['staf01', 'staf02', 'staf03', 'staf04', 'aios01']);
  smtp.received.length = 0;
  Object.assign(imap, { inbox: [], spam: [], logins: 0, wijzigingen: [], zoekopdrachten: [] });
  ruimOp();
  bewaarAiosStroomAdres('stroom-aios@example.test', null as never);
  rulesetId = crypto.randomUUID();
  poolId = crypto.randomUUID();
  periodId = crypto.randomUUID();
  db.prepare(`INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', datetime('now'))`).run(rulesetId);
  db.prepare(`INSERT INTO dienstrooster_pool (id, naam, type, ruleset_id, aangemaakt_op) VALUES (?, 'Pool', 'AIOS', ?, datetime('now'))`).run(poolId, rulesetId);
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period (id, pool_id, naam, start_datum, eind_datum, deadline, status, aangemaakt_op)
     VALUES (?, ?, 'Voorjaar 2099', '2099-03-02', '2099-04-26', '2099-02-01T17:00', 'OPEN', datetime('now'))`
  ).run(periodId, poolId);
});
afterEach(() => {
  clearSmtpConfig();
  mensen.weg();
  ruimOp();
  db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(periodId);
  db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(poolId);
  db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(rulesetId);
});

/** Sends a mailing at START and gives the code the flow got in its verzendlijst. */
async function verstuur(codenamen = ['staf01', 'staf02'], soort: VerzendlijstSoort = 'HERINNERING', op = na(0)): Promise<string> {
  const lijst = buildVerzendlijst(
    { soort, automatisch: false, periode: 'Voorjaar 2099' },
    codenamen.map((codenaam) => ({ soort, codenaam, onderwerp: 'Herinnering', tekst: 'Hallo' }))
  );
  expect((await verstuurAiosVerzendlijst(lijst, periodId)).ok).toBe(true);
  const { terugmeld_code, terugmeld_aan } = verzendlijstPayload(smtp.received.at(-1)!.raw);
  expect(terugmeld_aan).toBe(SMTP_SINK_USER);
  db.prepare('UPDATE dienstrooster_verzending SET verstuurd_op = ? WHERE code_hash = ?').run(op.toISOString(), hashToken(terugmeld_code!));
  smtp.received.length = 0;
  return terugmeld_code!;
}
/** A flow that reported before: from then on a missing report counts. */
const eerderGemeld = () =>
  db.prepare(`INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES ('aios.terugmelding.eerste_op', ?, ?)`).run(na(-5000).toISOString(), na(-5000).toISOString());

describe('the code in the verzendlijst', () => {
  it('goes along with a mailing of a period, and only its hash is kept', async () => {
    const code = await verstuur();
    expect(code).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(db.prepare('SELECT * FROM dienstrooster_verzending WHERE period_id = ?').all(periodId))).not.toContain(code);
    expect(aiosVerzendingen(periodId)).toMatchObject([{ soort: 'Herinneringen', aantal: 2, gemeld: false, aandacht: false }]);
  });

  it('stays out of a mail without a period (Link kwijt?): who asked is waiting for it and says so', async () => {
    const lijst = buildVerzendlijst({ soort: 'LINK_AANVRAAG', automatisch: true, periode: 'Voorjaar 2099' }, [{ soort: 'HERINNERING', codenaam: 'staf01', onderwerp: 'x', tekst: 'y' }]);
    await verstuurAiosVerzendlijst(lijst);
    expect(verzendlijstPayload(smtp.received.at(-1)!.raw)).toMatchObject({ terugmeld_code: null, terugmeld_aan: null });
    expect(aiosVerzendingen(periodId)).toEqual([]);
  });

  it('is forgotten when the mailing did not go out', async () => {
    configureSmtp(smtp, { wachtwoord: 'verkeerd' });
    const lijst = buildVerzendlijst({ soort: 'HERINNERING', automatisch: false, periode: 'Voorjaar 2099' }, [{ soort: 'HERINNERING', codenaam: 'staf01', onderwerp: 'x', tekst: 'y' }]);
    expect((await verstuurAiosVerzendlijst(lijst, periodId)).ok).toBe(false);
    expect(aiosVerzendingen(periodId)).toEqual([]);
  });
});

describe('looking for the report', () => {
  it('not before half an hour, then once more half an hour later, then every hour for a day', () => {
    const rij = (controles: number, laatste: number | null) => ({
      verstuurd_op: na(0).toISOString(),
      controles,
      laatste_controle_op: laatste === null ? null : na(laatste).toISOString(),
    });
    expect([29, 30].map((m) => aiosControleNodig(rij(0, null), na(m)))).toEqual([false, true]);
    expect([59, 60].map((m) => aiosControleNodig(rij(1, 30), na(m)))).toEqual([false, true]);
    expect([119, 120].map((m) => aiosControleNodig(rij(2, 60), na(m)))).toEqual([false, true]);
    expect([24 * 60, 24 * 60 + 1].map((m) => aiosControleNodig(rij(20, 60), na(m)))).toEqual([true, false]);
    // The server was off for days: the two looks still come, until two weeks later.
    expect([14 * 1440, 14 * 1440 + 1].map((m) => aiosControleNodig(rij(1, 30), na(m)))).toEqual([true, false]);
  });

  it('does not touch the mailbox while no mailing is due', async () => {
    await verstuur();
    await controleerAiosVerzendingen(na(29));
    expect(imap.logins).toBe(0);
  });

  it('confirms the mailing by itself, without a mail to anyone and without changing the mailbox', async () => {
    const code = await verstuur();
    imap.inbox = [stroomMail(code, '1staf01,1staf02')];
    expect(await controleerAiosVerzendingen(na(30))).toEqual({ bevestigd: 1, gewaarschuwd: 0 });
    const [v] = aiosVerzendingen(periodId);
    expect(v).toMatchObject({ gemeld: true, verstuurd: 2, aandacht: false });
    expect(uitslagTekst(v)).toBe('Alle 2 mails zijn verstuurd.');
    expect(imap.wijzigingen).toEqual([]);
    // Confirmed: no more looking.
    await controleerAiosVerzendingen(na(60));
    expect(imap.logins).toBe(1);
    expect(smtp.received).toEqual([]);
  });

  it('finds a report that Gmail took for spam', async () => {
    const code = await verstuur();
    imap.spam = [stroomMail(code, '1staf01,1staf02')];
    await controleerAiosVerzendingen(na(30));
    expect(aiosVerzendingen(periodId)[0].gemeld).toBe(true);
  });

  it('warns the flow mailbox after the second look, once, and says it on the page', async () => {
    eerderGemeld();
    await verstuur();
    expect(await controleerAiosVerzendingen(na(30))).toEqual({ bevestigd: 0, gewaarschuwd: 0 });
    expect(smtp.received).toEqual([]);
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(false);

    expect(await controleerAiosVerzendingen(na(60))).toEqual({ bevestigd: 0, gewaarschuwd: 1 });
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0].to).toEqual(['stroom-aios@example.test']);
    // Not a verzendlijst: the flow must not start on it.
    expect(smtp.received[0].raw).toContain('Subject: Dienstrooster AIOS: verzending niet bevestigd');
    expect(smtp.received[0].raw).not.toContain('staf01');
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(true);

    await controleerAiosVerzendingen(na(120));
    expect(smtp.received).toHaveLength(1);
  });

  it('takes a report that comes after the warning', async () => {
    eerderGemeld();
    const code = await verstuur();
    await controleerAiosVerzendingen(na(30));
    await controleerAiosVerzendingen(na(60));
    imap.inbox = [stroomMail(code, '1staf01,1staf02')];
    expect(await controleerAiosVerzendingen(na(120))).toEqual({ bevestigd: 1, gewaarschuwd: 0 });
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(false);
  });

  it('warns about nothing while the flow never reported: it may not know the code yet', async () => {
    await verstuur();
    await controleerAiosVerzendingen(na(30));
    await controleerAiosVerzendingen(na(60));
    expect(smtp.received).toEqual([]);
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(false);
  });

  it('says in the warning that the mailbox could not be read, and keeps why for the planner', async () => {
    eerderGemeld();
    await verstuur();
    const poort = process.env.IMAP_PORT;
    process.env.IMAP_PORT = '1';
    try {
      await controleerAiosVerzendingen(na(30));
      await controleerAiosVerzendingen(na(60));
    } finally {
      process.env.IMAP_PORT = poort;
    }
    expect(postvakFout()).toEqual({ melding: expect.stringContaining('imap.gmail.com op poort 993'), op: na(60).toISOString() });
    expect(smtp.received[0].raw).toContain('kon het postvak niet lezen');
    await controleerAiosVerzendingen(na(120));
    expect(postvakFout()).toBeNull();
  });

  it('looks twice and warns when the server was off for days after the mailing', async () => {
    eerderGemeld();
    await verstuur();
    expect((await controleerAiosVerzendingen(na(3 * 1440))).gewaarschuwd).toBe(0);
    expect((await controleerAiosVerzendingen(na(3 * 1440 + 30))).gewaarschuwd).toBe(1);
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(true);
    // It searches from the day before that mailing, not only the last day.
    const dag = na(-1440).toISOString();
    const maand = new Date(dag).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    expect(imap.zoekopdrachten.at(-1)).toMatch(new RegExp(`SINCE 0?${Number(dag.slice(8, 10))}-${maand}-${dag.slice(0, 4)}`));
  });

  it('goes on looking for a mailing the planner ticked off, without a warning', async () => {
    eerderGemeld();
    const code = await verstuur();
    await controleerAiosVerzendingen(na(30));
    markeerAiosGecontroleerd(periodId, aiosVerzendingen(periodId)[0].id);
    expect((await controleerAiosVerzendingen(na(60))).gewaarschuwd).toBe(0);
    imap.inbox = [stroomMail(code, '1staf01,1staf02')];
    expect((await controleerAiosVerzendingen(na(120))).bevestigd).toBe(1);
    expect(aiosVerzendingen(periodId)[0]).toMatchObject({ gemeld: true, aandacht: false });
  });

  it('says what is known of a mailing without a report', async () => {
    await verstuur();
    const zegt = () => uitslagTekst(aiosVerzendingen(periodId)[0]);
    // The flow never reported: nothing is expected, so nothing sounds as if it went wrong.
    expect(zegt()).toBe('Naar de stroom gestuurd.');
    eerderGemeld();
    expect(zegt()).toBe('Naar de stroom gestuurd. Nog niet bevestigd.');
    await controleerAiosVerzendingen(na(30));
    await controleerAiosVerzendingen(na(60));
    expect(zegt()).toBe('De stroom heeft niet bevestigd dat deze mails zijn verstuurd.');
  });

  it('sends the warning at the next look when it could not go out', async () => {
    eerderGemeld();
    await verstuur();
    await controleerAiosVerzendingen(na(30));
    const poort = process.env.SMTP_PORT;
    process.env.SMTP_PORT = '1';
    expect((await controleerAiosVerzendingen(na(60))).gewaarschuwd).toBe(0);
    process.env.SMTP_PORT = poort;
    expect((await controleerAiosVerzendingen(na(120))).gewaarschuwd).toBe(1);
  });

  it('leaves a period in the prullenbak alone, and an installation that may not mail', async () => {
    await verstuur();
    db.prepare('UPDATE dienstrooster_schedule_period SET verwijderd_op = ? WHERE id = ?').run(na(1).toISOString(), periodId);
    await controleerAiosVerzendingen(na(30));
    db.prepare('UPDATE dienstrooster_schedule_period SET verwijderd_op = NULL WHERE id = ?').run(periodId);
    process.env.MAIL_UITGESCHAKELD = 'true';
    await controleerAiosVerzendingen(na(30));
    delete process.env.MAIL_UITGESCHAKELD;
    expect(imap.logins).toBe(0);
  });
});

describe('what a report says', () => {
  it('names who was missed and why', async () => {
    const code = await verstuur(['staf01', 'staf02', 'staf03', 'staf04']);
    imap.inbox = [stroomMail(code, '1staf01,0staf02,2staf03')];
    await controleerAiosVerzendingen(na(30));
    const [v] = aiosVerzendingen(periodId);
    expect(v.aandacht).toBe(true);
    expect(uitslagTekst(v)).toBe(
      '1 van de 4 mails verstuurd. Geen geldig adres voor: staf03. Versturen mislukt: staf02. Niet in het rapport van de stroom: staf04.'
    );
    expect(raadTekst(v)).toContain('Vul het adres aan');
    expect(markeerAiosGecontroleerd(crypto.randomUUID(), v.id)).toBe(false);
    expect(markeerAiosGecontroleerd(periodId, v.id)).toBe(true);
    expect(aiosVerzendingen(periodId)[0].aandacht).toBe(false);
  });

  it('counts only a code the app gave out, for people of that mailing', async () => {
    const code = await verstuur();
    expect(meldAiosTerug('0'.repeat(64), '1staf01')).toBe(false);
    expect(meldAiosTerug(code, '1iemandanders')).toBe(false);
    expect(aiosVerzendingen(periodId)[0].gemeld).toBe(false);
  });

  it("is not taken by the achterwacht: a code belongs to one dienst", async () => {
    const lijst = buildVerzendlijst({ soort: 'HERINNERING', automatisch: false, periode: 'Voorjaar 2099' }, [
      { soort: 'HERINNERING', codenaam: 'aios01', onderwerp: 'x', tekst: 'y' },
    ]);
    const { code } = beginAiosVerzending(periodId, lijst);
    expect(meldTerug(code, '1aios01')).toBe(false);
    expect(meldAiosTerug(code, '1aios01')).toBe(true);
  });

  it('never takes back that someone was mailed when the flow ran again', async () => {
    const code = await verstuur();
    meldAiosTerug(code, '1staf01,0staf02');
    meldAiosTerug(code, '0staf01,1staf02');
    expect(aiosVerzendingen(periodId)[0]).toMatchObject({ verstuurd: 2, mislukt: [] });
  });

  it('reads a codenaam with a comma, a bracket or an accent, and the worse of two outcomes', () => {
    const namen = ['Jan, de 2e', 'a]]b', 'Zoë', "d'Artagnan"];
    const tekst = namen.map((n) => `1${encodeURIComponent(n)}`).join(',');
    expect(vindTerugmeldingen(`<p>[[${'a'.repeat(64)}|${tekst.replace("'", '&#39;')}]]</p>`)).toEqual([{ code: 'a'.repeat(64), uitslag: tekst }]);
    expect(leesAiosUitslag(tekst, namen)).toEqual({ 'Jan, de 2e': '1', 'a]]b': '1', Zoë: '1', "d'Artagnan": '1' });
    expect(leesAiosUitslag('1staf01,0staf01,1staf01,9staf01,1%', ['staf01'])).toEqual({ staf01: '0' });
  });
});

describe('loose mails and what waits for a report (2.32.0)', () => {
  it('a mail about a swap is looked into too, apart from the mailings, and cannot be sent again', async () => {
    const code = await verstuur(['staf01'], 'RUILVERZOEK');
    meldAiosTerug(code, '0staf01');
    const v = aiosVerzendingen(periodId)[0];
    expect(v).toMatchObject({ los: true, aandacht: true, mislukt: ['staf01'] });
    expect(raadTekst(v)).toBe('Laat deze mensen zelf weten waar de mail over ging.');
    await verstuur(['staf01'], 'HERINNERING');
    expect(aiosVerzendingen(periodId).find((x) => x.soort === 'Herinneringen')!.los).toBe(false);
  });

  it('not a warning per swap while the flow is off: at most one in twelve hours, and none is forgotten', async () => {
    const eerste = await verstuur(['staf01'], 'HERINNERING', na(-600));
    meldAiosTerug(eerste, '1staf01', na(-590));
    await verstuur(['staf01'], 'RUILVERZOEK', na(0));
    await controleerAiosVerzendingen(na(31));
    expect((await controleerAiosVerzendingen(na(62))).gewaarschuwd).toBe(1);
    await verstuur(['staf02'], 'RUILVERZOEK', na(60));
    await controleerAiosVerzendingen(na(95));
    expect((await controleerAiosVerzendingen(na(126))).gewaarschuwd).toBe(0);
    // A mailing to everyone is said at once, and takes the other along.
    await verstuur(['staf01', 'staf02'], 'HERINNERING', na(130));
    await controleerAiosVerzendingen(na(161));
    expect((await controleerAiosVerzendingen(na(192))).gewaarschuwd).toBe(2);
  });

  it('says why the voorlopig mail holds up definitief', async () => {
    expect(aiosVoorlopigeMailOpen(periodId, false)).toContain('is niet verstuurd');
    // Nothing known of it: no reason to hold anything up.
    expect(aiosVoorlopigeMailOpen(periodId, true)).toBeNull();
    const code = await verstuur(['staf01', 'staf02'], 'ROOSTER_VOORLOPIG');
    expect(aiosVoorlopigeMailOpen(periodId, true)).toBeNull(); // the flow never reported
    const oud = await verstuur(['staf01'], 'HERINNERING', na(-60));
    meldAiosTerug(oud, '1staf01');
    expect(aiosVoorlopigeMailOpen(periodId, true)).toContain('nog niet bevestigd');
    meldAiosTerug(code, '1staf01,2staf02');
    expect(aiosVoorlopigeMailOpen(periodId, true)).toContain('niet bij iedereen aangekomen');
    meldAiosTerug(code, '1staf02');
    expect(aiosVoorlopigeMailOpen(periodId, true)).toBeNull();
    expect(aiosStroomMeldtTerug()).toBe(true);
  });
});

describe('the older links lapse once the mail is known to have gone (2.33.0)', () => {
  it('only of whom the flow says was mailed, only of that kind, only from before the mail', () => {
    const persoon = (codenaam: string) => {
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(id, codenaam);
      return id;
    };
    const naam = (n: string) => `link-${n}-${periodId.slice(0, 6)}`;
    const [a, b] = [persoon(naam('a')), persoon(naam('b'))];
    const werkend = (id: string, soort = 'ROOSTER') =>
      (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person_access_link WHERE person_id = ? AND soort = ? AND ingetrokken_op IS NULL').get(id, soort) as { n: number }).n;
    try {
      for (const id of [a, b]) {
        aiosPersoonlijkeLink(id, periodId, 'https://rooster.test', 'ROOSTER');
        aiosPersoonlijkeLink(id, periodId, 'https://rooster.test', 'RUIL');
      }
      const grens = aiosLinkGrens();
      for (const id of [a, b]) aiosPersoonlijkeLink(id, periodId, 'https://rooster.test', 'ROOSTER');
      const lijst = buildVerzendlijst(
        { soort: 'HERINNERING', automatisch: false, periode: 'Voorjaar 2099' },
        [naam('a'), naam('b')].map((codenaam) => ({ soort: 'HERINNERING' as const, codenaam, onderwerp: 'x', tekst: 'y' }))
      );
      const { code } = beginAiosVerzending(periodId, lijst, { soort: 'ROOSTER', grens });
      expect([werkend(a), werkend(b)]).toEqual([2, 2]);
      meldAiosTerug(code, `1${naam('a')},0${naam('b')}`);
      expect([werkend(a), werkend(b)]).toEqual([1, 2]);
      expect([werkend(a, 'RUIL'), werkend(b, 'RUIL')]).toEqual([1, 1]);
      // The flow ran again and reached b now.
      meldAiosTerug(code, `1${naam('b')}`);
      expect([werkend(a), werkend(b)]).toEqual([1, 1]);
    } finally {
      db.prepare('DELETE FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').run(periodId);
      db.prepare('DELETE FROM dienstrooster_person WHERE id IN (?, ?)').run(a, b);
    }
  });

  it('never leaves someone without a link: the new one was revoked before the flow confirmed', () => {
    const id = crypto.randomUUID();
    const naam = `link-weg-${periodId.slice(0, 6)}`;
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(id, naam);
    try {
      aiosPersoonlijkeLink(id, periodId, 'https://rooster.test');
      const grens = aiosLinkGrens();
      aiosPersoonlijkeLink(id, periodId, 'https://rooster.test');
      const lijst = buildVerzendlijst({ soort: 'HERINNERING', automatisch: false, periode: 'Voorjaar 2099' }, [
        { soort: 'HERINNERING', codenaam: naam, onderwerp: 'x', tekst: 'y' },
      ]);
      const { code } = beginAiosVerzending(periodId, lijst, { soort: 'ROOSTER', grens });
      db.prepare('UPDATE dienstrooster_person_access_link SET ingetrokken_op = ? WHERE person_id = ? AND rowid > ?').run(na(0).toISOString(), id, grens);
      expect(meldAiosTerug(code, `1${naam}`)).toBe(true);
      expect(db.prepare('SELECT ingetrokken_op FROM dienstrooster_person_access_link WHERE person_id = ? AND rowid <= ?').all(id, grens)).toEqual([{ ingetrokken_op: null }]);
    } finally {
      db.prepare('DELETE FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').run(periodId);
      db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
    }
  });
});
