/**
 * An achterwacht period through all its steps, on the real routes, with a solver that answers what the test
 * says. For rules that only show over several steps: generating again with other settings, someone who skips a
 * period, leave entered after closing (the audit of 2.26.0 found most of its points this way).
 */

import http from 'http';
import type { AddressInfo } from 'net';
import { NextRequest } from 'next/server';
import { db } from '@/db/client';
import { localIsoDate } from '@/lib/localDate';
import { refreshDerivedPriorAssignments } from '@/lib/previousPeriod';
import { getRosterGenerationJob } from '@/lib/rosterGenerationJobs';
import { POST as openen } from '@/app/api/periods/[id]/open/route';
import { POST as sluiten } from '@/app/api/periods/[id]/close/route';
import { POST as heropenen } from '@/app/api/periods/[id]/reopen/route';
import { PATCH as ruleset } from '@/app/api/periods/[id]/ruleset/route';
import { POST as genereren } from '@/app/api/planner/period/[id]/generate-roster/route';
import { POST as handmatig } from '@/app/api/planner/period/[id]/assignments/manual-assign/route';
import { POST as wisselen } from '@/app/api/planner/period/[id]/assignments/[assignment-id]/reassign/route';
import { DELETE as weghalen } from '@/app/api/planner/period/[id]/assignments/[assignment-id]/delete/route';
import { POST as ongedaan } from '@/app/api/planner/period/[id]/assignments/undo-last/route';
import { POST as roosterWeg } from '@/app/api/periods/[id]/reset-roster/route';
import { PATCH as bevestigen } from '@/app/api/periods/[id]/prior-assignments/confirm/route';
import { POST as publiceren } from '@/app/api/planner/period/[id]/publish/route';
import { POST as intrekken } from '@/app/api/planner/period/[id]/unpublish/route';
import { deleteRowsAfter, insert, now, rowidSnapshot, staff, staffCookie } from './dienstWorlds';

export interface Dienst {
  id: string;
  slot_id: string;
  person_id: string;
  bron: string;
  datum: string;
  teller: string;
}
export interface SolverVraag {
  slots: Array<{ id: string; datum: string; shift_type_name: string }>;
  rules: Record<string, unknown>;
  person_preferences: Record<string, Array<{ slot_id: string; blocking_level: string }>>;
  balances: Record<string, Record<string, number>>;
  band_overrides: Record<string, Record<string, [number, number]>>;
  prior_assignments: Array<{ person_id: string; datum: string; teller: string }>;
  manual_assignments: Array<{ person_id: string; datum: string; teller: string }>;
  people: string[];
}

/** Ranges the open route takes: x or x+1. */
export const REGELS = { windowWeeks: 0, bandAvond: [3, 4], bandWeekend: [1, 2], bandFeestdag: [0, 1], distributionMode: 'GELIJK' };

export async function startVerloop() {
  const voor = rowidSnapshot();
  const vragen: SolverVraag[] = [];
  /** What the solver gives back; null is a solver that fails. */
  let antwoord: (vraag: SolverVraag) => Array<{ slot_id: string; person_id: string }> | null = () => [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const vraag = JSON.parse(raw) as SolverVraag;
      vragen.push(vraag);
      const assignments = antwoord(vraag);
      res.writeHead(assignments ? 200 : 500, { 'content-type': 'application/json' });
      const gevuld = new Set((assignments ?? []).map((a) => a.slot_id));
      res.end(
        JSON.stringify({
          success: assignments !== null,
          assignments: assignments ?? [],
          diagnostics: {
            unfilled_slots: vraag.slots.filter((s) => !gevuld.has(s.id)).map((s) => ({ slot_id: s.id, shortfall: 1 })),
            solver_status: 'OPTIMAL',
            total_cost: 0,
            violations: {},
            time_seconds: 0,
          },
        })
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const solverUrl = process.env.SOLVER_URL;
  process.env.SOLVER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const planner = staff('PLANNER', 'ACHTERWACHT');
  const los = () => crypto.randomUUID().slice(0, 6);
  const regels = insert('dienstrooster_ruleset', { naam: `Verloop-${los()}`, config_json: '{}', aangemaakt_op: now });
  const pool = insert('dienstrooster_pool', { naam: `Verloop-${los()}`, ruleset_id: regels, aangemaakt_op: now });
  for (const teller of ['AVOND', 'WEEKEND', 'FEESTDAG']) insert('dienstrooster_shift_type', { pool_id: pool, naam: teller, teller });

  const vraag = (pad: string, method: string, body?: unknown) =>
    new NextRequest(`http://localhost/api/${pad}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: staffCookie(planner) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  /** The step has to go through: a refusal in the set-up says so here, not three steps later. */
  const lukt = async (stap: Promise<Response>) => {
    const res = await stap;
    if (!res.ok) throw new Error(`${res.status}: ${await res.clone().text()}`);
    return res;
  };
  const rij = <T>(sql: string, ...waarden: unknown[]) => db.prepare(sql).get(...waarden) as T;

  const verloop = {
    planner,
    pool,
    vraag,
    ctx,
    lukt,
    /** Everything the solver was asked, the last one last. */
    vragen,
    solver(f: typeof antwoord) {
      antwoord = f;
    },
    lid(naam: string, van = '2020-01-01', tot = '2099-12-31') {
      const id = insert('dienstrooster_person', { codenaam: `verloop-${naam}-${los()}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
      insert('dienstrooster_pool_membership', { person_id: id, pool_id: pool, deelnamefactor: 1, geldig_vanaf: van, geldig_tot: tot });
      return id;
    },
    /** A period open for preferences; `sluit` closes it. */
    async open(start_datum: string, eind_datum: string, ruleset: Record<string, unknown> = REGELS) {
      const deadline = `${Number(start_datum.slice(0, 4)) - 1}-12-01T12:00`;
      const id = insert('dienstrooster_schedule_period', {
        pool_id: pool,
        naam: `Verloop ${los()}`,
        start_datum,
        eind_datum,
        deadline,
        status: 'CONCEPT',
        aangemaakt_op: now,
      });
      await lukt(openen(vraag(`periods/${id}/open`, 'POST', { naam: `Verloop ${los()}`, start_datum, eind_datum, deadline, ruleset }), ctx(id)));
      return id;
    },
    sluit: (id: string) => lukt(sluiten(vraag(`periods/${id}/close`, 'POST', {}), ctx(id))),
    /** The last weeks of the period before, derived and confirmed: without it a second period does not generate. */
    async bevestigOverloop(id: string) {
      refreshDerivedPriorAssignments(id, planner);
      await lukt(bevestigen(vraag(`periods/${id}/prior-assignments/confirm`, 'PATCH', {}), ctx(id)));
    },
    heropen: (id: string) => heropenen(vraag(`periods/${id}/reopen`, 'POST', {}), ctx(id)),
    regels: (id: string, body: Record<string, unknown>) => ruleset(vraag(`periods/${id}/ruleset`, 'PATCH', body), ctx(id)),
    /** Starts a generation and waits for it: the answer when it was refused, else how the job ended. */
    async genereer(id: string, body: Record<string, unknown> = {}) {
      const res = await genereren(vraag(`planner/period/${id}/generate-roster`, 'POST', body), ctx(id));
      if (!res.ok) return { status: res.status, einde: 'GEWEIGERD', fout: ((await res.json()) as { error: string }).error };
      const job = ((await res.json()) as { data: { job_id: string } }).data.job_id;
      for (let i = 0; i < 500 && getRosterGenerationJob(job, id)?.status === 'RUNNING'; i++) await new Promise((r) => setTimeout(r, 10));
      return { status: res.status, einde: getRosterGenerationJob(job, id)?.status as string, fout: null };
    },
    /** `keuze`: what it means for the saldo, in a definitief roster (lib/overnameKeuze.ts). */
    handmatig: (id: string, slot_id: string, person_id: string, keuze?: string) =>
      handmatig(vraag(`planner/period/${id}/assignments/manual-assign`, 'POST', { person_id, slot_id, reason: 'Verloop', keuze }), ctx(id)),
    wijzig: (id: string, dienst: Pick<Dienst, 'id' | 'person_id'>, person_id: string, keuze?: string, reason: string | null = 'Verloop') =>
      wisselen(vraag(`planner/period/${id}/assignments/${dienst.id}/reassign`, 'POST', { person_id, was_person_id: dienst.person_id, reason, keuze }), {
        params: Promise.resolve({ id, 'assignment-id': dienst.id }),
      }),
    leeg: (id: string, dienst: Pick<Dienst, 'id' | 'person_id'>) =>
      weghalen(vraag(`planner/period/${id}/assignments/${dienst.id}/delete`, 'DELETE', { was_person_id: dienst.person_id, reason: 'Verloop' }), {
        params: Promise.resolve({ id, 'assignment-id': dienst.id }),
      }),
    ongedaan: (id: string) => ongedaan(vraag(`planner/period/${id}/assignments/undo-last`, 'POST', { reason: 'Verloop' }), ctx(id)),
    roosterWeg: (id: string) => roosterWeg(vraag(`periods/${id}/reset-roster`, 'POST', {}), ctx(id)),
    /** Published and made definitief, without the mail that goes with it. */
    async definitief(id: string) {
      await lukt(verloop.publiceer(id));
      db.prepare('UPDATE dienstrooster_schedule_period SET definitief_op = ? WHERE id = ?').run(new Date().toISOString(), id);
    },
    publiceer: (id: string) =>
      publiceren(vraag(`planner/period/${id}/publish`, 'POST', { confirmOverrides: true, definitief_deadline: localIsoDate() }), ctx(id)),
    trekIn: (id: string) => intrekken(vraag(`planner/period/${id}/unpublish`, 'POST', {}), ctx(id)),
    diensten: (id: string, teller?: string) =>
      (
        db
          .prepare(
            `SELECT s.id, s.datum, st.teller FROM dienstrooster_shift_slot s JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
             WHERE s.period_id = ? ORDER BY s.datum`
          )
          .all(id) as Array<{ id: string; datum: string; teller: string }>
      ).filter((s) => !teller || s.teller === teller),
    rooster: (id: string) =>
      db
        .prepare(
          `SELECT a.id, a.slot_id, a.person_id, a.bron, s.datum, st.teller FROM dienstrooster_assignment a
           JOIN dienstrooster_shift_slot s ON s.id = a.slot_id JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
           WHERE a.schedule_version_id = ? ORDER BY s.datum`
        )
        .all(id) as Dienst[],
    periode: (id: string) =>
      rij<{ status: string; row_version: number; bevroren_ruleset_json: string }>(
        'SELECT status, row_version, bevroren_ruleset_json FROM dienstrooster_schedule_period WHERE id = ?',
        id
      ),
    /** What someone takes into a period, per counter: only what is not 0. */
    saldo(id: string, person_id: string) {
      const rijen = db
        .prepare(
          `SELECT teller, SUM(delta) AS som FROM dienstrooster_ledger_entry WHERE geldt_voor_periode_id = ? AND person_id = ? GROUP BY teller HAVING SUM(delta) != 0`
        )
        .all(id, person_id) as Array<{ teller: string; som: number }>;
      return Object.fromEntries(rijen.map((r) => [r.teller, r.som]));
    },
    async stop() {
      process.env.SOLVER_URL = solverUrl;
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      deleteRowsAfter(voor);
    },
  };
  return verloop;
}

export type Verloop = Awaited<ReturnType<typeof startVerloop>>;
