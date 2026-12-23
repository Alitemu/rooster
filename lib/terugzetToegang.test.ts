import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { db } from '@/db/client';
import { deleteStaffAccount, updateStaffAccount } from './staffAccounts';
import { leesToegang, zetToegang } from './terugzetToegang';
import { buildWorld, deleteRowsAfter, insert, now, rowidSnapshot, staff } from '@/tests/fixtures/dienstWorlds';
import { loadDatabase } from '../scripts/upgradeVorm.mjs';

/**
 * The rules, for a backup that goes back (2.27.0):
 * - a link withdrawn by hand since stays withdrawn, one that a newer link replaced works again, unless
 *   the person's links were withdrawn by hand after that;
 * - an account switched off or removed since stays off, and a password, role and "must choose a new
 *   password" stay as they are now;
 * - every session of before is over;
 * - what is only in the backup is as it is there.
 */

let snapshot: Map<string, number>;
let dir: string;
let kopie: Database.Database | null = null;

beforeEach(() => {
  snapshot = rowidSnapshot();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toegang-'));
});
afterEach(() => {
  kopie?.close();
  kopie = null;
  fs.rmSync(dir, { recursive: true, force: true });
  deleteRowsAfter(snapshot);
});

/** The database as it is at this moment, as the file a backup holds. */
function backupVanNu(): Database.Database {
  const pad = path.join(dir, `${crypto.randomUUID()}.db`);
  db.prepare('VACUUM INTO ?').run(pad);
  return (kopie = new Database(pad));
}
const persoon = (d: Database.Database, id: string) =>
  d.prepare('SELECT rol, actief, wachtwoord_hash, wachtwoord_moet_wijzigen, sessie_versie FROM dienstrooster_person WHERE id = ?').get(id);
const link = (personId: string, periodId: string | null, extra: Record<string, unknown> = {}) =>
  insert('dienstrooster_person_access_link', {
    person_id: personId,
    geldt_voor_periode_id: periodId,
    token_hash: crypto.randomBytes(32).toString('hex'),
    aangemaakt_op: now,
    ...extra,
  });
const werkt = (d: Database.Database, id: string) =>
  (d.prepare('SELECT ingetrokken_op FROM dienstrooster_person_access_link WHERE id = ?').get(id) as { ingetrokken_op: string | null }).ingetrokken_op === null;
const trekIn = (id: string, op: string, vervangen = false) =>
  db.prepare('UPDATE dienstrooster_person_access_link SET ingetrokken_op = ?, vervangen_op = ? WHERE id = ?').run(op, vervangen ? op : null, id);

describe('the links of a backup that goes back', () => {
  it('leaves a link closed that was withdrawn by hand since, and the others open', () => {
    const w = buildWorld('ACHTERWACHT');
    const gelekt = link(w.x, w.period);
    const vanY = link(w.y, w.period);
    const backup = backupVanNu();
    trekIn(gelekt, '2098-03-01T10:00:00.000Z');

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 1, accounts: 0 });
    expect(backup.prepare('SELECT ingetrokken_op, vervangen_op FROM dienstrooster_person_access_link WHERE id = ?').get(gelekt)).toEqual({
      ingetrokken_op: '2098-03-01T10:00:00.000Z',
      vervangen_op: null,
    });
    expect(werkt(backup, w.link)).toBe(true);
    expect(werkt(backup, vanY)).toBe(true);
  });

  it('opens a link again that a newer one replaced: the newer one is not in the backup', () => {
    const w = buildWorld('ACHTERWACHT');
    const backup = backupVanNu();
    link(w.x, w.period, { aangemaakt_op: '2098-03-01T10:00:00.000Z' });
    trekIn(w.link, '2098-03-01T10:00:00.000Z', true);

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 0, accounts: 0 });
    expect(werkt(backup, w.link)).toBe(true);
  });

  it('but not when that newer one was withdrawn by hand: that was meant for the older one too', () => {
    const w = buildWorld('ACHTERWACHT');
    const anderePeriode = link(w.x, null);
    const vanY = link(w.y, w.period);
    const backup = backupVanNu();
    const nieuwer = link(w.x, w.period);
    trekIn(w.link, '2098-03-01T10:00:00.000Z', true);
    trekIn(vanY, '2098-03-01T10:00:00.000Z', true);
    trekIn(anderePeriode, '2098-03-01T10:00:00.000Z', true);
    trekIn(nieuwer, '2098-03-02T10:00:00.000Z');
    // And a link of now, so x is not without one today.
    link(w.x, w.period);

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 1, accounts: 0 });
    expect(werkt(backup, w.link)).toBe(false);
    // Only this person, only this period.
    expect(werkt(backup, vanY)).toBe(true);
    expect(werkt(backup, anderePeriode)).toBe(true);
  });

  it('a withdrawal from before the replacement says nothing about the link that was replaced', () => {
    const w = buildWorld('ACHTERWACHT');
    const oudst = link(w.x, w.period);
    trekIn(oudst, '2098-02-01T10:00:00.000Z');
    const backup = backupVanNu();
    link(w.x, w.period);
    trekIn(w.link, '2098-03-01T10:00:00.000Z', true);

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 0, accounts: 0 });
    expect(werkt(backup, oudst)).toBe(false);
    expect(werkt(backup, w.link)).toBe(true);
  });
});

describe('the accounts of a backup that goes back', () => {
  it('stay as they are now: off, the password, the role, and whether a new password must be chosen', () => {
    const beheerder = staff('ADMIN', 'ACHTERWACHT');
    const uit = staff('PLANNER', 'ACHTERWACHT');
    const geenBeheerder = staff('ADMIN', 'AIOS');
    db.prepare(`UPDATE dienstrooster_person SET wachtwoord_hash = 'gelekt' WHERE id IN (?, ?, ?)`).run(beheerder, uit, geenBeheerder);
    const backup = backupVanNu();
    db.prepare(`UPDATE dienstrooster_person SET wachtwoord_hash = 'nieuw', wachtwoord_moet_wijzigen = 1 WHERE id = ?`).run(beheerder);
    expect(updateStaffAccount(beheerder, uit, { actief: false }).ok).toBe(true);
    expect(updateStaffAccount(beheerder, geenBeheerder, { rol: 'PLANNER' }).ok).toBe(true);

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 0, accounts: 1 });
    expect(persoon(backup, beheerder)).toMatchObject({ rol: 'ADMIN', actief: 1, wachtwoord_hash: 'nieuw', wachtwoord_moet_wijzigen: 1 });
    expect(persoon(backup, uit)).toMatchObject({ actief: 0 });
    expect(persoon(backup, geenBeheerder)).toMatchObject({ rol: 'PLANNER', actief: 1 });
  });

  it('one the beheerder removed since comes back switched off', () => {
    const beheerder = staff('ADMIN', 'ACHTERWACHT');
    const weg = staff('PLANNER', 'ACHTERWACHT');
    const backup = backupVanNu();
    expect(deleteStaffAccount(beheerder, weg).ok).toBe(true);

    expect(zetToegang(backup, leesToegang(db))).toEqual({ links: 0, accounts: 1 });
    expect(persoon(backup, weg)).toMatchObject({ actief: 0 });
  });

  it('on a new server nothing matches: everyone comes back as they were', () => {
    const planner = staff('PLANNER', 'ACHTERWACHT');
    db.prepare(`UPDATE dienstrooster_person SET wachtwoord_hash = 'van toen' WHERE id = ?`).run(planner);
    const backup = backupVanNu();
    // The new server: another beheerder, none of these people, nothing in its logboek about them.
    const leeg = new Database(':memory:');
    try {
      for (const t of ['dienstrooster_person', 'dienstrooster_person_access_link', 'dienstrooster_audit_log']) {
        leeg.exec((db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(t) as { sql: string }).sql);
      }
      leeg.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, wachtwoord_hash, aangemaakt_op) VALUES ('nieuw', 'Beheer', 'ADMIN', 'x', ?)`).run(now);
      expect(zetToegang(backup, leesToegang(leeg))).toEqual({ links: 0, accounts: 0 });
    } finally {
      leeg.close();
    }
    expect(persoon(backup, planner)).toMatchObject({ actief: 1, wachtwoord_hash: 'van toen' });
    expect(persoon(backup, 'nieuw')).toBeUndefined();
  });
});

describe('the sessions of a backup that goes back', () => {
  it('are all over: those ended since, those of today and those of who is only in the backup', () => {
    const beheerder = staff('ADMIN', 'ACHTERWACHT');
    const gebleven = staff('PLANNER', 'ACHTERWACHT');
    const weg = staff('PLANNER', 'AIOS');
    db.prepare('UPDATE dienstrooster_person SET sessie_versie = 4 WHERE id IN (?, ?, ?)').run(beheerder, gebleven, weg);
    const backup = backupVanNu();
    db.prepare('UPDATE dienstrooster_person SET sessie_versie = 7 WHERE id = ?').run(beheerder);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(weg);

    zetToegang(backup, leesToegang(db));
    // Above every number a cookie was ever made with, in either database.
    expect(persoon(backup, beheerder)).toMatchObject({ sessie_versie: 8 });
    expect(persoon(backup, gebleven)).toMatchObject({ sessie_versie: 5 });
    expect(persoon(backup, weg)).toMatchObject({ sessie_versie: 5 });
  });
});

it('works on a backup from before links could be replaced', () => {
  const pad = path.join(dir, 'oud.db');
  loadDatabase(fs.readFileSync(path.resolve(__dirname, '../tests/fixtures/oude-databases/0.11.0.sql'), 'utf8'), pad);
  kopie = new Database(pad);
  expect((kopie.pragma('table_info(dienstrooster_person_access_link)') as Array<{ name: string }>).map((c) => c.name)).not.toContain('vervangen_op');
  const oude = kopie.prepare('SELECT id FROM dienstrooster_person_access_link WHERE ingetrokken_op IS NULL LIMIT 1').get() as { id: string };
  const planner = kopie.prepare(`SELECT id FROM dienstrooster_person WHERE rol = 'PLANNER' AND actief = 1 LIMIT 1`).get() as { id: string };
  const uit = zetToegang(kopie, {
    accounts: [{ id: planner.id, rol: 'PLANNER', actief: 0, wachtwoord_hash: 'x', wachtwoord_moet_wijzigen: 0, sessie_versie: 9 }],
    verwijderd: [],
    dicht: [{ id: oude.id, ingetrokken_op: now }],
  });
  expect(uit).toEqual({ links: 1, accounts: 1 });
  expect(persoon(kopie, planner.id)).toMatchObject({ actief: 0, sessie_versie: 10 });
});
