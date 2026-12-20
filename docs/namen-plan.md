# Echte namen en e-mailadressen in de app (plan)

**Status:** ontwerp, nog niets gebouwd. De FG is akkoord. Versie 1 begint als
de proef met het Office Script geslaagd is (het script ontsleutelt in de
stroom een bijlage die met de proefsleutel is versleuteld).

## Waarom

Werken met codenamen is foutgevoelig. De oorzaak is niet de codenaam zelf,
maar dat er twee lijsten zijn die met de hand gelijk moeten blijven: de
personen in de app en de Excel-lijst `Adressen` van de stroom. De planner
leest steeds over van de ene naar de andere ("is staf07 echt Anna?").

Het doel:

- de planner ziet echte namen, gesorteerd op achternaam;
- de app kent de e-mailadressen, dus de Excel-lijst van de stroom vervalt;
- Gmail ziet geen namen, geen adressen en geen persoonlijke links.

## Besluiten (20-12-2026)

- **FG:** akkoord. De grond is het noodzakelijk belang: het rooster is nodig
  voor het werk. Er komt een uitleg in het kwaliteitssysteem van het
  ziekenhuis. Die uitleg noemt ook de weg via Gmail en de versleuteling,
  want dat is precies het deel waar een buitenstaander (Google) bij komt.
- **Tweestapsverificatie:** nog niet. Gevolg: de adressenlijst in de app is
  zo veilig als de wachtwoorden van planners en beheerders. Kies die lang.
- **Volgorde:** eerst de achterwacht, de AIOS daarna.
- **Lijsten:** gesorteerd op achternaam, met de voornaam erbij.
- **Office Scripts** staan aan in de omgeving van het ziekenhuis. De proef
  met dit script moet nog. Dat Office Scripts eerder werkten, zegt niet dat
  dit script snel genoeg is: het rekent AES zelf uit, zonder hulp van de
  computer.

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

## De keuzes in het ontwerp

### 1. De naam komt in het veld dat nu codenaam heet

Elk scherm toont nu de codenaam: 35 schermonderdelen en 71 bestanden in
`lib/` gebruiken hem. Een aparte kolom `naam` ernaast betekent al die
plekken herschrijven. Voor de AIOS nog een keer (de kopieën). Dat is veel
werk met veel kans op een plek die vergeten wordt.

In plaats daarvan krijgt een deelnemer drie velden: voornaam, tussenvoegsel en
achternaam. De app maakt daar de **lijstnaam** "Vries, Anna de" van en zet
die in het veld dat in de code `codenaam` heet. In het scherm heet het "Naam".
Dat levert drie dingen op:

- Alle lijsten sorteren meteen op achternaam. Ze sorteren nu al op dat veld
  (29 databasevragen en 9 sorteringen in de schermen), dus daar verandert
  niets.
- De voornaam staat erbij.
- Het tussenvoegsel telt niet mee bij het sorteren: de Vries staat bij de V,
  zoals in Nederland gebruikelijk is.

In mails en in zinnen gebruikt de app de gewone volgorde: "Beste Anna" en
"Anna de Vries wil met je ruilen". Dat zijn een paar plekken in de schermen
voor ruilen.

Wat al geldt, blijft gelden: de lijstnaam is uniek (zonder verschil in
hoofdletters). Twee keer "Vries, Anna de" kan dus niet. Dan zet de planner
bij één van beiden een voorletter achter de voornaam ("Anna M."). Dat is ook
wat je wilt: twee mensen die je niet uit elkaar houdt, geven precies de
fouten die we weg willen hebben.

Een lange naam ("Voorbeeld-Proefmans, Anna-Maria van den", 39 tekens) is veel
langer dan staf07. De grens van 40 tekens gaat omhoog. De demodata krijgen
lange namen, zodat de schermcontroles (ui-check, Playwright) op 375 pixels
breed laten zien waar een naam niet past.

Er komen vier kolommen bij in `dienstrooster_person`, alleen gevuld voor
deelnemers: `voornaam`, `tussenvoegsel`, `achternaam` en `email` (uniek
zonder verschil in hoofdletters). Accounts van planners en beheerders
veranderen niet. Ze loggen in met hun accountnaam en krijgen geen adres in
deze tabel.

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

Een e-mailadres ziet een deelnemer nooit, ook het eigen adres niet.

Of deelnemers de namen van collega's zien (bij ruilen en in het rooster van
anderen), is nog open: je vraagt het eerst je collega's. Het raakt alleen de
schermen voor deelnemers in versie 2, niet versie 1.

Heeft één iemand een zwaarwegend belang, dan is het antwoord niet om alle
namen te verbergen. Dan krijgt die persoon een vinkje "Naam afschermen voor
collega's": andere deelnemers zien dan "een collega". De planner ziet de naam
wel. Dat bouwen we alleen als iemand erom vraagt.

## Versie 1: versleuteld naar de stroom, achterwacht (middelgroot)

**De app**

- Een versleutelfunctie voor de achterwacht (`lib/stroomVersleuteling.ts`).
  AES-256-GCM, formaat zoals in de proef:
  `{"formaat":"dienstrooster-versleuteld-1","iv":"…","gegevens":"…"}`.
- Alle mail van de achterwacht naar de stroom gaat door één functie:
  `sendVerzendlijst` (lib/verzendlijstMail.ts). Daar komt de versleuteling.
  In stand 2 heet de bijlage `verzendlijst.versleuteld.json`, zodat de stroom
  aan de naam ziet welke tak hij neemt.
- Mailinstellingen (beheerder), voor de achterwacht: "Sleutel maken",
  "Sleutel tonen", "Nieuwe sleutel" (met de waarschuwing dat de stroom
  tegelijk moet worden bijgewerkt) en de stand. Elke actie komt in het
  logboek, de sleutel zelf nooit.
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

## Versie 2: namen en e-mailadressen, achterwacht (groot)

Alleen in stand 2. Anders weigert de app met "Zet eerst versleuteld
versturen aan".

**Gegevens:** `voornaam`, `tussenvoegsel`, `achternaam` en `email` in de tabel
(schema, migratie, de seed met `LATER_COLUMNS`, schema-drift, een
upgradetest). Een unieke index op het adres in kleine letters. Eén functie
maakt de lijstnaam uit de drie delen. Een test houdt het veld `codenaam` gelijk
aan wat die functie ervan maakt.

**Overstappen met de bestaande Excel-lijst:** in Personeel beheren de knop
"Adressenlijst inlezen". Die leest het Excel-bestand van de stroom
(Codenaam, Voornaam, Tussenvoegsel en achternaam, E-mail). De kolom
"Tussenvoegsel en achternaam" splitst de app: de woorden vooraan met een
kleine letter worden het tussenvoegsel ("van der Berg" wordt "van der" en
"Berg"). Eerst toont de app wat er gebeurt: "staf07 wordt Vries, Anna de",
met de splitsing erbij, zodat de planner een fout ziet voordat die wordt
doorgevoerd. Daarbij staan de problemen:

- codenamen in de lijst die de app niet kent;
- deelnemers die niet in de lijst staan;
- een adres dat twee keer voorkomt of geen geldig adres is;
- twee mensen met dezelfde lijstnaam.

Pas als er geen problemen meer zijn, voert de planner het in één keer door
(één transactie, in het logboek) en gaat de achterwacht naar stand 3. Daarna
zijn de codenamen weg.

**Personeel beheren:** Toevoegen en Wijzigen vragen voornaam, tussenvoegsel,
achternaam en e-mailadres. De val van nu verdwijnt: wie iemand toevoegt met
een naam of adres dat al bestaat, krijgt de vraag "Er is al iemand met dit
adres (in de pool tot 31-12-2026). Is dit dezelfde persoon?" in plaats van dat
de app stilletjes de oude persoon met diens saldo hergebruikt.

**Mail in formaat 2:** de app vult de namen zelf in de teksten in (geen
`{[…]}` meer). Elk bericht krijgt `aan` en `cc` met naam en adres. De
adressen van de planner en het roosterbureau komen uit Mailinstellingen (het
adres van het roosterbureau wordt een nieuwe instelling). De stroom verstuurt
alleen nog: voor elk bericht naar de adressen in `aan`.

**Link kwijt:** de app zoekt het adres zelf op en stuurt één bericht, alleen
aan die persoon. Een onbekend adres geeft geen bericht, met dezelfde melding
op het scherm. De lijst `kandidaten` (een link voor iedereen in elke aanvraag)
vervalt.

**Tests en mutaties**

- Geen enkele route voor deelnemers geeft een e-mailadres terug: een
  sweeptest over app/api/person met herkenbare testadressen. Mutatie: het
  adres in een select.
- De planner van de AIOS ziet geen namen of adressen van de achterwacht (de
  bestaande scheidingstests uitgebreid met het adres).
- De achterwacht kan niet naar stand 3 zolang een actieve deelnemer geen
  adres heeft. Toevoegen zonder adres kan niet in stand 3.
- Link kwijt: een bekend adres geeft precies één bericht aan die persoon, een
  onbekend adres geen bericht en hetzelfde antwoord.
- Het inlezen: elk probleem uit de lijst hierboven houdt het doorvoeren tegen.

## Versie 3: de AIOS (middelgroot)

Als de achterwacht één periode goed in stand 3 heeft gedraaid: hetzelfde voor
de AIOS, in de eigen bestanden van de AIOS (lib/aios*, components/Aios*,
app/api/aios), volgens de regel "kopiëren, niet veranderen". Een eigen
sleutel, een eigen stroom, dezelfde drie standen. De sweeptest voor
e-mailadressen gaat dan ook over app/api/aios/deelnemer.

## Versie 4: opruimen (klein)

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

1. **Bewaartermijn:** hoe lang blijft een adres staan na vertrek? Voorstel:
   de app wist het adres twaalf maanden na het einde van het laatste
   lidmaatschap. De naam blijft, voor de geschiedenis van de
   feestdagdiensten. Hoort in de uitleg voor het kwaliteitssysteem.
2. **Namen van collega's voor deelnemers:** wacht op je collega's (keuze 5).
   Nodig vóór versie 2.
3. **De lijstnaam "Vries, Anna de":** bevestigen dat lijsten er zo uitzien.
