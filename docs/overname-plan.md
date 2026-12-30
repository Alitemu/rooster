# Een dienst overnemen zonder ruil (plan)

**Status:** gebouwd in 2.30.0, voor de achterwacht. Dit blijft de uitleg van de
regels. Hoe het in de code zit, staat in docs/development/roster-rules.md.

## De wens

Neemt een collega in een definitief rooster een dienst over zonder er een terug
te geven, dan kiest de planner meteen wat dat voor het saldo van beiden
betekent. De app verrekent dat vanzelf in de eerstvolgende periode die nog geen
rooster heeft. Die periode hoeft nog niet te bestaan.

## Hoe het tot 2.30.0 ging

De planner kon de dienst al op een ander zetten. Het gevolg voor het saldo was
dan toeval, omdat de overloop alleen telt wat buiten iemands bereik valt. Staf01
neemt een avonddienst over van staf12, het bereik is 5 of 6 (nagerekend met
lib/carryOver.ts):

| Voor de overname | Na de overname | Overloop | Met een correctie met de hand erbij |
|---|---|---|---|
| staf01 had 5, staf12 had 6 | 6 en 5 | niets | goed: 1 minder en 1 extra |
| staf01 had 6, staf12 had 5 | 7 en 4 | 1 minder en 1 extra | dubbel: 2 minder en 2 extra |

Een correctie met de hand kan pas als de volgende periode bestaat. De schermen
raadden hem aan voor een dienst die iemand op het laatste moment overnam. In het
tweede geval telde hij dan dubbel.

## Wat de planner kiest

| Keuze | Wie overneemt | Wie afgeeft |
|---|---|---|
| Overgenomen in overleg | later 1 dienst minder | later 1 dienst extra |
| Ingevallen door overmacht | later 2 diensten minder | niets |
| Onderling geregeld, geen gevolg voor het saldo | niets | niets |
| Gewone wijziging van het rooster | de dienst telt gewoon mee | de dienst telt niet meer mee |

- Het gaat altijd om dezelfde soort dienst: avond, weekend of feestdag.
- "Ingevallen" geldt alleen bij overmacht. Dat beslist de planner. Laat afzeggen
  zonder overmacht is een overname in overleg.
- Bij "ingevallen" komt het saldo samen op 1 dienst minder uit. De anderen
  vangen die op. Dat is zo afgesproken (december 2026).
- "Gewone wijziging" is wat er nu gebeurt. Die blijft nodig om een fout in het
  rooster te herstellen.
- De app doet zelf nooit een voorstel. In een definitief rooster zijn er geen
  *Voorstellen voor herverdeling* (sinds 2.26.0), ook niet als iemand door een
  overname buiten het bereik valt.
- "Later 1 dienst minder" betekent dat het bereik 1 lager wordt, zoals bij elk
  saldo.

## Regels

1. **Niet dubbel tellen.** Bij de eerste drie keuzes rekent de overloop met de
   aantallen van vóór de overname: 1 dienst minder bij wie overneemt en 1 meer
   bij wie afgeeft. Alleen de keuze bepaalt het saldo. De correctie hoort bij de
   twee personen en niet bij de dienst. Anders klopt de telling niet meer als die
   dienst daarna nog wordt geruild.
2. **Feestdagdiensten ook over de jaren.** De telling over de jaren
   (lib/feestdagHistory.ts) krijgt dezelfde regel plus het afgesproken verschil.
   Zonder die aanpassing verdwijnt "ingevallen" helemaal: in een simulatie met 15
   mensen en 7 feestdagdiensten per periode kwamen beiden op den duur weer op het
   gemiddelde uit. Met de aanpassing houden ze allebei 1 dienst minder, zoals bij
   avond en weekend.
3. **Alleen het saldo telt anders.** Het venster, *Eerdere toewijzingen*, de mail
   en alle overzichten volgen wie de dienst echt doet.
4. **Alleen in een definitief rooster.** Een voorlopig rooster heeft dezelfde
   status in de database, dus de app kijkt naar `definitief_op`. Wijzigingen in
   een voorlopig rooster zijn gewone wijzigingen.
5. **Eén keer verrekenen.** Een afspraak telt mee in de eerstvolgende periode
   zonder rooster. Is die al open, dan staat hij er meteen in. Heeft de volgende
   periode al een rooster, dan schuift hij door naar de periode erna.
6. **Wijzigen kan tot die periode een rooster heeft.** Daarna gaat het met een
   gewone correctie.
7. **Geen gezondheidsgegevens.** De app vraagt en bewaart niet waarom iemand
   afgeeft. Bij een overname is de keuze zelf de reden. Het redenveld is dan niet
   verplicht en zegt: "Schrijf hier geen medische reden op."

## Randgevallen

- **De dienst is eerst leeggemaakt.** Zo gaat het vaak bij ziekte. Vult de
  planner daarna iemand in, dan komt dezelfde vraag. De app weet wie de dienst
  had. Had niemand hem, dan telt hij gewoon mee.
- **Wie de dienst had, doet op die dag niet meer mee** (2.104.0). Dan is er niemand om iets
  mee af te spreken en vraagt de app niets. De dienst telt gewoon mee voor wie hem
  overneemt. Binnen het eigen bereik verandert er niets en zegt de app er niets over.
  Daarboven krijgt die persoon in de volgende periode 1 dienst minder. Wie weg is, krijgt
  geen bericht over een saldo.
- **De dienst blijft leeg.** Dan verandert er niets aan hoe het nu gaat. Wie hem
  had, kan dan een dienst moeten inhalen.
- **De dienst gaat nog een keer over.** Een nieuwe overname komt naast de eerste.
  Gaat de dienst terug, wordt hij weggehaald of is het een gewone wijziging, dan
  vervalt de eerste afspraak. De app zegt dat erbij.
- **De dienst wordt daarna geruild.** De afspraak blijft staan. Een ruil is dienst
  voor dienst en verandert niets aan wat de eerste twee hebben afgesproken.
- **Een afspraak vervalt.** De planner leest dat vóór de keuze. Wie een dienst minder of
  extra was beloofd, krijgt daar bericht van.
- **De afspraak is al verrekend.** Is het volgende rooster al met de afspraak gemaakt en
  gaat de dienst daarna terug, dan blijft het saldo staan. De app zegt dat en
  verwijst naar een correctie in de periode daarna.
- **Een gewone wijziging als het volgende rooster al is gemaakt** telt niet meer mee voor
  het saldo. De app zegt dat bij de keuze. Alleen een feestdagdienst telt nog, over de
  jaren.
- **Ongedaan maken** haalt de afspraak ook weg, met de berichten erover.
- **Achteraf vastleggen.** Voor een overname die al in het rooster staat, kan de
  planner de keuze alsnog maken, zolang de volgende periode geen rooster heeft.
- **Het rooster wordt ingetrokken.** De afspraken blijven staan. Wordt het opnieuw
  gegenereerd of verwijderd, dan vervallen ze. De app waarschuwt daar vooraf voor.
- **Iemand doet de volgende periode niet mee.** Dan wacht zijn of haar kant tot de
  eerste periode waarin die persoon weer meedoet, net als de overloop. De lijst zegt
  dat.
- **Een fellow** neemt een weekenddienst over: het saldo wacht tot die persoon
  geen fellow meer is, zoals nu.

## De bouw

**Gegevens**

- Een tabel `dienstrooster_overname`: periode, dienst, van wie, naar wie, de
  keuze, de twee verschillen zoals ze toen waren afgesproken, door wie en
  wanneer.
- Een kolom `overname_id` bij de saldoregels. Een geboekte regel is een gewone
  `CORRECTIE`. Een nieuwe categorie zou de hele tabel laten herbouwen.
- De nieuwe tabel hoort ook bij de lijst van lib/dienstAccess.ts en bij het
  opruimen van de prullenbak.

**Server**

- `reassign` en `manual-assign` nemen de keuze aan. Zonder keuze is het een gewone
  wijziging. In een definitief rooster vragen de schermen er altijd om.
- De overloop en de telling van feestdagdiensten lezen de afspraken via één
  functie.
- Boeken gebeurt op dezelfde momenten als de overloop (openen en genereren). Bij
  een open volgende periode gebeurt het ook meteen bij het vastleggen.
- Elke afspraak komt in het logboek.

**Schermen**

- De keuze in de lijst, in de kalender en bij het invullen van een lege dienst,
  met het gevolg in woorden: "staf01 krijgt later 1 avonddienst minder, staf12 1
  avonddienst extra."
- Een lijst *Overgenomen diensten* bij de periode, met de periode waarin elke
  afspraak meetelt.
- De waarschuwing na een wijziging ("staf01 heeft nu 1 avonddienst meer dan het
  eigen bereik") zegt bij een overname wat er is afgesproken. Hetzelfde geldt voor
  het verschil in rood bij *Dienstdoende*. Nu lijkt het alsof er nog iets moet
  gebeuren.
- De teksten bij *Correcties* in de wizard en bij *Import en correcties*. Die raden
  nu een correctie met de hand aan. Straks zou dat dubbel tellen.

**Tests, elk met een mutatie**

- Elke keuze geeft precies het afgesproken saldo, waar iemand ook in het bereik
  zat.
- De som over een reeks overnames klopt, ook als één dienst een paar keer overgaat
  (fast-check).
- Een afspraak wordt nooit twee keer geboekt, ook niet na opnieuw openen of
  genereren.
- De som klopt ook als een overgenomen dienst daarna wordt geruild.
- Een wijziging in een voorlopig rooster maakt geen afspraak, ook niet via een
  voorstel voor herverdeling.
- Het venster van de volgende periode volgt wie de dienst echt deed.
- Feestdagdiensten: de afspraak blijft over meerdere periodes staan.

**Omvang:** middelgroot. De solver verandert niet. De overloop en de telling van
feestdagdiensten zijn wel invoer voor de solver, dus de volledige
scenariocontrole is nodig.

## Niet in dit plan

- **Vrije aantallen.** Daarvoor blijven de gewone correcties.
- **Deelnemers die zelf een overname aanvragen.** De planner legt het vast.
- **De AIOS.** Daar telt een overname in overleg al mee, omdat het saldo daar
  uitgaat van het rooster zoals het nu is. "Ingevallen" en "onderling geregeld"
  ontbreken er. Dat is later een eigen kopie.
