import { describe, it, expect, afterAll } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { codenaamExcelZin, wijzigCodenaam } from '@/lib/codenaamWijzigen';
import { BACKUP_DIR, writePreferencesBackup } from '@/lib/preferencesBackup';
import { deleteRowsAfter, insert, now, rowidSnapshot, staff, staffCookie, tag } from '@/tests/fixtures/dienstWorlds';
import { PATCH as codenaamRoute } from '@/app/api/planner/pool/[id]/members/[membershipId]/codenaam/route';
import { POST as toevoegenRoute } from '@/app/api/planner/pool/[id]/members/route';
import { voegLidToe } from '@/lib/poolLeden';

/**
 * Een codenaam wijzigen (2.9.0, the planner's wish, lib/codenaamWijzigen.ts): only a staff member's, never a
 * login's; unique also in other capitals; never Planner (the flow's row for the planner); the same rules
 * as Toevoegen; in the audit log with the old and the new codenaam. Everything the app keeps stays with the
 * person, whose id does not change.
 */

describe('een codenaam wijzigen', () => {
  const snapshot = rowidSnapshot();
  afterAll(() => deleteRowsAfter(snapshot));

  const ruleset = insert('dienstrooster_ruleset', { naam: `Cn-${tag}`, config_json: '{}', aangemaakt_op: now });
  const pool = insert('dienstrooster_pool', { naam: `Cn-${tag}`, type: 'ACHTERWACHT', ruleset_id: ruleset, aangemaakt_op: now });
  const aiosPool = insert('dienstrooster_pool', { naam: `CnAios-${tag}`, type: 'AIOS', ruleset_id: ruleset, aangemaakt_op: now });
  const periode = insert('dienstrooster_schedule_period', {
    pool_id: pool,
    naam: `Cn-${tag}`,
    start_datum: '2097-03-02',
    eind_datum: '2097-03-29',
    deadline: '2097-02-20T17:00',
    status: 'OPEN',
    auto_herinneren: 0,
    aangemaakt_op: now,
  });
  const persoon = (n: string, poolId = pool) => {
    const id = insert('dienstrooster_person', { codenaam: `cn-${n}-${tag}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    const lid = insert('dienstrooster_pool_membership', { person_id: id, pool_id: poolId, deelnamefactor: 1, geldig_vanaf: '2090-01-01', geldig_tot: '2099-12-31' });
    return { id, lid };
  };
  const x = persoon('x');
  const y = persoon('y');
  const planner = staff('PLANNER', 'ACHTERWACHT');
  const beheerder = staff('ADMIN', 'ACHTERWACHT');
  const aiosPlanner = staff('PLANNER', 'AIOS');
  const codenaam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;

  const route = async (poolId: string, lid: string, body: unknown, actor = planner) => {
    const res = await codenaamRoute(
      new NextRequest(`http://localhost/api/planner/pool/${poolId}/members/${lid}/codenaam`, {
        method: 'PATCH',
        headers: { Cookie: staffCookie(actor), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: poolId, membershipId: lid }) }
    );
    return { status: res.status, body: (await res.json()) as { data?: { codenaam: string; gewijzigd: boolean; excel: string | null }; error?: { code: string; message: string } } };
  };

  it('the planner gives a staff member another codenaam: stored trimmed, the old and the new in the audit log, the Excel line back', async () => {
    const oud = codenaam(x.id);
    const nieuw = `Merel-${tag}`;
    const r = await route(pool, x.lid, { codenaam: `  ${nieuw} ` });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ codenaam: nieuw, gewijzigd: true, excel: codenaamExcelZin(oud, nieuw) });
    expect(r.body.data?.excel).toContain('Excelbestand van de mailflow');
    expect(codenaam(x.id)).toBe(nieuw);
    const log = db
      .prepare(`SELECT oud_json, nieuw_json, actie, entiteit FROM dienstrooster_audit_log WHERE actor_id = ? AND entiteit_id = ? ORDER BY rowid DESC LIMIT 1`)
      .get(planner, x.id) as { oud_json: string; nieuw_json: string; actie: string; entiteit: string };
    expect(log.entiteit).toBe('person');
    expect(log.actie).toBe('UPDATE');
    expect(JSON.parse(log.oud_json)).toEqual({ codenaam: oud });
    expect(JSON.parse(log.nieuw_json)).toMatchObject({ codenaam: nieuw });
  });

  it('the beheerder can too', async () => {
    expect((await route(pool, x.lid, { codenaam: `Lijster-${tag}` }, beheerder)).status).toBe(200);
  });

  it("keeps everything with the person: the id, the links, the absences and the membership don't move", async () => {
    const link = insert('dienstrooster_person_access_link', { person_id: y.id, token_hash: crypto.randomBytes(32).toString('hex'), geldt_voor_periode_id: periode, aangemaakt_op: now });
    const afw = insert('dienstrooster_absence', { person_id: y.id, van_datum: '2097-03-03', tot_datum: '2097-03-04', soort: 'VAKANTIE', aangemaakt_door: y.id, aangemaakt_op: now });
    expect((await route(pool, y.lid, { codenaam: `Specht-${tag}` })).status).toBe(200);
    expect(db.prepare('SELECT person_id, ingetrokken_op FROM dienstrooster_person_access_link WHERE id = ?').get(link)).toEqual({ person_id: y.id, ingetrokken_op: null });
    expect(db.prepare('SELECT person_id FROM dienstrooster_absence WHERE id = ?').get(afw)).toEqual({ person_id: y.id });
    expect(db.prepare('SELECT person_id FROM dienstrooster_pool_membership WHERE id = ?').get(y.lid)).toEqual({ person_id: y.id });
    expect(db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person WHERE codenaam = ?').get(`Specht-${tag}`)).toEqual({ n: 1 });
  });

  it('puts the copy of the preferences on the disk under the new one at once, also when both look the same as a file name (2.27.0)', async () => {
    const kopieen = () => fs.readdirSync(BACKUP_DIR).filter((f) => f.includes(`__${y.id}__`));
    const slot = insert('dienstrooster_shift_slot', {
      period_id: periode,
      shift_type_id: insert('dienstrooster_shift_type', { pool_id: pool, naam: 'Avond', teller: 'AVOND' }),
      datum: '2097-03-05',
      iso_jaar: 2097,
      iso_week: 10,
    });
    insert('dienstrooster_availability', { person_id: y.id, slot_id: slot, blocking_level: 'ABSOLUUT', source: 'MANUAL', aangemaakt_op: now });
    try {
      for (const naam of [`Zoë-${tag}`, `Zoé-${tag}`]) {
        const oud = codenaam(y.id);
        writePreferencesBackup(y.id, periode);
        expect((await route(pool, y.lid, { codenaam: naam })).status).toBe(200);
        expect(kopieen()).toHaveLength(1);
        const inhoud = fs.readFileSync(path.join(BACKUP_DIR, kopieen()[0]), 'utf-8');
        expect(inhoud).toContain(naam);
        expect(inhoud).not.toContain(oud);
        expect(kopieen()[0].startsWith(`Zo_-${tag}__`)).toBe(true);
      }
    } finally {
      await route(pool, y.lid, { codenaam: `Specht-${tag}` });
      for (const f of kopieen()) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
    }
  });

  it('refuses a codenaam someone else has, also in other capitals, and leaves both as they were', async () => {
    const voor = [codenaam(x.id), codenaam(y.id)];
    for (const poging of [codenaam(y.id), codenaam(y.id).toUpperCase(), codenaam(y.id).toLowerCase()]) {
      const r = await route(pool, x.lid, { codenaam: poging });
      expect(r.status, poging).toBe(409);
      expect(r.body.error?.code).toBe('CODENAAM_BESTAAT');
    }
    expect([codenaam(x.id), codenaam(y.id)]).toEqual(voor);
  });

  it('a change of capitals of one\'s own codenaam is fine; the same codenaam changes nothing and logs nothing', async () => {
    const eigen = codenaam(x.id);
    expect((await route(pool, x.lid, { codenaam: eigen.toUpperCase() })).body.data?.gewijzigd).toBe(true);
    expect(codenaam(x.id)).toBe(eigen.toUpperCase());
    const logs = () => (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_audit_log WHERE entiteit_id = ?').get(x.id) as { n: number }).n;
    const voor = logs();
    const r = await route(pool, x.lid, { codenaam: eigen.toUpperCase() });
    expect(r.body.data).toEqual({ codenaam: eigen.toUpperCase(), gewijzigd: false, excel: null });
    expect(logs()).toBe(voor);
  });

  it('refuses Planner and Roosterbureau in any capitals: those rows of the flow are the planner\'s and the roosterbureau\'s', async () => {
    // 2.9.1 (audit of 2.9.0): Roosterbureau too, or a staff member's personal link went to the roosterbureau.
    for (const poging of ['Planner', 'planner', 'PLANNER', 'Roosterbureau', 'roosterbureau', ' ROOSTERBUREAU ']) {
      const r = await route(pool, x.lid, { codenaam: poging });
      expect(r.status, poging).toBe(409);
      expect(r.body.error?.code).toBe('CODENAAM_GERESERVEERD');
    }
  });

  it('Toevoegen refuses them too, for either dienst, and makes nobody (2.9.1)', async () => {
    const voor = (db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person').get() as { n: number }).n;
    for (const poging of ['Roosterbureau', 'roosterbureau', 'Planner']) {
      const res = await toevoegenRoute(
        new NextRequest(`http://localhost/api/planner/pool/${pool}/members`, {
          method: 'POST',
          headers: { Cookie: staffCookie(planner), 'Content-Type': 'application/json' },
          body: JSON.stringify({ codenaam: poging, geldig_vanaf: '2097-01-01', geldig_tot: '2097-12-31' }),
        }),
        { params: Promise.resolve({ id: pool }) }
      );
      expect(res.status, poging).toBe(409);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('CODENAAM_GERESERVEERD');
      // The AIOS adds through the same function (a reeks too).
      expect(voegLidToe({ id: aiosPool, type: 'AIOS' }, poging, '2097-01-01', '2097-12-31', aiosPlanner)).toMatchObject({ ok: false, code: 'CODENAAM_GERESERVEERD' });
    }
    expect((db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_person').get() as { n: number }).n).toBe(voor);
  });

  it('the same rules as Toevoegen: not empty, not too long, no e-mail address, one line', async () => {
    for (const poging of ['', '   ', 'x'.repeat(41), 'iemand@voorbeeld.test', 'twee\nregels', 12, null]) {
      const r = await route(pool, x.lid, { codenaam: poging });
      expect(r.status, String(poging)).toBe(400);
      expect(r.body.error?.code).toBe('INVALID_INPUT');
    }
  });

  it('never a login: a planner account keeps its codenaam', () => {
    const voor = codenaam(planner);
    expect(wijzigCodenaam(planner, `Nieuw-${tag}`, beheerder)).toMatchObject({ ok: false, code: 'STAFF_ACCOUNT' });
    expect(codenaam(planner)).toBe(voor);
  });

  it("only in the achterwacht's pools, and only for a membership of that pool", async () => {
    const a = persoon('aios', aiosPool);
    expect((await route(aiosPool, a.lid, { codenaam: `Aios-${tag}` }, aiosPlanner)).status).toBe(404);
    // x's membership asked through another pool.
    const anderePool = insert('dienstrooster_pool', { naam: `CnAnder-${tag}`, type: 'ACHTERWACHT', ruleset_id: ruleset, aangemaakt_op: now });
    expect((await route(anderePool, x.lid, { codenaam: `Ander-${tag}` })).status).toBe(404);
  });

  it("a planner of the AIOS cannot change one of the achterwacht's", async () => {
    const voor = codenaam(x.id);
    const r = await route(pool, x.lid, { codenaam: `Aiosplanner-${tag}` }, aiosPlanner);
    expect(r.status).toBeGreaterThanOrEqual(403);
    expect(codenaam(x.id)).toBe(voor);
  });

  it('Toevoegen with the new codenaam finds the same person afterwards, and the old codenaam is free', async () => {
    const nu = codenaam(y.id);
    const gevonden = db.prepare('SELECT id FROM dienstrooster_person WHERE codenaam = ? COLLATE NOCASE').get(nu.toLowerCase()) as { id: string };
    expect(gevonden.id).toBe(y.id);
    expect(db.prepare('SELECT 1 FROM dienstrooster_person WHERE codenaam = ?').get(`cn-y-${tag}`)).toBeUndefined();
  });
});
