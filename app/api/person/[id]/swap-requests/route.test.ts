import { describe, it, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { hashToken } from '@/lib/auth';
import { createSessionToken, SESSION_COOKIE_NAME, PERSON_SESSION_MAX_AGE_SECONDS } from '@/lib/session';
import { getSessionVersion } from '@/lib/sessionVersion';
import { GET, POST } from './route';
import { POST as approve } from './[swap-id]/approve/route';
import { POST as reject } from './[swap-id]/reject/route';
import { GET as candidates } from './candidates/route';

/**
 * The rule: two shifts close together is the participants' own call.
 *
 * A swap that leaves someone with two shifts within the window used to be
 * refused outright, at request and at approval. It isn't the planner's
 * decision whether someone wants that - so it goes through, and the
 * colleague is warned about it (respondent_te_dichtbij) before approving.
 */

const created = { pools: [] as string[], people: [] as string[] };

function cookie(personId: string) {
  const token = createSessionToken(
    { kind: 'person', personId, sessionVersion: getSessionVersion(personId)! },
    PERSON_SESSION_MAX_AGE_SECONDS
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function createFixture() {
  const rulesetId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_ruleset (id, naam, config_json, aangemaakt_op) VALUES (?, 'R', '{}', datetime('now'))`
  ).run(rulesetId);
  const poolId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_pool (id, naam, ruleset_id, aangemaakt_op) VALUES (?, 'Pool', ?, datetime('now'))`
  ).run(poolId, rulesetId);
  created.pools.push(poolId);
  const avond = crypto.randomUUID();
  db.prepare(`INSERT INTO dienstrooster_shift_type (id, pool_id, naam, teller) VALUES (?, ?, 'Avond', 'AVOND')`).run(
    avond,
    poolId
  );
  const periodId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO dienstrooster_schedule_period
       (id, pool_id, naam, start_datum, eind_datum, deadline, status, bevroren_ruleset_json, definitief_op, aangemaakt_op)
     VALUES (?, ?, 'P', '2099-03-02', '2099-04-26', '2099-01-01T00:00', 'GEPUBLICEERD', '{"windowWeeks":2}', datetime('now'), datetime('now'))`
  ).run(periodId, poolId);

  const person = () => {
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`
    ).run(id, `SR-${id.slice(0, 8)}`);
    db.prepare(
      `INSERT INTO dienstrooster_person_access_link (id, person_id, token_hash, aangemaakt_op) VALUES (?, ?, ?, datetime('now'))`
    ).run(crypto.randomUUID(), id, hashToken(`l-${crypto.randomUUID()}`));
    db.prepare(
      `INSERT INTO dienstrooster_pool_membership (id, person_id, pool_id, geldig_vanaf, geldig_tot)
       VALUES (?, ?, ?, '2020-01-01', '2100-12-31')`
    ).run(crypto.randomUUID(), id, poolId);
    created.people.push(id);
    return id;
  };
  const shift = (personId: string, datum: string, week: number) => {
    const slotId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO dienstrooster_shift_slot (id, period_id, shift_type_id, datum, iso_jaar, iso_week)
       VALUES (?, ?, ?, ?, 2099, ?)`
    ).run(slotId, periodId, avond, datum, week);
    db.prepare(
      `INSERT INTO dienstrooster_assignment (id, schedule_version_id, person_id, slot_id, bron, row_version, aangemaakt_op)
       VALUES (?, ?, ?, ?, 'SOLVER', 1, datetime('now'))`
    ).run(crypto.randomUUID(), periodId, personId, slotId);
    return slotId;
  };

  const aanvrager = person();
  const collega = person();
  const offered = shift(aanvrager, '2099-03-03', 10);
  const requested = shift(collega, '2099-04-13', 16);
  // The colleague keeps a week-11 shift - taking the week-10 one puts
  // those one week apart, inside the two-week window.
  shift(collega, '2099-03-10', 11);
  return { periodId, aanvrager, collega, offered, requested };
}

afterEach(() => {
  for (const poolId of created.pools) {
    for (const { id } of db.prepare('SELECT id FROM dienstrooster_schedule_period WHERE pool_id = ?').all(poolId) as Array<{
      id: string;
    }>) {
      // Swap mails that could not go out wait here (lib/meldingMail.ts).
      db.prepare('DELETE FROM dienstrooster_mail_queue WHERE period_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_swap_request WHERE periode_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_notification WHERE periode_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_assignment_edit WHERE periode_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_assignment WHERE schedule_version_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_shift_slot WHERE period_id = ?').run(id);
      db.prepare('DELETE FROM dienstrooster_schedule_period WHERE id = ?').run(id);
    }
    db.prepare('DELETE FROM dienstrooster_pool_membership WHERE pool_id = ?').run(poolId);
    db.prepare('DELETE FROM dienstrooster_shift_type WHERE pool_id = ?').run(poolId);
    const pool = db.prepare('SELECT ruleset_id FROM dienstrooster_pool WHERE id = ?').get(poolId) as { ruleset_id: string };
    db.prepare('DELETE FROM dienstrooster_pool WHERE id = ?').run(poolId);
    db.prepare('DELETE FROM dienstrooster_ruleset WHERE id = ?').run(pool.ruleset_id);
  }
  for (const id of created.people) {
    db.prepare('DELETE FROM dienstrooster_audit_log WHERE actor_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_person_access_link WHERE person_id = ?').run(id);
    db.prepare('DELETE FROM dienstrooster_person WHERE id = ?').run(id);
  }
  created.pools = [];
  created.people = [];
});

describe('swap requests and the window between shifts', () => {
  it('accepts, warns and approves a swap that puts the colleague two shifts close together', async () => {
    const f = createFixture();

    const createRes = await POST(
      new NextRequest(`http://localhost/api/person/${f.aanvrager}/swap-requests`, {
        method: 'POST',
        headers: { Cookie: cookie(f.aanvrager), 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_id: f.periodId, offered_slot_id: f.offered, requested_slot_id: f.requested }),
      }),
      { params: Promise.resolve({ id: f.aanvrager }) }
    );
    expect(createRes.status).toBe(200);
    const swapId = (await createRes.json()).data.swap_request_id;

    const listRes = await GET(
      new NextRequest(`http://localhost/api/person/${f.collega}/swap-requests?period_id=${f.periodId}`, {
        headers: { Cookie: cookie(f.collega) },
      }),
      { params: Promise.resolve({ id: f.collega }) }
    );
    const [row] = (await listRes.json()).data.swap_requests;
    expect(row).toMatchObject({ id: swapId, respondent_te_dichtbij: true, aanvrager_te_dichtbij: false });

    const approveRes = await approve(
      new NextRequest(`http://localhost/api/person/${f.collega}/swap-requests/${swapId}/approve`, {
        method: 'POST',
        headers: { Cookie: cookie(f.collega) },
      }),
      { params: Promise.resolve({ id: f.collega, 'swap-id': swapId }) }
    );
    expect(approveRes.status).toBe(200);
    const owner = db
      .prepare('SELECT person_id FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id = ?')
      .get(f.periodId, f.offered) as { person_id: string };
    expect(owner.person_id).toBe(f.collega);

    // The swap is in the wijzigingsgeschiedenis (1.1.5), one RUIL row per shift that changed hands.
    const edits = db
      .prepare(`SELECT slot_id, person_id, oorspronkelijke_person_id FROM dienstrooster_assignment_edit WHERE periode_id = ? AND edit_type = 'RUIL' ORDER BY slot_id`)
      .all(f.periodId) as Array<{ slot_id: string; person_id: string; oorspronkelijke_person_id: string }>;
    expect(edits).toEqual(
      [
        { slot_id: f.offered, person_id: f.collega, oorspronkelijke_person_id: f.aanvrager },
        { slot_id: f.requested, person_id: f.aanvrager, oorspronkelijke_person_id: f.collega },
      ].sort((a, b) => a.slot_id.localeCompare(b.slot_id))
    );
  });

  // 1.3.0, the planner's choice after audit 1.2.2: the dialog warns, the route does not refuse.
  it('takes a swap onto a day the requester blocked: the dialog warned them', async () => {
    const f = createFixture();
    db.prepare(
      `INSERT INTO dienstrooster_availability (id, person_id, slot_id, blocking_level, source, aangemaakt_op)
       VALUES (?, ?, ?, 'ABSOLUUT', 'ABSENCE', datetime('now'))`
    ).run(crypto.randomUUID(), f.aanvrager, f.requested);
    const res = await POST(
      new NextRequest(`http://localhost/api/person/${f.aanvrager}/swap-requests`, {
        method: 'POST',
        headers: { Cookie: cookie(f.aanvrager), 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_id: f.periodId, offered_slot_id: f.offered, requested_slot_id: f.requested }),
      }),
      { params: Promise.resolve({ id: f.aanvrager }) }
    );
    expect(res.status).toBe(200);
    const n = db.prepare("SELECT COUNT(*) AS n FROM dienstrooster_swap_request WHERE periode_id = ? AND status = 'PENDING'").get(f.periodId) as { n: number };
    expect(n.n).toBe(1);
    db.prepare('DELETE FROM dienstrooster_availability WHERE person_id = ?').run(f.aanvrager);
  });

  // Audit 9's mutation check: taking the "both still hold their shift"
  // check out of the approve route left every test green. The planner gives
  // the offered shift to someone else while the request is open; approving
  // it then would take that shift off a person who was never asked.
  it('refuses to approve once the offered shift has moved to someone else, and moves nothing', async () => {
    const f = createFixture();
    const createRes = await POST(
      new NextRequest(`http://localhost/api/person/${f.aanvrager}/swap-requests`, {
        method: 'POST',
        headers: { Cookie: cookie(f.aanvrager), 'Content-Type': 'application/json' },
        body: JSON.stringify({ period_id: f.periodId, offered_slot_id: f.offered, requested_slot_id: f.requested }),
      }),
      { params: Promise.resolve({ id: f.aanvrager }) }
    );
    const swapId = (await createRes.json()).data.swap_request_id;

    const derde = crypto.randomUUID();
    db.prepare(`INSERT INTO dienstrooster_person (id, codenaam, rol, actief, aangemaakt_op) VALUES (?, ?, 'DEELNEMER', 1, datetime('now'))`).run(derde, `SR-${derde.slice(0, 8)}`);
    created.people.push(derde);
    db.prepare('UPDATE dienstrooster_assignment SET person_id = ? WHERE schedule_version_id = ? AND slot_id = ?').run(derde, f.periodId, f.offered);

    const approveRes = await approve(
      new NextRequest(`http://localhost/api/person/${f.collega}/swap-requests/${swapId}/approve`, {
        method: 'POST',
        headers: { Cookie: cookie(f.collega) },
      }),
      { params: Promise.resolve({ id: f.collega, 'swap-id': swapId }) }
    );
    expect(approveRes.status).toBeGreaterThanOrEqual(400);
    const owners = Object.fromEntries(
      (
        db.prepare('SELECT slot_id, person_id FROM dienstrooster_assignment WHERE schedule_version_id = ? AND slot_id IN (?, ?)').all(f.periodId, f.offered, f.requested) as Array<{
          slot_id: string;
          person_id: string;
        }>
      ).map((r) => [r.slot_id, r.person_id])
    );
    expect(owners).toEqual({ [f.offered]: derde, [f.requested]: f.collega });
  });
});

/**
 * 2.27.0, the user's choice: the requester picks from the same shifts in the
 * same groups, without a codenaam. The groups say what a colleague marked for
 * a day, so the name comes with the approval and not before it.
 */
describe('the requester sees who the colleague is once the swap is approved', () => {
  const vraag = (id: string, pad: string, init: { method?: string; body?: string } = {}) =>
    new NextRequest(`http://localhost/api/person/${id}/swap-requests${pad}`, {
      ...init,
      headers: { Cookie: cookie(id), 'Content-Type': 'application/json' },
    });
  const codenaam = (id: string) => (db.prepare('SELECT codenaam FROM dienstrooster_person WHERE id = ?').get(id) as { codenaam: string }).codenaam;
  const lijst = async (id: string) => {
    const res = await GET(vraag(id, ''), { params: Promise.resolve({ id }) });
    return (await res.json()).data.swap_requests as Array<Record<string, unknown>>;
  };
  const dienIn = async (f: ReturnType<typeof createFixture>) => {
    const res = await POST(
      vraag(f.aanvrager, '', { method: 'POST', body: JSON.stringify({ period_id: f.periodId, offered_slot_id: f.offered, requested_slot_id: f.requested }) }),
      { params: Promise.resolve({ id: f.aanvrager }) }
    );
    const tekst = await res.text();
    expect(res.status).toBe(200);
    return { tekst, swapId: JSON.parse(tekst).data.swap_request_id as string };
  };

  it('the options, the answer to the request and the open request name nobody; the colleague sees who asks', async () => {
    const f = createFixture();
    const res = await candidates(vraag(f.aanvrager, `/candidates?period_id=${f.periodId}&offered_slot_id=${f.offered}`), {
      params: Promise.resolve({ id: f.aanvrager }),
    });
    const opties = await res.text();
    expect(JSON.parse(opties).data.candidates.map((c: { slot_id: string }) => c.slot_id)).toContain(f.requested);
    const { tekst, swapId } = await dienIn(f);
    const vanAanvrager = await lijst(f.aanvrager);
    expect(vanAanvrager).toHaveLength(1);
    expect(vanAanvrager[0]).toMatchObject({ id: swapId, respondent_person_id: null, respondent_codenaam: null, gevraagde_datum: '2099-04-13' });
    for (const gelezen of [opties, tekst, JSON.stringify(vanAanvrager)]) {
      expect(gelezen).not.toContain(f.collega);
      expect(gelezen).not.toContain(codenaam(f.collega));
    }
    expect((await lijst(f.collega))[0]).toMatchObject({ aanvrager_codenaam: codenaam(f.aanvrager), respondent_person_id: f.collega, respondent_te_dichtbij: true });

    const goed = await approve(vraag(f.collega, `/${swapId}/approve`, { method: 'POST' }), { params: Promise.resolve({ id: f.collega, 'swap-id': swapId }) });
    expect(goed.status).toBe(200);
    expect((await lijst(f.aanvrager))[0]).toMatchObject({ status: 'GOEDGEKEURD', respondent_codenaam: codenaam(f.collega) });
  });

  it('a request that did not go through stays without a name, in the list and in the notice', async () => {
    const f = createFixture();
    const { swapId } = await dienIn(f);
    // The notice comes from the seed's template; a test database has none.
    const eigenSjabloon = !db.prepare(`SELECT 1 FROM dienstrooster_notification_template WHERE sleutel = 'SWAP_RESULT'`).get();
    if (eigenSjabloon) {
      db.prepare(
        `INSERT INTO dienstrooster_notification_template (id, sleutel, onderwerp, body_md)
         VALUES ('swap-result-zonder-naam', 'SWAP_RESULT', 'Je ruilverzoek is {{uitkomst}}', 'Beste {{codenaam}}, je ruilverzoek is {{uitkomst}}. {{details}}')`
      ).run();
    }
    const res = await reject(vraag(f.collega, `/${swapId}/reject`, { method: 'POST', body: JSON.stringify({ reason: 'Ik kan die dag niet' }) }), {
      params: Promise.resolve({ id: f.collega, 'swap-id': swapId }),
    });
    if (eigenSjabloon) db.prepare(`DELETE FROM dienstrooster_notification_template WHERE id = 'swap-result-zonder-naam'`).run();
    expect(res.status).toBe(200);
    expect((await lijst(f.aanvrager))[0]).toMatchObject({ status: 'AFGEWEZEN', respondent_person_id: null, respondent_codenaam: null });
    const meldingen = db.prepare('SELECT onderwerp, inhoud FROM dienstrooster_notification WHERE person_id = ?').all(f.aanvrager);
    expect(meldingen).toHaveLength(1);
    expect(JSON.stringify(meldingen)).not.toContain(codenaam(f.collega));
  });
});
