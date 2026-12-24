---
slug: dubbele-factuur-voorkomen
lang: nl
published: 2026-12-24
updated: 2026-12-24
description: Hoe dezelfde factuur twee keer binnenkomt, zes stappen om dat vóór de betaling te zien, en wat je doet als je al dubbel hebt betaald. Met bronnen.
---

# Dubbele factuur: hoe voorkom je dat je twee keer betaalt?

**Kort antwoord:** gebruik één adres voor facturen, zet elke leverancier maar één keer in je systeem, en vergelijk vlak voor de
betaling met wat al betaald is. Zoek niet alleen op factuurnummer: door één typefout zie je de dubbele niet.

## Zes stappen vóór de betaling

1. **Kies één adres voor facturen.** Krijgt een collega een factuur, dan stuurt die hem door naar dat adres.
2. **Zet elke leverancier één keer in je systeem.** Zoek op KVK-nummer, btw-nummer en rekeningnummer voordat je een nieuwe
   aanmaakt.
3. **Neem het factuurnummer precies over.** Een ondernemer mag een factuurnummer maar één keer gebruiken
   ([Belastingdienst, 7 september 2026](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/facturen_maken/factuureisen/factuureisen)).
   Twee leveranciers kunnen wel hetzelfde nummer hebben. Vergelijk dus per leverancier.
4. **Zoek ook op bijna gelijk.** Laat streepjes, spaties en nullen vooraan weg. Zoek daarna op dezelfde leverancier met
   hetzelfde bedrag, ook als het nummer anders is.
5. **Vergelijk met wat al betaald is.** Ook per incasso en creditcard.
6. **Laat een tweede persoon beslissen over een waarschuwing.** Schrijf op waarom de factuur toch door mag.

Een gelijk bedrag is nog geen bewijs. Huur en abonnementen kosten vaak elke maand hetzelfde. Kijk daarom ook naar de periode.

## Hoe ze ontstaan

De interne toezichthouder van het Amerikaanse spoorbedrijf Amtrak zocht uit hoe 25 dubbele betalingen ontstonden
([Amtrak OIG, 20 september 2013, in het Engels](https://amtrakoig.gov/sites/default/files/reports/final_report_enhanced_controls_needed_to_avoid_duplicate_payments_-_sign....pdf)).
Het is een oud rapport over één groot bedrijf, dus de aantallen zeggen niets over jouw bedrijf. De oorzaken wel. Sommige
betalingen hadden er meer dan één:

- **Twee ingangen (14 keer).** De factuur ging naar de administratie én naar een collega, die hem ook indiende.
- **Waarschuwing genegeerd (12 keer).** Het systeem hield de factuur tegen; een medewerker liet hem toch door.
- **Nummer anders ingevoerd (7 keer).** Bijvoorbeeld AMT14000612 in plaats van AMT1400-0612.
- **Leverancier dubbel in het systeem (6 keer).** Dan ziet het systeem twee losse facturen.

## Soms is het fraude

Krijg je een factuur nog een keer, met een ander rekeningnummer? Betaal nog niet. De politie beschrijft hoe daders een echte
factuur onderscheppen, het rekeningnummer aanpassen en hem doorsturen
([politie, gelezen op 24 december 2026](https://www.politie.nl/informatie/wat-is-digitale-factuurfraude.html)). Bel de
leverancier op een nummer dat je al had: [zo doe je dat](leverancier-nieuw-rekeningnummer.md).

## Al dubbel betaald?

Vraag het bedrag schriftelijk terug bij de leverancier, of spreek af dat die het verrekent. Je mag terugvragen wat je zonder
geldige reden betaalde
([artikel 6:203 BW, gelezen op 24 december 2026](https://wetten.overheid.nl/jci1.3:c:BWBR0005289&boek=6&titeldeel=4&afdeling=2&artikel=203&z=2026-12-09&g=2026-12-09)).

- **Een overboeking** draait je bank meestal niet terug. Vraag het geld dus eerst aan de ontvanger. Reageert de ontvanger niet,
  dan kan je bank een verzoek tot terugbetaling doorsturen. De ontvanger beslist zelf. Voor een hele batch die dubbel ging,
  hebben Nederlandse banken een aparte procedure. Die is bedoeld voor grote zakelijke klanten en fouten van een bank
  ([Betaalvereniging Nederland, 8 september 2026](https://www.betaalvereniging.nl/kennisbank/overboeken/procedure-herstelboekingen/)).
- **Een gewone incasso** kun je bijvoorbeeld bij Rabobank tot 8 weken na de afschrijving zelf terugboeken. Een zakelijke
  incasso (Bedrijven Euro-incasso) niet
  ([Rabobank, 25 november 2026](https://www.rabobank.nl/bedrijven/service/betalen-en-ontvangen/zakelijke-incasso-beheren)).

Dit is algemene informatie, geen juridisch advies. Gaat het om veel geld of een conflict, vraag dan een jurist.

## Wat Purser doet

- Een factuur die al betaald is, wordt geweigerd. In onze eigen test van 21 december 2026 ook toen het nummer in kleine
  letters stond ([verslag, aanval 31 en 39, in het Engels](../../redteam/rerun-2026-12-21.md)).
- Hetzelfde bedrag van dezelfde leverancier onder een ander nummer gaat eerst naar een mens. Die controle kijkt standaard
  45 dagen rond de factuur- of leverdatum ([de instelling](../../../src/config/checkNumbers.ts)). Een kopie met een ander nummer
  die later komt, ziet deze controle niet.
- Hetzelfde nummer en hetzelfde bedrag van een andere leverancier gaat ook eerst naar een mens: het kan een kopie zijn onder
  een andere naam ([de controle](../../../src/ap/checkerCore.ts)).
- Een betaling krijgt een vast kenmerk uit het bedrijf en de factuur, zodat de bank dezelfde opdracht niet twee keer uitvoert
  ([de code](../../../src/payouts/requestId.ts)).

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)), en geen extern bedrijf
heeft het getest.
