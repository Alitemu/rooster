/**
 * A real SMTP server on localhost for tests that send mail (CLAUDE.md: no
 * mocks). It accepts one account, SMTP_SINK_USER / SMTP_SINK_PASSWORD, and
 * keeps every message it receives.
 */

import { SMTPServer } from 'smtp-server';
import type { AddressInfo } from 'net';
import { deleteMailSettings, saveMailSettings } from '@/lib/appSettings';
import type { Verzendlijst, VerzendlijstBerichtUit } from '@/lib/verzendlijst';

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

/** The whole verzendlijst (summary fields and berichten), decoded from a raw MIME message. */
export function verzendlijstPayload(raw: string): Verzendlijst {
  const part = raw.split(/\r?\n--/).find((p) => /Content-Type: application\/json/i.test(p));
  if (!part) throw new Error('no JSON attachment');
  const [headers, ...rest] = part.split(/\r?\n\r?\n/);
  const body = rest.join('\n\n').trim();
  const text = /Content-Transfer-Encoding: base64/i.test(headers)
    ? Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
    : body;
  const lijst = JSON.parse(text) as Verzendlijst;
  const fouten = [...lijst.berichten, ...(lijst.kandidaten ?? [])].flatMap(naamMarkeringFouten);
  if (fouten.length > 0) throw new Error(`codenamen in de mail niet gemarkeerd (2.12.0):\n${fouten.join('\n')}`);
  return lijst;
}

const woord = (c: string) => new RegExp(`(?<![\\p{L}\\p{N}_-])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'u');

/**
 * Every codenaam a mail names is marked for the flow, `{[staf07]}` (lib/verzendlijst.ts naamInMail): none of
 * `personen` stands unmarked in the onderwerp or the tekst, and no marker names someone outside `personen` (the flow would leave it as it is). Checked on every verzendlijst a test
 * reads, so a mail added later that forgets the marker fails in its own test.
 */
export function naamMarkeringFouten(b: { codenaam: string; onderwerp: string; tekst: string; personen?: string[] }): string[] {
  const personen = b.personen ?? [];
  const fouten: string[] = [];
  for (const veld of ['onderwerp', 'tekst'] as const) {
    const tekst = b[veld];
    for (const m of tekst.matchAll(/\{\[([^\]]*)\]\}/g)) {
      if (!personen.includes(m[1])) fouten.push(`${b.codenaam} ${veld}: {[${m[1]}]} staat niet in personen`);
    }
    const zonder = tekst.replace(/\{\[[^\]]*\]\}/g, ' ');
    for (const p of personen) if (woord(p).test(zonder)) fouten.push(`${b.codenaam} ${veld}: ${p} zonder markering`);
  }
  return fouten;
}

/** Just the berichten of a verzendlijst. */
export function verzendlijstAttachment(raw: string): VerzendlijstBerichtUit[] {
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
