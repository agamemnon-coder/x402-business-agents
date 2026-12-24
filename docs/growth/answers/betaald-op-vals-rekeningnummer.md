---
slug: betaald-op-vals-rekeningnummer
lang: nl
published: 2026-12-24
updated: 2026-12-24
description: Meestal moet je de echte leverancier alsnog betalen. Bel eerst je bank. Wat twee Nederlandse uitspraken zeggen, en welke controle vooraf telt. Met bronnen.
---

# Betaald op een vals rekeningnummer: moet je nog een keer betalen?

**Kort antwoord:** in beginsel wel. Je leverancier heeft zijn geld niet gekregen en mag er meestal om blijven vragen. Bel eerst
meteen je bank, doe aangifte, en zoek dan uit wie welke voorzorg nam.

## Doe dit nu

1. **Bel je bank.** Vraag of de betaling nog terug kan. Doe het meteen.
2. **Doe aangifte bij de politie en meld het bij de Fraudehelpdesk.** Terugkrijgen is niet eenvoudig
   ([KVK, 19 november 2026](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).
3. **Bel je leverancier** op een nummer dat je al had. Misschien is de mailbox daar gehackt, en krijgen andere klanten dezelfde
   mail.
4. **Bewaar alles.** De mail met zijn volledige gegevens, de factuur, en wie de betaling goedkeurde.
5. **Zet andere betalingen aan deze leverancier stil** tot je het rekeningnummer hebt gecontroleerd.

## Wat de rechter zei

- **De webwinkel die nog een keer moest betalen.** Een webwinkel kreeg een verzoek vanuit de echte, gehackte mailbox van een
  leverancier. De rechtbank vond dat zij had moeten twijfelen: een Nederlandse leverancier vroeg opeens om een Spaanse rekening.
  Bellen naar een bekend nummer had gekund. De webwinkel moest alsnog 745.624 euro betalen, plus rente en kosten
  ([rechtbank Midden-Nederland, 14 april 2021](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBMNE:2021:1528)). Dit is de
  uitspraak van de eerste rechter.
- **De koper die niet nog een keer hoefde te betalen.** De Hoge Raad noemt als uitgangspunt dat een vals bericht niet voor
  rekening komt van degene van wie het leek te komen. Soms ligt dat geheel of deels anders. Dan kan meetellen welke voorzorg
  beide partijen namen ([Hoge Raad, 28 mei 2021](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2021:783)).

Beide uitspraken zijn gelezen op 24 december 2026. Dit is algemene informatie, geen juridisch advies: vraag bij schade een
jurist.

## Wat je vooraf kunt laten zien

De vraag is dus wat je deed voordat je betaalde. Dit kun je later laten zien:

- je belde een nummer dat je al had, en schreef op wie het nieuwe rekeningnummer noemde
  ([een formulier om te printen](terugbelformulier-nieuw-rekeningnummer.md));
- een tweede persoon zag het oude nummer, het nieuwe nummer en de notitie van het gesprek. De politie raadt aan dat twee
  personen een betaling goedkeuren
  ([politie, gelezen op 24 december 2026](https://www.politie.nl/informatie/tips-om-digitale-factuurfraude-te-voorkomen.html));
- de naamcontrole van je bank stond aan. Bedrijven kunnen die voor een bestand met veel betalingen uitzetten
  ([European Payments Council, 17 juli 2025, in het Engels](https://www.europeanpaymentscouncil.eu/faq/verification-payee-scheme/rulebook/clarifications-about-provision-vop-services-bulk-files)).
  Vraag na hoe het bij jou staat.

Alle stappen staan in [een leverancier heeft een nieuw rekeningnummer](leverancier-nieuw-rekeningnummer.md).

## Wat Purser doet

Purser houdt een factuur met een ander rekeningnummer vast
([fraudebescherming, in het Engels](../../security/fraud-defense.md)). In Purser Cloud gaat er niets naar dat nummer tot iemand
de leverancier heeft gebeld, en dat gesprek met een passkey heeft vastgelegd
([de code](../../../src/policy/callbackVerify.ts)). Dit staat standaard aan; de CFO kan het uitzetten
([de standaard](../../../src/policy/companyDefaults.ts)). In onze eigen test van 21 december 2026 werd zo'n factuur
tegengehouden ([verslag, aanval 36, in het Engels](../../redteam/rerun-2026-12-21.md)).

Purser haalt geen geld terug dat al weg is, en een controle vooraf is geen belofte dat het nooit misgaat.

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)), en geen extern bedrijf
heeft het getest.
