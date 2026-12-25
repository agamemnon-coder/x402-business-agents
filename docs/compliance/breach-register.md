<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Personal data breach register

**Every personal data breach, notified or not: the facts, the effects, what was done, and who was told (GDPR Art. 33(5)).**

[![Entries: none](https://img.shields.io/badge/entries-none-46596a?style=flat-square&labelColor=0b1c2c)](#the-register)&nbsp;[![GDPR Arts. 33 and 34](https://img.shields.io/badge/GDPR-Arts._33%2C_34-007f78?style=flat-square&labelColor=0b1c2c)](incident-response.md#personal-data-breaches)&nbsp;[![Not legal advice](https://img.shields.io/badge/legal_advice-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[How to fill it in](#how-to-fill-it-in) · [The register](#the-register)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer, as incident lead | 1.0 | 30 November 2026 | With every entry, and at least on 30 May 2027 |

> [!IMPORTANT]
> **Empty: no personal data breach has been recorded.** Test money only. This is the register Purser keeps as
> controller of its own activities and as processor of the companies' data in Purser Cloud
> ([incident-response.md](incident-response.md#personal-data-breaches)). An entry is added for **every** breach,
> including one that was not notified, with the reasoning. It holds no personal data of the people affected: numbers
> and categories only. Not legal advice.

## How to fill it in

| Column | What goes in it |
|---|---|
| **Id** | `BR-YYYY-NNN`, and the incident record's `INC-YYYY-NNN` |
| **Role** | *Controller* (Purser's own activities: R6, R8, R10 to R18 in [gdpr.md](gdpr.md#purser-as-controller-art-301-and-art-13)) or *processor* (a company's data, R1 to R5, R7, R9, R20, R21) |
| **Aware at / occurred** | The UTC time Purser became aware; when the breach started and stopped, where known |
| **What happened** | Plain words: confidentiality, integrity or availability; the cause |
| **Data and people** | Categories of data and of people; approximate numbers of each |
| **Likely consequences** | For the people concerned |
| **Risk** | *Unlikely*, *a risk* or *a high risk*, and why |
| **Measures** | Taken and proposed, with times |
| **Told** | As processor: each affected company, when (within 48 hours). As controller: the Autoriteit Persoonsgegevens (date, reference) or why not; the people (date, how) or why not |
| **Closed** | Date, and the lessons (link to the change) |

## The register

| Id | Role | Aware at / occurred | What happened | Data and people | Likely consequences | Risk | Measures | Told | Closed |
|---|---|---|---|---|---|---|---|---|---|
| *none yet* | | | | | | | | | |

## See also

- [incident-response.md](incident-response.md#personal-data-breaches): who tells whom, and the template for an affected company.
- [templates/dpa.md](templates/dpa.md#8-breaches-and-impact-assessments): clause 8, the processor's duty to tell each company.
