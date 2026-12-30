# Data model, holidays and the seed

Moved out of CLAUDE.md to keep the context of every session small; the rules
themselves stay there. Read this when working on what it covers. Code comments
that say "CLAUDE.md, ..." point to a section that now lives in docs/development/.

## Datamodel Overview

**Core Tables:**
- `person` - staff members (codenaam, role, password_hash, sessie_versie; the column totp_secret is no longer used since 0.805.0)
- `person_access_link` - personal links for participants. `soort` (2.9.0, migration 0039): ROOSTER or RUIL,
  at most one working link of each per person per period once a mail went out (docs/development/mail.md);
  `vervangen_op` when a newer one of its kind replaced it (`ingetrokken_op` is set too)
- `pool` - shift pool (name, type, settings reference)
- `pool_membership` - who's in which pool when (its `deelnamefactor` column is no longer read or written since 0.93.0: the factor follows from the part-time days, docs/development/roster-rules.md)
- `ruleset` - configuration and rules (frozen when period opens)
- `schedule_period` - time periods (CONCEPT, OPEN, GESLOTEN, GEGENEREERD, GEPUBLICEERD)
  2.9.0 (migration 0039): `definitief_deadline` (the date the planner means to make it definitief, the
  staff's deadline for remarks), `voorlopig_gemaild_op` (the voorlopig roster really went out by mail) and
  `deadline_herinnering_op` (the planner was mailed once the deadline passed); a publication sets the first
  and clears the others, a withdrawal clears all three. 2.9.1 (migration 0041): `rooster_ontvangers_json`,
  the person ids the roster of this publication was mailed to (voorlopig and definitief together), whom a
  withdrawal mails; cleared with the others
- `aios_generatie` - the last roster made for a quarter. `opgeknipt_json` (2.27.0, migration 0044): the blocks
  it was made with cut up, so a choice changed later is for the next roster only
- `shift_type` - shift definitions (evening, weekend, holiday). An AIOS
  pool's have `code` (UD, DD, AD, ADW, ND), `soort` (UITLOOP, DAG, AVOND,
  NACHT), times and `punten`; their `teller` only fills the NOT NULL
  column and is never read (lib/aiosDiensten.ts). NULL for the achterwacht.
- `shift_slot` - individual slots to fill (date, iso_year, iso_week, counter_type).
  The achterwacht has one per day; the AIOS three (UD, AD, ND on a
  werkdag, DD, ADW, ND on a weekend day or feestdag), an evening or night
  pointing at its block through `shift_block_id` (no foreign key: the
  column is older than the table).
- `shift_block` - an AIOS evening or night block (soort AVOND or NACHT,
  vorm ZO_DI, WO_VR, ZA or LOS, start and end): one AIOS does all of it.
  Made with the period (lib/aiosSlots.ts), purged with it.
- `aios_wens` and `aios_periode` - an AIOS's requests for a quarter, and
  per AIOS period when the invitations went out, under which address and
  whether the AIOS's automatic reminders are on (`auto_herinneren`, 0.73.0,
  migration 0025; no row reads as on). Both cascade on delete with the
  period (docs/development/diensten.md). `aios_periode.oudjaar_aantal`
  (0.76.0, migration 0026): one or two AIOS on the night of 31 December,
  2 unless the planner says 1; no row reads as 2.
  `aios_periode.voortgangstoets` (0.82.0, migration 0029): the date of the
  quarter's voortgangstoets or null. The ND of the night before is deleted
  while it is set and made again (in its block, with the block's marks and
  the leave on it, lib/aiosSync.ts zetAfwezigheidOpDienst)
  when it moves or goes (lib/aiosVoortgangstoets.ts; reading it,
  lib/aiosToetsNacht.ts, imports the database only, as lib/aiosSlots.ts
  is loaded by the browser tests outside Next.js).
- `aios_blokkeuze` - per AIOS period and block with a feestdag in it the
  planner's choice: whole or `opknippen` (0.76.0, migration 0026,
  lib/aiosFeestdagBlokken.ts). Cascades with the period and the block. The
  block itself keeps its vorm; only the solver gets a cut one as LOS.
- The second night of New Year's Eve is an ND shift_slot without a block
  on 31 December, made when a generation starts with two AIOS chosen
  (its availability copied from the block's night), taken away with one
  chosen or when the period is reopened. An ND without shift_block_id is
  always that one. Taken away, its assignment_edit rows go with it.
- `absence.soort` (0.109.0, migration 0036): VAKANTIE, CONGRES, ONDERWIJS or
  OVERIG. Only the AIOS's screens offer ONDERWIJS; the achterwacht's routes
  and screen are not changed. A CHECK cannot be altered, so migration 0036
  makes the table again, and seed.ts repairAbsenceSoort does the same for a
  database the seed built (upgrade-drift checks both). 2.9.0 (migration 0040,
  the same repair, now with the full list): NIET_IN_DIENST, the achterwacht's
  only, whose days come off the dekking (lib/nietInDienst.ts,
  docs/development/roster-rules.md "Niet in dienst").
- `aios_doel` (0.79.0, migration 0027) - per AIOS quarter and AIOS the
  solver's fair share (doel_punten, doel_feestdagen, and since 0.107.0,
  migration 0034, doel_nachten: NULL for a quarter made before, whose nights
  saldo is then none, and since 0.108.0, migration 0035, doel_dagen and
  doel_weekendavonden, the same for the dagdiensten and the weekend evenings,
  and since 0.903.0, migration 0038, doel_weekavonden and
  doel_uitloopdiensten, for the fair range in Dienstdoende only: no saldo),
  written with the roster, removed with it; the next
  quarter's saldo is measured against it (lib/aiosSaldo.ts). Cascades with
  the period and the person.
- `aios_generatie` (0.90.0, migration 0030) - per AIOS period what the last
  generation told: when, the solver's status, how many diensten it filled
  and which stayed empty with the reasons (leeg_json). Written with the
  roster in the same transaction, removed with it (Rooster verwijderen);
  lib/aiosGenereren.ts laatsteAiosGeneratie gives it back with the
  diensten empty now, counted from the roster itself (0.94.0: one filled by
  hand is gone from the list, one made empty by hand is in it without a
  reason of the solver's, a dienst that no longer exists is not), so the
  planner sees it again after a refresh. What the solver filled and left is
  history. Cascades with the period.
- `period_factor` (0.95.0, migration 0032) - per period and person the
  deelnamefactor (the AIOS's fte) the roster was made with. Written when the
  roster is made (achterwacht: generate-roster before the solver, lib/
  deelnamefactor.ts; AIOS: in the generation's transaction, lib/aiosFteVast.ts),
  replaced by a new one, removed with the roster. Counts only while the
  period is gegenereerd or gepubliceerd. Cascades with the period and the person.
  `dekking` and `bereik_json` (2.29.0, migration 0045, the achterwacht only): the part of the period and the
  streefbereik the roster was made with (lib/vastBereik.ts). Null in a roster from before.
- `aios_reden` (0.91.0, migration 0031) - the optional toelichting an AIOS
  gives for a day they marked geblokkeerd or liever niet by hand (tekst, at
  most REDEN_MAX_LENGTH characters), per period, person and day. Private to
  the AIOS's planner (lib/aiosReden.ts says where it is read). It counts
  only while the day has such a mark: reading checks that, and a cleared
  mark deletes it. Cascades with the period and the person.
- `aios_beginstand` (0.79.0, migration 0027) - per AIOS pool and AIOS what
  they did before the app, read in from the old Excel
  (lib/aiosGeschiedenis.ts): the diensten per soort, the feestdagdiensten
  among them, fte and maanden. A file read in replaces the pool's rows.
  It can be read in at any status, also after the invitations; it counts
  from the next roster made. Since 1.1.1 never silently not: saving is
  refused (409, AIOS_GENERATIE_LOOPT) while a roster of any quarter of the
  pool is being made (lib/aiosGenereren.ts aiosGeneratieLooptInPool: the
  history is the pool's and that run read it when it started), and the
  check and the save name each quarter of the pool with a made roster
  that does not have it, and a published one that it does not change
  (geschiedenisWaarschuwingen). The AIOS has no handmatige correcties
  (its saldo is points, nights and weekend diensten, not counters); that
  is a design question, left until a real case asks for it.
  Proof: app/api/aios/aiosGeschiedenisAchteraf.test.ts.
- `aios_ruil` (0.80.0, migration 0028) - a swap between two AIOS
  (lib/aiosRuilen.ts): the diensten of each side as a JSON array of slot
  ids (a whole block, or one dienst), status IN_BEHANDELING, GOEDGEKEURD,
  AFGEWEZEN or INGETROKKEN (VERVALLEN is no longer written, 0.102.0: what lapses is
  INGETROKKEN; the value stays allowed in the check). Also gezien_op, laatste_herinnering_op
  and laatste_herinnering_door. Approved, the assignments change
  hands with assignment_edit rows of type RUIL.
- `assignment_edit` holds the AIOS's changes by hand too (0.77.0,
  lib/aiosHandmatig.ts), with the same edit types as the achterwacht's.
- `holiday_history` - which feestdag someone had in which year, from the
  setup wizard's old import step; read by nothing. The wizard step is gone:
  what counts is the number over the years, which the app keeps itself
  from its own rosters (lib/feestdagHistory.ts). The route
  import-holidays and the table stay for old data.
- `overname` (2.30.0, migration 0046, the achterwacht only) - what a change by hand in a definitief roster
  meant, one row per step of a dienst (`volgnummer`): who had it, who has it now (null: nobody), the choice
  (OVERLEG, OVERMACHT, ONDERLING, GEWOON, TERUG or LEEG) and the two differences agreed then. What counts is
  worked out from the steps (lib/overname.ts), not stored. `verrekend_in_periode_id`: the later period whose
  roster was made with it. `ledger_entry.overname_id` points from a booked CORRECTIE to its step.
- `verzending` (2.31.0, migration 0047, both diensten) - a mailing that went to the flow: who should get it, the
  hash of its code, how often the app looked for the report, and the outcome per codenaam (docs/development/mail.md).
  2.32.0 (migration 0048): `link_soort` and `link_grens`, the older links that lapse once the flow confirms;
  null for a mailing without links that replace others.
- `ledger_entry` - balance adjustments (categorie CARRY_OVER, CORRECTIE, BEGINSALDO).
  BEGINSALDO (the wizard's "Beginsaldi importeren") is for a pool's first
  period in the app only; after a period published here the carry-over is
  booked by itself, and the wizard warns that an import counts on top.
  Since 1.1.0 a beginsaldo and a CORRECTIE can also be added after the
  opening, in the section "Import en correcties", the first section of the
  achterwacht's period page (components/ImportEnCorrecties.tsx): the wizard
  only sends both when the period opens, and a planner who forgot it there
  had no way back. Both routes take them while the period is OPEN or
  GESLOTEN and refuse once a roster is generated (400) and while a
  generation runs (409, GENERATIE_LOOPT): generate-roster reads the ledger
  when it starts, so a row landing during the run would be in the saldo but
  not in the roster. The wizard and the section share the reading of the
  file (lib/saldoBestand.ts), the correction reasons and the split of an
  ongelijke ruil (lib/correctieRedenen.ts) and the form
  (components/CorrectieFormulier.tsx). GET ledger-corrections lists the
  period's own CORRECTIE rows. The proof that it lands per person:
  import-balances/achteraf.test.ts (the band the solver is told) and
  tests/e2e/import-correcties.e2e.ts (the real solver gives 3, 1, 2 and 2).
- `audit_log` - all actions by admins/planners (lib/auditLog.ts
  `writeAuditLog`; never passwords, tokens or link hashes). Since audit 6
  also creating, opening and closing a period, its deadline, rules,
  slots and automatic reminders, the pool on/off, adding, changing,
  removing and restoring a member, minting a personal link and the holiday
  import (route only since the wizard step went); app/api/auditLog.test.ts proves each writes exactly one row.
  Since audit 9 also personal links minted for everyone at once (the
  invitations and reminders exports), two-step verification switched on,
  every "Rooster vooraf invullen" change, and a planner changing someone's
  preferences, hand-in or part-time check for them (writeOnBehalfAuditLog;
  the participant's own input is not logged). app/api/auditCoverage.test.ts
  sweeps every planner route that changes data.
- `notification_template` - message templates
- `reminder_schedule` - reminder timing rules

- `availability` - blocking preferences (person + slot + level)
- `assignment` - final shift assignments
- `submission` - period status per person
- `swap_request` - shift exchanges

## Holiday Calculation

7 holiday groups (never show raw names to users):

| Group | English | Dates | Rule |
|-------|---------|-------|------|
| `NIEUWJAAR` | New Year | Jan 1 | Fixed |
| `PASEN` | Easter | Easter Sun, Easter Mon | Meeus algorithm |
| `KONINGSDAG` | King's Day | Apr 27 (or 26 if Sun) | Conditional |
| `BEVRIJDINGSDAG` | Liberation | May 5 every 5 years | Every 5 years |
| `HEMELVAART` | Ascension | Easter + 39 days | Variable |
| `PINKSTEREN` | Pentecost | Easter + 49-50 | Variable |
| `KERST` | Christmas | Dec 25-26 | Fixed |

**Implementation:**
- `/lib/holidays.ts` - TypeScript calculation utilities, the only place
  holidays are worked out. The solver computes none: it gets each slot's
  teller (FEESTDAG included) with the slots generate-roster sends.
- Tests for 2024-2035 including leap years

### Names and addresses (2.99.0)

`dienstrooster_person` has `voornaam`, `achternaam` (with the tussenvoegsel in front), `email` and `schuilnaam`,
only for participants. A dienst works with names (setting `namen.stand.<dienst>` = NAMEN; without it its codenamen
still have to be converted, below): `codenaam` holds
the whole name, so every query and list shows it, and `schuilnaam` keeps the codenaam. db/namenZetten.ts puts them
in and back, also in mails that wait, and runs when db/client.ts opens the database: 2.33.0 puts the codenamen back
by itself when it opens a database with a filled `schuilnaam` (it mails readable), so after a visit to it the names
go in again. A restore of a 2.99.0 backup into 2.33.0 is refused, as any newer one is.

Since 2.100.0:
- A participant has a `dienst_type` too, set when they are added and before a membership is removed (lib/poolLeden.ts
  legDienstVast). VAN_DIENST_SQL reads it first. Before, somebody taken out of the pool belonged to no dienst: not on
  the list, not to be added again and left with their name on the way back.
- Name and address go BEWAAR_MAANDEN (24, the user's choice) after the last day (lib/namen.ts laatsteDagen), hourly
  (`namen-wissen` in instrumentation-node.ts), or by hand (lib/namenWissen.ts). `vervangNamen` puts the codenaam in
  the place of the name in every text column of every table, so a new table takes part by itself.
- A codenaam in `schuilnaam` is taken: a new account may not have it (`codenaamBewaard`).

Since 2.102.0 there is no working with codenamen any more. When the database opens (db/namenZetten.ts zetNamenBijStart):
a dienst without a single participant gets NAMEN; one with people and no NAMEN waits for the planner's confirmation
(lib/namen.ts zetOm), the only place that converts; and a participant without a `dienst_type` and without a membership
(removed by a version before 2.100.0) gets the dienst of their traces (`SPOREN`: ledger, submission, assignment,
availability, link), or they were in no list and came back as a new person without their saldo. The conversion changes
kept texts too, but not the logboek.

Since 2.101.0 a name is unique per dienst for the planner, while `codenaam` stays unique in the table: an AIOS who
becomes staff is two people here. db/namenZetten.ts schermNaam puts " (staf)" or " (AIOS)" behind the name of whoever
gets it second, so every lookup by `codenaam` still finds one person. `vervangNamen` leaves a name alone that is still
somebody's. The logboek says who came and went by `person_id`, not by name.

## Seed Script

Every start (the demo seed, `--alleen-planner` and `--schema-only`) makes
sure there is one AIOS pool, "AIOS", with its own empty ruleset and the
five AIOS shift types, and nobody in it (lib/aiosPool.ts). A database the
migrations manage gets the columns only when the app starts after the
seed; its pool comes at the next start (SCHEMA_NIET_KLAAR).
scripts/seed.bareStart.test.ts holds it, also for an installation from
before.

`npm run seed` loads 31 pseudonymous participants:

- Codenamen: Persoon-01 through Persoon-31
- Pool: 2-week window (default)
- Period: 2027-01-04 to 2027-06-06 (22 weeks)
- Various part-time patterns
- Mixed balances (some -1, +1, 0), with the reason the import writes
  ("Geïmporteerd beginsaldo"): the import replaces a person's beginsaldo
  found by that reason, and the seed's own reason "Beginsaldo vanuit import"
  stayed next to an imported one and counted twice (audit 1.3.0,
  scripts/seedBeginsaldo.test.ts)
- Holiday history for 2025-2028
- Creates the audit_log table, but does not insert any rows into it - a
  fresh seed has an empty audit trail until real actions happen
- Access links get a real random token; only its hash is stored, exactly
  as in production, so the plaintext is gone the moment the seed ends.
  Mint a fresh link through the planner's export screen to open someone's
  page.

All data uses codenamen only, no real personal data.

**The blokkades fixture (tests/fixtures/blokkades-2027-h1.csv).** Until 1.3.0,
14 of the 31 columns were blocked on 153 of the 154 days: converting the
original form read a non-breaking space in an empty cell as a mark. The
seed then had 17 people really available and the solver left 33 shifts
open, so every browser check tested with half a roster. Only initials count
as a mark; those 14 columns are now empty. tests/blokkadesFixture.test.ts
holds the shape (31 people, 154 days, X or empty, nobody blocked on more
than 75% of the days).

**The seed builds the schema with its own raw SQL**, and db/client.ts then
skips migrations for a database that came out of it (migration 0000 would
collide with the tables already there). A column added to `db/schema.ts`
therefore needs three things, not one: the schema, a migration under
`db/migrations`, and an entry in the seed - either in its CREATE TABLE for
a fresh database, or in `LATER_COLUMNS` so a database seeded weeks ago
picks it up too.
