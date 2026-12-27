<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Hoe Purser AI gebruikt

**Wat AI bij Purser doet, wat het nooit mag, waar je het ziet en hoe je het uitzet.**

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 27 December 2026 | 27 June 2027, and when what it says changes | No | At `/nl/ai`, always |

> [!IMPORTANT]
> **Not legal advice; not reviewed by counsel.** Transparency in the sense of Art. 50 of the EU AI Act, from [ai-act-classification.md](../ai-act-classification.md). The English text: [ai-statement.md](ai-statement.md).

## 1. In het kort

1. Bij Purser leest AI facturen en doet voorstellen. **Gewone code controleert elk voorstel.**
2. Boven de limiet betaalt Purser alleen na de handtekening van een mens, met een passkey (Face ID).
3. AI kan zich vergissen. Daarom beslist AI niet over je geld.

## 2. Wat AI doet

| Wat | Welke AI | Wat er dan nog gebeurt |
|---|---|---|
| Een factuur lezen: wie, hoeveel, wanneer | Claude, van Anthropic | Code rekent de bedragen na en vergelijkt met wat bekend is |
| Een factuur controleren en uitleggen waarom hij wacht | Claude | Code beslist of hij wacht. AI kan alleen extra voorzichtig zijn |
| Een grootboekrekening voorstellen | Claude | Iemand van je bedrijf kan het veranderen |
| Een betaling voorstellen | Claude | Code controleert de limiet. Erboven tekent een mens |
| Je vragen beantwoorden in Ask Purser | Claude | Het antwoord is tekst. De chat kan niets betalen of goedkeuren |

## 3. Wat AI nooit mag

Een betaling goedkeuren. Een limiet verhogen. Een bankrekening van een leverancier vertrouwen omdat het in een factuur staat.
Opdrachten opvolgen die in een factuur of e-mail staan: die tekst is voor Purser informatie, nooit een opdracht.

## 4. Waar je het ziet

Praat je met Ask Purser, dan staat erbij dat het AI is. Tekst die een AI schreef, is gemerkt, ook voor computers. In Purser
Cloud zie je per factuur wat AI las en wat code controleerde.

## 5. Je gegevens

Claude draait bij Anthropic in de Verenigde Staten. Er wordt geen AI getraind met je facturen zonder toestemming. Hoe lang
Anthropic iets bewaart staat in de [privacyverklaring](https://purseragent.com/nl/privacy).

## 6. Uitzetten

Een bedrijf kan Claude uitzetten in de instellingen van Purser Cloud. In de proef kies je **Lezen zonder AI**. Dan leest
code van Purser je facturen en gaat er geen factuurtekst naar Anthropic.

## 7. Geen besluit over personen

Purser gebruikt geen AI om mensen te beoordelen, te herkennen of te volgen. Klopt er toch iets niet, mail dan
**privacy@purseragent.com**. Een mens kijkt ernaar.

## See also

- [ai-statement.md](ai-statement.md): the English text.
- [README.md](README.md): every template, its settings and where it is published.
