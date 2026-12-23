import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { localIsoDate } from '@/lib/localDate';
import { createSessionToken, SESSION_COOKIE_NAME, STAFF_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload, type SmtpSink } from '@/tests/smtpSink';
import { GET as stand, POST as versturen } from './route';
import { POST as finalize } from '../finalize/route';
import { POST as publish } from '../publish/route';
import { POST as naarRoosterbureau } from '../roosterbureau-mail/route';
import { legStandVast, roosterbureauStand } from '@/lib/roosterbureauStand';

/**
 * 2.12.0: what the roosterbureau does not have yet of a definitief roster is the difference between the
 * roster now and what it last got (lib/roosterbureauStand.ts). Only that goes out, only what the planner
 * saw, and only a mail that went out counts.
 */

let sink: SmtpSink;
// Vitest sets BASE_URL to "/" for its own purposes; the links need the Host header.
let viteBase: string | undefined;
beforeAll(async () => {
  sink = await startSmtpSink();
  viteBase = process.env.BASE_URL;
  delete process.env.BASE_URL;
});
afterAll(async () => {
  await sink.close();
  if (viteBase !== undefined) process.env.BASE_URL = viteBase;
});

const created = { periods: [] as string[], pools: [] as string[], people: [] as string[], rulesets: [] as string[] };

function person(codenaam: string, rol = 'DEELNEMER'): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, ?, 1, datetime('now'))`
  ).run(id, codenaam, rol);
  created.people.push(id);
  return id;
}

/** A generated period with two people and two evening shifts: A on the 5th, B on the 12th. */
function createFixture() {
  const tag = crypto.randomUUID().slice(0, 6);
  const rulesetId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', datetime('now'))`
  ).run(rulesetId);
  created.rulesets.push(rulesetId);
  const poolId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_pool (id, naam, ruleset_id, aangemaakt_op) VALUES (?, 'Pool', ?, datetime('now'))`
  ).run(poolId, rulesetId);
  created.pools.push(poolId);
  const periodId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period
       (id, pool_id, naam, start_datum, eind_datum, deadline, status, aangemaakt_op)
     VALUES (?, ?, 'Voorjaar', '2027-01-04', '2027-01-17', '2026-12-01T17:00', 'GEGENEREERD', datetime('now'))`
  ).run(periodId, poolId);
  created.periods.push(periodId);

  const a = person(`A-${tag}`);
  const b = person(`B-${tag}`);
  for (const id of [a, b]) {
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, '2020-01-01', '2100-12-31')`
    ).run(crypto.randomUUID(), id, poolId);
  }
  const shiftTypeId = crypto.randomUUID();
  db.prepare(`INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller) VALUES (?, ?, 'Avond', 'AVOND')`).run(
    shiftTypeId,
    poolId
  );
  const slots: Record<string, string> = {};
  for (const [datum, week, who] of [
    ['2027-01-05', 1, a],
    ['2027-01-12', 2, b],
  ] as const) {
    const slotId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO dienstrooster_shift_slot (id, period_id, shift_type_id, datum, iso_jaar, iso_week, benodigd_aantal_personen)
       VALUES (?, ?, ?, ?, 2027, ?, 1)`
    ).run(slotId, periodId, shiftTypeId, datum, week);
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
    ).run(crypto.randomUUID(), periodId, who, slotId);
    slots[datum] = slotId;
  }
  return { periodId, a, b, slots, planner: person(`Planner-${tag}`, 'PLANNER'), tag };
}

function call(
  route: typeof finalize | typeof versturen,
  periodId: string,
  plannerId: string,
  body: Record<string, unknown> = { confirmOverrides: true, definitief_deadline: localIsoDate() }
) {
  const token = createSessionToken(
    { kind: 'staff', personId: plannerId, sessionVersion: getSessionVersion(plannerId)! } as never,
    STAFF_SESSION_MAX_AGE_SECONDS
  );
  return route(
    new NextRequest(`http://localhost/api/planner/period/${periodId}/x`, {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}`, 'Content-Type': 'application/json', Host: 'rooster.test' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: periodId }) }
  );
}


afterEach(() => {
  clearSmtpConfig();
  sink.received.length = 0;
  for (const id of created.periods) {
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE entiteit_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_roosterbureau_stand WHERE period_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_notification WHERE periode_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_shift_slot WHERE period_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_person_access_link WHERE geldt_voor_periode_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(id);
  }
  for (const id of created.pools) {
    db.prepare('DELETE FROM dienstrooster_shift_type WHERE pool_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE pool_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(id);
  }
  for (const id of created.rulesets) db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(id);
  for (const id of created.people) db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  created.periods = [];
  created.pools = [];
  created.people = [];
  created.rulesets = [];
});


function get(periodId: string, plannerId: string) {
  const token = createSessionToken(
    { kind: 'staff', personId: plannerId, sessionVersion: getSessionVersion(plannerId)! } as never,
    STAFF_SESSION_MAX_AGE_SECONDS
  );
  return stand(new NextRequest(`http://localhost/api/planner/period/${periodId}/roosterbureau-wijzigingen`, { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } }), {
    params: Promise.resolve({ id: periodId }),
  });
}

async function wijzigingen(periodId: string, plannerId: string) {
  const res = await get(periodId, plannerId);
  expect(res.status).toBe(200);
  return (await res.json()).data as {
    definitief: boolean;
    bekend: boolean;
    mail_ingesteld: boolean;
    wijzigingen: Array<{ slot_id: string; datum: string; dienst: string; was: string | null; nu: string | null }>;
  };
}

/** Published and made definitief with the mail set up: the roosterbureau got the whole roster. */
async function definitief(f: ReturnType<typeof createFixture>) {
  configureSmtp(sink);
  expect((await call(publish, f.periodId, f.planner)).status).toBe(200);
  const res = await call(finalize, f.periodId, f.planner);
  expect(res.status).toBe(200);
  expect((await res.json()).data.roosterbureau).toEqual({ verstuurd: true });
  sink.received.length = 0;
}

const geef = (slotId: string, personId: string | null) =>
  personId
    ? db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE slot_id = ?').run(personId, slotId)
    : db.prepare('DELETE FROM dienstrooster_assignment WHERE slot_id = ?').run(slotId);

const roosterbureauMails = () =>
  sink.received
    .map((m) => verzendlijstPayload(m.raw))
    .filter((l: { soort: string }) => l.soort === 'ROOSTER_ROOSTERBUREAU')
    .map((l: { berichten: Array<{ onderwerp: string; tekst: string; personen: string[]; codenaam: string }> }) => l.berichten[0]);

describe('wijzigingen naar het roosterbureau', () => {
  it('after Definitief maken the roosterbureau has it all: no change is open', async () => {
    const f = createFixture();
    await definitief(f);
    const d = await wijzigingen(f.periodId, f.planner);
    expect(d).toMatchObject({ definitief: true, bekend: true, mail_ingesteld: true, wijzigingen: [] });
  });

  it('a change by hand is open, goes out as only that line, and is then no longer open', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-05'], f.b);

    const d = await wijzigingen(f.periodId, f.planner);
    expect(d.wijzigingen).toEqual([
      { slot_id: f.slots['2027-01-05'], datum: '2027-01-05', dienst: 'avonddienst', feestdag_naam: null, was: `A-${f.tag}`, nu: `B-${f.tag}` },
    ]);

    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect(res.status).toBe(200);
    expect((await res.json()).data.roosterbureau).toEqual({ verstuurd: true, aantal: 1 });
    const [bericht] = roosterbureauMails();
    expect(bericht.codenaam).toBe('Roosterbureau');
    expect(bericht.onderwerp).toBe('Wijziging rooster achterwacht Voorjaar');
    expect(bericht.tekst).toContain('Hieronder staat de wijziging sinds de vorige versie die je kreeg');
    expect(bericht.tekst.split('\n').filter((r) => r.includes('avonddienst:'))).toEqual([
      `dinsdag 5 januari 2027, avonddienst: was {[A-${f.tag}]}, nu {[B-${f.tag}]}`,
    ]);
    expect(bericht.tekst).not.toContain('12 januari');
    expect(bericht.personen).toEqual([`A-${f.tag}`, `B-${f.tag}`].sort((a, b) => b.length - a.length || a.localeCompare(b)));

    expect((await wijzigingen(f.periodId, f.planner)).wijzigingen).toEqual([]);
  });

  it('a change undone is no change, and two changes to one dienst are one line', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-05'], f.b);
    geef(f.slots['2027-01-05'], f.a);
    expect((await wijzigingen(f.periodId, f.planner)).wijzigingen).toEqual([]);

    const c = person(`C-${f.tag}`);
    geef(f.slots['2027-01-12'], f.a);
    geef(f.slots['2027-01-12'], c);
    expect((await wijzigingen(f.periodId, f.planner)).wijzigingen.map((w) => [w.was, w.nu])).toEqual([[`B-${f.tag}`, `C-${f.tag}`]]);
  });

  it('a dienst made empty says nog niemand', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-12'], null);
    expect((await wijzigingen(f.periodId, f.planner)).wijzigingen.map((w) => [w.was, w.nu])).toEqual([[`B-${f.tag}`, null]]);
    await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-12']] });
    expect(roosterbureauMails()[0].tekst).toContain(`dinsdag 12 januari 2027, avonddienst: was {[B-${f.tag}]}, nu nog niemand`);
  });

  it('only the changes the planner saw go out: one made since waits for its own turn', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-05'], f.b);
    geef(f.slots['2027-01-12'], f.a);
    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect((await res.json()).data.roosterbureau).toEqual({ verstuurd: true, aantal: 1 });
    expect((await wijzigingen(f.periodId, f.planner)).wijzigingen.map((w) => w.slot_id)).toEqual([f.slots['2027-01-12']]);
  });

  it('nothing is recorded when no mail can go out: the change stays open', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-05'], f.b);
    clearSmtpConfig();
    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect((await res.json()).data.roosterbureau).toMatchObject({ verstuurd: false, reden: 'NIET_INGESTELD' });
    const d = await wijzigingen(f.periodId, f.planner);
    expect(d.mail_ingesteld).toBe(false);
    expect(d.wijzigingen).toHaveLength(1);
  });

  it('a change undone before Versturen sends nothing', async () => {
    const f = createFixture();
    await definitief(f);
    geef(f.slots['2027-01-05'], f.b);
    geef(f.slots['2027-01-05'], f.a);
    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect((await res.json()).data.roosterbureau).toMatchObject({ verstuurd: false, reden: 'NIETS' });
    expect(roosterbureauMails()).toHaveLength(0);
  });

  it('without a known version only the whole roster helps; after it the changes count again', async () => {
    const f = createFixture();
    // Made definitief without mail: the roosterbureau got nothing.
    await call(publish, f.periodId, f.planner);
    await call(finalize, f.periodId, f.planner);
    expect(await wijzigingen(f.periodId, f.planner)).toMatchObject({ definitief: true, bekend: false, wijzigingen: [] });

    configureSmtp(sink);
    geef(f.slots['2027-01-05'], f.b);
    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect((await res.json()).data.roosterbureau).toMatchObject({ verstuurd: false, reden: 'ONBEKEND' });
    // A swap passed on alone does not make it known: two rows would make every other dienst a change.
    legStandVast(f.periodId, [{ slot_id: f.slots['2027-01-05'], person_id: f.b }]);
    expect(roosterbureauStand(f.periodId).bekend).toBe(false);

    expect((await call(naarRoosterbureau, f.periodId, f.planner, {})).status).toBe(200);
    expect(await wijzigingen(f.periodId, f.planner)).toMatchObject({ bekend: true, wijzigingen: [] });
  });

  it('a voorlopig roster has no changes for the roosterbureau and sends none', async () => {
    const f = createFixture();
    configureSmtp(sink);
    await call(publish, f.periodId, f.planner);
    expect(await wijzigingen(f.periodId, f.planner)).toMatchObject({ definitief: false, wijzigingen: [] });
    const res = await call(versturen, f.periodId, f.planner, { slot_ids: [f.slots['2027-01-05']] });
    expect(res.status).toBe(409);
  });

  it('refuses a body without the changes, and a participant', async () => {
    const f = createFixture();
    await definitief(f);
    for (const body of [{}, { slot_ids: [] }, { slot_ids: 'x' }, { slot_ids: [1] }]) {
      expect((await call(versturen, f.periodId, f.planner, body)).status).toBe(400);
    }
    expect((await get(f.periodId, f.a)).status).toBe(401);
  });
});
