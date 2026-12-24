---
slug: terugbelformulier-nieuw-rekeningnummer
lang: nl
published: 2026-12-24
updated: 2026-12-24
description: Gratis formulier om te printen als een leverancier een nieuw rekeningnummer heeft. Wie belde, welk nummer, wie bevestigde het. Zonder aanmelden.
---

# Terugbelformulier: een leverancier heeft een nieuw rekeningnummer

**Kort antwoord:** print deze pagina, bel de leverancier op een nummer dat je al had, en vul in wie het bevestigde. Bewaar het
formulier bij de factuur. Gratis, zonder aanmelden.

## Het formulier

| Vraag | Vul in |
|---|---|
| Leverancier | |
| Factuurnummer en bedrag | |
| Oud rekeningnummer | |
| Nieuw rekeningnummer op het bericht | |
| Hoe kwam het bericht binnen? | |
| Telefoonnummer dat je belde | |
| Waar vond je dat nummer? (niet op dit bericht) | |
| Met wie sprak je? | |
| Nieuw nummer, zoals de leverancier het noemde | |
| Zijn beide nieuwe nummers gelijk? | |
| Datum en tijd van het gesprek | |
| Gebeld door (naam en handtekening) | |
| Nagekeken door een tweede persoon | |

## Drie regels bij het bellen

1. **Bel een nummer dat je al had.** Niet het nummer op de factuur of in de e-mail: dat kan van de oplichter zijn
   ([politie, gelezen op 24 december 2026](https://www.politie.nl/informatie/tips-om-digitale-factuurfraude-te-voorkomen.html)).
2. **Laat de ander het rekeningnummer noemen.** Lees het niet zelf voor, want dan hoeft de ander alleen ja te zeggen.
3. **Klopt het niet? Betaal niet.** Vertel het je leverancier: misschien is de mailbox daar gehackt
   ([KVK, 19 november 2026](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).

Waarom dit nodig is, staat in [een leverancier heeft een nieuw rekeningnummer](leverancier-nieuw-rekeningnummer.md). Is het al
misgegaan, lees dan [betaald op een vals rekeningnummer](betaald-op-vals-rekeningnummer.md).

## Wat Purser doet

In Purser Cloud leg je zo'n gesprek vast op het scherm. Er gaat niets naar een nieuw rekeningnummer tot iemand het gesprek met een
passkey heeft vastgelegd ([de code](../../../src/policy/callbackVerify.ts)). Een nummer van de factuur telt niet, en een "ja"
per e-mail ook niet ([fraudebescherming, in het Engels](../../security/fraud-defense.md)). Dit staat standaard aan
voor een bedrijf; de CFO kan het uitzetten ([de standaard](../../../src/policy/companyDefaults.ts)). In de demo en de proef staat
het uit. In onze eigen test van 21 december 2026 veranderde een brief over een
nieuw rekeningnummer niets ([verslag, aanval 40, in het Engels](../../redteam/rerun-2026-12-21.md)).

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)).
