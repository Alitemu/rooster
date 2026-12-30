/**
 * The AIOS's mail: the verzendlijst (lib/aiosVerzendlijst.ts), encrypted
 * (lib/stroomBericht.ts), to the Power Automate flow both diensten share.
 *
 * A copy of the sending in lib/verzendlijstMail.ts, not a change to it:
 * the achterwacht's mail code stays as it is (docs/development/diensten.md,
 * "Copied, not changed"). Shared with the achterwacht is only the Gmail
 * account the beheerder set in Mailinstellingen (read with
 * getStoredMailSettings, unchanged); the AIOS's flow mailbox, and the last
 * failure, are kept under keys of their own. The swap queue and
 * MAIL_UITGESCHAKELD work as for the achterwacht: MAIL_UITGESCHAKELD stops
 * this too.
 */

import nodemailer from 'nodemailer';
import { db } from '@/db/client';
import { getStoredMailSettings } from './appSettings';
import type { Verzendlijst } from './aiosVerzendlijst';
import type { AiosNieuweLinks } from './aiosUitnodigen';
import { aiosStroomMeldtTerug, beginAiosVerzending, bewaarAiosVoorOpnieuw, vergeetAiosVerzending, zetAiosZonderAdres } from './aiosVerzending';
import { metNamen } from './namen';
import { roosterbureauAdres } from './roosterbureauAdres';
import { mailTegengehouden, versleuteldeMail } from './stroomBericht';

const AAN = 'aios.mail.verzendlijst_aan';
const LAATSTE_FOUT = 'aios.mail.laatste_fout';
const CONTACT = 'aios.contact.planner';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function get(sleutel: string): string | undefined {
  return (
    db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(sleutel) as
      | { waarde: string }
      | undefined
  )?.waarde;
}

function zet(sleutel: string, waarde: string, actorId: string | null): void {
  db.prepare(
    `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op, gewijzigd_door)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op,
       gewijzigd_door = excluded.gewijzigd_door`
  ).run(sleutel, waarde, new Date().toISOString(), actorId);
}

/** The mailbox the AIOS's flow watches, or null. Also the address in the AIOS's swap dialog later on. */
export function aiosStroomAdres(): string | null {
  return get(AAN) ?? null;
}

/**
 * The address a participant mails when something is wrong in a voorlopig
 * roster: the AIOS planner's own, apart from the flow's mailbox (which the
 * flow reads, not a person), and from the achterwacht's. Set by the
 * beheerder, never in code.
 */
export function aiosContactAdres(): string | null {
  return get(CONTACT) ?? null;
}

export type AdresUitkomst = { ok: true } | { ok: false; message: string };

/** Saves (or with an empty value removes) the address participants mail about their voorlopige roster. */
export function bewaarAiosContactAdres(adres: string, actorId: string): AdresUitkomst {
  const schoon = adres.trim();
  if (schoon === '') {
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(CONTACT);
    return { ok: true };
  }
  if (schoon.length > 254 || !EMAIL.test(schoon)) {
    return { ok: false, message: 'Het contactadres van de planner is geen geldig e-mailadres.' };
  }
  zet(CONTACT, schoon, actorId);
  return { ok: true };
}

/** Saves (or with an empty value removes) the AIOS's flow mailbox. */
export function bewaarAiosStroomAdres(adres: string, actorId: string): AdresUitkomst {
  const schoon = adres.trim();
  if (schoon === '') {
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel IN (?, ?)').run(AAN, LAATSTE_FOUT);
    return { ok: true };
  }
  if (schoon.length > 254 || !EMAIL.test(schoon)) {
    return { ok: false, message: 'Het adres voor de verzendlijst van de AIOS is geen geldig e-mailadres.' };
  }
  db.transaction(() => {
    zet(AAN, schoon, actorId);
    // A new address: an earlier failure says nothing about it any more.
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(LAATSTE_FOUT);
  })();
  return { ok: true };
}

export interface AiosMailFout {
  op: string;
  melding: string;
  soort: string;
}

export function aiosMailFout(): AiosMailFout | null {
  const raw = get(LAATSTE_FOUT);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AiosMailFout;
  } catch {
    return null;
  }
}

const uitgeschakeld = () => process.env.MAIL_UITGESCHAKELD === 'true';

interface MailConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  to: string;
}

/** Gmail, unless SMTP_HOST/SMTP_PORT say otherwise (only the tests do). */
function server(): { host: string; port: number } {
  const port = parseInt(process.env.SMTP_PORT ?? '', 10);
  return { host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com', port: Number.isFinite(port) ? port : 465 };
}

/** The shared account and the AIOS's own flow mailbox, or null when either is missing. */
function readConfig(): MailConfig | null {
  if (uitgeschakeld()) return null;
  const account = getStoredMailSettings();
  const to = aiosStroomAdres();
  if (!account?.wachtwoord || !to) return null;
  return { ...server(), user: account.gebruiker, pass: account.wachtwoord.replace(/\s+/g, ''), to };
}

/** What the AIOS's page shows about their mail. */
export function aiosMailStatus(): {
  ingesteld: boolean;
  /** Nothing may go to the flow yet, whatever the account: why (2.102.0, lib/stroomBericht.ts mailTegengehouden). */
  tegengehouden: string | null;
  /** The dienst has names but no address of the roosterbureau: the swaps for them wait (2.103.0). */
  roosterbureau_ontbreekt: boolean;
  /** The Gmail account of Mailinstellingen is there. */
  account: boolean;
  uitgeschakeld: boolean;
  verzendlijst_aan: string | null;
  /** The address the AIOS mail about a voorlopig roster: the planner's own, apart from the flow's mailbox. */
  contact_planner: string | null;
  laatste_fout: AiosMailFout | null;
  /** AIOS swap mails waiting to go out (lib/aiosRuilMail.ts). */
  wachtrij: number;
  /** The flow reports back what it sent (lib/aiosVerzending.ts). */
  meldt_terug: boolean;
} {
  const account = getStoredMailSettings();
  return {
    ingesteld: readConfig() !== null,
    tegengehouden: mailTegengehouden('AIOS'),
    roosterbureau_ontbreekt: metNamen('AIOS') && !roosterbureauAdres('AIOS'),
    account: Boolean(account?.wachtwoord),
    uitgeschakeld: uitgeschakeld(),
    verzendlijst_aan: aiosStroomAdres(),
    contact_planner: aiosContactAdres(),
    laatste_fout: aiosMailFout(),
    meldt_terug: aiosStroomMeldtTerug(),
    // Counted here rather than imported from lib/aiosRuilMail.ts, which imports this module.
    wachtrij: (db.prepare(`SELECT COUNT(*) AS n FROM dienstrooster_aios_mail_queue WHERE COALESCE(json_extract(melding_json, '$.wachtTot'), '') <= ?`).get(new Date().toISOString()) as { n: number }).n,
  };
}

/** The sentence for a planner whose mail did not go: `wat`, and what has to happen first. */
export function geenAiosMail(wat: string): string {
  const tegen = mailTegengehouden('AIOS');
  return tegen ? `${wat}. ${tegen}` : `${wat}, omdat de mail voor de AIOS nog niet is ingesteld. Dat doet de beheerder bij Mailinstellingen.`;
}

/** Whether a verzendlijst can go to the flow. */
export function aiosMailIngesteld(): boolean {
  return readConfig() !== null && mailTegengehouden('AIOS') === null;
}

function uitleg(error: unknown): string {
  const code = (error as { code?: string }).code;
  if (code === 'EAUTH') {
    return 'Gmail weigerde de inlog. Controleer het Gmail-account bij Mailinstellingen. Dat doet de beheerder.';
  }
  // A certificate this server does not trust arrives as ESOCKET too, and "no internet" then sends the
  // beheerder the wrong way: on a network that opens https on its way out, this is the likely cause (1.6.1).
  const origineel = String((error as { originalCode?: string }).originalCode ?? '') + ' ' + String((error as { message?: string }).message ?? '');
  if (/CERT|certificate|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(origineel)) {
    return (
      'De mailserver toont een certificaat dat deze server niet vertrouwt, dus er is niets verstuurd. ' +
      'Dat gebeurt als het netwerk versleuteld verkeer onderweg openmaakt. Het gebeurt ook als de klok van de server verkeerd staat. ' +
      'Vraag de IT-afdeling om verkeer naar smtp.gmail.com op poort 465 ongemoeid door te laten.'
    );
  }
  if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'EDNS') {
    return 'Gmail is niet bereikbaar. Controleer of de server verbinding heeft met internet.';
  }
  if (code === 'ETLS') {
    return 'Er kon geen versleutelde verbinding met de mailserver gemaakt worden, dus het wachtwoord is niet verstuurd.';
  }
  if (code === 'EENVELOPE') {
    return 'Gmail weigerde het adres van de stroom voor de AIOS. Controleer het bij de mailinstellingen van de AIOS.';
  }
  return 'Versturen via Gmail is mislukt.';
}

/** `geenAdres`: nobody in it has an address in the app. The mail server is fine, so the mails behind it can go (2.103.0). */
export type AiosMailUitkomst = { ok: true; aantal: number } | { ok: false; message: string; nietIngesteld?: true; geenAdres?: true };

function maakTransport(config: MailConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    // 465 speaks TLS from the first byte; 587/25 must upgrade, never plain.
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** The test mail of the encrypted flow (lib/stroomProef.ts), to the AIOS's flow mailbox. */
export async function stuurAiosVersleuteld(mail: { onderwerp: string; tekst: string; bestand: string; json: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  const config = readConfig();
  if (!config) return { ok: false, message: 'De mail voor de AIOS is nog niet ingesteld. Doe dat eerst bij Mailinstellingen.' };
  const transport = maakTransport(config);
  try {
    await transport.sendMail({ from: config.user, to: config.to, subject: mail.onderwerp, text: mail.tekst, attachments: [{ filename: mail.bestand, content: mail.json, contentType: 'application/json' }] });
    return { ok: true };
  } catch (error) {
    console.error('[aios-mail] proefbericht mislukt', error);
    return { ok: false, message: uitleg(error) };
  } finally {
    transport.close();
  }
}

/**
 * Sends one verzendlijst to the AIOS's flow. With `periodId` the app wants to hear what became of it
 * (2.31.0, lib/aiosVerzending.ts): every mail but a "Link kwijt?", where whoever asked is waiting for it. With
 * `links` the older links of who got it lapse then (2.33.0).
 */
export async function verstuurAiosVerzendlijst(lijst: Verzendlijst, periodId: string | null = null, links: AiosNieuweLinks | null = null): Promise<AiosMailUitkomst> {
  const tegen = mailTegengehouden('AIOS');
  if (tegen) return { ok: false, nietIngesteld: true, message: tegen };
  const config = readConfig();
  if (!config) {
    return {
      ok: false,
      nietIngesteld: true,
      message: uitgeschakeld()
        ? 'Versturen staat uit op deze installatie (MAIL_UITGESCHAKELD).'
        : 'De mail voor de AIOS is nog niet ingesteld. Daarvoor zijn het Gmail-account bij Mailinstellingen en het adres van de stroom voor de AIOS nodig.',
    };
  }
  const verzending = periodId ? beginAiosVerzending(periodId, lijst, links) : null;
  const terugmelden = verzending ? { code: verzending.code, aan: config.user } : null;
  const mail = versleuteldeMail(lijst, aiosContactAdres(), terugmelden);
  if (!mail.ok) {
    if (verzending) vergeetAiosVerzending(verzending.id);
    zet(LAATSTE_FOUT, JSON.stringify({ op: new Date().toISOString(), melding: mail.message, soort: lijst.soort }), null);
    return { ok: false, message: mail.message, ...(mail.geenAdres ? { geenAdres: true as const } : {}) };
  }
  if (verzending) {
    zetAiosZonderAdres(verzending.id, mail.zonderAdres);
    bewaarAiosVoorOpnieuw(verzending.id, mail.json);
  }
  const transport = maakTransport(config);
  try {
    await transport.sendMail({
      from: config.user,
      to: config.to,
      subject: mail.onderwerp,
      text: mail.tekst,
      attachments: [{ filename: mail.bestand, content: mail.json, contentType: 'application/json' }],
    });
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(LAATSTE_FOUT);
    // Sending works (again): swap mails that waited go now rather than at the next hourly run.
    // Imported when needed: lib/aiosRuilMail.ts imports this module.
    void import('./aiosRuilMail').then((m) => m.flushAiosNaVerzending()).catch(() => {});
    return { ok: true, aantal: lijst.aantal };
  } catch (error) {
    if (verzending) vergeetAiosVerzending(verzending.id);
    console.error(`[aios-mail] ${lijst.soort} failed`, error);
    const message = uitleg(error);
    zet(LAATSTE_FOUT, JSON.stringify({ op: new Date().toISOString(), melding: message, soort: lijst.soort }), null);
    return { ok: false, message };
  } finally {
    transport.close();
  }
}
