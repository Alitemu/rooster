# Stappenplan: de applicatie zelf testen

Een lijst om af te vinken, zodat je niets vergeet. Doe de blokken in
volgorde. Per regel staat wat je doet en wat je moet zien. Klopt iets niet,
noteer dan het nummer van de regel en wat je zag.

Voor een heel AIOS-kwartaal stap voor stap staat er ook
`docs/aios-testdraaiboek.md`. Welke geautomatiseerde tests je wanneer draait,
staat in `docs/teststrategie.md`.

Dit stappenplan hoort bij versie 2.9.1. Reken op drie tot vier uur. Gebruik de
testinstallatie, nooit productie. Mail staat daar uit (`MAIL_UITGESCHAKELD=true`),
dus er gaat niets echt weg.

## Blok A. Installeren en bijwerken

- [ ] **A1.** Nieuwe, lege map met alleen `docker-compose.yml`. Voer uit:
  `docker compose up -d`. Je ziet: vier containers (`caddy`, `web`, `solver`,
  `aios-solver`) bij `docker compose ps`, na een minuut allemaal gezond.
- [ ] **A2.** Open `https://<server>`. Je ziet: de inlogpagina. Bij het
  interne certificaat hoort een certificaatwaarschuwing.
- [ ] **A3.** Open `http://<server>`. Je ziet: je gaat vanzelf naar `https://`.
- [ ] **A4.** Rechts van de titel staat het juiste versienummer.
- [ ] **A5.** Bestaande installatie: maak eerst een back-up (blok J), dan
  `docker compose pull` en `docker compose up -d`. Je ziet: nieuwe versie, en je
  gegevens, accounts en mailinstellingen zijn er nog.
- [ ] **A6.** Draait de server op een andere poort (`APP_PORT` in `.env`)?
  Open dan het adres met die poort en controleer ook daar stap A3.

## Blok B. Inloggen en accounts

- [ ] **B1.** Log in als beheerder met het startwachtwoord. De pagina heet
  *Inloggen voor planners en beheerders*. Je moet direct een nieuw wachtwoord
  kiezen en kunt daarvoor niets anders doen. Een te kort wachtwoord en het
  startwachtwoord zelf worden geweigerd.
- [ ] **B2.** Een fout wachtwoord geeft een Nederlandse melding. Na een paar
  keer volgt een tijdelijke blokkade.
- [ ] **B3.** *Accounts beheren*: maak een planner voor de achterwacht en een
  planner voor de AIOS. Je ziet: elk met het tijdelijke wachtwoord en de
  juiste dienst.
- [ ] **B3a.** Maak een account om uit te proberen en klik op *Verwijderen*.
  Je ziet: eerst de vraag of je het zeker weet, daarna is het account weg.
  Bij een account dat al iets heeft gewijzigd staat geen *Verwijderen*.
- [ ] **B3b.** Schakel een account uit. Je ziet: het account verdwijnt uit de lijst
  en de melding zegt waar het staat. Vink *Toon uitgeschakelde accounts* aan.
  Je ziet: het account staat er weer, met *Inschakelen*.
- [ ] **B4.** Log in als elke planner. De planner van de achterwacht ziet niets
  van de AIOS, en andersom. Plak je het adres van een periode van de andere
  dienst, dan staat er *Deze periode bestaat niet of hoort bij de andere dienst.*
  De beheerder ziet beide diensten.
- [ ] **B5.** Wachtwoord wijzigen werkt. Uitloggen werkt, ook in een tweede
  browser (die is dan ook uitgelogd).
- [ ] **B6.** Noodweg voor de beheerder (de mail moet ingesteld zijn): vul op de
  startpagina bij *Link kwijt* het Gmail-adres van de Mailinstellingen in. Je
  ziet dezelfde melding als bij elk adres. In dat Gmail-account komt een mail
  met een link. Kies daarmee een nieuw wachtwoord. Daarna werkt de link niet
  meer, je bent overal uitgelogd en je logt in met het nieuwe wachtwoord.

## Blok C. Achterwacht: een periode van begin tot eind

- [ ] **C1.** Maak een nieuwe periode met de wizard. Sluit de wizard halverwege, open
  hem opnieuw en ga direct naar stap 7. Je ziet: het juiste aantal actieve mensen,
  het streefbereik in woorden en *Klaar om te openen*. De bereiken
  (streefaantallen) staan in woorden, nooit als `[7,8]` of `-1`.
- [ ] **C0.** Loop een periode door en lees bij elke stap de regel *Volgende stap*
  bovenaan de periodepagina. Je ziet: steeds de stap die nu aan de beurt is, in
  de volgorde uitnodigen, herinneren, sluiten, genereren, aanvullen, voorlopig,
  definitief. De knop eronder gaat naar de goede knop en voert zelf niets uit.
- [ ] **C0a.** Open een periode. Je ziet: de lijst met onderdelen helemaal links
  onder de blauwe balk, met *Periode* bovenaan en daaronder vier groepjes. Rechts
  staat *Volgende stap* en het onderdeel waar die stap over gaat. In de blauwe
  balk staan de naam van de periode en de status. Er is geen knop om naar een
  andere indeling te wisselen. Elk onderdeel opent met een klik. De terugknop van
  de browser gaat naar het vorige onderdeel. Klik op de naam van een persoon en
  daarna op *Terug naar periode*: je komt in dezelfde indeling terug.
- [ ] **C0b.** Open het onderdeel *Periode*. Je ziet: de
  data, de deadline, het streefbereik, de status en de knoppen die bij deze
  status horen. Klik bij een periode waarvan de deadline voorbij is op de knop
  van *Volgende stap*: je komt in *Periode* uit, op de knop *Periode sluiten*.
- [ ] **C0c.** Doe hetzelfde op een telefoon. Je ziet meteen een onderdeel. De
  knop met drie streepjes staat in de blauwe balk, links van *Dienstrooster*,
  met de periode en de status eronder. Een tik toont de lijst vanaf links.
  Kies een onderdeel: de lijst sluit en het onderdeel staat er vanaf de titel.
  Scrol naar beneden: de blauwe balk blijft bovenaan staan.
- [ ] **C0d.** Open een kwartaal van de AIOS. Je ziet: dezelfde indeling als bij de
  achterwacht, met de naam van het kwartaal en de status in de blauwe balk.
  *Periode* bevat het rooster maken. De pagina die een AIOS via de link ziet, is
  niet veranderd.
- [ ] **C1a.** Open de periodepagina van een open periode en klik op *Aanpassen*
  naast het streefbereik. Vul een ander bereik in en sla het op. Je ziet: het
  nieuwe bereik in woorden. Waren de uitnodigingen al verstuurd, dan zegt de
  pagina dat ze het oude aantal noemden. Een minimum boven het maximum wordt
  geweigerd met een Nederlandse melding.
- [ ] **C2.** Personeel toevoegen en een geldigheidsperiode aanpassen. Een
  collega die halverwege start, verschijnt in de keuzelijst bij handmatig
  toewijzen. Toevoegen gaat met voornaam, achternaam en e-mailadres.
- [ ] **C2a.** Een collega die nog niet gestart is en nog geen toegang heeft: zie
  in de README *Een collega die nog niet gestart is*. Je ziet: de voorkeuren
  uit het Excel-bestand staan na *Controleren* en *Toepassen* in het rooster.
- [ ] **C3.** Vooraf invullen en eerdere toewijzingen: vul een paar in en kijk
  of ze in het rooster terugkomen.
- [ ] **C3a.** Oud saldo (wizard, stap *Saldi*) en *Eerdere toewijzingen*:
  klik op *Sjabloon downloaden (Excel)*, vul het in en upload het weer. Je ziet:
  een samenvatting van wat er geïmporteerd wordt. Een CSV of een Excel-bestand
  met andere kolommen wordt geweigerd met een Nederlandse melding die de goede
  kolommen noemt. Het gedownloade rooster (Excel) kan bij *Eerdere toewijzingen*
  terug.
- [ ] **C3b.** Importeer een beginsaldo en kies daarna in stap *Saldi* een tweede
  bestand met dezelfde naam. Je ziet: een waarschuwing met de naam, die zegt
  dat de waarden worden overschreven en dat een leeg vakje 0 wordt. *Annuleren*
  neemt niets mee, *Ja, overschrijven* wel.
- [ ] **C3c.** Open een periode die al open is en kies in de lijst het onderdeel
  *Import en correcties*. Download het sjabloon, upload een beginsaldo en
  voeg een correctie toe. Je ziet: een melding dat het is opgeslagen en de
  correctie in de lijst, in woorden ("1 avonddienst minder"). Na het genereren
  heeft die persoon zoveel diensten meer of minder. Is het rooster al
  gegenereerd, dan zegt de sectie dat het niet meer kan en waarom.
- [ ] **C4.** *Versturen* en dan *Uitnodigingen en
  herinneringen*: download de uitnodigingen. Je ziet: een bestand met per
  persoon een link.
- [ ] **C5.** Open een link als medewerker (privévenster). Geef voorkeuren op:
  geblokkeerd, liever niet, voorkeur, parttime. De vijf toestanden zijn
  zichtbaar verschillend, ook in zwart-wit. Boven de kalender staat *Tik of klik
  op een dienst om te wisselen tussen beschikbaar, voorkeur, liever niet en
  geblokkeerd.* Op een computer met muis staat daarachter dat je met de
  rechtermuisknop de stand direct kiest, op een telefoon niet. De tooltip zegt
  wat de volgende tik doet.
- [ ] **C6.** Hand de voorkeuren in. De samenvatting bij *Bevestigen* noemt de
  dagen geblokkeerd, voorkeur en liever niet. *Status voorkeuren* bij de planner
  telt mee.
- [ ] **C6a.** Klik bij de planner één keer op *Periode sluiten*. Je ziet vóór de
  tweede klik hoeveel deelnemers nog niet bevestigden en hoeveel nog niets
  invulden.
- [ ] **C6b.** Open *Rooster genereren met solver* en kies de methode *Gewogen*. Je
  ziet: *Hoe lang zoeken* met 10 minuten, 15 minuten, 30 minuten en *Zelf kiezen*.
  10 minuten staat al gekozen. Kies *Zelf kiezen* en vul 61 in: *Genereren* kan
  niet en er staat dat het van 1 tot 60 moet. Bij de Herhaalplanner staat de keuze
  er niet.
- [ ] **C7.** *Rooster opnieuw genereren met solver*. Je ziet: geen lege
  diensten, geen dienst op een geblokkeerde dag, niemand twee diensten in één
  week. Onder het resultaat staat het streefbereik in woorden ("avond 2 of 3
  diensten"), niet als "2-3".
- [ ] **C7a.** Laat een dienst leeg of haal er een weg en open *Dienstrooster*,
  tabblad *Lijst*. Je ziet: de lege dienst als eigen rij met "nog niemand" en
  *Iemand toewijzen*. Het scherm om lege diensten in te vullen heet na het
  genereren *Lege diensten aanvullen* en is op een telefoon leesbaar: de datum
  op één regel, de keuzelijst eronder.
- [ ] **C8.** Wijzig een dienst met de hand, klik op *Ongedaan maken* binnen
  twee minuten. Na twee minuten of na verversen is de knop weg. Doe het ver
  onderaan in de lijst en in de kalender: de rij of dag blijft op dezelfde plek
  in beeld, ook als de melding *Laatst gewijzigd* bovenaan verschijnt en
  verdwijnt.
- [ ] **C9.** Publiceren: de publicatiecontrole noemt wat niet klopt. Publiceer,
  maak definitief, trek de publicatie in en publiceer weer.
- [ ] **C9a1.** *Voorlopig publiceren* blijft uit tot je de datum invult waarop je
  het rooster definitief maakt. Een datum in het verleden kan niet, een datum
  vanaf de eerste dag van de periode ook niet (2.27.0). Na publiceren
  staat de datum in de mail ("uiterlijk ...") en bovenaan ieders rooster, en in het
  onderdeel *Periode*. Zet de datum in een testinstallatie op gisteren: *Volgende
  stap* zegt dat de deadline voorbij is en de planner krijgt één herinnering per
  mail. Het rooster blijft voorlopig tot je zelf *Definitief maken* kiest.
- [ ] **C9a2.** Trek een voorlopig rooster in dat per mail rondging. Het venster
  zegt dat er een mail gaat. Iedereen krijgt de mail dat het rooster is ingetrokken,
  zonder link. Trek een rooster in dat zonder mail rondging: dan gaat er geen mail.
- [ ] **C9a.** Open als medewerker de link bij het voorlopige rooster (op een
  telefoon). Je ziet: *Jouw rooster* staat open met je diensten. Bij het saldo
  staat *Je streefbereik is 2 of 3 avonddiensten*, niet "ongeveer 3".
- [ ] **C9b.** Kijk bij *Status voorkeuren* in de kolom *Streefbereik*. Je ziet: per
  persoon het bereik per soort in cijfers ("2 of 3", "0 of 1"). Bij wie een
  beginsaldo of correctie heeft, staat erbij hoeveel diensten extra of minder dat
  geeft.
- [ ] **C9b2.** Kijk in dezelfde kolom bij iemand die maar een deel van de periode
  meedraait (een *Geldig vanaf* halverwege), of bij *Naar rato* bij iemand met
  deeltijd. Je ziet: het bereik is altijd twee getallen naast elkaar ("1 of 2"),
  nooit drie of meer ("1 tot en met 3"). Wie de hele periode meedraait, heeft precies
  het bereik dat bij de periode is ingesteld, ook als er fellows zijn.
- [ ] **C9b3.** Zet in *Rooster genereren* het weekendbereik zo dat het precies past
  (aantal mensen zonder fellows maal het maximum is het aantal weekenddiensten). Je
  ziet: een melding dat iedereen het maximum moet doen en dat er toch diensten leeg
  kunnen blijven. Bij een fellow en te weinig ruimte staat er een voorstel en de knop
  *Bereik voor de huidige leden*.
- [ ] **C9c.** Open bij *Dienstrooster* het tabblad *Dienstdoende*. Je ziet: onder
  elke balk het streefbereik tussen blokhaken, ook bij wie geen dienst heeft. Bij
  avond- en weekenddiensten een gestippeld vak over de balk, bij feestdagen niet.
  Wie op de onder- of bovengrens zit, eindigt in het vak. Na het genereren staat in
  de kolom *Uitkomst* per soort "goed" of in rood "1 te veel" of "2 tekort",
  met een rood ▲ of ▼ bij de balk. Wijzig met de hand een dienst zodat iemand er
  één te veel heeft: de balk loopt dan een halve dienst voorbij het vak. Bij wie
  een deel van de periode meedraait, staat één keer onder de naam *naar rato*
  met een percentage. Met een saldo staat er bijvoorbeeld *basis naar rato 1 of 2,
  2 diensten minder uit het saldo*.
- [ ] **C9d.** Klik in *Dienstdoende* op een naam. Je ziet: de pagina van die
  persoon, met links nog steeds de lijst met onderdelen en in de blauwe balk de
  periode. Bovenaan staan alleen de diensten van die persoon, met *Wijzigen*.
  Wissel een dienst naar iemand die al op het maximum zit: de dienst verdwijnt uit
  de lijst en de app zegt wie nu meer of minder heeft dan het eigen bereik. In
  *Dienstdoende* staat dat daarna in rood. Daaronder staan de voorkeuren.
- [ ] **C9e.** Open *Lege diensten aanvullen*, *Eerdere toewijzingen* en via het
  onderdeel *Personeel beheren* de pagina met het personeel. Je ziet: overal links
  de lijst met onderdelen. Een klik daarin brengt je terug naar dat onderdeel van
  de periode. Op een telefoon blijft de menuknop bovenaan staan.
- [ ] **C10.** Saldo's: kloppen de aantallen diensten meer en minder met wat je
  verwacht, en staan ze in woorden ("1 avonddienst minder")?
- [ ] **C10a.** Zet in een definitief rooster een dienst op een ander (2.30.0). Je
  ziet: de app vraagt wat dat voor het saldo van beiden betekent, met het gevolg in
  woorden. Bij *Overgenomen in overleg* hoef je geen reden te typen. Onder *Rooster*,
  *Overgenomen* staat de afspraak met de periode waarin die meetelt. Open je daarna de
  volgende periode, dan staat het saldo daar bij *Import en correcties*. Beide
  mensen krijgen na een kwartier (2.33.0) een mail zonder de naam van de ander.
- [ ] **C10b.** Doe hetzelfde en klik binnen twee minuten op *Ongedaan maken*. Je
  ziet: de afspraak is weg uit *Overgenomen* en niemand krijgt een mail. Zet je de dienst
  daarna binnen het kwartier met de hand terug, dan krijgt ook niemand een mail.
- [ ] **C10c.** Zet een overgenomen dienst terug op wie hem had, na de eerste mail. Je
  ziet: de app zegt vooraf dat de afspraak vervalt. Beide mensen lezen dat ook in
  hun mail.
- [ ] **C11.** *Rooster verwijderen* en de periode naar de *Prullenbak*. Je ziet:
  hij is er terug te zetten. Terugzetten werkt.

## Blok D. Ruilen en afwezigheid (achterwacht)

- [ ] **D1.** Als medewerker, bij een definitief rooster: in *Jouw rooster* staat
  achter elke dienst van vandaag of later de knop *Dienst ruilen*. Achter een
  dienst die al geweest is staat dezelfde knop grijs, met *Al geweest*
  eronder. Hij doet niets. Klik op een werkende knop. Je ziet:
  *Ruilverzoek indienen* opent met die dienst al ingevuld bij *Dienst die je
  aanbiedt*. Dien het verzoek in. Je ziet: de bevestiging staat in de regel
  van die dienst, niet bovenaan. In die regel staat *Ruilverzoek loopt*. Bij
  een voorlopig rooster staat er geen knop.
- [ ] **D1e.** Kijk in dat venster bij *Dienst die je wilt* (2.27.0). Je ziet: de
  datums in groepen, zoals *Niets aangegeven voor die dag*, zonder naam. In
  *Ruilverzoeken bekijken* staat *Jij → een collega*. Na de goedkeuring in D2
  staat daar de naam.
- [ ] **D1d.** Op een breed scherm staat *Dienst ruilen* dicht bij de dienst,
  niet helemaal rechts. Bij *Afdrukken* staat *Ruilverzoeken bekijken* niet
  op papier, ook de kop niet.
- [ ] **D1b.** Kies in het venster een andere dienst en klik *Annuleren*. Klik bij
  een dienst weer op *Dienst ruilen*. Je ziet: alleen die dienst is ingevuld,
  ook niet heel even de vorige keuze.
- [ ] **D1c.** Het onderdeel onder *Jouw rooster* heet *Ruilverzoeken bekijken*.
  Daarin staan alleen de verzoeken, zonder de kop *Diensten ruilen* en zonder
  de knop *+ Ruilverzoek*.
- [ ] **D2.** Open de link van de collega. Je ziet: naast *Ruilverzoeken bekijken*
  staat dat er een verzoek op antwoord wacht. In de regel van de gevraagde
  dienst staat *Ruilverzoek ontvangen, wacht op je antwoord*. *Goedkeuren* vraagt eerst
  om bevestiging. Kies *Ja, ruilen*. Je ziet: de diensten zijn gewisseld in het
  rooster van beiden.
- [ ] **D3.** Een ruil afwijzen en een ruil laten intrekken door het rooster
  (bijvoorbeeld na een wijziging). De uitkomst is in woorden en "ingetrokken".
  Bij een afwijzing ziet de aanvrager geen naam (2.27.0).
- [ ] **D4.** Afwezigheid opgeven en weer weghalen. De datums zijn eerst leeg. Na
  een begindatum staat de einddatum op de dag erna. Parttimedagen kloppen met
  de factor in *Personeel beheren*.
- [ ] **D5.** Als medewerker in een open periode: kies bij *Afwezigheid opgeven* de
  soort *Niet in dienst* voor de helft van de periode. Je ziet: onder het
  formulier staat uitgelegd dat het streefbereik naar rato kleiner wordt. Na
  *Toevoegen* zijn die dagen geblokkeerd. Als planner bij *Status voorkeuren*:
  onder de naam staat *Niet in dienst* met de datums, en het streefbereik
  van deze persoon is ongeveer de helft van dat van de anderen. Kies
  *Weghalen* en dan *Ja, weghalen*. Je ziet: het streefbereik is weer zoals
  dat van de anderen.
- [ ] **D6.** Zet de deadline van de periode in het verleden en open als
  medewerker opnieuw *Afwezigheid opgeven*. Je ziet: de afwezigheid is alleen
  nog te bekijken, er is geen formulier meer. Laat de medewerker als planner
  bij *Status voorkeuren* nog wel *Niet in dienst* weghalen: dat kan.
- [ ] **D7.** Bij *Personeel beheren*: voeg iemand toe met een e-mailadres dat al van een
  collega is die weg is. Je ziet: de vraag of je die persoon opnieuw wilt toevoegen, met het
  saldo van eerder. Probeer een naam die al bestaat en de naam *Planner*. Je ziet: allebei
  worden geweigerd. Open bovenaan *Een collega die niet de hele periode in dienst is*: de
  uitleg staat er.
- [ ] **D8.** Vul in de wizard bij stap 3 een streefbereik avond van 6 tot 8 in.
  Je ziet: een rode regel dat het streefbereik altijd *x of x+1* is, en
  *Volgende* gaat niet door. Met 6 en 7 gaat het wel. Probeer hetzelfde bij
  *Streefbereik aanpassen* op de periodepagina van een open periode.

## Blok E. AIOS: een kwartaal

Volg hiervoor `docs/aios-testdraaiboek.md`. Dit zijn de punten die je niet mag
overslaan:

- [ ] **E1.** Geschiedenis van vóór de app inlezen en het kwartaal ervandaan
  laten starten. Lees daarna een tweede bestand in met maar één AIOS. *Bewaren*
  vraagt eerst om bevestiging en noemt wie daarna geen geschiedenis meer heeft.
- [ ] **E2.** Voorkeuren van een AIOS op de eigen pagina (375 px breed), met
  blokken van nachten en een toelichting per dag.
- [ ] **E3.** Voorkeurenoverzicht downloaden, aanpassen en terug importeren
  (alleen de beheerder). Eerst controleren, dan toepassen.
- [ ] **E3a.** Het onderdeel *Blokken rond de feestdagen* staat in de lijst en zegt
  *nog te beantwoorden*. In *Periode* is *Rooster maken* uit en de melding heeft
  een knop *Naar Blokken rond de feestdagen*. Na *Keuzes bewaren* kan het wel.
- [ ] **E4.** Rooster maken met de AIOS-solver. Hebben te weinig AIOS parttimedagen
  opgegeven, dan staat er vóór het maken een gele waarschuwing over de nachtblokken
  van zondag tot en met dinsdag. Geen lege diensten die er niet
  hoeven te zijn, en de uitleg bij lege diensten klopt. Bij weinig AIOS in
  deeltijd blijven nachten leeg. Dat is de bedoeling: sinds 2.24.0 krijgt
  niemand meer dan 25% of meer nachten dan eerlijk. De uitleg noemt dan
  *al op het plafond van 25%* of *al het eerlijke aantal nachten*. Geen
  AIOS staat boven 25% in *Dienstpercentage en saldo*, behalve door wat je
  vooraf hebt ingevuld.
- [ ] **E4a.** Open bij *Dienstrooster* het tabblad *Dienstdoende*. Je ziet: onder
  elke balk het eerlijke aantal tussen blokhaken ("[7 of 8]"). Bij alle soorten
  behalve feestdagen een gestippeld vak over de balk. Wie op de onder- of
  bovengrens zit, eindigt in het vak. In de laatste kolom *Eerlijk* staat "goed",
  of in rood wat er niet klopt ("4 nachten tekort", "3 weekavonden te veel"), met
  een rood ▲ of ▼ bij de balk. Bij feestdagen nooit een vak of pijl. Op een
  scherm van 1920 pixels breed past de hele tabel zonder opzij te scrollen.
- [ ] **E5.** Publiceren, definitief maken, daarna ruilen tussen twee AIOS met
  *Dienst ruilen* achter een dienst in *Jouw rooster*. Bij een dienst in een
  blok biedt het venster het hele blok aan. De bevestiging staat in de regel
  van die dienst, met *Ruilverzoek loopt*. Het verzoek staat daarna bij
  *Ruilverzoeken bekijken*. Bij de collega staat naast *Ruilverzoeken
  bekijken* dat er een verzoek op antwoord wacht. Een dienst die al geweest
  is of een blok dat al begonnen is heeft een grijze knop met *Al geweest*
  of *Blok al begonnen*. Bij een voorlopig rooster staat er geen knop en
  zegt de app dat ruilen pas kan als het definitief is.
- [ ] **E6.** Een AIOS ziet niets van een andere AIOS en niets van de
  achterwacht.

## Blok F. Persoonlijke links (alleen de beheerder)

- [ ] **F1.** Open bij een periode (achterwacht en AIOS) de sectie
  *Persoonlijke links*. Een planner ziet die sectie niet.
- [ ] **F2.** De lijst toont één regel per persoon, met het aantal werkende
  links. *Toon links* laat per link zien wanneer hij gemaakt en voor het laatst
  gebruikt is en of hij werkt. De link zelf staat er nergens.
- [ ] **F2b.** Stuur een herinnering naar iemand die al een link had. Je ziet bij
  *Toon links*: zodra de stroom heeft gemeld dat de mail is verstuurd, is de oude link
  voor het rooster *Vervangen door een nieuwere link* (2.32.0, de AIOS vanaf 2.33.0). Tot dan werkt hij nog.
  Een link uit een mail over ruilen werkt ook nog. De medewerker die in de app zat, is
  niet uitgelogd. Onder de link in de mail staat dat oudere links vervallen.
- [ ] **F2a.** Download bij *Downloads* de wijzigingsgeschiedenis
  nadat je de deadline hebt aangepast. Je ziet: een tweede tabblad *Periode en
  instellingen* met die wijziging, de oude en de nieuwe deadline en je codenaam.
- [ ] **F3.** *Intrekken* vraagt eerst om bevestiging. Annuleren verandert
  niets. Bevestigen: de link werkt niet meer, de medewerker is uitgelogd.
- [ ] **F4.** Is het de enige werkende link, dan zegt de vraag dat.
- [ ] **F5.** *Alles intrekken* zegt hoeveel links en medewerkers. Daarna werkt
  geen enkele link van de periode meer en de knop verdwijnt.
- [ ] **F6.** Medewerker via *Link kwijt?* een nieuwe link laten aanvragen.
  Je ziet: weer toegang.
- [ ] **F7.** Links van een andere periode blijven werken na *Alles
  intrekken*.
- [ ] **F8.** Een link werkt tot en met de laatste dag van zijn periode. De dag
  erna krijg je de melding dat de link verlopen is. Vraag dan een nieuwe aan.
- [ ] **F9.** *Link kwijt?* drie keer achter elkaar met hetzelfde adres werkt.
  De vierde keer binnen een uur geeft de melding dat je een uur moet wachten.

## Blok G. Mail en verzendlijst

- [ ] **G1.** *Mailinstellingen* (alleen de beheerder): een Gmail-adres met een
  app-wachtwoord opslaan. Geef het wachtwoord alleen in de app in. Een
  verkeerd wachtwoord wordt geweigerd met een duidelijke melding.
- [ ] **G2.** Zonder instellingen staat bij de knoppen die versturen waarom
  het niet kan.
- [ ] **G4.** Bij een gepubliceerd rooster (achterwacht en AIOS) staat de knop
  *Rooster opnieuw mailen*. Hij vraagt eerst om bevestiging. Daarna gaat de
  mail van de publicatie (voorlopig of definitief) nog een keer naar iedereen.
- [ ] **G5.** Twee keer snel achter elkaar op *Herinneringen versturen*
  klikken stuurt één verzendlijst. De tweede klik krijgt de melding dat er al
  verstuurd wordt.
- [ ] **G3.** Op de echte stroom (niet op test): één uitnodiging, één
  herinnering en één ruilmail komen binnen met de juiste tekst en link. De
  uitnodiging noemt het streefbereik in woorden ("2 of 3 avonddiensten, hoogstens
  1 weekenddienst"), niet "ongeveer 3". Bij de AIOS staat "Het rooster voor AIOS
  2027 Q2", niet "van de AIOS voor AIOS".

- [ ] **G7.** Stuur een herinnering aan jezelf en keur een ruil goed. Je ziet: in onderwerp
  en tekst staat de naam, nergens `{[` of `]}`. Een woord als *maandag* is heel gebleven.
- [ ] **G8.** Verschuif de deadline nadat de uitnodigingen zijn verstuurd (achterwacht en
  AIOS, 2.32.0). Vooraf staat er dat iedereen een mail krijgt. In de mail staan de nieuwe
  en de oude deadline en wat die persoon nog moet doen.
- [ ] **G9.** Trek een definitief rooster in dat het roosterbureau heeft gekregen (2.32.0).
  Het venster zegt vooraf wie een mail krijgt. De deelnemers en het roosterbureau krijgen
  die mail. Bij een voorlopig rooster krijgt het roosterbureau niets.
- [ ] **G10.** Op de echte stroom: publiceer voorlopig en klik meteen op *Definitief maken*
  (2.32.0). Je krijgt de melding dat de stroom nog niet heeft bevestigd dat de mail is
  verstuurd. Na de bevestiging kan het wel. Haal daarna één adres uit de adressenlijst en
  doe het nog eens: definitief maken kan pas na *Ik heb het gecontroleerd*.
- [ ] **G6.** Op de echte stroom, na de aanpassing uit *Had je de stroom al
  gebouwd?* (2.11.0), met jouw eigen adres in de rij `Roosterbureau`: maak een
  rooster definitief (achterwacht en AIOS). Het venster zegt vooraf dat het
  roosterbureau het rooster krijgt. Je krijgt meteen één mail met elke dienst
  op een eigen regel, onder elkaar. Achter elke dienst staan de voor- en
  achternaam. Bij een voorlopig rooster staat de knop *Naar het roosterbureau
  sturen* er niet. Bij een definitief rooster zegt de tekst erbij dat het
  rooster al verstuurd is. Na bevestiging stuurt de knop alleen die ene
  mail.

- [ ] **G7.** Pas eerst de stroom aan volgens *Had je de stroom al gebouwd?*
  (2.12.0). Stuur een herinnering aan jezelf en keur een ruil goed. Je ziet:
  in onderwerp en tekst staat de naam, nergens `{[` of `]}`. Een woord als
  *maandag* is heel gebleven, ook bij een codenaam als `ma`.
- [ ] **G8.** Wijzig een dienst van een definitief rooster met de hand
  (achterwacht en AIOS). Je ziet: een venster vraagt of alleen die wijziging
  naar het roosterbureau moet, met *Versturen* en *Later*. Kies *Later*. Je
  ziet: een melding blijft staan, ook na herladen. Klik daar op *Versturen*.
  Je krijgt één mail met alleen de gewijzigde diensten, met wie de dienst
  had en wie hem nu heeft. Daarna is de melding weg. Wijzig ook een dienst
  die al geweest is: dat kan als planner. Die wijziging komt ook in het
  venster.

### Namen en de versleutelde stroom (2.102.0)

Doe dit eerst op de testinstallatie en met de stroom uit
`docs/stroom-met-namen.md`. G11 en G14 kunnen alleen op een installatie die nog codenamen
heeft, bijvoorbeeld een teruggezette back-up van voor de overstap.

- [ ] **G11.** *Personeel beheren*, *Namen en adressen*: vul één persoon in. Je ziet: *Klaar*,
  en op de andere schermen nog de codenaam. Bovenaan staat wie er nog ontbreekt. Bij
  *Versturen* staat dat de app nog niets verstuurt.
- [ ] **G12.** Beheerder: maak de sleutel, zet hem in de stroom en stuur het
  proefbericht. Na een kwartier staat er dat de stroom het heeft bevestigd.
- [ ] **G13.** Zet een verkeerde sleutel in de stroom en stuur nog een proefbericht. Je
  ziet: *Het is mislukt*, met de reden. Zet daarna de goede sleutel terug.
- [ ] **G14.** Vul iedereen in en kies *Bekijk de lijst*. Je ziet wie wie wordt, met het adres.
  Wijzig in een ander tabblad een adres en kies *De lijst klopt, zet om*. Je ziet: de lijst is
  intussen gewijzigd. Loop hem opnieuw na en bevestig. Daarna staan overal de namen.
- [ ] **G15.** Stuur een herinnering aan jezelf. De mail begint met je voornaam. In de
  verzonden items van Gmail is de bijlage onleesbaar. Bij *Versturen* staat na een half
  uur dat de mail is verstuurd.
- [ ] **G16.** Vraag op de startpagina een link aan met je eigen adres en met een onbekend
  adres. Het antwoord is gelijk. Alleen het eerste geeft een mail.
- [ ] **G17.** Bij de oude stroom komt niets meer binnen.
- [ ] **G18.** Zet op de testinstallatie versie 2.33.0 terug. Je ziet: codenamen.
  Werk weer bij naar de versie die je had. Je ziet: namen.
- [ ] **G19.** Geef iemand bij *Personeel beheren* een einddatum die voorbij is. Bij *Namen
  en adressen* staat dan op welke dag de naam wordt gewist. Kies *Wissen*. Je ziet: overal
  de codenaam, ook in de *Wijzigingsgeschiedenis*.
- [ ] **G20.** Voeg bij de achterwacht iemand toe met dezelfde naam als een AIOS. Dat lukt.
  Achter een van de twee namen staat *(staf)* of *(AIOS)*.
- [ ] **G21.** Laat het adres van het roosterbureau leeg op een installatie met codenamen (2.103.0).
  Je ziet: *Bekijk de lijst* is er niet en er staat dat dit adres ontbreekt. Vul het in. Daarna kan het.
- [ ] **G22.** Verwissel de adressen van twee mensen. Je ziet: onder beide rijen een waarschuwing
  met de naam van de ander. In de lijst om na te lopen staan ze bovenaan. Opslaan kan wel.
- [ ] **G23.** Zet bij *Personeel beheren* een einddatum bij iemand met latere diensten in een rooster.
  Je ziet: welke diensten blijven staan. Kies *Toch doorgaan*. Op de startpagina staat hoeveel
  diensten je opnieuw moet toewijzen. Bovenaan de periode staat de lijst en in het rooster staat ⚠.
  Geef ze aan iemand anders. Alles daarover verdwijnt. Doe hetzelfde bij de AIOS.
- [ ] **G24.** Open een persoonlijke link. Bovenaan staat alleen de voornaam.
- [ ] **G25.** Wijzig het e-mailadres van iemand die al een link heeft (2.104.0). Je ziet vooraf dat de
  oude link vervalt. Sla op en open de oude link: die werkt niet meer. Kies *Nieuwe link sturen*. De mail
  komt op het nieuwe adres aan en die link werkt.
- [ ] **G26.** Geef in een definitief rooster een dienst van iemand die weg is aan een ander. De app
  vraagt niets over het saldo. Blijft die persoon binnen het eigen bereik, dan staat er nergens iets over de
  volgende periode. Komt die persoon erboven, dan staat er 1 dienst minder.

## Blok H. Op elk scherm

- [ ] **H1.** Telefoon of venster van 375 px: geen zijwaarts scrollen op de
  periodepagina, de voorkeurenkalender, *Personeel beheren* en de dialogen.
- [ ] **H2.** Afdrukken in zwart-wit: het rooster is leesbaar.
- [ ] **H3.** Alles is Nederlands: geen "Failed to fetch", geen "1 diensten".
- [ ] **H4.** Weken tonen het ISO-weeknummer. Zaterdag en zondag zijn aparte
  vakjes.
- [ ] **H5.** Toetsenbord: je kunt een onderdeel in de lijst kiezen en de dialogen
  sluiten met Escape.
- [ ] **H6.** Schermlezer of toetsenbord: elk getalveld in *Rooster genereren* heeft
  een naam (venster, minimaal en maximaal per soort).

## Blok I. Grenzen en fouten

- [ ] **I1.** Een Excel-import met een kapot of enorm bestand geeft een
  Nederlandse melding, en de melding noemt de juiste rij.
- [ ] **I2.** Twee tabbladen tegelijk: wijzig in het ene, kijk in het andere.
  Tijdens het maken van een rooster geven wijzigingen een melding in plaats van
  half te gebeuren.
- [ ] **I3.** Start de AIOS-solver niet (stop de container) en maak een rooster.
  Je ziet: een nette melding dat de solver niet bereikbaar is, en de
  achterwacht werkt gewoon door.
- [ ] **I4.** Herstart alle containers. Gegevens en sessies blijven.
- [ ] **I5.** Maak een back-up van de map `data` en zet die terug op een lege
  installatie. Alles is er weer.
- [ ] **I6.** Open een adres dat niet bestaat, bijvoorbeeld `/bestaat-niet`. Je
  ziet: een Nederlandse pagina met een knop naar de startpagina.

## Blok J. Terug naar een eerdere versie en back-ups

Zie `docs/installatie-it.md`, *Terug naar een eerdere versie*. Doe dit alleen op de
testinstallatie.

- [ ] **J1.** Maak in de app (beheerder, *Back-up*) een back-up en bewaar het bestand.
- [ ] **J2.** Zet `ROOSTER_VERSION` in `.env` op een eerdere versie, voer
  `docker compose pull` en `docker compose up -d` uit. Je ziet: het oude
  versienummer en je gegevens. Haal de regel daarna weg en werk weer bij.
- [ ] **J3.** Zet een back-up van een oudere versie terug in de nieuwere. Je ziet: het
  lukt en de melding zegt dat de database is bijgewerkt.
- [ ] **J4.** Zet een back-up van de nieuwere versie terug in de oudere. Je ziet:
  *Deze back-up is gemaakt door versie ..., nieuwer dan deze app*. Er is niets
  veranderd.
- [ ] **J4b.** Trek een link in en wijzig het wachtwoord van een testaccount. Zet
  daarna een back-up van daarvoor terug (2.27.0). Je ziet: jij blijft ingelogd. De
  link blijft dicht en het testaccount logt in met het nieuwe wachtwoord.
- [ ] **J5.** Open die nieuwere back-up op de server met `scripts/back-up-openen.ts` van
  de oudere versie en vervang de database volgens het hoofdstuk. Je ziet: de
  oudere versie start en de gegevens van het moment van de back-up staan er.

## Afronden

- [ ] Noteer per blok wat niet klopte, met het regelnummer.
- [ ] Alles groen? Dan de versie vrijgeven en op productie dezelfde blokken A
  en F nog eens kort doen, met blok J (een back-up vooraf).
