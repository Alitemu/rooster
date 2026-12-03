# Voor later

Wensen die bewust zijn uitgesteld. Niets hiervan is toegezegd. Staat er iets
bij dat toch niet hoeft, haal het dan weg.

| Wens | Voor wie | Waarom uitgesteld | Sinds |
|---|---|---|---|
| Diensten in de eigen agenda zetten (een agendabestand of een abonnement) | Deelnemers van de achterwacht en de AIOS | De eigen agenda is de verantwoordelijkheid van de deelnemer zelf. Een fout in een agenda-uitnodiging zou dan bij de app liggen, en dat is voorlopig niet gewenst | 1.5.0 |
| Het rooster afdrukken vanaf de periodepagina van de planner | Planner van de achterwacht | Nu geen prioriteit. Afdrukken geeft alle knoppen mee en alleen de eerste pagina van de lijst. De rest van het rooster ontbreekt dan zonder waarschuwing. Wie het op papier wil, gebruikt de Excel-download van het rooster | 1.6.1 |
| Nieuwe indeling: het eerste onderdeel verspringt even bij een rooster met lege diensten | Planner van de achterwacht | Het aantal lege diensten komt 50 ms na de rest binnen. Zo kort dat het niet stoort. Oplossen kost een wachtmoment voor iedereen | 1.10.0 |
| Het streefbereik per persoon bewaren bij het genereren, zoals de deelnamefactor al wordt bewaard. Dan beoordelen Dienstdoende, *Jouw rooster*, de controle bij publiceren en de overloop een rooster altijd met het bereik waarmee het gemaakt is, ook na een nieuwe regel of een lidmaatschap dat achteraf wordt aangepast | Planner van de achterwacht | Nu geen probleem: er is geen oude periode, en het huidige rooster wordt opnieuw gemaakt met de nieuwe versie. Gevonden bij de audit na 2.6.1 | 2.6.1 |
| Prioriteitenplanner: de fase die de diensten vult krijgt de helft van de zoektijd in plaats van een gelijk deel (nu meestal een kwart). Vindt die fase een rooster zonder lege diensten, dan stopt ze meteen en gaat de rest naar de eerlijkheid. Alleen een periode die niet helemaal te vullen is, kost de eerlijkheid tijd: bij 10 minuten zoektijd 5 minuten in plaats van 7,5. Bewijs met een pytest-test, een mutatie en het scenario met venster 2 een paar keer na elkaar | Planner van de achterwacht | Eerst testen op een representatief voorkeurenoverzicht dat de gebruiker aanlevert. Dat bestand komt niet in de repository. Gevonden bij de controle van 2.9.1: in het scenario van 2032/33 bleef bij venster 2 na de langste poging van 30 minuten 1 dienst leeg. Bij een herhaling was na 20 minuten alles gevuld. Een wijziging aan de solver van de achterwacht, dus de keuze van de gebruiker | 2.9.1 |
| Voorkeur en liever niet voor de SEH-plek en de klinische-echoplek | AIOS en hun planner | De eerste versie verdeelt die plekken alleen op beschikbaarheid: de dagen dat iemand er is en geen dienst heeft (de keuze van de gebruiker in december 2026). Later nog eens over nadenken | 2.9.1 |
| Het stagerooster van de AIOS plannen in de app, in plaats van het alleen in te lezen of in te voeren | Chiefs van de AIOS | Er wordt nog gezocht naar een goede manier om stages te plannen. Eerst de SEH- en echoplekken, met het stagerooster als gegeven | 2.9.1 |
| Niet dienstklaar afleiden uit het stagerooster, in plaats van het apart vast te leggen in Geldig vanaf/tot van het lidmaatschap | Chiefs van de AIOS | Wie niet dienstklaar is, werkt wel en heeft een eigen stagerooster. Eerst de SEH- en echoplekken met het stagerooster zoals de chief het vastlegt | 2.9.1 |

Wat er voor het rooster van de AIOS nog openstaat, staat onderaan
`docs/aios-rooster.md`.
