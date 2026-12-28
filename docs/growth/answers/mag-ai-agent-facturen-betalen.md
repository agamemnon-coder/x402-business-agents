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

De Europese richtlijn heet [PSD2](https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32015L2366). Betaalt je
bedrijf, dan is je bedrijf de betaler. Drie regels tellen hier:

- **Jij stemt in.** Een bank mag een betaling alleen uitvoeren als de betaler ermee instemt, in de vorm die zij samen afspraken
  ([artikel 7:522 BW](https://wetten.overheid.nl/jci1.3:c:BWBR0005290&boek=7&titeldeel=7b&afdeling=2&artikel=522&z=2026-12-09&g=2026-12-09);
  in PSD2 artikel 64).
- **De bank controleert wie je bent.** Start je online een betaling, dan moet je bank in de regel om sterke authenticatie
  vragen, bijvoorbeeld met een app en een code. Die hoort bij dat ene bedrag en die ene ontvanger (PSD2, artikel 97). Software
  die alleen klaarzet, slaat die stap niet over.
- **De aanbieder kan een vergunning nodig hebben.** Dat geldt voor een bedrijf dat voor jou betalingen start vanaf je rekening
  bij een bank (PSD2, artikel 4, punt 15, en artikel 11). Vraag je aanbieder hoe dat zit.

De wetteksten zijn gelezen op 24 december 2026.

Er komen nieuwe Europese regels voor betalingen. Het Europees Parlement keurde ze goed op 15 december 2026. Advocatenkantoor
Stibbe verwacht dat ze eind 2028 of begin 2029 gaan gelden
([Stibbe, in het Engels](https://www.stibbe.com/publications-and-insights/what-changes-now-that-the-european-parliament-has-adopted-psd3-and-the),
15 december 2026).

Dit is algemene informatie, geen juridisch advies.

## Vraag dit aan je bank

Vraag om een antwoord op papier.

- Mag software betalingen starten vanaf onze rekening?
- Wanneer moet een mens inloggen of bevestigen, en geldt dat ook voor een bestand met veel betalingen?
- Wat telt als onze toestemming?
- Staat de naamcontrole ook aan als we een bestand met veel betalingen sturen?

## Wie is verantwoordelijk als de AI een fout maakt?

Reken er niet op dat je de software de schuld kunt geven. Het Britse centrum voor cyberveiligheid schrijft dat mensen
verantwoordelijk blijven voor de keuze om een AI-agent te gebruiken en voor de toegang die hij krijgt
([NCSC, in het Engels](https://www.ncsc.gov.uk/blogs/thinking-carefully-before-adopting-agentic-ai), 15 mei 2026). Dat is een
beveiligingsadvies, geen regel over wie betaalt. Wie de schade draagt, hangt af van je contracten en de wet.

## Zo houd je het in de hand

Hoe Purser deze stappen in code doet, staat in [zo laat je een AI-agent veilig facturen
betalen](ai-agent-facturen-veilig-betalen.md).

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

Purser heeft geen vergunning als betaaldienst ([hoe wij de regel lezen, in het Engels](../../compliance/psd2-sca.md)). Of
Purser er een nodig heeft voordat er echt geld omgaat, moet een jurist nog beoordelen.

Alleen testgeld: Purser heeft nog geen klanten ([bedrijfsmodel, in het Engels](../../business/model.md)), en geen extern
bedrijf heeft het getest.
