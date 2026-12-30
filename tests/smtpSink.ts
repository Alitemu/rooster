/**
 * A real SMTP server on localhost for tests that send mail (CLAUDE.md: no
 * mocks). It accepts one account, SMTP_SINK_USER / SMTP_SINK_PASSWORD, and
 * keeps every message it receives.
 */

import { SMTPServer } from 'smtp-server';
import type { AddressInfo } from 'net';
import crypto from 'crypto';
import { db } from '@/db/client';
import { standSleutel, type NaamDienst } from '@/db/namenZetten';
import { aiosContactAdres } from '@/lib/aiosMail';
import { deleteMailSettings, getContactPlanner, saveMailSettings, zetInstelling } from '@/lib/appSettings';
import { roosterbureauAdres } from '@/lib/roosterbureauAdres';
import { stroomSleutel, type StroomMail } from '@/lib/stroomBericht';
import { encryptSetting } from '@/lib/settingsCrypto';
import { bijlageVan } from './officeScript';

export const SMTP_SINK_USER = 'rooster@example.test';
export const SMTP_SINK_PASSWORD = 'app-wachtwoord';
/**
 * A second account shaped like what the app's Mailinstellingen accept: a Gmail address and a 16-letter app
 * password. With an underscore, which Gmail does not allow in a username: it can be nobody's real account
 * (the repository holds no e-mail address of anyone, app/geenEchteAdressen.test.ts).
 */
export const SMTP_SINK_GMAIL_USER = 'dienstrooster_test@gmail.com';
export const SMTP_SINK_GMAIL_PASSWORD = 'abcdefghijklmnop';

export interface ReceivedMail {
  from: string;
  to: string[];
  raw: string;
}

export interface SmtpSink {
  port: number;
  received: ReceivedMail[];
  /** Every login attempt, so a test can see that none happened. */
  logins: string[];
  close(): Promise<void>;
}

/**
 * `starttls: false` makes a server that never offers encryption: the app
 * must then refuse to log in at all (lib/verzendlijstMail.ts requireTLS).
 * With STARTTLS the server uses smtp-server's own self-signed certificate,
 * which configureSmtpServerOnly tells Node to accept for the test.
 */
export async function startSmtpSink(
  opts: {
    starttls?: boolean;
    /** Refuse the messages this matches (the raw MIME text), the way a server turns one mail down. */
    refuse?: (raw: string) => boolean;
  } = {}
): Promise<SmtpSink> {
  const received: ReceivedMail[] = [];
  const logins: string[] = [];
  const server = new SMTPServer({
    authOptional: false,
    allowInsecureAuth: opts.starttls === false,
    disabledCommands: opts.starttls === false ? ['STARTTLS'] : [],
    logger: false,
    onAuth(auth, _session, callback) {
      logins.push(auth.username ?? '');
      const ok =
        (auth.username === SMTP_SINK_USER && auth.password === SMTP_SINK_PASSWORD) ||
        (auth.username === SMTP_SINK_GMAIL_USER && auth.password === SMTP_SINK_GMAIL_PASSWORD);
      if (ok) {
        callback(null, { user: auth.username });
      } else {
        callback(new Error('Invalid login'));
      }
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (opts.refuse?.(raw)) {
          callback(new Error('Message refused'));
          return;
        }
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw,
        });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.server.address() as AddressInfo).port,
    received,
    logins,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * Points lib/verzendlijstMail.ts at the sink: the server through
 * SMTP_HOST/SMTP_PORT (which only tests set), the account the way the app
 * stores it (lib/appSettings.ts). saveMailSettings does not check for
 * Gmail - only the route does - so the sink's own account works here.
 */
export function configureSmtp(
  sink: SmtpSink,
  overrides: { gebruiker?: string; wachtwoord?: string; aan?: string } = {}
) {
  configureSmtpServerOnly(sink);
  saveMailSettings(
    {
      gebruiker: overrides.gebruiker ?? SMTP_SINK_USER,
      // Pasted the way Google shows an app password: in groups with spaces.
      wachtwoord: overrides.wachtwoord ?? 'app-wacht woord',
      verzendlijstAan: overrides.aan ?? 'stroom@example.test',
    },
    null
  );
  maakMailklaar();
}

/**
 * What both diensten need before anything goes to the flow (lib/stroomBericht.ts): names, a key and addresses. Whoever
 * a test adds gets an address, and "Vn-" with their codenaam as voornaam, so the greeting to the reader and the
 * name of a colleague are told apart (`verzendlijstPayload`). The trigger lives in this connection only.
 */
export function maakMailklaar() {
  for (const dienst of ['ACHTERWACHT', 'AIOS'] as const) {
    zetInstelling(standSleutel(dienst), 'NAMEN', null);
    if (!roosterbureauAdres(dienst)) zetInstelling(`namen.roosterbureau.${dienst}`, `roosterbureau-${dienst.toLowerCase()}@adres.test`, null);
  }
  if (!stroomSleutel()) zetInstelling('stroom.sleutel', encryptSetting(crypto.randomBytes(32).toString('hex')), null);
  const vul = `UPDATE dienstrooster_person SET email = COALESCE(email, lower(id) || '@adres.test'), voornaam = COALESCE(voornaam, 'Vn-' || codenaam) WHERE rol = 'DEELNEMER'`;
  db.exec(`${vul};
    CREATE TEMP TRIGGER IF NOT EXISTS test_adres AFTER INSERT ON main.dienstrooster_person WHEN NEW.rol = 'DEELNEMER'
    BEGIN ${vul} AND id = NEW.id; END;`);
}

/**
 * Points the server (not the account) at the sink, for tests that save
 * the account through the Mailinstellingen route themselves.
 */
export function configureSmtpServerOnly(sink: SmtpSink) {
  // The sink's certificate is self-signed; checking certificates is not
  // what these tests are about. Undone by clearSmtpConfig.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(sink.port) });
}

/** Removes the server override and every mail setting, a remembered failure included. */
export function clearSmtpConfig() {
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  deleteMailSettings();
}

export interface GelezenBericht {
  /** That of the mailing: the flow gets no kind per mail. */
  soort: string;
  codenaam: string;
  /** The reader first, then who the mail names: participants only. */
  personen: string[];
  html: string;
  onderwerp: string;
  tekst: string;
  cc?: string[];
}
export interface GelezenLijst {
  dienst: NaamDienst;
  soort: string;
  automatisch: boolean;
  periode: string;
  aantal: number;
  verstuurd_op: string;
  terugmeld_code: string | null;
  terugmeld_aan: string | null;
  berichten: GelezenBericht[];
}

/** The mails as the flow gets them, opened with the key of the app. */
export function stroomInhoud(raw: string): Omit<GelezenLijst, 'berichten' | 'terugmeld_code' | 'terugmeld_aan'> & { berichten: StroomMail[] } {
  const { formaat, iv, gegevens } = JSON.parse(bijlageVan(raw)) as { formaat: string; iv: string; gegevens: string };
  const ruw = Buffer.from(gegevens, 'base64');
  const open = crypto.createDecipheriv('aes-256-gcm', Buffer.from(stroomSleutel()!, 'hex'), Buffer.from(iv, 'base64'));
  open.setAAD(Buffer.from(formaat, 'ascii'));
  open.setAuthTag(ruw.subarray(-16));
  return JSON.parse(Buffer.concat([open.update(ruw.subarray(0, -16)), open.final()]).toString('utf8'));
}

const naarTekst = (html: string) =>
  html.replace(/<br>/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const heelWoord = (namen: string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${namen.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_-])`, 'gu');

/**
 * A verzendlijst as the app made it, read back from the encrypted mail: who it is for by codenaam, 'Planner' or
 * 'Roosterbureau', and every name in it as `{[codenaam]}` again. Fails when the reader's own whole name stands in
 * their mail: that text forgot the marker (lib/verzendlijst.ts naamInMail), or it had said their voornaam.
 */
export function verzendlijstPayload(raw: string): GelezenLijst {
  const { berichten, ...rest } = stroomInhoud(raw);
  const { terugmeld_code, terugmeld_aan } = JSON.parse(bijlageVan(raw)) as { terugmeld_code: string; terugmeld_aan: string };
  const mensen = db.prepare(`SELECT codenaam, voornaam, email FROM dienstrooster_person WHERE rol = 'DEELNEMER'`).all() as Array<{ codenaam: string; voornaam: string; email: string }>;
  const planner = rest.dienst === 'AIOS' ? aiosContactAdres() : getContactPlanner();
  const wie = (adres: string) =>
    adres === roosterbureauAdres(rest.dienst) ? 'Roosterbureau' : adres === planner ? 'Planner' : (mensen.find((m) => m.email === adres)?.codenaam ?? adres);
  const namen = mensen.map((m) => m.codenaam).sort((a, b) => b.length - a.length);
  const lees = (b: StroomMail): GelezenBericht => {
    const codenaam = wie(b.aan);
    const zelf = mensen.find((m) => m.codenaam === codenaam);
    const terug = (tekst: string) => {
      if (zelf && heelWoord([zelf.codenaam]).test(tekst.replace(heelWoord([zelf.voornaam]), ''))) throw new Error(`de eigen naam van ${codenaam} is niet gemarkeerd: ${tekst}`);
      return tekst
        .split(zelf ? heelWoord([zelf.voornaam]) : /$^/)
        .map((stuk) => (namen.length ? stuk.replace(heelWoord(namen), '{[$&]}') : stuk))
        .join(`{[${codenaam}]}`);
    };
    const [onderwerp, tekst] = [terug(b.onderwerp), terug(naarTekst(b.html))];
    const personen = [...new Set([codenaam, ...[...`${onderwerp} ${tekst}`.matchAll(/\{\[([^\]]*)\]\}/g)].map((m) => m[1])])].filter((c) => mensen.some((m) => m.codenaam === c));
    return { soort: rest.soort, codenaam, personen, html: b.html, onderwerp, tekst, ...(b.cc ? { cc: b.cc.split(';').map(wie) } : {}) };
  };
  return { ...rest, terugmeld_code: terugmeld_code || null, terugmeld_aan: terugmeld_aan || null, berichten: berichten.map(lees) };
}

/** Just the berichten of a verzendlijst. */
export function verzendlijstAttachment(raw: string): GelezenBericht[] {
  return verzendlijstPayload(raw).berichten;
}

/** Waits until the sink holds `count` mails (mail sent in the background). */
export async function waitForMails(sink: SmtpSink, count: number, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (sink.received.length < count) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`expected ${count} mails, got ${sink.received.length}`);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Participants with an address for a test that mails without a pool; `weg` takes them out again. */
export function mensenMetAdres(codenamen: string[]): { weg: () => void } {
  const zet = db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`);
  const ids = codenamen.map((codenaam) => {
    const id = crypto.randomUUID();
    zet.run(id, codenaam);
    return id;
  });
  return { weg: () => ids.forEach((id) => db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id)) };
}
