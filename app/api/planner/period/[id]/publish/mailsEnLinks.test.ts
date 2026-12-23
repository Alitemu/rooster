import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { db } from '@/db/client';
import { createSessionToken, SESSION_COOKIE_NAME, STAFF_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';
import { issuePersonLink, laatOudereLinksVervallen, linkGrens, LINK_VERVANGT } from '@/lib/periodInvitations';
import { stuurDefinitiefHerinneringen } from '@/lib/definitiefHerinnering';
import { localIsoDate } from '@/lib/localDate';
import { hashToken } from '@/lib/auth';
import { POST as publish } from './route';
import { POST as unpublish } from '../unpublish/route';

/**
 * The rules of 2.9.0 (the planner's wishes), with the real routes and a mail server that takes what is sent:
 * - no voorlopig roster goes out without the date it becomes definitief, the staff's deadline for remarks,
 *   and the mail names that date; the roster never becomes definitief by itself, the planner is mailed
 *   once the date has passed (codenaam Planner, the row the flow already has);
 * - a withdrawal mails everyone who got the voorlopig roster, and only when that mail really went out;
 * - per person per period one working link of each kind: a mail with a new roster link ends the older
 *   roster links, never the swap link, and only once the mail went out; nobody is logged out by it.
 */

let sink: SmtpSink;
let failing: SmtpSink;
let rowidsBefore: Map<string, number>;
const ids: Record<string, string> = {};

function tables(): string[] {
  return (
    db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`).all() as Array<{ name: string }>
  ).map((t) => t.name);
}

function insert(table: string, row: Record<string, unknown>): string {
  const id = crypto.randomUUID();
  const cols = ['id', ...Object.keys(row)];
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(id, ...Object.values(row).map((v) => v as never));
  return id;
}

function cookie(): string {
  const token = createSessionToken({ kind: 'staff', personId: ids.planner, sessionVersion: getSessionVersion(ids.planner)! } as never, STAFF_SESSION_MAX_AGE_SECONDS);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

/** A generated period of one week, every evening filled, the two people taking part. */
function periode(): string {
  const now = new Date().toISOString();
  const id = insert('dienstrooster_schedule_period', {
    pool_id: ids.pool,
    naam: `Mails ${crypto.randomUUID().slice(0, 6)}`,
    start_datum: '2031-03-03',
    eind_datum: '2031-03-09',
    deadline: '2030-12-01T12:00:00.000Z',
    status: 'GEGENEREERD',
    bevroren_ruleset_json: JSON.stringify({ windowWeeks: 0, bandAvond: [3, 4], bandWeekend: [0, 0], bandFeestdag: [0, 0] }),
    aangemaakt_op: now,
  });
  ['2031-03-03', '2031-03-04', '2031-03-05', '2031-03-06', '2031-03-07', '2031-03-08', '2031-03-09'].forEach((datum, i) => {
    const slot = insert('dienstrooster_shift_slot', { period_id: id, shift_type_id: ids.avond, datum, iso_jaar: 2031, iso_week: 10, is_feestdag: 0, benodigd_aantal_personen: 1 });
    insert('dienstrooster_assignment', { schedule_version_id: id, person_id: i % 2 ? ids.B : ids.A, slot_id: slot, bron: 'SOLVER', row_version: 1, aangemaakt_op: now });
  });
  return id;
}

const req = (pad: string, body: unknown) =>
  new NextRequest(`http://localhost/api/${pad}`, {
    method: 'POST',
    headers: { Cookie: cookie(), 'Content-Type': 'application/json', Host: 'rooster.test' },
    body: JSON.stringify(body),
  });

async function publiceer(periodId: string, body: Record<string, unknown> = { definitief_deadline: '2031-03-02' }) {
  const res = await publish(req(`planner/period/${periodId}/publish`, { confirmOverrides: true, ...body }), { params: Promise.resolve({ id: periodId }) });
  return { status: res.status, body: (await res.json()) as { error?: { code?: string; message?: string } | string; data?: { mail?: { verstuurd: boolean } } } };
}

async function trekIn(periodId: string) {
  const res = await unpublish(req(`planner/period/${periodId}/unpublish`, {}), { params: Promise.resolve({ id: periodId }) });
  return { status: res.status, body: (await res.json()) as { data?: { mail: { verstuurd: boolean; aantal?: number } | null } } };
}

const veld = (periodId: string) =>
  db.prepare('SELECT status, definitief_deadline, voorlopig_gemaild_op, deadline_herinnering_op FROM dienstrooster_schedule_period WHERE id = ?').get(periodId) as {
    status: string;
    definitief_deadline: string | null;
    voorlopig_gemaild_op: string | null;
    deadline_herinnering_op: string | null;
  };

const links = (personId: string, periodId: string) =>
  db.prepare('SELECT id, soort, ingetrokken_op, vervangen_op FROM dienstrooster_person_access_link WHERE person_id = ? AND geldt_voor_periode_id = ? ORDER BY rowid').all(personId, periodId) as Array<{
    id: string;
    soort: string;
    ingetrokken_op: string | null;
    vervangen_op: string | null;
  }>;

beforeAll(async () => {
  rowidsBefore = new Map(tables().map((t) => [t, (db.prepare(`SELECT COALESCE(MAX(rowid), 0) AS m FROM ${t}`).get() as { m: number }).m]));
  sink = await startSmtpSink();
  failing = await startSmtpSink({ refuse: () => true });
  const now = new Date().toISOString();
  const ruleset = insert('dienstrooster_ruleset', { naam: 'Mails', config_json: '{}', aangemaakt_op: now });
  ids.pool = insert('dienstrooster_pool', { naam: 'Mails', ruleset_id: ruleset, aangemaakt_op: now });
  ids.avond = insert('dienstrooster_shift_type', { pool_id: ids.pool, naam: 'Avond', teller: 'AVOND' });
  for (const wie of ['A', 'B']) {
    ids[wie] = insert('dienstrooster_person', { codenaam: `Mails-${wie}-${crypto.randomUUID().slice(0, 6)}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    insert('dienstrooster_pool_membership', { person_id: ids[wie], pool_id: ids.pool, deelnamefactor: 1, geldig_vanaf: '2020-01-01', geldig_tot: '2100-12-31' });
  }
  ids.planner = insert('dienstrooster_person', { codenaam: `Mails-planner-${crypto.randomUUID().slice(0, 6)}`, rol: 'PLANNER', actief: 1, aangemaakt_op: now });
});

afterEach(() => {
  clearSmtpConfig();
  sink.received.length = 0;
  failing.received.length = 0;
});

afterAll(async () => {
  await sink.close();
  await failing.close();
  db.pragma('foreign_keys = OFF');
  try {
    for (const table of tables()) db.prepare(`DELETE FROM ${table} WHERE rowid > ?`).run(rowidsBefore.get(table) ?? 0);
  } finally {
    db.pragma('foreign_keys = ON');
  }
});

describe('the date for definitief before the voorlopig roster goes out', () => {
  it('is required, a real date, today or later; without it nothing is published', async () => {
    const p = periode();
    for (const [body, tekst] of [
      [{}, 'Vul eerst de datum in'],
      [{ definitief_deadline: '31-12-2099' }, 'Die datum bestaat niet'],
      [{ definitief_deadline: '2099-02-30' }, 'Die datum bestaat niet'],
      [{ definitief_deadline: '2020-01-01' }, 'in het verleden'],
      // 2.27.0: not after the period has begun (3 March 2031).
      [{ definitief_deadline: '2031-03-03' }, 'te laat. Kies uiterlijk 02-03-2031, de dag voordat de periode begint.'],
      [{ definitief_deadline: '2099-12-31' }, 'te laat'],
    ] as const) {
      const r = await publiceer(p, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(typeof r.body.error === 'object' && r.body.error?.code).toBe('DEFINITIEF_DEADLINE');
      expect(typeof r.body.error === 'object' && r.body.error?.message).toContain(tekst);
    }
    expect(veld(p).status).toBe('GEGENEREERD');
    // Today is allowed.
    expect((await publiceer(p, { definitief_deadline: localIsoDate() })).status).toBe(200);
  });

  it('is kept, and the mail names it as the deadline for remarks, without the old "two weeks"', async () => {
    configureSmtp(sink);
    const p = periode();
    const r = await publiceer(p, { definitief_deadline: '2031-03-02' });
    expect(r.status).toBe(200);
    expect(veld(p).definitief_deadline).toBe('2031-03-02');
    const lijst = verzendlijstPayload(sink.received[0].raw);
    expect(lijst.soort).toBe('ROOSTER_VOORLOPIG');
    for (const b of lijst.berichten) {
      expect(b.tekst).toContain('Laat het de planner uiterlijk 02-03-2031 weten');
      expect(b.tekst).toContain('Daarna wordt het rooster definitief gemaakt.');
      expect(b.tekst).not.toContain('ongeveer twee weken');
      expect(b.tekst).toContain(LINK_VERVANGT.ROOSTER);
      // The warning stays right under the link, as before 2.9.0; the new sentence comes after it.
      expect(b.tekst).toMatch(/\/person\/\S+\n\nDeze link is alleen voor jou\. Stuur hem niet door\.\n\n/);
    }
    expect(veld(p).voorlopig_gemaild_op).not.toBeNull();
  });

  it('without mail set up the roster is published, and nothing records a mail that did not go', async () => {
    const p = periode();
    const r = await publiceer(p);
    expect(r.status).toBe(200);
    expect(r.body.data!.mail!.verstuurd).toBe(false);
    expect(veld(p).voorlopig_gemaild_op).toBeNull();
  });
});

describe('a withdrawal mails who got the voorlopig roster', () => {
  it('after a mailed roster: everyone gets the mail, no link in it, and the date and the record go', async () => {
    configureSmtp(sink);
    const p = periode();
    await publiceer(p);
    sink.received.length = 0;
    const r = await trekIn(p);
    expect(r.status).toBe(200);
    expect(r.body.data!.mail).toEqual({ verstuurd: true, aantal: 2 });
    const lijst = verzendlijstPayload(sink.received[0].raw);
    expect(lijst.soort).toBe('ROOSTER_INGETROKKEN');
    expect(lijst.berichten).toHaveLength(2);
    for (const b of lijst.berichten) {
      expect(b.tekst).toMatch(/Het voorlopige rooster van Mails \w+ is ingetrokken\./);
      expect(b.tekst).toContain('Je krijgt bericht zodra er een nieuw rooster staat.');
      expect(b.tekst).not.toMatch(/\/person\//);
    }
    expect(veld(p)).toMatchObject({ status: 'GEGENEREERD', definitief_deadline: null, voorlopig_gemaild_op: null, deadline_herinnering_op: null });
  });

  it('only to whom the roster was mailed (2.9.1): not to someone added since, still to someone gone since', async () => {
    configureSmtp(sink);
    const p = periode();
    await publiceer(p);
    expect(JSON.parse((db.prepare('SELECT rooster_ontvangers_json AS j FROM dienstrooster_schedule_period WHERE id = ?').get(p) as { j: string }).j).sort()).toEqual(
      [ids.A, ids.B].sort()
    );
    const now = new Date().toISOString();
    const c = insert('dienstrooster_person', { codenaam: `Mails-C-${crypto.randomUUID().slice(0, 6)}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
    const lidC = insert('dienstrooster_pool_membership', { person_id: c, pool_id: ids.pool, deelnamefactor: 1, geldig_vanaf: '2020-01-01', geldig_tot: '2100-12-31' });
    db.prepare("UPDATE dienstrooster_pool_membership SET geldig_tot = '2021-12-31' WHERE person_id = ? AND pool_id = ?").run(ids.B, ids.pool);
    try {
      sink.received.length = 0;
      const r = await trekIn(p);
      expect(r.body.data!.mail).toEqual({ verstuurd: true, aantal: 2 });
      const aan = verzendlijstPayload(sink.received[0].raw).berichten.map((b: { codenaam: string }) => b.codenaam);
      const naam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
      expect(aan.sort()).toEqual([naam(ids.A), naam(ids.B)].sort());
      expect(db.prepare('SELECT rooster_ontvangers_json AS j FROM dienstrooster_schedule_period WHERE id = ?').get(p)).toEqual({ j: null });
    } finally {
      db.prepare("UPDATE dienstrooster_pool_membership SET geldig_tot = '2100-12-31' WHERE person_id = ? AND pool_id = ?").run(ids.B, ids.pool);
      db.prepare('DELETE FROM dienstrooster_pool_membership WHERE id = ?').run(lidC);
    }
  });

  it('a roster published before 2.9.1 has no list: everyone taking part, as 2.9.0 did', async () => {
    configureSmtp(sink);
    const p = periode();
    await publiceer(p);
    db.prepare('UPDATE dienstrooster_schedule_period SET rooster_ontvangers_json = NULL WHERE id = ?').run(p);
    sink.received.length = 0;
    const r = await trekIn(p);
    expect(r.body.data!.mail).toEqual({ verstuurd: true, aantal: 2 });
  });

  it('after a roster that went out without mail: no mail now either', async () => {
    const p = periode();
    await publiceer(p);
    configureSmtp(sink);
    const r = await trekIn(p);
    expect(r.status).toBe(200);
    expect(r.body.data!.mail).toBeNull();
    expect(sink.received).toHaveLength(0);
  });
});

describe('one working link of each kind per person per period', () => {
  it('a sent roster mail ends the older roster links, never the swap link, and nobody is logged out', async () => {
    configureSmtp(sink);
    const p = periode();
    issuePersonLink(ids.A, p, 'https://rooster.test', 'ROOSTER');
    issuePersonLink(ids.A, p, 'https://rooster.test', 'RUIL');
    const versie = getSessionVersion(ids.A);
    await publiceer(p);
    const na = links(ids.A, p);
    expect(na.map((l) => [l.soort, l.ingetrokken_op === null])).toEqual([
      ['ROOSTER', false],
      ['RUIL', true],
      ['ROOSTER', true],
    ]);
    expect(na[0].vervangen_op).not.toBeNull();
    expect(na[1].vervangen_op).toBeNull();
    // Replacing ends no session: the newest link works, and the session version is the same.
    expect(getSessionVersion(ids.A)).toBe(versie);
  });

  it('a roster mail that fails ends no link: the older one keeps working', async () => {
    configureSmtp(failing);
    const p = periode();
    issuePersonLink(ids.B, p, 'https://rooster.test', 'ROOSTER');
    const r = await publiceer(p);
    expect(r.status).toBe(200);
    expect(r.body.data!.mail!.verstuurd).toBe(false);
    const roosterLinks = links(ids.B, p).filter((l) => l.soort === 'ROOSTER');
    expect(roosterLinks.length).toBe(2);
    expect(roosterLinks.every((l) => l.ingetrokken_op === null)).toBe(true);
  });

  it('ends the links of a kind from before the mail, and leaves another period and another kind alone', () => {
    const p = periode();
    const q = periode();
    for (let i = 0; i < 2; i++) issuePersonLink(ids.A, p, 'https://rooster.test', 'RUIL');
    issuePersonLink(ids.A, q, 'https://rooster.test', 'RUIL');
    issuePersonLink(ids.A, p, 'https://rooster.test', 'ROOSTER');
    const grens = linkGrens();
    issuePersonLink(ids.A, p, 'https://rooster.test', 'RUIL'); // the mail's own
    expect(laatOudereLinksVervallen(ids.A, p, 'RUIL', grens)).toBe(2);
    expect(links(ids.A, p).filter((l) => l.soort === 'RUIL' && l.ingetrokken_op === null)).toHaveLength(1);
    expect(links(ids.A, p).filter((l) => l.soort === 'ROOSTER' && l.ingetrokken_op === null)).toHaveLength(1);
    expect(links(ids.A, q).filter((l) => l.ingetrokken_op === null)).toHaveLength(1);
    // Nothing to do the second time.
    expect(laatOudereLinksVervallen(ids.A, p, 'RUIL', grens)).toBe(0);
  });

  it('a Link kwijt? while the mail is on its way: the link in the mail and that one both keep working (2.9.1)', () => {
    const p = periode();
    const oud = issuePersonLink(ids.A, p, 'https://rooster.test', 'ROOSTER');
    const grens = linkGrens();
    const inDeMail = issuePersonLink(ids.A, p, 'https://rooster.test', 'ROOSTER');
    const kwijt = issuePersonLink(ids.A, p, 'https://rooster.test', 'ROOSTER'); // asked meanwhile
    expect(laatOudereLinksVervallen(ids.A, p, 'ROOSTER', grens)).toBe(1);
    const staat = (url: string) =>
      (db.prepare('SELECT ingetrokken_op FROM dienstrooster_person_access_link WHERE token_hash = ?').get(hashToken(url.split('/person/')[1])) as { ingetrokken_op: string | null }).ingetrokken_op;
    expect(staat(oud)).not.toBeNull();
    expect(staat(inDeMail)).toBeNull();
    expect(staat(kwijt)).toBeNull();
  });

  it('never leaves someone without a working link: without a newer one, nothing lapses', () => {
    const p = periode();
    issuePersonLink(ids.B, p, 'https://rooster.test', 'ROOSTER');
    expect(laatOudereLinksVervallen(ids.B, p, 'ROOSTER', linkGrens())).toBe(0);
    expect(links(ids.B, p).filter((l) => l.ingetrokken_op === null)).toHaveLength(1);
  });
});

describe('the planner\'s reminder once the deadline has passed', () => {
  const zet = (periodId: string, velden: Record<string, unknown>) => {
    const sets = Object.keys(velden).map((k) => `${k} = ?`).join(', ');
    db.prepare(`UPDATE dienstrooster_schedule_period SET ${sets} WHERE id = ?`).run(...Object.values(velden).map((v) => v as never), periodId);
  };
  const gisteren = () => localIsoDate(new Date(Date.now() - 86400000));

  it('goes once to Planner the day after the deadline, and says the roster is not made definitief by itself', async () => {
    configureSmtp(sink);
    const p = periode();
    zet(p, { status: 'GEPUBLICEERD', gepubliceerd_op: new Date().toISOString(), definitief_deadline: gisteren() });
    expect(await stuurDefinitiefHerinneringen()).toBeGreaterThanOrEqual(1);
    const mijn = sink.received.map((m) => verzendlijstPayload(m.raw)).filter((l) => l.berichten.some((b) => b.onderwerp.includes(String(db.prepare('SELECT naam FROM dienstrooster_schedule_period WHERE id = ?').pluck().get(p)))));
    expect(mijn).toHaveLength(1);
    expect(mijn[0].soort).toBe('DEADLINE_DEFINITIEF');
    expect(mijn[0].berichten[0].codenaam).toBe('Planner');
    expect(mijn[0].berichten[0].tekst).toContain('Het rooster wordt niet vanzelf definitief.');
    expect(veld(p).deadline_herinnering_op).not.toBeNull();
    // Still voorlopig: the reminder never changes the status.
    expect(veld(p).status).toBe('GEPUBLICEERD');
    sink.received.length = 0;
    await stuurDefinitiefHerinneringen();
    expect(sink.received.filter((m) => m.raw.includes(p)).length).toBe(0);
    expect(veld(p).deadline_herinnering_op).not.toBeNull();
  });

  it('not on the day of the deadline itself, not for a definitief roster, and once more when the mail failed', async () => {
    configureSmtp(sink);
    const vandaag = periode();
    zet(vandaag, { status: 'GEPUBLICEERD', gepubliceerd_op: new Date().toISOString(), definitief_deadline: localIsoDate() });
    const definitief = periode();
    zet(definitief, { status: 'GEPUBLICEERD', gepubliceerd_op: new Date().toISOString(), definitief_op: new Date().toISOString(), definitief_deadline: gisteren() });
    await stuurDefinitiefHerinneringen();
    expect(veld(vandaag).deadline_herinnering_op).toBeNull();
    expect(veld(definitief).deadline_herinnering_op).toBeNull();

    clearSmtpConfig();
    configureSmtp(failing);
    const mislukt = periode();
    zet(mislukt, { status: 'GEPUBLICEERD', gepubliceerd_op: new Date().toISOString(), definitief_deadline: gisteren() });
    await stuurDefinitiefHerinneringen();
    expect(veld(mislukt).deadline_herinnering_op).toBeNull();
  });
});
