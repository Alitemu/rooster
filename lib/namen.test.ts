import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { db } from '@/db/client';
import { schermNaam, standSleutel, zetNamenBijStart } from '@/db/namenZetten';
import { bewaarPersoon, controlelijst, metNamen, ontbrekendeNamen, personen, vrijeSchuilnaam, zetOm, type NaamDienst } from './namen';
import { mailTegengehouden } from './stroomBericht';
import { bewaarRoosterbureauAdres } from './roosterbureauAdres';
import { controleerAdres, controleerNaam } from './persoonNaam';
import { voegLidMetNaamToe } from './poolLeden';
import { namenWereld, persoonRij, zetStand, type NamenWereld } from '@/tests/fixtures/namenWereld';

/**
 * The rules:
 * - filling in a name changes nothing on a screen until the planner confirmed the whole list, and then every name
 *   goes in at once, for good, and the codenaam is kept (2.102.0);
 * - a dienst that never had a participant works with names from the start; until its codenamen are names a dienst mails nothing;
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
  for (const d of ['ACHTERWACHT', 'AIOS'] as const) bewaarRoosterbureauAdres(d, 'bureau@ward.test', ACTOR);
});
afterEach(() => {
  w.ruimOp();
  aios.ruimOp();
  db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel LIKE 'namen.roosterbureau.%'`).run();
  db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(ACTOR);
  db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(ACTOR);
});

/** The planner looks at the list and confirms it. */
const zetAllesOm = (dienst: NaamDienst) => zetOm(dienst, JSON.parse(JSON.stringify(controlelijst(dienst))), ACTOR);
const ANNA = { voornaam: 'Anna', achternaam: 'de Vries', email: 'anna@ward.test' };

describe('names before the codenamen are names', () => {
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

  it('show at once for somebody who was added by name already', () => {
    const uit = voegLidMetNaamToe({ id: w.pool, type: 'ACHTERWACHT' }, ANNA, '2099-01-01', '2099-12-31', ACTOR) as { personId: string };
    expect(metNamen('ACHTERWACHT')).toBe(false);
    expect(bewaarPersoon('ACHTERWACHT', uit.personId, { ...ANNA, achternaam: 'Bakker' }, ACTOR).ok).toBe(true);
    expect(persoonRij(uit.personId)).toMatchObject({ codenaam: 'Anna Bakker', schuilnaam: expect.stringMatching(/^staf\d+$/) });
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

describe('the codenamen become names', () => {
  const tel = (dienst: NaamDienst) => mailTegengehouden(dienst);

  it('all at once, of this dienst only, once everyone who takes part has a name and an address', () => {
    const a = w.mens('staf901', ANNA);
    const b = w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos' });
    const weg = w.mens('staf903', {}, '2021-01-01');
    const x = aios.mens('aios901', { voornaam: 'Cas', achternaam: 'Kok', email: 'cas@ward.test' });
    // Bo has no address.
    expect(zetAllesOm('ACHTERWACHT')).toMatchObject({ ok: false, code: 'NOG_NIET_KLAAR', melding: expect.stringContaining('staf902') });
    expect([metNamen('ACHTERWACHT'), persoonRij(a.id).codenaam]).toEqual([false, 'staf901']);
    expect(tel('ACHTERWACHT')).toContain('Namen en adressen');
    expect(bewaarPersoon('ACHTERWACHT', b.id, { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' }, ACTOR).ok).toBe(true);

    // The roosterbureau has no address yet (2.103.0): that of the other dienst does not count.
    db.prepare(`DELETE FROM dienstrooster_app_setting WHERE sleutel = 'namen.roosterbureau.ACHTERWACHT'`).run();
    expect(zetAllesOm('ACHTERWACHT')).toMatchObject({ ok: false, code: 'NOG_NIET_KLAAR', melding: expect.stringContaining('roosterbureau') });
    expect([metNamen('ACHTERWACHT'), persoonRij(a.id).codenaam]).toEqual([false, 'staf901']);
    expect(bewaarRoosterbureauAdres('ACHTERWACHT', '', ACTOR).ok).toBe(false);
    expect(bewaarRoosterbureauAdres('ACHTERWACHT', 'bureau@ward.test', ACTOR).ok).toBe(true);

    expect(zetAllesOm('ACHTERWACHT')).toEqual({ ok: true, aantal: 2 });
    expect([metNamen('ACHTERWACHT'), metNamen('AIOS')]).toEqual([true, false]);
    expect(persoonRij(a.id)).toMatchObject({ codenaam: 'Anna de Vries', schuilnaam: 'staf901' });
    // Who left without a name keeps the codenaam, and who is of the other dienst is not touched.
    expect(persoonRij(weg.id)).toMatchObject({ codenaam: 'staf903', schuilnaam: null });
    expect(persoonRij(x.id)).toMatchObject({ codenaam: 'aios901', schuilnaam: null });
    expect(zetAllesOm('ACHTERWACHT')).toMatchObject({ ok: false, code: 'AL_OMGEZET' });
  });

  it('only as the planner saw the list: a change since then is looked at first', () => {
    const a = w.mens('staf901', ANNA);
    const gezien = controlelijst('ACHTERWACHT');
    expect(gezien).toEqual([{ person_id: a.id, van: 'staf901', naar: 'Anna de Vries', email: 'anna@ward.test' }]);
    bewaarPersoon('ACHTERWACHT', a.id, { ...ANNA, email: 'ander@ward.test' }, ACTOR);
    expect(zetOm('ACHTERWACHT', gezien, ACTOR)).toMatchObject({ ok: false, code: 'LIJST_GEWIJZIGD' });
    const nogEen = controlelijst('ACHTERWACHT');
    w.mens('staf902', { voornaam: 'Bo', achternaam: 'Bos', email: 'bo@ward.test' });
    expect(zetOm('ACHTERWACHT', nogEen, ACTOR)).toMatchObject({ ok: false, code: 'LIJST_GEWIJZIGD' });
    // Twice the same line is not the whole list.
    const [eerste] = controlelijst('ACHTERWACHT');
    expect(zetOm('ACHTERWACHT', [eerste, eerste], ACTOR)).toMatchObject({ ok: false, code: 'LIJST_GEWIJZIGD' });
    expect(persoonRij(a.id).codenaam).toBe('staf901');
    expect(zetAllesOm('ACHTERWACHT').ok).toBe(true);
  });

  it('shows who left with a name in the app on the list too', () => {
    const weg = w.mens('staf901', ANNA, '2021-01-01');
    expect(controlelijst('ACHTERWACHT')).toEqual([expect.objectContaining({ person_id: weg.id, naar: 'Anna de Vries' })]);
    expect(zetAllesOm('ACHTERWACHT')).toEqual({ ok: true, aantal: 1 });
  });

  it('in the texts that are kept as well, but not in the logboek', () => {
    const a = w.mens('staf901', ANNA);
    const melding = crypto.randomUUID();
    const log = crypto.randomUUID();
    db.prepare(`INSERT INTO dienstrooster_notification (id, person_id, type, onderwerp, inhoud, gelezen, aangemaakt_op) VALUES (?, ?, 'RUIL_GOEDGEKEURD', 'o', 'Ruilen met staf901.', 0, '2026-01-01')`).run(melding, a.id);
    db.prepare(`INSERT INTO dienstrooster_audit_log (id, tijdstip, actor_id, entiteit, entiteit_id, actie, nieuw_json) VALUES (?, '2026-01-01', ?, 'assignment', 'x', 'UPDATE', '{"persoon":"staf901"}')`).run(log, ACTOR);
    try {
      expect(zetAllesOm('ACHTERWACHT').ok).toBe(true);
      expect((db.prepare('SELECT inhoud FROM dienstrooster_notification WHERE id = ?').get(melding) as { inhoud: string }).inhoud).toBe('Ruilen met Anna de Vries.');
      expect((db.prepare('SELECT nieuw_json AS j FROM dienstrooster_audit_log WHERE id = ?').get(log) as { j: string }).j).toContain('staf901');
      const eigen = JSON.stringify(db.prepare('SELECT * FROM dienstrooster_audit_log WHERE actor_id = ?').all(ACTOR));
      expect(eigen).toContain('codenamen omgezet in namen');
      expect(eigen).not.toMatch(/Anna|ward\.test/);
    } finally {
      db.prepare('DELETE FROM dienstrooster_notification WHERE id = ?').run(melding);
    }
  });

  it('shows a changed name at once, and asks all three fields', () => {
    const a = w.mens('staf901', ANNA);
    zetAllesOm('ACHTERWACHT');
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

  it('both diensten can become names, in either order', () => {
    const staf = w.mens('staf901', STAF);
    const ander = aios.mens('aios901', ANNA);
    expect(zetAllesOm('ACHTERWACHT')).toMatchObject({ ok: true });
    // The list says beforehand how the name will read.
    expect(controlelijst('AIOS')).toEqual([expect.objectContaining({ naar: 'Anna de Vries (AIOS)' })]);
    expect(zetAllesOm('AIOS')).toMatchObject({ ok: true });
    expect([persoonRij(staf.id).codenaam, persoonRij(ander.id).codenaam]).toEqual(['Anna de Vries', 'Anna de Vries (AIOS)']);
  });
});

describe('opening the database', () => {
  const stand = (dienst: NaamDienst) => (db.prepare('SELECT waarde FROM dienstrooster_app_setting WHERE sleutel = ?').get(standSleutel(dienst)) as { waarde: string } | undefined)?.waarde;

  it('a dienst without a single participant works with names from the start, one with people does not', () => {
    const anderen = db.prepare("SELECT 1 FROM dienstrooster_person p WHERE p.rol = 'DEELNEMER' AND COALESCE(p.dienst_type, (SELECT pl.type FROM dienstrooster_pool_membership pm JOIN dienstrooster_pool pl ON pl.id = pm.pool_id WHERE pm.person_id = p.id LIMIT 1)) = 'AIOS'").get();
    expect(anderen).toBeUndefined();
    w.mens('staf901', ANNA);
    zetNamenBijStart(db);
    expect([stand('ACHTERWACHT'), stand('AIOS')]).toEqual([undefined, 'NAMEN']);
    expect(mailTegengehouden('ACHTERWACHT')).toContain('Namen en adressen');
    // Back to codenamen by an earlier 2.99.0 to 2.101.0: that counts as people who still have to be named.
    zetStand('ACHTERWACHT', 'CODENAMEN');
    zetNamenBijStart(db);
    expect(stand('ACHTERWACHT')).toBe('CODENAMEN');
  });

  it('finds whose dienst somebody was who was taken out of every pool before the app kept that', () => {
    const p = w.mens('staf901');
    const spoorloos = w.mens('staf902');
    const x = aios.mens('aios901');
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE person_id IN (?, ?, ?)').run(p.id, spoorloos.id, x.id);
    const zet = db.prepare(`INSERT INTO dienstrooster_submission (id, person_id, schedule_period_id, status, aangemaakt_op) VALUES (?, ?, ?, 'BEVESTIGD', '2026-01-01')`);
    zet.run(crypto.randomUUID(), p.id, w.periode);
    db.prepare(`INSERT INTO dienstrooster_person_access_link (id, person_id, token_hash, geldt_voor_periode_id, aangemaakt_op) VALUES (?, ?, ?, ?, '2026-01-01')`).run(crypto.randomUUID(), x.id, crypto.randomUUID(), aios.periode);
    try {
      expect(personen('ACHTERWACHT').some((q) => q.person_id === p.id)).toBe(false);
      zetNamenBijStart(db);
      expect(personen('ACHTERWACHT').map((q) => q.person_id)).toEqual([p.id]);
      expect(personen('AIOS').map((q) => q.person_id)).toEqual([x.id]);
    } finally {
      db.prepare('DELETE FROM dienstrooster_submission WHERE person_id = ?').run(p.id);
      for (const m of [p, spoorloos, x]) {
        db.prepare('DELETE FROM dienstrooster_person_access_link WHERE person_id = ?').run(m.id);
        db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(m.id);
      }
    }
  });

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
