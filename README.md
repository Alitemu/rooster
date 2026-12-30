# Dienstrooster

Een dienstroosterapplicatie voor een medische afdeling (20 tot 40 mensen per
rooster). Deelnemers geven hun voorkeuren op, een solver maakt het rooster en
de planner controleert, corrigeert en publiceert het.

De app bedient twee roosters, elk met een eigen planner en een eigen solver:

- **Achterwacht:** avond-, weekend- en feestdagdiensten in periodes die de
  planner zelf kiest. In productie.
- **AIOS:** nacht-, avond-, dag- en uitloopdiensten per kwartaal (woensdag tot
  en met dinsdag), met blokken, punten en een dienstpercentage. In gebruik
  sinds versie 0.81.0. Het ontwerp staat in `docs/aios-rooster.md`.

Na de inlogpagina gaan de twee elk hun eigen weg. Gedeeld zijn alleen de
inlogpagina, de database en het Gmail-account. Een planner ziet alleen de
eigen dienst, de beheerder ziet beide.

## Wat de app doet

- **Voorkeuren:** elke deelnemer vult via een persoonlijke link per dag in:
  geblokkeerd, liever niet of voorkeur. Deeltijddagen en afwezigheid worden
  vanzelf verwerkt.
- **Rooster maken:** de solver (CP-SAT) verdeelt de diensten binnen een
  streefbereik per persoon en schendt nooit een harde regel. Wat niet past,
  blijft leeg met de reden erbij en vult de planner met de hand.
- **Saldo:** wie in een periode meer of minder deed dan het doel, krijgt dat
  in de volgende periode verrekend. Feestdagdiensten worden over de jaren
  gelijk verdeeld: het aantal telt, niet welke feestdag.
- **Publiceren:** eerst voorlopig, zodat iedereen kan nakijken, daarna
  definitief. Intrekken kan tot de eerste dienst is geweest.
- **Ruilen:** deelnemers ruilen onderling bij een definitief rooster. De
  collega keurt goed of wijst af. Bij de achterwacht ziet de aanvrager pas na
  de goedkeuring met wie.
- **Mail:** de app mailt deelnemers niet zelf. Uitnodigingen, herinneringen
  en ruilmails gaan als verzendlijst naar een Power Automate-stroom van de
  beheerder. De namen en adressen staan in de app en alles gaat versleuteld
  naar die stroom.
- **Beheer:** een wijzigingsgeschiedenis van elke actie van planner en
  beheerder, een prullenbak voor periodes en een dagelijkse back-up, ook
  versleuteld per mail, die de beheerder in de app terugzet.

## Stack

- **Frontend/Backend:** Next.js 16 + TypeScript (App Router, strict mode)
- **Styling:** Tailwind CSS + shadcn/ui
- **Database:** SQLite (WAL-mode) + Drizzle ORM
- **Auth:** eigen implementatie (persoonlijke links, bcrypt-wachtwoorden)
- **Solvers:** Python 3.11 + FastAPI + OR-Tools CP-SAT 9.8, één per rooster
  (`./solver` voor de achterwacht, `./aios-solver` voor de AIOS)
- **Testen:** Vitest + fast-check (unit/integratie), Playwright (e2e),
  pytest (solvers), mutatietests
- **Container:** Docker Compose (4 services: caddy, web, solver, aios-solver)

## Snel starten

### Vereisten

- Node.js 26 (de versie in de image)
- Python 3.11 (alleen nodig als je een solver buiten Docker draait)
- Docker & Docker Compose
- npm

### Installatie

```bash
# Dependencies installeren
npm install

# Database aanmaken en vullen met voorbeelddata
npm run seed

# Ontwikkelomgeving starten (Docker Compose: caddy, web, solver, aios-solver)
npm run dev

# Tests draaien
npm run test
```

### Toegang

- **Web:** https://localhost (via Caddy op poort 443, interne TLS-certificaten;
  de poort is `APP_PORT` in `.env`, bijvoorbeeld `APP_PORT=8010` als 443 bezet
  is, en het adres wordt dan https://localhost:8010)
- **Health check:** https://localhost/health
- **Solvers:** alleen bereikbaar vanuit `web`, op het interne netwerk. Geen
  van beide heeft een publieke poort.

### Testgebruikers

Na `npm run seed`:

- **Planner en beheerder:** codenamen `planner` en `admin` (hoofdletters
  maken bij het inloggen niet uit), met het wachtwoord uit
  `DEFAULT_TEST_PASSWORD` (`lib/seedPassword.ts`). Wijzig dit voordat de app
  voor een echte afdeling gebruikt wordt. De server waarschuwt bij elke start
  zolang een account dit standaardwachtwoord nog heeft.
- **Deelnemers achterwacht:** Persoon-01 t/m Persoon-31 (persoonlijke
  toegangslinks, verzonnen namen en adressen). Een productie-installatie
  begint zonder deelnemers.
- **AIOS:** de pool AIOS staat er, zonder deelnemers. Die voeg je toe bij
  *Personeel beheren*.

## Ontwikkeling

### Projectstructuur

```
├── app/                     # Next.js App Router (routes, pagina's, API)
│   ├── api/                 # API-routes van de achterwacht (planner + deelnemer)
│   │   └── aios/            # API-routes van de AIOS
│   ├── planner/             # Schermen voor planner/beheerder
│   ├── person/[token]/      # Persoonlijke pagina van een deelnemer (achterwacht)
│   └── aios/[token]/        # Persoonlijke pagina van een AIOS
├── components/              # React-componenten (die van de AIOS heten Aios*)
├── lib/                     # Logica: holidays, auth, capaciteit, solver-client, ...
│                            # (die van de AIOS in aios*.ts)
├── db/                      # Drizzle-schema & migraties
├── types/                   # TypeScript-types
├── scripts/                 # seed.ts, de controles (full-check, ui-check,
│                            # scenario-check, mutation-check, schema-drift,
│                            # upgrade-drift) en beheer (reset-password,
│                            # create-account, back-up-openen)
├── solver/                  # Python-solverservice (CP-SAT) van de achterwacht
├── aios-solver/             # De eigen solver van de AIOS
├── tests/                   # Testfixtures en de Playwright e2e-suite
├── docs/                    # Handleidingen (Nederlands) en docs/development
│                            # (achtergrond per onderdeel, Engels)
├── CLAUDE.md                # Ontwerpregels & conventies (verplichte leesstof)
└── docker-compose.yml       # De hele installatie: caddy, web, solver, aios-solver
```

### Codeconventies

**Belangrijk: lees CLAUDE.md voordat je code schrijft.** De achtergrond per
onderdeel (waarom een regel bestaat, wat er eerder misging) staat in
`docs/development/`.

Kernpunten:
- **Geen echte namen/e-mailadressen in de repository:** code, tests en
  documentatie gebruiken verzonnen namen op een voorbeelddomein
- **Achterwacht en AIOS apart:** code die voor de achterwacht werkt, wordt
  niet aangepast voor de AIOS. Wat de AIOS nodig heeft, wordt gekopieerd naar
  eigen bestanden (`docs/development/diensten.md`)
- **Tekenconventie:** delta < 0 = minder diensten, delta > 0 = meer diensten
  (nooit een los getal tonen aan de gebruiker, altijd in woorden)
- **Taal van de interface:** alles wat een deelnemer of planner ziet is
  Nederlands; Engels blijft beperkt tot code, databasevelden en logs
- **Tests:** één test per harde regel, die bewijst dat de regel niet
  doorbroken kan worden
- **Geen mockdata:** alleen via `scripts/seed.ts` en `/tests/fixtures/`

### Tests draaien

```bash
# Unit- en integratietests (Vitest)
npm run test

# Watch-modus
npm run test -- --watch

# UI-modus
npm run test:ui

# Type-check
npx tsc --noEmit -p .

# Lint
npx eslint .

# De solvers (in ./solver en in ./aios-solver, op OR-Tools 9.8)
python -m pytest -q
```

De browser-/livechecks hebben beide solvers, een geseede database en een
gestarte app nodig (niets hiervan start zichzelf op):

```bash
# Solver van de achterwacht starten (in ./solver)
uvicorn main:app --host 127.0.0.1 --port 8000

# Solver van de AIOS starten (in ./aios-solver)
uvicorn main:app --host 127.0.0.1 --port 8001

# Database seeden
npm run seed

# App starten
ALLOW_SEED_PASSWORD=true SESSION_SECRET=... SOLVER_URL=http://localhost:8000 AIOS_SOLVER_URL=http://localhost:8001 npm start
```

Daarna:

```bash
# Volledige API-levenscyclus tegen echte data, inclusief de eigen harde
# regels van de solver op zijn onbewerkte output (geen ABSOLUUT-overtreding,
# niemand twee keer in dezelfde ISO-week, niemand's vensterregel geschonden,
# niemand voorbij zijn streefbereik)
node scripts/full-check.mjs

# De twee meest gebruikte schermen, in een echte browser (op dezelfde seed)
node scripts/ui-check.mjs

# Playwright e2e-suite (bouwt zijn eigen periode/toewijzingen-fixture per
# testbestand, leest dus niet de geseede periode)
npm run test:e2e

# Het scenario van de planner van begin tot eind (--kort voor de korte versie;
# de volledige duurt ongeveer 35 minuten)
node scripts/scenario-check.mjs

# Na een schemawijziging: schema-drift vergelijkt het schema dat de seed
# bouwt met het schema dat de migraties bouwen. Of een oude database goed
# door de nieuwe start komt, bewaakt scripts/seed.upgradeOud.test.ts bij
# elke `npx vitest run`. upgrade-drift maakt de oude databases daarvoor
node scripts/schema-drift.mjs
```

Welke controle je bij welke wijziging draait, staat in
`docs/teststrategie.md`. Hoe elke controle werkt en wat hij dekt, staat in
`docs/development/checks.md`.

### Database

De migraties in `db/migrations` voert de app bij het starten zelf uit
(`db/client.ts`). Een geseede database krijgt nieuwe tabellen en kolommen
via `scripts/seed.ts` (zie Bijwerken). Dat geldt voor elke
productie-installatie (`SEED_ON_START=planner`). Er is geen apart migratiecommando.

```bash
# Database (opnieuw) seeden
npm run seed
npm run seed -- --reset
```

Let op: een kolom die aan `db/schema.ts` wordt toegevoegd heeft drie
dingen nodig, niet één: het schema, een migratie onder `db/migrations` en
een vermelding in `scripts/seed.ts` (in de CREATE TABLE en in
`LATER_COLUMNS`, zodat een langer geleden geseede database hem ook
oppikt). Anders draait een verse installatie op een ander schema dan een
gemigreerde. `node scripts/schema-drift.mjs` en
`scripts/seed.upgradeOud.test.ts` bewaken dit.

### Bouwen

```bash
# Next.js production build
npm run build

# Productieserver starten
npm start
```

De images voor productie bouwt GitHub (zie Bijwerken naar een nieuwe versie).

## Architectuur in het kort

### Databaseschema

Belangrijkste tabellen (in de database met het voorvoegsel `dienstrooster_`):
- `person` - deelnemers en accounts (codenaam, rol, dienst, wachtwoord_hash, sessie_versie)
- `pool` / `pool_membership` - dienstenpool (achterwacht of AIOS) en wie daar wanneer in zit
- `schedule_period` - periodes (CONCEPT, OPEN, GESLOTEN, GEGENEREERD, GEPUBLICEERD; gepubliceerd is eerst voorlopig en daarna definitief)
- `shift_slot` / `assignment` - te vullen diensten en de uiteindelijke toewijzingen
- `availability` - voorkeuren per dag (ABSOLUUT, LIEVER_NIET, VOORKEUR)
- `absence` / `parttime_pattern` - afwezigheid en deeltijddagen
- `ledger_entry` - saldo-aanpassingen (append-only, nooit overschreven)
- `holiday_history` - welke feestdag iemand in welk jaar had (oude import, wordt niet meer gebruikt)
- `swap_request` - dienstruilverzoeken van de achterwacht
- `aios_*` - wat alleen de AIOS heeft: verzoeken per kwartaal, de keuzes voor blokken rond feestdagen, doelen, de geschiedenis van vóór de app, ruilverzoeken en een eigen mailwachtrij
- `audit_log` - alle acties van planners/beheerders

De bron is `db/schema.ts`. Uitleg per tabel staat in
`docs/development/data-model.md`.

### Feestdagberekening

Alle Nederlandse feestdagen berekend met het Meeus-algoritme
(`lib/holidays.ts`; de solver rekent zelf geen feestdagen uit, hij krijgt
ze mee met de diensten):
Nieuwjaarsdag, Pasen (en gerelateerde dagen), Koningsdag (met
zondagcorrectie), Bevrijdingsdag (elke 5 jaar), Hemelvaart, Pinksteren,
Kerst.

Over de jaren heen telt het aantal feestdagdiensten, niet welke feestdag.
De app houdt per persoon bij hoeveel feestdagdiensten iemand in de eerdere
gepubliceerde periodes naar verhouding had moeten krijgen (naar de tijd dat
iemand meedeed) en hoeveel het er werden (`lib/feestdagHistory.ts`). Wie
achterloopt krijgt bij het genereren voorrang, binnen het streefbereik en
nooit op een geblokkeerde dag. Nieuwkomers beginnen gelijk, net als iedereen
bij de eerste periode in de app.

### Authenticatie

**Voor deelnemers (achterwacht en AIOS):**
- Persoonlijke toegangslinks (lange willekeurige token, SHA256-hash in de
  database). Een AIOS heeft een eigen soort link, die op /aios/ met een code
  eindigt
- E-mailadressen alleen van een dienst die met namen werkt (2.99.0), nooit zichtbaar voor deelnemers
- Alleen-lezen toegang na de deadline
- Een link verloopt na de laatste dag van zijn periode. De beheerder kan een
  link eerder intrekken

**Voor planner/beheerder:**
- Wachtwoord (bcrypt), zonder tweestapsverificatie (weggehaald in 0.805.0)
- Geen e-mailadres vereist
- Elk account hoort bij één dienst. De beheerder ziet beide
- Sessies zijn ondertekende tokens; `person.sessie_versie` maakt het
  mogelijk om alle sessies van een account in één keer ongeldig te maken
  (bijv. bij uitloggen op alle apparaten of een wachtwoordwijziging)

Meer in `docs/development/auth.md`.

### Capaciteitscontrole (achterwacht)

Twee formules, beide live zichtbaar in het instellingenscherm:

1. **Totale capaciteit:** `floor(weken / windowWeeks) * actieve_deelnemers ≥ aantal_diensten`
2. **Aantal unieke mensen per venster:** `actieve_deelnemers ≥ 7 * windowWeeks`

Formule 2 is meestal het beperkendst.

### Roostergeneratie achterwacht (`./solver`)

De Python-solver (CP-SAT via OR-Tools) genereert een rooster dat nooit een
harde regel schendt (ABSOLUUT-blokkade, de vensterregel, het streefbereik)
en levert bij schaarste een gedeeltelijk rooster op in plaats van
alles-of-niets. De planner vult de resterende gaten handmatig aan, met
duidelijke aanduiding wie een gat wél of niet mag invullen.

Een venster van N weken betekent: minstens 7 × N dagen tussen twee
diensten van dezelfde persoon (sinds 0.22.0). Bij 2 weken zitten er dus
minstens 14 dagen tussen. Een zondag en de maandag twee weken later liggen
8 dagen uit elkaar en mogen dan niet. Bij 1 week is het minstens 7 dagen,
dus nooit twee diensten in dezelfde ISO-week. Bij 0 geldt geen
vensterregel. Met een apart venster voor avonddiensten en voor weekend- en
feestdagdiensten geldt het kleinste van de twee ook tussen een avonddienst
en een weekend- of feestdagdienst.

Voor het genereren kies je hoe lang de solver zoekt: 10 minuten (standaard),
15 of 30 minuten, of zelf een aantal minuten tot een uur. Is hij dan niet
klaar, dan kun je het rooster opnieuw laten maken met meer zoektijd, tot een
uur. Meer in `docs/development/roster-rules.md`.

### Roostergeneratie AIOS (`./aios-solver`)

De AIOS hebben een eigen solver in een eigen container. Die verdeelt per
kwartaal de nacht-, dag-, avond- en uitloopdiensten naar fte en werkdagen,
houdt avond- en nachtblokken waar mogelijk heel en bewaakt rust en
compensatiedagen, ook over de grens van een kwartaal. De planner kiest
vooraf wat er gebeurt met blokken rond feestdagen. De solver zoekt standaard
10 minuten en hoogstens een uur. Het dienstpercentage per AIOS hoort onder de
25% te blijven. Sinds 2.24.0 geeft de solver niemand meer dan 25% en niemand
meer nachten dan eerlijk. Wat daardoor niet gevuld kan worden, blijft leeg.

De harde regels van de AIOS staan op drie plekken die gelijk moeten blijven:
de solver (`aios-solver/model.py`), zijn onafhankelijke controle
(`aios-solver/controle.py`) en de kopie in de app (`lib/aiosRegels.ts`), die
waarschuwt bij handmatig wijzigen en ruilen. Meer in
`docs/development/aios-solver.md`.

## Conventies

Zie CLAUDE.md voor de bijgehouden conventies en ontwerpbeslissingen.

## Implementatiedetails

### Deployment

#### Docker Compose

Vier containers met intern netwerk:

```
caddy:443 ──→ web:3000 ──┬─→ solver:8000        (achterwacht)
  (TLS)        (Next.js)  └─→ aios-solver:8000   (AIOS)
```

- **Caddy:** TLS-terminatie met interne certificaten. De enige container met
  een publieke poort
- **Web:** Next.js + SQLite (WAL-mode)
- **Solver:** Python FastAPI, de solver van de achterwacht (geen publieke
  poort, alleen bereikbaar vanuit `web`)
- **Aios-solver:** Python FastAPI, de eigen solver van de AIOS (ook alleen
  bereikbaar vanuit `web`). De app start ook als deze container niet start

De database en de back-ups van de voorkeuren-CSV (`lib/preferencesBackup.ts`)
staan in `DATA_DIR` (standaard `./data`, naast `docker-compose.yml`),
bind-mounted in de container - een gewone map in plaats van een door
Docker beheerd volume. Sinds 2.25.2 kan alleen de app zelf (en root) in die
map: een bestandsbeheerder als Synology File Station opent hem voor een
gewone gebruiker niet meer. Kijk erin met `sudo` op de server. De standaard `./data` bestaat
al bij een verse clone (leeg, via het git-getrackte `data/.gitkeep`) - een
bind mount heeft namelijk een al bestaande hostmap nodig, in tegenstelling
tot een named volume. Bij een eigen `DATA_DIR` moet die map zelf van
tevoren worden aangemaakt.

`SEED_ON_START` staat standaard op `planner`: de eerste keer dat `DATA_DIR`
(zie `.env.example`) leeg is, maakt de app het beheerdersaccount
(codenaam `admin`), de pools, de soorten diensten en de berichtteksten aan. De
beheerder maakt daarna zelf de planners aan. De planner voegt de deelnemers toe
met hun naam en e-mailadres. Er
komt geen voorbeeldperiode bij. Veilig om
aan te laten staan bij herstarts en herinstallaties, want het gebeurt maar
één keer, op een echt verse database. Zet `SEED_ON_START=true` in `.env`
voor een testinstallatie met voorbeelddata.

#### Bijwerken naar een nieuwe versie

De images worden kant-en-klaar gebouwd door GitHub. De server hoeft zelf
niets te bouwen. Jij bepaalt wanneer er gebouwd wordt en wanneer productie
een nieuwe versie krijgt. Dat gaat in drie stappen, allemaal op
github.com/Alitemu/rooster onder **Actions**:

1. **Bouwen (test):** kies links *Bouwen (test)* en daarna *Run workflow*.
   GitHub draait eerst alle tests en bouwt pas als die slagen. Daarna
   bouwt het de versie uit `package.json` en noemt die `test`. Dat duurt
   meestal een kwartier of minder. Productie merkt er niets van.
   Elk versienummer wordt maar één keer gebouwd. Bestaat het al, dan stopt
   de build met een melding: verhoog dan eerst het versienummer in
   `package.json`. Zo kan een geteste versie nooit ongemerkt vervangen
   worden door een nieuwere build met hetzelfde nummer.
2. **Testen:** werk de testinstallatie bij (zie hieronder) en probeer de
   nieuwe versie uit.
3. **Vrijgeven (productie):** tevreden? Kies *Vrijgeven (productie)*, dan
   *Run workflow* en vul het versienummer in (bijvoorbeeld 0.2.3). Die
   versie heet dan `stable`. Er wordt niets opnieuw gebouwd: productie
   krijgt precies de versie die je getest hebt. Op GitHub komt er ook een
   release bij (bij *Releases*), met de wijzigingen sinds de vorige. De
   release die als laatste is gemarkeerd, is de versie in productie.

Daarna op de productieserver, in de map met `docker-compose.yml`:

```bash
docker compose pull
docker compose up -d
```

De database in `DATA_DIR` blijft staan. Nieuwe kolommen en tabellen worden
bij het starten automatisch toegevoegd. Maak voor de zekerheid eerst een
back-up: in de app bij *Back-up* of een kopie van die map. Een oudere versie
zet een back-up van een nieuwere namelijk niet terug in de app. De stappen voor
een stap terug naar een eerdere versie staan in `docs/installatie-it.md`.

**Vanaf versie 0.25.0** heten de deelnemers van de achterwacht staf01,
staf02 enzovoort. Die van de AIOS heten aios01, aios02 enzovoort. Bij de
eerste start van 0.25.0 krijgen Persoon-01 tot en met Persoon-30 eenmalig
de codenaam staf01 tot en met staf30. Hun voorkeuren, diensten en saldi
blijven gewoon bij hen. Vanaf versie 2.102.0 maak je van die codenamen namen.

**Vanaf versie 0.26.0** staat naast de pool van de achterwacht ook de pool
AIOS, zonder deelnemers. Zolang het rooster voor de AIOS niet in productie
is, ziet alleen de beheerder die pool. Een periode van de AIOS is altijd
een kwartaal van woensdag tot en met dinsdag: bij een nieuwe periode in die
pool kies je het kwartaal. De pagina van zo'n periode toont de diensten per
week, de blokken en de punten van het kwartaal. Openen kan nog niet: het
voorkeurenscherm en het maken van het rooster voor de AIOS komen in een
volgende versie.

**Vanaf versie 0.72.0** kan een periode van de AIOS open. De AIOS hebben
daarvoor een eigen deel van de app, los van de achterwacht: alleen de
inlogpagina, de database en het Gmail-account zijn gedeeld. Aan de
achterwacht is niets veranderd. Op de pagina van een AIOS-periode kies je de
deadline en klik je op *Periode openen*. Daarna verstuur je de
uitnodigingen en herinneringen vanaf diezelfde pagina. De AIOS krijgen een
eigen persoonlijke link (die eindigt op /aios/ met een code) naar een eigen
scherm: eerst hun deeltijd en afwezigheid, dan hun verzoeken voor het
kwartaal en per week alle diensten, met een avond- of nachtblok als één
vak. Onder *Status voorkeuren* zie je per AIOS wat er is ingevuld en of
iemand meer dan de helft heeft geblokkeerd. De AIOS hebben een eigen Power
Automate-stroom: de beheerder vult het adres daarvan in op de pagina van
een AIOS-periode, bij *Mail naar de AIOS*. Zolang dat leeg is, gaat er geen
mail naar de AIOS. Het maken van
het rooster voor de AIOS komt in een volgende versie, met een eigen solver.

**Vanaf versie 0.73.0** krijgen de AIOS vanzelf een herinnering, een week en
een dag voor de deadline, net als bij de achterwacht. Je pauzeert ze per
periode bij *Automatische herinneringen* op de pagina van de AIOS-periode.
Bij *Exporteren & communicatie* download je twee Excel-bestanden: het
*Voorkeurenoverzicht* (per dienst) en het *Statusrapport* (per AIOS), met de blokken van vier, inwerken,
onderbreking, parttimedagen, afwezigheid en de tellers. Blokkeert een AIOS
meer dan de helft van een soort, dan staat er een waarschuwing dat het
rooster het deel boven de helft alsnog kan inplannen. Wat een feestdag
betekent, staat in een eigen kader.

**Vanaf versie 0.74.0** is er een eigen solver voor de AIOS, in een eigen
container `aios-solver`, los van die van de achterwacht. De solver van de
achterwacht is niet veranderd. De app gebruikt de nieuwe solver pas in een
volgende versie, bij het maken van het rooster voor de AIOS. Neem dan ook
het nieuwe `docker-compose.yml` over, met de dienst `aios-solver` erin.
Daarna gaat bijwerken weer met `docker compose pull` en
`docker compose up -d`. Het geheugen van de nieuwe container zet je met
`AIOS_SOLVER_MEM_LIMIT` in `.env` (standaard 2g).

**Vanaf versie 0.75.0** maak je het rooster voor de AIOS in de app. Sluit de
periode van de AIOS, kies op de pagina van die periode bij *Rooster* hoe
lang de solver mag zoeken en klik op *Rooster maken*. Je ziet daarna het
rooster per week, met een blok als één vak, en per AIOS de punten en het
dienstpercentage: groen tot 25%, rood daarboven. Een dienst die leeg bleef,
staat erbij met de reden. *Opnieuw maken* maakt het hele rooster opnieuw.
*Rooster verwijderen* maakt alles weer leeg. Dit heeft de container
`aios-solver` nodig: neem bij deze versie het nieuwe `docker-compose.yml`
over (zie 0.74.0). Met de hand aanpassen en publiceren komen in een
volgende versie.

**Vanaf 0.902.0** zoekt de solver standaard 10 minuten. Je kiest 10, 15 of
30 minuten, of vult zelf een aantal minuten in tot een uur. Kort zoeken
geeft een rooster dat er klaar uitziet maar niet eerlijk is: met 30 AIOS
gaf 2 minuten een dienstpercentage van 5,6% tot 17,6%, 10 minuten van
10,0% tot 11,7%. Na het maken staat erbij of de solver klaar was. Staat
er dat de tijd op was, maak het rooster dan opnieuw met meer tijd. Je kunt
de pagina intussen sluiten. In het tabblad *Dienstdoende* staan nu ook de
punten en het percentage per AIOS.

**Vanaf 0.903.0** laat *Dienstdoende* per AIOS en per soort zien wat eerlijk
was: een gestippeld vak achter het balkje. Eindigt het balkje in het vak,
dan is het eerlijk. ▲ is meer dan eerlijk en ▼ is minder. Het eerlijke
aantal rekent de solver zelf uit, naar fte en werkdagen, met het inwerken en
het saldo van vorige kwartalen. Een aandeel van 4,6 nachten is eerlijk bij 4
of 5. Boven de tabel staat wie van een soort meer of minder heeft dan
eerlijk. De avonden staan nu apart: in het weekend en door de week, zoals de
solver ze ook apart verdeelt. Een rooster dat vóór deze versie gemaakt is,
heeft voor de avonden door de week en de uitloopdiensten nog geen vak: maak
het opnieuw als je dat wilt zien.

**Vanaf versie 0.76.0** vraagt de app eerst wat er gebeurt met de blokken
rond feestdagen. Bij *Rooster* staat dan het kader *Blokken rond
feestdagen*. Bij feestdagen achter elkaar (Pasen, Pinksteren, kerst) kies je
per avond- en nachtblok: heel laten (één AIOS doet het hele blok) of
opknippen (elke dag een losse dienst). Daar staat nog niets ingevuld: het
rooster kan pas gemaakt worden als elk blok een keuze heeft. Een blok met één
feestdag erin blijft heel, maar je kunt het ook opknippen. Valt 31 december
in de periode, dan kies je of er op oudjaarsnacht één of twee AIOS zijn. Twee
staat al ingevuld. Klik op *Keuzes bewaren*. De keuzes blijven bij de periode
en gelden bij elke volgende keer dat je het rooster maakt. In het rooster
staat een opgeknipt blok per dag en de tweede AIOS op oudjaarsnacht in de rij
*Nacht 2*.

**Vanaf versie 0.77.0** pas je het rooster van de AIOS met de hand aan. Tik
in *Dienstrooster* op een blok of dienst. Je ziet per AIOS wat het zou
kosten: een harde regel die erbij komt (zoals een compensatiedag of te weinig
rust), wat die AIOS markeerde, of het blok niet meer heel is en het
dienstpercentage daarna. Kies een AIOS. Met een waarschuwing vraagt de app
eerst *Ja, toch indelen*. Een blok geef je heel of alleen één dag ervan.
*Niemand toewijzen* maakt de dienst leeg. *Ongedaan maken* zet je laatste wijziging
terug. Onder het rooster staat welke harde regels het nog breekt. *Opnieuw
maken* maakt het hele rooster opnieuw, ook wat je met de hand veranderde.

**Vanaf versie 0.78.0** publiceer je het rooster van de AIOS. Onder het
rooster staat *Publiceren*. Een lege dienst vul je eerst met de hand.
Waarschuwingen (een harde regel die het rooster breekt, of een
dienstpercentage boven 25%) staan erbij: publiceren kan dan toch, na *Ja,
toch publiceren*. Bij *Voorlopig publiceren* krijgt elke AIOS een mail met de
eigen diensten om na te kijken, via de stroom van de AIOS, en ziet die op de
eigen pagina. Pas daarna aan wat de AIOS melden: met de hand, met een reden.
Met *Definitief maken* krijgt iedereen de definitieve diensten met wat er
veranderde. *Publicatie intrekken* zet het rooster terug, zonder mail (vanaf
versie 2.27.0 alleen zolang er nog geen dienst is geweest). Voor
het roosterbureau, de opleider en de afdeling download je *Rooster per dag*
als Excelbestand.

**Vanaf versie 0.79.0** schuift een tekort of overschot van een AIOS door naar
het volgende kwartaal, zoals bij de achterwacht: wie minder punten deed dan het
doel, krijgt er het volgende kwartaal meer. Hetzelfde geldt voor
feestdagdiensten over de jaren. Voor het eerste kwartaal in de app lees je de
geschiedenis in bij *Geschiedenis van vóór de app* op de pagina van de periode.
Download het sjabloon en vul per AIOS in: nachten, avonden door de week,
avonden in het weekend, dagdiensten, uitloopdiensten, hoeveel daarvan op een
feestdag, de gemiddelde fte en over hoeveel maanden. Klik op *Controleren*: je
ziet per AIOS in woorden wat het betekent, zoals "5 punten minder". Klopt het,
klik dan op *Bewaren*. In *Dienstpercentage en saldo* staat bij het rooster wat elke AIOS
meeneemt.

**Vanaf versie 0.80.0** ruilen de AIOS onderling, zonder de planner. Op hun
eigen pagina kiezen ze bij *Ruilen* een eigen dienst of blok en zien ze welke
collega's een gelijkwaardige dienst hebben waarmee de ruil binnen de regels
blijft. Een blok ruil je tegen een blok van dezelfde soort. Een dagdienst en
een avonddienst in het weekend zijn gelijkwaardig. De collega keurt goed of
wijst af. Gaat een ruil door, dan krijgen de planner en het roosterbureau
bericht via de stroom van de AIOS. Voeg in die stroom daarvoor de rijen
*Planner* en *Roosterbureau* toe, net als bij de achterwacht. Op de pagina van
de periode zie je alle ruilverzoeken.

**Vanaf versie 0.81.0** is het rooster voor de AIOS in gebruik. Probeer het
eerst op de testinstallatie. Zo begin je:

1. De beheerder maakt bij *Accounts beheren* een account voor de planner van
   de AIOS: rol *Planner*, dienst *AIOS*. Geef het tijdelijke wachtwoord
   persoonlijk door.
2. De planner logt in en kiest een eigen wachtwoord. Daarna ziet de planner
   alleen de pool AIOS en niets van de achterwacht.
3. Bij *Personeel beheren* voeg je de AIOS één voor één toe met hun naam en
   e-mailadres.
   *Geldig tot* staat standaard op 31 december 2099: wie meedoet, blijft
   meedoen tot je een einddatum zet. Wie eerder stopt, geef je een einddatum.
   Meerdere mensen tegelijk een andere datum geven doe je met de vinkjes in
   de lijst en *Toepassen op selectie*.
4. Maak bij *+ Nieuwe periode* het kwartaal. De beheerder vult op de pagina
   van die periode bij *Mail naar de AIOS* het adres van de stroom van de
   AIOS in (zie 0.72.0).
5. Kies de deadline, open de periode en verstuur de uitnodigingen.

Een heel kwartaal stap voor stap doorlopen op de testinstallatie, met per stap
wat je moet zien: `docs/aios-testdraaiboek.md`. Welke tests je wanneer draait,
van een kleine fix tot een release, staat in `docs/teststrategie.md`. Zelf testen met een lijst om af te vinken:
`docs/stappenplan-testen.md`.

**Vanaf versie 0.82.0** vul je op de pagina van een AIOS-periode bij
*Voortgangstoets* de datum van de toets in. In de nacht ervoor heeft geen
AIOS dienst: een fellow doet die nacht. In het rooster en in de download
staat daar *Fellow*. Wie het is, regel je buiten de app. De andere nachten
van dat blok doet één AIOS, met de compensatiedagen op de twee dagen na de
laatste van die nachten. Dat kan tot het rooster gepubliceerd is. Verder
staat onder het dienstpercentage van elke AIOS nu ook het percentage over
dit kwartaal en de drie ervoor samen, met de geschiedenis van vóór de app.
Boven 25% waarschuwt de app daarover bij het publiceren. De AIOS zien het
bij hun eigen rooster. En op een parttimedag krijgt een AIOS nog steeds geen
uitloopdienst, maar de avond en de nacht van die dag staan nu op *liever
niet*: het rooster plant ze alleen als het niet anders kan. De AIOS kan er
zelf voorkeur of geblokkeerd van maken. Een eigen blokkade telt mee voor de
50%-regel. Bij ruilen kan een parttimer ook een avond of nacht op de
parttimedag krijgen.

**Vanaf versie 0.83.0** staat alleen de avond van een parttimedag op
*liever niet*. De nacht van die dag heeft weer geen markering: voor het
rooster is het een gewone nacht. Een AIOS ziet op het eigen voorkeurenscherm
wanneer de voortgangstoets is, en dat de nacht ervoor daarom niet in het blok
staat.

**Vanaf versie 0.84.0** werken de achterwacht en de AIOS ook achter de
schermen helemaal los van elkaar. Wie bij de ene dienst hoort, kan niets
opslaan via de onderdelen van de andere. Een AIOS die je aan de pool
toevoegt terwijl een kwartaal open staat, krijgt de eigen parttimedagen en
afwezigheid meteen in dat kwartaal. En de app start ook als de solver van
de AIOS niet start.

**Vanaf versie 0.85.0** toont het voorkeurenscherm van de AIOS bij een
parttimedag of afwezigheid ook de stand: *PT✕* bij de uitloopdienst (vast)
en *PT~* bij de avond (liever niet, aan te passen). Zo is het ook zonder kleur
en op papier duidelijk. Een AIOS kan per weekdag één parttimedag tegelijk
opgeven: twee patronen op dezelfde dag telden voor de fte dubbel. Bij de
geschiedenis van vóór de app weigert de import een rij met meer
feestdagdiensten dan diensten.

**Vanaf versie 0.86.0** verandert er niets meer aan een achterwachtperiode
in de prullenbak. Open je hem via een bladwijzer of een tabblad dat nog
openstond, dan staat bovenaan dat hij in de prullenbak staat. Openen,
genereren of publiceren geeft dan de melding *Deze periode staat in de
prullenbak. Zet hem eerst terug.* Haal je bij de AIOS de voortgangstoets
weg of verschuif je hem nadat het rooster gemaakt is, dan gaat de nacht die
terugkomt naar de AIOS die de rest van dat blok heeft. Kan dat niet, dan
zegt de app waarom en vul je die nacht met de hand in. En *Ongedaan maken*
na *Wisselen* zet een dienst van de achterwacht weer helemaal terug: een
nieuwe generatie mag hem daarna weer verplaatsen.
De pagina van een AIOS-periode klapt nu in en uit zoals die van de
achterwacht. Alle onderdelen staan eerst dicht. Klik op een titel om het
te openen. Een ander onderdeel openen klapt het vorige dicht, tenzij je
het met de punaise vastzet. (Vanaf 2.0.0 is dit vervangen door de lijst met
onderdelen links, zie hieronder bij 2.0.0.)

**Vanaf versie 2.104.0** werkt een persoonlijke link niet meer zodra je iemands e-mailadres wijzigt. De link die naar een verkeerd adres ging, is dan meteen dicht. In dezelfde regel bij *Namen en adressen* staat daarna de knop *Nieuwe link sturen*. Controleer eerst het adres: de app verstuurt niets vanzelf. Verder:

- *Dienst van iemand die weg is:* geef je die in een definitief rooster aan een ander, dan vraagt de app niets meer over het saldo. De dienst telt gewoon mee. Alleen wie daardoor boven het eigen bereik komt, krijgt in de volgende periode 1 dienst minder. De app zegt dat vooraf en in de mail.
- *Ruilmail:* zonder contactadres van de planner staat er niet meer dat de planner op de hoogte is.
- *Adrescontrole:* bijzondere letters in een naam geven geen onterechte waarschuwing meer. Müller mag muller of mueller zijn.

**Vanaf versie 2.103.0** hoort het e-mailadres van het roosterbureau bij het omzetten. **Vul het voor beide diensten in**, bij *Namen en adressen*, boven de lijst met namen. De planner kan dat zelf voor de eigen dienst. Zonder dat adres kun je de codenamen niet omzetten en blijven de mails aan het roosterbureau wachten. Verder:

- *Wachtende mails:* een mail waarvan het adres ontbreekt, houdt de andere mails niet meer tegen. Collega's lezen na een ruil alleen dat het roosterbureau is ingelicht als die mail echt weg is.
- *Iemand gaat weg:* zet je bij *Personeel beheren* een einddatum of haal je iemand eruit, dan noemt de app de diensten die nog op die naam staan. Ze blijven bovenaan de pagina van de periode staan en zijn in het rooster gemarkeerd met ⚠ totdat iemand anders ze heeft. De startpagina telt ze. De app wijst zelf niemand aan. Dit geldt voor beide diensten.
- *Adrescontrole:* de app waarschuwt als de achternaam niet in het e-mailadres voorkomt of als het adres bij iemand anders lijkt te horen. Je kunt altijd doorgaan. Een tikfout in de voorletters of achter de @ ziet de app niet.
- *Eigen pagina:* bovenaan staat van wie de pagina is, met alleen de voornaam.
- *Links:* bij het versturen staat nu dat eerdere links pas vervallen als de stroom meldt dat de nieuwe mail is verstuurd.

**Vanaf versie 2.102.0** werkt de app alleen nog met namen. **Let op bij het bijwerken:** een dienst die nog codenamen heeft, verstuurt geen mail meer totdat je ze hebt omgezet. Dat gaat zo: vul bij *Namen en adressen* van iedereen de naam en het e-mailadres in, kies *Bekijk de lijst*, loop hem na en kies *De lijst klopt, zet om*. De app zegt op de startpagina en bij *Versturen* wat er nog ontbreekt. Rooster, voorkeuren, saldo en links blijven bij dezelfde persoon. Verder:

- Alle mail gaat versleuteld naar de nieuwe stroom (`DIENSTROOSTER-VERSLEUTELD`). Naar de oude stroom gaat niets meer. Test de nieuwe stroom dus voordat je bijwerkt of op een testinstallatie. Zie [docs/stroom-met-namen.md](docs/stroom-met-namen.md).
- Iemand toevoegen gaat altijd met naam en e-mailadres. *Een reeks toevoegen*, *Codenaam wijzigen*, *Overstappen* en *Terug naar codenamen* zijn weg. Terug kan alleen door versie 2.33.0 te installeren.
- Een nieuwe installatie begint zonder deelnemers. Dat waren er 30 met de codenamen staf01 tot en met staf30.
- In de Excelbestanden en sjablonen heet de kolom *Codenaam* nu *Naam*. Een sjabloon of roosterbestand van een eerdere versie wordt geweigerd. Download het opnieuw.
- De reservekopieën met voorkeuren van de AIOS op de server krijgen de nieuwe naam mee en raken hem kwijt als je iemand wist.

**Vanaf versie 2.101.0** kun je iemand bij de achterwacht toevoegen die onder dezelfde naam al bij de AIOS staat en andersom. De app zet er dan *(staf)* of *(AIOS)* achter. In het logboek staan geen namen meer van wie erbij komt of weggaat. Bij een dienst met namen kan niemand *Link kwijt?* meer voor anderen blokkeren met verzonnen adressen. De stroom weigert berichten die ouder zijn dan twee dagen. Daar hoort een nieuwe stroom bij, zie [docs/stroom-met-namen.md](docs/stroom-met-namen.md).

**Vanaf versie 2.100.0** wist de app de naam en het adres van iemand die niet meer meedoet vanzelf na 24 maanden. Bij *Namen en adressen* staat op welke dag dat gebeurt en kun je het ook eerder doen. De codenaam, het saldo en de feestdagdiensten over de jaren blijven. Wie uit de pool is verwijderd, blijft in die lijst staan en kun je weer toevoegen. Mislukt het script in de stroom, dan stuurt de app de mail zelf nog twee keer. Een codenaam die nog van iemand met een naam is, kun je niet aan een ander geven. Bij deze versie hoort een nieuwe stroom, zie [docs/stroom-met-namen.md](docs/stroom-met-namen.md).

**Vanaf versie 2.99.0** kan een dienst met echte namen en e-mailadressen werken in plaats van met codenamen. De app vult de namen dan zelf in de mails in en stuurt alles versleuteld naar een nieuwe stroom. Het Excelbestand met adressen is dan niet meer nodig. De stroom meldt terug of het versturen is gelukt. Lukt het niet, dan staat bij *Versturen* waarom. Er verandert niets totdat de beheerder overstapt bij *Namen en adressen* (te vinden bij *Personeel beheren*). Terug naar codenamen kan ook. Zie [docs/stroom-met-namen.md](docs/stroom-met-namen.md). In een paar lijsten heet de kolom *Codenaam* nu *Naam*. *Link kwijt?* stuurt bij een dienst met namen alleen iets naar de persoon van wie het adres is.

**Let op bij teruggaan:** ga vanaf deze versie niet verder terug dan 2.33.0. Die versie zet de codenamen vanzelf terug.

**Vanaf versie 2.33.0** wacht de mail over een wijziging met de hand in een definitief rooster een kwartier in plaats van twee minuten, bij de achterwacht en de AIOS. Zet je de dienst binnen dat kwartier terug, dan gaat er niets uit. De knop *Ongedaan maken* blijft twee minuten staan. Oude links van de AIOS vervallen nu ook zodra de stroom heeft gemeld dat die persoon de mail met de nieuwe link kreeg. Bij *Persoonlijke links* van de AIOS zie je welke link is vervangen. Ga je later terug naar deze versie vanaf een versie met echte namen, dan zet de app bij het starten eerst de codenamen terug. Zo gaan er geen namen leesbaar via Gmail.

**Vanaf versie 2.32.0** sluiten de mails beter op elkaar aan, bij de achterwacht en de AIOS:

- Verschuif je de deadline nadat de uitnodigingen zijn verstuurd, dan krijgt iedereen meteen een mail met de nieuwe deadline.
- Trek je een rooster in, dan krijgt iedereen die het per mail kreeg bericht. Bij de AIOS ging er eerst geen mail. Had het roosterbureau het definitieve rooster al, dan krijgt het ook een mail.
- Definitief maken kan pas als de mail met het voorlopige rooster is verstuurd. Heeft de stroom gemeld dat die niet bij iedereen aankwam, dan los je dat eerst op en klik je op *Ik heb het gecontroleerd*. Zonder ingestelde mail of zonder terugmelding van de stroom verandert er niets.
- Een oude link van de achterwacht vervalt pas als de stroom heeft gemeld dat die persoon de mail met de nieuwe link kreeg.
- Ook mails over ruilen en wijzigingen worden nagekeken. Ze staan bij *Versturen* apart, onder *Losse mails over ruilen en wijzigingen*.
- In elke mail staat het contactadres van de planner, als dat is ingevuld.
- De AIOS krijgen in de app een melding als het rooster voorlopig, definitief of ingetrokken is.

**Vanaf versie 2.31.0** ziet de app of de stroom in Power Automate de mails echt heeft verstuurd. De stroom mailt de uitkomst terug naar het Gmail-account van de app. De app kijkt daar een half uur na het versturen en een half uur later nog een keer. Bij *Versturen* staat dan vanzelf dat alle mails zijn verstuurd of wie de mail niet kreeg en waarom. Komt er niets, dan gaat er een waarschuwing naar het postvak van de stroom en staat het bovenaan de pagina van de periode. Dit werkt pas na een aanpassing van de stroom en als de server verbinding mag maken met `imap.gmail.com` op poort 993. Zonder die aanpassing blijft alles werken zoals het was en komt er geen waarschuwing.

**Vanaf versie 2.30.0** legt de planner van de achterwacht vast wat het betekent als een collega in een definitief rooster een dienst overneemt zonder er een terug te geven. Zet je de dienst op een ander, dan kies je meteen:

- *Overgenomen in overleg*: wie overneemt krijgt later 1 dienst minder, wie afgeeft 1 dienst extra.
- *Ingevallen door overmacht*: wie overneemt krijgt later 2 diensten minder. Voor wie afgeeft verandert er niets.
- *Onderling geregeld*: geen gevolg voor het saldo.
- *Gewone wijziging*: de dienst telt gewoon mee voor wie hem doet, zoals voorheen.

De app verrekent de afspraak zelf in de eerste periode hierna die nog geen rooster heeft. Een correctie met de hand is daar niet meer voor nodig. De redenen *Last minute overgenomen* zijn daarom weg bij *Correcties*. Onder *Rooster*, *Overgenomen* zie je alle afspraken met de periode waarin ze meetellen. Daar kun je een keuze nog wijzigen tot die periode een rooster heeft. Een wijziging van vóór deze versie staat er ook in.

Bij beide roosters krijgen de mensen zelf nu bericht als de planner hun dienst in een definitief rooster met de hand wijzigt: in de app en per mail. De mail gaat na twee minuten weg (sinds 2.33.0 na een kwartier). Maak je de wijziging binnen die tijd ongedaan, dan gaat er niets uit.

**Vanaf versie 2.29.0** bewaart de achterwacht bij elk rooster het streefbereik van iedereen, zoals het was toen het rooster werd gemaakt. *Dienstdoende*, *Jouw rooster*, de controle bij het publiceren en het saldo voor de volgende periode gaan daarvan uit. Verzet je daarna iemands *Geldig tot* naar later, of vervalt *Niet in dienst*, dan hoeft die persoon daar geen diensten voor in te halen. Gaat iemand eerder weg, dan telt alleen het deel dat die persoon er was. Voor een rooster dat al vóór deze versie is gemaakt, rekent de app zoals voorheen.

**Vanaf versie 2.28.0** draait de app op Node 26 met de nieuwste versies van de onderdelen waar hij uit bestaat. Je merkt er in het gebruik niets van. De twee solvers kunnen het internet niet meer op. Dat hebben ze nergens voor nodig. **Neem bij deze versie het nieuwe `docker-compose.yml` over**, want het netwerk van de solvers staat daarin. `docker compose pull` haalt alleen de nieuwe app op, niet dit bestand. In [docs/installatie-it.md](docs/installatie-it.md) staat onder *Bijwerken* hoe dat gaat. Doe je dat niet, dan werkt alles gewoon door, alleen kunnen de solvers dan nog wel het internet op.

**Vanaf versie 2.27.0** zijn de punten uit een audit op de werking en de beveiliging van de app opgelost.
- *Ruilen zonder namen (achterwacht):* bij *Dienst ruilen* kies je uit dezelfde diensten in dezelfde groepen als eerst, maar zonder codenaam. De groepen laten zien wat een collega voor die dag heeft aangegeven, en dat hoort niet naast een naam te staan. Met wie je ruilt zie je zodra het verzoek is goedgekeurd. De collega ziet wel van wie het verzoek komt. De datum blijft zichtbaar: wie het rooster kent, kan nog steeds opzoeken wie die dag dienst heeft.
- *Publicatie intrekken* kan tot de eerste dienst is geweest, bij de achterwacht en de AIOS.
- *Definitief maken op:* de datum die je bij *Voorlopig publiceren* invult, ligt uiterlijk op de dag voordat de periode begint. Is de periode al begonnen, dan uiterlijk op de laatste dag.
- *Instellingen en opnieuw genereren (achterwacht):* een ander venster of streefbereik wordt pas bewaard samen met het rooster dat ermee gemaakt is. Mislukt het genereren, dan blijven het oude rooster en de oude instellingen staan.
- *Afwezigheid en parttimedagen na de deadline:* wie ze dan nog invoert, wijzigt of weghaalt, leest meteen wat dat voor die periode betekent en op welke van die dagen al een dienst staat. Vóór het publiceren noemt de controle diensten op zulke dagen.
- *Later erbij:* wie in de pool komt nadat het rooster gemaakt is, bouwt daar geen schuld op. Wie een periode niet meedoet, houdt het saldo. Gaat de vorige periode naar de prullenbak en is er geen andere vóór, dan vervalt het saldo dat eruit kwam zodra je het rooster opnieuw genereert. Wie na de uitnodigingen is toegevoegd en er geen heeft gehad, staat bij *Status voorkeuren* gemarkeerd. In een herinnering staat de persoonlijke link.
- *Automatische herinneringen* beginnen pas als de uitnodigingen via de app zijn verstuurd. Heb je alleen het Excel-bestand met de links gedownload en zelf verstuurd, dan komen er geen automatische herinneringen.
- *Ruilverzoeken zonder antwoord* trekt de app in op de dag nadat een van de diensten is geweest. De aanvrager en de collega krijgen daar bericht van.
- *Lege diensten na publiceren:* de startpagina en de pagina van de periode zeggen niet meer dat alles klaar is zolang een dienst niemand heeft.
- *Dagen tussen twee periodes:* de startpagina waarschuwt voor dagen die bij geen enkele periode horen.
- *Verouderd scherm (achterwacht):* is een dienst intussen door iemand anders gewijzigd, dan vraagt de app je om eerst te verversen.
- *Wizard:* de wizard maakt geen persoonlijke links meer die niemand krijgt en zegt niet meer dat de uitnodigingen zijn verstuurd. Lukte het bewaren van een beginsaldo of een correctie niet, dan blijft dat op het scherm staan.
- *AIOS, volgorde:* een kwartaal kan pas gemaakt en gepubliceerd worden als het kwartaal ervoor gepubliceerd is.
- *AIOS, 50%-regel:* diensten die iemand nooit kan krijgen tellen niet mee: buiten *Geldig vanaf* en *Geldig tot*, tijdens een onderbreking van de opleiding, en avonden en nachten tijdens het inwerken. De waarschuwing kan daardoor eerder komen.
- *AIOS, blokken rond feestdagen:* een andere keuze geldt voor het volgende rooster dat je maakt. Het rooster dat er al is, verandert er niet door.
- *Back-up terugzetten:* gewijzigde wachtwoorden, uitgeschakelde accounts en ingetrokken links blijven zoals ze nu zijn. Iedereen behalve de beheerder die terugzet, logt daarna opnieuw in. Zie *Back-up*, stap 4.
- *Codenaam wijzigen (achterwacht):* de reservekopie met voorkeuren krijgt de nieuwe codenaam mee.

**Vanaf versie 2.26.0** doet de app geen *Voorstellen voor herverdeling* meer als het rooster definitief is, bij de achterwacht en bij de AIOS. Neemt iemand in een definitief rooster een dienst over en valt die persoon daardoor buiten het bereik, dan blijft het rooster zoals het is. Het verschil telt mee in de volgende periode. Zolang het rooster voorlopig is, zie je de voorstellen nog wel.

**Vanaf versie 2.25.2** kan alleen de app zelf nog in de map `data/` op de server. Andere accounts op de server kunnen de database en de back-ups niet meer lezen. Wie er als beheerder van de server iets in doet, gebruikt `sudo` (zie de installatiehandleiding). Een eigen startwachtwoord in `.env` dat niet aan de eisen voldoet, wordt niet meer stil vervangen door het openbare startwachtwoord: de app maakt dan geen account aan en zegt in het log waarom. De beheerder kan via *Link kwijt?* altijd een nieuw wachtwoord aanvragen, ook als anderen de grens van 100 aanvragen per dag al hebben bereikt. Daarvoor geldt een eigen grens van 10 per dag. Een Excel-bestand met heel veel lege rijen leest nu in een oogwenk in. Een back-up die uitgepakt groter is dan 256 MB wordt geweigerd. Verder een paar kleine verbeteringen aan de beveiliging, na een tweede audit.

**Vanaf versie 2.25.1** zegt *Rooster opnieuw mailen* bij de AIOS alleen dat de mail opnieuw is verstuurd als dat ook zo is. Lukte het versturen niet, dan staat er waarom. De installatiehandleiding legt nu uit dat `admin` met een openbaar startwachtwoord begint, dat je direct na de eerste start inlogt en hoe je vooraf een eigen wachtwoord kiest.

**Vanaf versie 2.25.0** kan *Link kwijt?* hoogstens 100 keer in 24 uur voor de hele app, gerekend vanaf de eerste aanvraag. Daarboven krijgt iedereen de melding dat het te vaak is geprobeerd, tot die 24 uur om zijn. Een herstart van de app begint opnieuw te tellen. Dat geldt ook voor de beheerder die via *Link kwijt?* een nieuw wachtwoord aanvraagt (sinds 2.25.2 niet meer, zie daar). Zo kan niemand met een stroom aanvragen het Gmail-account aan zijn daglimiet brengen, waardoor ook uitnodigingen en herinneringen niet meer zouden gaan. Een persoonlijke link die werkt, opent nu altijd. Alleen na 30 verkeerde of ingetrokken links in een kwartier weigert de app de volgende verkeerde link. Eerder sloot dertig keer een verkeerde link de hele afdeling een kwartier buiten, omdat het ziekenhuis voor de app één adres is.

**Vanaf versie 2.24.0** geeft de solver van de AIOS niemand meer dan 25% en niemand meer nachten dan eerlijk, de bovenkant van het eerlijke bereik in *Dienstdoende*. Wat vooraf is ingevuld, blijft staan, ook als het daarboven komt. Met de hand en bij een ruil blijft 25% een waarschuwing. Zijn er weinig AIOS met minder dan 0,9 fte, dan blijven nachten van zondag tot en met dinsdag leeg. De uitleg bij een lege dienst noemt dan *al op het plafond van 25%* of *al het eerlijke aantal nachten*. De waarschuwing vóór het maken zegt ongeveer hoeveel nachtblokken leeg blijven. Een lege dienst telt in het eerlijke deel mee. Na het kwartaal staat hij daarom bij de AIOS als saldo, bijvoorbeeld *1 nachtdienst extra*, ook al kon niemand hem doen. Bij genoeg parttimers vullen die nachten zich in de kwartalen erna. Bij weinig parttimers groeit het saldo elk kwartaal (`docs/aios-rooster.md`, *Eerlijkheid*).

**Vanaf versie 2.23.0** controleert de app bij de AIOS de einddatums. Bij *Periode openen* en bij *Rooster maken* staat wie volgens de app vóór het einde van het volgende kwartaal stopt, met de datum en het saldo dat die AIOS nog heeft. De knop werkt pas als je het vinkje *Ik heb deze einddatums gecontroleerd* zet. Klopt een datum niet, pas dan *Geldig tot* aan bij *Personeel beheren*. Wat iemand niet inhaalt voor die datum, vervalt. De app noemt ook wie geen einddatum heeft (31-12-2099). Dat is alleen een waarschuwing. Het saldo wordt niet over de resterende kwartalen verdeeld: de solver vraagt elk kwartaal al het hele saldo, en verdelen zou van wie snel stopt juist minder vragen.

**Vanaf versie 2.22.0** kun je ook bij de AIOS diensten vooraf invullen. Open het *Dienstrooster* als de periode open of gesloten is en kies bij een blok of dienst wie die doet, net als na het maken. Maak je daarna het rooster, dan blijft staan wat je vooraf hebt ingevuld. Het telt mee in het eerlijke deel van die AIOS en de solver deelt de rest eromheen in, binnen de harde regels. Verwijder je het rooster, zet je de periode terug naar open of maak je het opnieuw? Dan blijft staan wat je vooraf had ingevuld en komt een vooraf ingevulde dienst die je daarna aan iemand anders gaf, terug. Wat je na het maken met de hand hebt veranderd, gaat weg. Bij *Rooster verwijderen* kun je met het vinkje *Ook de vooraf ingevulde diensten weghalen* helemaal opnieuw beginnen. Een rooster dat vóór deze versie gemaakt is, kent geen vooraf ingevulde diensten: opnieuw maken vervangt dat nog helemaal.

**Vanaf versie 2.21.0** heeft de AIOS ook *Voorstellen voor herverdeling*, net als de achterwacht. Het onderdeel staat in de lijst onder het dienstrooster zodra er een voorstel is. Heeft een AIOS meer van een soort dan eerlijk (bijvoorbeeld dagdiensten of nachten), dan stelt de app voor welke dienst naar een AIOS kan die nog ruimte heeft. Een blok gaat in zijn geheel over. De app stelt nooit iets voor wat een harde regel breekt, wat iemand heeft geblokkeerd, wat boven 25% uitkomt of wat iemand anders buiten het eerlijke bereik brengt. Een liever-niet-dag kan wel, met een waarschuwing. Er gaat pas iets over als je op *Toepassen* klikt. Bij een gepubliceerd rooster vul je eerst een reden in. Daarna kun je het ongedaan maken bij het dienstrooster.

**Vanaf versie 2.20.0** heet dezelfde handeling bij beide diensten hetzelfde. Een dienst aan iemand anders geven heet nu ook bij de achterwacht *Wijzigen* (dat was *Wisselen*). Een dienst leegmaken heet nu ook bij de AIOS *Niemand toewijzen* (dat was *Leeg laten*).

**Vanaf versie 2.19.0** onthoudt de app welke diensten je vooraf met de hand hebt ingevuld. Dat gebeurt op het moment dat je het rooster voor het eerst genereert. Verwijder je daarna het rooster, zet je de periode terug naar open of genereer je opnieuw? Dan blijft staan wat je vooraf hebt ingevuld. Wat je na het genereren met de hand hebt ingevuld of aangepast, gaat weg. Heb je een vooraf ingevulde dienst na het genereren aan iemand anders gegeven? Dan gaat die terug naar wie hem vooraf had. Voordat je bevestigt, zegt de app precies welke diensten weggaan en welke terugkomen. Bij *Rooster verwijderen* kun je met het vinkje *Ook de diensten die je vooraf hebt ingevuld verwijderen* helemaal opnieuw beginnen. Vanuit een gegenereerd rooster heet de knop nu *Rooster verwijderen en terug naar open*. Dat geldt ook voor de AIOS: daar gaat het in één stap, en alle diensten worden weer leeg, omdat de AIOS nog geen vooraf invullen kent.

**Vanaf versie 2.18.0** heeft de eigen pagina van een AIOS de knop *🔔 Meldingen*, net als bij de achterwacht. Elke mail over een ruil staat daar ook: een nieuw verzoek, een herinnering, een goedkeuring, een afwijzing en een intrekking. Bij de achterwacht staan in het tabblad *Voorkeuren* nu ook de deeltijd en de afwezigheid, alleen om te bekijken. Op de pagina van een AIOS-periode staat *Naar het roosterbureau sturen* onder *Versturen*, zoals bij de achterwacht, en niet meer onder *Publiceren*. De knop *Mailinstellingen* is daar weg. Het adres van de stroom van de AIOS stelt de beheerder in bij *Mailinstellingen* in het menu *Account en beheer*, in het deel *AIOS*. Een planner ziet onder *Versturen* nog steeds hoe de mail ervoor staat.

**Vanaf versie 2.17.0** heeft de eigen pagina van een staflid van de achterwacht na publicatie een derde tabblad, *Voorkeuren*, net als bij de AIOS. Daar staat de kalender met wat je voor de periode hebt ingevuld. Je kunt hem alleen bekijken, want na publicatie kan er niets meer aan veranderen.

**Vanaf versie 2.16.0** heeft de pagina van een AIOS-periode dezelfde indeling als die van de achterwacht. Bovenaan staan *Periode*, *Dienstrooster*, *Dienstpercentage en saldo* en *Punten in dit kwartaal*. Daaronder drie groepen: *Deelnemers* (voorkeuren van de AIOS, status voorkeuren, persoonlijke links), *Instellen* (geschiedenis van vóór de app, blokken rond de feestdagen, voortgangstoets) en *Delen*. *Exporteren & communicatie* is gesplitst in *Versturen* en *Downloads*, zoals bij de achterwacht. *Mailinstellingen* blijft bij de AIOS onder *Versturen*, want de AIOS heeft een eigen mail. De oude inklapbare indeling is helemaal weg, ook achter `?indeling=oud`. De eigen pagina van een AIOS heeft na publicatie drie tabbladen: *Jouw rooster*, *Ruilverzoeken bekijken* en *Voorkeuren*. Er is geen knop of tekst verdwenen, behalve de knop om een sectie vast te zetten: een test vergelijkt elke pagina met die van versie 2.12.1.

**Vanaf versie 2.15.0** heeft de eigen pagina van een staflid van de achterwacht tabbladen zodra het rooster gepubliceerd is: *Jouw rooster* en *Ruilverzoeken bekijken*. *Jouw rooster* is gekozen als de pagina opent. Wacht er een ruilverzoek, dan staat dat onder de naam van het tweede tabblad. Met de pijltjestoetsen ga je van het ene naar het andere tabblad. Op papier staat het rooster, welk tabblad ook gekozen is. De knop om een sectie vast te zetten is weg, want een tabblad blijft vanzelf gekozen. De pagina van de AIOS houdt voorlopig de secties.

**Vanaf versie 2.14.0** staan de periodes op de startpagina per dienst. Elk blok begint met de naam van de dienst, het aantal leden en *Personeel beheren*. De losse kaart *Personeel* is daarmee weg. Elke periode heeft een kolom *Volgende stap*, bijvoorbeeld *Uitnodigingen versturen*, *Voorkeuren verzamelen tot 23-04-2027*, *Periode sluiten* of *Definitief maken*. Die volgt uit de status, de deadline en of de uitnodigingen al weg zijn. De volledige zin met de aantallen staat zoals altijd op de pagina van de periode. *Wachtwoord wijzigen* en *Uitloggen* staan achter de knop *Account*. Voor de beheerder heet die knop *Account en beheer*, en daar staan ook *Accounts beheren*, *Mailinstellingen* en *Back-up*. Naast die knop staan alleen nog *Prullenbak* en *+ Nieuwe periode*.

**Vanaf versie 2.13.0** is het menu links op de pagina van een achterwachtperiode anders ingedeeld. Bovenaan staan *Periode*, *Dienstrooster* en, als die er zijn, de *Voorstellen voor herverdeling*. Daaronder drie groepen: *Deelnemers* (status voorkeuren, personeel beheren, persoonlijke links), *Instellen* (import en correcties, eerdere toewijzingen, vooraf invullen) en *Delen*. *Exporteren & communicatie* is gesplitst. Bij *Versturen* staan de uitnodigingen en herinneringen, de knop naar het roosterbureau en de automatische herinneringen. Bij *Downloads* staan het statusrapport, het voorkeurenoverzicht, het rooster, de wijzigingsgeschiedenis en *Voorkeuren importeren*. *Mailinstellingen* staat niet meer in de periode maar op de startpagina, bij de beheerder. Wordt er geen mail verstuurd, dan opent de melding bij *Periode* de mailinstellingen nog steeds. Er is geen knop of tekst verdwenen: een test vergelijkt elke pagina met die van versie 2.12.1. De AIOS houdt voorlopig de oude indeling.

**Vanaf versie 2.12.0** staat elke codenaam in de mails naar de stroom als `{[staf07]}`. De stroom vervangt dat geheel door de naam. Zo kan hij nooit een gewoon woord vervangen, zoals `ma` in `maandag`, ook niet in het onderwerp. **Pas de stroom aan vóór of tegelijk met deze versie**, anders lezen de ontvangers `Beste {[staf07]},`. Verandert een planner een definitief rooster met de hand, dan vraagt een venster of alleen die wijziging naar het roosterbureau moet, voor de achterwacht en voor de AIOS. Kies je *Later*, dan blijft een melding staan tot de wijziging verstuurd is. Een dienst die al geweest is of een AIOS-blok dat al begonnen is krijgt op de eigen pagina een grijze knop: ruilen kan dan niet meer. De planner kan zo'n dienst nog wel veranderen, bijvoorbeeld na een overname op het laatste moment. Na een ruilverzoek staat de bevestiging in de regel van die dienst, met *Ruilverzoek loopt*. Bij de collega staat in de regel van de gevraagde dienst dat het verzoek op antwoord wacht. Ook bij de AIOS zegt de kop *Ruilverzoeken bekijken* nu dat er een verzoek wacht. Op papier staat *Ruilverzoeken bekijken* niet meer als lege kaart.

**Vanaf versie 2.11.0** staat het rooster voor het roosterbureau in de tekst van de mail, niet meer als Excelbestand: elke dienst op een eigen regel, per week, met wie hem heeft. Het gaat zoals in 2.10.0 meteen mee bij *Definitief maken*. Het venster zegt dat vooraf. De Power Automate-stroom zet er de voor- en achternaam in, zoals bij een goedgekeurde ruil. Zonder die aanpassing staan er alleen voornamen. De knop *Naar het roosterbureau sturen* blijft voor na een wijziging met de hand en zegt erbij dat het rooster al verstuurd is. Op de eigen pagina van een staflid en een AIOS staat achter elke dienst van vandaag of later de knop *Dienst ruilen*, zodra het rooster definitief is. Die opent *Ruilverzoek indienen* met die dienst al ingevuld, bij de AIOS met het hele blok als de dienst bij een blok hoort. Het onderdeel *Ruilen* heet nu *Ruilverzoeken bekijken* en toont alleen de verzoeken. De kop *Diensten ruilen* en de knop *+ Ruilverzoek* zijn weg.

**Vanaf versie 2.10.0** krijgt het roosterbureau bij *Definitief maken* het hele rooster als Excelbestand, voor de achterwacht en voor de AIOS. De deelnemers krijgen hun mail zoals altijd. Met de knop *Naar het roosterbureau sturen* (achterwacht: bij *Exporteren & communicatie*, AIOS: bij *Periode*) stuur je een definitief rooster nog eens, alleen naar het roosterbureau: na een correctie met de hand, als de mail mislukte of voor een rooster dat al definitief was. Een voorlopig rooster gaat nooit naar het roosterbureau. In het bestand staan codenamen. Weet het roosterbureau niet wie achter een codenaam zit, geef het die lijst dan zelf.

**Vanaf versie 2.9.1** kan een staflid niet meer de codenaam *Planner* of *Roosterbureau* krijgen, bij *Toevoegen* noch bij *Codenaam wijzigen*. Dat zijn de rijen van de mailflow zelf: de mails van zo'n staflid, met de persoonlijke link, gingen anders naar jou of naar het roosterbureau. Wie de hele periode niet in dienst is, krijgt als streefbereik 0 en 0 (het was 0 of 1). De mail bij *Publicatie intrekken* gaat naar wie het rooster gemaild kreeg, niet naar iedereen die nu meedoet. Vraagt iemand via *Link kwijt?* een link aan terwijl er net een mail met een link wordt verstuurd, dan blijven beide links werken. Op een telefoon blijft het vak van *Codenaam wijzigen* bij *Personeel beheren* in beeld.

**Vanaf versie 2.9.0** kan een staflid bij *Afwezigheid opgeven* de soort *Niet in dienst* kiezen, voor dagen waarop het niet in dienst is (bijvoorbeeld onbetaald verlof of een detachering). Die dagen tellen niet mee als dagen in de periode, net als buiten *Geldig vanaf/tot*: het streefbereik van dat staflid wordt naar rato kleiner en de anderen nemen de rest. Vakantie, congres en overig blokkeren alleen dagen, zoals altijd. *Niet in dienst* kan alleen zolang de periode voorkeuren aanneemt. Je ziet het bij *Status voorkeuren* onder de codenaam en kunt het daar weghalen. Bij *Personeel beheren* kun je nu ook de codenaam van een staflid wijzigen met *Codenaam wijzigen*. Alleen een andere codenaam, nooit een echte naam. Links, voorkeuren, roosters en saldo blijven bij dezelfde persoon. Pas de codenaam ook aan in het Excelbestand van de mailflow, anders komt de mail niet aan. Bovenaan *Personeel beheren* staat nu uitgelegd wat je doet met een collega die niet de hele periode in dienst is. Het streefbereik is voortaan altijd *x of x+1*, bijvoorbeeld 7 of 8. Een bereik als 3 tot 5 weigert de app, in de wizard, bij *Streefbereik aanpassen* en bij *Rooster genereren*. Alleen 0 en 0 mag ook, voor een soort dienst die er in de periode niet is. Staat een periode van vóór 2.9.0 op een breder bereik, dan gaat *Rooster genereren* pas als je het bereik daar aanpast. Het venster zegt dat met een rode regel.

Ook **vanaf versie 2.9.0**: je vult bij *Voorlopig publiceren* de datum in waarop je het rooster definitief maakt. In de mail en in ieders rooster staat die datum als deadline voor opmerkingen en fouten. Is de datum voorbij, dan zegt *Volgende stap* dat en krijg je een herinnering per mail. Het rooster wordt nooit vanzelf definitief: dat doe je zelf. Trek je een gepubliceerd rooster in, dan krijgt iedereen die de mail met het rooster kreeg een mail dat het is ingetrokken. Per persoon per periode werken er nu hoogstens twee persoonlijke links: de nieuwste voor het rooster en de nieuwste uit een mail over ruilen. Een oudere link vervalt zodra de mail met de nieuwe is verstuurd. Dat staat ook onder elke link in de mail. Bij *Persoonlijke links* zie je van elke link welk soort het is en of hij vervangen is. *Link kwijt?* voegt een link toe zonder oudere te laten vervallen.

**Vanaf versie 2.7.0** klik je in *Dienstdoende* op een codenaam om naar de pagina van die persoon te gaan. Daar staan bovenaan de diensten van die persoon in deze periode, met *Wisselen* en *Niemand toewijzen* zoals in het tabblad *Lijst*. Dat kan ook vóór het voorlopig publiceren. Daaronder staan zoals altijd de voorkeuren. Komt iemand door een wissel buiten het eigen streefbereik, dan zegt de app dat na de wissel, bijvoorbeeld *staf07 heeft nu 1 avonddienst meer dan het eigen bereik (2 of 3)*. De wissel gaat wel door. Dat geldt ook voor *Wisselen* in het tabblad *Lijst*. Op de pagina van één persoon, bij *Lege diensten aanvullen*, bij *Eerdere toewijzingen* en bij *Personeel beheren* (geopend vanaf de periode) blijft de lijst met onderdelen links staan. De periode staat daar ook in de blauwe balk. De oude indeling van de periodepagina, met de klapbare onderdelen, is uit de app gehaald.

**Vanaf versie 2.6.4** heet de laatste kolom van *Dienstdoende* *Uitkomst*: het streefbereik zelf staat onder de balken. Bij wie een deel van de periode meedraait of naar rato in deeltijd werkt, staat *naar rato 70%* nu één keer onder de codenaam, in plaats van bij elke soort dienst. In *Status voorkeuren* staat het bovenaan de cel. Met een saldo staat er bijvoorbeeld *basis naar rato 1 of 2, 2 diensten minder uit het saldo*. Zo is duidelijk dat de basis al naar rato is.

**Vanaf versie 2.6.3** begint het venster *Ruilverzoek indienen* elke keer leeg. Wie het opnieuw opende, zag heel even de vorige keuze terug. Daarna stond bij *Dienst die je wilt* de tekst *Collega's laden…* tot je opnieuw een dienst koos, terwijl er niets laadde.

**Vanaf versie 2.6.2** staat bij *Dienstdoende* geen dubbel paar haakjes meer bij wie naar rato meedraait. De melding over fellows in *Rooster genereren* schrijft het weekendbereik als *4 of 5*, zoals overal. Terwijl de Herhaalplanner of de Gerandomiseerde planner rekent, noemt het scherm geen zoektijd meer. Die bepalen ze zelf en het kan veel langer duren dan 10 minuten.

**Vanaf versie 2.6.1** doet de waarschuwing in *Rooster genereren* ook een voorstel als de fellows het tekort veroorzaken. Het voorgestelde weekendbereik wordt dan uitgerekend over wie weekenden doet. Laat het streefbereik precies genoeg ruimte voor alle diensten, dan zegt de app dat ook: iedereen moet dan het maximum doen. Er kunnen dan toch diensten leeg blijven. Bij *Dienstdoende* staat bij wie een deel van de periode meedraait waarom het bereik kleiner is, bijvoorbeeld *naar rato 71%*. De waarschuwing bij publiceren schrijft het bereik als *3 of 4*, zoals overal.

**Vanaf versie 2.6.0** kies je bij *Rooster genereren* van de achterwacht zelf hoe lang de solver zoekt, net als bij de AIOS: 10 minuten (standaard), 15 of 30 minuten of bij *Zelf kiezen* een heel aantal minuten van 1 tot 60. Hoe langer hij zoekt, hoe eerlijker de verdeling meestal wordt. Tot nu toe zocht hij eerst 5 minuten en kon je pas daarna langer kiezen, tot 30 minuten. De knop *Opnieuw maken met meer zoektijd* blijft en gaat nu door tot 60 minuten. De Herhaalplanner en de Gerandomiseerde planner bepalen hun zoektijd zelf. Hiervoor gaat de bovengrens in de solver van de achterwacht van 30 naar 60 minuten. Aan de manier van rekenen verandert niets.

**Vanaf versie 2.5.0** is het streefbereik van de achterwacht per persoon altijd twee getallen naast elkaar, zoals *1 of 2*. Wie de hele periode meedraait, krijgt precies het bereik dat bij de periode is ingesteld. Dat geldt ook als er fellows zijn: het weekendbereik van de anderen wordt dan niet meer verhoogd. Kunnen de anderen samen niet alle weekenddiensten doen, dan zegt de app dat voor het genereren. Verhoog dan zelf het weekendbereik. Wie een deel van de periode meedraait of bij *Naar rato* in deeltijd werkt, krijgt een eigen streefaantal naar rato. Vroeger werd het bereik daarbij aan beide kanten afgerond, zodat er *1 tot en met 3* kon staan. De solver krijgt nu het bereik per persoon zoals jij het ziet.

**Vanaf versie 2.4.0** ziet *Dienstdoende* van de AIOS eruit als dat van de achterwacht. Onder elke balk staat tussen blokhaken het eerlijke aantal van die AIOS, bijvoorbeeld *[7 of 8]*. Behalve bij feestdagen staat het ook als gestippeld vak over de balk, een halve dienst ruimer aan beide kanten: wie op de onder- of bovengrens zit, eindigt in het vak. Een rood ▲ betekent meer dan eerlijk, een rood ▼ minder. De lijst boven de tabel is vervangen door de kolom *Eerlijk*: per AIOS *goed* of in rood wat er niet klopt, bijvoorbeeld *4 nachten tekort* of *3 weekavonden te veel*. De tabel is gemaakt voor een scherm van 1920 pixels breed. Op een laptop scrol je opzij.

**Vanaf versie 2.3.0** toont *Dienstdoende* het streefbereik bij de balkjes. Onder elke balk staat tussen blokhaken het streefbereik van die persoon, inclusief de correctie uit het saldo, bijvoorbeeld *[2 of 3]*. Bij avond- en weekenddiensten staat het bereik ook als gestippeld vak over de balk: eindigt de balk in het vak, dan zit iemand binnen het bereik. Een rood ▲ betekent meer dan het bereik, een rood ▼ minder. In de kolom *Streefbereik* staat per soort dienst *goed* of in rood *1 te veel* of *2 tekort*, met in grijs hoeveel het saldo heeft bijgedragen. Een bereik staat nu overal in cijfers: *0 of 1* in plaats van *hoogstens 1*.

**Vanaf versie 2.2.1** zegt *Dienstdoende* bij wie buiten het eigen bereik valt met hoeveel, bijvoorbeeld *⚠ 1 avonddienst te veel* of *⚠ 2 weekenddiensten tekort*. Is het rooster gepubliceerd, dan telt dat verschil mee in de volgende periode.

**Vanaf versie 2.2.0:** de planner van de achterwacht ziet per persoon het streefbereik: wat iemand in deze periode moet krijgen, met het beginsaldo, het saldo uit de vorige periode en de correcties erbij. Het staat in een kolom *Streefbereik* bij *Status voorkeuren* en bij het tabblad *Dienstdoende* van *Dienstrooster*. Per soort dienst in woorden, bijvoorbeeld *Avond: 1 (basis 2, 1 dienst minder uit het saldo)*. *Dienstdoende* toont nu ook wie geen enkele dienst heeft. Zodra er een rooster is, staat erbij wie buiten het eigen bereik valt.

**Vanaf versie 2.1.0** (correcties uit de audit per rol):

- *Verwachting voor de deelnemer:* de uitnodiging en de eigen pagina noemen het streefbereik zoals de planner het ziet, bijvoorbeeld *2 of 3 avonddiensten, hoogstens 1 weekenddienst en hoogstens 1 feestdagdienst*. Eerder stond er *ongeveer 3 avonddiensten en ongeveer 1 feestdagdienst*, de bovengrens. In een periode met 60 avonddiensten en één feestdagdienst voor 30 mensen kreeg iedereen er 2 en 29 mensen geen feestdagdienst. Dat las als minder dan beloofd.
- *Jouw rooster* staat open als een deelnemer de link opent. Op een telefoon was er eerst geen dienst te zien.
- *De kalender van de voorkeuren* zegt boven de kalender hoe je een dag markeert: *Tik of klik op een dienst om te wisselen tussen beschikbaar, voorkeur, liever niet en geblokkeerd.* Op een computer met muis staat erachter dat je met de rechtermuisknop de stand direct kiest. Op een telefoon staat dat er niet. De tooltip zegt wat de volgende tik doet, niet meer *rechtsklik voor opties*.
- *Rooster genereren:* elk getalveld heeft een naam voor een schermlezer. Na het genereren staat het streefbereik in woorden, niet als *avond 2-3*.
- *Personeel beheren:* de uitleg zegt dat een codenaam van de andere dienst niet kan, zoals de melding ook zegt.
- *AIOS:* geen *groep van 30 AIOS* meer bij het rooster maken. De melding over de blokken rond de feestdagen heeft een knop naar dat onderdeel. De automatische herinnering heet *een week voor de deadline en nog een keer een dag ervoor*. Een zelf getypte naam blijft staan als je het kwartaal kiest. De mails noemen *AIOS* niet twee keer.
- *Inloggen* heet *Inloggen voor planners en beheerders*. Een periode die niet bestaat of bij de andere dienst hoort, zegt dat, zonder te verraden welke van de twee het is.

**Vanaf versie 1.9.0:**
- *De indeling van de periodepagina (vanaf 2.0.0 de standaard, voor achterwacht en AIOS):* de onderdelen staan als lijst helemaal links, onder de blauwe balk. Bovenaan staat *Periode*, daaronder vier groepjes (Voorbereiden, Deelnemers, Communicatie en Rooster) met hun onderdelen ingesprongen langs een lijn. Een klik toont dat onderdeel rechts. Elk onderdeel heeft een eigen adres, dus de terugknop van de browser werkt en je kunt een link naar een onderdeel sturen. De pagina opent bij het onderdeel waar het werk van dat moment is. Vanaf 1.9.0 stond deze indeling naast de oude met de inklapbare onderdelen. Vanaf 2.0.0 is er geen knop meer om te wisselen. De oude indeling zit nog in de app, maar is verborgen: alleen `?indeling=oud` achter het adres van een periode toont hem, voor die ene keer. Dat is een noodweg, niet bedoeld voor dagelijks gebruik. Die noodweg is weg, bij de achterwacht vanaf 2.7.0 en bij de AIOS vanaf 2.16.0. Vanaf 2.0.2 blijft wat je bekijkt op zijn plek als er bovenaan iets verschijnt of verdwijnt. Een voorbeeld is de melding *Laatst gewijzigd* na een wissel of na *Ongedaan maken*. Eerder schoof een rij in *Dienstrooster* dan weg, omdat de browser de lijst links vasthield in plaats van de inhoud.
- *Het onderdeel Periode (vanaf 1.12.0):* wat eerst boven de onderdelen stond, staat nu in het onderdeel *Periode*: de data, de deadline, het venster en het streefbereik, de status en de knoppen die de status veranderen (sluiten, terug naar open, genereren, publiceren, definitief maken, publicatie intrekken, rooster opnieuw mailen). Ook de melding dat er geen mail wordt verstuurd en de melding over grote verschillen staan daar. De lijst zegt bij *Periode* wat de status is en of er een melding staat. De blauwe balk noemt de periode en de status, tussen *Dienstrooster* en het versienummer. Alleen de regel *Volgende stap* staat nog boven elk onderdeel. De knop van die regel brengt je naar de goede knop, ook als die in *Periode* staat. Een knop die in deze status niet kan, zoals *Rooster genereren* bij een open periode, staat er niet.
- *Op een telefoon, een tablet of een smal venster (smaller dan 1100 px):* de lijst is dan een menu. De knop met drie streepjes staat in de blauwe balk, links van *Dienstrooster* (vanaf 1.12.0). De naam van de periode en de status staan er op een eigen regel onder. Een tik opent de lijst vanaf de linkerkant. Een keuze, een tik ernaast of Escape sluit hem weer. De blauwe balk blijft bovenaan staan als je naar beneden scrolt.
- *De nieuwe indeling bij de AIOS (vanaf 1.13.0):* de periodepagina van de AIOS heeft dezelfde indeling. Vanaf 2.0.1 blijft het onderdeel op het scherm staan als de status verandert. Wie het rooster maakt in *Periode*, ziet daar ook de uitkomst, in plaats van dat de pagina naar *Dienstrooster* springt. *Periode* bevat daar de gegevens van het kwartaal en het rooster maken, publiceren en intrekken. Een kwartaal dat nog concept is, opent bij *Voorkeuren van de AIOS*, want daar open je het. De pagina van een AIOS zelf (via de persoonlijke link) is niet veranderd.
- *Persoonlijke links (vanaf 1.13.0):* één regel per persoon, met het aantal werkende links, wanneer de laatste link is gemaakt en wanneer er voor het laatst een is gebruikt. *Toon links* laat de links van die persoon los zien, met per link *Intrekken*. *Intrekken* op de regel zelf trekt alle links van die persoon in. Elke mail met een link maakt een nieuwe link: de uitnodiging, elke herinnering, de mails bij het publiceren en ook het downloaden van het bestand met uitnodigingen. Eerdere links blijven werken. Daarom heeft iemand vaak meer dan één werkende link.
- *Wijzigingsgeschiedenis (vanaf 1.13.0):* het Excel-bestand heeft een tweede tabblad, *Periode en instellingen*. Daarop staat wat er aan de periode zelf veranderde: de deadline, het streefbereik, sluiten, genereren, publiceren, wie er in de pool bij kwam of weg ging en welke links zijn ingetrokken. Met wie het deed en, waar het logboek dat bewaarde, wat het eerst was. Het eerste tabblad blijft zoals het was: de wijzigingen met de hand in het rooster. Hetzelfde bij de AIOS.
- *Voorkeuren importeren* heet niet meer *(test)*.

**Vanaf versie 1.8.0:**
- *Volgende stap (achterwacht):* bovenaan de periodepagina staat wat de planner nu moet doen, met een knop naar de plek waar dat gebeurt. Bijvoorbeeld "Verstuur de uitnodigingen", "21 van de 31 deelnemers hebben hun voorkeuren nog niet bevestigd" of "Komen er geen reacties meer, maak het rooster dan definitief". De knop voert zelf niets uit: hij opent het juiste onderdeel en zet de bestaande knop klaar.

**Vanaf versie 1.7.0:**
- *Lege diensten in de lijst (achterwacht):* zodra het rooster gemaakt is, staat in het tabblad *Lijst* van het dienstrooster elke lege dienst als eigen rij, met "nog niemand" en de knop *Iemand toewijzen*. Eerder ontbrak zo'n dienst gewoon in de lijst.
- *Lege diensten aanvullen:* het scherm *Rooster vooraf invullen* heet na het genereren *Lege diensten aanvullen*. Op een telefoon staat de keuzelijst nu onder de dienst, zodat de datum op één regel blijft.
- *Streefbereik in een open periode:* op de periodepagina staat *Aanpassen* naast het streefbereik zolang de periode open is. Waren de uitnodigingen al verstuurd, dan zegt de pagina dat ze het oude aantal noemden.
- *Periode sluiten:* vóór de tweede klik zegt de vraag hoeveel deelnemers nog niet bevestigden en hoeveel nog niets invulden.
- *Contactadres van de planner:* bij "Vragen over je rooster?" staat het contactadres, voor de achterwacht en de AIOS. Ook de mail met het voorlopige rooster noemt het, als de beheerder het heeft ingesteld.
- *Bevestigen:* de samenvatting telt nu ook de dagen op liever niet.
- *Kalender:* het voorbeeld onder de kalender rekent met de eigen groep, niet meer altijd met "15 van de 31".
- *Een periode die nog niet open is* zegt dat ook, voor de achterwacht en de AIOS. Er stond dat de planner de periode had gesloten.
- *Startpagina:* noemt de achterwacht en de AIOS.
- *Een adres dat niet bestaat* geeft een Nederlandse pagina met een knop naar de startpagina, in plaats van de Engelse foutpagina.
- *Voorbeeldadressen:* de repository bevat geen e-mailadressen meer op bestaande domeinen. Een test bewaakt dat.

**Vanaf versie 1.6.1:**
- *Kalender met voorkeuren:* de kleine dagafkortingen (ma, di, za) en de aantallen onder een dag zijn donkerder grijs. Ze haalden het contrast van 4,5 op 1 net niet.
- *Periodepagina van de planner:* onder de naam staat het streefbereik in woorden, bijvoorbeeld "Streefbereik per persoon: 3 of 4 avonddiensten, 1 of 2 weekenddiensten en hoogstens 1 feestdagdienst". Er stond "Avond 3-4 · Weekend 1-2 · Feestdag 0-1". Op een telefoon staat de samenvatting van een onderdeel onder de titel en wordt ze niet meer afgekapt.
- *Mail die niet verstuurd kan worden:* vertrouwt de server het certificaat van de mailserver niet, dan zegt de melding dat. Er stond "Gmail is niet bereikbaar. Controleer of de server verbinding heeft met internet", ook als het netwerk versleuteld verkeer onderweg openmaakt. De melding zegt nu wat de IT-afdeling moet doen.
- *`docker-compose.yml`:* bovenaan staat wat het bestand niet voor je regelt: het certificaat, een back-up en het bijwerken van het bestand zelf. Het zijn alleen commentaarregels. Een bestand dat al geïnstalleerd is, blijft geldig.
- *Controles (voor wie de app onderhoudt):* een database van versie 0.2.0, 0.11.0, 1.0.1 en 1.3.0 gaat bij elke bouw door de start van de nieuwe versie. Het schema moet daarna gelijk zijn aan dat van een verse database en er mag geen rij verloren gaan. De controle die dit deed, werkte sinds 26 oktober niet meer. De overdracht van saldo naar de volgende periode wordt bij elke release als keten doorlopen: publiceren, een dienst die wegvalt, de volgende periode openen.

**Vanaf versie 1.6.0:**
- *Periode instellen, stap 7 (achterwacht):* de laatste stap van de wizard toont nu het streefbereik per persoon in woorden, bijvoorbeeld "2 of 3 avonddiensten, hoogstens 1 weekenddienst en hoogstens 1 feestdagdienst". Dat is wat er bij het openen wordt vastgelegd en wat in de uitnodiging komt. De vier vaste vinkjes zijn vervangen door echte controles: periode en deadline, personeel, streefbereik en capaciteit. *Periode openen* werkt alleen als de eerste drie kloppen. Bij te weinig capaciteit staat er een waarschuwing en kun je toch openen.
- *Wat er misging:* de wizard haalde het voorstel voor het streefbereik alleen op terwijl stap 3 op het scherm stond en het personeel alleen bij stap 2 of 6. Wie de wizard later opnieuw opende en direct naar stap 7 ging, las "0 actief" terwijl iedereen actief was. Na een blik op stap 2 ging de periode open met 7 of 8 avonddiensten per persoon, wat de periode ook was, en dat getal stond dan in elke uitnodiging. Nu worden beide opgehaald zodra de wizard opent en opnieuw als je de datums of het venster wijzigt.
- *Is er niemand actief,* dan staat de knop uit en zegt stap 7 waarom. Voeg je daarna iemand toe in stap 2 of pas je de datums aan in stap 1, dan staat de knop weer aan en doet die persoon mee.
- *Niet veranderd:* een venster, verdeling of budget dat je zelf koos en niet opende, onthoudt de wizard niet. Na terugkomen begint hij weer bij de instellingen van de vorige periode. Stap 7 laat wel zien waarmee je opent.
- *AIOS, nachtblokken van zondag tot en met dinsdag:* vóór het maken van het rooster waarschuwt de pagina als er te weinig AIOS in deeltijd bekend zijn. Die blokken mag alleen doen wie een deeltijdfactor lager dan 0,9 heeft. Wie geen parttimedagen heeft opgegeven, telt als voltijd. De waarschuwing komt bij meer dan drie van deze blokken per AIOS die ze mag doen en vraagt je te controleren of alle AIOS hun parttimedagen juist hebben opgegeven. Het rooster maken kan gewoon. Aan de regel zelf en aan de solver verandert niets.
- *Na het mailen van een rooster:* de melding na voorlopig publiceren, definitief maken en *Rooster opnieuw mailen* zegt er nu bij: "Controleer over 30 minuten of de e-mails zichtbaar zijn in de verzonden items van de mailbox", met het adres waar de verzendlijst naartoe gaat. De app weet alleen dat de verzendlijst bij de stroom is aangekomen, niet dat de stroom iedereen heeft gemaild. Voor de achterwacht en de AIOS.

**Vanaf versie 1.5.0:**
- *Afwezigheid opgeven (achterwacht):* de datums van een nieuwe afwezigheid zijn leeg. Ze stonden op de hele periode, zodat één tik op *Toevoegen* alle dagen blokkeerde. Kies je een begindatum, dan staat de einddatum op de dag erna. Bij de AIOS was dit al zo.
- *Ruilverzoek dat op je wacht (achterwacht):* op de pagina van de deelnemer staat naast *Ruilen* hoeveel verzoeken van collega's op antwoord wachten, bijvoorbeeld "1 verzoek wacht op je antwoord". De lijst met ruilverzoeken staat dan al open. Eerder moest je *Ruilen* openen en daarna *Ruilverzoeken bekijken*, zonder dat iets erop wees.
- *Ruil goedkeuren (achterwacht):* *Goedkeuren* vraagt eerst om bevestiging en zegt welke dienst je geeft, aan wie en welke je terugkrijgt. Pas na *Ja, ruilen* gaat de ruil door. *Annuleren* verandert niets.
- `docker-compose.yml` en de database veranderen niet.

**Vanaf versie 1.4.0:**
- *Rooster instellen:* een nieuwe periode van de achterwacht begint met de verdeling, de vensters en het blokkadebudget van de vorige periode. Stap 7 waarschuwt als je er een hebt veranderd.
- *Import en correcties:* het saldo dat uit de vorige periode is doorgeschoven, staat er in woorden bij.
- *Klein:* het venster *Back-up* schuift het antwoord in beeld, labels in de wizard horen bij hun veld en na *Publicatie intrekken* staat er één melding.
- `docker-compose.yml` en de database veranderen niet.

**Vanaf versie 1.3.0:**
- *Ruilen naar een eigen geblokkeerde dag:* dat kan, met een waarschuwing vooraf. Iemand kan die dag toch willen werken.
- *Publicatie intrekken:* het venster zegt dat er geen mail uitgaat. *Meldingen* staat er in elke status.
- *Wijzigingsgeschiedenis:* geen dubbele rijen meer voor een dienst die vaker is gewijzigd. Er is een eigen download bij *Exporteren & communicatie* (achterwacht en AIOS).
- *Rooster vooraf invullen:* de keuzes van één ronde worden onderling aan het venster getoetst. De kandidaten staan op volgorde van ruimte.
- *Persoonlijke links:* de beheerder trekt alle links van één persoon voor een periode in één keer in (achterwacht en AIOS).
- *Voorbeelddata:* in de seed stonden 14 van de 31 deelnemers op bijna elke dag geblokkeerd, door een fout bij het omzetten. Dat is hersteld. Productie heeft die data niet.

**Vanaf versie 1.2.0 tot en met 1.2.2:**
- *Datums:* elk datumveld leest dd-mm-jjjj (tijd uu:mm, 24 uur) in elke browser, met een kalenderknop. Het datumveld van de browser volgde de taal van de browser en toonde op een Engelse Chrome mm/dd/jjjj. Ook in lijsten, tabellen en meldingen staat een datum als dd-mm-jjjj, op één regel op een telefoon.
- *Afwezigheid:* het totaal onder de kalender telt alleen de afwezigheid binnen de periode.
- *AIOS publiceren:* de bevestiging noemt het breken van een harde regel apart van de gewone waarschuwingen.

**Vanaf versie 1.1.0 tot en met 1.1.5:**
- *Import en correcties (achterwacht):* een beginsaldo uit Excel en handmatige correcties kunnen ook na het openen van de periode, in de nieuwe eerste sectie *Import en correcties*. Beide gelden tot het rooster is gegenereerd.
- *AIOS, geschiedenis van vóór de app:* opslaan wordt geweigerd terwijl er een rooster wordt gemaakt. De app noemt elk kwartaal met een gemaakt rooster waarin de geschiedenis nog niet zit.
- *Generaties:* een afgeronde generatie wordt 30 minuten na het einde opgeruimd, niet na de start. Een zoektijd van 30 of 60 minuten verloor anders zijn uitkomst. Zolang een back-up wordt teruggezet, kan er geen rooster gemaakt worden.
- *Personeel beheren:* de lijst zegt of de deelnamefactor meetelt bij de verdeling van die periode. De stap *Personeel* van de wizard draait geen einddatums of *Niet actief* meer terug bij het openen.
- *Kalender:* dagen buiten *Geldig vanaf* en *Geldig tot* staan op niet in dienst en zijn niet aan te klikken (achterwacht en AIOS).
- *Ruilen:* een ruil staat in de wijzigingsgeschiedenis en het ruilverzoek noemt de datums in woorden.

**Vanaf versie 1.0.1:**
- *Verzendlijst:* de bevestiging aan het roosterbureau noemt ook het tussenvoegsel en de achternaam.
- *AIOS:* publiceren, definitief maken en het rooster opnieuw mailen leggen het adres voor latere links vast, niet alleen de uitnodigingen.
- *Ruilverzoeken:* een verzoek dat vervalt doordat de publicatie is ingetrokken, krijgt de reden "Het rooster is weer voorlopig."
- *Kalender van de achterwacht:* de uitleg noemt ook F (feestdagdienst).

**Vanaf versie 1.0.0:**
- *Teksten:* de app noemt de rol overal planner, ook op de startpagina, bij het inloggen, in het scherm van de deelnemers en in de mails. Mailteksten die al in de database stonden, krijgen bij de eerste start het nieuwe woord, behalve als iemand ze met de hand heeft aangepast. Aan de werking verandert niets.

**Vanaf versie 0.905.2:**
- *Teksten:* de back-up noemt nu OneDrive of SharePoint als plek waar je stroom de bijlage neerzet, in het venster en in de mail. De pagina *Accounts* zegt niet meer dat alleen de achterwacht in productie is. Er staat nu dat elk account bij een dienst hoort en dat een planner alleen de eigen dienst ziet. Aan de werking verandert niets.

**Vanaf versie 0.905.1:** (0.905.0 is niet uitgebracht: de build op GitHub faalde op een nieuwe test. Wat bij 0.905.0 en 0.904.0 staat, zit in deze versie.)
- *Ruilmails en de prullenbak:* een ruilmail die in de wachtrij stond (de mail was even niet te versturen) voor een periode die daarna in de prullenbak ging, ging later toch uit, met een link die niet meer werkte. Nu wacht zo'n mail tot de periode terug is uit de prullenbak. Wordt de periode definitief verwijderd, dan gaat de mail mee. Voor de achterwacht en de AIOS.
- *Terugzetten:* de waarschuwing vóór het terugzetten zegt nu ook dat een ruilmail of herinnering die na de back-up al verstuurd is, nog een keer kan uitgaan. De teruggezette database heeft de wachtrij en de herinneringen van het moment van de back-up.

**Vanaf versie 0.905.0:** (0.904.0 is niet uitgebracht: de build faalde. Wat bij 0.904.0 staat, zit in deze versie.)
- *Back-up:* de beheerder ziet boven de lijst met periodes een melding als er geen back-up uitgaat: niet ingesteld, het back-upwachtwoord of het Gmail-wachtwoord moet opnieuw ingevuld worden, de laatste poging mislukte of de laatste back-up is 8 dagen of ouder. Met de knop *Back-up openen* ga je er meteen heen. Tot nu toe stond dit alleen in het venster *Back-up*.
- *Rooster genereren (achterwacht):* de solver zoekt nu standaard 5 minuten in plaats van 2. Op een echte periode liet 2 minuten één dienst leeg en vulde 5 minuten alles. Is de solver na 5 minuten nog niet klaar, dan kun je het rooster opnieuw laten maken met 10 minuten zoektijd en daarna met 30 minuten. Elke keer begint de solver opnieuw en vervangt het nieuwe rooster het oude. De Herhaalplanner en de willekeurige methode werken zoals ze deden. Hiervoor gaat de bovengrens in de solver van de achterwacht van 10 naar 30 minuten. Aan de manier van rekenen verandert niets. `docker-compose.yml` verandert niet.
- *Link kwijt? (issue #1):* de startpagina zegt nu dat de e-mail met de link tot een kwartier onderweg kan zijn en dat je hem maar één keer moet aanvragen. Een tweede aanvraag geeft alleen een tweede e-mail. Aan de werking verandert niets.

**Vanaf versie 0.904.0:**
- *Neem het nieuwe `docker-compose.yml` over als je dat sinds 0.800.0 niet gedaan hebt.* `docker compose pull` haalt alleen de nieuwe app op, niet dit bestand. Sinds 0.800.0 staan de regels van Caddy erin en wordt een los `Caddyfile` niet meer gebruikt. Sinds 0.900.0 mag een back-up die je terugzet groter zijn dan 1 MB. Met het oude bestand weigert de server elke back-up boven ongeveer 750 KB, en de app zegt dat nu ook ("De server weigert dit bestand, omdat het te groot is"). Je ziet het oude bestand aan de regel `./Caddyfile:/etc/caddy/Caddyfile` bij `caddy`. Bewaar je eigen `.env`, `data/` en `certs/`, vervang alleen `docker-compose.yml` en voer `docker compose up -d` uit.
- *Synology:* daar maakt Docker een ontbrekende map niet zelf aan. Maak bij een nieuwe installatie eerst `mkdir certs data` naast `docker-compose.yml`, anders stopt `docker compose up` met `Bind mount failed: ... certs does not exist`.
- *Back-upwachtwoord:* naast elk wachtwoordveld bij *Back-up* staat *Toon wachtwoord*, zodat je ziet wat je getypt hebt. Staat Caps Lock aan, dan zegt de app dat. Het veld bij *Back-up terugzetten* vult de browser niet meer zelf in met je inlogwachtwoord. Klopt het wachtwoord niet, dan zegt de melding erbij: let op hoofdletters en kleine letters.
- *Rooster genereren (achterwacht):* de knop na een rooster dat nog niet bewezen het beste is, heet nu *Opnieuw maken met 5 minuten zoektijd* (daarna 10 minuten), in plaats van *5 minuten langer proberen*. De solver zoekt dan niet verder vanaf het rooster dat je ziet, maar begint helemaal opnieuw. Het nieuwe rooster vervangt het oude, ook als het niet beter is. Diensten die je met de hand hebt ingevuld, blijven staan.

**Vanaf versie 0.809.1:** onderhoud zonder zichtbare wijziging. Het genereren van het rooster van de achterwacht gebruikt in de code nu overal echte types in plaats van `any`, zodat de controle vooraf een tikfout of een gewijzigde kolom voortaan vangt. Vergeleken is dat de JavaScript die draait voor en na precies gelijk is.

**Vanaf versie 0.809.0:** vier punten uit de audit. Wijzigen twee mensen tegelijk de deadline van een AIOS-periode (de planner en de beheerder), dan overschrijft de laatste de eerste niet meer stil: wie een verouderde deadline op het scherm had, krijgt de melding dat de deadline intussen is aangepast en laadt de pagina opnieuw. Foutmeldingen noemen geen interne nummers meer ("Persoon niet gevonden" in plaats van een lange code). Op de inlogpagina heet de code voor de eerste installatie nu *Installatiecode*. Twee oude testbestanden die alleen hun eigen tabellen testten zijn weg.

**Vanaf versie 0.808.0:** de knop *Per AIOS met compensatiedagen* is weg, en met hem het Excelbestand met een kolom compensatiedagen. Het roosterbureau kiest die dagen zelf, voor of na een dienst, aan de hand van de drukte en wie er die dag nog meer afwezig is. Een lijst met compensatiedagen uit de app paste daar niet bij. *Rooster per dag* blijft. Het aantal diensten, de punten en het dienstpercentage per AIOS staan op de pagina van de planner, in de tabel *Dienstdoende*. De regels voor rust en compensatiedagen in de solver zijn niet veranderd.

**Vanaf versie 0.807.0:** staat er voor iemand al een beginsaldo, dan waarschuwt de wizard (stap *Saldi*) eerst voordat een nieuw bestand het overschrijft. De melding noemt de namen en zegt dat ook een leeg vakje telt (als 0) en dat wie niet in het bestand staat zijn saldo houdt. Pas na *Ja, overschrijven* wordt het bestand meegenomen. De server vraagt hetzelfde als iemand de import buiten de wizard aanroept. Bij de AIOS (*Geschiedenis van vóór de app*) vervangt Bewaren de hele geschiedenis van de pool. Staat er al een geschiedenis, dan vraagt Bewaren eerst om bevestiging en noemt de AIOS die daarna geen geschiedenis meer hebben (wie niet met cijfers in het bestand staat).

**Vanaf versie 0.806.0:** de import van een oud saldo (stap *Saldi* van de wizard) en van *Eerdere toewijzingen* neemt alleen nog een Excel-bestand (.xlsx), in de opmaak van een sjabloon. Naast het bestandsveld staat de knop *Sjabloon downloaden (Excel)*. Het sjabloon van het saldo heeft een rij per medewerker die meedoet, het sjabloon van de eerdere toewijzingen een rij per dag van het overloopvenster met het diensttype erbij. Wat al ingevuld is, staat er al in. Een CSV of een Excel-bestand met andere kolommen wordt geweigerd voordat er een rij gelezen wordt, met een melding die de kolommen noemt. Het gedownloade rooster (Excel) kan nog steeds bij *Eerdere toewijzingen* terug. Voor de AIOS was dit al zo.

**Vanaf versie 0.805.0:** een audit met 8 invalshoeken, de bevindingen die we samen bespraken zijn opgelost.
- *Tweestapsverificatie weg:* de knop, het scherm, de controle bij het inloggen en de bibliotheken zijn uit de app gehaald, voor planners en beheerders van beide diensten. Inloggen kan met alleen het wachtwoord.
- *Volgorde van periodes:* een periode kan pas een rooster krijgen of gepubliceerd worden als de periode ervoor gepubliceerd is (of in de prullenbak staat). Anders klopt het saldo niet. Genereren kan alleen vanuit gesloten (of opnieuw vanuit gegenereerd).
- *Terug naar open:* haalt de afwezigheid en de parttimedagen bij die in de tussentijd zijn veranderd, wist de vastgezette deelnamefactoren en kan niet meer als de periode al begonnen is.
- *Saldo:* een beginsaldo-import verliest het eerdere saldo van iemand niet meer als er één getal in hun rij fout is. Een tegoed groter dan het bereik geeft doel nul en geen valse waarschuwing bij het publiceren.
- *Periode openen* controleert de naam, het aanmaken het type van de pool.
- *Lidmaatschap:* wijzigen of verwijderen op dagen die in een periode met een rooster (gegenereerd of gepubliceerd) vallen, vraagt eerst om bevestiging. Het rooster verandert er niet mee.
- *Deadline* wijzigen stuurt de versie van de periode mee. Heeft iemand anders hem net gewijzigd, dan krijg je een melding in plaats van dat zijn wijziging overschreven wordt.
- *Dubbele mail:* een verzending tegelijk per periode, ook voor de AIOS en naast de automatische herinnering.
- *Link kwijt:* drie keer per uur per adres in plaats van per kwartier.
- *Links verlopen* na de laatste dag van hun periode.
- *Rooster opnieuw mailen:* een knop bij een gepubliceerd rooster (achterwacht en AIOS) voor als de mail van de publicatie mislukte. Iedereen krijgt de mail dan opnieuw.
- *Wachtwoord van de beheerder:* vul op de startpagina bij Link kwijt het Gmail-adres van de Mailinstellingen in. Dat account krijgt een link om een nieuw wachtwoord te kiezen. Een noodweg: voor elk ander adres verandert er niets.
- *AIOS:* ruilen en wijzigen met de hand kijken ook acht dagen vooruit, als het rooster van het volgende kwartaal al bestaat.
- *Voorkant:* het ruilpaneel houdt zijn lijst bij een mislukte verversing, dubbel klikken op goedkeuren stuurt één verzoek, meldingen blijven gelezen, de filter op codenaam houdt de focus, de AIOS-pagina's Ruilen en Publiceren tonen een laadfout met Opnieuw proberen, en labels horen bij hun veld.

**Vanaf versie 0.804.0:** een nieuwe audit, met nieuwe tests en mutatietests.
- *Toetsenbord in dialogen:* een dialoog neemt de focus bij het openen, Tab en Shift+Tab blijven erin, en met Escape komt de focus terug op de knop die hem opende. Tab liep eerder zo de dialoog uit, de pagina erachter in.
- *Sessiesleutel:* een leeg of afgebroken sleutelbestand naast de database (door een crash tijdens het schrijven) blokkeerde de hele app tot iemand het met de hand verwijderde. Het wordt nu vervangen door een nieuwe sleutel. Iedereen moet dan eenmalig opnieuw inloggen.
- *Herhaalplanner:* een uitkomst zonder lijst van lege diensten telde als perfect en stopte de pogingen. Dat is nu niet meer zo.
- *Adres bij een onbruikbare Host-header:* het terugvaladres is nu `https://localhost` (poort 443), in plaats van een adres met poort 8010.
- *Tests:* de eerste installatie van een account, de sessiesleutel, de oproep naar een solver, de keuze van het beste rooster en het adres uit de Host-header hebben nu eigen tests, elk met mutaties.

**Vanaf versie 0.803.0:** bovenaan de sectie *Persoonlijke links* (achterwacht en AIOS) staat de knop *Alles intrekken*. Die trekt alle werkende links van de periode in, na een vraag die zegt om hoeveel links en medewerkers het gaat. Alle betrokken medewerkers zijn dan overal uitgelogd en komen er pas weer in met een nieuwe link (Link kwijt? of een nieuwe uitnodiging). Links van andere periodes blijven werken. Het staat in het logboek.

**Vanaf versie 0.802.0:** de beheerder kan persoonlijke links intrekken. Op de pagina van een periode (achterwacht en AIOS) staat een nieuwe sectie *Persoonlijke links*, alleen zichtbaar voor de beheerder. Daar staat per link voor wie hij is, wanneer hij gemaakt en voor het laatst gebruikt is, en of hij nog werkt. De link zelf is niet te zien. *Intrekken* vraagt eerst om bevestiging. Daarna werkt die link niet meer en is de medewerker overal uitgelogd. Heeft de medewerker nog een andere werkende link, dan komt hij daar weer mee binnen. Was het de enige, dan staat dat in de vraag en komt de medewerker er pas weer in met een nieuwe link (Link kwijt? of de volgende uitnodiging). Het intrekken staat in het logboek.

**Vanaf versie 0.801.0:** poort 80 staat standaard open en stuurt `http://` door naar `https://`, zonder `.env`. Is poort 80 bezet, zet dan `HTTP_PORT=8080` in `.env`.

**Vanaf versie 0.800.0:** `docker-compose.yml` is de hele installatie. **Neem bij deze versie het nieuwe `docker-compose.yml` over:** `docker compose pull` doet dat niet. De Caddyfile zit er nu in, dus er hoeft niets naast het bestand te staan behalve `.env` en eventueel de map `certs`. De app luistert standaard op https, poort 443. Draait de NAS zelf al iets op 443, zet dan `APP_PORT=8010` in `.env`, zoals bij een installatie die tot nu toe op de standaardwaarde draaide. Een installatie die `APP_PORT` al in `.env` heeft staan, merkt niets. Ook zijn drie dingen die nog geen eigen test hadden nu gedekt: het stoppen van de AIOS-solver als de aanvrager ophangt, de regelnummers in meldingen van de voorkeurenimport en de grootte van de AIOS-dialogen op een telefoon.

**Vanaf versie 0.112.0:** een tweede audit, nu vanuit andere hoeken: gelijktijdigheid, de solvers onder vijandige invoer, data en tijdzones, beveiliging, import en export, toegankelijkheid en taal, herstel en prestaties, en de kwaliteit van de tests zelf. Wat bleek is hersteld.

- Een Excel-bestand van 59 kB liet de server crashen. De lezer weigert nu meer dan 20 000 rijen of een miljoen celplaatsen. Een melding bij een import noemt de rij zoals Excel hem telt, ook als er lege rijen tussen zitten. De import van de achterwacht laat een deeltijd- of afwezigheidsblokkade staan als het bestand hetzelfde woord herhaalt, meldt een kolom zonder kop die wel gegevens heeft en weigert tijdens een generatie.
- Beveiliging: een verzoek dat iets wijzigt en van een pagina van een andere site komt, wordt geweigerd. Dat gold niet voor een pagina op hetzelfde adres met een andere poort of naam. Een personal link logt alleen in als de pagina hem zelf opent. Een staf-account telt niet als deelnemer voor de personenroutes en een ondertekend token dat geen sessie is, wordt niet als sessie gelezen.
- Gelijktijdigheid: een rooster dat klaar komt nadat de periode in de prullenbak ging, wordt er niet meer in geschreven, en verwijderen kan niet tijdens een generatie. De deelnamefactoren die een generatie vastlegt, gaan terug als hij zonder rooster eindigt. Uitnodigingen en herinneringen gaan niet dubbel bij een dubbelklik. Een beginsaldo-bestand dat twee keer wordt verstuurd telt een keer.
- Op de schermen staat geen Engelse foutmelding van de browser meer ("Failed to fetch"), "1 dienst" en "2 diensten" worden goed geschreven, de dagknoppen van de voorkeurenkalender hebben een naam met datum, de speld bij de onderdelen werkt met het toetsenbord, velden hebben een label en elke pagina een eigen titel.
- De AIOS-solver weigert onzinnige getallen, tijden en perioden. Een grote overloop is een groot verschil en geen onmogelijk model. De solver begint met het lege rooster als eerste oplossing, telt de bouwtijd mee in de tijdslimiet, stopt als de aanvrager weg is en maakt een rooster tegelijk. Een solver die niet bereikbaar is, geeft de planner een duidelijke melding.
- Data en tijd: de AIOS-deadline moet in de notatie van het formulier staan en een echte datum zijn. Vandaag is de datum op de afdelingsklok, niet die van de machine. Dagen zonder tijd worden niet meer een dag te vroeg getoond.
- De checks zijn bestand tegen de kalender: seed, e2e, full-check en ui-check schuiven mee met de echte datum (`scripts/demoKalender.mjs`) en het scenario zoekt zelf het eerstvolgende jaar met ISO-week 53. Zonder dat waren ze vanaf eind 2026 mislukt.
- De container start Next zelf zodat een stopsein aankomt, certificaten komen niet in een image, de back-up slaat over bij te weinig ruimte en ruimt een halve kopie op.

**Vanaf versie 0.111.0:** een audit van het hele systeem, met herstel van wat bleek.

- De regels over rust en compensatiedagen lopen nu door over de grens van een kwartaal. Wie in het vorige kwartaal het laatste nachtblok deed, heeft de eerste dagen van het nieuwe kwartaal vrij en 46 uur rust. De solver, de controle en de waarschuwingen bij handmatig wijzigen en ruilen houden er rekening mee.
- Het saldo en de doelen: een kleine schuld aan feestdagdiensten of weekenddiensten verdwijnt niet meer door afronden. Het opgeslagen doel mag negatief zijn, zodat het volgende kwartaal de schuld ziet. Een rooster met iemand die intussen uit de pool is, geeft geen foutmelding meer maar een waarschuwing. Een kwartaal zonder deelnemers zegt dat in woorden.
- De AIOS kan hoogstens 20 ruilverzoeken per 24 uur doen, zoals de achterwacht. Een planner die meekijkt op de ruilpagina van een AIOS maakt de verzoeken niet meer "gelezen".
- Beveiliging: tweestapsverificatie wordt niet meer stilletjes vervangen, velden die geen tekst zijn geven een melding in plaats van een fout, een deadline moet als datum met tijd zijn geschreven, de datums van deeltijdpatronen zijn beperkt tot 2000 t/m 2199, de AIOS-afwezigheidslijst controleert de periode, en een planner die namens een deelnemer handelt (afwezigheid, deeltijd, ruilen) laat een spoor in het logboek achter.
- Een verwijderde periode laat zijn ruilverzoeken en meldingen niet meer zien en ruimt zijn voorkeurenbestanden op.
- De klapbare onderdelen: afdrukken geeft het rooster, ruilen blijft staan als je een ander onderdeel opent, en de knop om vast te zetten is beter te zien en te lezen.
- Releases: "Vrijgeven" controleert eerst alle drie de images en de tag voordat `stable` verschuift. De workflows hebben minder rechten. De database kreeg drie indexen.

**Vanaf versie 0.110.0:** de pagina van een deelnemer is een harmonica zodra het rooster gepubliceerd is. Bij de AIOS zijn dat drie onderdelen: "Jouw rooster", "Ruilen" en "Voorkeuren". Onder "Voorkeuren" staan de stappen zoals eerder (deeltijd, afwezigheid, voorkeuren en bevestigen). Bij de achterwacht zijn het twee onderdelen: "Jouw rooster" met het saldo en de diensten per week, en "Ruilen". Alle onderdelen staan dicht tot je erop klikt. Een onderdeel openen klapt het vorige dicht, tenzij je het met de punaise vastzet. Zolang het rooster nog niet gepubliceerd is, ziet de deelnemer de pagina zoals eerder, met de stappen onder elkaar. Dit is alleen een andere indeling: er verandert niets aan wat je kunt doen. Vanaf 2.1.0 staat *Jouw rooster* bij de achterwacht open als de deelnemer de pagina opent.

**Vanaf versie 0.109.0:** bij "Nieuwe afwezigheid toevoegen" voor de AIOS zijn de begin- en einddatum leeg, in plaats van het hele kwartaal. Kies je een begindatum, dan staat de einddatum op de dag erna. Er is een nieuwe soort afwezigheid bij: onderwijs, naast vakantie, congres/cursus en overig. Onderwijs blokkeert de dagen zoals de andere soorten en staat ook zo in de bestanden. In het raster van het bestand "Voorkeuren per dienst" staat bij een dag die door afwezigheid geblokkeerd is nu de soort erbij, bijvoorbeeld "geblokkeerd (afwezig: vakantie)". Een oud bestand met alleen "(afwezig)" wordt bij het inlezen nog steeds overgeslagen. Een database die de seed eerder maakte, krijgt de nieuwe soort bij de eerstvolgende start. Voor een database uit de migraties doet migratie 0036 dat. Bij de achterwacht verandert niets.

**Vanaf versie 0.108.0:** de dagdiensten en de avonddiensten in het weekend hebben elk een eigen saldo, net als de nachtdiensten. Wie in het vorige kwartaal minder weekenddagdiensten of weekendavonden deed dan eerlijk, krijgt er nu meer, en wie er meer deed, minder. Dat staat bij "Dienstpercentage en saldo" in woorden, bijvoorbeeld "2 dagdiensten extra" of "1 weekendavonddienst minder". Een tekort aan dagdiensten kun je dus niet meer goedmaken met avonden. Voor het eerste kwartaal na deze versie is er nog geen doel van het vorige kwartaal, dus dan is dit saldo nul. De geschiedenis van vóór de app telt de kolommen met dagdiensten en avonden weekend wel mee, het sjabloon blijft gelijk. De AIOS-solver krijgt de saldo's mee en zet ze bij het eerlijke aantal. Een oudere solver-container negeert ze.

**Vanaf versie 0.107.0:** de nachtdiensten tellen mee in het saldo. Wie in het vorige kwartaal minder nachtdiensten deed dan eerlijk, krijgt er nu meer, en wie er meer deed, minder. Dat staat bij "Dienstpercentage en saldo" in woorden, bijvoorbeeld "1 nachtdienst extra". Voor het eerste kwartaal na deze versie is er nog geen nachtdoel van het vorige kwartaal, dus dan is het nachtsaldo nul. De geschiedenis van vóór de app telt de nachten wel mee. De AIOS-solver krijgt het nachtsaldo mee en zet het bij het eerlijke aantal nachten. Een oudere solver-container negeert het.

**Vanaf versie 0.106.0:** "Ongedaan maken" geldt alleen in het directe moment. De server weigert het na twee minuten, ook voor wie het zelf aanroept. De knop is weg na verversen, na uitloggen en na twee minuten, en verschijnt alleen na een wijziging op die pagina. Dat geldt voor de roosterwijzigingen, de ledenlijst en de AIOS. Ook is de scheiding tussen achterwacht en AIOS aangescherpt na een audit. De mailinstellingen van de achterwacht zijn niet meer te lezen door de AIOS-planner. Een persoon hoort bij de dienst waarin die iets heeft, ook na verwijdering uit alle pools. Een deelnemer ziet niets van de periode van de andere dienst. De prullenbak ruimt per dienst op, de uurlijkse taken falen los van elkaar, en de achterwacht-herinneringen en "Link kwijt?" raken nooit een AIOS-periode.

**Vanaf versie 0.105.0:** elke verzendlijst heeft een veld `dienst` (`ACHTERWACHT` of `AIOS`). Eén Power Automate-stroom kan daarmee beide diensten bedienen: hij leest op basis van dat veld het Excel-bestand van de juiste dienst, elk bestand op een eigen plek met een eigen tabel `Adressen`, en let op één postvak. Een stroom die alleen voor de achterwacht is gebouwd, werkt ongewijzigd door.

**Vanaf versie 0.104.0:** op de AIOS-periodepagina staan rooster maken, publiceren, definitief maken en publicatie intrekken nu bovenaan in één kaart met de status, zoals bij de achterwacht. De vragen over de blokken rond de feestdagen staan eronder in een eigen sectie. Is een periode gesloten, dan kunnen deelnemers ook geen deeltijddagen of afwezigheid meer toevoegen of wijzigen, bij de achterwacht en bij de AIOS. Eerder kon dat nog wel, terwijl voorkeuren en bevestigen al dicht waren. In Dienstpercentage en saldo heet de kolom "Liever niet" nu "Ingedeeld op liever niet dagen".

**Vanaf versie 0.103.0:** de AIOS-solver verdeelt de diensten eerlijker per soort, in de volgorde die de planner koos: nachtdiensten, dagdiensten, avonddiensten in het weekend, avonddiensten doordeweeks en uitloopdiensten. In een meting met 20 AIOS liep het aantal nachtdiensten eerst uiteen van 0 tot 8 en nu van 3 tot 6. Uitloopdiensten compenseren een gemiste nachtdienst minder snel. De achterwacht verandert niet.

**Vanaf versie 0.102.0:**

- *Ruilen alleen bij een definitief rooster* (achterwacht en AIOS). Bij een voorlopig
  rooster staat op de pagina van de deelnemer waarom, met het contactadres van de
  planner. Open verzoeken op een voorlopig rooster zijn bij deze update ingetrokken.
- *Ingetrokken in plaats van vervallen:* wat niet meer kan, is nu ingetrokken. Dat
  geldt ook voor het verzoek van een derde als iemand anders de dienst al geruild
  heeft (bij de achterwacht stond dat als afgewezen). Wijzigt de planner een
  dienst met de hand of trekt hij de publicatie in, dan krijgen de aanvrager en de
  collega een mail dat het verzoek is ingetrokken.
- *Herinneringen:* een verzoek dat na 6 tot 7 dagen nog openstaat, krijgt om 09:00
  vanzelf een herinnering. Bij elk openstaand verzoek staat ook een knop *Herinnering
  sturen*, voor de aanvrager en voor de planner. Die vraagt eerst een bevestiging en
  toont wanneer de vorige herinnering ging. Niet vaker dan eens per 24 uur. De
  aanvrager krijgt een bericht dat er een herinnering is gestuurd.
- *Twee overzichten:* de deelnemer ziet *Jouw ruilverzoeken* en *Ontvangen ruilverzoeken*,
  elk met een keuzelijst op status en het aantal erachter. De planner ziet dezelfde tabel
  bij de AIOS als bij de achterwacht, met *Gelezen* en de laatste herinnering.
- *Gelezen:* bij de achterwacht bleef een verzoek op *Nog niet gelezen* staan, ook als
  de collega al had geantwoord. Dat is opgelost. De AIOS krijgen dezelfde kolom.
- *Mail bij een gelukte ruil:* de aanvrager en de collega krijgen allebei een
  bevestiging. Het Roosterbureau krijgt één mail, met de twee collega's en de planner
  in de CC (de stroom zoekt die op).
- *Wachtrij voor de AIOS:* ruilmails van de AIOS die niet weg kunnen, wachten en gaan
  later, zoals bij de achterwacht. De beheerder ziet bij Mailinstellingen wat er wacht.
- *Mailinstellingen per dienst:* het Gmail-account blijft voor beide samen. Per dienst
  staan er het adres van de stroom, het contactadres van de planner en de wachtrij.

**Vanaf versie 0.101.0:**
- *Dienstrooster:* de secties *Per week*, *Handmatige correctie gegenereerde
  rooster*, *Diensten (toelichting)* en *Ruilen* van de AIOS-pagina zijn één
  sectie geworden, onderaan de pagina, net als bij de achterwacht. De naam zegt
  tussen haakjes hoe het rooster staat: *nog niet gegenereerd*, *automatisch
  ingevuld*, *handmatig aangepast* (zodra je na het maken een dienst met de hand
  hebt gegeven of leeggemaakt) of *gepubliceerd*. Bovenin staat de tabel van de
  diensten als legenda. Daaronder vier tabbladen: *Lijst* (alle diensten met wie
  ze doet), *Kalender* (de weken, met het ingevulde rooster zodra dat er is),
  *Dienstdoende* (per AIOS het aantal nachten, avonden, dagdiensten en
  uitloopdiensten met een balkje; vanaf 0.903.0 met het eerlijke aantal erachter) en *Ruilverzoeken* (leeg tot het rooster
  gepubliceerd is). Wijzigen met de hand kan in de lijst en in de kalender.
- *Dienstpercentage en saldo:* de tabel *Per AIOS* heet nu zo.
- *Volgorde:* *Geschiedenis van vóór de app* is de eerste sectie van de
  periodepagina. *Dienstrooster* is de laatste.

**Vanaf versie 0.100.0:**
- *Twee diensten op één dag bij het met de hand aanpassen:* kies je voor een dienst
  een AIOS die die dag al een andere dienst heeft, bijvoorbeeld een nachtdienst
  voor wie al een avonddienst doet, dan staat bij die AIOS een eigen waarschuwing
  die de andere dienst en de dag noemt. Kies je die AIOS, dan vraagt het scherm
  nog eens of het echt de bedoeling is, met een eigen knop om te bevestigen.
  Het blijft een waarschuwing, geen blokkade. De andere dienst blijft staan.
- *Toelichting bij het kiezen:* in dat scherm staat de toelichting van de AIOS bij
  een geblokkeerde of liever-niet-dag nu ook nog eens in de vraag of je zeker
  weet dat je die AIOS kiest.

**Vanaf versie 0.99.0:**
- *Parttimedagen in het Voorkeurenoverzicht:* onder de verzoeken staan de regels
  *Parttime 1* en *Parttime 2* (meer als een AIOS er meer heeft) met de
  parttimedagen van de AIOS in dat kwartaal, bijvoorbeeld *maandag* of *dinsdag, even
  weken*. Zo blijft ook dit onderdeel van de back-up compleet. De import voegt ze
  toe bij een AIOS die er nog geen heeft. Heeft de AIOS al andere
  parttimedagen, dan meldt de import dat als probleem en haalt niets weg. Een
  bestand zonder die regels laat de parttimedagen zoals ze zijn. Afwezigheid
  staat nog niet in het bestand: alleen als *(afwezig)* in de cellen.

**Vanaf versie 0.98.0:**
- *Voorkeurenoverzicht:* bovenaan het Excel-bestand staan vijf regels met wat de AIOS
  verder vraagt: *4 avonden*, *4 nachten*, *twee dagdiensten*, *inwerken* en
  *onderbreking van de opleiding*. Het bestand is ook de back-up, dus die
  gegevens horen erin. De import van de beheerder leest die regels weer in. Een
  bestand zonder die regels (van voor deze versie) laat de verzoeken zoals ze zijn.

**Vanaf versie 0.97.0:**
- *Verzoeken van de AIOS:* het tekstvak *Algemene verzoeken* is weg, want de
  solver deed er niets mee. De keuzes bovenaan (4 avonden, 4 nachten, twee
  dagdiensten, inwerken en een onderbreking van de opleiding) worden nu
  meteen opgeslagen, net als de voorkeuren in de kalender. De knop *Verzoeken
  opslaan* bestaat niet meer. De kolom *Opmerking* is ook uit het Excel-bestand
  *Verzoeken per AIOS*. Wat AIOS eerder in dat veld schreven, wordt nergens
  meer getoond.
- *Kalender van de AIOS:* tussen de dagen staat een verticale lijn en rond
  een weekend een dubbele lijn.
- *Mailinstellingen:* de beheerder opent ze ook op het overzicht van de
  periodes, naast *Accounts beheren*. Daar hoef je geen periode voor te
  openen.

**Vanaf versie 0.96.0:**
- *Verwijderde periode:* een persoonlijke link naar een periode in de prullenbak
  toont de melding dat de periode is verwijderd, met een verwijzing naar de
  startpagina om een nieuwe link aan te vragen bij "Link kwijt?". Dat geldt voor
  de achterwacht en de AIOS. Een planner of beheerder die zo'n periode opent,
  ziet dezelfde melding met een verwijzing naar de Prullenbak om hem terug te
  zetten.

**Vanaf versie 0.95.0:**
- *Factoren per periode:* de deelnamefactor (bij de AIOS de fte) wordt vastgelegd
  zodra het rooster van een periode gemaakt wordt. De publicatiecontrole, de
  overloop en het dienstpercentage tellen daarna met die waarde, ook als de
  parttimedagen later veranderen. Het ene kwartaal kan 1,0 zijn en het volgende
  0,8: het dienstpercentage over meerdere kwartalen telt elk kwartaal met zijn
  eigen fte. Maak je het rooster opnieuw, dan geldt de factor van dat moment.
  Verwijder je het rooster, dan volgt de factor weer de parttimedagen.
- *Toelichting:* alleen de beheerder krijgt de toelichtingen in het
  voorkeurenoverzicht (de back-up), bij elke keuze van die dag. Het overzicht
  van de AIOS-planner heeft ze niet. De planner ziet de toelichting alleen bij
  het met de hand aanpassen of aanvullen van het rooster, en de AIOS leest dat
  ook zo. De import leest de toelichting ook achter een voorkeur.
  Importeer daarom het bestand van de beheerder (de back-up): in een bestand
  zonder tekst achter een keuze gaat de toelichting van die dag weg.
- *Voorlopig en definitief:* de statusbalk van de AIOS zegt *Voorlopig
  gepubliceerd* of *Definitief*. De Excel voor het roosterbureau (*Rooster per
  dag*) bestaat pas bij een definitief rooster, en het
  roosterbureau krijgt alleen een bericht over een ruil in een definitief
  rooster. Bij een voorlopig rooster krijgt alleen de planner dat bericht.

**Vanaf versie 0.94.0** is alles van 0.90.0 tot en met 0.93.0 nagelopen en
bijgewerkt waar dat nodig bleek.
- *Parttimedagen:* een tweede parttimedag op dezelfde dag en week wordt
  geweigerd (zoals bij de AIOS al zo was), want de deelnamefactor telt elke
  dag eenmaal. Wat er al dubbel stond telt ook eenmaal. Een parttimedag op
  zaterdag of zondag telt niet mee voor de factor. Bij een lidmaatschap voor
  een deel van de periode telt de factor over de dagen van dat
  lidmaatschap.
- *Personeel beheren:* de lijst zegt voor welke periode de factor geldt. In
  de wizard hoort de factor bij de periode waar je mee bezig bent. Bij de AIOS
  telt de uitnodiging van het kwartaal ook als dat kwartaal al gepubliceerd
  is.
- *AIOS, lege diensten:* de lijst *Nog leeg* komt uit het rooster zelf. Een
  dienst die je met de hand leegmaakt staat er direct bij. Een dienst die er
  niet meer is, staat er niet meer in.
- *AIOS, status:* de melding dat eerst het rooster verwijderd moet worden
  verdwijnt zodra de status verandert. *Terug naar open* wordt geweigerd
  terwijl er een rooster gemaakt wordt. Na *Rooster verwijderen* is ook de
  tweede nacht van oudjaar weg.
- *AIOS, toelichting en import:* het voorkeurenoverzicht zet de toelichting
  alleen bij geblokkeerd of liever niet, zodat het bestand ongewijzigd weer
  ingelezen kan worden. Een oude toelichting komt niet terug bij een nieuwe
  markering. De import wordt geweigerd terwijl er een rooster gemaakt wordt.
  De AIOS leest nu dat de planner de toelichting ook in het
  voorkeurenoverzicht ziet.

**Vanaf versie 0.93.0** typt de planner geen deelnamefactor meer in, bij de
achterwacht niet en bij de AIOS niet. De factor volgt uit de parttimedagen
die de medewerker zelf opgeeft bij *Deeltijd*: een dag per week vrij is 0,8
(80%), een dag om de week 0,9, nooit onder 0,2. Een patroon dat maar een deel
van de periode geldt, telt naar verhouding. Bij *Personeel beheren* staat in
de kolom *Deelnamefactor* eerst *nog onbekend*. Zodra de medewerker de
voorkeuren voor de periode heeft ingediend, staat er de factor (*Voltijd* of
een percentage). De solver gebruikt dezelfde afgeleide waarde, ook als de
medewerker nog niet heeft ingediend (zonder parttimedagen is dat 1,0).
De waarde die vroeger bij een lid is ingetypt, wordt niet meer gebruikt.
Had een parttimer die waarde maar geen parttimedagen bij *Deeltijd*, dan telt
die vanaf nu als voltijd tot de parttimedagen zijn ingevuld.

**Vanaf versie 0.92.0** heeft de pagina van een AIOS-periode een sectie
*Exporteren & communicatie*, op dezelfde plek en met dezelfde knoppen als bij
de achterwacht: *Uitnodigingen en herinneringen* (een venster met
uitnodigingen versturen, herinneringen versturen aan iedereen of per AIOS,
de persoonlijke links als Excel en de wijzigingsgeschiedenis als Excel),
*Deadlineherinnering versturen*, *Mailinstellingen* (alleen de beheerder),
*Statusrapport downloaden*, *Voorkeurenoverzicht downloaden (Excel)* en het
rooster als Excel. De knoppen voor uitnodigingen, herinneringen, links en de
mail staan dus niet meer bij *Voorkeuren van de AIOS*. Alleen de beheerder
heeft er ook *Voorkeuren importeren*: het ingevulde voorkeurenoverzicht
wordt teruggelezen, met de toelichting per dag. *Controleren* verandert niets
en laat zien wat er zou veranderen. Dat kan zolang het rooster nog niet
gemaakt is.

**Vanaf versie 0.91.0** kan een AIOS bij een dag die ze op geblokkeerd of
liever niet zetten een toelichting geven. Die is niet verplicht en hoogstens
120 tekens. Alleen de planner van de AIOS ziet de toelichting: bij het met
de hand aanpassen van het rooster, bij elke AIOS die de dienst kan krijgen,
en in het voorkeurenoverzicht (Excel) achter de keuze, bijvoorbeeld
*geblokkeerd: ziek kind*. De toelichting staat nooit in een ruilverzoek en
niet op het scherm van een andere AIOS. Dit vraagt een databasewijziging
(migratie 0031), die bij het opstarten vanzelf gebeurt.

**Vanaf versie 0.90.0** staat bovenaan de pagina van een AIOS-periode de
status, met de knoppen *Periode sluiten* en *Terug naar open*, zoals bij de
achterwacht. Terug naar open kan alleen vanuit gesloten. Is het rooster al
gemaakt, dan zegt de pagina dat je eerst het rooster moet verwijderen
(bij *Rooster*), en bij een gepubliceerd rooster ook dat je eerst de
publicatie intrekt. Wat de app na het maken van het rooster meldt over de
diensten die leeg bleven, blijft nu bewaard: je ziet het ook na verversen of
opnieuw inloggen. Een dienst die je met de hand invult, verdwijnt uit de
lijst *Nog leeg*. De sectie *Diensten* heet nu *Diensten (toelichting)* en
*Het rooster per week* heet *Handmatige correctie gegenereerde rooster*.
Dit vraagt een databasewijziging (migratie 0030), die bij het opstarten
vanzelf gebeurt.

**Vanaf versie 0.87.1** zegt de app bij het maken van het rooster van de
AIOS wat er misging. *De solver van de AIOS is niet bereikbaar* betekent
dat er niets antwoordt op het adres van de solver: de container
`aios-solver` draait niet, of staat niet in je `docker-compose.yml`.
Controleer met `docker compose ps` dat hij draait. Neem anders het
nieuwe `docker-compose.yml` over en draai `docker compose pull` en
`docker compose up -d`. *De solver van de AIOS stopte tijdens het maken*
betekent dat de verbinding wegviel terwijl hij rekende, bijvoorbeeld omdat
de container geen geheugen meer had. Kijk met
`docker compose logs aios-solver --tail 50` en zet zo nodig meer geheugen
bij `AIOS_SOLVER_MEM_LIMIT` in `.env`. Staat er een *foutcode*, dan zit de
fout in de app zelf. Zoek die code op met
`docker compose logs web | grep <foutcode>`.

**Vanaf versie 0.87.0** stelt alleen de beheerder de mail in, bij de
achterwacht net als bij de AIOS. Een planner ziet onder *Exporteren &
communicatie* geen knop *Mailinstellingen* meer, maar wel hoe de mail
ervoor staat. Zolang de mail niet is ingesteld, staan alle knoppen die iets
versturen zichtbaar uit, met de reden erbij. Bij de AIOS zijn dat
*Uitnodigingen versturen* en *Herinnering versturen*. Bij de achterwacht
zijn dat *Herinnering sturen* per persoon en aan iedereen,
*Deadlineherinnering versturen* en de keuzes om uitnodigingen of
herinneringen te versturen. Downloaden kan wel. Bij de AIOS kun je de
persoonlijke links dan zelf rondsturen met *Links downloaden*.

Terug naar een eerdere versie gaat op dezelfde manier: geef bij
*Vrijgeven (productie)* het oudere versienummer op. Of zet
`ROOSTER_VERSION=0.2.3` in `.env` om de server op één versie vast te zetten.
Maak vóór elke overstap een back-up en bewaar die apart: een oudere versie
weigert een back-up die een nieuwere versie maakte. De stappen, ook voor het
terugzetten van zo'n nieuwere back-up op de server, staan in
`docs/installatie-it.md` onder *Terug naar een eerdere versie*.

##### Op poort 443 met een eigen naam

De app luistert standaard op poort 443. Op een server met een eigen
DNS-naam, bijvoorbeeld `https://rooster.voorbeeld.nl`, is dus niets in
`.env` nodig, behalve dat je `BASE_URL` leeg laat. Het bestand
`docker-compose.yml` is de hele installatie: ook de Caddyfile zit erin en er
hoeft niets naast te staan.

Bezet de NAS poort 443 zelf (een Synology doet dat vaak voor DSM), zet dan
in `.env`:

```bash
APP_PORT=8010
```

Het adres wordt dan `https://<nas>:8010`.

De app bepaalt zelf zijn adres: uit de naam
waarmee de planner de app opent. Caddy maakt een certificaat voor elke naam
waarmee de server wordt aangesproken. Een nieuwe naam vraagt dus geen
aanpassing in `.env` of `docker-compose.yml`. Na een naamswijziging gebruiken
automatische herinneringen en ruilmails het nieuwe adres zodra de planner
via die naam iets verstuurt (uitnodigingen, een herinnering). Links in mails
die al verstuurd zijn, bevatten de oude naam. Laat die oude naam daarom nog
een tijd naar de server wijzen.

Ook `http://rooster.voorbeeld.nl` werkt zonder instelling: Caddy luistert
standaard op poort 80 en stuurt alles door naar https. Is poort 80 op de
server al bezet (op een NAS meestal), zet dan in `.env` een andere poort:

```bash
HTTP_PORT=8080
```

De doorverwijzing werkt dan alleen voor wie `http://<server>:8080` intikt.

Staat er een andere reverse proxy van de organisatie voor, dan moet die de
oorspronkelijke naam (de `Host`-header) ongewijzigd doorgeven. Anders kent
de app zijn eigen adres niet.

##### Draaien in een submap

De app kan onder een submap draaien, bijvoorbeeld
`https://<nas>/achterwacht` in plaats van een adres met poortnummer. Handig als
het adres al door een andere website wordt gebruikt.

- De submap wordt bij het bouwen vastgelegd. Bij **Bouwen (test)** vul je
  hem in bij *basispad*, bijvoorbeeld `/achterwacht`. Standaard is het leeg:
  geen submap.
- Zet in `.env` op de server:
  ```bash
  BASE_PATH=/achterwacht
  BASE_URL=https://<nas>/achterwacht
  ```
  `BASE_PATH` gebruikt Caddy om `https://<nas>/` door te sturen naar de
  submap (en is nodig als je zelf bouwt met `--build`). `BASE_URL` zorgt
  dat de links in mails de submap bevatten.
- **Ongedaan maken:** bouw opnieuw met een leeg *basispad*, haal
  `BASE_PATH` weg uit `.env` en zet `BASE_URL` terug op het adres zonder
  submap. Links in mails die al verstuurd zijn, bevatten nog de submap en
  werken dan niet meer; stuur zo nodig de uitnodigingen opnieuw.
- De poort staat hier los van: 443 werkt alleen als de NAS die poort zelf
  niet al gebruikt (een Synology doet dat vaak voor DSM). Zet anders
  `APP_PORT=8010` in `.env`.

Komt de app later achter de webserver van een andere site, onder een
submap van diens adres, dan moet die server alles onder de submap
ongewijzigd doorsturen naar de NAS, met het IP-adres van de bezoeker erbij.
Let op: de app deelt dan het adres met die andere site, en een zwakke plek
daar raakt ook Dienstrooster. Een eigen (sub)domein is veiliger.

##### Een aparte testinstallatie

Zet op dezelfde NAS een tweede kopie van de app in een eigen map, met in
`.env`:

```bash
ROOSTER_VERSION=test
APP_PORT=8011
DATA_DIR=./data
MAIL_UITGESCHAKELD=true
```

Een eigen map betekent eigen containers, een eigen database en een eigen
poort (hier https://<nas>:8011). Productie blijft onaangeroerd. Bijwerken
gaat met dezelfde twee commando's in die map.

Open de testinstallatie in de browser via een ander adres dan productie,
bijvoorbeeld de naam van de NAS voor test en het IP-adres voor productie.
Browsers houden cookies per adres bij, maar niet per poort: met hetzelfde
adres zouden beide installaties elkaars inlogcookie overschrijven, en met
een gekopieerde datamap zou een sessie van productie ook op test gelden.

`MAIL_UITGESCHAKELD=true` zorgt dat de testinstallatie nooit mail
verstuurt, wat er ook bij Mailinstellingen staat. Bovenaan de periodepagina
staat dan een melding dat versturen uit staat. Dat is belangrijk als je test
met echte gegevens: kopieer je de map `data` van productie naar de testmap,
dan gaan de mailinstellingen mee. Zonder deze regel zou de testinstallatie
echte uitnodigingen, herinneringen en ruilmails naar echte deelnemers
sturen, de automatische herinneringen al binnen een minuut na het starten.

Zelf bouwen vanuit de broncode kan nog steeds, met
`docker compose up -d --build`.

#### TLS-certificaat vertrouwen (de browserwaarschuwing oplossen)

Caddy geeft zelf certificaten uit vanuit een eigen, interne CA
(`pki { ca internal ... }` in de Caddyfile die in `docker-compose.yml` zit) - bewust, want deze installatie
heeft geen vaste domeinnaam en is alleen bedoeld voor het interne
netwerk (alleen `caddy` publiceert een poort, zie `docker-compose.yml`).
Browsers kennen die CA nog niet, vandaar de "niet veilig"-waarschuwing.
Er is niets mis met de verbinding zelf - alleen het vertrouwen ontbreekt.

**Optie 1 - het interne CA-certificaat vertrouwen (past bij dit ontwerp).**
Geen domeinnaam of internetverbinding nodig. Eenmalig per apparaat dat de
app gaat gebruiken:

1. Haal het root-certificaat uit de `caddy_data`-volume:
   ```bash
   docker compose exec caddy cat /data/caddy/pki/authorities/local/root.crt > dienstrooster-ca.crt
   ```
2. Installeer dat bestand als vertrouwde basis-CA:
   - **Windows:** dubbelklik → "Certificaat installeren" → "Lokale
     computer" → "Alle certificaten in het volgende archief opslaan" →
     "Vertrouwde basiscertificeringsinstanties"
   - **macOS:** open in Sleutelhangertoegang → sleep naar de
     "Systeem"-sleutelhanger → dubbelklik → "Vertrouwen" → "Altijd
     vertrouwen"
   - **Android:** Instellingen → Beveiliging → Certificaat installeren →
     CA-certificaat
   - **iOS:** installeer het bestand als configuratieprofiel (Instellingen
     → Algemeen → VPN en apparaatbeheer), zet daarna Instellingen →
     Algemeen → Info → Certificaatvertrouwensinstellingen aan voor dit
     certificaat
   - **Linux:** kopieer naar `/usr/local/share/ca-certificates/`, dan
     `sudo update-ca-certificates`

Let op een paar dingen:
- Dit moet op **elk** apparaat (pc, laptop, telefoon) dat de app gaat
  gebruiken, eenmalig gebeuren - elk besturingssysteem houdt zijn eigen
  lijst met vertrouwde CA's bij.
- **Firefox is een uitzondering** op elk platform: die gebruikt niet de
  CA-lijst van het besturingssysteem maar een eigen lijst, dus daar moet
  het certificaat apart geïmporteerd worden (Instellingen → Privacy &
  Beveiliging → Certificaten → Certificaten bekijken → Autoriteiten →
  Importeren).
- De CA blijft hetzelfde zolang de `caddy_data`-volume blijft bestaan
  (dus ook na een herstart van de server) - dit is dus eenmalig per
  apparaat, niet iets dat bij elke herstart opnieuw moet.
- Bij 20-40 medewerkers is het meestal efficiënter om dit certificaat
  centraal uit te rollen via de IT-afdeling (Group Policy/Active
  Directory voor Windows, of een MDM-oplossing zoals Intune/Jamf voor
  telefoons) dan om het per apparaat handmatig te doen.

**Optie 2 - een echt, publiek vertrouwd certificaat (Let's Encrypt).**
Alleen mogelijk met een eigen domeinnaam die vanaf het publieke internet
bereikbaar is op poort 80/443 - wat haaks staat op het huidige
"alleen intern netwerk"-ontwerp. Vervang in dat geval in `docker-compose.yml`, in het stuk Caddyfile van de
service `caddy`, de regel `https://:{$$APP_PORT:443}` door `https://jouw-domein.voorbeeld.nl`
en verwijder het blok `tls internal { on_demand }`; Caddy vraagt dan zelf
automatisch een Let's Encrypt-certificaat aan en vernieuwt dat ook zelf.
Voordeel: geen enkel apparaat hoeft dan nog iets te installeren.

**Optie 3 (een server met een eigen naam binnen het netwerk van de
organisatie): het certificaat van de organisatie.** Zie
`docs/installatie-it.md`. Die handleiding voor de IT-afdeling zit ook in de
image, zodat een installatie niets van GitHub nodig heeft behalve de image.

#### Productie

1. `docker compose up` op eigen hardware (geen cloud/Kubernetes vereist).
   Naast `docker-compose.yml` is verder niets nodig. Op een Synology maak je
   eerst de mappen `certs` en `data` aan (`mkdir certs data`): daar maakt
   Docker ze niet zelf. Bij een nieuwe versie haalt `docker compose pull` de
   app op. Zegt de README bij die versie dat `docker-compose.yml` veranderd
   is, vervang dan ook dat bestand.
2. **Een schone start:** dat is de standaard (`SEED_ON_START=planner`).
   De app maakt het beheerdersaccount `admin`, de pool, de soorten
   diensten en de berichtteksten aan, zonder deelnemers en zonder periode. Bij de eerste keer
   inloggen kies je een eigen wachtwoord. Planners maak je aan bij
   *Accounts beheren*. Deelnemers voeg je toe met hun naam en e-mailadres bij
   *Personeel beheren*.
3. **Back-ups:** de app maakt elke dag zelf een kopie van de database in
   `data/backups/database/` (`rooster-JJJJ-MM-DD.db`) en bewaart de laatste
   14. Zo'n kopie is compleet, ook terwijl de app draait. Kopieer
   `rooster.db` niet zelf terwijl de app draait: de laatste wijzigingen
   kunnen dan nog in `rooster.db-wal` staan. Neem de map
   `data/backups/database/` mee in de back-up van de NAS zelf (bijvoorbeeld
   Hyper Backup), zodat er ook een kopie buiten de NAS is. Sinds 2.25.2 kan
   alleen root nog in `data/`: kijk na de update of die back-up de map nog
   meeneemt.
   **Bewaar ook de sleutel.** Het Gmail-app-wachtwoord staat versleuteld in
   de database. De sleutel
   daarvoor staat in `data/.session_secret` (of in `SESSION_SECRET` in
   `.env`, als je die zelf hebt ingesteld). Dat bestand zit niet in de
   dagelijkse kopie. Omdat de naam met een punt begint, is het in
   bestandsbeheer vaak verborgen en slaat een back-up het soms over. Bewaar
   een kopie op een veilige plek, niet in dezelfde map als de back-ups:
   wie de database en de sleutel samen heeft, kan het app-wachtwoord
   ontsleutelen. Zonder de sleutel werkt een teruggezette database wel,
   maar moet iedereen opnieuw inloggen en moet het app-wachtwoord opnieuw in
   Mailinstellingen.
   **Back-up buiten de server (vanaf 0.900.0).** De kopie in `data/` gaat
   verloren als de server verloren gaat. Daarom stuurt de app elke nacht
   ook een versleutelde kopie per mail naar een adres dat de beheerder
   kiest, als er iets veranderd is (en minstens één keer per week). Een
   stroom in Power Automate zet die in OneDrive en bewaart de laatste 90.
   Instellen doet de beheerder in de app bij *Back-up*, achter de knop
   *Account en beheer* op de lijst met periodes: het adres en een **back-upwachtwoord**. Zonder dat wachtwoord
   kan niemand de back-ups openen, ook de beheerder niet: bewaar het apart,
   bijvoorbeeld in de kluis van de afdeling. Het bestand (`.drbackup`) is
   versleuteld met AES-256; Gmail, Outlook en OneDrive kunnen het niet
   lezen. De stromen staan in
   [docs/back-up-power-automate.md](docs/back-up-power-automate.md).
4. **Terugzetten in de app:** de beheerder kiest bij *Back-up* een
   `.drbackup`-bestand, vult het back-upwachtwoord in en typt
   `TERUGZETTEN`. De app draait gewoon door. Hij controleert eerst of het
   bestand heel is, van Dienstrooster is en een beheerder heeft die kan
   inloggen. Daarna bewaart hij de huidige database als
   `data/backups/database/voor-terugzetten-....db` en zet hij de back-up
   terug. Die kopie verdwijnt na 30 dagen vanzelf. Alles wat sinds de back-up is veranderd, is dan weg, voor de
   achterwacht en de AIOS samen. Een back-up van een nieuwere versie van de
   app weigert hij: werk de app dan eerst bij.
   **Wat dicht was, blijft dicht (vanaf 2.27.0).** Wachtwoorden, uitgeschakelde of
   verwijderde accounts en ingetrokken links blijven zoals ze op het moment van
   terugzetten zijn. Iedereen moet daarna opnieuw inloggen, behalve de beheerder
   die de back-up terugzet. Een link die na de back-up verstuurd is, staat niet in
   de back-up en werkt dan niet meer. De link van daarvoor werkt weer. Op een
   nieuwe server gelden de accounts en wachtwoorden uit de back-up.
   **Terugzetten zonder de app** (de app start niet meer, of een nieuwe
   server): open de back-up met
   `npx tsx scripts/back-up-openen.ts <bestand.drbackup> <uit.db>` (vraagt
   het back-upwachtwoord), of zet een dagelijkse kopie uit
   `data/backups/database/` terug. Dan `docker compose down`, verwijder
   `data/rooster.db`, `data/rooster.db-wal` en `data/rooster.db-shm`,
   kopieer de database naar `data/rooster.db` en start weer met
   `docker compose up -d`. Let op: op deze manier komen ook de wachtwoorden,
   accounts en links van toen terug. Trek daarna opnieuw in wat je sinds de
   back-up had ingetrokken, schakel accounts opnieuw uit en wijzig wachtwoorden
   die gelekt waren. Op een nieuwe server zet je eerst ook
   `data/.session_secret` terug; zonder die sleutel vul je het
   Gmail-app-wachtwoord en het back-upwachtwoord opnieuw in.
   Probeer het terugzetten één keer uit voordat de installatie echt in
   gebruik gaat.
5. **Grenzen:** elke solver mag hooguit 2 GB geheugen gebruiken, de app 1 GB
   (`SOLVER_MEM_LIMIT`, `AIOS_SOLVER_MEM_LIMIT`, `WEB_MEM_LIMIT` in `.env`). Logbestanden van elke
   container blijven onder de 30 MB.

### E-mail versturen (Gmail en Power Automate)

Uitnodigingen, herinneringen (ook de automatische) en meldingen over
ruilverzoeken gaan als één versleutelde verzendlijst via Gmail naar een
gedeelde mailbox. Een Power Automate-stroom ontsleutelt hem en mailt elke
persoon. Hoe je Gmail, de sleutel en de stroom instelt, staat stap voor stap in
[docs/stroom-met-namen.md](docs/stroom-met-namen.md).

### Beveiliging

- **Geen inloggegevens in de repository** (`.env` staat in `.gitignore`)
- **Startwachtwoord:** het wachtwoord dat de seed voor `admin` instelt,
  staat openbaar in deze repository. Wie ermee inlogt, moet eerst een eigen
  wachtwoord kiezen en kan daarvoor niets anders.
- **Wachtwoord vergeten:** voor planners is er bewust geen "wachtwoord
  vergeten" op de inlogpagina. De app kent hun e-mailadres niet. Voor de
  beheerder is er een noodweg: vul op de startpagina bij *Link kwijt* het
  Gmail-adres van de Mailinstellingen in. De app mailt dan dat account een
  link om een nieuw wachtwoord te kiezen voor elke beheerder. De link werkt
  30 minuten en één keer. Wie het adres niet kent of de mail niet kan
  lezen, kan niets bereiken: het antwoord op de pagina is voor elk adres
  hetzelfde. Zonder ingestelde mail werkt dit niet. Wie bij de NAS kan, zet
  een nieuw wachtwoord met
  `docker compose exec -u node web npx tsx scripts/reset-password.ts <codenaam>`.
  Het script vraagt het nieuwe wachtwoord twee keer, zonder het te tonen.
  Daarvoor gelden dezelfde regels als in de app. Het account wordt overal
  uitgelogd en de wijziging staat in de wijzigingsgeschiedenis.
  Is er een beheerder, dan kan die dit ook in de app doen (zie hieronder).
- **Beheerder:** een beheerder kan alles wat een planner kan en beheert
  daarnaast de accounts, bij *Accounts beheren* achter de knop *Account en
  beheer* op de lijst met periodes:
  een planner of beheerder toevoegen, iemand een tijdelijk wachtwoord geven,
  een account uitschakelen of de rol wijzigen. Bij een nieuw account kies je ook de dienst: Achterwacht of
  AIOS.
  Een account dat nog niets heeft gewijzigd, kun je ook verwijderen (vanaf 1.10.0). Dat is bedoeld voor
  een account dat per ongeluk of om iets uit te proberen is gemaakt. De codenaam komt daarna weer vrij.
  Heeft het account iets in een rooster of in de instellingen gewijzigd, dan staat er geen *Verwijderen*.
  Zo'n account schakel je uit, zodat in de geschiedenis blijft staan wie wat heeft gedaan.
  Een uitgeschakeld account staat niet meer in de lijst (vanaf 1.11.0). Vink *Toon uitgeschakelde accounts*
  aan om het weer te zien, bijvoorbeeld om het in te schakelen. Het vinkje staat er alleen als er
  uitgeschakelde accounts zijn. Het getal erachter zegt hoeveel.
  Een planner ziet alleen de pools, periodes, roosters en voorkeuren van de
  eigen dienst. De planner van de achterwacht en die van de AIOS zien dus
  niets van elkaar. De beheerder ziet beide diensten. Een deelnemer hoort
  bij één dienst: iemand van de achterwacht kan niet ook in de pool van de
  AIOS. De mailinstellingen gelden voor beide diensten samen. Alleen de
  beheerder kan ze wijzigen, een planner ziet ze alleen. Een tijdelijk wachtwoord moet bij de eerste keer inloggen worden
  vervangen, en de sessies van dat account worden beëindigd. Je eigen
  account beheer je met *Wachtwoord wijzigen*, achter de knop *Account*.
  Een nieuwe installatie begint met één account: de beheerder `admin`, met
  het startwachtwoord. Log meteen na de eerste start in en kies een eigen
  wachtwoord: tot dan kan iedereen die de inlogpagina bereikt het account
  claimen. Daarna maak je de planners aan, met een naam naar keuze. Een
  bestaande installatie houdt haar `planner` en krijgt `admin` erbij als
  er nog geen beheerder is. Dat gebeurt bij elke start, wat er ook bij
  `SEED_ON_START` staat. `planner` kun je daarna uitschakelen bij
  *Accounts beheren*. Zijn alle wachtwoorden vergeten, dan is er op de server
  `docker compose exec -u node web npx tsx scripts/reset-password.ts admin`,
  en met
  `docker compose exec -u node web npx tsx scripts/create-account.ts <codenaam>`
  maak je daar een nieuwe beheerder aan. Beide scripts vragen het
  wachtwoord twee keer, zonder het te tonen. Met `--planner` maakt
  create-account een planner, met `--beheerder` maakt het van een bestaande
  planner een beheerder.
- **`BASE_URL`** in `.env`: zet dit op het adres waarop deelnemers de app
  openen, bijvoorbeeld `https://192.168.1.10`. Dan wijzen alle links in
  mails daarheen.
- **Grenzen:** een verzoek mag hooguit 1 MB zijn (Caddy en de app zelf),
  tekst die een deelnemer typt hooguit 1000 tekens. Alleen een back-up die
  de beheerder terugzet mag groter zijn, tot 32 MB.
- **Alleen TLS** via Caddy (interne certificaten zijn acceptabel binnen een
  ziekenhuisnetwerk)
- **Persoonlijke links** met SHA256-hashing (alleen de hash staat in de
  database)
- **Audit-trail** van elke planner-/beheerdersactie
- **Namen:** de namen en e-mailadressen van deelnemers staan in de database en in
  de back-ups. Naar Gmail gaat alles versleuteld (`docs/stroom-met-namen.md`)

### Een collega die nog niet gestart is

Een nieuwe collega kan nog niet in de app en moet toch voorkeuren doorgeven. Dat
gaat met Excel, door de beheerder:

1. Zet de collega in *Personeel beheren* met *Geldig vanaf* op de eerste werkdag.
   Daarvóór staat ze als *Niet in dienst* en deelt de solver haar niet in.
2. Download bij *Downloads* het *Voorkeurenoverzicht
   downloaden (Excel)*. Stuur haar het bestand of haar kolom en laat haar per
   dienst *voorkeur*, *liever niet* of *geblokkeerd* invullen. Of vul de kolom
   zelf in op basis van een mail.
3. Lees het bestand in met *Voorkeuren importeren* (alleen de beheerder, zolang
   het rooster nog niet gemaakt is). Kies eerst *Controleren*, daarna *Toepassen*.

Let op: vakantie en vaste vrije dagen neemt de import niet over, die geef je op
als *geblokkeerd*. Haar deelnamefactor volgt uit wat een deelnemer zelf als
deeltijd opgeeft. Bij de verdeling *Gelijk* maakt dat niets uit, bij *Naar rato*
telt ze als voltijd. In *Status voorkeuren* blijft ze *niet begonnen* en staat ze
op de lijst voor herinneringen. Heeft ze nog geen werkmail, laat dan de beheerder
van de Power Automate-stroom weten dat haar herinneringen nergens heen kunnen.

### Een collega die niet de hele periode in dienst is

Wie een deel van de periode niet in dienst is, telt naar rato mee: alleen de
dagen waarop de collega lid is, tellen voor het streefbereik. Dat stel je in bij
*Personeel beheren*, als planner of als beheerder. Vakantie en andere
afwezigheid tellen niet zo mee: die blokkeren alleen dagen. Vanaf 2.9.0 kan
de collega het ook zelf opgeven met de soort *Niet in dienst* bij
*Afwezigheid opgeven*, zolang de periode voorkeuren aanneemt. Dat telt op
dezelfde manier. Je ziet het bij *Status voorkeuren* en kunt het daar
weghalen.

- **Aan het begin of aan het eind van de periode:** pas bij *Bewerken*
  *Geldig vanaf* of *Geldig tot* aan.
- **Midden in de periode:** knip het lidmaatschap in twee regels.
  1. Kies *Bewerken* bij de collega en zet *Geldig tot* op de laatste dag vóór
     de onderbreking.
  2. Voeg de collega opnieuw toe met hetzelfde e-mailadres en bevestig dat het om
     dezelfde persoon gaat. Zet *Geldig vanaf* op de eerste
     dag terug en *Geldig tot* op dezelfde einddatum als eerst. De app neemt
     dezelfde persoon terug en maakt geen nieuwe aan. Twee regels mogen, zolang
     ze niet overlappen.

  De collega staat daarna twee keer in de lijst, bijvoorbeeld één keer als
  *Actief* en één keer als *Begint later*. De app telt de dagen van beide regels
  samen. Bij *Dienstdoende* staat onder de naam bijvoorbeeld *naar rato 67%*.

Raakt de wijziging een periode met een rooster, dan vraagt de app eerst of je
door wilt gaan. Kies dan *Toch doorgaan*.

**Het rooster is al voorlopig rondgestuurd?** Maak dan geen nieuw rooster: dat
schuift de diensten van iedereen door elkaar en dan moet je opnieuw iets
rondsturen. Pas het huidige rooster met de hand aan:

1. Pas het lidmaatschap aan zoals hierboven.
2. Kijk bij *Dienstrooster*, tabblad *Dienstdoende*. Bij de collega staat in
   rood hoeveel diensten te veel. Daar zie je ook wie nog ruimte heeft.
3. Verplaats de diensten die te veel zijn met *Wijzigen* in het tabblad *Lijst*,
   eerst die op dagen dat de collega niet in dienst is. De app vraagt om een
   reden, bijvoorbeeld "niet de hele periode in dienst".
4. Stuur niets rond. Wie de eigen link opent, ziet het aangepaste rooster.
5. Maak het rooster later definitief zoals altijd. De mail van het definitieve
   rooster noemt per persoon wat er sinds het voorlopige rooster is veranderd:
   wat erbij is gekomen en wat is vervallen.

Wie er een dienst bij krijgt, hoort dat pas met die mail, tenzij die zelf in de
app kijkt. Duurt het nog even voordat het rooster definitief wordt, laat het die
collega's dan zelf weten.

### Teststrategie

Uit CLAUDE.md: "Eén regel = één test die bewijst dat hij niet gebroken kan
worden." Voorbeeld: de vensterregel (bij een venster van 2 weken minstens
14 dagen tussen twee diensten van dezelfde persoon) heeft een test die
bewijst dat de regel een overtreding tegenhoudt, niet slechts een voorbeeld
van correct gedrag. Mutatietests (`scripts/mutation-check.mjs`) breken elke
bewaakte regel met opzet en eisen dat een test het merkt.

Kritieke testgebieden:
1. Feestdagberekening (2024-2035, inclusief schrikkeljaren)
2. ISO-weekafronding en periodegrenzen
3. Capaciteitsformules
4. Authenticatie: tokenhashing, sessieversies
5. Harde solver-regels van de achterwacht: ABSOLUUT, vensterregel,
   streefbereik, geen dubbele week
6. Harde regels van de AIOS, gelijk in de solver, zijn controle en de app
   (`tests/fixtures/aios-regels.json`)
7. De scheiding tussen achterwacht en AIOS
8. Per route de toegangscontrole, het logboek en de prullenbak (sweeptests
   onder `app/`)

Draai met `npm run test` (unit/integratie), `python -m pytest -q` in elke
solvermap en `npm run test:e2e` (Playwright, met draaiende app, solvers en
database). Wat je wanneer draait, staat in `docs/teststrategie.md`.

## Bijdragen

1. Lees eerst CLAUDE.md
2. Volg de codeconventies (TypeScript strict, geen default exports behalve
   waar Next.js die vereist, Nederlandse gebruikerstekst, enz.)
3. Schrijf een test voor elke harde regel die je toevoegt
4. Gebruik betekenisvolle commitberichten
5. Leg ontwerpvragen die CLAUDE.md niet beantwoordt eerst voor

## Licentie

Copyright 2026 de auteurs van Dienstrooster.

Dienstrooster valt onder de European Union Public Licence, versie 1.2
(EUPL-1.2). De volledige tekst staat in `LICENSE`. Je mag de app gebruiken,
bestuderen, aanpassen en verspreiden. Verspreid je een aangepaste versie, of
bied je die aan als dienst via een netwerk, dan maak je de broncode van die
versie ook beschikbaar onder de EUPL. De licentie bestaat in alle officiële
talen van de Europese Unie, ook in het Nederlands, en elke taalversie is even
geldig.

## Meer informatie

Zie CLAUDE.md voor:
- Codestructuur en bestandsindeling
- Databaseconventies (tekenconventie, constraints, ledger-regels)
- UI-terminologie (Nederlandse vertalingen van interne termen)
- Bekende valkuilen en hoe ze te voorkomen

Handleidingen voor wie de app beheert of test:
- [docs/installatie-it.md](docs/installatie-it.md): installeren op een
  server, voor de IT-afdeling
- [docs/stroom-met-namen.md](docs/stroom-met-namen.md): e-mail via Gmail en
  Power Automate, en codenamen omzetten in namen
- [docs/back-up-power-automate.md](docs/back-up-power-automate.md): de
  back-up buiten de server
- [docs/teststrategie.md](docs/teststrategie.md): wat je wanneer test
- [docs/stappenplan-testen.md](docs/stappenplan-testen.md): zelf testen met
  een lijst om af te vinken
- [docs/aios-testdraaiboek.md](docs/aios-testdraaiboek.md): een kwartaal van
  de AIOS stap voor stap

Achtergrond voor wie aan de code werkt:
- [docs/aios-rooster.md](docs/aios-rooster.md): het ontwerp van het rooster
  voor de AIOS
- [docs/development/](docs/development/): per onderdeel waarom een regel
  bestaat en welk bestand wat doet (Engels)
