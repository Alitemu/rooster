/**
 * A real IMAP server on localhost for tests that read the Gmail mailbox (CLAUDE.md: no mocks), as
 * tests/smtpSink.ts is for sending. TLS from the first byte, one account, an inbox and a spam folder, and only
 * the commands the app uses. A search answers with every mail of the folder: Gmail's own filter is not tested here.
 */

import tls from 'tls';
import type { AddressInfo } from 'net';
import tlsOptions from 'smtp-server/lib/tls-options.js';
import { SMTP_SINK_PASSWORD, SMTP_SINK_USER } from './smtpSink';

export interface ImapSink {
  /** Raw messages per folder; put one in and the next look finds it. */
  inbox: string[];
  spam: string[];
  /** Every successful login, so a test can see that none happened. */
  logins: number;
  /** Every command that would change the mailbox. */
  wijzigingen: string[];
  /** Every search, as sent. */
  zoekopdrachten: string[];
  close(): Promise<void>;
}

export async function startImapSink(): Promise<ImapSink> {
  const sockets = new Set<tls.TLSSocket>();
  const sink: ImapSink = { inbox: [], spam: [], logins: 0, wijzigingen: [], zoekopdrachten: [], close: async () => {} };
  const server = tls.createServer(tlsOptions(), (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let map: string[] = [];
    let rest = '';
    let sasl: string | null = null;
    const zeg = (regel: string) => socket.write(`${regel}\r\n`);
    zeg('* OK klaar');
    const inloggen = (tag: string, user: string, pass: string) => {
      if (user !== SMTP_SINK_USER || pass !== SMTP_SINK_PASSWORD) {
        zeg(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`);
        return;
      }
      sink.logins++;
      zeg(`${tag} OK ingelogd`);
    };
    const plain = (tag: string, b64: string) => {
      const [, user, pass] = Buffer.from(b64, 'base64').toString().split('\0');
      inloggen(tag, user, pass);
    };
    socket.on('data', (d) => {
      rest += d.toString('utf8');
      for (let i = rest.indexOf('\r\n'); i >= 0; i = rest.indexOf('\r\n')) {
        const regel = rest.slice(0, i);
        rest = rest.slice(i + 2);
        if (sasl) {
          plain(sasl, regel);
          sasl = null;
          continue;
        }
        const [tag, ...delen] = regel.split(' ');
        const cmd = (delen[0]?.toUpperCase() === 'UID' ? `UID ${delen[1]}` : (delen[0] ?? '')).toUpperCase();
        if (cmd === 'CAPABILITY') zeg('* CAPABILITY IMAP4rev1 AUTH=PLAIN SPECIAL-USE');
        else if (cmd === 'LOGIN') {
          const [user, pass] = delen.slice(1).map((x) => x.replace(/^"|"$/g, ''));
          inloggen(tag, user, pass);
          continue;
        } else if (cmd === 'AUTHENTICATE') {
          if (delen[2]) plain(tag, delen[2]);
          else {
            sasl = tag;
            zeg('+ ');
          }
          continue;
        } else if (cmd === 'LIST') {
          zeg('* LIST (\\HasNoChildren) "/" "INBOX"');
          zeg('* LIST (\\HasNoChildren \\Junk) "/" "Spam"');
        } else if (cmd === 'EXAMINE' || cmd === 'SELECT') {
          if (cmd === 'SELECT') sink.wijzigingen.push(regel);
          map = /spam/i.test(regel) ? sink.spam : sink.inbox;
          zeg(`* ${map.length} EXISTS`);
          zeg('* OK [UIDVALIDITY 1] ok');
          zeg(`* OK [UIDNEXT ${map.length + 1}] ok`);
        } else if (cmd === 'UID SEARCH') {
          sink.zoekopdrachten.push(regel);
          zeg(`* SEARCH ${map.map((_, n) => n + 1).join(' ')}`.trimEnd());
        } else if (cmd === 'UID FETCH') {
          const veld = regel.match(/BODY(?:\.PEEK)?(\[\](?:<\d+)?)/i);
          if (!/BODY\.PEEK/i.test(regel)) sink.wijzigingen.push(regel);
          map.forEach((raw, n) => {
            const b = Buffer.from(raw);
            socket.write(`* ${n + 1} FETCH (UID ${n + 1} BODY[]${veld?.[1].includes('<') ? '<0>' : ''} {${b.length}}\r\n`);
            socket.write(b);
            socket.write(')\r\n');
          });
        } else if (/STORE|EXPUNGE|MOVE|COPY|APPEND/.test(cmd)) sink.wijzigingen.push(regel);
        zeg(`${tag} OK klaar`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { IMAP_HOST: '127.0.0.1', IMAP_PORT: String((server.address() as AddressInfo).port) });
  sink.close = () =>
    new Promise<void>((r) => {
      delete process.env.IMAP_HOST;
      delete process.env.IMAP_PORT;
      for (const s of sockets) s.destroy();
      server.close(() => r());
    });
  return sink;
}

/** The mail of the flow, as Outlook sends it: HTML, quoted-printable with folded lines. */
export function stroomMail(code: string, uitslag: string): string {
  const html = `<html><body><p class="editor-paragraph">Terugmelding voor Dienstrooster.</p><p>[[${code}|${uitslag}]]</p></body></html>`;
  const qp = html.replace(/=/g, '=3D').replace(/.{1,70}(?!$)/g, (m) => (/=[0-9A-F]?$/.test(m) ? m : `${m}=\r\n`));
  return [
    'From: stroom@example.test',
    `To: ${SMTP_SINK_USER}`,
    'Subject: DIENSTROOSTER-TERUGMELDING',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    qp,
  ].join('\r\n');
}
