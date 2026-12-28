# De stroom met namen (vanaf versie 2.99.0)

Vanaf versie 2.99.0 kan een dienst met echte namen en e-mailadressen werken in
plaats van met codenamen. De app vult de namen dan zelf in de mails in en
stuurt alles **versleuteld** naar de stroom. Het Excelbestand met adressen is
niet meer nodig. Gmail ziet geen namen, adressen of persoonlijke links.

Dit is een nieuwe stroom naast de oude. De oude stroom uit
`docs/verzendlijst-power-automate.md` blijft staan en mag aan blijven: hij
luistert naar een ander onderwerp. Zo kun je altijd terug.

| | Oude stroom | Nieuwe stroom |
|---|---|---|
| Onderwerp van de mail | `DIENSTROOSTER-VERZENDLIJST` | `DIENSTROOSTER-VERSLEUTELD` |
| Adressen | Excelbestand | in de app |
| Bijlage | leesbaar | versleuteld |
| Werkt voor | een dienst met codenamen | een dienst met namen |

Eén nieuwe stroom bedient de achterwacht en de AIOS, met dezelfde sleutel.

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

## Stap 1. Het Office Script

1. Maak een Excelbestand op een plek waar de stroom bij kan. Het bestand blijft
   leeg: het is alleen nodig om het script te kunnen starten.
2. Open het in Excel op het web en kies *Automatiseren*, *Nieuw script*.
3. Plak de hele inhoud van
   `docs/power-automate/dienstrooster-ontsleutelen.ts` en sla het op.

## Stap 2. De stroom

Maak een *Geautomatiseerde cloudstroom* met deze stappen. Zet bij elke stap met
een slotje (🔒) in *Instellingen* de *Beveiligde invoer* en *Beveiligde uitvoer*
aan. Anders staan de namen en adressen 28 dagen leesbaar in de
uitvoeringsgeschiedenis.

1. **Wanneer een nieuwe e-mail binnenkomt in een gedeeld postvak (V2).** Van:
   het Gmail-adres. Onderwerpfilter: `DIENSTROOSTER-VERSLEUTELD`. Alleen met
   bijlagen: ja. Bijlagen opnemen: ja.
2. **Variabele initialiseren**: `postvak` (tekst), het adres van de gedeelde
   mailbox. Nog een: `rapport` (matrix), leeg. En `appAdres` (tekst), het Gmail-adres
   uit stap 1.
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
   en het script uit stap 1. Laat deze stap ook lopen als *Werkbladen ophalen* mislukt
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
    begint of `0#` bevat, en het opruimen van de verzonden items zoals in de oude
    stroom. Zet ook bij die stappen de beveiligde invoer en uitvoer aan, want in de
    verzonden items staan namen.

## Stap 3. Overstappen in de app

Maak eerst een back-up (beheerder, *Back-up*). Doe de twee diensten liever niet
op dezelfde dag.

1. **Namen en adressen.** Open *Personeel beheren* en kies *Namen en adressen*.
   Vul per persoon de voornaam, de achternaam (met tussenvoegsel) en het
   e-mailadres in. Kopieer de adressen uit het Excelbestand, typ ze niet over.
   Er verandert nog niets op de schermen of in de mails.
2. **Sleutel maken** (beheerder, onderaan die pagina). Zet hem in de stap *Script
   uitvoeren*.
3. Vul het adres van het roosterbureau in.
4. **Proefbericht sturen.** Dat gaat naar het contactadres van de planner. Kies na
   een kwartier *Kijk of er een bevestiging is*.
5. **Overstappen op namen.** De app laat eerst zien wie wie wordt, met welk
   adres. Leg die lijst één keer naast het Excelbestand. Een adres dat geldig is
   maar van iemand anders, ziet alleen jij.

## Terug

- **Terug naar codenamen** staat onderaan *Namen en adressen*. Iedereen krijgt
  zijn codenaam terug en de mails gaan weer naar de oude stroom.
- **Terug naar versie 2.33.0** kan ook. Die versie zet de codenamen vanzelf
  terug zodra hij start. Ga niet verder terug dan 2.33.0 zonder eerst in de app
  *Terug naar codenamen* te kiezen: een oudere versie zou de echte namen
  leesbaar via Gmail versturen.
- Wie je met een naam hebt toegevoegd, heeft een nieuwe codenaam gekregen en
  staat nog niet in het Excelbestand. Zet die persoon er dan bij.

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
- Heeft iemand van de andere dienst precies dezelfde naam, dan blijft die naam in oude
  berichten en in het logboek staan. De app kan daar niet zien wie van de twee bedoeld is.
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
- Deelnemers zien nergens een e-mailadres.
- Bij *Link kwijt?* stuurt de app alleen iets naar een adres dat ze kent. Het
  antwoord op het scherm is altijd hetzelfde. Eén persoon krijgt hoogstens vijf links
  per dag. Verzonnen adressen tellen niet mee, dus daarmee houdt niemand anderen tegen.
- Een oud bericht dat opnieuw bij de stroom komt, wordt na twee dagen geweigerd. Binnen
  die twee dagen niet.
