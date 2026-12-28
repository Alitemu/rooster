/**
 * The report of the flow, read from the Gmail account (2.31.0), and the warning by mail when it stays
 * away. Shared by both diensten, as the Gmail account is; what a report means is each dienst's own
 * (lib/verzending.ts, lib/aiosVerzending.ts).
 *
 * The flow runs at Microsoft and cannot reach the app on the internal network, so it mails: subject
 * TERUGMELD_SUBJECT, and in the text [[code|1staf01,0staf02]], the code of the mailing and the outcome per
 * codenaam. For an encrypted mailing (2.99.0) numbers, never names: [[code|1#0,0#1]], or [[code|!SCRIPT:...]] when
 * nothing could be sent (stroomFout). Only a mail with a code the app gave out counts; who sent it does not matter, as nobody else has
 * the code. The mailbox is opened read-only: nothing is marked or removed.
 */

import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import PostalMime from 'postal-mime';
import { db } from '@/db/client';
import { getStoredMailSettings } from '@/lib/appSettings';

/** Must match the subject the flow gives its mail (docs/verzendlijst-power-automate.md, stap 4f). */
export const TERUGMELD_SUBJECT = 'DIENSTROOSTER-TERUGMELDING';
/** Why the last look failed, kept until one succeeds: the planner sees why nothing is confirmed. */
const FOUT = 'mail.postvak_fout';
/** The newest reports are enough: one per mail to the flow, also per swap mail (2.32.0), and one is waited for a day. */
const MAX_MAILS = 200;
const MAX_BYTES = 200_000;

export interface PostvakFout {
  melding: string;
  op: string;
}

export interface Terugmelding {
  code: string;
  uitslag: string;
}

/**
 * The reports in the text of a mail, plain or HTML. Pure. Anyone can mail this address: neither pattern may pass
 * over its own opening sign, or a mail full of "<" keeps the server busy for minutes.
 */
export function vindTerugmeldingen(tekst: string): Terugmelding[] {
  return [...tekst.replace(/<[^<>]*>/g, '').matchAll(/\[\[([0-9a-f]{64})\|([^[\]]*)\]\]/g)].map((m) => ({
    code: m[1],
    // uriComponent leaves an apostrophe as it is, and HTML may write that as an entity.
    uitslag: m[2].replace(/&nbsp;|\s/g, '').replace(/&#39;|&#x27;|&apos;/gi, "'"),
  }));
}

const VASTE_FOUTEN = /sleutel klopt niet|bijlage is beschadigd|64 tekens|geen versleutelde bijlage/i;

/**
 * Whether sending the same mailing again makes sense (2.100.0): only when the script failed, because then the flow
 * sent nothing at all, and not for a wrong key or attachment, which stays wrong.
 */
export function scriptOpnieuw(uitslag: string): boolean {
  if (!uitslag.startsWith('!SCRIPT:')) return false;
  let detail = uitslag;
  try {
    detail = decodeURIComponent(uitslag);
  } catch {
    // Cut off halfway a character: as it came.
  }
  return !VASTE_FOUTEN.test(detail);
}

/**
 * What the flow says went wrong before anything was sent (2.99.0), in words for the screen, or null for an
 * ordinary report. The flow writes `!SCRIPT:` with what Power Automate said about the decryption, or `!LEZEN`
 * when the decrypted list could not be read: then no details, they would hold the list itself. `!OUD` (2.101.0): the
 * attachment was encrypted more than two days ago, so somebody may have offered an old one again.
 */
export function stroomFout(uitslag: string): string | null {
  if (!uitslag.startsWith('!')) return null;
  if (uitslag === '!OUD') return 'De stroom kreeg deze mail pas na meer dan twee dagen en heeft hem daarom niet verstuurd.';
  if (!uitslag.startsWith('!SCRIPT:')) return 'De stroom kon de ontsleutelde lijst niet lezen of niet afwerken. Bekijk in Power Automate de laatste uitvoering.';
  let detail = uitslag.slice('!SCRIPT:'.length);
  try {
    detail = decodeURIComponent(detail);
  } catch {
    // Cut off halfway a character: as it came.
  }
  if (/sleutel klopt niet|bijlage is beschadigd/i.test(detail)) return 'De sleutel in de stroom is niet dezelfde als in de app. Een andere mogelijkheid is dat de bijlage onderweg beschadigd raakte. Zet de sleutel uit de app opnieuw in de stap Script uitvoeren.';
  if (/64 tekens/.test(detail)) return 'In de stap Script uitvoeren staat geen goede sleutel. Kopieer hem opnieuw uit de app.';
  if (/geen versleutelde bijlage/i.test(detail)) return 'De stroom gaf iets anders dan de bijlage aan het script. Controleer het veld bijlage in de stap Script uitvoeren.';
  if (/BadGateway|GatewayTimeout|ServiceUnavailable|TooManyRequests|\b(429|502|503|504|524)\b|time[d ]*out/i.test(detail)) return 'Microsoft kon het script niet uitvoeren. Dat is meestal tijdelijk.';
  return `De stroom kon de bijlage niet ontsleutelen.${detail.trim() ? ` Power Automate meldt: ${detail.trim().slice(0, 200)}` : ''}`;
}

/** The shared Gmail account, or null: not set up, unreadable, or a test installation that may not touch it. */
function account(): { user: string; pass: string } | null {
  if (process.env.MAIL_UITGESCHAKELD === 'true') return null;
  const opgeslagen = getStoredMailSettings();
  if (!opgeslagen?.wachtwoord) return null;
  return { user: opgeslagen.gebruiker, pass: opgeslagen.wachtwoord.replace(/\s+/g, '') };
}

/** Why the last look failed and when that was: without a mailing to look for, the app does not look again. */
export function postvakFout(): PostvakFout | null {
  return (
    (db.prepare('SELECT waarde AS melding, gewijzigd_op AS op FROM dienstrooster_app_setting WHERE sleutel = ?').get(FOUT) as PostvakFout | undefined) ?? null
  );
}

export function postvakIngesteld(): boolean {
  return account() !== null;
}

function uitleg(error: unknown): string {
  const e = error as { authenticationFailed?: boolean; code?: string; message?: string };
  if (e.authenticationFailed) return 'Gmail weigerde de inlog om het postvak te lezen. Controleer het app-wachtwoord bij Mailinstellingen.';
  if (/CERT|certificate|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(`${e.code ?? ''} ${e.message ?? ''}`)) {
    return 'Gmail toont een certificaat dat deze server niet vertrouwt. Vraag de IT-afdeling om verkeer naar imap.gmail.com op poort 993 ongemoeid door te laten.';
  }
  return 'Het postvak van Gmail is niet bereikbaar. Vraag de IT-afdeling of de server verbinding mag maken met imap.gmail.com op poort 993.';
}

export type PostvakUitkomst = { ok: true; terugmeldingen: Terugmelding[] } | { ok: false; message: string };

/** Every report since a day before `sinds` (a search by date knows no time zone), from the inbox and from spam. */
export async function leesTerugmeldingen(sinds: Date, now: Date = new Date()): Promise<PostvakUitkomst> {
  const wie = account();
  if (!wie) return { ok: false, message: 'Het Gmail-account is niet ingesteld bij Mailinstellingen.' };
  // Encrypted from the first byte. IMAP_HOST and IMAP_PORT exist only for the tests (tests/imapSink.ts).
  const client = new ImapFlow({
    host: process.env.IMAP_HOST?.trim() || 'imap.gmail.com',
    port: Number(process.env.IMAP_PORT) || 993,
    secure: true,
    auth: wie,
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  // A connection that drops emits this as well as failing the call below; without a listener it ends the server.
  client.on('error', () => {});
  try {
    await client.connect();
    const spam = (await client.list()).find((m) => m.specialUse === '\\Junk')?.path;
    const terugmeldingen: Terugmelding[] = [];
    for (const map of ['INBOX', ...(spam ? [spam] : [])]) {
      await client.mailboxOpen(map, { readOnly: true });
      const uids = await client.search({ since: new Date(sinds.getTime() - 86_400_000), subject: TERUGMELD_SUBJECT }, { uid: true });
      if (!uids || uids.length === 0) continue;
      for await (const mail of client.fetch(uids.slice(-MAX_MAILS), { source: { maxLength: MAX_BYTES } }, { uid: true })) {
        if (!mail.source) continue;
        const { text, html } = await PostalMime.parse(mail.source).catch(() => ({ text: '', html: '' }));
        terugmeldingen.push(...vindTerugmeldingen(`${text ?? ''}\n${html ?? ''}`));
      }
    }
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(FOUT);
    return { ok: true, terugmeldingen };
  } catch (error) {
    console.error('[terugmelding] postvak lezen mislukt', error);
    const message = uitleg(error);
    db.prepare(
      `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op) VALUES (?, ?, ?)
       ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op`
    ).run(FOUT, message, now.toISOString());
    return { ok: false, message };
  } finally {
    client.close();
  }
}

/** A warning to a mailbox of the operator's own, which the beheerder set. False when it did not go out. */
export async function stuurWaarschuwing(aan: string, onderwerp: string, tekst: string): Promise<boolean> {
  const wie = account();
  if (!wie) return false;
  const port = parseInt(process.env.SMTP_PORT ?? '', 10) || 465;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
    port,
    // 465 speaks TLS from the first byte; anything else must upgrade, never plain.
    secure: port === 465,
    requireTLS: port !== 465,
    auth: wie,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({ from: wie.user, to: aan, subject: onderwerp, text: tekst });
    return true;
  } catch (error) {
    console.error('[terugmelding] waarschuwing versturen mislukt', error);
    return false;
  } finally {
    transport.close();
  }
}
