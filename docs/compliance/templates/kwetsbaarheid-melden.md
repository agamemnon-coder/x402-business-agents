<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Een kwetsbaarheid melden (coordinated vulnerability disclosure)

**Hoe u een kwetsbaarheid in Purser meldt, de regels die u volgt, wat wij beloven (antwoord binnen 3 werkdagen, geen juridische stappen als u de regels volgt, vermelding), volgens de leidraad Coordinated Vulnerability Disclosure van het NCSC.**

[![Sjabloon, geen juridisch advies](https://img.shields.io/badge/sjabloon-geen_juridisch_advies-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Gepubliceerd: altijd](https://img.shields.io/badge/gepubliceerd-altijd-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![English](https://img.shields.io/badge/English-responsible_disclosure-007f78?style=flat-square&labelColor=0b1c2c)](responsible-disclosure.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 21 December 2026 | 21 June 2027 | No | At `/nl/kwetsbaarheid-melden`, always |

> [!IMPORTANT]
> **Geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No).** De Nederlandse tekst van
> [responsible-disclosure.md](responsible-disclosure.md), altijd gepubliceerd op `/nl/kwetsbaarheid-melden`.

## 1. Wij horen het graag

Purser beveiligt betalingen, dus de beveiliging ervan is belangrijk voor ons. Vindt u een zwakke plek in een van onze
systemen, laat het ons dan weten, zodat wij het kunnen oplossen voordat iemand er misbruik van maakt. Purser werkt
alleen met testgeld: er staat geen echt geld op het spel, maar de beveiliging moet werken alsof dat wel zo is.

## 2. Hoe u meldt

1. Meld vertrouwelijk, als GitHub security advisory:
   [github.com/agamemnon-coder/x402-business-agents/security/advisories/new](https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new),
   of per e-mail aan **security@purseragent.com**. Nooit in een openbare issue, pull request, discussie of op sociale
   media.
2. Vermeld wat er geraakt is (het adres, de route, het bestand of de commit), hoe het te reproduceren is, en wat een
   aanvaller ermee zou winnen. Een melding in het Nederlands of Engels is prima.
3. Meld zo snel mogelijk nadat u het vond. Laat contactgegevens achter als u wilt dat wij u bereiken; anoniem melden
   mag ook.

## 3. Wat onder dit beleid valt

- De website purseragent.com en haar pagina's, bestanden en API's.
- De testomgeving van Purser Cloud (`purser-try.max-31b.workers.dev`), waaronder `/try`, `/mcp` en de console.
- De code in de openbare repository en de pakketten die daaruit worden gepubliceerd.

Valt er niet onder: de systemen van onze partners en aanbieders (Airwallex, Alta, Anthropic, Cloudflare, GitHub en de
anderen op onze pagina met [subverwerkers](https://purseragent.com/subprocessors)): meld daar. Ook niet: bevindingen
waarvoor het apparaat, account of de passkey van een ander nodig is.

## 4. De regels

Bij uw onderzoek:

1. veroorzaakt u geen schade, en stopt u zodra u de zwakke plek kunt aantonen;
2. bekijkt, kopieert, wijzigt of verwijdert u niet meer gegevens dan nodig is om haar aan te tonen, en verwijdert u
   verkregen gegevens zodra u heeft gemeld;
3. gebruikt u alleen uw eigen accounts en testondernemingen, en nooit een echt betaalmiddel, een echte bankrekening of
   een echte sleutel;
4. voert u geen denial-of-serviceaanvallen, stresstests, brute-forceaanvallen of geautomatiseerde scans uit die
   sneller gaan dan een mens die bladert;
5. gebruikt u geen social engineering, phishing of fysieke aanvallen, en installeert u geen malware of achterdeur;
6. deelt u de zwakke plek niet met anderen totdat zij is opgelost en u met ons heeft afgesproken wanneer zij openbaar wordt.

## 5. Wat wij beloven

1. Wij bevestigen uw melding **binnen 3 werkdagen** en laten weten wie ernaar kijkt, en **binnen 10 werkdagen** of zij
   onder dit beleid valt en hoe ernstig wij haar vinden.
2. Wij houden u op de hoogte terwijl wij het oplossen.
3. **Als u zich aan deze regels hield, nemen wij geen juridische stappen tegen u en doen wij geen aangifte** voor uw
   onderzoek. Uw onderzoek is binnen dit beleid toegestaan op onze systemen, en wij zien af van de beperkingen in onze
   algemene voorwaarden en ons beleid voor aanvaardbaar gebruik die het in de weg zouden staan.
4. Wij behandelen uw melding vertrouwelijk en delen uw persoonsgegevens niet zonder uw toestemming met anderen, tenzij
   de wet dat vereist.
5. Wij streven ernaar het samen met u op te lossen en openbaar te maken, normaal **binnen 90 dagen**, en wij noemen u
   in de advisory, tenzij u liever niet genoemd wordt.
6. Wij bieden geen beloning: dit is een meldregeling, geen bug bounty.

## 6. Wat wij niet kunnen beloven

Wij kunnen anderen niet binden. Onze belofte geldt niet voor de systemen van onze partners of aanbieders, en het
Openbaar Ministerie beslist zelfstandig over vervolging; het kijkt daarbij of u dit beleid en de regels daarin heeft
gevolgd.

## See also

- [responsible-disclosure.md](responsible-disclosure.md): de Engelse tekst.
