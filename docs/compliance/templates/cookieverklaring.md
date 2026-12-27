<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Cookieverklaring

**Geen trackingcookies, geen advertenties, geen cookiebanner: de paar cookies die Purser plaatst zijn strikt noodzakelijk voor een inlog die u zelf start, bezoekers worden zonder cookies geteld, en uw browser bewaart uw instellingen op uw eigen apparaat.**

[![Sjabloon, geen juridisch advies](https://img.shields.io/badge/sjabloon-geen_juridisch_advies-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Trackingcookies: geen](https://img.shields.io/badge/trackingcookies-geen-007f78?style=flat-square&labelColor=0b1c2c)](#1-in-het-kort)&nbsp;[![English](https://img.shields.io/badge/English-cookie_statement-007f78?style=flat-square&labelColor=0b1c2c)](cookie-statement.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.1 | 27 December 2026 | 21 June 2027, and when a cookie is added | No | At `/nl/cookies`, always |

> [!IMPORTANT]
> **Geen juridisch advies; niet beoordeeld door een advocaat (Reviewed by counsel: No).** De Nederlandse tekst van
> [cookie-statement.md](cookie-statement.md), altijd gepubliceerd op `/nl/cookies`.

## 1. In het kort

1. Purser plaatst **geen tracking-, analyse- of advertentiecookies** en volgt u niet op andere sites, en toont daarom
   geen cookiebanner.
2. Een openbare pagina van de site plaatst helemaal geen cookie. Een cookie wordt alleen geplaatst als u iets start dat
   er een nodig heeft: een inlog, of een stap in de demo.
3. Iedere cookie komt van Purser zelf, werkt alleen op deze site en is beveiligd (`HttpOnly`, `Secure`, `__Host-`). Een
   cookie verloopt na minuten of uren, niet na maanden.

## 2. De cookies

| Cookie | Geplaatst wanneer | Wat erin staat | Levensduur |
|---|---|---|---|
| `__Host-pilot_oauth` | U kiest op het pilotformulier om in te loggen met GitHub, Google of Microsoft | Een code die bij deze inlogpoging hoort, zodat wij het antwoord van GitHub, Google of Microsoft kunnen controleren | 10 minuten, verwijderd als de inlog eindigt |
| `__Host-pilot_id` | Die inlog is afgerond | De naam en het e-mailadres die de aanbieder gaf, één keer gelezen om het formulier in te vullen | 10 minuten, verwijderd zodra gelezen |
| `__Host-kit11_session` | Een beheerder logt met een passkey in op zijn eigen goedkeuringsserver | Een willekeurig sessie-id | 12 uur |
| `__Host-purser-inbox` | De eigenaar opent de pilotinbox | Een ondertekende sessie, alleen voor de eigenaar | 8 uur |
| `__Host-purser_try_cfo` | In de demo nodigt u als test-CFO een tweede goedkeurder uit | Een willekeurig kenmerk, door de server alleen als SHA-256 bewaard, zodat dezelfde browser niet ook de tweede goedkeurder kan zijn | 3 uur |

Deze cookies zijn strikt noodzakelijk voor een dienst waar u om vroeg, dus er is geen toestemming voor nodig (art.
11.7a lid 3 sub b Telecommunicatiewet).

## 3. Bezoekers tellen zonder cookies

De site telt zelf hoe vaak twee pagina's worden geopend, Start en Probeer je facturen: de naam van de pagina en de dag, en
niets over u. Er wordt geen cookie geplaatst en op geen enkele pagina draait een script van een ander bedrijf. Met de
schakelaar op deze pagina zegt u nee. Een browser die Global Privacy Control of Do Not Track meestuurt, telt niet mee.

## 4. Wat uw browser bewaart

De pagina's van Purser bewaren sommige dingen in de eigen opslag van uw browser (`localStorage` en `sessionStorage`),
alleen op uw apparaat en nooit vanzelf naar Purser verstuurd: uw sessie in Purser Cloud, alleen voor dit tabblad, uw
instellingen (taal, laatste onderneming, indeling), de voortgang van de demo en de gesprekken met Ask Purser. De
privacyverklaring noemt iedere sleutel. U kunt ze altijd wissen in uw browser.

## 5. De eigen beveiligingscookies van Cloudflare

Cloudflare levert de site uit. Als de botbescherming of een beveiligingscontrole van Cloudflare actief is voor een
verzoek, kan Cloudflare een eigen, strikt noodzakelijke beveiligingscookie plaatsen (zoals `__cf_bm` of
`cf_clearance`). Purser leest die niet.

## 6. Vragen

Stel ze aan **privacy@purseragent.com**.

## See also

- [cookie-statement.md](cookie-statement.md): de Engelse tekst.
