# Checks: browser checks, mutations, schema drift

Which of these to run for which change, and in what order, is in
docs/teststrategie.md (Dutch, for the planner and the operator).

The mutation runner puts the source back when it is stopped (SIGINT, SIGTERM,
SIGHUP, a crash) and keeps a copy of each file it mutates in
`.mutation-backup/` (not in git) for a kill it cannot catch: the next run
restores from it first. `--droog` also checks that every test filter names
a file. The replacement text is passed as a function, so `$'` in it is not
a JavaScript replacement pattern (a mutation with one broke the file it
meant to break differently).

Moved out of CLAUDE.md to keep the context of every session small; the rules
themselves stay there. Read this when working on what it covers. Code comments
that say "CLAUDE.md, ..." point to a section that now lives in docs/development/.

**The Caddy check** (deployConfig.test.ts) validates the Caddyfile inside
docker-compose.yml with a real Caddy (`CADDY_BIN`, or caddy on the PATH). Without
one it skips and prints a warning. Until 1.1.1 nothing set `REQUIRE_CADDY=true`,
so it skipped everywhere, GitHub included. Since then the test-app job of
"Bouwen (test)" (.github/workflows/images.yml) downloads a pinned Caddy, checks
its sha512 and runs vitest with `REQUIRE_CADDY=true`: a missing Caddy or a
Caddyfile Caddy refuses fails the build. Locally it still skips without a Caddy;
deployConfig.test.ts holds that the workflow keeps doing it.

**Browser-level checks** need a seeded database, both solvers and the app
already running (`npm run seed`, `uvicorn main:app --port 8000` from
`./solver`, `uvicorn main:app --port 8001` from `./aios-solver`, then
`ALLOW_SEED_PASSWORD=true SOLVER_URL=http://localhost:8000
AIOS_SOLVER_URL=http://localhost:8001 npm start`) - none of them starts
anything itself. tests/e2e/aios-rooster.e2e.ts makes an AIOS roster with
the AIOS's solver and fails without it, once plain and once over kerst and
oudjaar with the questions about the blocks around feestdagen;
tests/e2e/aios-publiceren.e2e.ts reads in the history from before the
app, publishes one, opens it as the AIOS on their link and makes it
definitief; tests/e2e/aios-ruilen.e2e.ts has one AIOS ask a swap and the
other approve it, each on their own link. ALLOW_SEED_PASSWORD
because they all log in with the seed password, which otherwise only
opens a "choose a new password" session (see Authentication):
- `npm run test:e2e` - the Playwright suite in `tests/e2e`. It builds its
  own period/assignments fixture per file (`tests/e2e/setup.ts`), so it does
  not read the seeded period, only the pool and shift types it finds.
  Playwright acts faster than a person: a dialog that stays mounted while
  closed and wipes its state in an effect after opening shows the previous
  state until that wipe, and a choice made in that moment is lost to it
  (tests/e2e/swap-multi.e2e.ts hung on it once in a full run, 2.6.3). Mount
  the form per opening instead (components/SwapRequestDialog.tsx). What a
  page shows for one moment only is seen with a MutationObserver installed
  before the click (tests/e2e/ruilvenster-openen.e2e.ts): a look after the
  opening comes too late.
  tests/e2e/indeling-behoud.e2e.ts (2.13.0) holds that a new layout loses no
  button or text: it compares every page of both diensten with
  tests/fixtures/indeling-behoud.json; a rename on purpose goes in
  tests/fixtures/indeling-hernoemd.json (docs/development/periods.md, "The
  list regrouped"). With `INDELING_FOTOS=<folder>` it saves a screenshot of
  each page, for a before and after.
- `node scripts/full-check.mjs` - the API lifecycle against real data,
  including the solver's own hard rules on its untouched output (no
  ABSOLUUT violation, nobody twice in one ISO week, nobody's window rule
  broken, nobody past their streefbereik).
- `node scripts/ui-check.mjs` - the two screens people use most.
- The calendar of the seed, the e2e fixtures, full-check and ui-check
  moves with the real date (scripts/demoKalender.mjs): they were written
  for Monday 4 January 2027 and a period, deadline or shift in the past
  fails them on the calendar alone. Nothing moves while that period starts
  at least six weeks ahead, then whole weeks (the weekday stays).
  `DEMO_SHIFT_WEEKS=60` forces a shift, to try them before the date makes
  it necessary. scripts/demoKalender.test.ts holds the rule and bans a fixed
  2026 or 2027 date in these files.
- `node scripts/scenario-check.mjs` - the planner's own case end to end:
  15 people, a fellow with a part-time Monday, 36 weeks from the Monday of
  ISO week 53 of the next year that has one, at least four weeks ahead (28
  December 2026, then 27 December 2032, found with lib/holidays.ts), opened with the wizard's
  suggested streefbereik, generated with all four methods at windows 0-2
  (SCENARIO_MODES, SCENARIO_WINDOWS, SCENARIO_TIME, default the dialog's
  120 s): nothing empty, no rule broken, then "Rooster verwijderen" and
  again. Where shifts stay empty and the dialog offers "langer proberen"
  (a CP-SAT result not proven best) it tries longer like a planner does,
  2.5 and then 5 times SCENARIO_TIME (300 and 600 s): since the window
  counts days, window 2 for these 15 people needs more than 120 seconds
  (audit 14). "Willekeurig" leaving a dienst is a warning, not a failure,
  and so is "Herhaalplanner" at window 2 (3 attempts here, up to 100 in
  the dialog). **Known and accepted (December 2026, the user's choice):**
  at window 2, weighted and lexicographic each leave 1 dienst empty after
  trying longer twice, so the full run ends at 87/89. Measured on 2.23.0
  and on v2.18.0 alike (116 and 108 minutes): not a regression, and not
  from the vooraf-afspraken. The dienst stays empty because the search
  time runs out, not as a trade for fairness; the planner fills it by
  hand. A full run that fails on anything else, or leaves more than 1
  empty with these two methods, is a real failure. The generation after
  "Rooster verwijderen" runs at window 1 for that reason (2.30.0, the
  user's choice): at window 2 it left 1 dienst empty in two runs of 2.29.0,
  and the five checks on publishing and the saldo after it failed with it,
  while the solver got the same input as from 2.28.0. Once the fellow is ticked, the scenario asks the
  band check and takes the weekend band the dialog offers when the
  wizard's leaves the 14 others no room, as a planner would (2.6.2, the
  user's choice): from 2.5.0 the configured band is literal for whoever
  is there the whole period, so with it two weekend diensten stayed empty
  at window 2 and the tries in vain made the full run two hours.

**Full or short scenario-check.** The full run takes about 35 minutes
(13 generations of 120 seconds or more); the other browser checks take
about 5 minutes per build together. `--kort` runs one method at one window
(weighted, window 1) and the generation after "Rooster verwijderen" with
the same, about a minute. The user chose (October 2026):
- the sub-folder build always gets `--kort`: it checks the paths under the
  base path, and the solver does nothing different there;
- at the root the full run only when the change can alter what the
  achterwacht's solver gets or how its roster is checked (sharpened in
  2.2.0, the user's choice: the old rule took any file in lib/ or
  app/api/, and a field added for a table cost 48 minutes). Start from
  `git diff --name-only v<previous> HEAD -- solver
  'app/api/planner/period/[id]/generate-roster' lib/solverClient.ts
  lib/rosterBands.ts lib/carryOver.ts lib/fellows.ts lib/deelnamefactor.ts
  lib/feestdagHistory.ts lib/membershipWindow.ts lib/bandShortfall.ts
  lib/publicationCheck.ts lib/windowRule.ts ':(exclude)*.test.ts'`.
  Lists it nothing: `--kort`. Lists it a file whose change cannot reach the
  solver's input or the check of its result (2.2.0: `basis` and `saldo`
  added to computeMemberTargets for the planner's table, min and max as
  before): `--kort`, with that reason in the commit message. Otherwise the
  full run. In doubt, the full run.

`node scripts/mutation-check.mjs [name]` needs nothing running: it breaks
one hard rule at a time (a guard removed or weakened in the source),
runs only the tests meant to guard it and expects them to fail; a
mutation that survives is a rule without a test. The source is restored
after each. Add a mutation when adding a guard. A solver guard gets one
too (`runner: 'pytest'`, run in ./solver with SOLVER_PYTHON, a Python
with solver/requirements.txt and pytest; audit 14). One of the AIOS's
solver adds `cwd: 'aios-solver'` (docs/development/aios-solver.md); its
tests, `python -m pytest -q` in ./aios-solver, take about 20 seconds.
test_gedeeld.py there and lib/aiosRegels.test.ts here check the same
rosters (tests/fixtures/aios-regels.json): the solver's check and the
app's copy of the AIOS's hard rules must find the same.

`node scripts/mutation-check.mjs --droog` runs no test: it only checks that
every `find` is still in its file, and once (a find that occurs twice
mutated only the first; say `alles: true` to mutate every occurrence).
Fast, so worth running after changing a file a mutation names. Since
0.111.0 a mutation counts as caught only when a test fails: a timeout, a
syntax or import error that fails the suite while loading, or a crash is
a broken mutation and is reported as such.

Which mutations a release runs (the user's choice in October 2026; until
0.81.0 every release ran all of them, about 12 minutes): a 0.x.0 release
runs `node scripts/mutation-check.mjs --sinds v<the previous 0.x.0>` (with
`--deel 1/4` to `4/4` in four copies of the working tree side by side it
takes a quarter of the time, 2.27.0), the
mutations whose file changed since then or one of whose tests did (a
vitest filter as a path prefix, a pytest file in the solver's folder; the
working tree counts too). Counting from the previous 0.x.0 and not from
the previous release keeps a 0.0.x in between from slipping through. A
0.0.x release runs none. For 0.82.0 that was 144 of the 271, the AIOS's
part; a change to a file with many guards (aios-solver/model.py) runs all
of its mutations.

The solver the browser checks talk to should run the OR-Tools version
of solver/requirements.txt (9.8, the image's): another version searches
differently: in the planner's scenario at window 2 and 120 seconds
lexicographic left 1 shift empty on 9.12 and 8 on 9.8 (audit 14). Three sweeps run with npm
test: app/api/auditCoverage.test.ts (every planner route that changes data
writes the audit log or states why not), app/dutchStyle.test.ts (no
joining dash, no comma before en/of in user-facing text) and
app/buttonContrast.test.ts (white text on a `bg-` or `hover:bg-` colour
reaches 4.5 to 1, measured with the palette of tailwind.config.ts; take
the 700 of green, amber or emerald, not the 600, and the 800 on hover).

`node scripts/schema-drift.mjs` needs nothing running. It builds one
database from the seed and one from the migrations and compares them
column by column, index by index, foreign key by foreign key. Run it after
any schema change: SEED_ON_START defaults to planner, so on a real deployment
it is scripts/seed.ts - not db/migrations - that builds the schema, and
the two drifting apart means production quietly runs a different one than
every test does.

The other half: a production database was never built from nothing.
scripts/seed.upgradeOud.test.ts (1.6.1, in every `npx vitest run` and so in
every build) loads the database of an older version from
tests/fixtures/oude-databases/*.sql (0.2.0, 0.11.0, and 1.0.1 and 1.3.0, which
an installation on a ward has run), runs the current production start over it
(seed.ts --alleen-planner) and compares the result with a fresh database -
every column, index, foreign key and CHECK constraint - and checks no row of
the core tables was lost (scripts/upgradeVorm.mjs).

`node scripts/upgrade-drift.mjs [--schrijf] [version|commit...]` did this
alone until then, by building an old version with its own seed in a git
worktree. It ran with today's node_modules, so it has failed since 26 October
2026, when a package every older version imports left (`speakeasy`), and
nobody saw: it ran by hand only, after a schema change, and needs the full
history. It stays as the tool that writes a fixture (`--schrijf 1.3.0`; for a
version before that day `npm install --no-save speakeasy@2` first and `npm ci`
after). The lesson, the same as the Caddy check that skipped everywhere until
1.1.1: a check that no build runs is gone within months.

**The carry-over as a chain** is the end of scenario-check (1.6.1): its roster
is published (with `confirmOverrides`, the scenario's roster has a few people
just outside their bereik), one avonddienst is taken off someone inside their
bereik as for an illness, the next period is opened, and that person has
exactly "1 avonddienst in te halen van vorige periode" there, nobody who ended
inside their bereik has a row, and nothing is booked against the old period.
scripts/check-carryover-live.mjs did this on the seed and had been dead since
the generation moved to the background (it read the roster from the POST's
response); it is removed.

Two things these get wrong easily, and both cost a day to diagnose:
- **Assert on Dutch.** Every user-facing string is Dutch; a selector looking
  for an English label matches nothing, and a `getByText(/error/i)` that
  never matches looks exactly like a passing test.
- **Fixtures must obey the rules they are not testing.** A fixture that
  hands one person two shifts in the same ISO week has a window-rule
  violation in it, so the publication check flags a warning and every swap
  between those people carries a "two shifts close together" warning -
  noise that has nothing to do with what the test meant to check.
