<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Beleid voor aanvaardbaar gebruik

**Wat u wel en niet mag met de website van Purser, Purser Cloud, de demo, de API, de MCP-server en de agent-endpoints: alleen testgeld, niets onrechtmatigs, geen aanvallen, en geautomatiseerde toegang binnen robots.txt.**

[![Sjabloon, geen juridisch advies](https://img.shields.io/badge/sjabloon-geen_juridisch_advies-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Gepubliceerd: altijd](https://img.shields.io/badge/gepubliceerd-altijd-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![English](https://img.shields.io/badge/English-acceptable_use-007f78?style=flat-square&labelColor=0b1c2c)](acceptable-use.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 21 December 2026 | 21 June 2027 | No | At `/nl/aanvaardbaar-gebruik`, always |

> [!IMPORTANT]
> **Geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No).** De Nederlandse tekst van
> [acceptable-use.md](acceptable-use.md), altijd gepubliceerd op `/nl/aanvaardbaar-gebruik`.

## 1. Waar het geldt

Dit beleid geldt voor iedereen die purseragent.com, Purser Cloud, de openbare demo, Ask Purser, de API, de MCP-server
en de agent-endpoints (de agent card, A2A, x402-discovery) gebruikt, als persoon of als software die namens iemand
handelt.

## 2. Alleen testgeld

1. Purser werkt alleen met testgeld. Koppel nergens in Purser een echte bank- of betaalrekening en voer die ook
   niet in. Hetzelfde geldt voor een echte API-sleutel, een echt kaartnummer en ieder ander echt betaalmiddel.
2. Upload geen echte persoonsgegevens en geen echte facturen naar de openbare demo of Ask Purser. Upload in een pilot
   alleen wat de pilot nodig heeft, zoals de pilotovereenkomst bepaalt.

## 3. Niets onrechtmatigs

Gebruik Purser niet om:

1. fraude, witwassen, terrorismefinanciering of belastingontduiking te plegen of daarbij te helpen;
2. een persoon of entiteit op een sanctielijst van de EU, de VN of Nederland te betalen of een betaling aan hen voor te
   bereiden, of sancties te ontwijken;
3. persoonsgegevens zonder grondslag te verwerken, of bijzondere categorieën van persoonsgegevens te uploaden;
4. inbreuk te maken op intellectuele eigendom, privacy of andere rechten van wie dan ook;
5. u voor te doen als Purser of als iemand anders, bijvoorbeeld om iemand een betaling te laten goedkeuren of
   bankgegevens te laten wijzigen.

## 4. Geen aanvallen

U mag niet:

1. proberen bij de gegevens van een andere onderneming te komen, bij een account dat niet van u is, of bij een deel van
   Purser waartoe u geen toegang kreeg;
2. proberen een betaling te laten lopen zonder de passkey van de CFO over de exacte voorwaarden, of de voorwaarden na
   ondertekening te wijzigen;
3. een limiet op het aantal verzoeken, de botcontrole, een passkeycontrole, de scheiding tussen ondernemingen of een
   andere beveiligingsmaatregel omzeilen;
4. malware versturen, of een denial-of-serviceaanval, stresstest of grootschalige scan op Purser uitvoeren;
5. Purser tekst voeren die is geschreven om de agents tegen de limieten of instructies van uw onderneming in te laten
   handelen (prompt injection), behalve als beveiligingsonderzoek volgens het
   [beleid voor het melden van kwetsbaarheden](kwetsbaarheid-melden.md), en dan stoppen bij het bewijs.

Beveiligingsonderzoek dat dat beleid volgt, is welkom. Wij nemen er dan geen juridische stappen tegen, zoals dat beleid belooft.

## 5. Geautomatiseerde toegang en AI-agents

1. Crawlers en AI-agents zijn welkom op de openbare pagina's, zoals `/robots.txt` en de Content Signals daarin zeggen.
   Haal de paden die `/robots.txt` uitsluit niet op, en scrape of download niet in bulk buiten wat het toestaat.
2. Verstuur niet te veel verzoeken achter elkaar (niet sneller dan een mens die door de site bladert, tenzij de documentatie van een API meer toestaat) en
   noem uw software in de User-Agent.
3. Verstuur het pilotformulier of een ander formulier niet geautomatiseerd, en maak geen accounts of testondernemingen
   in bulk aan.

## 6. Wat wij mogen doen

Als wij redelijkerwijs menen dat dit beleid wordt geschonden, mogen wij het verkeer blokkeren of beperken, de toegang
opschorten (de algemene voorwaarden, artikel 19), de betrokken gegevens verwijderen, en het melden aan de autoriteiten
waar de wet dat vraagt.

## 7. Misbruik melden

Meld misbruik, phishing uit naam van Purser of een beveiligingsprobleem aan **security@purseragent.com**, of
vertrouwelijk als GitHub security advisory, zoals `/.well-known/security.txt` zegt.

## See also

- [acceptable-use.md](acceptable-use.md): de Engelse tekst.
- [kwetsbaarheid-melden.md](kwetsbaarheid-melden.md) en [algemene-voorwaarden.md](algemene-voorwaarden.md).
