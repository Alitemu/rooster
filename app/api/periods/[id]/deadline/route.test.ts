import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { buildWorld, deleteRowsAfter, rowidSnapshot, staffCookie, type World } from '../../../../../tests/fixtures/dienstWorlds';
import { startSmtpSink, configureSmtp, clearSmtpConfig, verzendlijstPayload } from '../../../../../tests/smtpSink';
import { nieuweDeadlineBericht } from '@/lib/deadlineMail';
import { PATCH } from './route';

/**
 * Moving the deadline of an open period:
 * - only a deadline the forms can write is kept: a number or an object used to pass `new Date(...)` and was stored
 *   as it came, and a deadline that cannot be read is never passed, so the period took input for ever;
 * - the version of the period is kept (row_version): a planner who looked at an older state does not overwrite
 *   what another planner did since, and the write is refused as a whole;
 * - whoever was invited read the old deadline, so everyone is mailed the new one (2.32.0): only after the
 *   invitations, only when it really changed, and it counts as a reminder for who has not handed in.
 */

let snapshot: Map<string, number>;
let w: World;
const patch = (body: unknown) =>
  PATCH(
    new NextRequest(`http://localhost/api/periods/${w.period}/deadline`, {
      method: 'PATCH',
      headers: { cookie: staffCookie(w.planner), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: w.period }) }
  );
const rij = () => db.prepare('SELECT deadline, row_version FROM dienstrooster_schedule_period WHERE id = ?').get(w.period) as { deadline: string; row_version: number };

beforeAll(() => {
  snapshot = rowidSnapshot();
  w = buildWorld('ACHTERWACHT');
  db.prepare(`UPDATE dienstrooster_schedule_period SET status = 'OPEN', definitief_op = NULL, gepubliceerd_op = NULL, deadline = '2098-02-20T23:59' WHERE id = ?`).run(w.period);
});
afterAll(() => deleteRowsAfter(snapshot));
afterEach(() => clearSmtpConfig());

describe('PATCH /api/periods/[id]/deadline', () => {
  it('moves the deadline of an open period', async () => {
    const voor = rij();
    const res = await patch({ deadline: '2098-02-25T12:00', rowVersion: voor.row_version });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(rij()).toEqual({ deadline: '2098-02-25T12:00', row_version: voor.row_version + 1 });
  });

  it('refuses a deadline that is not written as one, and keeps the old', async () => {
    const voor = rij();
    for (const deadline of [4070908800000, { a: 1 }, ['2098-02-25T12:00'], '25-02-2098', 'morgen', '2098-02-25']) {
      const res = await patch({ deadline });
      expect(res.status, JSON.stringify(deadline)).toBe(400);
    }
    expect(rij()).toEqual(voor);
  });

  it('refuses an old version of the period as a whole, 409, and keeps what is there', async () => {
    const voor = rij();
    const res = await patch({ deadline: '2098-02-26T12:00', rowVersion: voor.row_version - 1 });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('ROW_VERSION_CONFLICT');
    expect(rij()).toEqual(voor);
  });
});

describe('the mail about the new deadline', () => {
  const herinnerd = () =>
    (db.prepare(`SELECT COUNT(*) AS n FROM dienstrooster_notification_log WHERE period_id = ? AND type = 'REMINDER'`).get(w.period) as { n: number }).n;
  const zet = (op: string | null) => db.prepare('UPDATE dienstrooster_schedule_period SET uitgenodigd_op = ? WHERE id = ?').run(op, w.period);

  it('goes to everyone who was invited, with both dates and a link; not before the invitations nor for the same deadline', async () => {
    const sink = await startSmtpSink();
    try {
      configureSmtp(sink);
      zet(null);
      const zonder = await (await patch({ deadline: '2098-02-10T12:00', rowVersion: rij().row_version })).json();
      expect(zonder.data.mail).toBeNull();
      expect(sink.received).toHaveLength(0);

      zet('2098-01-01T09:00:00.000Z');
      const voor = herinnerd();
      const met = await (await patch({ deadline: '2098-02-12T17:00', rowVersion: rij().row_version })).json();
      expect(met.data.mail.verstuurd, JSON.stringify(met)).toBe(true);
      expect(sink.received).toHaveLength(1);
      const lijst = verzendlijstPayload(sink.received[0].raw);
      expect(lijst.soort).toBe('DEADLINE_GEWIJZIGD');
      expect(lijst.berichten).toHaveLength(met.data.mail.aantal);
      for (const b of lijst.berichten) {
        expect(b.tekst).toContain('De nieuwe deadline is woensdag 12 februari 2098 om 17:00. Eerst was dat maandag 10 februari 2098 om 12:00.');
        expect(b.tekst).toMatch(/\/person\/[0-9a-f]+/);
      }
      expect(lijst.terugmeld_code).not.toBeNull();
      expect(herinnerd()).toBeGreaterThan(voor);

      const zelfde = await (await patch({ deadline: '2098-02-12T17:00', rowVersion: rij().row_version })).json();
      expect(zelfde.data?.mail ?? null).toBeNull();
      expect(sink.received).toHaveLength(1);
    } finally {
      await sink.close();
    }
  });

  it('without mail the deadline still moves, and the planner is told nobody was mailed', async () => {
    zet('2098-01-01T09:00:00.000Z');
    const r = await (await patch({ deadline: '2098-02-13T17:00', rowVersion: rij().row_version })).json();
    expect(r.data.mail).toMatchObject({ verstuurd: false, reden: 'NIET_INGESTELD' });
    expect(rij().deadline).toBe('2098-02-13T17:00');
  });

  it('says what is still to do per person', () => {
    const tekst = (groep: 'NIET_BEGONNEN' | 'BEZIG' | 'INGEDIEND') =>
      nieuweDeadlineBericht({ naam: 'P', deadline: '2098-03-06T17:00' }, '2098-03-05T17:00', { codenaam: 'staf01', groep }, 'https://rooster.test/person/x', 'planner@rooster.test').tekst;
    expect(tekst('NIET_BEGONNEN')).toContain('Je hebt je voorkeuren nog niet ingevuld.');
    expect(tekst('BEZIG')).toContain('maar je hebt ze nog niet ingediend');
    expect(tekst('INGEDIEND')).toContain('Je hoeft dus niets te doen.');
    expect(tekst('BEZIG')).toContain('mail naar planner@rooster.test');
  });
});
