import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { db } from '@/db/client';
import { schermNaam, zetNamenBijStart } from '@/db/namenZetten';
import { bewaarPersoon, metNamen, ontbrekendeNamen, personen, stapOver, terugNaarCodenamen, vrijeSchuilnaam } from './namen';
import { controleerAdres, controleerNaam } from './persoonNaam';
import { voegLidMetNaamToe } from './poolLeden';
import { namenWereld, persoonRij, zetStand, type NamenWereld } from '@/tests/fixtures/namenWereld';

/**
 * The rules (2.99.0):
 * - filling in a name changes nothing on a screen or in a mail until the dienst switches over;
 * - switching puts every name in at once and keeps the codenaam, and back again restores it, also in mail that waits;
 * - nobody shares a name or an address with someone of their own dienst; a name both diensten have says for one of
 *   the two which dienst it is about (2.101.0).
 */
const ACTOR = crypto.randomUUID();
let w: NamenWereld;
let aios: NamenWereld;
beforeEach(() => {
  db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, aangemaakt_op) VALUES (?, ?, 'ADMIN', '2026-01-01')`).run(ACTOR, `beheer-${ACTOR.slice(0, 6)}`);
  w = namenWereld('ACHTERWACHT');
  aios = namenWereld('AIOS');
});
afterEach(() => {
  w.ruimOp();
  aios.ruimOp();
  db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(ACTOR);
  db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(ACTOR);
});

const ANNA = { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' };

describe('names of a dienst that works with codenamen', () => {
  it('saves them without changing the codenaam', () => {
    const p = w.mens('staf901');
    expect(bewaarPersoon('ACHTERWACHT', p.id, { ...ANNA, email: ' Anna@Ward.test ' }, ACTOR).ok).toBe(true);
    expect(persoonRij(p.id)).toEqual({ codenaam: 'staf901', schuilnaam: null, ...ANNA });
    // Half filled in is fine while the planner is busy; the list says who is left.
    const q = w.mens('staf902');
    expect(bewaarPersoon('ACHTERWACHT', q.id, { voornaam: '', achternaam: '', email: 'bo@ward.test' }, ACTOR).ok).toBe(true);
    expect(ontbrekendeNamen('ACHTERWACHT')).toEqual(expect.arrayContaining(['staf902']));
    expect(ontbrekendeNamen('ACHTERWACHT')).not.toContain('staf901');
  });

  it('refuses a name or an address that is somebody else\'s, whatever the capitals', () => {
    w.mens('staf901', ANNA);
    const q = w.mens('staf902');
    const zet = (x: object) => bewaarPersoon('ACHTERWACHT', q.id, { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test', ...x }, ACTOR);
    expect(zet({ voornaam: 'ANNA', achternaam: 'De Vries' })).toMatchObject({ ok: false, status: 409, code: 'NAAM_BESTAAT' });
    expect(zet({ email: 'ANNA@ward.test' })).toMatchObject({ ok: false, status: 409, code: 'ADRES_BESTAAT' });
    // An AIOS who becomes staff keeps their address: the two are two people here.
    const x = aios.mens('aios901');
    expect(bewaarPersoon('AIOS', x.id, { voornaam: 'Cas', achternaam: 'Kok', email: ANNA.email }, ACTOR).ok).toBe(true);
    // Nor somebody of the other dienst.
    expect(bewaarPersoon('ACHTERWACHT', x.id, ANNA, ACTOR)).toMatchObject({ ok: false, status: 404 });
  });

  it('keeps the address out of the audit log', () => {
    const p = w.mens('staf901');
    bewaarPersoon('ACHTERWACHT', p.id, ANNA, ACTOR);
    const log = JSON.stringify(db.prepare('SELECT * FROM dienstrooster_audit_log WHERE entiteit_id = ?').all(p.id));
    expect(log).toContain('naam en adres gewijzigd');
    expect(log).not.toContain('ward.test');
  });
});

describe('what a name and an address may be', () => {
  it.each(['Anna[', 'Anna}', 'Anna;', 'a@b', '<b>Anna', 'Anna\nBcc: x', ''])('refuses %j', (v) => {
    expect(controleerNaam(v, 'de Vries').ok).toBe(false);
  });
  it('takes Dutch names and refuses the names of the flow itself', () => {
    expect(controleerNaam(' Anne-Marié ', "van  't Hof")).toMatchObject({ ok: true, naam: "Anne-Marié van 't Hof" });
    expect(controleerNaam('A'.repeat(41), 'B'.repeat(41)).ok).toBe(false);
  });
  it.each(['anna', 'a@b', 'a b@c.test', 'a@b.test;c@d.test', 'a@b.test,c@d.test', '<a@b.test>', '', null, 5])('refuses the address %j', (v) => {
    expect(controleerAdres(v).ok).toBe(false);
  });
});

describe('switching over and back', () => {
  it('puts every name in of this dienst only, and the codenamen come back', () => {
    const a = w.mens('staf901', ANNA);
    const weg = w.mens('staf902', {}, '2021-01-01');
    const x = aios.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    expect(stapOver('ACHTERWACHT', ACTOR)).toEqual({ ok: true, aantal: 1 });
    expect([metNamen('ACHTERWACHT'), metNamen('AIOS')]).toEqual([true, false]);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
    expect(persoonRij(weg.id)).toMatchObject({ codenaam: 'staf902', schuilnaam: null });
    expect(persoonRij(x.id)).toMatchObject({ codenaam: 'aios901', schuilnaam: null });

    // A mail that waits names people; going back it must not go out with their names.
    db.pragma('foreign_keys = OFF');
    db.prepare(`INSERT INTO dienstrooster_mail_queue (id, period_id, soort, melding_json, aangemaakt_op) VALUES (?, ?, 'RUILVERZOEK', ?, '2026-01-01')`).run(
      crypto.randomUUID(), w.periode, JSON.stringify({ collega: '{[Anna de Vries]}' })
    );
    db.pragma('foreign_keys = ON');
    expect(terugNaarCodenamen('ACHTERWACHT', ACTOR)).toEqual({ ok: true, aantal: 1 });
    expect(metNamen('ACHTERWACHT')).toBe(false);
    expect(persoonRij(a.id)).toEqual({ codenaam: 'staf901', schuilnaam: null, ...ANNA });
    expect((db.prepare('SELECT melding_json AS j FROM dienstrooster_mail_queue WHERE period_id = ?').get(w.periode) as { j: string }).j).toBe('{"collega":"{[staf901]}"}');
  });

  it('shows a changed name at once, and asks all three fields', () => {
    const a = w.mens('staf901', ANNA);
    stapOver('ACHTERWACHT', ACTOR);
    expect(bewaarPersoon('ACHTERWACHT', a.id, { ...ANNA, achternaam: 'Bakker' }, ACTOR).ok).toBe(true);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna Bakker', schuilnaam: 'staf901' });
    expect(bewaarPersoon('ACHTERWACHT', a.id, { ...ANNA, email: '' }, ACTOR)).toMatchObject({ ok: false, status: 400 });
  });

  it('puts the names in again when the app starts after a visit to an older version', () => {
    const a = w.mens('staf901', ANNA);
    zetNamenBijStart(db);
    expect(persoonRij(a.id).codenaam).toBe('staf901');
    zetStand('ACHTERWACHT', 'NAMEN');
    zetNamenBijStart(db);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
    zetNamenBijStart(db);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
  });
});

describe('one name in both diensten (2.101.0)', () => {
  const STAF = { ...ANNA, email: 'anna.staf@ward.test' };
  const voegToe = (dienst: 'ACHTERWACHT' | 'AIOS', wie: object, pool: string) => voegLidMetNaamToe({ id: pool, type: dienst }, { ...ANNA, ...wie }, '2099-01-01', '2099-12-31', ACTOR);

  it('an AIOS who becomes staff is added under their own name, as somebody of their own', () => {
    const ander = aios.mens('aios901', ANNA);
    zetStand('AIOS', 'NAMEN');
    zetStand('ACHTERWACHT', 'NAMEN');
    zetNamenBijStart(db);
    // The same address too: that person belongs to the other dienst and stays there.
    const uit = voegToe('ACHTERWACHT', {}, w.pool);
    expect(uit.ok).toBe(true);
    const staf = (uit as { personId: string }).personId;
    expect(staf).not.toBe(ander.id);
    expect(persoonRij(staf)).toMatchObject({ codenaam: 'Anna de Vries (staf)', ...ANNA });
    expect(persoonRij(ander.id).codenaam).toBe('Anna de Vries');
    // Twice in the own dienst stays refused, whatever is behind the name.
    expect(voegToe('ACHTERWACHT', { voornaam: 'anna', email: 'nog@ward.test' }, w.pool)).toMatchObject({ ok: false, code: 'NAAM_BESTAAT' });
    // Another address: the name stays as it was, and nothing of the other one's changes.
    expect(bewaarPersoon('ACHTERWACHT', staf, STAF, ACTOR).ok).toBe(true);
    expect(persoonRij(staf).codenaam).toBe('Anna de Vries (staf)');
    expect(personen('ACHTERWACHT').find((p) => p.person_id === staf)?.scherm_naam).toBe('Anna de Vries (staf)');
  });

  it('never hides two people with one name in the same dienst behind it', () => {
    w.mens('Anna de Vries');
    const tweede = w.mens('staf902');
    expect(schermNaam(db, 'ACHTERWACHT', tweede.id, 'Anna de Vries')).toBe('Anna de Vries');
    expect(schermNaam(db, 'AIOS', tweede.id, 'Anna de Vries')).toBe('Anna de Vries (AIOS)');
  });

  it('both diensten can switch, in either order, and back', () => {
    const staf = w.mens('staf901', STAF);
    const ander = aios.mens('aios901', ANNA);
    expect(stapOver('ACHTERWACHT', ACTOR)).toMatchObject({ ok: true });
    expect(stapOver('AIOS', ACTOR)).toMatchObject({ ok: true });
    expect([persoonRij(staf.id).codenaam, persoonRij(ander.id).codenaam]).toEqual(['Anna de Vries', 'Anna de Vries (AIOS)']);
    const melding = db.prepare(`INSERT INTO dienstrooster_notification (id, person_id, type, onderwerp, inhoud, gelezen, aangemaakt_op) VALUES (?, ?, 'RUIL_GOEDGEKEURD', 'o', ?, 0, '2026-01-01')`);
    const [mStaf, mAios] = [crypto.randomUUID(), crypto.randomUUID()];
    melding.run(mStaf, staf.id, 'Ruilen met Anna de Vries.');
    melding.run(mAios, ander.id, 'Ruilen met Anna de Vries (AIOS).');
    const tekst = (id: string) => (db.prepare('SELECT inhoud FROM dienstrooster_notification WHERE id = ?').get(id) as { inhoud: string }).inhoud;
    try {
      terugNaarCodenamen('ACHTERWACHT', ACTOR);
      expect([tekst(mStaf), tekst(mAios)]).toEqual(['Ruilen met staf901.', 'Ruilen met Anna de Vries (AIOS).']);
      terugNaarCodenamen('AIOS', ACTOR);
      expect(tekst(mAios)).toBe('Ruilen met aios901.');
    } finally {
      db.prepare('DELETE FROM dienstrooster_notification WHERE id IN (?, ?)').run(mStaf, mAios);
    }
  });
});

describe('opening the database', () => {
  it('does that by itself', () => {
    const a = w.mens('staf901', ANNA);
    zetStand('ACHTERWACHT', 'NAMEN');
    execFileSync('npx', ['tsx', '-e', "import('./db/client')"], { env: { ...process.env, NEXT_PHASE: '' }, stdio: 'pipe' });
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
  }, 60_000);
});

describe('adding someone by name', () => {
  const pool = () => ({ id: w.pool, type: 'ACHTERWACHT' });
  const voeg = (x: object) => voegLidMetNaamToe(pool(), { ...ANNA, ...x }, '2099-01-01', '2099-12-31', ACTOR);

  it('gives a new person a free codenaam for the way back', () => {
    w.mens('staf901');
    zetStand('ACHTERWACHT', 'NAMEN');
    expect(vrijeSchuilnaam('ACHTERWACHT')).toBe('staf902');
    const uit = voeg({});
    expect(uit.ok).toBe(true);
    expect(persoonRij((uit as { personId: string }).personId)).toEqual({ codenaam: 'Anna de Vries', schuilnaam: 'staf902', ...ANNA });
    expect(vrijeSchuilnaam('ACHTERWACHT')).toBe('staf903');
  });

  it('asks before it brings somebody back by their address', () => {
    const oud = w.mens('staf901', ANNA, '2021-01-01');
    zetStand('ACHTERWACHT', 'NAMEN');
    zetNamenBijStart(db);
    expect(voeg({ voornaam: 'Annie' })).toMatchObject({ ok: false, code: 'PERSOON_BESTAAT' });
    expect(personen('ACHTERWACHT').find((p) => p.person_id === oud.id)?.doet_mee).toBe(false);
    expect(voeg({ bevestigd: true })).toMatchObject({ ok: true, personId: oud.id });
    // The same name with another address is somebody else, or a mistake: never a silent second Anna de Vries.
    expect(voeg({ email: 'ander@ward.test' })).toMatchObject({ ok: false, code: 'NAAM_BESTAAT' });
  });
});
