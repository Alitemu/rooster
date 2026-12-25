# Dienstrooster installeren op een server (voor de IT-afdeling)

Dit document is genoeg om Dienstrooster op een eigen server te zetten met het
certificaat van de organisatie. Er hoeft niets gebouwd te worden en er is geen
code nodig: alles komt als kant-en-klare images van GitHub. Dit document zit
ook in de image van de app, naast de twee bestanden die je nodig hebt.

## Wat er draait

Vier containers, beheerd met Docker Compose:

| Container | Taak | Poort |
|---|---|---|
| `caddy` | https, het certificaat | 443 en 80 (naar buiten) |
| `web` | de app en de database | alleen intern |
| `solver` | maakt het rooster van de achterwacht | alleen intern |
| `aios-solver` | maakt het rooster van de AIOS | alleen intern |

Alleen `caddy` is van buiten bereikbaar.

## Wat de server nodig heeft

- Linux met Docker en de Compose-plugin (`docker compose version`).
- Een processor van het type amd64 (Intel of AMD). Op ARM draaien de images niet.
- Minstens 6 GB geheugen vrij. De solvers gebruiken er tot 2 GB elk, de app 1 GB.
- Poort 80 en 443 vrij en een DNS-naam die naar de server wijst, bijvoorbeeld `rooster.voorbeeld.nl`.
- Uitgaand verkeer naar `ghcr.io` (de images) en naar Docker Hub (`caddy:2-alpine`). Wordt het versturen van uitnodigingen via Gmail gebruikt, dan ook naar `smtp.gmail.com` op poort 465. Voor de terugmelding van de mailstroom (vanaf 2.31.0) ook naar `imap.gmail.com` op poort 993. De twee solvers kunnen niet naar buiten (vanaf 2.28.0): die staan op een eigen netwerk zonder uitgang.
- Binnenkomend verkeer vanaf internet is niet nodig. De app is bedoeld voor het interne netwerk.

## Installeren

**1. Maak een map**, bijvoorbeeld `/opt/dienstrooster`. Haal daarin de twee
bestanden op die bij de versie horen. Ze zitten in de image zelf, dus er is
verder niets van GitHub nodig:

```bash
cd /opt/dienstrooster
IMAGE=ghcr.io/alitemu/rooster-web:stable
docker pull $IMAGE
docker run --rm --entrypoint tar $IMAGE -cf - -C /app/installatie . | tar -xf -
```

Daarna staan hier `docker-compose.yml` en deze handleiding
(`installatie-it.md`). De Caddyfile zit in `docker-compose.yml`: dat ene
bestand is de installatie. Wil je een vaste versie in plaats van de vrijgegeven
versie, vervang dan `stable` door het versienummer, bijvoorbeeld `0.88.1`.

**2. Zet het certificaat klaar** in een map `certs` naast `docker-compose.yml`:

- `certs/rooster.pem`: het certificaat van de server gevolgd door de tussenliggende certificaten (geen root).
- `certs/rooster.key`: de bijbehorende sleutel, zonder wachtwoord, in PEM-formaat.

Het certificaat moet de DNS-naam van de server bevatten (als SAN). Heb je een
`.pfx`, zet het dan eerst om naar twee PEM-bestanden.

**3. Maak `.env`** naast `docker-compose.yml` met deze regel. Na elke latere wijziging in `.env` voer je `docker compose up -d` uit, niet `docker compose restart`: alleen `up -d` leest het bestand opnieuw.

```bash
TLS_MODUS=bestand
```

Meer is niet nodig. De app luistert standaard op poort 443 en op poort 80
(die stuurt `http://` door naar `https://`), dus `APP_PORT` en `HTTP_PORT`
hoeven er niet in. Laat
`BASE_URL` leeg: de app bepaalt zijn adres dan zelf uit de naam waarmee hij
wordt geopend.

**4. Start:**

```bash
docker compose pull
docker compose up -d
```

**5. Controleer:**

```bash
docker compose ps
```

Er horen vier containers te staan, `caddy`, `web`, `solver` en `aios-solver`,
allemaal op `Up ... (healthy)`. De eerste start kan een minuut duren. Open dan
`https://rooster.voorbeeld.nl`. Er mag geen certificaatwaarschuwing komen.

De eerste beheerder heet `admin` en begint met het startwachtwoord
`Password123!`. Dat wachtwoord is openbaar, want het staat in de broncode. Bij
de eerste keer inloggen vraagt de app meteen om een eigen wachtwoord. Tot dat
gebeurd is, kan iedereen die de inlogpagina bereikt het account overnemen. Wie
de applicatie gaat beheren, logt daarom direct na de eerste start in en kiest
een eigen wachtwoord.

Lukt inloggen met het startwachtwoord niet bij een nieuwe installatie? Dan
heeft iemand anders het account al overgenomen. De database is dan nog leeg,
dus er is niets verloren. Begin opnieuw: voer `docker compose down` uit, maak
de map `data/` leeg (met `sudo`) en start weer met `docker compose up -d`.

Wil je het startwachtwoord overslaan? Zet dan vóór de eerste start een eigen
wachtwoord in `.env`, met de regel `SEED_PLANNER_PASSWORD=` gevolgd door het
wachtwoord. Het moet minstens 8 tekens hebben, met een kleine letter, een
hoofdletter, een cijfer en een speciaal teken. Voldoet het daar niet aan, dan
maakt de app geen account aan (sinds 2.25.2). In `docker compose logs web` staat
waarom. Pas het wachtwoord in `.env` aan en voer `docker compose up -d` opnieuw
uit. Het werkt alleen bij een lege
map `data/`. Haal de regel na de eerste start weer uit `.env`, zodat het
wachtwoord niet in een bestand blijft staan.

## Wat bewaard moet worden

Alles wat de app bewaart staat in de map `data/` naast `docker-compose.yml`.
Neem die map mee in de back-up van de server. De app maakt elke dag zelf een
volledige kopie van de database in `data/backups/database/` (de laatste 14).

Sinds versie 2.25.2 kan alleen de app de map `data/` openen, en root. Andere
accounts op de server kunnen er niet meer in. Werk je zelf met bestanden in
`data/`, gebruik dan `sudo`. Draait het back-upprogramma van de server niet als
root, controleer dan na het bijwerken dat het de map nog kan lezen. Een
back-up van de hele virtuele machine merkt er niets van.

Bewaar ook het bestand `data/.session_secret` op een veilige plek, niet in
dezelfde map als de back-ups. Het begint met een punt, dus een back-up slaat
het soms over. Dit is de sleutel waarmee het Gmail-wachtwoord in de database
is versleuteld.

## Het certificaat vervangen

Caddy vernieuwt dit certificaat niet zelf. Verloopt het, dan geeft iedere
browser een waarschuwing. Zet de einddatum in een agenda. Vervangen gaat zo:

1. Zet de nieuwe `certs/rooster.pem` en `certs/rooster.key` neer.
2. Voer uit: `docker compose restart caddy`.

De app zelf hoeft niet te stoppen en er gaan geen gegevens verloren.

## Bijwerken naar een nieuwe versie

**Maak eerst een back-up** (zie hieronder, *Terug naar een eerdere versie*): in de
app bij *Back-up* of door `data/` met `sudo` te kopiëren terwijl de app stilstaat. Die
back-up is je terugweg. Een oudere versie zet een back-up van een nieuwere
namelijk niet terug in de app.

`docker compose pull` haalt alleen de images op, niet `docker-compose.yml`.
Dat bestand kan met een versie meeveranderen (een nieuwe container, een
nieuwe instelling, de Caddyfile die erin zit). Haal het daarom bij elke
nieuwe versie uit de nieuwe image:

```bash
cd /opt/dienstrooster
IMAGE=ghcr.io/alitemu/rooster-web:stable
docker pull $IMAGE
cp docker-compose.yml docker-compose.yml.oud
docker run --rm --entrypoint tar $IMAGE -cf - -C /app/installatie . | tar -xf -
diff docker-compose.yml.oud docker-compose.yml
docker compose pull
docker compose up -d
docker compose ps
```

Bekijk de `diff`. Staat er iets in dat jullie zelf hadden aangepast, neem dat
dan over. `.env`, `certs/` en `data/` blijven staan en worden nooit
overschreven.

Welke versie draait, staat in de koptekst van de app, rechts van de titel. Zonder
`ROOSTER_VERSION` in `.env` volgt de server de versie die voor productie is
vrijgegeven (`stable`). Wil je een versie vastzetten, zet dan
`ROOSTER_VERSION=0.88.1` in `.env`.

## Terug naar een eerdere versie

**Maak vóór elke overstap naar een nieuwe versie een back-up en bewaar die
apart.** Dat kan in de app (beheerder, *Back-up*, *Nu een back-up versturen*)
of door `data/` met `sudo` te kopiëren terwijl de app stilstaat. Die back-up is je
terugweg.

Terug naar een oudere versie:

1. Zet in `.env` de versie waarnaar je terug wilt, bijvoorbeeld
   `ROOSTER_VERSION=1.4.0`.
2. Voer `docker compose pull` en `docker compose up -d` uit.
3. Controleer de versie in de koptekst van de app.

De database blijft staan. Een oudere versie werkt met een database die een
nieuwere versie heeft bijgewerkt, zolang de opbouw van de database sindsdien
niet is veranderd. Van 0.903.0 tot en met 2.1.0 is die gelijk gebleven; de weg
van 2.0.2 terug naar 1.4.0 is getest. Ga je verder terug, zet dan de back-up
van vóór de overstap terug.

**Werkt een dienst met echte namen (vanaf 2.99.0)?** Ga dan niet verder terug dan
2.33.0. Die versie zet de codenamen vanzelf terug. Een nog oudere versie doet
dat niet en zou de namen leesbaar via Gmail versturen. Moet het toch, laat de
beheerder dan eerst in de app *Terug naar codenamen* kiezen
(`docs/stroom-met-namen.md`).

Haal de regel `ROOSTER_VERSION` later weer weg. Zolang hij er staat, krijgt de
server geen nieuwe versies.

### Een back-up terugzetten na een stap terug

Een nieuwere versie zet een back-up van een oudere versie gewoon terug en
werkt de database daarbij bij. Andersom niet: een oudere versie weigert een
back-up die een nieuwere versie maakte ("Deze back-up is gemaakt door versie
2.0.2, nieuwer dan deze app (1.4.0). Werk de app eerst bij."). Dat is bewust,
want een oudere versie kan niet weten wat een nieuwere in de database zette.
Je hebt dan twee keuzes:

- **De back-up van vóór de overstap.** Die zet de oude versie gewoon terug in
  de app. Alles wat na de overstap is gedaan, ben je kwijt.
- **De nieuwere back-up op de server openen.** Zet het bestand met `sudo` in `data/`
  (in de container is dat `/data`) en voer uit, terwijl de oude versie draait:

  ```bash
  docker compose exec -u node web npx tsx scripts/back-up-openen.ts /data/bestand.drbackup /data/teruggezet.db
  ```

  Het script vraagt het back-upwachtwoord. Daarna:

  ```bash
  docker compose down
  sudo cp data/rooster.db data/rooster.db.voor-terugzetten
  sudo rm -f data/rooster.db data/rooster.db-wal data/rooster.db-shm
  sudo cp data/teruggezet.db data/rooster.db
  docker compose up -d
  ```

  Ook deze weg is getest, van 2.0.2 naar 1.4.0.

  Let op: zo komen ook de wachtwoorden, accounts en links uit de back-up terug.
  Vraag de beheerder om daarna opnieuw in te trekken en uit te schakelen wat
  sinds de back-up was ingetrokken of uitgeschakeld. Terugzetten in de app doet
  dat vanaf 2.27.0 zelf.

## Andere webtoepassingen op dezelfde servernaam

Zet geen andere webtoepassing op dezelfde servernaam als het dienstrooster, ook
niet op een andere poort. Een browser stuurt de inlogcookie van een naam naar
elke poort van die naam mee. De app weigert verzoeken die van een pagina van een
andere site komen, maar een pagina op dezelfde naam met een andere poort valt
daar niet onder als de toepassing daar kwaadaardig of gekraakt is. Geef de
andere toepassing een eigen servernaam.

## Als er iets misgaat

| Symptoom | Oorzaak en oplossing |
|---|---|
| `docker compose up` stopt met `Bind mount failed: ... certs does not exist` (Synology) | Daar maakt Docker een ontbrekende map niet zelf aan. Voer naast `docker-compose.yml` `mkdir certs data` uit en start opnieuw. |
| `docker compose up` meldt dat poort 443 of 80 bezet is | Een andere dienst gebruikt de poort. Controleer met `ss -tlnp \| grep ':443 '`. Zet in `.env` een andere poort: `APP_PORT=8010` voor https, `HTTP_PORT=8080` voor de doorverwijzing van http. |
| De browser geeft een certificaatwaarschuwing | `TLS_MODUS=bestand` ontbreekt in `.env` (dan gebruikt Caddy zijn eigen CA). Of `.env` is aangepast maar alleen `docker compose restart` gedaan: dat leest `.env` niet opnieuw, `docker compose up -d` wel. Of de map heet niet precies `certs`. Of het certificaat bevat de DNS-naam niet of is verlopen. Zie `docker compose logs caddy --tail 50`. |
| `caddy` start niet en `docker compose logs caddy` begint met `[dienstrooster] FOUT: certs/rooster.pem ontbreekt of is niet leesbaar` (daarna Caddy's eigen melding `loading certificates`) | Met `TLS_MODUS=bestand` moeten `certs/rooster.pem` en `certs/rooster.key` bestaan en leesbaar zijn. De sleutel mag geen wachtwoord hebben. Zolang `caddy` niet start, is de hele site onbereikbaar. |
| `caddy` start niet en het log begint met `[dienstrooster] FOUT: TLS_MODUS=... bestaat niet` (daarna Caddy's eigen melding `File to import not found: tls_...`) | De waarde van `TLS_MODUS` in `.env` is fout gespeld. Alleen `bestand` en `intern` bestaan, in kleine letters (`Bestand` of `file` werkt niet). Verbeter `.env` en voer `docker compose up -d` uit. |
| De pagina laadt niet | Kijk of `web` op `healthy` staat: `docker compose logs web --tail 50`. |
| *De solver van de AIOS is niet bereikbaar* bij het maken van een rooster | De dienst `aios-solver` ontbreekt in `docker-compose.yml` (een oud bestand) of draait niet. De app waarschuwt hier ook voor in `docker compose logs web` bij het opstarten. Haal het nieuwste `docker-compose.yml` op en start opnieuw. |
| Iets met geheugen of een solver die stopt tijdens het rekenen | Zet meer geheugen vrij: `SOLVER_MEM_LIMIT` en `AIOS_SOLVER_MEM_LIMIT` in `.env`, daarna `docker compose up -d`. |

Meer achtergrond (alle instellingen, back-ups terugzetten, een submap) staat in
het README, onder *Installatie* en *Productie*.
