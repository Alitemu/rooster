/**
 * Settings the operator changes from the app instead of the server's .env
 * (dienstrooster_app_setting): the mail account the verzendlijst goes out
 * from (lib/verzendlijstMail.ts), because once the app runs on a ward
 * server, the person running it may not be able to edit files there. The
 * planner's address in the swap dialog and on a voorlopig roster is a
 * contact address of its own (getContactPlanner), not the flow's mailbox.
 *
 * The app password is stored encrypted (lib/settingsCrypto.ts) and never
 * sent back to the browser.
 */

import { db } from '@/db/client';
import { decryptSetting, encryptSetting } from './settingsCrypto';

const GEBRUIKER = 'mail.gebruiker';
const WACHTWOORD = 'mail.wachtwoord';
const AAN = 'mail.verzendlijst_aan';
const LAATSTE_FOUT = 'mail.laatste_fout';
const CONTACT = 'mail.contact_planner';

/**
 * The last time sending failed, kept until a send succeeds again (or the
 * settings change), so the planner sees on the period page that mail is
 * not going out, instead of hearing it from someone who got nothing.
 */
export interface MailFailure {
  /** ISO timestamp. */
  op: string;
  /** Dutch explanation (lib/verzendlijstMail.ts explainSmtpError). */
  melding: string;
  /** VerzendlijstSoort of what failed. */
  soort: string;
  automatisch: boolean;
}

export interface StoredMailSettings {
  gebruiker: string;
  /** null when stored but unreadable (the session secret changed). */
  wachtwoord: string | null;
  verzendlijstAan: string;
}

/** One setting by its key; undefined when it is not there. */
export function leesInstelling(sleutel: string): string | undefined {
  return get(sleutel);
}

/** Writes one setting, or removes it with null. */
export function zetInstelling(sleutel: string, waarde: string | null, actorId: string | null): void {
  if (waarde === null) {
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(sleutel);
    return;
  }
  db.prepare(
    `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op, gewijzigd_door)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op,
       gewijzigd_door = excluded.gewijzigd_door`
  ).run(sleutel, waarde, new Date().toISOString(), actorId);
}

function get(sleutel: string): string | undefined {
  return (
    db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(sleutel) as
      | { waarde: string }
      | undefined
  )?.waarde;
}

/** The mail settings saved in the app, or null when there are none. */
export function getStoredMailSettings(): StoredMailSettings | null {
  const gebruiker = get(GEBRUIKER);
  const wachtwoord = get(WACHTWOORD);
  const verzendlijstAan = get(AAN);
  if (!gebruiker || !wachtwoord || !verzendlijstAan) return null;
  return { gebruiker, wachtwoord: decryptSetting(wachtwoord), verzendlijstAan };
}

export function recordMailFailure(failure: MailFailure): void {
  db.prepare(
    `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op, gewijzigd_door)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op,
       gewijzigd_door = NULL`
  ).run(LAATSTE_FOUT, JSON.stringify(failure), failure.op);
}

export function clearMailFailure(): void {
  db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(LAATSTE_FOUT);
}

export function getMailFailure(): MailFailure | null {
  const raw = get(LAATSTE_FOUT);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as MailFailure;
  } catch {
    return null;
  }
}

export function saveMailSettings(settings: { gebruiker: string; wachtwoord: string; verzendlijstAan: string }, actorId: string | null): void {
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op, gewijzigd_door)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op,
       gewijzigd_door = excluded.gewijzigd_door`
  );
  db.transaction(() => {
    upsert.run(GEBRUIKER, settings.gebruiker, now, actorId);
    upsert.run(WACHTWOORD, encryptSetting(settings.wachtwoord), now, actorId);
    upsert.run(AAN, settings.verzendlijstAan, now, actorId);
    // New settings, so an earlier failure says nothing about them any more.
    clearMailFailure();
  })();
}

export function deleteMailSettings(): boolean {
  const removed = db
    .prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel IN (?, ?, ?)`)
    .run(GEBRUIKER, WACHTWOORD, AAN);
  clearMailFailure();
  return removed.changes > 0;
}

/**
 * Where a participant passes on a swap the app can't make (the swap
 * dialog): the app only swaps one shift for one of the same kind; any
 * other trade is agreed between colleagues, who mail it themselves to the
 * planner (the flow mailbox the verzendlijst goes to) and to the roster
 * office (named, no address). Kept in the app, never in code: it is the
 * ward's own address, and the repository is public.
 */
export function getSwapContacts(): { planner: string | null } {
  return { planner: getContactPlanner() };
}

/**
 * The address participants mail when something is wrong in a voorlopig
 * roster or a swap can't go through the app: the planner's own, set by the
 * beheerder apart from the flow's mailbox (which the flow reads, not a
 * person). The AIOS has one of its own (lib/aiosMail.ts aiosContactAdres).
 */
export function getContactPlanner(): string | null {
  return get(CONTACT) ?? null;
}

/** Saves (or with an empty value removes) the planner's contact address. */
export function saveContactPlanner(adres: string, actorId: string): void {
  if (adres === '') {
    db.prepare('DELETE FROM dienstrooster_app_setting WHERE sleutel = ?').run(CONTACT);
    return;
  }
  db.prepare(
    `INSERT INTO dienstrooster_app_setting (sleutel, waarde, gewijzigd_op, gewijzigd_door)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde, gewijzigd_op = excluded.gewijzigd_op,
       gewijzigd_door = excluded.gewijzigd_door`
  ).run(CONTACT, adres, new Date().toISOString(), actorId);
}
