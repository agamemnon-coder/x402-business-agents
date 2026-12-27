<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Pilotovereenkomst: een sjabloon

**Een korte overeenkomst voor een onderneming die Purser met testgeld uitprobeert: 30 dagen en ten hoogste 100 facturen, kosteloos, geen garantie, een aansprakelijkheidsbeperking, geheimhouding, de verwerkersovereenkomst als bijlage, AI-uitvoer als advies, en de CFO van de onderneming die iedere betaling boven de limiet goedkeurt.**

[![Sjabloon, geen juridisch advies](https://img.shields.io/badge/sjabloon-geen_juridisch_advies-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Getekend: met niemand](https://img.shields.io/badge/getekend-met_niemand-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![English](https://img.shields.io/badge/English-pilot_agreement-007f78?style=flat-square&labelColor=0b1c2c)](pilot-agreement.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Signed |
|---|---|---|---|---|---|
| The maintainer | 0.5 (draft) | 27 December 2026 | Before it is offered to anyone | No | With nobody |

> [!IMPORTANT]
> **Sjabloon, geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No).** De Nederlandse
> tekst van [pilot-agreement.md](pilot-agreement.md), artikel voor artikel gelijk. De gegevens van Purser vult de site
> in uit `PURSER_LEGAL_ENTITY`; andere woorden tussen **[haken]** vullen partijen in; `{{placeholders}}` zijn de
> gedeelde instellingen in [README.md](README.md#settings). De site toont deze tekst op `/nl/pilotovereenkomst` alleen
> zolang haar Worker `PURSER_LEGAL_ENTITY` heeft.

## 1. Partijen

- **Aanbieder:** **[Gegevens van Purser: naam, handelsnaam, rechtsvorm en KvK-nummer]** ("Purser").
- **Onderneming:** **[naam en registratienummer van de pilotonderneming]**, vertegenwoordigd door **[naam, functie]**.

De [algemene voorwaarden](algemene-voorwaarden.md) van Purser zijn op de pilot van toepassing. Wijkt deze overeenkomst
ervan af, dan gaat deze overeenkomst voor. *Counsel: open. Purser is een eenmanszaak: de eigenaar tekent persoonlijk en is met zijn privévermogen aansprakelijk; overweeg vóór ondertekening een verzekering of een bv.*

## 2. De pilot

1. Purser geeft de onderneming toegang tot Purser Cloud (en, waar afgesproken, de runner-software) om AI-agents te
   evalueren die inkoopfacturen lezen, controleren en betalingen voorstellen, die de goedkeurders van de onderneming
   goedkeuren of afwijzen.
2. De pilot loopt **30 dagen** vanaf de dag dat hij in Purser Cloud begint, voor ten hoogste **100 eigen facturen**
   van de onderneming. Zijn de 100 facturen gebruikt, dan neemt de onderneming geen nieuwe eigen factuur meer in;
   oefenfacturen en betalingen gaan door tot het einde van de 30 dagen. Na de 30 dagen neemt de onderneming geen nieuwe
   factuur meer in en wordt geen betaling meer ingediend of verstuurd; haar gegevens blijven leesbaar (facturen, betalingen, de
   boekhouding, het audittrail en het rapport). Purser kan de pilot op verzoek van de onderneming verlengen. De
   eigenaren van de onderneming horen het vijf dagen voor het einde van de 30 dagen en bij dat einde. Wordt de pilot
   niet verlengd, dan sluit Purser de onderneming **14 dagen** na het einde van de 30 dagen (later als het bericht over
   het einde nog geen eigenaar heeft bereikt; en vroeg de onderneming om verder te gaan of om een gesprek en kreeg zij nog
   geen antwoord, dan nog later, hoogstens **60 dagen**; na een antwoord blijft zij nog minstens **7 dagen** open, binnen
   die 60 dagen): inloggen, passkeys, sleutels en meldingsadressen eindigen dan, en de
   gegevens van de onderneming worden **30 dagen** na de sluiting verwijderd. Zolang een legal hold geldt, wordt niets gesloten of verwijderd.
3. De reikwijdte van de pilot, de deelnemers en wat succes is, staan in **[bijlage A, samen ingevuld]**.
4. Iedere partij mag de pilot op elk moment per e-mail beëindigen; artikel 7.3 is dan van toepassing.

## 3. Alleen testgeld

1. De pilot verplaatst **alleen testgeld**: betalingen lopen in de sandbox van Airwallex, op een gesimuleerde bank of
   op een openbaar testnet, nooit met echt geld. Echte betalingen vereisen, als het ooit zover komt, een afzonderlijke
   schriftelijke overeenkomst en maken geen deel uit van deze pilot.
2. Niets in de pilot is een betaaldienst van Purser. Purser is software; het houdt, ontvangt of verstuurt nooit het
   geld van de onderneming.

## 4. De onderneming beslist over haar betalingen

1. Iedere betaling boven de limieten die de CFO van de onderneming in Purser instelt, vereist de goedkeuring van de
   eigen **bevoegde goedkeurder van de onderneming (de CFO, of een tweede goedkeurder die de onderneming aanwijst)**,
   gegeven met diens eigen passkey over de exacte voorwaarden van die betaling. Onder die limieten lopen betalingen
   binnen de limieten die de CFO ondertekende.
2. De onderneming bepaalt wie mag goedkeuren, stelt haar limieten in en wijzigt ze, en blijft verantwoordelijk voor
   iedere betaling die haar goedkeurders goedkeuren en voor de limieten die zij instelt. Purser keurt nooit een
   betaling goed voor de onderneming.

## 5. AI-uitvoer is advies

1. De AI-agents van Purser en Ask Purser gebruiken AI-modellen (Claude van Anthropic). Wat zij schrijven (gegevens uit
   facturen, controlenotities, voorstellen, antwoorden) is **advies aan de mensen van de onderneming, geen besluit**,
   en kan onjuist zijn. Het is gemarkeerd als door AI gegenereerd.
2. De onderneming controleert waarop zij vertrouwt. Geen model neemt een besluit met rechtsgevolgen of een
   vergelijkbaar aanzienlijk gevolg voor een persoon.

## 6. Uitvoering door de betaaldienstverlener

1. Wordt een betaling uitgevoerd via een betaaldienstverlener (Airwallex; op een testnet, Alta), dan **gelden voor de
   uitvoering de eigen voorwaarden van die aanbieder**, tussen de onderneming en die aanbieder.
2. Purser is geen partij bij die voorwaarden en is niet verantwoordelijk voor het handelen of de beschikbaarheid van
   de betaaldienstverlener.

## 7. Gegevensbescherming

1. Voor de persoonsgegevens van de onderneming in Purser is de onderneming de verwerkingsverantwoordelijke en Purser
   haar verwerker. De **verwerkersovereenkomst in bijlage B** ([verwerkersovereenkomst.md](verwerkersovereenkomst.md))
   is van toepassing en gaat voor op het gebied van persoonsgegevens.
2. De onderneming uploadt geen echte persoonsgegevens en geen echte facturen buiten wat de pilot nodig heeft, en
   helemaal niets naar de openbare demo of Ask Purser.
3. Na de pilot neemt de onderneming haar export mee; Purser verwijdert haar gegevens 30 dagen na haar vertrek, tenzij
   de onderneming Purser schriftelijk opdraagt haar administratie te archiveren (de verwerkersovereenkomst, artikel 9).
   Sluit Purser een pilot die geëindigd is en niet verlengd (artikel 2.2), dan archiveert Purser niets: de gegevens
   worden 30 dagen na de sluiting verwijderd; een onderneming die haar administratie gearchiveerd wil hebben, vertrekt
   eerst zelf, met die opdracht.

## 8. Geheimhouding

1. Iedere partij houdt de vertrouwelijke informatie van de ander (alles wat als vertrouwelijk is aangemerkt of
   redelijkerwijs zo moet worden begrepen, waaronder de administratie van de onderneming en de niet-openbare plannen van
   Purser) geheim, gebruikt haar alleen voor de pilot, en deelt haar alleen met mensen die haar nodig hebben en aan
   dezelfde plicht gebonden zijn.
2. Dit geldt niet voor informatie die zonder schending openbaar is, al bekend was, zelfstandig is ontwikkeld, of op
   grond van de wet moet worden verstrekt (na de ander te hebben ingelicht waar dat mag). De gepubliceerde broncode van
   Purser (MIT-licentie) is niet vertrouwelijk.
3. Deze plichten gelden tot **{{confidentiality}}** na het einde van de pilot.

## 9. Geen garantie

De pilot wordt **geleverd in de staat waarin hij is en voor zover hij beschikbaar is**, kosteloos, ter evaluatie. Purser geeft geen
garantie dat hij geschikt is voor een doel, foutloos is, bestand is tegen elke aanval of altijd beschikbaar is. Er is
geen service level agreement; de [verklaring over het serviceniveau](serviceniveau.md) beschrijft alleen een
inspanning naar beste vermogen.

## 10. Aansprakelijkheid

1. De totale aansprakelijkheid van Purser onder of in verband met deze pilot is beperkt tot **{{liability_cap}}**.
   Omdat de pilot kosteloos is, is haar aansprakelijkheid uitgesloten voor zover de wet dat toelaat. Houdt die uitsluiting
   geen stand, dan is zij beperkt tot EUR 1.000 in totaal.
2. Geen partij is aansprakelijk voor indirecte schade of gevolgschade, gederfde winst of verloren gegevens, behalve
   zoals artikel 10.3 bepaalt.
3. De beperkingen gelden niet voor aansprakelijkheid die wettelijk niet mag worden beperkt, waaronder voor opzet of
   bewuste roekeloosheid van een partij of haar leidinggevenden.

## 11. Intellectuele eigendom en feedback

Purser behoudt alle rechten op Purser (de openbare code valt onder de MIT-licentie); de onderneming behoudt alle rechten
op haar gegevens. De onderneming mag feedback geven; Purser mag die gebruiken om Purser te verbeteren, zonder
vergoeding en zonder de onderneming te noemen **[tenzij afgesproken]**.

## 12. Recht en rechter

Nederlands recht is van toepassing. Geschillen worden voorgelegd aan **{{forum}}**. {{prevailing_language}}

## Ondertekening

| Voor Purser | Voor de onderneming |
|---|---|
| **[naam, functie, datum]** | **[naam, functie, datum]** |

## Bijlagen

- **Bijlage A:** de reikwijdte van de pilot, de deelnemers en de succesmaatstaven (samen in te vullen).
- **Bijlage B:** de verwerkersovereenkomst ([verwerkersovereenkomst.md](verwerkersovereenkomst.md)), ingevuld en
  getekend.

## See also

- [pilot-agreement.md](pilot-agreement.md): de Engelse tekst.
- [algemene-voorwaarden.md](algemene-voorwaarden.md) en [README.md](README.md).
