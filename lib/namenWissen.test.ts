import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { addDays, format, subMonths } from 'date-fns';
import { db } from '@/db/client';
import { vervangNamen, zetNamenBijStart } from '@/db/namenZetten';
import { AIOS_BACKUP_DIR, schrijfAiosVoorkeurBackup, zetHuidigeNaamInAiosKopieen } from './aiosVoorkeurBackup';
import { localIsoDate } from './localDate';
import { BACKUP_DIR, writePreferencesBackup, zetHuidigeCodenaamInKopieen } from './preferencesBackup';
import { bewaarPersoon, personen } from './namen';
import { wisPersoon, wisVerlopenNamen } from './namenWissen';
import { voegLidMetNaamToe } from './poolLeden';
import { createStaffAccount } from './staffAccounts';
import { beginVerzending, verzendingen } from './verzending';
import { buildVerzendlijst } from './verzendlijst';
import { namenWereld, persoonRij, zetStand, type NamenWereld } from '@/tests/fixtures/namenWereld';
import { deleteRowsAfter, rowidSnapshot, staff, staffCookie } from '@/tests/fixtures/dienstWorlds';
import { DELETE as verwijderLid } from '@/app/api/planner/pool/[id]/members/[membershipId]/route';
import { DELETE as wisRoute } from '@/app/api/planner/namen/route';

/**
 * The rules (2.100.0):
 * - somebody taken out of every pool stays a person of their dienst: found, and brought back;
 * - a name and address can be erased once somebody left, and are by themselves after 24 months, everywhere;
 * - a codenaam that is kept for somebody is nobody else's login, and a name that is erased always leaves one.
 */
let voor: Map<string, number>;
let planner: string;
let plannerAios: string;
let w: NamenWereld;
let x: NamenWereld;
beforeAll(() => {
  voor = rowidSnapshot();
  planner = staff('PLANNER', 'ACHTERWACHT');
  plannerAios = staff('PLANNER', 'AIOS');
});
afterAll(() => deleteRowsAfter(voor));
beforeEach(() => {
  w = namenWereld('ACHTERWACHT');
  x = namenWereld('AIOS');
});
afterEach(() => {
  db.pragma('foreign_keys = OFF');
  for (const t of ['assignment', 'shift_slot', 'shift_type', 'notification']) db.prepare(`DELETE FROM dienstrooster_${t} WHERE rowid > ?`).run(voor.get(`dienstrooster_${t}`) ?? 0);
  db.pragma('foreign_keys = ON');
  w.ruimOp();
  x.ruimOp();
});

const ANNA = { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' };
const LEEG = { voornaam: null, achternaam: null, email: null };
const pool = () => ({ id: w.pool, type: 'ACHTERWACHT' });
const over = () => {
  zetStand('ACHTERWACHT', 'NAMEN');
  zetNamenBijStart(db);
};
const maandenTerug = (n: number, dagen = 0) => format(addDays(subMonths(new Date(`${localIsoDate()}T12:00`), n), dagen), 'yyyy-MM-dd');
const lid = (person: string) => (db.prepare('SELECT id FROM dienstrooster_pool_membership WHERE person_id = ?').get(person) as { id: string }).id;
const verwijder = async (person: string) => {
  const req = new NextRequest('http://localhost/x?bevestigd=1', { method: 'DELETE', headers: { Cookie: staffCookie(planner) } });
  expect((await verwijderLid(req, { params: Promise.resolve({ id: w.pool, membershipId: lid(person) }) })).status).toBe(200);
};
/** Everything in the database as one text, but the accounts. */
const alles = () =>
  (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'dienstrooster_%'`).all() as Array<{ name: string }>)
    .map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t.name}`).all()))
    .join('\n');
const dienstOp = (person: string, datum: string) => {
  const [type, slot] = [crypto.randomUUID(), crypto.randomUUID()];
  db.prepare(`INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller) VALUES (?, ?, 'Avond', 'AVOND')`).run(type, w.pool);
  db.prepare(`INSERT INTO dienstrooster_shift_slot (id, period_id, datum, shift_type_id, iso_week, iso_jaar) VALUES (?, ?, ?, ?, 10, 2099)`).run(slot, w.periode, datum, type);
  db.prepare(`INSERT INTO dienstrooster_assignment (id, schedule_version_id, slot_id, person_id, bron, aangemaakt_op) VALUES (?, ?, ?, ?, 'MANUAL', '2026-01-01')`).run(crypto.randomUUID(), w.periode, slot, person);
};
const mailing = (codenaam: string) =>
  beginVerzending(w.periode, buildVerzendlijst({ soort: 'UITNODIGING', automatisch: false, periode: 'V' }, [{ soort: 'UITNODIGING', codenaam, onderwerp: 'o', tekst: 't' }]));

describe('somebody taken out of the pool', () => {
  it('is still on the list and can be brought back by their address', async () => {
    const a = w.mens('staf901', ANNA);
    over();
    await verwijder(a.id);
    expect(personen('ACHTERWACHT').find((p) => p.person_id === a.id)).toMatchObject({ codenaam: 'Anna de Vries', doet_mee: false });
    expect(personen('AIOS').some((p) => p.person_id === a.id)).toBe(false);
    const voeg = (extra: object) => voegLidMetNaamToe(pool(), { ...ANNA, ...extra }, '2099-01-01', '2099-12-31', planner);
    expect(voeg({})).toMatchObject({ ok: false, code: 'PERSOON_BESTAAT' });
    expect(voeg({ bevestigd: true })).toMatchObject({ ok: true, personId: a.id });
  });
});

describe('erasing by hand', () => {
  it('takes the name and address out of the whole database, and keeps the person', async () => {
    const a = w.mens('staf901', ANNA);
    w.mens('staf902', { voornaam: 'Marie Anna', achternaam: 'de Vries', email: 'marie@ward.test' });
    over();
    mailing('Anna de Vries');
    mailing('Marie Anna de Vries');
    db.prepare(`INSERT INTO dienstrooster_notification (id, person_id, type, onderwerp, inhoud, gelezen, aangemaakt_op) VALUES (?, ?, 'RUIL_GOEDGEKEURD', 'o', 'Ruilen met Anna de Vries.', 0, '2026-01-01')`).run(crypto.randomUUID(), a.id);
    await verwijder(a.id);
    // The logboek named her when she was taken out.
    expect(alles().replaceAll('Marie Anna de Vries', '')).toContain('Anna de Vries');

    expect(wisPersoon('ACHTERWACHT', a.id, planner)).toMatchObject({ ok: true, persoon: { codenaam: 'staf901', ...LEEG, wissen_op: null } });
    const na = alles();
    expect(na).toContain('Marie Anna de Vries');
    expect(na).not.toContain('Marie staf901');
    expect(na.replaceAll('Marie Anna de Vries', '')).not.toContain('Anna de Vries');
    expect(na).not.toContain('anna@ward.test');
    expect(na).toContain('Ruilen met staf901.');
    expect(na).toContain('naam en adres gewist');
    zetNamenBijStart(db);
    expect(persoonRij(a.id)).toEqual({ codenaam: 'staf901', schuilnaam: null, ...LEEG });
  });

  it('leaves the same name of the other dienst alone (2.101.0)', () => {
    const staf = w.mens('staf901', ANNA, '2025-12-31');
    x.mens('aios901', ANNA);
    zetStand('AIOS', 'NAMEN');
    zetNamenBijStart(db);
    const lijst = db.prepare('INSERT INTO dienstrooster_notification (id, person_id, type, onderwerp, inhoud, gelezen, aangemaakt_op) VALUES (?, ?, ?, ?, ?, 0, ?)');
    lijst.run(crypto.randomUUID(), staf.id, 'RUIL_GOEDGEKEURD', 'o', 'Ruilen met Anna de Vries.', '2026-01-01');
    expect(wisPersoon('ACHTERWACHT', staf.id, planner).ok).toBe(true);
    expect(alles()).toContain('Ruilen met Anna de Vries.');
  });

  it('is not needed for the logboek: who came and went is there by id (2.101.0)', async () => {
    zetStand('ACHTERWACHT', 'NAMEN');
    const uit = voegLidMetNaamToe(pool(), ANNA, '2099-01-01', '2099-12-31', planner) as { personId: string };
    await verwijder(uit.personId);
    // Back again: now it is somebody who goes by their name already.
    expect(voegLidMetNaamToe(pool(), { ...ANNA, bevestigd: true }, '2099-01-01', '2099-12-31', planner)).toMatchObject({ ok: true, personId: uit.personId });
    await verwijder(uit.personId);
    // Out of the pool, so the fixture does not clear this person away.
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(uit.personId);
    const log = db.prepare(`SELECT oud_json, nieuw_json FROM dienstrooster_audit_log WHERE entiteit = 'pool_membership' AND COALESCE(json_extract(nieuw_json, '$.person_id'), json_extract(oud_json, '$.person_id')) = ?`).all(uit.personId);
    expect(log).toHaveLength(4);
    expect(JSON.stringify(log)).not.toMatch(/Anna|staf9/);
  });

  it('leaves no earlier name behind either', () => {
    const a = w.mens('staf901', ANNA, '2025-12-31');
    over();
    mailing('Anna de Vries');
    bewaarPersoon('ACHTERWACHT', a.id, { ...ANNA, achternaam: 'Bakker' }, planner);
    expect(verzendingen(w.periode)).toHaveLength(1);
    expect(alles()).not.toContain('Anna de Vries');
    wisPersoon('ACHTERWACHT', a.id, planner);
    expect(alles()).not.toContain('Anna Bakker');
  });

  it('refuses for who takes part, who still has a dienst, and the other dienst', async () => {
    const mee = w.mens('staf901', ANNA);
    const weg = w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' }, '2025-12-31');
    dienstOp(weg.id, '2099-03-03');
    expect(wisPersoon('ACHTERWACHT', mee.id, planner)).toMatchObject({ ok: false, code: 'DOET_NOG_MEE' });
    expect(wisPersoon('ACHTERWACHT', weg.id, planner)).toMatchObject({ ok: false, code: 'STAAT_IN_ROOSTER' });
    const vraag = (wie: string | null, dienst: string) =>
      wisRoute(new NextRequest('http://localhost/api/planner/namen', { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...(wie ? { Cookie: staffCookie(wie) } : {}) }, body: JSON.stringify({ dienst, person_id: weg.id }) }));
    expect((await vraag(null, 'ACHTERWACHT')).status).toBe(401);
    expect((await vraag(plannerAios, 'ACHTERWACHT')).status).toBe(404);
    expect((await vraag(plannerAios, 'AIOS')).status).toBe(404);
    expect(persoonRij(weg.id).email).toBe('bo@ward.test');
    db.prepare(`UPDATE dienstrooster_shift_slot SET datum = '2026-01-05' WHERE period_id = ?`).run(w.periode);
    expect((await vraag(planner, 'ACHTERWACHT')).status).toBe(200);
    expect(persoonRij(weg.id)).toMatchObject(LEEG);
  });
});

describe('the copies of the preferences on the server (2.102.0)', () => {
  const soorten = [
    ['ACHTERWACHT', () => w, BACKUP_DIR, writePreferencesBackup, zetHuidigeCodenaamInKopieen],
    ['AIOS', () => x, AIOS_BACKUP_DIR, schrijfAiosVoorkeurBackup, zetHuidigeNaamInAiosKopieen],
  ] as const;
  it.each(soorten)('follow the name of the %s, and lose it when it is erased', (dienst, wereld, map, schrijf, werkBij) => {
    // No longer with us, so the name can be erased too.
    const p = wereld().mens('proef901', ANNA, '2025-12-31');
    const kopieen = () => fs.readdirSync(map).filter((f) => f.includes(`__${p.id}__`));
    try {
      schrijf(p.id, wereld().periode);
      expect(kopieen()[0]).toMatch(/^proef901__/);
      zetStand(dienst, 'NAMEN');
      zetNamenBijStart(db);
      werkBij();
      expect(kopieen()).toHaveLength(1);
      expect(kopieen()[0]).toMatch(/^Anna_de_Vries__/);
      expect(werkBij()).toBe(0);
      // A change of preferences replaces the copy, whatever name is in front of it.
      db.prepare("UPDATE dienstrooster_person SET codenaam = 'Anna Bakker' WHERE id = ?").run(p.id);
      schrijf(p.id, wereld().periode);
      expect(kopieen()).toHaveLength(1);
      db.prepare("UPDATE dienstrooster_person SET codenaam = 'Anna de Vries' WHERE id = ?").run(p.id);
      expect(wisPersoon(dienst, p.id, planner).ok).toBe(true);
      expect(kopieen()).toHaveLength(1);
      expect(kopieen()[0]).toMatch(/^proef901__/);
    } finally {
      for (const f of kopieen()) fs.rmSync(path.join(map, f), { force: true });
    }
  });
});

describe('erasing after 24 months', () => {
  it('counts from the last day, to the day, in both diensten', () => {
    const oud = w.mens('staf901', ANNA, maandenTerug(24));
    const net = w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' }, maandenTerug(24, 2));
    const mee = w.mens('staf903', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    const aios = x.mens('aios901', { voornaam: 'Dee', achternaam: 'Dijk', email: 'dee@ward.test' }, maandenTerug(30));
    db.prepare(`UPDATE dienstrooster_person SET aangemaakt_op = '2020-01-01T00:00:00.000Z' WHERE id IN (?, ?, ?, ?)`).run(oud.id, net.id, mee.id, aios.id);
    over();
    expect(personen('ACHTERWACHT').find((p) => p.person_id === oud.id)?.wissen_op).toBe(localIsoDate());
    expect(wisVerlopenNamen()).toBe(2);
    expect(persoonRij(oud.id)).toEqual({ codenaam: 'staf901', schuilnaam: null, ...LEEG });
    expect(persoonRij(aios.id)).toMatchObject(LEEG);
    expect([persoonRij(net.id).codenaam, persoonRij(mee.id).codenaam]).toEqual(['Bo Bos', 'Cas Kok']);
    expect(wisVerlopenNamen()).toBe(0);
    // Typed again it would be gone within the hour: the planner reads why instead.
    expect(bewaarPersoon('ACHTERWACHT', oud.id, ANNA, planner)).toMatchObject({ ok: false, code: 'BEWAARTERMIJN' });
  });

  it('does not count a dienst or a change of the planner of less than that ago as gone', async () => {
    const p = w.mens('staf901', ANNA, '2020-12-31');
    const q = w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    db.prepare(`UPDATE dienstrooster_person SET aangemaakt_op = '2020-01-01T00:00:00.000Z' WHERE id IN (?, ?)`).run(p.id, q.id);
    dienstOp(p.id, maandenTerug(3));
    await verwijder(q.id);
    expect(wisVerlopenNamen()).toBe(0);
  });

  it('finds who was taken out before a person said which dienst they belong to', () => {
    const p = w.mens('staf901', ANNA);
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id = ?').run(p.id);
    db.prepare(`UPDATE dienstrooster_person SET aangemaakt_op = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(p.id);
    expect(wisVerlopenNamen()).toBe(1);
    expect(persoonRij(p.id)).toMatchObject(LEEG);
  });
});

describe('a codenaam that is kept', () => {
  it('is no login', async () => {
    w.mens('staf901', ANNA);
    over();
    expect(await createStaffAccount(planner, { codenaam: 'staf901', rol: 'PLANNER', wachtwoord: 'Lang-genoeg-wachtwoord-1' })).toMatchObject({ ok: false, code: 'CODENAAM_TAKEN' });
  });

  it('taken all the same by an earlier version: erasing gives a free one', () => {
    const a = w.mens('staf901', ANNA, '2025-12-31');
    over();
    w.mens('staf901');
    expect(wisPersoon('ACHTERWACHT', a.id, planner).ok).toBe(true);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'staf902', schuilnaam: null });
  });
});

describe('putting another name in its place', () => {
  it('only touches the whole name', () => {
    const a = w.mens('staf901');
    const zet = db.prepare(`INSERT INTO dienstrooster_notification (id, person_id, type, onderwerp, inhoud, gelezen, aangemaakt_op) VALUES (?, ?, 'RUIL_GOEDGEKEURD', 'o', ?, 0, '2026-01-01')`);
    const id = crypto.randomUUID();
    zet.run(id, a.id, 'Jo Bos, {[Jo Bos]}, Jo Bosman, Mejo Bos en Jo Bos-Kok');
    vervangNamen(db, [{ van: 'Jo Bos', naar: 'staf1' }]);
    expect((db.prepare('SELECT inhoud FROM dienstrooster_notification WHERE id = ?').get(id) as { inhoud: string }).inhoud).toBe('staf1, {[staf1]}, Jo Bosman, Mejo Bos en Jo Bos-Kok');
  });
});
