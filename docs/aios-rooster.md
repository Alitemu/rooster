# Ontwerp: het rooster voor de AIOS

Status: stap 1 (versie 0.70.0), stap 2 (versie 0.72.0, aangevuld in 0.73.0) en stap 3 (versie 0.74.0, de eigen solver, docs/development/aios-solver.md) zijn gebouwd. Van stap 4 is het rooster maken, bekijken en verwijderen er (versie 0.75.0), met de blokken rond feestdagen en oudjaarsnacht (versie 0.76.0) met de hand aanpassen (versie 0.77.0), publiceren (versie 0.78.0) het saldo met de geschiedenis van vóór de app (versie 0.79.0) en ruilen (versie 0.80.0): stap 4 is af. De rest is ontwerp. Afgesproken met de planner in oktober 2026,
daarna aangevuld met de ingevulde vragenlijst (de nummers tussen haakjes, zoals
F1, verwijzen ernaar). Getoetst aan oude roosters rond Koningsdag, Pasen,
Pinksteren, kerst en oud en nieuw (2025-2026). De scheiding tussen de planner
van de achterwacht en die van de AIOS bestaat al (docs/development/diensten.md):
dit rooster komt daarachter. Wat nog open staat, staat onderaan.

Codenamen: aios01, aios02 enzovoort.

## Wie

- De planner is een van de AIOS, met een eigen account voor de AIOS (A1, A2).
  De twee planners zien elkaars rooster en voorkeuren niet, de beheerder ziet
  en wijzigt beide (A3, A4).
- Geen leesaccounts voor anderen: opleider en afdeling krijgen het definitieve
  rooster als Excelbestand (A5).
- 20 tot 60 AIOS, vaak 0,8 fte. Er komt minstens eens per maand iemand bij of
  gaat iemand weg (B1, B2, B5). Alleen AIOS die langer dan 14 maanden in
  opleiding zijn doen mee. AIOS uit een ander ziekenhuis doen mee na hun
  inwerkperiode (B3). Niemand zit in beide roosters (B8).

## Periode

- Een kwartaal van woensdag tot en met dinsdag, zodat de blokken precies in de
  periode passen (E5).
- Q1 begint op de eerste woensdag na 1 januari; valt 1 januari zelf op een
  woensdag, dan op 8 januari (zoals het oude Excelformulier). Q2 en Q3 beginnen
  telkens 13 weken later. Q4 loopt tot de dag vóór het volgende Q1, dus 13 of 14
  weken. (Het oude Excelformulier liet Q4 en Q1 een week overlappen in jaren
  waarin 1 januari op een dinsdag valt, zoals 2030.)
- Het eerste kwartaal uit de app begint op woensdag 6 januari 2027 (O1). Er is
  geen proefperiode naast het oude rooster (O5). De planner en een AIOS testen
  vooraf (O6).
- Een kwartaal wordt pas gemaakt en gepubliceerd als het kwartaal ervoor
  gepubliceerd is (2.27.0, zoals bij de achterwacht): anders klopt het saldo
  niet.
- De voorkeuren moeten 8 weken voor de start binnen zijn (I8), het rooster is
  een maand voor de start gepubliceerd (K2). Voor 6 januari 2027 is dat 11
  november en 6 december 2026.
- Herinneringen, voorlopig publiceren en daarna definitief maken zoals bij de
  achterwacht (K5). Het rooster gaat naar het roosterbureau (K6; vanaf
  2.10.0 vanzelf bij Definitief maken, vanaf 2.11.0 als tekst in de mail met
  een regel per dienst; als Excel bij Rooster per dag), dat
  ook het werkrooster overdag maakt, de compensatiedagen inplant en de uren
  bijhoudt (C7, K7).
- In de app (0.78.0): een lege dienst houdt het publiceren tegen (D2). Een
  harde regel die het rooster breekt (na een wijziging met de hand) en een
  dienstpercentage boven 25% zijn waarschuwingen: publiceren kan dan na *Ja,
  toch publiceren*. Bij voorlopig publiceren krijgt elke AIOS een mail met de
  eigen diensten en het eigen dienstpercentage (G12), en ziet die op de eigen
  pagina met de melding dat het voorlopig is. De planner corrigeert daarna met
  de hand, met een reden, en maakt het rooster definitief: iedereen krijgt de
  definitieve diensten met wat er voor hen veranderde. *Publicatie intrekken*
  zet het rooster terug naar gemaakt, zonder mail. Sinds 2.27.0 kan dat alleen
  zolang er nog geen dienst is geweest. Eén Excelbestand: het
  rooster per dag. Een bestand per AIOS met de compensatiedagen was er tot
  0.807.1 ook, en is in 0.808.0 weggehaald: het roosterbureau kiest die dagen
  zelf, voor of na een dienst, naar de drukte en de afwezigheid van anderen.

## Diensten

De tijden van de vragenlijst (C1), die vorig jaar zijn gewijzigd (C9):

| Code | Dienst | Tijd | Op een werkdag | Op zaterdag, zondag en een feestdag |
|---|---|---|---|---|
| UD | Uitloopdienst | 17:36-20:00 | ja, 0,2 punt | nee |
| DD | Dagdienst | 08:30-18:12 | nee | ja, 1 punt |
| AD | Avonddienst | 17:36-23:12 | ja, 0,6 punt | nee |
| ADW | Avonddienst weekend | 13:30-23:12 | nee | ja, 1 punt |
| ND | Nachtdienst | 22:30-08:30 | ja, 1 punt | ja, 1 punt |

- AD en ADW zijn samen de avonddiensten: één avondblok kan beide bevatten (de
  zondag van het blok zo t/m di is een ADW).
- Feestdagen zijn die van lib/holidays.ts, dezelfde als bij de achterwacht en
  in het oude formulier (J1). Een feestdag telt als weekenddag.
- Kerstavond en oudjaarsdag zijn gewone werkdagen: daar mag ook geblokkeerd
  (J4).
- Per dienst precies één AIOS, met één uitzondering: de nacht van oudjaarsdag op
  nieuwjaarsdag heeft twee AIOS (D7, J5). Valt 31 december in de periode, dan
  vraagt de melding bij het genereren (zie "Blokken rond feestdagen") of het er
  deze keer twee zijn; twee staat al ingevuld. Bij twee plant de solver ze
  allebei. De nacht blijft dan in het blok van de ene AIOS, de tweede doet een
  losse nacht. Beide tellen voor 1 punt. De tweede nacht ontstaat pas bij het
  maken van het rooster en krijgt dan dezelfde markeringen als de nacht van
  het blok (0.76.0). De AIOS markeren dus alleen het blok. Gaat de periode
  terug naar open, dan verdwijnt de tweede nacht weer tot het volgende
  rooster.
- UD en AD overlappen: dan zijn er twee AIOS tegelijk (D1). Geen
  bereikbaarheidsdiensten (C6).
- Een dienst zonder AIOS houdt het publiceren tegen: de planner vult het gat
  eerst met de hand (D2).

## Blokken

- Avonden en nachten gaan in blokken: zondag tot en met dinsdag en woensdag tot
  en met vrijdag. Zaterdag is een losse dienst. Eén AIOS doet het hele blok, ook
  als er een feestdag in valt (E1, E3, E9, E11).
- Blok van vier: wie "4 avonden" aangeeft, kan woensdag tot en met zaterdag
  krijgen. Hetzelfde geldt apart voor "4 nachten". Voor ieder ander gaan het
  blok woensdag tot en met vrijdag en de zaterdag naar twee verschillende AIOS.
- Dagdienst in het weekend: zaterdag en zondag naar twee verschillende AIOS,
  behalve bij wie "twee dagdiensten" aangeeft.
- Per weekend hoogstens één losse weekenddienst per AIOS, behalve de twee
  dagdiensten bij wie dat aangeeft.
- De dagdienst op een feestdag door de week is een losse dienst.
- Nooit twee blokken direct na elkaar, zoals een avondblok gevolgd door een
  nachtblok (E8). Dat volgt al uit de compensatiedagen (harde regel 7).
- Spreiding: zo veel mogelijk tijd tussen twee blokken van dezelfde AIOS. Eens
  per maand een nachtblok is beter dan elke week (E7, H7). Een zachte regel in
  de solver, zoals het venster bij de achterwacht. De keuze van de planner in
  oktober 2026: liefst één blok (avond, nacht of losse zaterdagdienst) per vier
  weken; twee blokken binnen twee weken tellen extra zwaar.

## Blokken rond feestdagen

- Standaard blijven de blokken heel, ook met een feestdag erin (zo bleef bij
  Koningsdag op maandag het avond- en het nachtblok zo t/m di bij één AIOS).
- Aaneengesloten feestdagen (twee of meer feestdagen achter elkaar: Pasen,
  Pinksteren, kerst) vragen om een keuze van de planner, want in oude roosters
  ging dat elk jaar anders. Bij het genereren verschijnt daarom een duidelijke
  melding per aaneengesloten feestdagen, met de blokken waar ze in vallen en de
  vraag wat ermee moet gebeuren. Per blok (avond en nacht apart):
  - heel laten: één AIOS doet het hele blok;
  - opknippen: elke dag van het blok is een losse dienst.

  Genereren kan pas als elke vraag beantwoord is. De keuze wordt bij de periode
  bewaard en staat bij een volgende generatie al ingevuld.
- Een losse feestdag in een blok (zoals Koningsdag of Nieuwjaarsdag) blijft heel,
  maar de planner kan dat blok op dezelfde plek ook opknippen.
- Daarna kan de planner een dienst nog met de hand aanpassen, zoals altijd (sinds 0.101.0 in de sectie Dienstrooster, in de lijst en in de kalender).
- In de app (0.76.0): de vragen staan op de pagina van de periode, bij
  *Rooster*, boven *Rooster maken*. Dat kan pas als elk blok bij
  aaneengesloten feestdagen een keuze heeft en de keuzes bewaard zijn. Een
  zaterdag is al een losse dienst en komt er niet in. Een andere keuze geldt
  bij de volgende keer dat het rooster gemaakt wordt. Het rooster dat er al
  is houdt tot dan de blokken waarmee het gemaakt is, ook voor de controles,
  de punten en het ruilen (2.27.0: `opgeknipt_json` bij de generatie). Een opgeknipt blok
  staat in het rooster per dag.
- Een opgeknipte nacht uit het blok zondag tot en met dinsdag is een losse
  nacht met één compensatiedag. Die mag ook wie 0,9 fte of meer heeft doen: harde regel
  5 geldt voor het hele blok (een keuze bij het bouwen, oktober 2026).

## Voortgangstoets

- Twee keer per jaar heeft geen AIOS de nacht voor de voortgangstoets dienst
  (I6). De planner vult op de pagina van het kwartaal de datum van de toets
  in. Een fellow doet die nacht. In het rooster en in de download staat dan
  *Fellow*, zonder naam: wie het is, regelt de planner buiten de app (de
  keuze van de planner in oktober 2026). Een fellow zit niet in de pool van
  de AIOS (B8).
- De andere nachten van dat blok blijven samen een blok voor één AIOS, ook
  als de nacht van de fellow ertussen valt. De compensatiedagen zijn de twee
  dagen na de laatste van die nachten: blijven zondag en maandag over, dan
  zijn dat dinsdag en woensdag (de keuze van de planner in oktober 2026).
- In de app (0.82.0): de nacht gaat uit het kwartaal zodra de datum
  opgeslagen is. De solver, de harde regels, de punten, ruilen en de
  downloads zien hem dus niet. Een andere datum of geen datum zet de nacht
  terug in zijn blok, met wat de AIOS op dat blok markeerde en hun verlof
  op die dag (0.83.0). Dat kan tot het rooster gepubliceerd is. De AIOS ziet
  op het eigen voorkeurenscherm wanneer de toets is en dat de nacht ervoor
  daarom niet in het blok staat (0.83.0). De nacht moet in het
  kwartaal vallen: een toets op de eerste woensdag hoort bij het vorige
  kwartaal.
- Is het rooster al gemaakt, dan gaat een nacht die terugkomt naar de AIOS
  die de rest van dat blok heeft. Het blok is dan weer heel (0.86.0, de
  keuze van de planner). Ligt de rest van het blok niet bij één AIOS, of
  heeft die AIOS die nacht geblokkeerd of is hij dan afwezig, dan blijft de
  nacht open. De planner ziet dat bij het opslaan en vult hem met de hand
  in. Voor 0.86.0 bleef de nacht altijd open.

## Verzoeken van de AIOS

| Oud formulier | In de app |
|---|---|
| a (antiverzoek) | geblokkeerd, niet op een feestdag |
| (nieuw) | liever niet, ook op een feestdag |
| p (proverzoek) | voorkeur |
| v (verlof) | afwezigheid; op een feestdag wordt dat liever niet |
| n (niet dienstklaar, uit dienst) | Geldig vanaf/tot van het lidmaatschap |

- Per dag en per dienst, zoals in het oude formulier. Een avond- of nachtblok
  geldt als één geheel: wie de maandag blokkeert, blokkeert ook het nachtblok
  zondag tot en met dinsdag (I1). Zo kan iemand ook "liever geen nachten in
  maart" aangeven (I2).
- Vaste dagen zonder dienst (onderwijs, terugkomdag) blokkeert de AIOS zelf
  (I5). Vakantie en verlof geeft de AIOS zelf op voordat het rooster gemaakt
  wordt (I4).
- 50%-regel, als waarschuwing en nooit als weigering (I3): per groep een
  teller met het maximum. Wie in een groep meer dan de helft blokkeert, houdt
  de helft als harde blokkade. Voor het deel erboven mag de solver een
  blokkade negeren als het rooster anders niet rond komt of oneerlijk wordt,
  hoogstens zoveel als die AIOS boven de helft zit: wie 12 van de 20
  blokkeert, met hoogstens 10, kan er 2 kwijtraken. De solver kiest welke.
  Het scherm zegt dat bij de teller, met het aantal, zodat niemand zomaar
  alles blokkeert (de keuze van de planner in oktober 2026). Voor de solver:
  zulke blokkades zwaarder dan liever niet, maar geen harde regel, en per
  groep hoogstens `erboven` (lib/aiosVoorkeur.ts blokkadeTellers).
  - Dagdiensten in het weekend: dagen met geblokkeerd, gedeeld door alle
    weekenddagen van het kwartaal zonder feestdag.
  - Losse avonddiensten op zaterdag: gedeeld door het aantal zaterdagen.
  - Losse nachtdiensten op zaterdag: op dezelfde manier. Het oude formulier
    telde avond en nacht samen; de helft geldt nu per dienst (de keuze van de
    planner in oktober 2026).
  - Avondblokken met minstens één geblokkeerde avond, gedeeld door alle
    avondblokken.
  - Nachtblokken op dezelfde manier.
  - Uitloopdiensten: gedeeld door alle uitloopdiensten van het kwartaal. Het
    oude formulier telde ze niet mee; ze hebben een eigen teller sinds
    oktober 2026 (de keuze van de planner).
  - Verlof en niet dienstklaar tellen niet mee (het oude formulier telde
    alleen de a).
  - Wat niet geblokkeerd kan worden, telt ook niet mee in het totaal: geen
    dienst op een feestdag en geen blok met een feestdag erin (de keuze van
    de planner in oktober 2026). Anders lag de helft te hoog.
  - Wat deze AIOS nooit kan krijgen, telt om dezelfde reden niet mee (2.27.0):
    een dienst buiten Geldig vanaf/tot of in een onderbreking van de
    opleiding, een avond of nacht tijdens het inwerken en een blok dat daarin
    doorloopt. Wie vier van de dertien weken in dienst is, kon die anders
    allemaal blokkeren zonder dat er een waarschuwing kwam.
- Bovenaan het scherm: de parttimedagen (deeltijdpatronen, zoals bij de staf; zie
  harde regel 4 voor wat ze betekenen; per weekdag één tegelijk, want twee
  patronen die een dag delen telden voor de fte dubbel, 0.85.0),
  "4 avonden", "4 nachten", "twee dagdiensten", "Inwerken", een onderbreking van
  de opleiding. Wat de AIOS hier kiest, wordt meteen opgeslagen. Een tekstvak
  voor algemene verzoeken is er sinds 0.97.0 niet meer: de solver deed er niets
  mee en het gaf de indruk dat het gelezen werd.
- De reden bij een dag (0.91.0, de keuze van de planner in oktober 2026): bij
  elke dag die een AIOS zelf op geblokkeerd of liever niet zet, kan de AIOS
  een toelichting geven, niet verplicht en hoogstens 120 tekens. Dat staat
  erbij in het scherm en zegt dat alleen de planner van de AIOS het ziet.
  Het is privé: de planner leest het bij het met de hand aanpassen van het
  rooster (bij elke AIOS die de dienst kan krijgen, de toelichting van die
  dag) en in het voorkeurenoverzicht (Excel, achter de keuze: "geblokkeerd:
  ziek kind"). Het staat nooit in een ruilverzoek, de mail daarvan, de
  kandidaten voor een ruil of op het scherm van een andere AIOS
  (app/api/aios/aiosRuilen.test.ts houdt dat vast). De solver gebruikt het
  niet. Een dag zonder eigen markering heeft geen toelichting: wordt de
  markering weggehaald, dan gaat de toelichting mee.
- Geen voorkeur voor met wie iemand dienst doet (D6, I7).

## Inwerken

- De AIOS vinkt "Inwerken" zelf aan in het voorkeurenscherm en vult een begin-
  en een einddatum in. Niets is vooraf ingevuld. De app controleert dat beide
  data binnen het kwartaal vallen.
- Tijdens de inwerkperiode krijgt de AIOS alleen uitloopdiensten en de
  dagdiensten op zaterdag en zondag, want dan is er hulp aanwezig (B9, H3; de
  keuze van de planner in oktober 2026). Geen dagdienst op een feestdag door
  de week. Na de einddatum kan de AIOS voor alles worden ingepland.
- Bij het aanvinken staat in beeld wat dat betekent.
- Dit is iets anders dan niet dienstklaar (n): dan heeft iemand helemaal geen
  diensten.

## Onderbreking van de opleiding

- Een wetenschappelijke periode of zwangerschapsverlof schort de opleiding op
  (B10, G5, G10). De AIOS geeft een begin- en een einddatum op. Daarin krijgt de
  AIOS geen diensten en die dagen tellen niet mee voor het dienstpercentage.
- Zwanger en wel aan het werk, maar zonder diensten: de AIOS geeft op vanaf
  wanneer ze geen diensten meer doet (niet dienstklaar). Ziekte op het laatste
  moment regelen de AIOS onderling; de planner past het rooster met de hand aan
  (B10, L6, L7).
- Een AIOS die naar een ander ziekenhuis gaat, krijgt een einddatum in Geldig
  vanaf/tot (B7). Diensten in een ander ziekenhuis tellen niet mee (G11).

## Harde regels

De solver breekt deze nooit. Handmatig indelen kan wel, met een waarschuwing,
zoals nu bij een geblokkeerde dag (F8).

In de app (0.77.0): de planner tikt in het rooster op een blok of dienst en
ziet per AIOS wat het zou kosten: welke harde regel erbij komt, wat die AIOS
er markeerde (geblokkeerd, afwezig, parttimedag, liever niet), of het blok
niet meer heel is en het dienstpercentage daarna boven 25%. Kiezen mag toch,
na *Ja, toch indelen*. Wie op die dag niet in de pool zit, kan niet. Een
blok gaat heel of één dag ervan. *Ongedaan maken* zet de laatste wijziging
terug. Onder het rooster staat wat het nog breekt. De regels staan daarvoor
ook in de app zelf, zodat dit werkt zonder de solver (de keuze van de
planner in oktober 2026). Een test houdt die gelijk aan de controle van de
solver.

1. Geen dienst op een geblokkeerde dag, tijdens verlof, tijdens een
   onderbreking of buiten Geldig vanaf/tot. Een uitzondering: het deel boven
   de helft bij de 50%-regel (zie "Verzoeken van de AIOS").
2. Blokken altijd heel. Elke dienst precies één AIOS.
3. Nooit twee diensten op één dag voor dezelfde AIOS.
4. Op de parttimedag geen uitloopdienst. De avond van die dag mag wel, maar
   staat voor die AIOS op liever niet: het avondblok waar de dag in valt dus
   ook (de keuze van de planner in oktober 2026; tot 0.82.0 was het avondblok
   verboden). De AIOS kan er zelf voorkeur of geblokkeerd van maken (de keuze
   van de planner in oktober 2026). Een eigen blokkade daar telt mee voor de
   50%-regel. Wist de AIOS de eigen keuze, dan staat het weer op liever niet.
   De nacht van die dag is een gewone nacht, zonder markering (de keuze van
   de planner in oktober 2026; in 0.82.0 stond hij ook op liever niet). Bij
   ruilen telt het ook zo: een parttimer kan een avond of nacht op de
   parttimedag ruilen.
5. Wie 0,9 fte of meer heeft (een dag om de week vrij, of niets) nooit in het
   nachtblok zondag tot en met dinsdag: dat is voor wie meer dagen vrij heeft
   (F7; tot 0.88.1 gold dit alleen voor 1,0 fte, de keuze van de planner in
   oktober 2026). De codenaam van de regel blijft `5_FULLTIME_NACHTBLOK`.
   Wie geen parttimedagen heeft opgegeven, telt als 1,0 fte. Zijn er te weinig
   AIOS met minder dan 0,9 fte bekend, dan blijven deze nachten leeg. Wie
   ze wel mag doen, krijgt sinds 2.24.0 niet meer nachten dan eerlijk (de
   bovenkant van het eerlijke bereik, zoals Dienstdoende het toont; de keuze
   van de planner in december 2026, na een kwartaal waarin de enige parttimer
   33 nachten kreeg). Bij weinig parttimers blijven dus veel van deze nachten
   leeg; dat accepteert de planner. De pagina waarschuwt vóór het maken
   (1.6.0, `lib/aiosNachtblok.ts`): ze telt per parttimer de eerlijke nachten
   in hele blokken van drie en zegt hoeveel blokken ongeveer leeg blijven, met
   de opdracht te controleren of alle AIOS hun parttimedagen juist hebben
   opgegeven. Tot 2.24.0 waarschuwde ze pas bij meer dan drie blokken per AIOS
   die ze mag doen (de keuze van november 2026), maar de solver hield zich daar
   niet aan. Een opgeknipt blok telt niet mee.
   Wie tijdens een blok wordt ingewerkt of de opleiding onderbreekt, telt voor
   dat blok niet mee. Het is een waarschuwing: het rooster maken kan. De
   regel zelf is niet veranderd.
6. Inwerken: zie hierboven.
7. Geen dienst op een compensatiedag (C8, F6, F7). De compensatie zelf regelt
   het roosterbureau na de publicatie. De app blokkeert die dagen automatisch
   voor de AIOS die de dienst heeft.

   | Dienst | Geen andere dienst op |
   |---|---|
   | Nachtblok zo t/m di | woensdag en donderdag |
   | Avondblok zo t/m di | woensdag |
   | Blok wo t/m vr (avond of nacht) | zaterdag en zondag |
   | Avondblok wo t/m za | zondag |
   | Nachtblok wo t/m za | zondag en maandag |
   | Dag- of avonddienst op zaterdag en dagdienst op zondag (één ervan of allebei) | de vrijdag ervoor en de maandag erna |
   | Losse nacht op zaterdag | de vrijdag ervoor, de zondag en de maandag erna |
   | Dagdienst op een feestdag door de week | de dag ervoor en de dag erna |
   | Losse avond of nacht door de week (een opgeknipt blok, de tweede AIOS op oudjaarsnacht) | de dag erna |

   De avonddienst op zondag hoort bij het avondblok zo t/m di. Daarvoor geldt
   alleen de woensdag van dat blok, niet de vrijdag ervoor en de maandag erna.

8. Valt een compensatiedag op een werkdag die een feestdag is, dan schuift die
   een dag op: een compensatiedag vóór de dienst een dag eerder, een
   compensatiedag na de dienst een dag later. Is dat ook een feestdag, dan nog
   een dag. Voorbeelden: de vrijdag vóór een zaterdagse dagdienst is Koningsdag,
   dan wordt het donderdag. De maandag na een zondagse dagdienst is Tweede
   Paasdag, dan wordt het dinsdag. De donderdag na een nachtblok zo t/m di is
   Hemelvaartsdag, dan wordt het vrijdag. De feestdag zelf is dan geen
   compensatiedag meer.
9. Rust (F1, F2, F3): minstens 14 uur tussen het eind van een dienst en het
   begin van de volgende. Na een nachtblok van drie of vier nachten 46 uur.
   Hoogstens 7 nachten achter elkaar. Met de tijden hierboven volgt dat bijna
   altijd al uit regel 7, maar niet als regel 8 een feestdag vrijgeeft: na een
   nachtblok zo t/m di dat op woensdag Koningsdag eindigt, mag er op die
   woensdag toch geen dienst komen. Een ruil mag deze regels ook niet breken
   (L3). De regels 7, 8 en 9 lopen door over de grens van het kwartaal (sinds
   0.111.0): wie het laatste nachtblok van het vorige kwartaal op de
   dinsdag voor de start deed, heeft de woensdag en donderdag vrij en 46 uur
   rust. De app geeft de solver per AIOS de diensten van de laatste acht dagen
   van het vorige kwartaal van de pool mee.
   Ook vooruit (sinds 0.805.0): bestaat het rooster van het volgende kwartaal
   al (gegenereerd of gepubliceerd), dan kijkt de controle van de app ook naar
   de eerste acht dagen daarvan. Een ruil of een wijziging met de hand in de
   laatste dagen van dit kwartaal mag de rust of de compensatiedagen daar niet
   breken. De solver krijgt dit niet mee: die maakt één kwartaal tegelijk.
   Maak je een kwartaal opnieuw nadat het volgende al bestaat, dan toont de
   roosterpagina wat er over de grens niet klopt.

Het gemiddelde van 46 uur per week over een jaar (F5) bewaakt het roosterbureau
met de compensatiedagen; de app kent de uren overdag niet (F9).

## Eerlijkheid

- Dienstpercentage = punten / (werkdagen in de periode x fte). Werkdagen zijn
  maandag tot en met vrijdag zonder de feestdagen. Eén avond-,
  nacht- of dagdienst per week is dan 20% bij 1,0 fte en 25% bij 0,8 fte (C4).
  Verlof en ziekte tellen als gewone werkdag, een onderbreking van de opleiding
  niet (G5). Uitloopdiensten tellen mee (0,2).
- FTE volgt uit de parttimedagen die de AIOS zelf opgeeft: elke week één dag is
  0,8, om de week één dag is 0,9, geen parttimedag is 1,0. Een patroon dat maar
  een deel van het kwartaal geldt, telt naar rato. Een parttimedag heeft altijd
  een vaste weekdag: een variabele parttimedag komt niet voor.
- De grens uit het opleidingsplan (G1): "ten hoogste 20% van de arbeidsduur van
  de totale opleiding, met een maximum van 25% per opleidingsjaar". De app telt
  alleen wat in dit ziekenhuis gedaan is (G11, O3). Boven 25% is een
  waarschuwing, geen weigering (G6). Ook een ruil mag erboven (L4).
  De solver zelf gaat er sinds 2.24.0 nooit boven (de keuze van de planner in
  december 2026, na een rondgang waarin de enige parttimer 64,5% kreeg): wie
  op 25% van dit kwartaal zit, krijgt van de solver niets meer. Wat vooraf is
  ingevuld, blijft staan, ook als het erboven komt. Met de hand en bij een
  ruil blijft het een waarschuwing.
- De app weet niet wanneer iemands opleidingsjaar begint. Daarom geldt de
  waarschuwing boven 25% over het kwartaal en ook over dit kwartaal en de
  drie ervoor samen (de keuze van de planner in oktober 2026): alle punten
  gedeeld door alle werkdagen keer fte. In de app (0.82.0): een eerder
  kwartaal telt als het gepubliceerd is en de AIOS erin zat, met het rooster
  zoals het nu is. Een kwartaal van vóór het eerste kwartaal in de app komt
  uit de ingelezen geschiedenis: drie van de maanden, de nieuwste eerst,
  zolang ze er zijn, tegen de werkdagen van dat kwartaal en de ingelezen
  fte. De planner ziet het onder het percentage van het kwartaal, de
  publicatie waarschuwt erover en de AIOS ziet het bij het eigen rooster
  (lib/aiosJaarPercentage.ts). Bij een wijziging met de hand telt alleen het
  kwartaal.
- Iedereen doet naar rato evenveel (G8, H3): het doel is voor iedereen hetzelfde
  percentage. Eerlijkheid gaat voor liever niet, zoals bij de achterwacht (de
  keuze van de planner in oktober 2026): liever niet en voorkeur beslissen
  waar de verdeling de keuze laat. Een tekort of overschot schuift door naar de volgende periode,
  zoals bij de achterwacht (H4, H5, G13). Het doel telt alleen de dagen waarop
  iemand diensten kan doen, zodat wie niet dienstklaar was dat later niet
  hoeft in te halen.
  Het eerlijke deel telt wel alle diensten van het kwartaal, ook de diensten
  die leeg blijven: de nachtblokken zondag tot en met dinsdag die geen
  parttimer meer kan doen en wat door de grenzen van 2.24.0 leeg blijft. Een
  lege dienst wordt zo een saldo dat niemand kan inhalen. Opgeteld over alle
  AIOS groeit het saldo elk kwartaal met het aantal lege diensten, en het
  daalt nooit, want elke dienst is er maar één keer. Gemeten in december 2026
  (20 AIOS, drie kwartalen achter elkaar, het saldo doorgeschoven): bij 10
  parttimers bleven 9, 3 en 0 nachten leeg en stopte het nachtsaldo opgeteld
  op 12. Het saldo verhoogt de grens van de parttimers, zodat de lege nachten
  vanzelf gevuld raken. Bij 5 parttimers bleven 24, 24 en 15 nachten leeg en
  liep het op tot 24, 48 en 63, de hoogste fulltimer 8,4 nachtdiensten extra.
  Het helpt dan ook niet wie de minste nachten kreeg: zolang er nachten leeg
  blijven, zit iedereen onder het eerlijke deel en maakt het de solver niet
  uit wie de nachten krijgt. De keuze van de gebruiker in december 2026 (optie
  A): zo laten, omdat er genoeg parttimers zijn. Na het eerste echte kwartaal
  met deze grenzen kijken of het aantal lege nachten daalt. Zo niet, dan staat
  het rekenen over de gevulde diensten in docs/todo.md.
- Avonden, nachten en dagdiensten in het weekend en op feestdagen worden elk
  apart eerlijk naar fte verdeeld, met een streefbereik per soort (H1). Nachten
  zijn het zwaarst en wegen het meest (H2). Voor wie inwerkt, telt het
  streefbereik voor avonden en nachten naar rato van het deel van het kwartaal
  na de inwerkperiode.
- Feestdagdiensten eerlijk over de jaren, zoals bij de achterwacht: het aantal,
  niet welke feestdag (J2).
- Hoe lang de solver zoekt, kiest de planner: 10, 15 of 30 minuten of zelf
  een aantal minuten tot een uur, standaard 10 (0.902.0). Gemeten in oktober
  2026 met 30 AIOS: 2 minuten gaf 5,6% tot 17,6%, 5 minuten 9,1% tot 15,6%,
  10 minuten 10,0% tot 11,7%. Na het maken staat erbij of de solver klaar was
  of dat de tijd op was. In *Dienstdoende* staan de punten en het percentage
  naast het aantal diensten: eerlijk is op punten naar fte.
- Ook elke soort apart is eerlijk verdeeld (0.103.0): nachten, dagdiensten,
  avonden in het weekend, avonden door de week en uitloopdiensten. Sinds
  0.903.0 toont *Dienstdoende* per AIOS en per soort het eerlijke bereik als
  een gestippeld vak achter het balkje: de hele getallen rond het aandeel dat
  de solver uitrekent (4,6 nachten is 4 of 5, een schuld van vroeger is 0).
  Buiten het vak staat ▲ of ▼ en boven de tabel wie meer of minder heeft dan
  eerlijk, in woorden. Sinds 2.4.0 in de vorm van de achterwacht (2.3.0): het
  bereik tussen blokhaken onder de balk, het vak een halve dienst ruimer en
  nooit onder 0, rode pijlen, bij feestdagen geen vak en geen pijl (de keuze
  van de planner), en in plaats van de lijst boven de tabel een laatste kolom
  *Eerlijk* ("goed", of in rood "4 nachten tekort"). Gemaakt voor 1920 pixels.
- De planner ziet vóór het genereren hoeveel punten het kwartaal heeft: Q3 2026
  heeft 195 punten (nachten 91, avonden 65, dagdiensten 26, uitloopdiensten 13),
  dus de AIOS hebben samen minstens 12 fte nodig om onder gemiddeld 25% te
  blijven.
- In het overzicht van de planner een kolom met het dienstpercentage per AIOS,
  met een balkje: groen onder 25%, rood daarboven (G13). De AIOS ziet het eigen
  percentage bij de publicatie (G12).
- Geschiedenis van vóór de app: bij de eerste AIOS-periode een import per AIOS
  van het aantal diensten per soort en de feestdagen van de afgelopen jaren, uit
  Excel (G9, O3, O4), zoals de beginsaldi bij de achterwacht.
- In de app (0.79.0): de planner downloadt een sjabloon met een rij per AIOS
  en vult in: nachten, avonden door de week (0,6 punt), avonden in het weekend,
  dagdiensten, uitloopdiensten, hoeveel daarvan op een feestdag, de
  gemiddelde fte en over hoeveel maanden (de keuze van de planner in oktober
  2026: aantallen per soort). De app vergelijkt dat met het gemiddelde naar
  fte keer maanden van iedereen in het bestand: wie meer punten deed, krijgt in
  het eerste kwartaal in de app minder, en net zo voor feestdagdiensten. Vóór
  het bewaren staat per AIOS in woorden wat het betekent. Daarna rekent de app
  elk kwartaal zelf door: het doel dat de solver gaf min wat de AIOS deed in
  het vorige gepubliceerde kwartaal, zoals het rooster nu is. Per AIOS staat
  bij het rooster wat die meeneemt. Dat doel bevat al wat de AIOS uit het
  kwartaal ervoor meenam: niets telt twee keer. Een rij met meer
  feestdagdiensten dan diensten samen weigert de import, want een
  feestdagdienst is ook bij zijn soort geteld (0.85.0).

## Ruilen

- AIOS ruilen onderling, zonder goedkeuring van de planner (L1, L2): een heel
  blok of een losse dienst uit een blok. Alleen een gelijkwaardige ruil.
- Een ruil mag de harde regels niet breken (L3), wel de 25% (L4). Wie inwerkt,
  ruilt alleen wat die mag doen (L5).
- Gelijkwaardig (de keuze van de planner in oktober 2026): blokken worden niet
  opgesplitst. Een avond- of nachtblok ruil je tegen een blok van dezelfde
  soort en vorm. Het blok van vier mag uit elkaar: het blok woensdag tot en met
  vrijdag en de losse zaterdag ruil je apart. De twee dagdiensten van een
  weekend ruil je per stuk. Een losse dienst ruil je tegen een gelijkwaardige:
  een dagdienst en een avonddienst in het weekend zijn gelijkwaardig aan
  elkaar, verder nacht tegen nacht en uitloopdienst tegen uitloopdienst.
  Een nachtblok met een nacht minder (door de voortgangstoets of de tweede
  oudejaarsnacht) ruil je tegen elk nachtblok van dezelfde vorm, ook al krijgt
  een van de twee AIOS er dan een nacht bij (de keuze van de planner in de
  audit van 0.85.0).
- In de app (0.80.0): op de eigen pagina kiest de AIOS een eigen dienst of
  blok dat nog komt en ziet alleen de gelijkwaardige diensten van collega's
  waarmee de ruil voor allebei binnen de harde regels blijft. Eigen
  blokkades met de hand tellen dan niet: die geeft de AIOS zelf op. De
  collega keurt goed of wijst af, met een reden als die wil. De aanvrager kan
  intrekken. Een verzoek wordt ingetrokken (er is geen status vervallen meer,
  0.102.0) als een van de diensten intussen bij iemand anders is, als de
  planner een dienst met de hand wijzigt, als de publicatie wordt
  ingetrokken of als een van de diensten al is geweest (2.27.0). Ruilen kan alleen bij een definitief rooster. De mail over een
  verzoek noemt de aanvrager niet, zoals bij de achterwacht. Gaat de ruil door,
  dan krijgen de aanvrager en de collega een bevestiging en het Roosterbureau
  één mail met de twee en de planner in de CC. Na 6 tot 7 dagen (09:00 naar
  beneden afgerond) krijgt de collega een herinnering, ook met een knop voor de
  aanvrager en de planner. De planner ziet alle verzoeken op de pagina van de
  periode, met of de collega ze al heeft geopend.

## SEH-plek en klinische-echoplek

Ontwerp van december 2026, afgesproken met de gebruiker. Nog niet gebouwd en
nog niet in de bouwvolgorde: eerst de punten onder "Nog open".

Het verdelen van deze plekken ligt bij de chiefs. De chief is de planner van
de AIOS en maakt ook het stagerooster. Het roosterbureau krijgt de plekken in
de Excel van het rooster.

### Wat het is

- Per reguliere werkdag één SEH-plek (de hele werkdag) en één
  klinische-echoplek (de middag). Geen plekken op zaterdag, zondag, een
  feestdag en de dag van de voortgangstoets.
- Beide plekken moeten bezet zijn. Lukt dat niet, dan blijft de plek leeg en
  houdt dat het publiceren tegen, zoals een lege dienst (D2). De chief vult
  hem dan met de hand.
- Een plek is geen dienst: geen punten en niet in het dienstpercentage. SEH en
  echo hebben elk een eigen telling en elk een eigen eerlijke verdeling.
- Alleen AIOS uit de pool.

### Wie een plek kan krijgen

Harde regels. Zoals de andere harde regels van de AIOS staan ze straks op drie
plekken: aios-solver/model.py, aios-solver/controle.py en lib/aiosRegels.ts.

1. SEH alleen op een dag zonder enige dienst, ook geen uitloopdienst.
2. Echo niet op een dag met een nachtdienst.
3. Geen plek op een dag die harde regel 7 en 8 vrijhouden van diensten. Kiest
   het roosterbureau één van twee dagen als compensatie, zoals de vrijdag of
   de maandag rond een weekenddienst, dan blijven beide dagen vrij van
   plekken.
4. Geen plek op een dag van afwezigheid, op een parttimedag en tijdens een
   onderbreking van de opleiding.
5. Geen losse plek tijdens de inwerkperiode. Die bestaat uit een aantal
   stages, waaronder een SEH-stage, en wordt niet onderbroken door losse
   SEH-dagen of echomiddagen. Het is dezelfde periode als *Inwerken*
   hierboven, en het stagerooster is leidend: de data komen dan uit het
   stagerooster en niet meer van de AIOS zelf.
6. Hoogstens één plek per AIOS per dag.

Zachte regel: echo op een dag met een uitloop- of avonddienst alleen als het
niet anders kan. In de solver weegt dat zwaar.

### SEH-stage

- Wie SEH-stage heeft, heeft elke werkdag van die stage de SEH-plek. Die dagen
  staan vooraf vast en tellen niet mee voor de eerlijkheid. Dat geldt ook
  voor de SEH-stage binnen de inwerkperiode.
- Kan de AIOS met SEH-stage op een dag niet, om welke reden dan ook die in de
  app staat (een parttimedag, afwezigheid, een dienst of een compensatiedag),
  dan vult de app de SEH-plek die dag met een ander. Voor die ander telt het
  wel mee.

### Eerlijk

- SEH en echo elk apart, naar rato van de parttimefactor en de aanwezigheid in
  het kwartaal. Niet als aanwezig tellen: de inwerkperiode, niet dienstklaar,
  een onderbreking van de opleiding en de tijd van een SEH-stage (dan staat
  de AIOS al elke werkdag op de SEH en hoeft dat later niet in te halen).
  Afwezigheid (vakantie) verlaagt het doel niet, zoals verlof bij de
  diensten (G5).
- Een tekort of overschot schuift door naar het volgende kwartaal, zoals bij de
  diensten: het doel min wat de AIOS deed. Het saldo begint op 0 in het eerste
  kwartaal met plekken: er wordt geen geschiedenis ingelezen.

### Ruilen en wijzigen met de hand

- Landt een geruilde dienst op een dag waarop de AIOS een plek heeft, dan gaat
  de ruil alleen door als de ander die plek kan overnemen volgens de regels
  hierboven. De plek gaat dan naar de ander. Kan dat niet, dan weigert de app
  de ruil. Het verschil in de telling schuift door naar de volgende periode.
- AIOS mogen ook een plek onderling ruilen, los van een dienst, zolang de
  ruil de regels hierboven niet breekt: geen dienst en geen compensatie op
  die dag bij wie de plek krijgt.
- Wijzigt de chief met de hand iets dat een plek breekt, dan is dat een
  waarschuwing, zoals bij de andere harde regels.

### Het stagerooster

- De chief maakt het stagerooster. Het dienstrooster is er deels mee
  verweven, vandaar de wens voor een eigen module.
- Eerste versie: de chief legt per AIOS de stages vast (van, tot, welke stage)
  en de app leidt eruit af wat ze voor de plekken betekenen: de SEH-stage en
  de inwerkperiode. Stages plannen in de app staat in docs/todo.md.
- Wie niet dienstklaar is, werkt wel en heeft een eigen stagerooster, met
  onder andere een SEH-stage. Die SEH-dagen staan dus ook vast. Niet
  dienstklaar afleiden uit het stagerooster staat in docs/todo.md.
- Het stagerooster bevat alle AIOS, ook wie (nog) geen diensten doet: wie
  korter dan 14 maanden in opleiding is en wie niet dienstklaar is. Uit het
  stagerooster blijkt wie op de SEH staat, zodat de app voor die dagen
  niemand anders zoekt. De pool bepaalt alleen wie diensten en losse plekken
  krijgt.
- Iedereen in het stagerooster krijgt toegang, ook wie geen diensten doet: de
  eigen stages inzien en voorkeuren voor het stagerooster opgeven (de keuze
  van de gebruiker in december 2026).
- Looptijd: wisselt, maar overlapt altijd minstens het volgende kwartaal van
  het dienstrooster, dus minstens 4 maanden vooruit. Het stagerooster is een
  eigen tijdlijn naast de kwartalen; het dienstrooster raadpleegt het.
- Stages: ongeveer 10 tot 12 soorten. Een stage duurt 1 tot 8 weken of
  langer, met wisselende data. Elke stage heeft een eigen maximum aan AIOS
  tegelijk.
- Voorkeuren komen voort uit het persoonlijke opleidingsplan, een wisseling
  van differentiatie of het inhalen van competenties na langdurige
  afwezigheid. De deadline is idealiter een maand voor de start.
- Ongeveer 10 AIOS doen (nog) geen diensten en komen erbij.

### In de app

- De AIOS ziet de eigen plekken op de eigen pagina en in de mail bij het
  publiceren.
- De plekken gaan mee in de Excel naar het roosterbureau.
- De solver van de AIOS verdeelt de plekken in een aparte stap nadat de
  diensten vastliggen. Het dienstrooster zelf verandert daardoor niet.

## In de app

- Een pool van het type AIOS, met eigen diensttypes (UD, DD, AD, ADW, ND) die
  elk een code, tijden en punten hebben. Per dag de diensten die er die dag
  zijn. De tweede AIOS op oudjaarsnacht wordt een tweede dienst op die nacht,
  zodat elke dienst één AIOS houdt.
- Een blok is een eigen rij (shift_block): avond of nacht, zo t/m di, wo t/m vr
  of de losse zaterdag. Elke avond- en nachtdienst hoort bij een blok
  (`shift_slot.shift_block_id`).
- De periode van een AIOS-pool is een kwartaal van woensdag tot dinsdag, geen
  ISO-weken.
- Eigen code (de keuze van de planner in oktober 2026): na de inlogpagina heeft
  de AIOS eigen pagina's, routes en code. Wat de AIOS van de achterwacht nodig
  heeft, wordt gekopieerd en niet aangepast, zodat code die bij de achterwacht
  werkt niet ineens breekt. Gedeeld zijn alleen de inlog, de database en het
  Gmail-account (docs/development/diensten.md, "Copied, not changed").
- Een eigen solver voor de AIOS, in een eigen container, los van die van de
  achterwacht. De solver van de achterwacht blijft ongewijzigd. Eén beslissing
  per blok in plaats van per dag.
- Het voorkeurenscherm toont per dag de diensten die er die dag zijn, met de
  blokken als één vak. Leesbaar op 375 pixels breed. Een vak van een
  parttimedag of afwezigheid toont ook de stand, zodat het zonder kleur te
  lezen is: PT✕ (de uitloopdienst, vast), PT~ (de avond, liever niet en aan
  te passen), AF✕ en AF~ (afwezig op een feestdag) (0.85.0). Wat een feestdag
  betekent (niet blokkeren, ook geen blok met een feestdag erin, afwezigheid
  wordt liever niet) staat in een eigen kader, bij de diensten en bij de
  afwezigheid (0.73.0).
- De planner en de beheerder downloaden twee overzichten (0.73.0):
  voorkeuren per dienst (een rij per dienst, een kolom per AIOS, sinds 0.98.0
  met bovenaan vijf regels "Verzoek: ..." met 4 avonden, 4 nachten, twee
  dagdiensten, inwerken en onderbreking, want het bestand is ook de back-up en
  de import leest ze terug; sinds 0.99.0 ook de regels "Parttime 1", "Parttime 2" met
  de parttimedagen, die de import toevoegt bij een AIOS zonder, en als probleem
  meldt bij een AIOS met andere) en verzoeken per AIOS (4 avonden, 4 nachten, twee dagdiensten, inwerken,
  onderbreking, parttimedagen, afwezigheid en de tellers).
- Mail: één mailaccount voor beide roosters, hoogstens 100 tot 150 mails per dag
  als beide tegelijk uitnodigen (N5). De AIOS hebben een eigen stroomadres (N1, de
  keuze van de planner in oktober 2026). Sinds 0.105.0 kan dat hetzelfde postvak zijn
  als dat van de achterwacht: elke bijlage zegt in het veld `dienst` van wie ze is,
  zodat één stroom beide bedient. Dat stelt de beheerder in op de pagina van een periode
  van de AIOS. Ook de mails over ruilen gaan via die stroom (0.80.0). De lijst met adressen van de AIOS staat bij de
  planner (N2). Geen kopie voor de opleider (N4). Herinneringen gaan ook
  vanzelf, een week en een dag voor de deadline, net als bij de achterwacht
  (0.73.0). De planner kan ze per periode pauzeren.
- Het AIOS-rooster houdt geen rekening met de achterwacht en andersom (M1 tot en
  met M5). Fellows doen bij de AIOS alleen de ondersteuning op zaterdag en de
  nacht voor de voortgangstoets (M4).

## Bouwvolgorde

Elke stap wordt een eigen versie. Het rooster van de achterwacht blijft
ongewijzigd. Voor het eerste kwartaal (6 januari 2027) moeten stap 2 en de
accounts uit stap 5 eind oktober klaar zijn, zodat de AIOS hun voorkeuren voor
11 november kunnen opgeven. Stap 3 en 4 moeten half november klaar zijn.

1. AIOS-pool, het kwartaal van woensdag tot dinsdag, de vijf diensten met
   blokken en punten.
2. Het voorkeurenscherm voor de AIOS.
3. Het AIOS-model in de solver, met een test en een mutatie per harde regel.
4. Voor de planner: genereren, het rooster per blok, handmatig aanpassen en
   publiceren. Ruilen daarna.
5. AIOS-accounts aanzetten: eerst op de testinstallatie, dan in productie.
   Aan sinds 0.81.0, in beide tegelijk: de beheerder test het eerst zelf op
   de testinstallatie (de keuze van de beheerder in oktober 2026).

## Nog open

Het dienstrooster: niets. De voortgangstoets en het opleidingsjaar zijn in
oktober 2026 beslist (zie "Voortgangstoets" en "Eerlijkheid").

De SEH-plek en de klinische-echoplek (december 2026):

Na te vragen door de chief:

- Kan wie niet dienstklaar is naast de eigen SEH-stage ook losse SEH-dagen of
  echomiddagen krijgen? Voorstel: nee, zoals in de inwerkperiode.
- Kan een zwangere AIOS zonder diensten losse SEH-dagen of echomiddagen
  krijgen?
- Welke stages maken iemand helemaal niet beschikbaar voor een plek, zoals een
  stage buiten het ziekenhuis?

Over het stagerooster zelf:

- Na te vragen door de chief: hoeveel soorten stages er precies zijn, met hun
  maximum.
- Een voorbeeld van het huidige stagerooster volgt (geanonimiseerd, buiten de
  repository).
- Nog te beslissen: de deadline voor de voorkeuren. Een maand voor de start
  van de stages is te laat voor het dienstrooster: dat wordt tussen 8 en 4
  weken voor het kwartaal gemaakt en moet dan al weten wie inwerkt en wie op
  de SEH staat.
- Nog te beslissen: hoe een voorkeur eruitziet (welke stage, een gewenste
  periode, een reden uit een vaste lijst en een korte toelichting) en dat er
  geen medische details in horen.
- Nog te beslissen: plant de chief de stages voorlopig met de hand, met de
  voorkeuren ernaast? Plannen door de app staat in docs/todo.md.
