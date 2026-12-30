# Mail versturen via Gmail en Power Automate

De app stuurt zelf geen mail naar deelnemers. Ze maakt de mails klaar met naam en
adres, versleutelt ze en stuurt ze via Gmail naar één stroom in Power Automate. De
stroom verstuurt ze vanuit de gedeelde mailbox. Gmail ziet geen namen, adressen of
persoonlijke links. Eén stroom bedient de achterwacht en de AIOS, met dezelfde sleutel.

> **Kom je van een versie voor 2.102.0?** Dan werkten je diensten misschien nog met
> codenamen en een Excelbestand met adressen. Dat kan niet meer. Een dienst verstuurt
> pas weer mail als van iedereen de naam en het adres in de app staan en je de lijst
> hebt bevestigd. Begin bij *Codenamen omzetten in namen*.

## Codenamen omzetten in namen

Alleen nodig als je bijwerkt van een versie waarin een dienst nog codenamen had. Een
nieuwe installatie werkt meteen met namen. De planner van de dienst kan dit doen, de
beheerder ook.

1. Maak een back-up (beheerder, *Back-up*).
2. Open *Namen en adressen*. Vul per persoon de voornaam, het tussenvoegsel met de
   achternaam en het e-mailadres in. Kopieer de adressen uit het oude Excelbestand, typ
   ze niet over. Wat je in een eerdere versie al had ingevuld, staat er nog. Er
   verandert nog niets op de schermen.
3. Is iedereen compleet, kies dan *Bekijk de lijst*. Je ziet van iedereen welke
   codenaam welke naam wordt, met het adres. Leg die lijst één keer naast het oude
   Excelbestand. Een adres dat geldig is maar van iemand anders, ziet alleen jij.
4. Klopt alles, kies dan *De lijst klopt, zet om*. Alle codenamen van die dienst worden
   in één keer namen, ook in oude roosters en berichten. Het rooster, de voorkeuren, het
   saldo en de links blijven bij dezelfde persoon. In het logboek blijven oude regels
   zoals ze waren.

Tot die tijd verstuurt de app voor deze dienst niets: geen uitnodigingen,
herinneringen, ruilmails of *Link kwijt?*. Ruilmails wachten en gaan daarna alsnog, als ze
niet ouder zijn dan zeven dagen. De andere dienst merkt er niets van. De back-up per mail
en het herstel van het wachtwoord van de beheerder gaan gewoon door.

Wie weg is en geen naam in de app heeft, houdt in oude roosters de codenaam.

**Terug naar codenamen kan niet in de app.** De enige weg terug is versie 2.33.0
installeren. Die zet de codenamen vanzelf terug zodra ze start en stuurt weer leesbare
mails naar de oude stroom. Houd de oude stroom en het Excelbestand daarom nog een paar
weken. Oude berichten in de app en in het logboek kunnen dan nog wel namen noemen. Ga
nooit verder terug dan 2.33.0: een oudere versie zet de codenamen niet terug en zou echte
namen leesbaar via Gmail versturen. Ga je daarna weer vooruit, dan staan de
namen er vanzelf weer.

De oude stroom luistert naar het onderwerp `DIENSTROOSTER-VERZENDLIJST`, deze stroom naar
`DIENSTROOSTER-VERSLEUTELD`. Ze kunnen dus naast elkaar aan staan met hetzelfde
Gmail-account. De app stuurt nooit meer iets naar de oude.

## Zo loopt een mail

1. De app maakt de mails klaar met naam en adres, versleutelt ze en stuurt ze
   via Gmail naar de mailbox van de stroom.
2. De stroom geeft de bijlage aan het Office Script, dat hem ontsleutelt.
3. De stroom verstuurt elke mail vanuit de gedeelde mailbox.
4. De stroom mailt de uitslag terug naar het Gmail-account. Daar staan alleen
   nummers in, geen namen.
5. De app leest die mail na een half uur, daarna nog eens na een half uur en
   vervolgens elk uur tot een dag voorbij is. Bij *Versturen* staat of het
   gelukt is, wie geen mail kreeg of waarom er niets is verstuurd.

## Stap 1. Gmail klaarzetten

Gebruik een apart Gmail-account, alleen voor Dienstrooster.

1. Zet in dat Google-account *Verificatie in 2 stappen* aan (*Beveiliging*).
2. Maak daarna een *app-wachtwoord* aan (*Beveiliging*, *Verificatie in 2 stappen*,
   *App-wachtwoorden*). Google toont 16 letters in groepjes van vier.
3. Log in de app in als beheerder en kies *Account en beheer*, *Mailinstellingen*. Vul het
   Gmail-adres, het app-wachtwoord en per dienst het adres in waar de stroom op let.
   Gebruik voor beide diensten hetzelfde adres: het is één stroom.
4. Vul ook per dienst het contactadres van de planner in. Dat staat onderaan de mails.

Bij *Opslaan* logt de app meteen in bij Gmail. Lukt dat niet, dan zie je waarom. Het
wachtwoord wordt versleuteld bewaard en nooit meer getoond.

De server moet naar buiten kunnen verbinden met `smtp.gmail.com` op poort 465 voor het
versturen en met `imap.gmail.com` op poort 993 voor de bevestigingen van de stroom.

## Stap 2. Het Office Script

1. Maak een Excelbestand op een plek waar de stroom bij kan. Het bestand blijft
   leeg: het is alleen nodig om het script te kunnen starten.
2. Open het in Excel op het web en kies *Automatiseren*, *Nieuw script*.
3. Plak de hele inhoud van
   `docs/power-automate/dienstrooster-ontsleutelen.ts` en sla het op.

## Stap 3. De stroom

Maak een *Geautomatiseerde cloudstroom* met deze stappen. Zet bij elke stap met
een slotje (🔒) in *Instellingen* de *Beveiligde invoer* en *Beveiligde uitvoer*
aan. Anders staan de namen en adressen 28 dagen leesbaar in de
uitvoeringsgeschiedenis.

1. **Wanneer een nieuwe e-mail binnenkomt in een gedeeld postvak (V2).** Van:
   het Gmail-adres. Onderwerpfilter: `DIENSTROOSTER-VERSLEUTELD`. Alleen met
   bijlagen: ja. Bijlagen opnemen: ja.
2. **Variabele initialiseren**: `postvak` (tekst), het adres van de gedeelde
   mailbox. Nog een: `rapport` (matrix), leeg. En `appAdres` (tekst), het Gmail-adres
   uit punt 1.
3. **E-mail verplaatsen (V2)** naar een map voor verwerkte mails.
4. **Samenstellen**, met de naam `Bijlage`. Laat deze stap ook lopen als het verplaatsen
   mislukt (*Uitvoeren na*):

   ```
   base64ToString(first(triggerOutputs()?['body/attachments'])?['contentBytes'])
   ```

5. **Werkbladen ophalen** (Excel Online), met hetzelfde bestand als de volgende stap.
   Met de uitkomst gebeurt niets. In de proef gaf *Script uitvoeren* steeds
   *BadGateway* en met deze stap ervoor werkte het. Kies ook hier *Exponentieel*, 4
   keer, met een interval van `PT20S`.
6. 🔒 **Script uitvoeren** (Excel Online), met de naam `Script uitvoeren`. Kies het bestand
   en het script uit stap 2. Laat deze stap ook lopen als *Werkbladen ophalen* mislukt
   (*Uitvoeren na*). `sleutel`: de sleutel uit de app. `bijlage`:
   `outputs('Bijlage')`. Kies bij *Instellingen* het beleid voor opnieuw
   proberen *Exponentieel*, 4 keer, met een interval van `PT30S`.
7. 🔒 **Samenstellen**, met de naam `Lijst`:
   `json(outputs('Script_uitvoeren')?['body/result'])`
8. **Samenstellen**, met de naam `Te oud` (vanaf 2.101.0). Een bericht van meer dan twee dagen
   oud wordt niet meer verstuurd. Anders kan iemand die bij de mailbox kan een oud bericht
   opnieuw aanbieden en krijgt iedereen die mails nog een keer. De tijd staat in het
   versleutelde deel, dus niemand kan hem aanpassen:

   ```
   less(ticks(outputs('Lijst')?['verstuurd_op']), ticks(addHours(utcNow(), -48)))
   ```

9. **Toepassen op elk** (`Berichten`) over
   `if(outputs('Te_oud'), json('[]'), outputs('Lijst')?['berichten'])`, zonder
   gelijktijdigheid:
   - 🔒 **Een e-mail verzenden vanuit een gedeeld postvak (V2)**, met de naam `Versturen`.
     Aan: `items('Berichten')?['aan']`. Cc: `items('Berichten')?['cc']`. Onderwerp:
     `items('Berichten')?['onderwerp']`. Tekst: `items('Berichten')?['html']`.
   - Bij *geslaagd*: **Toevoegen aan matrixvariabele** `rapport`:
     `concat('1#', string(items('Berichten')?['nr']))`
   - Bij *mislukt* en *time-out*: hetzelfde met `'0#'` in plaats van `'1#'`.
10. **Samenstellen**, met de naam `Uitslag`. Laat deze stap altijd lopen: *geslaagd*,
   *mislukt*, *overgeslagen* en *time-out*:

   ```
   if(equals(actions('Script_uitvoeren')?['status'], 'Succeeded'), if(equals(actions('Te_oud')?['status'], 'Succeeded'), if(equals(outputs('Te_oud'), true), '!OUD', join(variables('rapport'), ',')), '!LEZEN'), concat('!SCRIPT:', uriComponent(take(string(coalesce(outputs('Script_uitvoeren')?['body'], '')), 500))))
   ```

11. **Een e-mail verzenden vanuit een gedeeld postvak (V2)**, met de naam
   `Terugmelding`. Aan: `variables('appAdres')`. Gebruik niet het adres
   uit de bijlage: dan bepaalt de afzender van een nagemaakte mail waar de uitslag heen gaat. Onderwerp:
   `DIENSTROOSTER-TERUGMELDING`. Tekst:

   ```
   [[@{json(outputs('Bijlage'))?['terugmeld_code']}|@{outputs('Uitslag')}]]
   ```

   Zet er een **Voorwaarde** omheen. Alleen een echte code van de app mag terug:

   ```
   and(equals(length(json(outputs('Bijlage'))?['terugmeld_code']), 64), equals(length(uriComponent(json(outputs('Bijlage'))?['terugmeld_code'])), 64))
   ```
12. Handig, niet verplicht: een mail naar de gedeelde mailbox als `Uitslag` met `!`
    begint of `0#` bevat, en een stap die de verzonden items naar een eigen map
    verplaatst. Zet ook bij die stappen de beveiligde invoer en uitvoer aan, want in de
    verzonden items staan namen.

**Een gedeelde mailbox** vraagt twee rechten voor het account van de stroom: *Volledige
toegang* en *Verzenden als*. Dat regelt de beheerder van Exchange. Iedereen met toegang tot
die mailbox kan de verzonden mails lezen. Houd die groep klein.

## Stap 4. De sleutel en het proefbericht

Dit doet de beheerder, onderaan *Namen en adressen*. Het kan al voordat de codenamen zijn
omgezet, dus test de stroom eerst.

1. **Sleutel maken.** Zet hem in de stap *Script uitvoeren*. Beide diensten gebruiken
   dezelfde sleutel.
2. **Proefbericht sturen.** Dat gaat naar het contactadres van de planner. Kies na een
   kwartier *Kijk of er een bevestiging is*.

Bovenaan dat onderdeel staat wat er nog ontbreekt.

**Het adres van het roosterbureau** staat sinds 2.103.0 boven de lijst met namen. De planner vult
het in voor de eigen dienst, de beheerder kan het voor beide. Zonder dit adres kun je de
codenamen niet omzetten.

**Een tweede installatie om te testen** mag hetzelfde Gmail-account en dezelfde stroom
gebruiken als de sleutel ook dezelfde is. Met een eigen sleutel heeft ze een eigen stroom
nodig. Laat die op een ander adres letten, anders krijgt elke stroom ook de mails van de
andere en kan hij ze niet openen.

## Wat er gemaild wordt

- **Uitnodigingen en herinneringen** voor de voorkeuren. Herinneringen gaan vanzelf 7 dagen
  en 1 dag voor de deadline, tussen 09:00 en 10:00, alleen naar wie nog niet heeft
  ingediend. Wie in de 24 uur ervoor al een herinnering kreeg, wordt overgeslagen.
- **Het rooster.** Bij voorlopig publiceren krijgt iedereen de eigen diensten, met de datum
  waarop het rooster definitief wordt. Bij *Definitief maken* krijgt iedereen de eigen
  diensten opnieuw, met wat er veranderde. Het roosterbureau krijgt dan het hele rooster, met
  elke dienst op een eigen regel. Trek je het rooster in, dan krijgt iedereen daar bericht van.
- **Ruilen.** Zolang een ruil niet is goedgekeurd, noemt geen enkele mail de ander. Na het
  goedkeuren krijgt het roosterbureau een bevestiging met beide namen. Ontbreekt het adres van
  het roosterbureau, dan wacht alleen die mail en lezen de collega's dat het nog niet is ingelicht. De twee collega's en de
  planner staan in de CC en zien daar elkaars adres. Een verzoek dat na 6 tot 7 dagen nog
  openstaat, krijgt vanzelf een herinnering.
- **Link kwijt?** Op de startpagina vult iemand het eigen e-mailadres in. Alleen wie met dat
  adres in de app staat en meedoet in de actieve periode, krijgt een nieuwe link. Het antwoord op
  het scherm is altijd hetzelfde.
- **Ander e-mailadres.** Wijzig je iemands adres, dan werken de links die naar het oude adres
  gingen niet meer. Met *Nieuwe link sturen* in dezelfde regel krijgt die persoon een nieuwe.

Lukt het versturen naar Gmail niet, dan wachten ruilmails en probeert de app het elk uur
opnieuw. Na zeven dagen vervalt zo'n mail.

**Twee links per periode.** Per persoon per periode werken er hoogstens twee links: de nieuwste
uit een mail over het rooster en de nieuwste uit een mail over ruilen. Een oudere vervalt
pas als de stroom heeft gemeld dat de mail met de nieuwe is aangekomen. Alleen *Link kwijt?*
voegt een link toe zonder oudere te laten vervallen.

## Als er iets misgaat

| In de app staat | Wat je doet |
|---|---|
| De sleutel in de stroom is niet dezelfde als in de app | Zet de sleutel uit de app opnieuw in *Script uitvoeren* |
| Microsoft kon het script niet uitvoeren | Niets. De app stuurt de mail zelf nog twee keer naar de stroom. Kies in Power Automate niet *Opnieuw indienen*, anders krijgt iedereen de mail twee keer |
| De app heeft het 2 keer opnieuw geprobeerd | Wacht tot het Office Script weer werkt en stuur de mail dan opnieuw |
| Er is na een uur nog geen bevestiging | Kijk of de stroom aan staat en of de verbindingen nog werken |
| De stroom kreeg deze mail pas na meer dan twee dagen | De stroom stond uit of iemand bood een oud bericht opnieuw aan. Stuur de mail zo nodig opnieuw vanuit de app |
| Geen geldig adres voor iemand | Vul het adres aan bij *Namen en adressen* |

## Dezelfde naam bij de achterwacht en de AIOS

Wordt een AIOS staflid, dan voeg je die persoon bij de achterwacht gewoon toe onder de
eigen naam (vanaf 2.101.0). Het zijn in de app twee personen, elk met een eigen saldo.
Bij wie de naam als tweede krijgt, zet de app er *(staf)* of *(AIOS)* achter. In de aanhef
van een mail staat alleen de voornaam. Twee mensen met dezelfde naam binnen één dienst
kan niet.

## Iemand gaat weg

- Wie niet meer meedoet, houdt nog **24 maanden** een naam en adres. De app telt
  vanaf de laatste dag: het einde van het lidmaatschap, de laatste dienst of de
  laatste keer dat de planner het lidmaatschap wijzigde of verwijderde. Daarna wist
  de app de naam en het adres vanzelf.
- Eerder wissen kan bij *Namen en adressen*, met *Wissen* achter de persoon. Dat kan
  pas als die persoon niet meer meedoet en geen diensten meer heeft.
- In oude roosters, het logboek en de berichten staat daarna de codenaam. Het saldo
  en de feestdagdiensten over de jaren blijven bij die codenaam.
- Heeft iemand van de andere dienst precies dezelfde naam, dan blijft die gewoon
  staan, ook in oude berichten. De app houdt de twee uit elkaar aan *(staf)* of *(AIOS)*.
- **Wat de app niet kan wissen:** de kopieën van de database op de server (tot 30
  dagen), de back-ups die je zelf bewaart of die per mail zijn verstuurd en de mails
  die al verstuurd zijn. Zet je een oude back-up terug, dan wist de app binnen een
  uur opnieuw wie over de termijn is. Wie je met de hand had gewist, moet je
  opnieuw wissen. Een voornaam in een getypte opmerking blijft ook staan.

## Veiligheid

- Wie de stroom mag bewerken, kan de sleutel lezen en dus elke mail openen. Geef
  alleen de mensen toegang die dat nodig hebben. Maak bij twijfel een nieuwe
  sleutel in de app en zet die in de stroom.
- De app bewaart de sleutel versleuteld. In het logboek staat wanneer iemand hem
  maakte of bekeek, nooit de sleutel zelf.
- De namen en adressen staan in de database en in elke back-up. Kies een lang
  back-upwachtwoord en lange wachtwoorden voor planners en beheerders.
- **Een back-up terugzetten brengt ook de sleutel van toen terug.** Heb je sindsdien een
  nieuwe gemaakt, dan kan de stroom de mails niet meer openen. Kies na het terugzetten
  *Sleutel tonen* en vergelijk hem met die in de stroom. Zet je de back-up terug op een nieuwe server
  zonder het bestand `.session_secret`, dan is de sleutel niet meer te lezen. Maak dan een nieuwe en
  zet die in de stroom.
- Deelnemers zien in de app nergens een e-mailadres.
- Bij *Link kwijt?* stuurt de app alleen iets naar een adres dat ze kent. Het
  antwoord op het scherm is altijd hetzelfde. Eén persoon krijgt hoogstens vijf links
  per dag. Verzonnen adressen tellen niet mee, dus daarmee houdt niemand anderen tegen.
- Een oud bericht dat opnieuw bij de stroom komt, wordt na twee dagen geweigerd. Binnen
  die twee dagen niet.
