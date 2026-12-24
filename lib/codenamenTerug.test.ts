import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { zetCodenamenTerug } from '@/db/codenamenTerug';

/**
 * The rule: a database that a version with real names has used never brings those names into this version, which
 * mails readable through Gmail. Also not a mail that still waited, and also not when the app is only opened.
 */
const bestand = path.join(process.cwd(), '.test-data', `codenamen-terug-${process.pid}.test.db`);
const weg = () => {
  for (const f of [bestand, `${bestand}-wal`, `${bestand}-shm`]) fs.rmSync(f, { force: true });
};

let db: Database.Database;
const naam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
const persoon = (id: string, codenaam: string, schuilnaam: string | null) =>
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, aangemaakt_op, schuilnaam) VALUES (?, ?, 'DEELNEMER', '2026-01-01', ?)`).run(id, codenaam, schuilnaam);

beforeEach(() => {
  weg();
  fs.mkdirSync(path.dirname(bestand), { recursive: true });
  db = new Database(bestand);
  for (const f of fs.readdirSync('db/migrations').filter((n) => n.endsWith('.sql')).sort()) {
    for (const s of fs.readFileSync(`db/migrations/${f}`, 'utf8').split('--> statement-breakpoint')) db.exec(s);
  }
});
afterAll(() => {
  db.close();
  weg();
});

const metLatereKolommen = () => {
  for (const k of ['voornaam', 'achternaam', 'email', 'schuilnaam']) db.exec(`ALTER TABLE dienstrooster_person ADD COLUMN ${k} text`);
};

describe('back from a version with real names', () => {
  it('leaves a database without those names alone', () => {
    expect(zetCodenamenTerug(db)).toBe(0);
    metLatereKolommen();
    persoon('p1', 'staf01', null);
    persoon('p2', 'staf02', null);
    expect(zetCodenamenTerug(db)).toBe(0);
    expect([naam('p1'), naam('p2')]).toEqual(['staf01', 'staf02']);
  });

  it('puts every codenaam back, also when one is the name of another', () => {
    metLatereKolommen();
    persoon('p1', 'Anna de Vries', 'staf01');
    persoon('p2', 'staf01', 'staf02');
    persoon('p3', 'staf03', null);
    expect(zetCodenamenTerug(db)).toBe(2);
    expect([naam('p1'), naam('p2'), naam('p3')]).toEqual(['staf01', 'staf02', 'staf03']);
    expect(zetCodenamenTerug(db)).toBe(0);
  });

  it('leaves a codenaam alone that was changed after that', () => {
    metLatereKolommen();
    persoon('p1', 'Anna de Vries', 'staf01');
    zetCodenamenTerug(db);
    db.prepare("UPDATE dienstrooster_person SET codenaam = 'staf77' WHERE id = 'p1'").run();
    expect(zetCodenamenTerug(db)).toBe(0);
    expect(naam('p1')).toBe('staf77');
  });

  it('takes the names out of the mails that wait, of both diensten', () => {
    metLatereKolommen();
    persoon('p1', 'Anna "An" de Vries', 'staf01');
    persoon('p2', 'Anna', 'staf02');
    db.pragma('foreign_keys = OFF');
    const json = JSON.stringify({ personId: 'p1', anderen: ['Anna'], placeholders: { aanvrager: 'Anna "An" de Vries', collega: '{[Anna]}' } });
    db.prepare(`INSERT INTO dienstrooster_mail_queue (id, period_id, soort, melding_json, aangemaakt_op) VALUES ('q', 'x', 'RUILVERZOEK', ?, '2026-01-01')`).run(json);
    db.prepare(`INSERT INTO dienstrooster_aios_mail_queue (id, period_id, soort, melding_json, aangemaakt_op) VALUES ('q', 'x', 'RUILVERZOEK', ?, '2026-01-01')`).run(json);
    zetCodenamenTerug(db);
    for (const tabel of ['dienstrooster_mail_queue', 'dienstrooster_aios_mail_queue']) {
      const uit = JSON.parse((db.prepare(`SELECT melding_json AS j FROM ${tabel}`).get() as { j: string }).j);
      expect(uit).toEqual({ personId: 'p1', anderen: ['staf02'], placeholders: { aanvrager: 'staf01', collega: '{[staf02]}' } });
    }
  });

  it('happens by itself when the app opens the database', () => {
    metLatereKolommen();
    persoon('p1', 'Anna de Vries', 'staf01');
    execFileSync('npx', ['tsx', '-e', "import('./db/client')"], { env: { ...process.env, DATABASE_URL: `file:${bestand}`, NEXT_PHASE: '' }, stdio: 'pipe' });
    expect(naam('p1')).toBe('staf01');
  }, 60_000);
});
