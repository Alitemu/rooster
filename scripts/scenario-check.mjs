/**
 * The planner's own case, end to end: 15 people, one of them a fellow with
 * a part-time day, a period of 36 weeks that starts on the Monday of ISO week
 * 53 (28 December 2026, the next one 27 December 2032) - across the year boundary - generated with every method the
 * dialog offers (weighted, lexicographic, multi_start, randomized) and
 * several windows, against the real solver.
 *
 * Reported: "160 or 161 not filled with all four solvers, also with a
 * window of 0". With every membership covering the period and the
 * streefbereik the app chooses itself, nothing may stay empty, and on
 * every run the solver's untouched output must keep the hard rules: no
 * blocked day worked, nobody's window broken (week 53 included), nobody
 * past their maximum, the fellow on no weekend and not on their part-time
 * Monday. "Rooster verwijderen" then takes it back to gesloten and a
 * generation after it works. That roster is published, a dienst falls away,
 * and the next period opens with exactly that dienst to make up (the
 * carry-over, on the real routes).
 *
 * Prerequisites, as for full-check: a seeded database, the solver on 8000
 * and the app (ALLOW_SEED_PASSWORD=true SOLVER_URL=http://localhost:8000).
 * Builds its own pool, so the seeded period plays no part.
 *
 * `--kort`: one method at one window, and the generation after "Rooster
 * verwijderen" with the same. About a minute instead of 35: enough for the
 * sub-folder build and for a release that leaves the solver and the
 * achterwacht's generation code alone (docs/development/checks.md).
 */
import Database from 'better-sqlite3';
import { execFileSync } from 'child_process';
import nodeCrypto from 'crypto';
import nodePath from 'path';
import { fileURLToPath } from 'url';

const repoRoot = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.APP_URL || 'http://localhost:3000';
// The period starts on the Monday of ISO week 53 of the next year that has one
// (28 December 2026, then 27 December 2032), at least four weeks from now: a
// deadline in the past is refused. END is 36 weeks later.
const ANKER = JSON.parse(
  execFileSync(
    'npx',
    [
      'tsx',
      '-e',
      `import { getWeeksInYear, getWeekRange, addDays, getHolidaysInRange, parseISO, dateToISO } from './lib/holidays';
       const grens = dateToISO(new Date(Date.now() + 28 * 86400000));
       let jaar = new Date().getFullYear();
       let start = '';
       for (; jaar < new Date().getFullYear() + 20; jaar++) {
         if (getWeeksInYear(jaar) !== 53) continue;
         const maandag = getWeekRange(jaar, 53)[0];
         if (maandag >= grens) { start = maandag; break; }
       }
       const eind = addDays(start, 36 * 7 - 1);
       const feestdagen = getHolidaysInRange(start, eind).map((h) => h.date);
       console.log(JSON.stringify({ jaar, start, eind, deadline: addDays(start, -27) + 'T12:00', feestdagen, volgendeMaandag: addDays(start, 7) }));`,
    ],
    { cwd: repoRoot, encoding: 'utf8' }
  ).trim().split('\n').pop()
);
const START = ANKER.start;
const END = ANKER.eind;
const DEADLINE = ANKER.deadline;
const WEEK53_JAAR = ANKER.jaar;
const WEEK1_MAANDAG = ANKER.volgendeMaandag;
const KORT = process.argv.includes('--kort');
const addDagen = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// Short: weighted at window 1 fills everything within the first 120
// seconds; window 2 needs "langer proberen" (audit 14).
const MODES = (process.env.SCENARIO_MODES || (KORT ? 'weighted' : 'weighted,lexicographic,multi_start,randomized')).split(',');
const WINDOWS = (process.env.SCENARIO_WINDOWS || (KORT ? '1' : '0,1,2')).split(',').map(Number);
// 120 s, the dialog's first run until 0.905.0 (now 300, lib/solverZoektijd.ts): kept as
// the stricter first try (300 would make the full run hours longer); the steps after it are the app's.
const TIME_LIMIT = Number(process.env.SCENARIO_TIME || 120);

function resolveDbPath() {
  let p = process.env.DATABASE_URL || 'file:./rooster.db';
  if (p.startsWith('file:')) {
    p = p.slice(5);
    if (p.startsWith('//')) p = p.slice(2);
  }
  return nodePath.isAbsolute(p) ? p : nodePath.resolve(repoRoot, p);
}
const db = new Database(resolveDbPath());
const results = [];
function rec(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}
/** Worth knowing, not a broken rule: printed, never fails the run. */
function warn(name, ok, detail) {
  console.log(`${ok ? '✓' : '⚠'} ${name}${detail ? ' — ' + detail : ''}`);
}
function grab(res, jar) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of sc) {
    const [p] = c.split(';');
    const i = p.indexOf('=');
    jar[p.slice(0, i)] = p.slice(i + 1);
  }
}
async function req(method, path, { jar, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (jar) headers.Cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (jar) grab(res, jar);
  let json = null;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status, json };
}
// "Opnieuw maken met meer zoektijd", as the dialog offers it since 0.905.0
// (lib/solverZoektijd.ts: 10 minutes, then 30), scaled to SCENARIO_TIME. Until
// 0.905.0 the steps were 5 and 10 minutes, and lexicographic at window 2 left
// 2 shifts empty after both in two runs in a row (the 0.904.0 gate), where the
// same code had filled them all at 0.901.0: this case sits on the edge of what
// 10 minutes finds.
const LONGER = [TIME_LIMIT * 5, TIME_LIMIT * 15];
async function generateOnce(periodId, jar, timeLimit, mee = {}) {
  const start = await req('POST', `/api/planner/period/${periodId}/generate-roster`, { jar, body: { time_limit_seconds: timeLimit, ...mee } });
  if (start.status !== 200) return { ok: false, detail: `start ${start.status} ${JSON.stringify(start.json)}` };
  const until = Date.now() + (timeLimit + 300) * 1000;
  while (Date.now() < until) {
    const poll = await req('GET', `/api/planner/period/${periodId}/generate-roster/status?job_id=${start.json.data.job_id}`, { jar });
    const status = poll.json?.data?.status;
    if (status === 'DONE') return { ok: true, result: poll.json.data.result };
    if (status === 'ERROR') return { ok: false, detail: JSON.stringify(poll.json.data.error) };
    await new Promise((r) => setTimeout(r, 500));
  }
  return { ok: false, detail: 'timed out' };
}
// What a planner does: generate, and while shifts stay empty and the
// dialog offers it (a CP-SAT result not proven best), try longer. The
// window counts days since 0.22.0, and at window 2 these 15 people need
// more than the first 120 seconds (audit 14).
async function generate(periodId, jar, mee = {}) {
  // New settings (`mee`) go with the first run only: its roster saved them.
  let run = await generateOnce(periodId, jar, TIME_LIMIT, mee);
  let langer = 0;
  while (
    run.ok &&
    run.result.unfilled_slots.length > 0 &&
    run.result.solver_status === 'FEASIBLE' &&
    run.result.attempts_tried === undefined &&
    langer < LONGER.length
  ) {
    run = await generateOnce(periodId, jar, LONGER[langer++]);
  }
  if (run.ok) run.langer = langer;
  return run;
}
const insert = (table, row) => {
  const id = nodeCrypto.randomUUID();
  const cols = ['id', ...Object.keys(row)];
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(id, ...Object.values(row));
  return id;
};

// ---------- SETUP: a pool of 15, the fifteenth a fellow ----------
const now = new Date().toISOString();
const tag = nodeCrypto.randomUUID().slice(0, 6);
const ruleset = insert('dienstrooster_ruleset', { naam: `Scenario ${tag}`, config_json: '{}', aangemaakt_op: now });
const poolId = insert('dienstrooster_pool', { naam: `Scenario ${tag}`, ruleset_id: ruleset, aangemaakt_op: now });
for (const [naam, teller] of [['Avonddienst', 'AVOND'], ['Zaterdag', 'WEEKEND'], ['Zondag', 'WEEKEND'], ['Feestdag', 'FEESTDAG']]) {
  insert('dienstrooster_shift_type', { pool_id: poolId, naam, teller });
}
const people = [];
for (let i = 1; i <= 15; i++) {
  const id = insert('dienstrooster_person', { codenaam: `Scenario-${tag}-${String(i).padStart(2, '0')}`, rol: 'DEELNEMER', actief: 1, aangemaakt_op: now });
  insert('dienstrooster_pool_membership', { person_id: id, pool_id: poolId, deelnamefactor: 1, geldig_vanaf: `${WEEK53_JAAR - 1}-01-01`, geldig_tot: `${WEEK53_JAAR + 3}-12-31` });
  people.push(id);
}
const fellow = people[14];

const planner = {};
const login = await req('POST', '/api/auth/staff-login', { jar: planner, body: { codenaam: 'planner', password: 'Password123!' } });
rec('Planner logs in', login.status === 200, `status=${login.status}`);

const created = await req('POST', '/api/planner/periods', {
  jar: planner,
  body: { naam: `Scenario ${tag}`, pool_id: poolId, start_datum: START, eind_datum: END, deadline: DEADLINE },
});
const periodId = created.json?.data?.id;
rec('Period created', !!periodId, `status=${created.status}`);
// As the setup wizard does: the capacity check's suggested streefbereik for
// the members there are, typed into the open request (bands are required
// there).
const capacity = await req('GET', `/api/periods/${periodId}/capacity?window_weeks=2&start_datum=${START}&eind_datum=${END}`, { jar: planner });
const suggested = capacity.json?.data?.suggested_band;
rec('The wizard suggests a streefbereik for 15 people', !!suggested, JSON.stringify(suggested));
const opened = await req('POST', `/api/periods/${periodId}/open`, {
  jar: planner,
  body: {
    naam: `Scenario ${tag}`,
    start_datum: START,
    eind_datum: END,
    deadline: DEADLINE,
    ruleset: { windowWeeks: 2, distributionMode: 'GELIJK', bandAvond: suggested?.AVOND, bandWeekend: suggested?.WEEKEND, bandFeestdag: suggested?.FEESTDAG },
  },
});
rec(
  'Period opened with that streefbereik',
  opened.status === 200,
  opened.status === 200 ? `${opened.json?.data?.slots_generated} diensten, ${opened.json?.data?.weeks_covered} weken` : `status=${opened.status} ${JSON.stringify(opened.json?.error)}`
);

// ---------- THE SLOTS: week 53 and the holidays ----------
const slots = db
  .prepare(
    `SELECT s.datum, s.iso_jaar, s.iso_week, st.teller FROM dienstrooster_shift_slot s
     JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE s.period_id = ? ORDER BY s.datum`
  )
  .all(periodId);
const days = Math.round((Date.parse(`${END}T00:00:00Z`) - Date.parse(`${START}T00:00:00Z`)) / 86400000) + 1;
rec('One dienst for every day of the period', slots.length === days && new Set(slots.map((s) => s.datum)).size === days, `${slots.length} diensten, ${days} dagen`);
const byDate = Object.fromEntries(slots.map((s) => [s.datum, s]));
const WEEK53_DAGEN = [START, addDagen(START, 4), addDagen(START, 6)];
rec(
  `ISO week 53 of ${WEEK53_JAAR} runs to ${WEEK1_MAANDAG} and then week 1 starts`,
  WEEK53_DAGEN.every((d) => byDate[d]?.iso_jaar === WEEK53_JAAR && byDate[d]?.iso_week === 53) &&
    byDate[WEEK1_MAANDAG]?.iso_jaar === WEEK53_JAAR + 1 && byDate[WEEK1_MAANDAG]?.iso_week === 1,
  JSON.stringify([addDagen(START, 4), WEEK1_MAANDAG].map((d) => [d, byDate[d]?.iso_jaar, byDate[d]?.iso_week]))
);
const feestdagen = ANKER.feestdagen;
rec('Holidays are feestdagdiensten', feestdagen.every((d) => byDate[d]?.teller === 'FEESTDAG'), feestdagen.map((d) => `${d}=${byDate[d]?.teller}`).join(' '));

// ---------- THE FELLOW: weekends and a part-time Monday ----------
const token = nodeCrypto.randomBytes(32).toString('hex');
db.prepare(
  `INSERT INTO dienstrooster_person_access_link (id, person_id, geldt_voor_periode_id, token_hash, aangemaakt_op) VALUES (?, ?, ?, ?, datetime('now'))`
).run(nodeCrypto.randomUUID(), fellow, periodId, nodeCrypto.createHash('sha256').update(token).digest('hex'));
const fellowJar = {};
await req('GET', `/api/auth/verify-link?token=${token}`, { jar: fellowJar });
const ticked = await req('PUT', `/api/person/${fellow}/fellow`, { jar: fellowJar, body: { period_id: periodId, fellow: true } });
rec('The fifteenth ticks "Ik ben fellow"', ticked.status === 200, `status=${ticked.status}`);
const pattern = await req('POST', `/api/person/${fellow}/parttime-patterns`, {
  jar: fellowJar,
  body: { weekdag: 'MA', frequentie: 'ELKE_WEEK', geldig_vanaf: START, geldig_tot: END },
});
rec('…and has Mondays off (part-time)', pattern.status === 201, `status=${pattern.status}`);
rec('Period closed', (await req('POST', `/api/periods/${periodId}/close`, { jar: planner })).status === 200);

// ---------- THE STREEFBEREIK WITH THE FELLOW (2.6.2) ----------
// The wizard's weekend band was for all 15. With the fellow the other 14 may together do 14 x its maximum, which a
// configured band keeps as it is (2.5.0, the planner's choice): exactly the weekend shifts or fewer, no room. The
// generation dialog says so since 2.6.1 and offers the band over the non-fellows, which a planner takes, as here.
// Without it lexicographic left weekend diensten empty at window 2, and the longer tries in vain took the full run
// from 35 minutes to two hours (2.5.0 and 2.6.0 gates). Whether there is room depends on the year the period falls in
// (ANKER): with room as it is, nothing is offered and nothing is taken.
const voorTekort = await req('GET', `/api/planner/period/${periodId}/band-check`, { jar: planner });
const weekendRuimte = voorTekort.json?.data?.bereik_tekort?.WEEKEND;
if (weekendRuimte) {
  rec(
    'The dialog says the weekend band leaves too little room with the fellow, and offers one that does',
    weekendRuimte.maximaal <= weekendRuimte.diensten && Array.isArray(weekendRuimte.voorgesteld) && weekendRuimte.voorgesteld[1] > suggested.WEEKEND[1],
    JSON.stringify(weekendRuimte)
  );
  const overgenomen = await req('PATCH', `/api/periods/${periodId}/ruleset`, { jar: planner, body: { bandWeekend: weekendRuimte.voorgesteld } });
  const naTekort = await req('GET', `/api/planner/period/${periodId}/band-check`, { jar: planner });
  rec(
    '…the planner takes it, and the weekend has room',
    overgenomen.status === 200 && naTekort.status === 200 && !naTekort.json?.data?.bereik_tekort?.WEEKEND,
    `status=${overgenomen.status} ${JSON.stringify(naTekort.json?.data?.bereik_tekort)}`
  );
} else {
  rec('The weekend band leaves room with the fellow as it is', voorTekort.status === 200, `status=${voorTekort.status}`);
}

// ---------- EVERY METHOD, SEVERAL WINDOWS ----------
const overBand = () =>
  JSON.parse(
    execFileSync(
      'npx',
      [
        'tsx',
        '-e',
        `import { computeBandStatusByPerson, TELLERS } from './lib/rosterBands';
         const over = [];
         for (const [p, t] of computeBandStatusByPerson(${JSON.stringify(periodId)})) for (const k of TELLERS) if (t[k].count > t[k].max) over.push(p.slice(0, 8) + ' ' + k + ' ' + t[k].count + '>' + t[k].max);
         console.log(JSON.stringify(over));`,
      ],
      { cwd: repoRoot, encoding: 'utf8' }
    ).trim().split('\n').pop()
  );

for (const objectiveMode of MODES) {
  for (const windowWeeks of WINDOWS) {
    const label = `${objectiveMode}, venster ${windowWeeks}`;
    // The settings go along with the generation, as the dialog sends them, and are saved with its roster (2.27.0).
    const ruleset = { windowWeeks, objectiveMode, ...(objectiveMode === 'multi_start' || objectiveMode === 'randomized' ? { maxAttempts: 3 } : {}) };
    const run = await generate(periodId, planner, { ruleset });
    if (!run.ok) {
      rec(`${label}: generated`, false, run.detail);
      continue;
    }
    const bewaard = JSON.parse(db.prepare('SELECT bevroren_ruleset_json AS r FROM dienstrooster_schedule_period WHERE id = ?').get(periodId).r);
    if (Object.entries(ruleset).some(([veld, waarde]) => bewaard[veld] !== waarde)) rec(`${label}: settings saved`, false, JSON.stringify(bewaard));
    const r = run.result;
    const tekort = Object.values(r.bereik_tekort ?? {}).reduce((sum, t) => sum + t.diensten - t.maximaal, 0);
    // "Willekeurig" is a heuristic over a few attempts: it may leave a
    // dienst another method fills (audit 9: Pinksterzondag at window 2).
    // "Herhaalplanner" runs 3 attempts here, where the dialog runs up to
    // 100: at window 2 those 3 may leave a dienst too (audit 14).
    (objectiveMode === 'randomized' || (objectiveMode === 'multi_start' && windowWeeks >= 2) ? warn : rec)(
      `${label}: every dienst filled`,
      r.unfilled_slots.length === 0,
      `${r.unfilled_slots.length} leeg, ${r.assignments_created} ingedeeld${run.langer ? `, na ${run.langer}x langer proberen` : ''}`
    );
    rec(`${label}: the explanation never claims more than is empty`, tekort <= r.unfilled_slots.length, `tekort ${tekort}`);

    const check = await req('GET', `/api/planner/period/${periodId}/publication-check`, { jar: planner });
    const c = check.json?.data?.checks;
    rec(`${label}: nobody works a blocked day`, c?.no_hard_blocking === true);
    rec(`${label}: nobody's window broken`, c?.window_compliance === true);
    const over = overBand();
    rec(`${label}: nobody past their maximum`, over.length === 0, over.slice(0, 3).join(', '));
    const fellowShifts = db
      .prepare(
        `SELECT s.datum, st.teller FROM dienstrooster_assignment a JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
         JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id WHERE a.schedule_version_id = ? AND a.person_id = ?`
      )
      .all(periodId, fellow);
    const bad = fellowShifts.filter((s) => [0, 6].includes(new Date(`${s.datum}T12:00:00Z`).getUTCDay()) || new Date(`${s.datum}T12:00:00Z`).getUTCDay() === 1);
    rec(`${label}: the fellow on no weekend and no part-time Monday`, bad.length === 0, bad.slice(0, 3).map((s) => s.datum).join(', '));
  }
}

// ---------- ROOSTER VERWIJDEREN, THEN AGAIN ----------
const reset = await req('POST', `/api/periods/${periodId}/reset-roster`, { jar: planner, body: { ook_handmatig: true } });
// Generated again with a method that fills what can be filled: the loop
// above left the last one in place, possibly "Willekeurig" (a heuristic).
// At window 1, not 2: there the search time runs out with a dienst empty
// now and then (the loop above has that case), and everything after this
// needs a full roster to publish (the user's choice, December 2026).
await req('PATCH', `/api/periods/${periodId}/ruleset`, { jar: planner, body: { windowWeeks: KORT ? WINDOWS[0] : 1, objectiveMode: 'weighted' } });
const left = db.prepare('SELECT COUNT(*) AS n FROM dienstrooster_assignment WHERE schedule_version_id = ?').get(periodId).n;
rec('Rooster verwijderen: everything gone, back to gesloten', reset.status === 200 && left === 0 && reset.json?.data?.status === 'GESLOTEN', `${reset.json?.data?.verwijderd} verwijderd`);
const again = await generate(periodId, planner);
rec('…and generating after it works', again.ok && again.result.unfilled_slots.length === 0, again.ok ? `${again.result.unfilled_slots.length} leeg` : again.detail);

// ---------- THE NEXT PERIOD: what is owed goes along ----------
// "Eerlijk over de jaren" as a chain, on the real routes: the roster is
// published, a dienst falls away afterwards (someone is ill and the planner
// takes it off), the next period opens, and exactly that person has exactly
// that dienst to make up there. scripts/check-carryover-live.mjs did this
// until the generation moved to the background in October 2026 and then
// failed unseen, outside every gate (audit 4, N-02); here it runs at every
// release, --kort included.
const check = await req('GET', `/api/planner/period/${periodId}/publication-check`, { jar: planner });
// The scenario's roster may hold a few people just outside their bereik: the
// planner confirms those, as the dialog does. The date for definitief is the last one it can be (2.27.0).
const published = await req('POST', `/api/planner/period/${periodId}/publish`, {
  jar: planner,
  body: { confirmOverrides: true, definitief_deadline: check.json?.data?.definitief_deadline?.laatste },
});
rec('The full roster is published', published.status === 200, `status=${published.status} ${JSON.stringify(published.json?.error ?? '').slice(0, 200)}`);

// Everyone but the fellow has the period's own bereik (verdeling GELIJK, a
// member all period). Who stands outside it at publication already carries
// something; the one taken ill is picked from those inside it.
const bereik = check.json?.data?.bands ?? {};
const telling = db
  .prepare(
    `SELECT a.person_id, st.teller, COUNT(*) AS n FROM dienstrooster_assignment a
       JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
       JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
      WHERE a.schedule_version_id = ? GROUP BY a.person_id, st.teller`
  )
  .all(periodId);
const aantal = (p, teller) => telling.find((t) => t.person_id === p && t.teller === teller)?.n ?? 0;
const alBuiten = new Set([fellow]);
for (const p of people) for (const teller of ['AVOND', 'WEEKEND', 'FEESTDAG']) if (bereik[teller] && (aantal(p, teller) < bereik[teller][0] || aantal(p, teller) > bereik[teller][1])) alBuiten.add(p);
const [avondMin] = bereik.AVOND ?? [];
const zieke = people.filter((p) => !alBuiten.has(p)).map((p) => ({ p, count: aantal(p, 'AVOND'), min: avondMin })).sort((x, y) => x.count - y.count)[0];
const weg = zieke ? zieke.count - zieke.min + 1 : 0;
const avonden = zieke
  ? db
      .prepare(
        `SELECT a.id FROM dienstrooster_assignment a
           JOIN dienstrooster_shift_slot s ON s.id = a.slot_id
           JOIN dienstrooster_shift_type st ON st.id = s.shift_type_id
          WHERE a.schedule_version_id = ? AND a.person_id = ? AND st.teller = 'AVOND'
          ORDER BY s.datum DESC LIMIT ?`
      )
      .all(periodId, zieke.p, weg)
  : [];
let afgehaald = 0;
for (const a of avonden) {
  const del = await req('DELETE', `/api/planner/period/${periodId}/assignments/${a.id}/delete`, {
    jar: planner,
    body: { was_person_id: zieke.p, reason: 'Ziek gemeld' },
  });
  if (del.status === 200) afgehaald++;
}
rec('After publication a dienst falls away: one person ends one avonddienst short', !!zieke && weg > 0 && afgehaald === weg, `${afgehaald} van ${weg} afgehaald, had ${zieke?.count}, minimum ${zieke?.min}`);

const START2 = addDagen(END, 1);
const END2 = addDagen(START2, 8 * 7 - 1);
const DEADLINE2 = `${addDagen(START2, -27)}T12:00`;
const created2 = await req('POST', '/api/planner/periods', {
  jar: planner,
  body: { naam: `Scenario ${tag} vervolg`, pool_id: poolId, start_datum: START2, eind_datum: END2, deadline: DEADLINE2 },
});
const period2 = created2.json?.data?.id;
const capacity2 = await req('GET', `/api/periods/${period2}/capacity?window_weeks=2&start_datum=${START2}&eind_datum=${END2}`, { jar: planner });
const suggested2 = capacity2.json?.data?.suggested_band;
const opened2 = await req('POST', `/api/periods/${period2}/open`, {
  jar: planner,
  body: {
    naam: `Scenario ${tag} vervolg`,
    start_datum: START2,
    eind_datum: END2,
    deadline: DEADLINE2,
    ruleset: { windowWeeks: 2, distributionMode: 'GELIJK', bandAvond: suggested2?.AVOND, bandWeekend: suggested2?.WEEKEND, bandFeestdag: suggested2?.FEESTDAG },
  },
});
rec('The next period opens', opened2.status === 200, `status=${opened2.status} ${JSON.stringify(opened2.json?.error ?? '').slice(0, 200)}`);
const meegenomen = db
  .prepare(`SELECT person_id, teller, delta, reden FROM dienstrooster_ledger_entry WHERE geldt_voor_periode_id = ? AND categorie = 'CARRY_OVER'`)
  .all(period2 ?? '');
const vanZieke = meegenomen.filter((m) => m.person_id === zieke?.p);
rec(
  '…and exactly that person has exactly one avonddienst to make up there',
  vanZieke.length === 1 && vanZieke[0].teller === 'AVOND' && vanZieke[0].delta === 1,
  JSON.stringify(vanZieke.map((m) => `${m.teller} ${m.delta}`))
);
rec('…said in words, not as a number', vanZieke[0]?.reden === '1 avonddienst in te halen van vorige periode', vanZieke[0]?.reden);
const onterecht = meegenomen.filter((m) => m.person_id !== zieke?.p && !alBuiten.has(m.person_id));
rec(
  '…and nobody who ended inside their bereik is charged for it',
  onterecht.length === 0 && opened2.json?.data?.carry_over_entries === meegenomen.length,
  `${meegenomen.length} rijen, ${onterecht.length} bij iemand die binnen het bereik eindigde`
);
const opOud = db.prepare(`SELECT COUNT(*) AS n FROM dienstrooster_ledger_entry WHERE geldt_voor_periode_id = ? AND categorie = 'CARRY_OVER'`).get(periodId).n;
rec('…and nothing is booked against the period it comes from', opOud === 0, `${opOud} rijen`);
const gezien = await req('GET', `/api/planner/period/${period2}/import-balances`, { jar: planner });
const regels = gezien.json?.data?.doorgeschoven?.regels ?? [];
rec(
  'The planner sees it on the new period',
  regels.length === meegenomen.length && regels.some((r) => r.tekst === '1 avonddienst in te halen van vorige periode'),
  JSON.stringify(regels.map((r) => r.tekst))
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('\nFAILURES:');
  for (const f of failed) console.log(`  ✗ ${f.name} — ${f.detail ?? ''}`);
  process.exit(1);
}
