---
slug: mag-ai-agent-facturen-betalen
lang: nl
published: 2026-12-24
updated: 2026-12-24
description: Een AI-agent mag facturen lezen en betalingen klaarzetten. Laat een mens ja zeggen tegen het precieze bedrag. Met de regel uit PSD2 en vragen voor je bank.
---

# Mag een AI-agent facturen betalen voor mijn bedrijf?

**Kort antwoord:** de Europese betaalrichtlijn noemt AI niet. Een betaling telt als jouw bedrijf ermee instemt, op de manier
die je met je bank afsprak. Laat AI dus klaarzetten, en laat een mens ja zeggen, of een vaste regel die een mens instelde.

## Wat de regel zegt

Een betaling is alleen toegestaan als de betaler ermee heeft ingestemd, in de vorm die met de bank of betaaldienst is
afgesproken ([PSD2, artikel 64](https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32015L2366), gelezen op
24 december 2026). Betaalt je bedrijf, dan is je bedrijf de betaler. Elk land zet deze richtlijn om in eigen wetgeving, en die
telt.

Er komen nieuwe Europese regels voor betalingen. Het Europees Parlement keurde ze goed op 15 december 2026. Advocatenkantoor
Stibbe verwacht dat ze eind 2028 of begin 2029 gaan gelden
([Stibbe, in het Engels](https://www.stibbe.com/publications-and-insights/what-changes-now-that-the-european-parliament-has-adopted-psd3-and-the),
15 december 2026).

Dit is algemene informatie, geen juridisch advies.

## Vraag dit aan je bank

Vraag om een antwoord op papier.

- Mag software betalingen starten vanaf onze rekening?
- Wat telt als onze toestemming?
- Staat de naamcontrole ook aan als we een bestand met veel betalingen sturen?

## Wie is verantwoordelijk als de AI een fout maakt?

Reken er niet op dat je de software de schuld kunt geven. Het Britse centrum voor cyberveiligheid schrijft dat mensen
verantwoordelijk blijven voor de keuze om een AI-agent te gebruiken en voor de toegang die hij krijgt
([NCSC, in het Engels](https://www.ncsc.gov.uk/blogs/thinking-carefully-before-adopting-agentic-ai), 15 mei 2026). Dat is een
beveiligingsadvies, geen regel over wie betaalt. Wie de schade draagt, hangt af van je contracten en de wet.

## Zo houd je het in de hand

1. **Splits het werk.** De AI leest en zet klaar. Hij voegt geen leverancier toe, wijzigt geen rekeningnummer en verhoogt geen
   limiet.
2. **Controleer met vaste regels.** Is de factuur nieuw? Is het rekeningnummer hetzelfde als vorige keer? Zie
   [een dubbele factuur](dubbele-factuur-voorkomen.md) en [een nieuw rekeningnummer](leverancier-nieuw-rekeningnummer.md).
3. **Begin met een limiet van nul.** Een mens keurt dan alles goed. Verhoog de limiet pas voor leveranciers die je kent.
4. **Zeg ja tegen precies één betaling.** Leverancier, bedrag, rekening en factuurnummer. Verandert er één, dan geldt het ja
   niet meer.
5. **Bewaar het bewijs.** De factuur, wat de AI voorstelde, elke controle, wie ja zei en wanneer. In Nederland bewaar je je
   administratie minstens 7 jaar
   ([RVO, in het Engels](https://business.gov.nl/regulations/keeping-business-records/), gelezen op 24 december 2026).

## Wat Purser doet

- De agents van Purser lezen facturen en stellen betalingen voor. Code controleert elk voorstel
  ([de controles](../../../src/ap/checkerCore.ts)).
- Binnen jouw limiet betaalt een agent zelf, en alleen als elke controle klopt
  ([de limieten](../../../src/policy/companyDefaults.ts)).
- Daarboven teken jij het precieze bedrag met een passkey, zoals Face ID
  ([de goedkeuring](../../../src/policy/approvals.ts)). Verandert daarna één cent, dan wordt er niets betaald
  ([de controle vlak voor de betaling](../../../src/policy/signedApproval.ts)).
- Geen AI-model kan in jouw plaats goedkeuren ([wat Purser garandeert, met de tests, in het Engels](../../assurance.md)).

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)), en geen extern bedrijf
heeft het getest.
