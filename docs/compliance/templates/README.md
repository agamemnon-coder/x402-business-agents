<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Contract templates

**Purser's contract set for business customers, in English and in Dutch: general terms, the data processing agreement, the pilot agreement, the acceptable use policy, the service level statement, the responsible disclosure policy, the cookie statement and the subprocessor change log. Templates for a lawyer to review, not legal advice.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-46596a?style=flat-square&labelColor=0b1c2c)](#settings)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#what-counsel-is-asked)&nbsp;[![Languages: EN and NL](https://img.shields.io/badge/languages-EN_%C2%B7_NL-007f78?style=flat-square&labelColor=0b1c2c)](#the-set)

</div>

> [!IMPORTANT]
> **Reviewed by counsel: No.** Every template is the maintainer's draft. Points the lawyer must decide are marked
> *Counsel: open* in the templates and are left out of the pages. Nothing here claims a fact that no record in this
> repository shows. Purser is an eenmanszaak registered with the KvK, trade name Purser; its details reach the pages
> only through the site's Worker var `PURSER_LEGAL_ENTITY` (never an address: open item BW 3:15d in
> [../README.md](../README.md#open-items)).

## The set

The site renders each template (src/redesign/legal.ts). The binding ones are served only while the site's Worker has
`PURSER_LEGAL_ENTITY`; the policies are public always.

| Template | Dutch text | Pages | Served |
|---|---|---|---|
| [terms-of-service.md](terms-of-service.md) | [algemene-voorwaarden.md](algemene-voorwaarden.md) | `/terms`, `/nl/voorwaarden` | Only with the entity set |
| [dpa.md](dpa.md) | [verwerkersovereenkomst.md](verwerkersovereenkomst.md) | `/dpa`, `/nl/verwerkersovereenkomst` | Only with the entity set |
| [pilot-agreement.md](pilot-agreement.md) | [pilotovereenkomst.md](pilotovereenkomst.md) | `/pilot-agreement`, `/nl/pilotovereenkomst` | Only with the entity set |
| [service-levels.md](service-levels.md) | [serviceniveau.md](serviceniveau.md) | `/service-levels`, `/nl/serviceniveau` | Only with the entity set |
| [acceptable-use.md](acceptable-use.md) | [aanvaardbaar-gebruik.md](aanvaardbaar-gebruik.md) | `/acceptable-use`, `/nl/aanvaardbaar-gebruik` | Always |
| [responsible-disclosure.md](responsible-disclosure.md) | [kwetsbaarheid-melden.md](kwetsbaarheid-melden.md) | `/responsible-disclosure`, `/nl/kwetsbaarheid-melden` | Always |
| [privacy-statement.md](privacy-statement.md) | [privacyverklaring.md](privacyverklaring.md) | `/privacy-statement`, `/nl/privacy` | Always |
| [ai-statement.md](ai-statement.md) | [ai-verklaring.md](ai-verklaring.md) | `/ai`, `/nl/ai` | Always |
| [disclaimer.md](disclaimer.md) | [disclaimer-nl.md](disclaimer-nl.md) | `/disclaimer`, `/nl/disclaimer` | Always |
| [cookie-statement.md](cookie-statement.md) | [cookieverklaring.md](cookieverklaring.md) | `/cookies`, `/nl/cookies` | Always |
| [subprocessor-changes.md](subprocessor-changes.md) | | `/subprocessor-changes` | Always |

Not rendered: [tia.md](tia.md), [ict-contract-clauses.md](ict-contract-clauses.md) and
[incident-customer-notice.md](incident-customer-notice.md).

## Accepting the terms

Once the entity is set, the pilot form on `/business` shows an unticked box that links the terms and the acceptable use
policy, and the request is refused by the server unless it is ticked (worker/src/pilotDesk.ts). The request is stored
with the version of the terms, the SHA-256 of the accepted set (the terms in English and Dutch and the acceptable use
policy, each as the page shows it) and the time; nothing else of the person is added. While the entity is not set,
nothing changes. Purser Cloud has no public sign-up: a company is made by the platform owner after a written pilot
agreement, which refers to the terms.

## Settings

The choices the templates share, written in them as `{{placeholders}}`. One place to change each:
src/lib/legalSettings.ts; test/legal-contracts.test.ts holds this table equal to it.

| Setting | Placeholder | Value | Counsel |
|---|---|---|---|
| Prevailing language | `{{prevailing_language}}` | nl-for-dutch-customers | open |
| Court | `{{forum}}` | Rechtbank Rotterdam | open |
| Notice of a change to the terms or the service | `{{change_notice}}` | 30 days | open |
| Notice of a new or replaced subprocessor | `{{subprocessor_notice}}` | 30 days | open |
| Notice of an audit | `{{audit_notice}}` | 30 days | open |
| Notice of ending, by Purser | `{{termination_notice}}` | 30 days | open |
| Force majeure before either may end | `{{force_majeure}}` | 60 days | open |
| Claim period | `{{claim_period}}` | 12 months | open |
| Floor of the liability cap | `{{liability_cap}}` | EUR 0 (the fees paid in twelve months) | open |
| Confidentiality after the end | `{{confidentiality}}` | 2 years | open |
| A data subject's request passed on within | `{{dsr_forward}}` | 5 working days | open |

The language setting has three values: `nl-for-dutch-customers` (the Dutch text prevails for a customer established in
the Netherlands, the English text for anyone else), `en` and `nl`.

## What counsel is asked

1. The terms as general terms under Arts. 6:231 ff. BW: the electronic provision (Art. 6:234 BW) through the pilot
   form's box, and the record of version, hash and time as proof.
2. Reflexwerking of the black and grey lists (Arts. 6:236, 6:237 BW) for small business customers: the liability cap
   (zero for a free pilot), the claim period, suspension and changes.
3. The intent and deliberate-recklessness carve-out; a sole proprietor's personal liability, and insurance (none is
   recorded).
4. The forum clause (Art. 108 Rv) and cases for the kantonrechter.
5. Which text prevails, English or Dutch.
6. The data processing agreement: 48-hour breach notice for a one-person operator, the audit terms, transfers per
   subprocessor, and whether data protection claims sit inside the cap.
7. The responsible disclosure policy's safe harbour against Dutch law and the Public Prosecution Service's policy.
8. The cookie statement: which Cloudflare security features set cookies on the zone.
