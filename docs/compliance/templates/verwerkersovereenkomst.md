<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Verwerkersovereenkomst: een sjabloon voor Purser Cloud

**De Nederlandse tekst van de verwerkersovereenkomst (art. 28 AVG) tussen een onderneming die Purser Cloud gebruikt (de verwerkingsverantwoordelijke) en Purser (de verwerker): instructies, beveiliging, subverwerkers, datalekken binnen 48 uur, rechten van betrokkenen, audits, doorgifte en verwijdering.**

[![Sjabloon, geen juridisch advies](../../assets/badges/sjabloon-geen_juridisch_advies-46596a.svg)](#document-control)&nbsp;[![Reviewed by counsel: no](../../assets/badges/reviewed_by_counsel-no-46596a.svg)](#document-control)&nbsp;[![AVG art. 28](../../assets/badges/AVG-art._28-007f78.svg)](dpa.md)&nbsp;[![English](../../assets/badges/English-data_processing_agreement-007f78.svg)](dpa.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Signed |
|---|---|---|---|---|---|
| The maintainer | 1.4 | 29 December 2026 | 26 May 2027, with the English text | No | With nobody |

> [!IMPORTANT]
> **Testgeld / sandbox. Sjabloon, geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No).**
> De Nederlandse tekst van [dpa.md](dpa.md), artikel voor artikel gelijk; de artikel 28(3)-checklist, de stand van
> vandaag per punt en de gegenereerde lijst van subverwerkers staan in de Engelse tekst. De gegevens van de verwerker
> vult de site in uit `PURSER_LEGAL_ENTITY`; `{{placeholders}}` zijn de gedeelde instellingen in
> [README.md](README.md#settings). De site toont deze tekst op `/nl/verwerkersovereenkomst` alleen zolang haar Worker
> `PURSER_LEGAL_ENTITY` heeft.

## 1. Partijen

- **Verwerkingsverantwoordelijke:** de onderneming die Purser Cloud gebruikt en de algemene voorwaarden van Purser
  aanvaardde (de klant), zoals genoemd in haar account: **[naam, registratienummer en contactpersoon voor
  gegevensbescherming van de klant]**.
- **Verwerker:** **[Gegevens van de verwerker: naam, handelsnaam, rechtsvorm, KvK-nummer, contact]**.

Deze overeenkomst maakt deel uit van de overeenkomst tussen partijen onder de algemene voorwaarden van Purser
([algemene-voorwaarden.md](algemene-voorwaarden.md)) en, bij een pilot, de pilotovereenkomst. Wijken zij af op het
gebied van persoonsgegevens, dan gaat deze overeenkomst voor.

## 2. Onderwerp en duur

De verwerker host en verwerkt de administratie, de goedkeuringen van betalingen en de bijbehorende vastleggingen van de
verwerkingsverantwoordelijke in Purser Cloud, zoals beschreven in [bijlage I](#bijlage-i-de-verwerking), zolang de
overeenkomst loopt, en daarna zolang artikel 9 dat vraagt.

## 3. Instructies

1. De verwerker verwerkt de persoonsgegevens alleen op gedocumenteerde instructie van de verwerkingsverantwoordelijke,
   ook wat betreft doorgifte naar een derde land, tenzij Unierecht of lidstatelijk recht anders vereist; in dat geval
   licht hij de verwerkingsverantwoordelijke vóór de verwerking in, tenzij dat recht dat verbiedt.
2. De instructies zijn deze overeenkomst, de algemene voorwaarden, en wat de verwerkingsverantwoordelijke in Purser
   Cloud instelt: haar mensen en rollen, haar CFO-beleid, de koppelingen en meldingsadressen die zij aanzet, haar
   exports en verwijderingen. Verdere instructies worden schriftelijk gegeven aan **privacy@purseragent.com**.
3. De verwerker meldt het de verwerkingsverantwoordelijke direct als een instructie naar zijn oordeel inbreuk maakt op
   de AVG of ander gegevensbeschermingsrecht.

## 4. Geheimhouding

De verwerker laat alleen mensen die het voor de dienst nodig hebben de persoonsgegevens verwerken, en pas nadat zij
contractueel of wettelijk tot geheimhouding zijn verplicht. Vandaag heeft één persoon, de eigenaar en beheerder, een
beheersleutel op naam die na hoogstens 90 dagen stopt (alleen de SHA-256 ervan wordt bewaard); niemand anders heeft toegang tot de gegevens van
de verwerkingsverantwoordelijke.

## 5. Beveiliging

De verwerker neemt de maatregelen die art. 32 AVG vereist, ten minste die in [bijlage II](#bijlage-ii-technische-en-organisatorische-maatregelen),
en houdt ze in lijn met het risico. Hij vermindert ze niet zonder de verwerkingsverantwoordelijke **{{change_notice}}**
van tevoren in te lichten.

## 6. Subverwerkers

1. De verwerkingsverantwoordelijke geeft een algemene schriftelijke toestemming voor de subverwerkers in
   [bijlage III](#bijlage-iii-subverwerkers).
2. De verwerker licht de verwerkingsverantwoordelijke per e-mail, en in het openbare
   [wijzigingslogboek van subverwerkers](https://purseragent.com/subprocessor-changes), **{{subprocessor_notice}}** van
   tevoren in voordat hij er een toevoegt of vervangt, zodat zij bezwaar kan maken. De verwerkingsverantwoordelijke mag
   binnen die termijn schriftelijk bezwaar maken op redelijke gronden van gegevensbescherming; partijen zoeken dan te
   goeder trouw naar een oplossing, en is die er niet, dan mag de verwerkingsverantwoordelijke de dienst beëindigen
   voordat de wijziging ingaat, zonder kosten. In een noodgeval (een subverwerker valt uit of wordt onveilig) mag de
   verwerker eerder vervangen en licht hij de verwerkingsverantwoordelijke direct in.
3. De verwerker legt iedere subverwerker contractueel dezelfde verplichtingen inzake gegevensbescherming op, in het bijzonder passende technische
   en organisatorische maatregelen, en blijft volledig aansprakelijk jegens de verwerkingsverantwoordelijke voor de
   nakoming door iedere subverwerker.
4. **Vandaag:** iedere aanbieder in bijlage III wordt gebruikt op zijn standaardvoorwaarden (test-, sandbox- of
   ontwikkelaarsaccounts); geen overeenkomst tussen Purser en een van hen is vastgelegd. Die moet er zijn voordat echte
   gegevens binnenkomen. Eén uitzondering: een factuur die iemand van een testbedrijf in het portaal uploadt, nadat een
   eigenaar van dat bedrijf heeft aangevinkt dat Purser en deze diensten hem mogen lezen.

## 7. Rechten van betrokkenen

De verwerker helpt de verwerkingsverantwoordelijke verzoeken te beantwoorden van mensen die hun rechten uitoefenen
(art. 12 tot en met 22 AVG), met de routes van Purser Cloud die de Engelse tekst noemt: inzage via `GET /v1/me/data` en de
export van de onderneming, rectificatie via `POST /v1/me/name` of door een eigenaar via `POST /v1/users/{id}/profile` (bankgegevens van een leverancier alleen via de procedure voor gewijzigde bankgegevens), verwijdering via `POST /v1/users/{id}/erase` (de administratie
blijft bewaard, art. 17 lid 3 sub b AVG), en overdraagbaarheid via de export in JSON en CSV. Een verzoek dat de
verwerker rechtstreeks bereikt, geeft hij binnen **{{dsr_forward}}** door aan de verwerkingsverantwoordelijke; hij
beantwoordt het niet zelf.

## 8. Datalekken en effectbeoordelingen

1. De verwerker meldt iedere getroffen verwerkingsverantwoordelijke een inbreuk in verband met persoonsgegevens zonder
   onredelijke vertraging, en **binnen 48 uur** nadat hij er kennis van heeft genomen, met wat
   [incident-response.md](../incident-response.md#personal-data-breaches) vastlegt: wat er gebeurde, de betrokken
   gegevens en personen, de waarschijnlijke gevolgen, de genomen en voorgestelde maatregelen, en een contactpersoon. Wat
   nog niet bekend is, volgt in stappen, zonder onredelijke verdere vertraging (art. 33 lid 4 AVG). Melden aan de
   Autoriteit Persoonsgegevens (art. 33) en aan de betrokkenen (art. 34) is aan de verwerkingsverantwoordelijke; de
   verwerker geeft haar wat zij daarvoor nodig heeft.
2. De verwerker legt iedere inbreuk vast in zijn [register van datalekken](../breach-register.md), gemeld of niet.
3. De verwerker helpt bij de gegevensbeschermingseffectbeoordelingen en voorafgaande raadplegingen van de
   verwerkingsverantwoordelijke (art. 35 en 36 AVG), te beginnen bij de DPIA in [gdpr.md](../gdpr.md#dpia-for-the-agents-art-35)
   en de [DPIA voor Purser Cloud](../dpia-purser-cloud.md).

## 9. Verwijdering of teruggave aan het einde

Aan het einde van de dienst kiest de verwerkingsverantwoordelijke; standaard is **teruggave, daarna verwijdering**:

- **Teruggave:** de export van de onderneming (JSON en CSV, ieder document met zijn SHA-256), die een eigenaar van
  de onderneming downloadt.
- **Verwijdering (standaard):** na die export vertrekt de onderneming (offboarding). Namen worden gepseudonimiseerd en
  contactgegevens, passkeys en sleutels direct verwijderd. De administratie, documenten en auditlogboeken blijven
  **30 dagen** ongewijzigd bewaard, zodat een vergissing kan worden hersteld en de export kan worden gecontroleerd. Daarna
  worden ze in hun geheel verwijderd.
- **Archivering, alleen op instructie:** draagt de verwerkingsverantwoordelijke de verwerker op haar administratie
  voor haar te bewaren voor de zeven jaar van art. 2:10 BW en art. 52 AWR, dan bewaart de verwerker die, ongewijzigd en
  voor niemand anders dan de platformbeheerder toegankelijk, tot 31 december van het zevende jaar na de laatste
  vastlegging, en verwijdert hij haar dan. De instructie wordt vastgelegd met wie haar gaf en wanneer.

De verwerker bevestigt schriftelijk wanneer dit is gebeurd. Er is geen termijn van Unie- of lidstatelijk recht bekend
die de verwerker zelf verplicht de gegevens te bewaren. *Counsel: open. Bevestigen dat er geen geldt.*

## 10. Informatie en audits

1. De verwerker stelt beschikbaar wat de verwerkingsverantwoordelijke nodig heeft om te zien dat deze verplichtingen
   worden nagekomen: de bijlagen van deze overeenkomst, het [overzicht van maatregelen](../controls.md), en op verzoek
   de vastleggingen die Purser bijhoudt.
2. De verwerker staat audits en inspecties toe door de verwerkingsverantwoordelijke of een onafhankelijke auditor die
   zij aanwijst en die tot geheimhouding is verplicht, en werkt eraan mee, als zij **{{audit_notice}}** van tevoren
   schriftelijk zijn aangekondigd: tijdens kantooruren, ten hoogste eenmaal per jaar, tenzij na een datalek of op verzoek van een
   toezichthouder. De verwerker mag eerst antwoorden met documentatie (de bijlagen, de compliancevastleggingen en een
   ingevulde beveiligingsvragenlijst); een inspectie volgt als dat niet volstaat. Iedere partij draagt haar eigen kosten,
   tenzij uit de audit blijkt dat de verwerker wezenlijk is tekortgeschoten in de nakoming van deze overeenkomst.
3. **Vandaag:** niemand heeft Purser Cloud geaudit.

## 11. Doorgifte buiten de EU

De verwerker geeft persoonsgegevens alleen door buiten de EER op instructie van de verwerkingsverantwoordelijke en
alleen volgens hoofdstuk V van de AVG. Per subverwerker staat in [transfers.md](../transfers.md) waar de gegevens heen
gaan en welk mechanisme nodig zou zijn. **Vandaag is er geen bevestigd voor het account van Purser; bij vier aanbieders noemen hun eigen voorwaarden er een**; Anthropic, Resend en Twilio
zitten in de Verenigde Staten. Voordat persoonsgegevens naar een subverwerker buiten de EER gaan, regelt de verwerker
een mechanisme (bijvoorbeeld het EU-VS Data Privacy Framework als de ontvanger eraan deelneemt, of de
modelcontractbepalingen) en legt hij het vast. *Counsel: open. Per subverwerker het mechanisme kiezen en bijvoegen.*

## 12. Duur, aansprakelijkheid en recht

1. Deze overeenkomst loopt zolang de verwerker persoonsgegevens voor de verwerkingsverantwoordelijke verwerkt, de
   termijn van artikel 9 inbegrepen.
2. De aansprakelijkheid onder deze overeenkomst volgt de algemene voorwaarden (artikel 16), voor zover art. 82 AVG en
   ander dwingend recht dat toelaten. *Counsel: open. Bepalen of vorderingen over gegevensbescherming binnen of buiten de beperking vallen.*
3. Nederlands recht is van toepassing; geschillen worden voorgelegd aan **{{forum}}**.

## Bijlage I: de verwerking

| | |
|---|---|
| **Categorieën betrokkenen** | De medewerkers van de onderneming (eigenaren, CFO, boekhouders, kijkers); goedkeurders; leveranciers die natuurlijke personen zijn en contactpersonen van leveranciers; klanten aan wie wordt terugbetaald of gefactureerd; personen die als meldingsadres zijn opgegeven |
| **Soorten persoonsgegevens** | Namen, e-mailadressen, rollen, publieke sleutels van passkeys en handtekeningen over hashes van voorwaarden, bankgegevens van leveranciers, facturen en documenten, betalingen en terugbetalingen, telefoonnummers en e-mailadressen voor meldingen, IP-adressen (ingekort als ze worden bewaard) |
| **Bijzondere categorieën** | Niet beoogd. Een document van een leverancier kan alles bevatten; de verwerkingsverantwoordelijke bepaalt wat zij uploadt |
| **Aard en doel** | Inloggen, goedkeuring van betalingen, crediteurenadministratie en boekhouding, betalingen door agents, geschillen, meldingen over goedkeuringen, debiteurenadministratie (R1 tot en met R5, R7 en R9 van het [verwerkingsregister](../gdpr.md#record-of-processing-activities-art-30)). De eigen activiteiten van Purser (R6, R8 en R10 tot en met R13: het beveiligingslogboek, de demo, pilotaanvragen, privacyverzoeken en de website) vallen niet onder deze overeenkomst |
| **Duur en bewaring** | Zoals de bewaartermijnen per categorie ([retention.md](../../privacy/retention.md)); na het einde artikel 9 |

## Bijlage II: technische en organisatorische maatregelen

Zoals gebouwd in deze repository en getest; niet geaudit. Gelijk aan bijlage II van de Engelse tekst: scheiding van
ondernemingen (iedere rij draagt de `tenant_id` van de onderneming), toegang met passkeys, API-sleutels met beperkte
rechten, en rollen, goedkeuring boven de limieten alleen met een passkey-handtekening over de SHA-256 van de exacte
voorwaarden, gehashte ketens voor het auditlogboek en het grootboek, geheimen alleen verzegeld of als hash bewaard,
dataminimalisatie, exports achter ondertekende links van 15 minuten, en een incidentprocedure. Plaats: de database, met
de documenten erin, in de EU-jurisdictie; engines van vóór 30 november 2026 en de logs staan niet vast in een regio.

## Bijlage III: subverwerkers

De actuele lijst, met per subverwerker wat hij ontvangt, waar, en de positie onder hoofdstuk V van de AVG, staat op
[purseragent.com/subprocessors](https://purseragent.com/subprocessors) en in bijlage III van de Engelse tekst
([dpa.md](dpa.md#annex-iii-subprocessors)), beide gegenereerd uit het [register van derde partijen](../third-parties.json).
Wijzigingen staan in het [wijzigingslogboek](https://purseragent.com/subprocessor-changes).

## See also

- [dpa.md](dpa.md): de Engelse tekst, met de artikel 28(3)-checklist.
- [algemene-voorwaarden.md](algemene-voorwaarden.md): de algemene voorwaarden.
