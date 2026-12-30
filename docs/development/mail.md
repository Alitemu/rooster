# Mail: the verzendlijst, reminders, swap mails, "Link kwijt?"

Moved out of CLAUDE.md to keep the context of every session small; the rules
themselves stay there. Read this when working on what it covers. Code comments
that say "CLAUDE.md, ..." point to a section that now lives in docs/development/.

## Mailing personal links (verzendlijst)

The AIOS have their own address setting (docs/aios-rooster.md, "Mail"), and since 0.105.0 the
same flow can serve both: every verzendlijst carries `dienst` (`ACHTERWACHT` or `AIOS`),
set by buildVerzendlijst in each copy, never by a caller. The AIOS's mail
goes through lib/aiosMail.ts, a copy of the sending here, to the address
under `aios.mail.verzendlijst_aan`, from the same Gmail account. Their
automatic reminders (lib/aiosAutoHerinneringen.ts, 0.73.0) are a copy of
the achterwacht's below: the same moments, the same groups and claims in
dienstrooster_reminder_run, their own texts, /aios/ links and flow, and a
switch per period in dienstrooster_aios_periode.auto_herinneren (the
period's own auto_herinneren stays 0, so the achterwacht's never take an
AIOS period). Asked for because the AIOS's only went by hand in 0.72.0.
Swaps between AIOS (lib/aiosRuilen.ts, 0.80.0) send RUILVERZOEK,
RUIL_BEVESTIGING, RUIL_UITKOMST, RUIL_INGETROKKEN, since 0.102.0 also
RUIL_HERINNERING and RUIL_HERINNERING_BEVESTIGING, and on approval
RUIL_DOORGEVEN to the AIOS's flow, a request anonymous until it goes
through, as the achterwacht's. Since 0.102.0 the AIOS has a queue of its
own for them (lib/aiosRuilMail.ts, table dienstrooster_aios_mail_queue):
a mail that can't go out waits and goes at the hourly run, after saving the
AIOS's address and after any other successful send; dropped after 7 days,
a request mail once the request was answered, and a withdrawal for a
request the colleague never heard of takes that request's mails with it.
The personal link is made when the mail is sent. The beheerder sees what
waits (kind, codenaam, since when) in Mailinstellingen, no addresses and
no texts. Swapping only on a definitief roster; there is no status
vervallen: what can never go through any more is INGETROKKEN, the colleague
(and for a third party's request or a roster change the requester too) is
told (meldAiosRuilenIngetrokken).

RUIL_DOORGEVEN (0.102.0): ONE bericht, to the codenaam Roosterbureau, with
`cc` (codenamen: the requester, the colleague and Planner) and `personen`
the two who swapped. The app never holds an address; the flow looks the
codenamen up in its own sheet, so the operator updates the flow once to
put the `cc` codenamen in the CC. Until then the field is ignored and the
bericht goes to the Roosterbureau alone. The colleague who approved gets
a RUIL_UITKOMST of their own, with the requester's name.

Reminders (0.102.0, lib/ruilHerinnering.ts for the achterwacht, lib/aiosRuilen.ts
for the AIOS): automatic once, at the last 09:00 at or before 7 x 24 hours
after the request (a Friday afternoon request: the next Friday morning),
by the hourly check (instrumentation-node.ts); by hand, by the requester
or the planner, after a yes in the page (`bevestigd: true`), not within 24
hours of the last one. Columns laatste_herinnering_op and
laatste_herinnering_door (AUTOMATISCH, AANVRAGER, PLANNER) on both swap
tables. The colleague gets RUIL_HERINNERING (anonymous), the requester
RUIL_HERINNERING_BEVESTIGING with the advice to consider another day or
colleague, that more than one request is possible and that the others are
withdrawn when someone accepts.

Contact addresses (0.102.0): a participant never sees the flow's mailbox.
What they mail about a voorlopig roster, or a swap the app can't make, is
the planner's own address per dienst, set by the beheerder in
Mailinstellingen (`mail.contact_planner` for the achterwacht,
`aios.contact.planner` for the AIOS; lib/appSettings.ts getContactPlanner,
lib/aiosMail.ts aiosContactAdres). Without one the text says "Meld dat bij
de planner" and no address.
Publishing the AIOS's roster (lib/aiosPublicatie.ts, 0.78.0) sends the
verzendlijst kinds ROOSTER_VOORLOPIG and ROOSTER_DEFINITIEF to that flow,
with their own texts: per AIOS their diensten, their dienstpercentage
and an /aios/ link, the definitieve one with what changed. Withdrawing a
publication sent nothing until 2.32.0; now it mails who had the roster
(ROOSTER_INGETROKKEN, see "A moved deadline, and one address in every mail").
The roster to the roosterbureau (2.10.0, both diensten): "Definitief
maken" also sends ONE bericht to the codenaam Roosterbureau, soort
ROOSTER_ROOSTERBUREAU, in its own verzendlijst (every bericht in one
verzendlijst has the same soort), right away and without a step of its
own. 2.10.0 attached the workbook (a field `bijlage`); 2.11.0 dropped it
at the user's wish: the roster is in the text, every dienst on a line of
its own per ISO week, a dienst without anyone "nog niemand"
(lib/roosterTekst.ts for the achterwacht, from the slots;
lib/aiosRoosterTekst.ts for the AIOS, with the times). Every codenaam in
it is in `personen`, so the flow's step 5 puts in the full names, as for
RUIL_DOORGEVEN; the guide's expression for Naam knows both soorten. A failed or unset mail never undoes "Definitief
maken": the result says the roosterbureau did not get it. "Naar het
roosterbureau sturen" (POST .../roosterbureau-mail under
app/api/planner/period and app/api/aios/periode) sends it again to the
roosterbureau alone, only for a definitief roster (409 NOT_FINAL), with
an in-flight claim and an audit row; its text says the roster already
went at "Definitief maken".
What follows is the achterwacht's, unchanged for the AIOS
(docs/development/diensten.md, "Copied, not changed").

The app never mails participants itself: it hands a "verzendlijst" to a Power Automate flow on the planner's side,
encrypted, with the names and addresses in it (2.99.0; the only way since 2.102.0, see "Names, addresses and an
encrypted verzendlijst" below). In the code a list is `berichten`, each `{soort, codenaam, onderwerp, tekst, html}`
(lib/verzendlijst.ts, the AIOS's lib/aiosVerzendlijst.ts); every name in onderwerp and tekst is marked `{[codenaam]}`
(naamInMail) and lib/stroomBericht.ts puts the names in, picks the address and encrypts. The flow sends the
mail. The server sends that mail itself (lib/verzendlijstMail.ts) once an
account is set up, in the app only ("Mailinstellingen" under Exporteren &
communicatie, `/api/planner/mail-settings`, lib/appSettings.ts; saved and
removed by the beheerder only, shared by both diensten. Since 0.87.0 only
the beheerder gets the button at all, as on the AIOS's page: a planner
sees how the mail stands (components/MailStatus.tsx), the warning at the
top tells them to ask the beheerder, and the texts that pointed a planner
to Mailinstellingen say the beheerder does it. Without the mail every
button that sends is off and says why (GEEN_MAIL in PlannerDashboard and
ExportDialog): "Herinnering sturen" per person and to everyone,
"Deadlineherinnering versturen" and the two send choices of the export
dialog; they answered with an error only after the click. The downloads
stay on (tests/e2e/export.e2e.ts) - Gmail
only, a 16-letter app password, the login is tried before saving, the
password is stored AES-GCM encrypted with a key derived from the session
secret, lib/settingsCrypto.ts, and never returned). .env is not read for
it any more (SMTP_USER/SMTP_PASS/VERZENDLIJST_AAN were removed on
purpose); SMTP_HOST/SMTP_PORT exist only so tests can point it at
tests/smtpSink.ts. The one mail variable left is MAIL_UITGESCHAKELD=true, a
kill switch for a test installation on a copy of production's data: nothing
is sent (readConfig returns null) and MailWarning says so. Without it the export dialog says sending isn't
set up, and MailWarning at the top of the period page says no mail goes
out at all. That warning also shows the last failed send (stored as
`mail.laatste_fout` in app_setting by sendVerzendlijst, cleared by the
next successful send or new settings; "not set up" is never recorded as
a failure) - automatic reminders and swap mails fail where nobody
watches. There is deliberately no other way out: the old manual JSON
download and the per-person mailto links are gone, and a single reminder
goes through the flow too. The invitations download (a workbook) stays. The recipient is always the flow mailbox from Mailinstellingen, never
anything from a request. Links in mails a participant sets off (swap
mails, lib/meldingMail.ts) use lib/baseUrl.ts `mailBaseUrl`: BASE_URL or
the period's `basis_url` from the planner's export, never the Host header
of the participant's request (anyone can forge it, and the colleague's
fresh personal link would go to that host); with neither known the mail
has no link and says to use the link from the invitation. Under a link
stands "Deze link is alleen voor jou. Stuur hem niet door." (1.0.1, as in
the AIOS's). The AIOS keep their own address in
dienstrooster_aios_periode.basis_url: sending the invitations,
publishing, making definitief and mailing the roster again all keep it
(lib/aiosUitnodigen.ts onthoudAiosBasisUrl; before 1.0.1 only the
invitations did, and a swap mail in a period whose invitations never went
out had no link). resolveBaseUrl (Host header) is for planner requests only.
A request withdrawn because the planner took the publication back gives
"Het rooster is weer voorlopig. Ruilen kan weer als het definitief is."
(ROOSTER_VOORLOPIG_REDEN, in lib/swapLifecycle.ts and lib/aiosRuilen.ts
each); "Het rooster is aangepast." stays for a dienst changed by hand. Swap requests use the same channel (lib/meldingMail.ts):
a new request mails the colleague (SWAP_REQUESTED) and confirms to the
requester, and approve/reject mails the requester (SWAP_RESULT), each a
one-bericht verzendlijst with a fresh personal link and the swap spelled
out from the reader's side (lib/swapMailDetails.ts). A mail about a swap
that hasn't gone through names nobody but its reader (request
SWAP_REQUESTED_MAIL_TEMPLATE "Nieuw ruilverzoek", confirmation, rejection,
withdrawal SWAP_WITHDRAWN_MAIL_TEMPLATE, lapse; `personen` holds only the
reader), so the flow can't put a real name to it: the colleague can say
no without knowing to whom. In the app the colleague sees the requester's
codenaam; the requester sees the colleague's once the swap is approved
(2.27.0, roster-rules.md "The swap options name nobody"). The approval mail (`goedgekeurd`) names
the colleague, and the approval also sends a RUIL_DOORGEVEN verzendlijst
(DoorgevenMail in lib/meldingMail.ts, queued like any swap mail, built from
the swap row when sent) with one bericht each for the fixed codenamen
`Planner` and `Roosterbureau` (DOORGEVEN_AAN, lib/swapMailDetails.ts):
who now does which shift, `personen` = both who swapped, no link. The
operator adds those two rows to the flow's sheet; the app never puts an
address in a verzendlijst, so a forged one can't reach anyone outside it.

Since 1.1.5 the in-app notice of a new request spells the days out
(ruilverzoekDetails, lib/swapMailDetails.ts: "Aangeboden: donderdag 4 maart
2027 (avonddienst)") instead of an ISO date, and an approved swap writes
two RUIL rows in dienstrooster_assignment_edit (one per shift, the new
holder in person_id, the old one in oorspronkelijke_person_id, the approver
in bewerkt_door_person_id), so the planner's wijzigingsgeschiedenis and the
audit-trail export show it as "Geruild" (and since 1.3.0 the planner's list
of toewijzingen too: the shift's latest assignment_edit is RUIL, while its
bron stays MANUAL). The publish and finalize refusals
join their messages as sentences (lib/zinnenLijst.ts) instead of with "; ",
which gave ".;" in the message. The swap dialog says only an equal swap goes through the app (one shift
for one of the same kind, which the create route enforces); any other
trade colleagues agree themselves and mail it themselves to the planner
(the contact address of the dienst, lib/appSettings.ts getSwapContacts,
GET /api/person/[id]/swap-contacts; not the flow mailbox since 0.102.0) and to "het roosterbureau", named
without an address. The address lives in the app, never in code. Started after the
commit and never awaited, so a mail failure can't fail or slow the swap.
A swap mail that can't go out (not set up, or refused) waits in
dienstrooster_mail_queue with its MeldingMail as JSON - built, personal
link included, only when it is sent - and flushMailQueue sends it hourly
(instrumentation-node.ts), right after mail settings are saved and after
any other successful send (flushAfterSend, via a dynamic import from
lib/verzendlijstMail.ts), oldest first, stopping at the first refusal.
What no longer applies is pruned on every run, also while sending isn't
set up, so MailWarning's count stays honest. A withdrawal waits for its
own request mail if that is still being tried (requestsInFlight). Dropped after 7 days, a
RUILVERZOEK/RUIL_BEVESTIGING as soon as the swap is no longer PENDING,
and a withdrawal notice whose request mail never went out takes that
request mail with it instead of being sent. The create route returns
`mail_vertraagd` (not set up, a remembered failure, or a non-empty queue)
so the requester is told the colleague may only see it in the app for
now; MailWarning counts what waits. Every
bericht carries a `soort` (UITNODIGING, HERINNERING, LAATSTE_HERINNERING,
RUILVERZOEK, RUIL_BEVESTIGING, RUIL_UITKOMST, RUIL_INGETROKKEN, LINK_AANVRAAG,
ROOSTER_VOORLOPIG, ROOSTER_DEFINITIEF, RUIL_DOORGEVEN) and an
`html` field: `tekst` escaped with <br> for line breaks (tekstNaarHtml).
The flow must use `html` as the mail body, never build HTML from `tekst`:
the text can hold words a participant typed (swap toelichting, rejection
reason, both capped at 1000 characters by lib/freeText.ts). Withdrawing a
swap tells the colleague. One shift may be offered to several colleagues
at once (the candidates list marks who was already asked, `al_gevraagd`;
the exact same request twice is refused): the first to approve wins. That
approval withdraws the other open requests of either side of that swap
(INGETROKKEN, only the colleague each was sent to is told; the requester
hears it in the approval mail, the approver on screen from the response's
`afgesloten`) and withdraws anyone else's request on either shift as
well (INGETROKKEN with the reason that one of the diensten was swapped, both
sides told; before 0.102.0 it was AFGEWEZEN) (lib/swapLifecycle.ts). One
participant may start at most 20 swap requests per 24 hours, withdrawn
ones included (lib/swapQuota.ts, 429): each mails two people, and the
sending account's daily limit is shared with invitations and reminders. Invitations go out only for an OPEN period before
its deadline, like reminders (lib/reminderGate.ts); the download of links is
not gated. SMTP on any port but 465 requires STARTTLS (requireTLS).

Automatic reminders (lib/autoReminders.ts, run every hour from
instrumentation-node.ts): for an OPEN period with `auto_herinneren` on,
one moment per reminder_schedule milestone (7 and 1 days by default) at
the last 09:00 at least N*24h before the deadline, to everyone not
BEVESTIGD (own text for NIET_BEGONNEN/no row and for BEZIG), minus anyone
with a REMINDER/FINAL_WARNING in notification_log in the last 24h (manual
sends log there too). Each moment is claimed in dienstrooster_reminder_run
keyed on (period, milestone, deadline) before sending and released if the
send fails; a moment more than 12h late, or due together with a more
urgent one, is recorded as OVERGESLAGEN instead. Links use BASE_URL or the
period's `basis_url`, remembered from the planner's last export request.
Only once the invitations went out through the app (`uitgenodigd_op`,
2.27.0): until then nobody knows the period is open. The Excel download with
the links does not set it. A moment of before the invitations is recorded as
OVERGESLAGEN: they just named the deadline. The AIOS's copy reads
dienstrooster_aios_periode.uitgenodigd_op. Someone added after the
invitations without a link for the period (`geen_uitnodiging`,
lib/periodProgress.ts; aiosZonderUitnodiging) is marked in Status
voorkeuren, and the next step says to remind them.
There is no separate summary mail: every verzendlijst is an object
(lib/verzendlijst.ts `Verzendlijst`) whose fields around `berichten` -
soort, automatisch, periode, deadline, aantal, and for reminders
nog_niets_ingevuld/nog_niet_ingediend - let the flow report back to the
planner itself. runAutoReminders takes `onlyPeriodIds` for tests: the
test database is shared across test files. Setup for the operator, in
Dutch: docs/stroom-met-namen.md.

The "Deeltijd" step's check ("my part-time days and absences are right")
is stored on the submission row (`deeltijd_gecontroleerd_op`, migration
0019, lib/submissionStatus.ts get/set/clearParttimeCheck, GET/PUT
/api/person/[id]/parttime-check), not in the browser: it holds on every
device, "Status voorkeuren" shows it ("Deeltijd gecontroleerd"), every
create/edit/delete of a part-time pattern or absence clears it (next to
markSubmissionStarted in those routes), and the submission route refuses
to hand in without it (the client's old `parttime_confirmed` flag is
ignored).

"Status voorkeuren" and the statusrapport download are one query
(lib/periodProgress.ts loadPeriodProgress: the period's members, fellows
last, blocked days without a fellow's weekend blocks, Deeltijd only for a
pattern that overlaps the period, Deeltijd gecontroleerd, Fellow). The
download had its own: it counted the fellow blocks as days blocked by
hand, and both ticked Deeltijd for a pattern that ended a year before
(audit 16, lib/periodProgress.test.ts).

The planner reminds by hand from "Status voorkeuren": a "Herinnering
sturen" per person (disabled once BEVESTIGD) and one below the table for
everyone not BEVESTIGD, both POST /api/planner/period/[id]/remind - the
automatic reminder's text (reminderBericht), fresh links, logged like any
reminder, only while OPEN before the deadline. (There used to be a
"submit on behalf" button there; it is gone on purpose.)

Nobody is reminded by hand twice within 24 hours without the planner
saying so: the table shows "Laatst herinnerd" (`laatste_herinnering_op` in
the progress route, lib/autoReminders.ts lastRemindedAt over
notification_log, automatic and manual alike; lib/herinnerdOp.ts words
it), and the server enforces it, so a refresh doesn't undo it. One person
reminded within the day: 409 RECENT_HERINNERD with the time, the row asks
"Toch versturen". Everyone: without `opnieuw` those people are skipped
(`overgeslagen`), the confirmation offers "Alleen de andere n" or
"Iedereen". The export dialog's send route sends nothing while one of
them is recent (409 with `recent`), and the dialog asks the same way.

"Link kwijt?" on the start page (components/LinkAanvraagForm.tsx, public
POST /api/link-aanvragen, lib/linkAanvraag.ts): the app finds the person by the address
(lib/namen.ts metDitAdres) and mails only them, in the active period, with a
fresh link (mailBaseUrl - never the request's Host header) and a line saying what it is good for now (periodeUitleg: preferences until the
deadline, only looking once it passed or the period closed, the roster
once published, and swapping only once that is definitief, 2.27.0; the
AIOS's own copy is aiosPeriodeUitleg in lib/aiosUitnodigen.ts). The active period (lib/activePeriod.ts, one per pool) is the one
whose invitations went out last (`schedule_period.uitgenodigd_op`, set by
a successful invitation send; a database from before it gets the newest
non-CONCEPT period with a basis_url, LATER_COLUMN_BACKFILL in the seed and
migration 0018). Another period's invitations are refused (409
OTHER_PERIOD_ACTIVE) until the active one is GEPUBLICEERD; the period
list marks it "Actief".
The planner's choice after audit 1.3.0 (1.4.0): "Link kwijt?" stays for
the active period only. Once the next period's invitations went out, a lost
link of the running, published roster is not offered; the old invitation
link keeps working until that period ends.
The answer is the same for any address and the mail is not awaited, so the time
it takes does not tell either. Three requests an hour per caller. Only what goes
out counts further (lib/rateLimit.ts neemLinkVoor): five a day per person and a
hundred for both diensten, in silence, to spare the Gmail account's limit of
about 500 a day. Until 2.101.0 every request counted, so an outsider with
made-up addresses could keep everyone from their link. The beheerder's
password reset (the Gmail address of Mailinstellingen) counts per caller and
has 10 a day of its own (HERSTEL_AANVRAAG_PER_DAG); past them it answers the
same and sends nothing. The address
is never stored or logged.

The page says the mail can take up to a quarter of an hour, before and after
asking, and to ask once (issue #1, 0.905.0): the operator's flow triggers on a
shared mailbox, which Power Automate polls every 5 to 10 minutes whatever the
flow says (measured: a mail of 12:45 started the flow at 12:50, one of 12:56 at
13:05). A second request only sends a second mail. Text only: the limit of three
per hour per address stays (tests/e2e/link-kwijt.e2e.ts).

## One send at a time, and sending a roster again (0.805.0)

A send that goes to everyone is claimed per period and kind before its first
await (lib/inFlight.ts for the achterwacht, its copy lib/aiosInFlight.ts for
the AIOS): a second click or tab is told `BEZIG` (409). The reminder by hand
and the automatic reminder share one key per period (`remind:<id>`, AIOS
`herinneren:<id>`): the automatic one then leaves its moment unclaimed and goes
on the next tick. Invitations (`invitations:`, AIOS `uitnodigen:`) and the
roster mail (`rooster-mail:`) have their own.

`POST /api/planner/period/[id]/rooster-mail` and
`POST /api/aios/periode/[id]/rooster-mail` send the mail of the publication
again (voorlopig while voorlopig, definitief when definitief) to everyone, for
when it failed. Nothing about the roster changes; the audit log notes it. The
buttons ask first ("Rooster opnieuw mailen").

After a roster mail the planner is told to look (1.6.0, the user's
wording): "Controleer over 30 minuten of de e-mails zichtbaar zijn in de
verzonden items van de mailbox <adres>", with the address the verzendlijst
goes to. The app knows the verzendlijst reached the flow's mailbox, not
that the flow mailed everyone. `mailControleZin`
(components/RosterPublicationDialog.tsx) for publishing, making definitief
and "Rooster opnieuw mailen"; the AIOS's copy `aiosMailControleZin`
(components/AiosPubliceren.tsx).

## The beheerder's password mail (0.805.0)

The one mail that does not go to the flow's mailbox: lib/wachtwoordHerstel.ts
sends it from the Gmail account to that same account
(`sendDirectMail`, lib/verzendlijstMail.ts). See docs/development/auth.md.

**A queued swap mail for a period in the prullenbak waits (0.905.1).** The
mail carries a fresh personal link, and a period in the prullenbak is closed
to its people (lib/periodAccess.ts): sent anyway, the link would not open.
flushMailQueue (lib/meldingMail.ts) and its AIOS copy flushAiosMailWachtrij
(lib/aiosRuilMail.ts) skip such a mail and keep it; it goes once the period
is restored, the 7-day limit still applies, and a purge removes it with the
period (lib/periodTrash.ts). A restored backup brings back the queue and the
reminder claims of its own moment, so a mail sent after that moment can go
again: the restore warning says so (components/BackupDialog.tsx).

**The contactadres where a question goes (1.7.0, audit per role R-05).** "Vragen over je rooster? Neem
contact op met de planner" named no address; it stood only under Ruilen. The achterwacht's roster view now
reads it for every roster (it did only for a voorlopig one) and names it there and in the notice about a
blocked day that was given anyway. The AIOS's own roster carries `contact_planner` (aiosContactAdres) for
its voorlopig notice and a line for questions. The voorlopige roster mail of each dienst says "Laat het de
planner zo snel mogelijk weten: mail naar ..." when an address is set (voorlopigBericht,
aiosVoorlopigBericht); without one the sentence is as it was.


## The date for definitief, the withdrawal mail, two links per period (2.9.0)

The planner's wishes, after a voorlopig roster went round twice:
- **The date for definitief.** Publishing voorlopig requires `definitief_deadline` (YYYY-MM-DD, today or
  later, lib/definitiefDeadline.ts; the route checks it after the checks of the roster itself, so an empty
  dienst is still said first). The mail of the voorlopig roster names it as the deadline for remarks ("uiterlijk
  zondag 2 maart 2031", written out since 2.32.0, instead of "over ongeveer twee weken"), so do Jouw rooster and the section Periode, and
  Volgende stap says once it has passed (from the day after it). Nothing becomes definitief by itself: the
  hourly task `deadline-definitief` (lib/definitiefHerinnering.ts) mails the codenaam Planner once
  (DEADLINE_DEFINITIEF, the row the flow already has for RUIL_DOORGEVEN's CC), claimed in
  `deadline_herinnering_op` and given back when the mail fails. Since 2.27.0 the date is at most the day
  before the period starts, or its last day once it has begun (laatsteDefinitiefDeadline): a date months into
  the period kept the roster people were working voorlopig. publication-check gives the last day and the
  words, the publish route holds to the same. A roster published before 2.9.0 has no date
  and reads as before.
- **The withdrawal mail.** `voorlopig_gemaild_op` records that the mail with the roster really went out
  (sendRosterMail, voorlopig). A withdrawal reads it before it clears it and then mails whom the roster was
  mailed to (ROOSTER_INGETROKKEN, no link; "voorlopige" or "definitieve"). Since 2.9.1 sendRosterMail keeps
  those people in `rooster_ontvangers_json` (voorlopig and definitief together): 2.9.0 mailed everyone taking
  part at the withdrawal, so someone added since got a withdrawal of a roster they never had. A publication
  from before 2.9.1 has no list and mails as 2.9.0 did (ingetrokkenOntvangers). Without that record and that list
  (roosterGemaild) no mail goes, and the
  notice in the app goes either way. The dialog says which of the two it will be.
  Since 2.32.0 the roosterbureau gets one too, in the same verzendlijst, when the roster was definitief and the
  app knows the roosterbureau has it (roosterbureauStand `bekend`): "Definitief maken" sends it the roster by
  itself, so the withdrawal goes by itself as well. After that mail it has no roster (wisStand). When it is not
  known, the dialog says so and the planner tells them. What waits about a change or a swap in the roster is
  dropped (schrapNaIntrekken): it would arrive after the news that the roster is gone. The words are the
  planner's (ingetrokkenTekst): voorlopig, a new roster follows and it can be a very different one;
  definitief, it may be only a few diensten.
- **Two links per period.** `person_access_link.soort`: ROOSTER (invitation, reminders, roster mails, Link
  kwijt?, the beheerder's link) or RUIL (meldingMail, the swap mails). issuePersonLink only adds. The sender
  takes linkGrens() (the last link's rowid) before it makes the links of its mail and hands it to
  sendVerzendlijst, which keeps it with the mailing (`verzending.link_soort`, `link_grens`). Since 2.32.0 the
  older links end when the flow reports that this person was mailed (lib/verzending.ts meldTerug), not when the
  verzendlijst went out: a flow that was off left people with a dead link and no new one. Without a report they
  keep working. laatOudereLinksVervallen ends the working links of that kind for that person and period made
  up to that boundary (`ingetrokken_op` and `vervangen_op`), only when a newer one is there. 2.9.0 kept "only
  the newest": a Link kwijt? asked while the mail was on its way was newer than the mail's link, and the link
  in the mail was dead on arrival (audit of 2.9.0). It ends no session (unlike revoking by the beheerder):
  the newest link works, so lib/auth-context.ts keeps the person in. Each mail says under the link that it
  replaces the earlier links of its kind (LINK_VERVANGT). Two exceptions: Link kwijt? sends one verzendlijst
  with a fresh link for everyone and the flow mails only the one who asked, so the app cannot know who got a
  link and ends nothing there (and says nothing about replacing); the reminders export
  (app/api/exports/reminders) hands texts to the planner and sends nothing itself. The AIOS's links have
  the same rule in their own code since 2.33.0 (lib/aiosUitnodigen.ts laatOudereAiosLinksVervallen, called by
  lib/aiosVerzending.ts). The beheerder's page shows the kind and "Vervangen
  door een nieuwere link".


## Codenamen marked for the flow, a hand change to the roosterbureau (2.12.0)

- **The marker.** The flow swapped a codenaam for a name with a plain `replace`: a codenaam `ma` changed
  "maandag", and only in the tekst (the subject was left alone, the guide split the text at "http" to spare
  the link). Now every codenaam in onderwerp and tekst of every verzendlijst stands as `{[staf07]}`:
  `naamInMail` in lib/verzendlijst.ts, its copy `aiosNaamInMail` in lib/aiosVerzendlijst.ts (empty for an
  empty codenaam, never `{[]}`). Until 2.102.0 the flow replaced the marker; now lib/stroomBericht.ts
  does (vulNamenIn) and strips any left over. The planner's own reminder
  text (app/api/exports/reminders) is marked with `markeerCodenaam`: the codenaam as a whole word only. In
  meldingMail.deliver only the placeholders that hold a name of `genoemd` are marked; the in-app notice
  takes the same placeholders unmarked: a participant reads their inbox in the app, not through the flow.
  The user's choice: visible, not an invisible character (which a mail client or an editor can lose).
- **The guard.** tests/smtpSink.ts verzendlijstPayload runs `naamMarkeringFouten` on every verzendlijst a
  test reads: a codenaam of `personen` unmarked as a whole word, or a marker naming someone not in
  `personen`, throws. So a new mail text that forgets the marker fails in every test that reads it.
- **A hand change to the roosterbureau.** dienstrooster_roosterbureau_stand (period_id, slot_id, person_id,
  verstuurd_op), shared by both diensten, is what the roosterbureau last got. "Definitief maken" and "Naar
  het roosterbureau sturen" write the whole stand once the mail went (lib/roosterbureauStand.ts,
  lib/aiosRoosterbureauStand.ts); a swap passed on (deliverDoorgeven, legRuilBijRoosterbureauVast) writes
  its rows, only when the stand is known. The changes are the assignments whose person differs from the
  stand. GET/POST .../roosterbureau-wijzigingen (app/api/planner/period, app/api/aios/periode) list them and
  send them as ROOSTER_ROOSTERBUREAU with only those diensten, "was" and "nu"; the POST takes the list the
  planner saw and refuses when it changed. After a hand change the page opens a pop-up (Versturen, Later):
  the achterwacht through the window event `dienstrooster:rooster-gewijzigd` (lib/roosterGewijzigd.ts,
  meldRoosterGewijzigd from every screen that changes an assignment, app/roosterGewijzigdSweep.test.ts), the
  AIOS through a `versie` prop. "Later" leaves a notice until sent. A voorlopig roster sends nothing. A
  roster made definitief before 2.12.0 has no stand: the notice says the app does not know what the
  roosterbureau has and offers the whole roster.

## A swap request nobody answered (2.27.0)

A PENDING request of which one dienst has been can't be approved any more, and stood "in behandeling" for
good. The hourly check withdraws it the day after (closePastSwaps in lib/swapLifecycle.ts,
trekVoorbijeAiosRuilenIn in lib/aiosRuilen.ts): INGETROKKEN with AL_GEWEEST_REDEN, both told in the app and by
mail, an audit row in the requester's name. When the dienst was more than 7 days ago (a server that was off,
the first run after the update) it goes without a message. A dienst of today has not been yet.

## A change by hand in a definitief roster (2.30.0)

Until then only the roosterbureau heard of it. Now both people get a message in the app (TOEWIJZING) and a
mail (soort ROOSTER_WIJZIGING): what is theirs now or no longer, for the achterwacht what was agreed about
their saldo, no reason and nobody else's name. lib/wijzigingMelding.ts, and the AIOS's own copy
lib/aiosWijzigingMelding.ts, which puts everything changed within the wait in one message.

The mail waits in the queue for a quarter of an hour (`wachtTot` in melding_json; WIJZIGING_WACHT_MS,
AIOS_WIJZIGING_WACHT_MS), the planner's wish since 2.33.0. First it was two minutes, as long as Ongedaan maken is
there; that button still goes after two minutes, and after it the dienst can be given back by hand.
The opposite change within that time takes both the mail and the notice away. Undoing puts the waiting messages
about that dienst back as they were before the change (`berichten` in the pending undo: what waited, and what the
change made), whoever they were for: filling in an empty dienst also says something to who had it. When an
agreement lapses, everyone it left with a saldo hears so (`kwijt` from verwerkWissel), also who the dienst has
passed; not when a later roster was made with it, as that saldo stays. A timer sends it after that, the
hourly run when the app was restarted meanwhile. Mails that wait on purpose are left out of every count of
what waits (`KLAAR`, mailConfigStatus, aiosMailStatus): otherwise each change said that mail could not be sent.

## The flow reports back (2.31.0)

The app knew only that a verzendlijst reached the flow's mailbox. A flow that was off, or a connection that had
expired, was noticed when nobody handed anything in. The flow runs at Microsoft and cannot open the app on the
internal network, so it mails its outcome to the Gmail account and the app reads that mailbox. A link for the
planner to click was designed first and dropped: the user wanted no click.

- **The code.** `sendVerzendlijst(lijst, periodId)` and `verstuurAiosVerzendlijst(lijst, periodId)` record the
  mailing (dienstrooster_verzending) and put a random code in the verzendlijst (`terugmeld_code`), with the
  address to send it to (`terugmeld_aan`). Only its hash is kept. Without `periodId` nothing is recorded: a
  requested link is not waited for, whoever asked is and says so. Since 2.32.0 the mails about swaps and changes
  and the planner's own reminder are recorded too (`LOS`): apart in the list under Versturen, not to be sent
  again, and at most one warning per twelve hours while there is nothing else to warn about. A mailing that Gmail refused is forgotten again.
- **The report.** Subject DIENSTROOSTER-TERUGMELDING, text `[[code|1staf01,0staf02]]`: 1 sent, 0 failed, 2 no usable
  address, each codenaam URL-encoded. Anyone can mail that address, so the patterns that read it are linear (a mail of
  200 kB with only "<" held the server for 20 seconds before). Only a code the app gave out counts, for people of that mailing, so the
  sender is not checked. A second report can only add: who was mailed stays mailed.
- **Reading.** lib/terugmeldPostvak.ts (shared, as the Gmail account is) opens the inbox and the spam folder
  read-only and changes nothing in them. imapflow stays out of Next's bundle (next.config.js).
- **When.** startTerugmeldingControle (instrumentation-node.ts) wakes every five minutes and touches the mailbox
  only when a mailing is due: 30 minutes after it went, 30 minutes after that, then hourly until a day has passed.
  The first two looks also come when the server was off for longer (until 14 days). Ticked off by the planner, it
  is still looked for, without a warning.
  After the second look one warning goes to the flow's own mailbox (the user's choice, no new setting), and the
  period page shows it. Its subject is not the flow's trigger.
- **No false alarms.** Nothing is warned about until a first report ever came in for that dienst
  (`terugmelding.eerste_op`, `aios.terugmelding.eerste_op`): a flow that does not know the code yet reports nothing.
  Why the mailbox could not be read is kept in `mail.postvak_fout` and shown under Versturen.
- **Definitief waits for it** (2.32.0, the planner's rule). "Definitief maken" answers 409 VOORLOPIG_NIET_GEMAILD
  while the mail with the voorlopig roster was not sent, is not confirmed yet, or missed someone, until it is
  sent again or the planner says "Ik heb het gecontroleerd" (voorlopigeMailOpen, the AIOS's copy
  aiosVoorlopigeMailOpen). Not without mail set up, nor before the flow ever reported: then nobody could.
- **What the planner reads.** `meldt_terug` in both mail statuses: once the flow reports, mailControleZin points
  to Versturen instead of to the sent items.
- **Not solved by this:** a flow account that is gone still stops everything. The app only notices sooner.

## A moved deadline, and one address in every mail (2.32.0)

- **A moved deadline is mailed** (lib/deadlineMail.ts, the AIOS's copy lib/aiosDeadlineMail.ts): kind
  DEADLINE_GEWIJZIGD, by itself, to everyone taking part, once the invitations went out and only when the deadline
  really changed. Each reads both dates and what is still to do (not begun, not handed in, nothing). For who has not
  handed in it counts as a reminder, so none follows the same day. A failed mail does not undo the deadline.
- **The contactadres** stands in every mail to a person (contactZin, aiosContactZin): a reply to the mail itself ends
  up in the flow's mailbox. The loose mails get it when they are sent (meldingMail, aiosRuilMail), unless the text
  names it already.
- **"Deze link is alleen voor jou"** stands under every link and only there: a roster mail without an address for the
  links had the sentence and no link.
- **The AIOS's Meldingen** have the same steps as the achterwacht's: voorlopig, definitief, ingetrokken
  (PUBLICATIE_BERICHT). The AIOS's withdrawal is mailed since then too; who got the roster is kept in
  `rooster_ontvangers_json`, `[]` from the moment it is published and null for one from before 2.32.0.
- The AIOS's older links lapsed not at all in 2.32.0; since 2.33.0 as the achterwacht's.
- **No link in a mail** happens only without a request behind it (a swap mail, an automatic reminder) and without
  BASE_URL or a remembered address. Publishing, inviting and mailing again remember the address the planner uses,
  so a period that reached someone has one.

## Names, addresses and an encrypted verzendlijst (2.99.0)

Since 2.102.0 (the user's choice: no working with codenamen after an update) every dienst works with names. One that
comes from before them is converted once, on /planner/namen (components/NamenOmzetten.tsx, lib/namen.ts zetOm): the
planner fills everyone in, sees the whole list, codenaam to name with the address, and confirms it. What is sent along
is the list as it was on the screen: a name or address changed since then is refused (LIJST_GEWIJZIGD). There is no way
back in the app. Until then `mailTegengehouden(dienst)` stops everything that goes to the flow, for that dienst alone;
the screens say it and link to the page. Swap mails wait in their queue and go when the list is confirmed. The backup by
mail, the password reset and the test mail do not go to a participant and do not wait. A new installation starts with
names and without participants.

- **One way out.** The readable list and its subject DIENSTROOSTER-VERZENDLIJST are gone from the code, so no branch
  can send a name readable. The old flow of the operator never gets anything again.
- **The app fills in** names and addresses (lib/stroomBericht.ts vulNamenIn): the recipient's own name is their
  voornaam, everyone else's the whole name, typed text is escaped. The roosterbureau's address is a setting per
  dienst, the planner's is the contactadres. Whoever has no address is reported as `2` by the app itself.
- **The roosterbureau's address comes first** (2.103.0, lib/roosterbureauAdres.ts, PUT /api/planner/namen/roosterbureau).
  It was the beheerder's, below the flow, and nothing asked for it: a dienst converted without it, its first swap then
  held up every mail behind it, and the colleagues read that the roosterbureau knew. Now the planner fills it in above
  the names, zetOm refuses without it, and it can be changed but not emptied. For an installation converted before,
  the start page and the publishing dialogs say it is missing.
- **A mail without an address waits by itself** (2.103.0): `geenAdres` from versleuteldeMail makes the queues of both
  diensten go on with the next one, where a refusing mail server (FAILED, MISLUKT) still stops the run. The outcome
  of a swap says whether the roosterbureau knows, worked out when that mail leaves (`doorgegevenZin` in each copy), so
  RUIL_DOORGEVEN goes first. Without a contactadres it names only the roosterbureau (2.104.0): the planner was not in the CC.
- **Whether an address looks like the person's own** (2.103.0, lib/adresControle.ts, both diensten): the achternaam
  has to come back in it, and it must not fit somebody else better. The user's format is initials, tussenvoegsel and
  achternaam, sometimes a number. The initial counts only between people of one achternaam, because a roepnaam often
  starts with another letter. Accents fall away, and Müller may be muller or mueller. A warning at the row, when somebody is added and on top of the control list, never a
  refusal. It does not see a typing error in the initials or behind the @.
- **It only leaves encrypted.** Without a readable key nothing goes and the planner reads why. AES-256-GCM, the format in lib/stroomBericht.ts
  and docs/power-automate/dienstrooster-ontsleutelen.ts, held together by lib/stroomBericht.test.ts, which runs the
  script without Node's crypto, as Excel does. Readable beside it: dienst, terugmeld_code, terugmeld_aan.
- **Another subject** (DIENSTROOSTER-VERSLEUTELD) than before 2.99.0, so a flow of then never picks it up. Both
  diensten share one flow and one key: that is how the user's flow is.
- **The report holds numbers**, `[[code|1#0,0#1]]`: the index in codenamen_json. When nothing could be sent:
  `!SCRIPT:<what Power Automate said>` or `!LEZEN`, which stroomFout (lib/terugmeldPostvak.ts) puts into Dutch and
  the mailing keeps in `fout`. An old failure still in the mailbox does not undo a later report that did send.
- **A failed script goes again by itself** (2.100.0, lib/verzending.ts and its AIOS copy). With `!SCRIPT:` nothing
  went out, so the app sends the same encrypted attachment (`opnieuw_json`) with a new code, at most twice, half an
  hour apart. Not with `!LEZEN`, a wrong key or a broken attachment, nor when the mailbox could not be read (a second
  run may have succeeded), nor when something later made it out of date (`achterhaald`). The row is written before the
  mail goes, and put back when Gmail refuses. It is kept without the code of the first try
  (2.102.0): that is a secret like the ones hashed in `code_hash`. The attachment is dropped on success, after a day and with a new key.
  A failed mailing stays looked for until a day has passed, so a run started again by hand still counts.
- **The flow refuses what is older than two days** (2.101.0): an old message offered again would mail everyone again.
  It reads `verstuurd_op` inside the encrypted part and reports `!OUD`. So versleuteldeMail puts the moment of
  encrypting there, not when the list was made: a mail may have waited. Two days is longer than the app's own second
  try (a day, the same attachment). A replay within those two days still goes out: the flow remembers nothing.
- **No name in the server's log** (2.101.0): a mail that cannot go out for want of an address says only that.
- **What the flow believes of the envelope:** only the attachment is signed. dienst and terugmeld_code are readable
  and could be forged by who can mail as the Gmail account, so the flow reports only to its own fixed address, only a
  code of 64 plain characters, and puts none of it in a mail. `terugmeld_aan` stays for the flow of 2.99.0.
- **The test mail** (lib/stroomProef.ts) belongs to no period and is kept in a setting. It goes whether or not the
  names are in, so the flow can be tried first. lib/stroomInstellen.ts holds the steps of the beheerder.
- **"Link kwijt?"** finds the person by their address and mails only them, not awaited, so the time it takes does
  not tell whether the address is known. An unknown address answers the same and sends nothing. Only what goes out
  counts (2.101.0, lib/rateLimit.ts neemLinkVoor): five a day per person and a hundred for both diensten, in silence,
  beside the three an hour per caller.
- **An address never reaches a participant's screen**, nor a planner's outside /api/planner/namen
  (app/api/adresLek.test.ts asks every GET).
