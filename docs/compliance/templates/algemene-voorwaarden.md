<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Algemene voorwaarden: een sjabloon

**Concept-algemene voorwaarden voor Purser Cloud, de pilot en de openbare demo, alleen voor zakelijke klanten, met testgeld: wat Purser is en niet is, wie betalingen goedkeurt, AI-uitvoer als advies, uw verplichtingen, een aansprakelijkheidsbeperking, overmacht, opschorting, beëindiging en Nederlands recht.**

[![Sjabloon, geen juridisch advies](../../assets/badges/sjabloon-geen_juridisch_advies-46596a.svg)](#document-control)&nbsp;[![Reviewed by counsel: no](../../assets/badges/reviewed_by_counsel-no-46596a.svg)](#document-control)&nbsp;[![Gepubliceerd: alleen met de entiteit ingesteld](../../assets/badges/gepubliceerd-alleen_met_de_entiteit_ingesteld-46596a.svg)](#document-control)&nbsp;[![English](../../assets/badges/English-terms_of_service-007f78.svg)](terms-of-service.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.1 | 28 December 2026 | Before Purser Cloud is offered outside a written pilot | No | Only while the site's Worker has `PURSER_LEGAL_ENTITY` |

> [!IMPORTANT]
> **Sjabloon, geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No); door niemand
> aanvaard.** De Nederlandse tekst van [terms-of-service.md](terms-of-service.md), clausule voor clausule gelijk. Woorden
> tussen **[haken]** vult de site in (de gegevens van Purser, uit `PURSER_LEGAL_ENTITY`); `{{placeholders}}` zijn de
> gedeelde instellingen in [README.md](README.md#settings); *notities met Counsel: open* zijn voor de advocaat en staan
> niet op de pagina. De site toont deze tekst op `/nl/voorwaarden` alleen zolang haar Worker `PURSER_LEGAL_ENTITY` heeft.

## 1. Wie wij zijn en waarop deze voorwaarden van toepassing zijn

1. Dit zijn de algemene voorwaarden van **[Gegevens van Purser: naam, handelsnaam, rechtsvorm en KvK-nummer]**
   ("Purser", "wij", "ons"). Zij zijn van toepassing op elk aanbod, elke pilotaanvraag, elke pilot en elke overeenkomst
   waarmee wij een onderneming ("u") toegang geven tot Purser: Purser Cloud, de console, de API en de MCP-server, waar
   afgesproken de runner-software, en de openbare demo (samen "de dienst").
2. U aanvaardt ze door het vakje aan te vinken waarmee u ze aanvaardt (bijvoorbeeld op het pilotformulier) of door een
   overeenkomst te tekenen die ernaar verwijst. Wij leggen de versie en de SHA-256 van de tekst die u aanvaardde vast,
   met het tijdstip.
   *Counsel: open. Nagaan of het aanvinken van een niet-voorafgevinkt vakje naast een link naar de volledige tekst, vóór verzending, volstaat als terhandstelling langs elektronische weg (art. 6:234 lid 2 en 3 BW), en of de vastlegging van versie, hash en tijdstip als bewijs volstaat.*
3. Uw eigen algemene voorwaarden zijn niet van toepassing. *Counsel: open. Art. 6:225 lid 3 BW: uitdrukkelijke van-de-hand-wijzing; formulering nagaan.*
4. Wijkt een schriftelijke overeenkomst met u (zoals een getekende pilotovereenkomst) af van deze voorwaarden, dan gaat
   die overeenkomst voor. Onze verwerkersovereenkomst gaat voor op het gebied van persoonsgegevens. Deze voorwaarden gaan
   voor op het beleid voor aanvaardbaar gebruik en de verklaring over het serviceniveau.

## 2. Alleen voor zakelijke klanten

De dienst is bestemd voor ondernemingen en organisaties die handelen in de uitoefening van een beroep of bedrijf, niet
voor consumenten. Door deze voorwaarden te aanvaarden bevestigt u dat u voor een onderneming handelt en haar mag binden.
*Counsel: open. Geen consumentenrecht (B2B). Kleine ondernemingen kunnen via reflexwerking (art. 6:233 sub a BW) een beroep doen op de zwarte en grijze lijst (art. 6:236 en 6:237 BW); grote ondernemingen (art. 6:235 BW) kunnen zich niet op art. 6:233 en 6:234 BW beroepen. De clausules over aansprakelijkheid, opschorting en vervaltermijn aan beide lijsten toetsen.*

## 3. Wat Purser is, en niet is

1. Purser is software: AI-agents die inkoopfacturen lezen, controleren en betalingen voorstellen, een console, een API,
   een MCP-server en vastleggingen die u kunt controleren.
2. **Purser is geen bank, geen betaalinstelling en geen elektronischgeldinstelling, en verleent geen betaaldiensten.**
   Purser houdt, ontvangt of verstuurt nooit uw geld en zit nooit in de geldstroom. Een betaling wordt uitgevoerd door
   een betaaldienstverlener waarbij u zelf een rekening heeft, volgens diens eigen voorwaarden.
3. **De agents doen alleen voorstellen.** Een betaling boven de limieten die uw CFO instelt, vereist de handtekening
   van uw eigen bevoegde goedkeurder met diens passkey over de exacte voorwaarden van die betaling; de code van Purser
   weigert elke betaling waarvan de voorwaarden ook maar één cent afwijken van wat werd ondertekend. Onder die limieten lopen
   betalingen alleen binnen de limieten die uw CFO ondertekende.
4. Purser geeft geen juridisch, fiscaal, boekhoudkundig of financieel advies.

## 4. Alleen testgeld

1. **De dienst werkt vandaag alleen met testgeld**: de Airwallex-sandbox, een gesimuleerde bank en een openbaar
   testnet (Alta). **Niets in de dienst verplaatst echt geld**, totdat een nieuwe versie van deze voorwaarden en een
   afzonderlijke schriftelijke overeenkomst anders bepalen.
2. U koppelt geen echte bank- of betaalrekening, geen echte API-sleutel en geen echte kaart aan de dienst.

## 5. Uw account en uw mensen

1. U bepaalt wie in uw onderneming welke rol heeft, u houdt de passkeys, sleutels en apparaten van uw mensen veilig, en
   u meldt ons direct via **security@purseragent.com** als u denkt dat een account, passkey of sleutel wordt misbruikt.
2. U bent verantwoordelijk voor alles wat onder uw account en met uw passkeys en sleutels gebeurt.

## 6. U keurt uw betalingen goed

1. U stelt de limieten in en wijzigt ze, u bepaalt wie mag goedkeuren, en u bent verantwoordelijk voor elke betaling
   die uw goedkeurders goedkeuren en voor elke betaling binnen de limieten die u instelde.
2. Wij keuren nooit een betaling voor u goed, en geen model, agent, tool of API kan dat.

## 7. AI-uitvoer is advies

Purser gebruikt AI-modellen (vandaag Claude van Anthropic) om documenten te lezen, betalingen voor te stellen,
controlenotities te schrijven en vragen te beantwoorden. Die uitvoer is advies, gemarkeerd als door AI gegenereerd, en
kan onjuist of onvolledig zijn. U controleert waarop u vertrouwt. Geen model neemt een besluit met rechtsgevolgen of
een vergelijkbaar aanzienlijk gevolg voor een persoon.

## 8. Uw verplichtingen

U:

1. stelt limieten in die bij uw onderneming passen, en herziet ze;
2. controleert een leverancier, en elke wijziging van diens bankgegevens, via een kanaal dat u vertrouwt voordat u een
   betaling aan die leverancier goedkeurt;
3. controleert wat de agents lezen en voorstellen voordat u het goedkeurt, en voert uw eigen administratie zoals de wet
   van u vraagt;
4. uploadt alleen gegevens die u mag verwerken, en geen bijzondere categorieën van persoonsgegevens;
5. houdt zich aan het [beleid voor aanvaardbaar gebruik](aanvaardbaar-gebruik.md);
6. houdt de contactgegevens die u ons gaf actueel, zodat wij u kunnen bereiken over beveiliging en wijzigingen.

## 9. De pilot

1. Een pilot is kosteloos, tenzij schriftelijk anders afgesproken. Hij loopt **30 dagen** vanaf de dag dat uw pilot in
   Purser Cloud begint, voor ten hoogste **100 van uw eigen facturen**.
2. Zijn de 100 facturen gebruikt, dan neemt uw onderneming geen nieuwe eigen factuur meer in; oefenfacturen en
   betalingen gaan door tot het einde van de 30 dagen. Na de 30 dagen neemt zij geen nieuwe factuur meer in en wordt
   geen betaling meer ingediend of verstuurd; uw gegevens blijven leesbaar (facturen, betalingen, de boekhouding, het audittrail
   en het rapport). Op uw verzoek kunnen wij de pilot verlengen; wij beslissen of wij verlengen. Uw eigenaren horen het
   vijf dagen voor het einde van de 30 dagen en opnieuw bij dat einde.
3. Wordt de pilot niet verlengd, dan sluiten wij uw onderneming **14 dagen** na het einde van de 30 dagen (later als
   het bericht over het einde nog geen van uw eigenaren heeft bereikt; en vroeg u om verder te gaan of om een gesprek en
   kreeg u nog geen antwoord van ons, dan nog later, hoogstens **60 dagen**; na ons antwoord blijft zij nog minstens
   **7 dagen** open, binnen die 60 dagen): inloggen, passkeys, sleutels en
   meldingsadressen eindigen dan, en uw gegevens worden **30 dagen** na de sluiting verwijderd. Neem uw export mee
   vóór de sluiting: daarna logt niemand meer in om haar op te halen. Zolang een juridische blokkade (legal hold)
   geldt, wordt niets gesloten of verwijderd.
4. Een pilot is een evaluatie. Artikel 15 (geen garantie) en artikel 16 (aansprakelijkheid) zijn er volledig op van
   toepassing.
5. Wij tellen hoe de pilot verloopt: welke stappen in uw onderneming in Purser Cloud zijn gezet, hoe vaak, wanneer en op
   hoeveel dagen; hoeveel oefenfacturen met een valstrik zijn tegengehouden; wat Claude ons voor uw onderneming kostte;
   en uw antwoord op één vraag (ja, misschien of nee), dat wij bewaren bij de berichten die u ons stuurt. Wij gebruiken
   dit om Purser te verbeteren en om te zien of de pilot werkt. In de telling staan geen leverancier, geen bedrag van u
   en geen naam van een persoon, en zij plaatst geen cookie. Wij laten haar aan niemand buiten Purser zien in een vorm
   die uw onderneming noemt; totalen mogen wij laten zien zodra zij over ten minste vijf ondernemingen gaan en er geen
   noemen. De telling verdwijnt wanneer de gegevens van uw onderneming verdwijnen. U kunt uw onderneming op elk moment
   buiten de telling laten, bij **Jouw pilot**; verder verandert er dan niets voor u.

## 10. Vergoeding

De pilot is kosteloos. Een vergoeding na de pilot wordt eerst schriftelijk met u afgesproken; zonder zo'n afspraak
brengen wij u nooit iets in rekening.

## 11. Gegevensbescherming

1. Voor uw gegevens in Purser Cloud bent u de verwerkingsverantwoordelijke en zijn wij uw verwerker: onze
   [verwerkersovereenkomst](verwerkersovereenkomst.md) is van toepassing en maakt deel uit van deze voorwaarden.
2. Voor onze eigen activiteiten (de website, de demo, Ask Purser, pilotaanvragen en privacyverzoeken, beveiligingslogboeken)
   zijn wij de verwerkingsverantwoordelijke, zoals onze [privacyverklaring](https://purseragent.com/privacy) zegt.

## 12. Geheimhouding

1. Elke partij houdt de vertrouwelijke informatie van de ander (alles wat als vertrouwelijk is aangemerkt of
   redelijkerwijs zo moet worden begrepen, waaronder uw administratie en onze niet-openbare plannen) geheim, gebruikt
   haar alleen voor de dienst, en deelt haar alleen met mensen die haar nodig hebben en aan dezelfde plicht gebonden
   zijn.
2. Dit geldt niet voor informatie die zonder schending van dit artikel openbaar is, al bekend was, zelfstandig is
   ontwikkeld, of op grond van de wet moet worden verstrekt (na de ander te hebben ingelicht waar dat mag).
3. De broncode van Purser is gepubliceerd onder de MIT-licentie en is niet vertrouwelijk.
4. Deze plichten gelden tot **{{confidentiality}}** na het einde van de overeenkomst.

## 13. Intellectuele eigendom

1. Wij behouden alle rechten op de dienst. De code in onze openbare repository valt onder haar eigen licentie (MIT);
   deze voorwaarden beperken niet wat die licentie toestaat.
2. U behoudt alle rechten op uw gegevens. U geeft ons het recht ze te verwerken, alleen om de dienst aan u te
   leveren, zoals de verwerkersovereenkomst bepaalt.
3. U mag ons feedback geven; wij mogen die gebruiken om de dienst te verbeteren, zonder vergoeding en zonder u te
   noemen.

## 14. Beschikbaarheid, ondersteuning en wijzigingen van de dienst

1. Wij streven de doelen na uit onze [verklaring over het serviceniveau](serviceniveau.md), naar beste vermogen; wij
   beloven geen serviceniveau.
2. Wij mogen de dienst wijzigen. Beperkt een wijziging iets waar u op vertrouwt, dan laten wij u dat
   **{{change_notice}}** van tevoren weten, tenzij de beveiliging of de wet een snellere wijziging vereist.

## 15. Geen garantie

De dienst wordt geleverd in de staat waarin hij is en voor zover hij beschikbaar is. Voor zover de wet het toelaat, geven wij geen
garantie dat hij geschikt is voor een bepaald doel, foutloos of ononderbroken werkt, bestand is tegen elke aanval, of
dat de AI-uitvoer juist is. *Counsel: open. Toetsen aan art. 6:248 lid 2 BW en, waar van toepassing, art. 7:17 BW.*

## 16. Aansprakelijkheid

1. Onze totale aansprakelijkheid voor alle vorderingen samen, op grond van deze voorwaarden en iedere overeenkomst
   daaronder, ongeacht de grondslag, is beperkt tot **{{liability_cap}}**. Heeft u ons in die periode niets betaald,
   zoals tijdens een kosteloze pilot of op de openbare demo, dan is onze aansprakelijkheid uitgesloten voor zover de
   wet dat toelaat. Houdt die uitsluiting geen stand, dan is onze totale aansprakelijkheid beperkt tot EUR 1.000.
2. Wij zijn nooit aansprakelijk voor indirecte schade of gevolgschade, gederfde winst, gemiste besparingen, verloren of
   beschadigde gegevens, reputatieschade, boetes, of schade door:
   - een betaling die uw goedkeurder goedkeurde, of die binnen door u ingestelde limieten liep;
   - een leverancier of bankgegeven dat u niet controleerde;
   - AI-uitvoer waarop u vertrouwde zonder die te controleren;
   - het handelen of falen van een betaaldienstverlener, testnet, AI-aanbieder, hostingaanbieder of andere dienst die u
     koppelt.
3. Deze beperkingen gelden niet voor schade door opzet of bewuste roekeloosheid van Purser of haar leidinggevenden,
   en niet voor aansprakelijkheid die volgens dwingend recht niet mag worden beperkt. Zij beschermen ook de eigenaar
   van Purser, persoonlijk, en iedereen die voor Purser werkt; ieder van hen kan er een beroep op doen.
4. Een vordering vervalt als u ons er niet schriftelijk over heeft ingelicht binnen **{{claim_period}}** nadat u de
   schade kende of had moeten kennen.
5. Voordat wij in verzuim zijn, stelt u ons schriftelijk in gebreke met een redelijke termijn om het te herstellen,
   tenzij dat onmogelijk is.
*Counsel: open. Purser is een eenmanszaak: de eigenaar is met zijn privévermogen aansprakelijk, dus de beperking telt; overweeg een verzekering (geen polis vastgelegd) of een bv. Een beperking tot nul bij een kosteloze pilot toetsen aan art. 6:248 lid 2 BW, en de vervaltermijn aan art. 6:237 sub h BW (reflexwerking). De uitzondering voor opzet en bewuste roekeloosheid volgt de rechtspraak over exoneratiebedingen.*

## 17. Vrijwaring

U vrijwaart ons tegen aanspraken van derden, waaronder toezichthouders, die voortvloeien uit gegevens die u zonder
recht uploadde, of uit uw gebruik van de dienst in strijd met deze voorwaarden of de wet.
*Counsel: open. Reikwijdte en redelijkheid toetsen voor een kleine zakelijke klant.*

## 18. Overmacht

1. Geen partij is aansprakelijk voor een tekortkoming door omstandigheden buiten haar redelijke macht, waaronder
   storingen bij hosting-, netwerk- of AI-aanbieders, betaaldienstverleners of testnetten, aanvallen zoals een
   denial of service, stroomstoringen, overheidsmaatregelen, oorlog, pandemie en stakingen (art. 6:75 BW).
2. Duurt de overmacht langer dan **{{force_majeure}}**, dan mag elke partij de overeenkomst schriftelijk beëindigen,
   zonder schadevergoeding verschuldigd te zijn.

## 19. Opschorting

1. Wij mogen de dienst geheel of gedeeltelijk direct opschorten, zonder daarvoor aansprakelijk te zijn, als wij
   redelijkerwijs menen dat uw gebruik deze voorwaarden of het beleid voor aanvaardbaar gebruik schendt, de dienst, onze
   andere klanten of derden in gevaar brengt, of onrechtmatig is, of als de wet of een autoriteit dat vereist.
2. Wij laten u weten waarom, tenzij de wet dat verbiedt, en heffen de opschorting op zodra de oorzaak weg is. Tijdens
   de opschorting blijven uw gegevens leesbaar voor export, tenzij juist dat het risico is.
*Counsel: open. Toetsen aan art. 6:237 sub c BW (reflexwerking) en de eis van evenredigheid.*

## 20. Duur en beëindiging

1. De overeenkomst loopt vanaf uw aanvaarding totdat zij wordt beëindigd. Een pilot eindigt zoals artikel 9 bepaalt,
   tenzij anders afgesproken.
2. U mag de overeenkomst op elk moment beëindigen, per e-mail.
3. Wij mogen haar beëindigen met een opzegtermijn van **{{termination_notice}}**, per e-mail. Wij mogen haar direct
   beëindigen als u deze voorwaarden wezenlijk schendt en dat niet binnen 14 dagen na onze melding herstelt, als u in
   staat van faillissement wordt verklaard of surseance van betaling krijgt, of als de wet dat vereist.

## 21. Uw gegevens aan het einde

1. Voordat u vertrekt, neemt u uw export mee (JSON en CSV). Wij verwijderen uw gegevens 30 dagen nadat u bent
   vertrokken, tenzij u ons opdraagt uw administratie te archiveren voor de zeven jaar die de Nederlandse wet van u
   vraagt ([bewaartermijnen](https://purseragent.com/retention)). De verwerkersovereenkomst, artikel 9, regelt hoe.
2. Beëindigen wij de dienst, dan geven wij u tijd om uw export mee te nemen, tenzij de wet dat verbiedt.

## 22. Wijziging van deze voorwaarden

1. Wij mogen deze voorwaarden wijzigen. Wij publiceren de nieuwe versie, met haar versienummer en SHA-256, en laten
   u dat **{{change_notice}}** voordat zij geldt per e-mail weten, tenzij de wet een wijziging eerder vereist.
2. Bent u het niet eens met een wijziging, dan mag u de overeenkomst beëindigen voordat zij geldt. Een wijziging geldt
   niet voor een lopende pilot, tenzij u haar aanvaardt.

## 23. Taal

{{prevailing_language}}

## 24. Toepasselijk recht en bevoegde rechter

1. Op deze voorwaarden is Nederlands recht van toepassing. Het Weens Koopverdrag is niet van toepassing.
2. Geschillen worden voorgelegd aan **{{forum}}**, tenzij dwingend recht een andere rechter bevoegd maakt.
*Counsel: open. Art. 108 Rv: de werking van een forumkeuze voor kantonzaken (vorderingen tot EUR 25.000) nagaan.*

## 25. Overige bepalingen

1. Is een bepaling nietig of vernietigbaar, dan blijft de rest van kracht, en vervangen partijen haar door een geldige
   bepaling die er zo dicht mogelijk bij ligt.
2. U mag uw rechten of verplichtingen niet zonder onze schriftelijke toestemming overdragen. Wij mogen de overeenkomst
   overdragen aan een opvolger van onze onderneming, en laten u dat weten.
3. Mededelingen gaan per e-mail: aan ons via het adres op onze [juridische pagina](https://purseragent.com/legal), aan u
   via het adres dat u ons gaf.

## See also

- [terms-of-service.md](terms-of-service.md): de Engelse tekst.
- [pilotovereenkomst.md](pilotovereenkomst.md), [verwerkersovereenkomst.md](verwerkersovereenkomst.md),
  [aanvaardbaar-gebruik.md](aanvaardbaar-gebruik.md) en [serviceniveau.md](serviceniveau.md).
- [README.md](README.md): alle sjablonen, hun pagina's en de gedeelde instellingen.
