# Echte namen en e-mailadressen in de app (plan)

**Status:** ontwerp, nog niets gebouwd. Het gaat pas door als de proef met de
versleutelde bijlage slaagt (een Office Script in de stroom ontsleutelt de
bijlage) en de functionaris gegevensbescherming (FG) akkoord is.

## Waarom

Werken met codenamen is foutgevoelig. De oorzaak is niet de codenaam zelf,
maar dat er twee lijsten zijn die met de hand gelijk moeten blijven: de
personen in de app en de Excel-lijst `Adressen` van de stroom. De planner
leest steeds over van de ene naar de andere ("is staf07 echt Anna?").

Het doel:

- de planner ziet echte namen, de deelnemers zien de namen van collega's;
- de app kent de e-mailadressen, dus de Excel-lijst van de stroom vervalt;
- Gmail ziet geen namen, geen adressen en geen persoonlijke links.

## Wat de versleuteling wel en niet beschermt

**Wel:** alles wat door Gmail gaat. Dat beschermt tegen Google zelf, tegen
iemand die het Gmail-account overneemt en tegen iemand die met het
app-wachtwoord via IMAP meeleest. Dat geldt ook voor de persoonlijke links,
die nu leesbaar in Gmail staan. Dit is dus ook een verbetering van de
security-audit (bevinding 2), los van de namen.

**Niet:** de server. Wie de server of de database heeft, heeft de namen en de
adressen. Versleuteling in de database zelf helpt daar niet, omdat de sleutel
naast de database staat. De bescherming van de server blijft wat die is:
alleen bereikbaar op het interne netwerk, beheerd door IT.

**Gmail ziet nog steeds:** dat er een mail is, wanneer, hoe groot de bijlage
is en de naam van de periode in de tekst van de mail.

## Stap 0: eerst toestemming

Dit gaat vóór al het bouwen, omdat het de grondslag van de app verandert.

- De README belooft nu "Pseudoniem: geen herleidbare persoonsgegevens in de
  database". Als IT of de FG de app op die grond heeft goedgekeurd, vervalt
  die grond. Leg de FG voor welke gegevens erbij komen (naam, voornaam,
  e-mailadres), wie ze ziet, waar ze staan, hoe lang ze blijven en wat er
  versleuteld de server verlaat. De FG beslist of een DPIA nodig is.
- De proef laat zien of Office Scripts in de omgeving van het ziekenhuis
  aanstaan. Een Microsoft 365-beheerder kan ze uitzetten. Dan valt deze
  route af.
- De proef laat ook zien hoe lang de stap duurt. Power Automate begrenst
  "Script uitvoeren" per dag en per aanroep. Voor een paar verzendlijsten per
  dag is dat ruim genoeg, maar meet het.

## De keuzes in het ontwerp

### 1. De naam komt in het veld dat nu codenaam heet

Elk scherm toont nu de codenaam: 35 schermonderdelen en 71 bestanden in
`lib/` gebruiken hem. Een aparte kolom `naam` ernaast betekent al die
plekken herschrijven. Voor de AIOS nog een keer (de kopieën). Dat is veel
werk met veel kans op een plek die vergeten wordt.

In plaats daarvan wordt staf07 hernoemd tot "Anna Voorbeeld". Het veld heet in
de code `codenaam` en in het scherm "Naam". Wat al geldt, blijft gelden: de
naam is uniek (zonder verschil in hoofdletters), dus twee keer "Anna Voorbeeld"
kan niet. De planner maakt er dan "Anna Voorbeeld (SEH)" of "A.M. Voorbeeld" van.
Dat is ook wat de planner wil: twee mensen die je niet uit elkaar kunt houden,
geven precies de fouten die we weg willen hebben.

Er komen twee kolommen bij in `dienstrooster_person`, alleen gevuld voor
deelnemers:

- `voornaam`, voor "Beste Anna" in de mails;
- `email`, uniek zonder verschil in hoofdletters.

Accounts van planners en beheerders veranderen niet. Ze loggen in met hun
accountnaam en krijgen geen adres in deze tabel.

### 2. Een sleutel die de app maakt, geen wachtwoord

De app maakt per dienst een willekeurige sleutel van 256 bits. De beheerder
kan hem in Mailinstellingen tonen, kopiëren en vernieuwen. De sleutel staat
versleuteld in de instellingen, net als het Gmail-wachtwoord. Een planner kan
hem niet zien.

Waarom geen wachtwoord dat de beheerder zelf kiest: een gekozen wachtwoord is
zwakker en vraagt in het Office Script een trage afleiding, met meer code en
een langzamere stap. De beheerder kopieert het toch naar de stroom, dus
onthouden hoeft niemand het.

Waarom per dienst: achterwacht en AIOS blijven gescheiden. De stroom van de
AIOS kan de mails van de achterwacht niet lezen en andersom.

### 3. Eerst versleutelen, daarna namen

Twee veranderingen die los van elkaar kunnen mislukken, krijgen elk een eigen
versie. Versie 1 versleutelt de verzendlijst zoals hij nu is (met codenamen).
De stroom krijgt één stap erbij, ontsleutelt en werkt daarna verder met de
Excel-lijst zoals nu. Pas als dat een tijd goed loopt, komen de namen.

### 4. Elke dienst stapt in drie standen over

Per dienst één instelling die alleen vooruit gaat:

1. **Codenamen**: zoals nu, leesbaar naar Gmail.
2. **Versleuteld**: dezelfde inhoud, versleuteld. De stroom ontsleutelt en
   zoekt de adressen nog op in Excel.
3. **Namen**: namen en adressen uit de app, versleuteld. Geen Excel meer.

Terugzetten kan alleen de beheerder, van stand 3 naar 2, als er geen adressen
meer in de app staan. Zo kan een naam nooit leesbaar naar Gmail gaan.

### 5. Wat deelnemers zien

Deelnemers zien de namen van collega's waar ze nu codenamen zien (ruilen, het
rooster van anderen). Een e-mailadres ziet een deelnemer nooit, ook het eigen
adres niet.

## Versie 1: versleuteld naar de stroom (middelgroot)

**De app**

- Een versleutelfunctie voor de achterwacht en een kopie voor de AIOS
  (`lib/stroomVersleuteling.ts`, `lib/aiosStroomVersleuteling.ts`), volgens
  de regel "kopiëren, niet veranderen". AES-256-GCM, formaat zoals in de proef:
  `{"formaat":"dienstrooster-versleuteld-1","iv":"…","gegevens":"…"}`.
- Alle mail naar de stroom gaat door twee functies: `sendVerzendlijst`
  (lib/verzendlijstMail.ts) en `verstuurAiosVerzendlijst` (lib/aiosMail.ts).
  Daar komt de versleuteling, op één plek per dienst. In stand 2 heet de
  bijlage `verzendlijst.versleuteld.json`, zodat de stroom aan de naam ziet
  welke tak hij neemt.
- Mailinstellingen (beheerder), per dienst: "Sleutel maken", "Sleutel tonen",
  "Nieuwe sleutel" (met de waarschuwing dat de stroom tegelijk moet worden
  bijgewerkt) en de stand. Elke actie komt in het logboek, de sleutel zelf
  nooit.
- Een knop "Proefbericht versturen": een versleutelde verzendlijst van een
  nieuwe soort `PROEF` aan het contactadres van de planner. Pas als die
  aankomt, kan de stand naar 2.
- Onderwerp en tekst van de Gmail-mail veranderen niet. Er staan geen namen
  in.

**In de repository**

- Het Office Script uit de proef, bijvoorbeeld
  `docs/power-automate/dienstrooster-ontsleutelen.ts`, met een kleine
  `ExcelScript`-stub zodat `tsc` het controleert.
- Een test die het script in een lege omgeving draait (geen Node-crypto
  beschikbaar, net als in Excel) en controleert: de NIST-testvector, elke
  veranderde byte geweigerd, een verkeerde sleutel geweigerd. En wat de app
  versleutelt ontsleutelt het script tot precies dezelfde tekst.

**De stroom** (docs/verzendlijst-power-automate.md)

- Na het ophalen van de bijlage: een voorwaarde op de bestandsnaam. Bij
  `verzendlijst.versleuteld.json` de stap "Script uitvoeren" met de sleutel en
  de bijlage, daarna gaat alles verder zoals nu.
- Bewaar het script in een SharePoint-bibliotheek en gebruik "Script
  uitvoeren vanuit een SharePoint-bibliotheek". Zo hangt het niet aan de
  OneDrive van één persoon.
- Zet "Beveiligde invoer" en "Beveiligde uitvoer" aan op die stap en op de
  stappen die het resultaat gebruiken. Anders staat alles ontsleuteld in de
  uitvoeringsgeschiedenis van de stroom (28 dagen).

**Tests en mutaties**

- In stand 2 verlaat niets leesbaar de app: de ruwe mail bevat geen codenaam,
  geen link en geen tekst van een bericht. Mutatie: de versleuteling
  overslaan.
- Stand 2 kan niet aan zonder sleutel. Een planner krijgt de sleutel niet te
  zien. De sleutel staat nooit in het logboek. Mutatie per regel.
- Het formaat van de app en dat van het script blijven gelijk (de
  contracttest hierboven). Mutatie: een ander formaatlabel in de app.

## Versie 2: namen en e-mailadressen (groot)

Alleen voor een dienst in stand 2. Anders weigert de app met "Zet eerst
versleuteld versturen aan".

**Gegevens:** `voornaam` en `email` in de tabel (schema, migratie, de seed met
`LATER_COLUMNS`, schema-drift, een upgradetest). Een unieke index op het
adres in kleine letters.

**Overstappen met de bestaande Excel-lijst:** in Personeel beheren de knop
"Adressenlijst inlezen". Die leest het Excel-bestand van de stroom
(Codenaam, Voornaam, Tussenvoegsel en achternaam, E-mail) en toont eerst wat
er gebeurt: "staf07 wordt Anna Voorbeeld". Daarbij staan de problemen:

- codenamen in de lijst die de app niet kent;
- deelnemers die niet in de lijst staan;
- een adres dat twee keer voorkomt of geen geldig adres is;
- twee mensen met dezelfde naam.

Pas als er geen problemen meer zijn, voert de planner het in één keer door
(één transactie, in het logboek) en gaat de dienst naar stand 3. Daarna zijn
de codenamen weg.

**Personeel beheren:** Toevoegen en Wijzigen vragen naam, voornaam en
e-mailadres. De val van nu verdwijnt: wie iemand toevoegt met een naam of
adres dat al bestaat, krijgt de vraag "Er is al iemand met dit adres (in de
pool tot 31-12-2026). Is dit dezelfde persoon?" in plaats van dat de app
stilletjes de oude persoon met diens saldo hergebruikt.

**Mail in formaat 2:** de app vult de namen zelf in de teksten in (geen
`{[…]}` meer). Elk bericht krijgt `aan` en `cc` met naam en adres. De
adressen van de planner en het roosterbureau komen uit Mailinstellingen (het
adres van het roosterbureau wordt een nieuwe instelling per dienst). De
stroom verstuurt alleen nog: voor elk bericht naar de adressen in `aan`.

**Link kwijt:** de app zoekt het adres zelf op en stuurt één bericht, alleen
aan die persoon. Een onbekend adres geeft geen bericht, met dezelfde melding
op het scherm. De lijst `kandidaten` (een link voor iedereen in elke aanvraag)
vervalt.

**Tests en mutaties**

- Geen enkele route voor deelnemers geeft een e-mailadres terug: een
  sweeptest over app/api/person en app/api/aios/deelnemer met herkenbare
  testadressen. Mutatie: het adres in een select.
- De planner van de andere dienst ziet geen namen of adressen van deze dienst
  (de bestaande scheidingstests uitgebreid met het adres).
- Een dienst kan niet naar stand 3 zolang een actieve deelnemer geen adres
  heeft. Toevoegen zonder adres kan niet in stand 3.
- Link kwijt: een bekend adres geeft precies één bericht aan die persoon, een
  onbekend adres geen bericht en hetzelfde antwoord.
- Het inlezen: elk probleem uit de lijst hierboven houdt het doorvoeren tegen.

Wat in schermen van de AIOS verandert, gebeurt in de eigen bestanden van de
AIOS (components/Aios*, lib/aios*, app/api/aios).

## Versie 3: opruimen (klein)

Als beide diensten in stand 3 staan en er één periode goed doorheen is:

- Stand 1 en 2 verdwijnen. Er is dan geen code meer die leesbaar naar de
  stroom stuurt. De regel wordt een test: de verzendfuncties accepteren alleen
  een versleutelde bijlage.
- Weg: `kandidaten`, de `{[codenaam]}`-markeringen, de gereserveerde namen
  Planner en Roosterbureau.
- CLAUDE.md: de regels "No real names, emails …" en "the app never stores a
  participant's e-mail address" worden herschreven naar wat dan geldt.
- README (het punt "Pseudoniem"), docs/installatie-it.md,
  docs/development/mail.md, auth.md en data-model.md bijwerken. De handleiding
  van de stroom zonder Excel.
- Voor jou: de Excel-bestanden `Adressen` verwijderen, inclusief de
  versiegeschiedenis in OneDrive of SharePoint. Daar staan de oude gegevens
  anders nog in.

## Wat niet verandert

- De solvers. Ze krijgen nu al geen codenamen. De solver van de achterwacht
  blijft onaangeroerd.
- Het inloggen van planners en beheerders.
- De app mailt deelnemers nooit zelf. De stroom verstuurt.
- De back-up per mail. Die bevat straks wel namen en adressen. Hij is al
  versleuteld met een eigen wachtwoord. Zorg dat dat wachtwoord lang is.

## Open vragen

1. **FG:** akkoord? Is een DPIA nodig? Hoe lang blijft een adres staan na
   vertrek? Voorstel: de app wist het adres twaalf maanden na het einde van
   het laatste lidmaatschap. De naam blijft, voor de geschiedenis van de
   feestdagdiensten.
2. **Deelnemers zien de namen van collega's** bij ruilen en in het rooster.
   Advies: ja. Op het geprinte rooster staan ze ook.
3. **Tweestapsverificatie voor planner en beheerder terug?** Die is in
   0.805.0 op jouw verzoek weggehaald. Met namen en adressen in de app levert
   een gestolen plannerwachtwoord een adressenlijst van 40 collega's op,
   bruikbaar voor phishing. Advies: in elk geval voor de beheerder.
4. **Welke dienst eerst?** Advies: de dienst waarvan jij de stroom zelf
   beheert, de andere een periode later.
5. **Volgorde in lijsten:** gesorteerd op de naam zoals die er staat (dus op
   voornaam) kost niets. Sorteren op achternaam vraagt een aparte kolom en
   een aanpassing van elke lijst.
