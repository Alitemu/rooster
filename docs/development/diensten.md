# Diensten: the achterwacht and the AIOS

Moved out of CLAUDE.md to keep the context of every session small; the rules
themselves stay there. Read this when working on what it covers. Code comments
that say "CLAUDE.md, ..." point to a section that now lives in docs/development/.

## Diensten: the achterwacht and the AIOS

Two rosters with two planners, who never see each other's pools,
periods, rosters or preferences (the planner's words: "Ze mogen elkaars
rooster en voorkeuren niet inzien"). The AIOS roster is designed in
docs/aios-rooster.md (agreed with the planner: blocks, points, the
dienstpercentage, the hard rules) and built in steps, on code of its own
("Copied, not changed" below). Its accounts are on since 0.81.0 (step 5):
the beheerder adds an AIOS planner at Accounts beheren
(tests/e2e/aios-planner-account.e2e.ts follows that planner from the
temporary password to the AIOS pool).

- A pool's `type` is its dienst, a staff account's `dienst_type` theirs
  (AuthContext.dienst, read live like the role; null counts as
  ACHTERWACHT, what migration 0022 gave every account). The beheerder
  sees every dienst (the planner's choice), a planner only their own
  (lib/dienstAccess.ts).
- Every route with a period or pool id answers 404 "Niet gevonden" for
  the other dienst's, before anything else (periodDienstDenial /
  poolDienstDenial right after requirePlannerAccess). A participant of the
  other dienst is refused by personAccessDenial (requirePersonAccess asks
  staffMayAccessPerson), and a participant route that takes a period
  (path, query or body) asks periodUsableFor (lib/periodAccess.ts): a
  planner passed those on their role alone, and with their own
  participant and the other dienst's period id the fellow route wrote into
  that roster. The lists (periods, prullenbak, pools) hold only the own
  dienst; a period is made only in a pool of it.
- A participant belongs to one dienst: adding someone who is in a pool of
  another type is refused (409 ANDERE_DIENST, the beheerder too), and the
  imports that look a codenaam up (prior assignments, holidays) treat
  someone of the other dienst as unknown. Also once removed from every pool
  (the audit of the separation, 0.84.0): a link, a mark, a dienst or a
  hand-in in a period of the other dienst still says whose they were
  (lib/dienstAccess.ts personHasOtherDienst). Before, the other planner
  could take the codenaam over, and their history with it.
- A participant's routes are their own dienst's (0.84.0): every route
  under app/api/person/ answers 404 about an AIOS (lib/aiosPeriod.ts
  aiosPersonDenial), every route under app/api/aios/deelnemer/ about
  someone who is not one (lib/aiosToegang.ts geenAiosDenial), whoever asks,
  the beheerder too. Before, an absence or part-time day written through
  the other dienst's route got that dienst's sync only: removed through the
  AIOS's route, an achterwacht absence left its marks in the achterwacht's
  open period. No screen did it, a hand-made request could.
- The active period is per pool (lib/activePeriod.ts getActivePeriod(poolId),
  getActivePeriods): one for the app kept the AIOS planner from inviting
  while the achterwacht's period was open, and the refusal named it.
  "Link kwijt?" offers the links of the achterwacht's pools' active periods
  only (getActivePeriods('ACHTERWACHT')); the AIOS asks its own way
  (app/api/aios/link-aanvragen).
- Mail settings (0.106.0): the Gmail account and its password are the one
  thing shared. Each dienst has its own flow address and contact address
  (`mail.*` and `aios.mail.*` / `aios.contact.planner` in app_setting), seen
  by its own planner only (GET planner/mail-settings answers an AIOS planner
  404, GET aios/mail-instellingen the achterwacht's; exports/verzendlijst-status
  too, lib/dienstAccess.ts eigenDienstDenial) and changed by the beheerder
  only (403 for a planner): one who could point the flow mailbox elsewhere
  would get the other dienst's personal links. One flow and one mailbox can
  serve both since 0.105.0: every verzendlijst carries `dienst`, set by
  buildVerzendlijst in each copy and never by a caller, and the operator's
  flow reads the Excel file of that dienst (docs/verzendlijst-power-automate.md).
  Beyond that point the app cannot keep them apart: that is the operator's.
- A person belongs to one dienst by anything of theirs, not by a membership
  alone (0.106.0): lib/dienstAccess.ts dienstenVan reads the pools and
  periods of the membership, a link, a mark, a dienst, a hand-in, a swap, a
  balance, a fellow, a prior assignment, a notice and the AIOS's wishes,
  reasons, targets, balances and swaps. staffMayAccessPerson, isAiosPerson
  and personHasOtherDienst all use it, so someone removed from every pool
  stays in the dienst they were in. Undoing a removal of a member refuses
  when the other dienst took the person over in between.
- A codenaam is unique over both diensten, so adding one that belongs to the
  other dienst answers 409 ANDERE_DIENST: that tells it exists, and cannot be
  avoided without a codenaam per dienst. The imports answer "geen deelnemer"
  for the other dienst's names as for unknown ones. An id of the other dienst
  in a path answers the 404 "Niet gevonden", an unknown one the route's own
  404 (the ids are uuids, nothing to guess).
- The prullenbak purges per dienst (purgeExpiredPeriods(actor, dienst)), and
  every table with a foreign key to a period is in cascadeDeletePeriod or
  cascades itself (lib/periodTrash.test.ts holds that).
- The hourly work runs task by task (lib/taakUitvoerder.ts), so a failing
  task of the achterwacht never holds up the AIOS's, nor the other way round.
- Undoing a manual change (lib/pendingUndo.ts) is for the acute moment: two
  minutes, for the button and for a request alike. The pages do not read it
  when they open (what was there stays hidden, by the id of the row), and
  logging out removes it. The button is where the change is made: the period
  dashboard (the roster, the redistribution), the page "Rooster vooraf
  invullen" (components/FillGapsPanel.tsx, which has its own now: the change is
  made there, no longer on the dashboard), the staff page of a pool, and the AIOS's
  Dienstrooster (its notice lives in the page's state only).
- Codenamen: staf01, staf02, ... for the achterwacht and aios01, ... for
  the AIOS (lib/startParticipants.ts). A production start creates
  staf01..staf30; an installation from before had Persoon-01..30, renamed
  once at its next production start (--alleen-planner or --schema-only,
  never the demo seed) to stafNN, the setting codenamen.staf_hernoemd
  keeping it from running again (a Persoon-NN added later stays). The
  operator renames the rows in the flow's Excel list at the same moment.
- The AIOS roster is built in steps (docs/aios-rooster.md,
  "Bouwvolgorde"). Step 1 (0.70.0): the AIOS pool exists at every start
  (lib/aiosPool.ts), an AIOS period is a quarter with its diensten and
  blocks (lib/aiosQuarter.ts, lib/aiosDiensten.ts, lib/aiosSlots.ts), and
  its page shows them with the points; every achterwacht step on it is
  refused (lib/aiosPeriod.ts, swept by app/api/aiosNotYet.test.ts). Step 2
  (0.72.0), the AIOS's preferences, is built on the AIOS's own code, see
  "Copied, not changed" below. The staff page of the AIOS pool suggests
  aios01 as a codenaam. Neither dienst has a typed deelnamefactor any more
  (0.93.0): the list shows the one derived from the part-time days, "nog
  onbekend" until the AIOS handed in (docs/development/roster-rules.md,
  "Deelnamefactor"). The pool list sorts without regard to
  capitals, or "AIOS" came before "Achterwacht" in the beheerder's
  new-period form.
- app/api/dienstSeparationOwn.test.ts holds it from inside each dienst
  (the achterwacht audit, 0.71.0): every answer to the own planner with
  its own ids, downloads included (a workbook read for its strings), and
  to the own participant's link holds nothing of the other dienst; a
  participant's link with the other dienst's period, slot, swap and notice
  changes nothing of it; the verzendlijst the achterwacht sends names only
  its own, and a reminder to an AIOS codenaam is refused; a generation
  sends the solver only its own pool; "Link kwijt?" pairs everyone with a
  period of their own pool. Both separation tests build their two worlds
  with tests/fixtures/dienstWorlds.ts.
- The participant's swap dialog names the contact address of the dienst for a
  swap the app cannot make (lib/appSettings.ts getSwapContacts, since 0.102.0 the
  contact address and not the flow mailbox). The AIOS's own screen names theirs
  (docs/aios-rooster.md).
- app/api/dienstSeparation.test.ts holds it: two complete worlds, every
  route file called by each world's planner with the other's ids (and
  for participant routes their own participant with the other's period,
  slot and swap in path, query and body), expecting 401/403/404, nothing
  of the other world in any answer, and the other world's rows unchanged;
  the same GETs by the own planner and the beheerder must find their ids.
  Every participant route of the other dienst is called about each
  world's own participant, by them, their planner and the beheerder, with
  either world's ids: 404 and nothing changed. A route added later is
  covered without anyone remembering to.

## Copied, not changed

Shared on purpose, like components/DatumVeld.tsx: components/BestandKiezer.tsx
(1.3.0), the file field in Dutch for all seven file inputs of both diensten.
The browser's own said "Choose File" on an English Chrome. It imports nothing
but React, and app/dienstImports.test.ts lists it with the shared parts;
components/bestandKiezer.test.ts fails on a native file input anywhere else.
The AIOS's mail subjects name the period once (lib/aiosTeksten.ts
aiosPeriodeInOnderwerp: no "AIOS AIOS 2027 Q1"), its absences read dd-mm-jjjj
and an empty block box carries its days in its label (blokTitel).

(0.92.0: "Exporteren & communicatie" of an AIOS period is a copy of the
achterwacht's section: components/AiosExporteren.tsx, its dialog
components/AiosExportDialog.tsx (invitations, reminders, links,
wijzigingsgeschiedenis: lib/aiosWijzigingen.ts, download-wijzigingen), the
beheerder's import components/AiosVoorkeurenImport.tsx with
lib/aiosVoorkeurImport.ts (voorkeuren-import; checking is applying in a
transaction that is rolled back), and the dialog hooks lib/aiosDialoog.ts, a
copy of useBodyScrollLock and useDialogDismiss; since 0.804.0 also of
lib/dialogFocus.ts: a modal dialog takes focus, Tab stays inside, focus goes
back to the button on closing, and focus that falls out of it (its button was
replaced while the content loaded) is pulled back. The rule is
focusSprong, tested in lib/dialogFocus.test.ts for both copies; the DOM side in
tests/e2e/dialog-focus.e2e.ts and tests/e2e/aios-audit.e2e.ts.)

(2.13.0: the next step of a period on the start page is a copy too: lib/aiosKortStap.ts next to the
achterwacht's lib/periodeKortStap.ts, with the AIOS's own words and its own uitgenodigd_op. The start page
itself is both diensten', as before; it may import that copy, app/dienstImports.test.ts.)

(1.13.0: the new layout of the period page is a copy for the AIOS too:
lib/aiosIndeling.ts (groups, addresses, first section; since 2.16.0 grouped as the
achterwacht's of 2.13.0, docs/development/periods.md), components/AiosInPlek.tsx (the
slots of the blue bar). Unlike the
achterwacht's page, whose sections are one list in one component, the AIOS's
sections live in seven components: each AiosSectie tells the list itself that it
is there (`meld` in components/AiosSectie.tsx), so the list holds what the page
has for this status and account. The feestdag blocks are a section inside the card
that makes the roster, which is inside "Periode": in the new layout they render
through a portal to a place of their own, else they would be hidden with
"Periode". The participant's page has no AiosIndeling: tabs since 2.16.0
(components/AiosDeelnemerTabs.tsx, a copy of the achterwacht's DeelnemerTabs). The
links per person (lib/aiosLinksPerPersoon.ts) and the second tab of the
wijzigingsgeschiedenis (lib/aiosPeriodeLogboek.ts) are copies as well, held word
for word to the achterwacht's by their tests.)

(0.802.0: "Persoonlijke links", the beheerder's list of the links of a
period and revoking one, is a copy as well: lib/aiosToegangslinks.ts,
components/AiosToegangslinks.tsx and app/api/aios/periode/[id]/toegangslinks
next to lib/toegangslinks.ts, components/ToegangslinksBeheer.tsx and
app/api/planner/period/[id]/toegangslinks. Not shared; app/api/toegangslinks.test.ts
runs the same cases on both.)

The planner's rule (October 2026): after the login page, the AIOS goes its
own way. Code that works for the achterwacht is not changed for the AIOS;
what the AIOS needs is copied into files of its own, so the achterwacht
can't break because of the AIOS. Shared are only the login (the login
page, /api/auth/*, verify-link, sessions, accounts), the database (the
same tables; an AIOS's rows are apart through the AIOS pool) and the
Gmail account of Mailinstellingen. The AIOS's solver is its own container
(aios-solver/, 0.74.0, docs/development/aios-solver.md); the achterwacht's
solver stays as it is.

(0.112.0: lib/aiosFoutTekst.ts and lib/aiosTelwoord.ts are copies of
lib/foutTekst.ts and lib/telwoord.ts, the Dutch text of a caught error and
"1 dienst" against "2 diensten". The sweeps in lib/foutTekst.test.ts and
lib/telwoord.test.ts hold the copies apart: an AIOS file imports its own.)

Since 0.71.0 the achterwacht's code is unchanged but for what refuses
the AIOS and a few lines where both meet, each named in
app/dienstImports.test.ts: the guards (lib/aiosPeriod.ts, any file), the
new-period form and route (an AIOS quarter), the period page (the AIOS's
overview), the members routes (after the achterwacht's syncs the AIOS's,
lib/aiosSync.ts syncAiosPersoon, 0.84.0: an AIOS added to the pool or
given a longer Geldig tot while a quarter was open did not get their
part-time days and leave in it), the hourly check and the start. The
test reads every import: one outside that list fails, and so does AIOS
code that imports the achterwacht's beyond the shared parts (login and
sessions, the database, the mail account, the dienst checks, input checks,
dates (since 1.2.0 also the date fields, components/DatumVeld.tsx with
lib/datumInvoer.ts: new code for both, not achterwacht code reused), file
formats, the HTTP call to a solver; since 2.99.0 also names and addresses with
the encrypted verzendlijst, lib/namen.ts, lib/persoonNaam.ts, lib/stroomBericht.ts
and lib/stroomProef.ts: both diensten use one flow and one key). Where the AIOS needed
the achterwacht's behaviour it has a copy (0.84.0): lib/aiosInvoer.ts
(the deadline rules), lib/aiosVerzendlijst.ts (the verzendlijst, the same
format for the AIOS's flow), lib/aiosTeksten.ts (status words, dates), the
reminder moments in lib/aiosAutoHerinneringen.ts and who may use a quarter
in lib/aiosToegang.ts; since 2.27.0 also the order of the quarters
(lib/aiosPeriodVolgorde.ts: making or publishing one waits until the one
before is published, or its saldo is passed over for good) and leave after
closing (lib/aiosVerlofNaSluiten.ts). The AIOS's:

- Pages: app/aios/[token] (the AIOS's personal link, /aios/<token>) and
  components/Aios*.tsx. The achterwacht's period page renders
  AiosPeriodOverview for an AIOS period, a line that was there in 0.71.0;
  the overview loads and reloads its period from the AIOS's own route.
  Its parts fold like the achterwacht's (0.86.0, the planner's wish):
  components/AiosSectie.tsx is a copy of PlannerDashboard's Section and its
  accordion state (all closed at first, opening one closes the others that
  are not pinned), with the title as a heading holding the button. A part
  whose state must survive closing, or whose hint needs its data, stays
  loaded while closed (`blijfGeladen`: the roster with its feestdag
  choices, the toets, Status voorkeuren, ruilen, the history). The e2e
  tests open a part with openAiosSectie (tests/e2e/setup.ts).
  The participant's pages fold the same way once the roster is published
  (0.110.0, layout only): the AIOS's page into "Jouw rooster", "Ruilen" and
  "Voorkeuren" (the steps, kept loaded while closed, with `inSectie` on
  AiosMijnRooster and AiosRuilen so the section brings the title and the
  frame), the achterwacht's into "Jouw rooster" and "Ruilen" inside
  PersonalRosterView, with its own copy of the folding (the achterwacht may
  not import AiosSectie). All closed at first; a page whose roster is not
  published is as it was. Since 2.15.0 the achterwacht's two are tabs,
  components/DeelnemerTabs.tsx: "Jouw rooster" chosen at first, the hint of
  "Ruilverzoeken bekijken" under its title, every panel kept mounted (the
  swap list reports what waits), the roster on paper whichever tab is
  chosen, the swap panel and the tabs never (components/deelnemerTabs.test.ts,
  tests/e2e/deelnemer-tabs.e2e.ts). The pin "Vastzetten" went with the
  folding: a tab stays chosen by itself (tests/fixtures/indeling-hernoemd.json
  `verwijderd`, which scripts/indelingBehoud.mjs takes for that part only).
  Since 2.17.0 the achterwacht's page has a third tab, "Voorkeuren", as the
  AIOS's: PreferencesCalendar with `readOnly` (the routes refuse a change after
  publication anyway, lib/periodInputGate.ts), not on paper unless chosen
  (components/voorkeurenAlleenLezen.test.ts, tests/e2e/deelnemer-tabs.e2e.ts).
  Until then the achterwacht hid what was entered once the roster was out.
  Since 2.18.0 that tab also shows the deeltijd and the afwezigheid, read
  only (ParttimePatternEditor and AbsenceManager with `readOnly`, loaded by
  PersonalRosterView itself: the page loads them only before publication).
  The AIOS's page has "🔔 Meldingen" since 2.18.0, as the achterwacht's: every
  swap mail to an AIOS (lib/aiosRuilen.ts `stuur`) is also a row in
  dienstrooster_notification (lib/aiosMeldingen.ts: without the greeting,
  names plain, its type one of the three the table's CHECK allows), read on
  app/api/aios/deelnemer/[id]/meldingen and shown by AiosMeldingen, a copy of
  NotificationCenter (app/api/aios/aiosRuilMail.test.ts "Meldingen").
  Since 2.11.0 "Ruilen" is "Ruilverzoeken bekijken" on both pages, the
  requests only: a new one starts at "Dienst ruilen" behind a dienst in
  "Jouw rooster". The achterwacht's opens SwapRequestDialog with that
  dienst offered (`voorgekozen`; shown by lib/ruilKnop.ts dienstRuilbaar:
  definitief, today or later). The AIOS's opens its own
  components/AiosRuilVenster.tsx with the eenheid the dienst is in (a whole
  block), found in the `diensten` the swap overview now gives every own
  eenheid (lib/aiosRuilen.ts EigenEenheid); no eenheid, no button, so a
  voorlopig roster or a dienst gone by has none.
  The e2e tests open them with openSecties (tests/e2e/setup.ts), also after
  a reload, which closes them again.
  Since 2.12.0 a dienst gone by keeps the button, grey and disabled, with
  "Al geweest" under it (lib/ruilKnop.ts ruilKnop: RUILEN, GEWEEST, GEEN);
  the AIOS's swap overview gives `voorbij`, an eenheid that started before
  today, "Blok al begonnen" while its block runs. The planner can still
  change a past dienst (a last-minute takeover). After a request the
  confirmation is in the row of the dienst offered, in a live region put
  there at the click, and the row says "Ruilverzoek loopt"; the colleague's
  row of the dienst asked of them says it waits for their answer (the
  achterwacht: lib/ruilWachtend.ts lopendeRuilen, from the list the page
  already reads; the AIOS: `lopend` in aiosRuilOverzicht,
  lib/aiosRuilLopend.ts). The AIOS's page reads /ruilen once, in AiosRuilen,
  and hands it to AiosMijnRooster through the page (`onOverzicht`, `ruil`):
  both read it at every load before. The header of the AIOS's Ruilverzoeken
  bekijken now says what waits, as the achterwacht's did since 1.5.0. Both
  sections take `nietOpPapier`: on paper an empty card with a title.
  2.12.1: the row is a line of its own (the dienst and its button in one
  flex line) with the confirmation under it, not a row that may wrap: at
  375 pixels the wrapping row put the button under the date. The
  confirmation is `print:hidden`. tests/e2e/ruil-lopend.e2e.ts checks
  every row (its check failed on the 2.12.0 layout).
  A colleague's swap request that waits for an answer shows on the closed
  page (1.5.0, the achterwacht, lib/ruilWachtend.ts): the header of Ruilen
  says "1 verzoek wacht op je antwoord" and the list is open by itself. It
  sat behind two taps with nothing pointing at it. Goedkeuren asks first
  what you give, to whom and what comes back ("Ja, ruilen"): one tap moved
  both shifts and there is no way back. The e2e tests open the list with
  toonRuilverzoeken (tests/e2e/setup.ts), which takes either state. The
  AIOS's page has its two lists open under Ruilen and is left as it is.
  A new absence of the achterwacht starts without dates (1.5.0,
  components/AbsenceManager.tsx `leegAfwezigheidFormulier`), as the AIOS's
  has since 0.109.0: it started on the whole period and one tap on
  Toevoegen blocked every day of it.
  A primary button of the AIOS's dims when off (`disabled:opacity-50`;
  globals.css's btn-primary has no disabled look, and the achterwacht's is
  left as it is): "Uitnodigingen versturen" without the mail was off but
  looked on, so clicking it did nothing visible (0.87.0). A line under it
  says why (`data-testid="aios-mail-nog-niet"`).
- Routes: app/api/aios/ only. deelnemer/[id]/... for the AIOS
  participant (their screen, a mark, their requests, handing in, deeltijd,
  afwezigheid), periode/[id]/... for the planner (the period, openen,
  deadline, sluiten, heropenen, uitnodigingen, links, herinneringen,
  auto-herinneringen, voorkeuren, download-voorkeuren, download-verzoeken,
  genereren (+status), rooster, rooster-verwijderen),
  mail-instellingen (the AIOS's flow address, beheerder only)
  and link-aanvragen. Every one loads only an AIOS period
  (lib/aiosRoute.ts, loadAiosPeriode).
- Libraries: lib/aios*.ts. aiosMail.ts (the verzendlijst to the AIOS's own
  flow, from the shared account; key aios.mail.verzendlijst_aan),
  aiosSync.ts (leave and part-time days into AIOS periods, the AIOS's
  rules), aiosDeeltijd.ts (the part-time and absence routes' logic),
  aiosUitnodigen.ts (links to /aios/, the texts, who to remind),
  aiosOpen.ts and aiosStatus.ts (the steps), aiosPreferences.ts and
  aiosVoorkeur.ts (the screen's rules), aiosVoorkeurBackup.ts,
  aiosAutoHerinneringen.ts (a copy of lib/autoReminders.ts, 0.73.0) and
  aiosDownloads.ts (the planner's two workbooks, 0.73.0), aiosFte.ts,
  aiosSolverInvoer.ts, aiosGenereren.ts and aiosRooster.ts (making and
  showing the roster with the AIOS's solver, 0.75.0,
  docs/development/aios-solver.md), aiosFeestdagBlokken.ts (the blocks
  around feestdagen and the second night of New Year's Eve, 0.76.0),
  aiosRegels.ts and aiosHandmatig.ts (the hard rules in the app and
  changing the roster by hand, 0.77.0: the AIOS's own, not the
  achterwacht's manual-assign and reassign), aiosPublicatie.ts and
  aiosRoosterDownloads.ts (publishing, the AIOS's own roster on their page
  and the roster as workbooks, 0.78.0: a copy of lib/publication.ts),
  aiosSaldo.ts and aiosGeschiedenis.ts (the saldo into the next quarter and
  the history from before the app, 0.79.0: the AIOS's own, not
  lib/carryOver.ts or the ledger), aiosRuilen.ts (swapping, 0.80.0: its own
  table aios_ruil, not swap_request, which holds one dienst a side).
- Tables of its own: aios_wens and aios_periode (when the AIOS were
  invited, under which address, and whether their automatic reminders
  are on). An AIOS period never gets
  schedule_period.uitgenodigd_op: that makes a period the achterwacht's
  active one, which its "Link kwijt?" runs over. Both tables cascade on
  delete, so the achterwacht's prullenbak takes them with the period.

The achterwacht's code keeps refusing an AIOS period (aiosNotYetDenial,
periodUsableFor, the syncs' AIOS exclusion). Where it runs over every
period by itself, the AIOS's data keeps it away instead of a change to it:
an AIOS period opens with auto_herinneren = 0, so the achterwacht's
automatic reminders (lib/autoReminders.ts) never take it. The AIOS's own
(lib/aiosAutoHerinneringen.ts) take only AIOS periods and keep their
switch in aios_periode. The server's hourly check (instrumentation-node.ts)
runs them in a try of their own after the achterwacht's: one line added
there, the achterwacht's call unchanged, and a failure in either leaves
the other alone. The one shared
screen part that knows both is "Link kwijt?" on the start page
(components/LinkAanvraagForm.tsx), part of the login page: it asks both
routes and takes the achterwacht's answer first.

app/api/aios/aiosApart.test.ts holds both halves: the AIOS's routes take a
quarter from opening to closing, and the achterwacht's code, unchanged,
leaves an open AIOS period alone (its opening refuses it, its automatic
reminders and "Link kwijt?" never pick it up, its absence route does not
write into it, its prullenbak takes the AIOS's rows). The sweeps treat
app/api/aios/deelnemer/ like person/ (participant routes).

## The same function, the same name (2.20.0)

The planner works both rosters, so one action has one name at both diensten
(components/gelijkeNamen.test.ts holds the two that differed). The table lists
every function of the period page and the roster, what it is called on screen
at each dienst, and where the two still differ on purpose.

| Function | Achterwacht | AIOS | Note |
|---|---|---|---|
| The period: status, open, close, back to open | Periode | Periode | From a made roster the button reads "Rooster verwijderen en terug naar open" at both (2.19.0). |
| Make the roster | Rooster maken (in Periode) | Rooster maken (in Periode) | |
| Remove the roster, back to gesloten | 🗑️ Rooster verwijderen | Rooster verwijderen | Both keep what was filled in vooraf (achterwacht 2.19.0, AIOS 2.22.0); a box removes it too. |
| The roster itself | Dienstrooster (nog niet / handmatig deels / automatisch ingevuld) | Dienstrooster | |
| Give a dienst to someone else | Wijzigen | Wijzigen | Was "Wisselen" at the achterwacht until 2.20.0. |
| Fill an empty dienst | Iemand toewijzen | Wijzigen | The AIOS opens one dialog for both. |
| Make a dienst empty | Niemand toewijzen | Niemand toewijzen | Was "Leeg laten" at the AIOS until 2.20.0. |
| Undo the last change | Ongedaan maken | Ongedaan maken | |
| Fill in before generating | Rooster vooraf invullen / Lege diensten aanvullen | Wijzigen in Dienstrooster (open or gesloten) | The AIOS's since 2.22.0 (lib/aiosVooraf.ts, a copy of lib/voorafAfspraken.ts on the same table): the solver gets it as `vaste_diensten` and builds around it. A roster made before 2.22.0 has no afspraken and is still replaced whole. |
| Suggestions to even out | Voorstellen voor herverdeling | Voorstellen voor herverdeling | The AIOS's since 2.21.0 (lib/aiosHerverdeling.ts): per soort against the fair range (lib/aiosEerlijk.ts), a block moves whole; never a hard rule or mark, above 25%, the taker above or the giver below what is fair; a liever-niet day with a warning. Applying is the change by hand. Neither proposes anything on a definitief roster (2.26.0). |
| What the roster adds up to | (in Dienstrooster and Status voorkeuren) | Dienstpercentage, Punten | The AIOS counts points, the achterwacht diensten per teller. |
| Preferences of the participants | Status voorkeuren | Voorkeuren van de AIOS, Status voorkeuren | |
| People | Personeel beheren (in the period and on the start page) | Personeel beheren (on the start page) | |
| Personal links | Persoonlijke links (beheerder) | Persoonlijke links (beheerder) | |
| Saldo, corrections, imports | Import en correcties, Eerdere toewijzingen | Geschiedenis | Different rules: diensten per teller against points over the quarters. |
| Holidays | (in the ruleset) | Feestdagblokken | |
| End dates checked before opening and making | (none) | Controleer eerst de einddatums, with a tick | The AIOS's since 2.23.0 (lib/aiosEinddatums.ts): who stops before the end of the next quarter, with the saldo; no end date is a warning only. |
| Exams | (none) | Voortgangstoets | AIOS only. |
| Invitations, reminders, roosterbureau | Versturen | Versturen | |
| Files | Downloads | Downloads | |
| Publish, withdraw | Publiceren (in Periode) | Publiceren | |
| Swap requests of participants | Ruilen, Ruilverzoeken bekijken | Ruilen, Ruilverzoeken bekijken | |
| Notifications of participants | 🔔 Meldingen | 🔔 Meldingen | The AIOS since 2.18.0. |
