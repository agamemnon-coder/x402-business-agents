---
slug: leverancier-nieuw-rekeningnummer
lang: nl
published: 2026-12-24
updated: 2026-12-24
description: Antwoord niet op de mail en betaal nog niet. Bel een nummer dat je al had, schrijf op wie het bevestigde en wijzig dan pas het rekeningnummer. Met bronnen.
---

# Een leverancier heeft een nieuw rekeningnummer: wat doe je?

**Kort antwoord:** betaal nog niet en antwoord niet op het bericht. Bel de leverancier op een nummer dat je al had. Wijzig
het rekeningnummer pas als iemand daar het heeft bevestigd.

## Vijf stappen

1. **Antwoord niet op de mail.** Misschien leest iemand anders mee in de mailbox van je leverancier, en dan krijg je van die
   persoon antwoord. Bel ook niet het nummer op de nieuwe factuur.
2. **Zoek een oud nummer.** Kijk in je eigen leverancierslijst, in een contract of op een factuur die je eerder betaalde.
   KVK zegt hetzelfde: gebruik de contactgegevens uit je eigen administratie, niet die in de factuur
   ([KVK](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).
3. **Bel.** Vraag naar iemand die je daar kent. Laat die het nieuwe rekeningnummer aan jou voorlezen; lees het niet zelf voor.
4. **Schrijf op wie het bevestigde.** De naam, het nummer dat je belde, waar je dat nummer vond, en de datum. Er is een
   [formulier om te printen](terugbelformulier-nieuw-rekeningnummer.md).
5. **Wijzig dan pas het rekeningnummer.** Laat eerst een tweede persoon meekijken. Commerzbank adviseert een vaste werkwijze
   en vier ogen voor zulke wijzigingen
   ([Commerzbank, in het Duits](https://www.commerzbank.de/hilfe/sicherheit-onlinebanking/payment-diversion/)).

## Wat de naamcontrole van de bank bewijst

Je bank vergelijkt de naam die je invult met het rekeningnummer. Voordat je betaalt, zie je een van vier uitkomsten: het
klopt, het klopt bijna, het klopt niet, of iets anders
([ECB, in het Engels](https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html)).

Klopt het, dan horen de naam en het rekeningnummer bij elkaar. Het bewijst niet:

- dat je leverancier om deze wijziging vroeg;
- dat dit het rekeningnummer is dat je eerder betaalde;
- dat de factuur echt is, of dat het bedrag klopt.

Bel dus ook als de naam klopt. Een e-factuur verandert daar niets aan: een geldige e-factuur heeft de juiste vorm, en kan
nog steeds het verkeerde rekeningnummer bevatten.

## De feiten, met hun bron

Elke pagina van buiten waar deze pagina naar verwijst, is gelezen op 24 december 2026.

- **44% van 350 organisaties** was slachtoffer van factuurfraude, in een onderzoek van begin 2026 door Allianz Trade, een
  bedrijf dat kredietverzekeringen verkoopt. Wij lazen het bij KVK, niet in het onderzoek zelf
  ([KVK](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/), bijgewerkt op
  19 november 2026, gelezen op 24 december 2026).
- **Alleen het rekeningnummer klopt niet.** KVK beschrijft nagemaakte facturen van een echte leverancier waarop al het andere
  klopt (dezelfde pagina, gelezen op 24 december 2026).
- **2,2 miljard euro** ging in 2024 in de Europese Economische Ruimte verloren aan fraude met overboekingen, 16% meer dan het
  jaar ervoor. Gebruikers droegen daarvan ongeveer 85%. Dit telt ook consumenten mee, en alle soorten fraude, niet alleen
  facturen
  ([EBA en ECB, 15 december 2025, in het Engels](https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr251215~e133d9d683.en.html),
  gelezen op 24 december 2026).
- **Sinds 9 oktober 2025** geldt de naamcontrole voor banken in het eurogebied
  ([ECB, in het Engels](https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html),
  gelezen op 24 december 2026).

## Al betaald?

Bel meteen je bank en doe aangifte bij de politie. Meld het ook bij de Fraudehelpdesk. KVK noemt alle drie
([KVK](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).

Moet je de echte leverancier dan nog betalen? Meestal wel:
[betaald op een vals rekeningnummer](betaald-op-vals-rekeningnummer.md).

## Wat Purser doet

Een factuur met een ander rekeningnummer dan het bekende wordt vastgehouden
([fraudebescherming, in het Engels](../../security/fraud-defense.md)). In Purser Cloud gaat er niets naar een nieuw of gewijzigd
rekeningnummer tot iemand de leverancier heeft gebeld op een nummer dat niet van de factuur of de e-mail komt, en dat gesprek
met een passkey heeft vastgelegd ([de code](../../../src/policy/callbackVerify.ts)). Een "ja" per e-mail telt niet. Dit staat
standaard aan voor een bedrijf; de CFO kan het uitzetten ([de standaard](../../../src/policy/companyDefaults.ts)). In de demo en
de proef staat het uit.

In onze eigen test van 21 december 2026 werd een factuur met alleen een ander rekeningnummer tegengehouden
([verslag, aanval 36, in het Engels](../../redteam/rerun-2026-12-21.md)).

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)), en geen extern bedrijf
heeft het getest.
