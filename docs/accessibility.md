<div align="center">

<a href="/README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="/docs/assets/brand/purser-mark-dark.svg"><img src="/docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Accessibility and internationalisation

**What Purser's pages do for people with disabilities, what is checked automatically, what is not, and where it stands on languages.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The target: WCAG 2.2 level AA](https://img.shields.io/badge/target-WCAG_2.2_AA-007f78?style=flat-square&labelColor=0b1c2c)](#accessibility)&nbsp;[![Nobody has audited Purser against it; the checks are the project's own](https://img.shields.io/badge/audited-no_%C2%B7_the_project%27s_own_checks-46596a?style=flat-square&labelColor=0b1c2c)](#accessibility)&nbsp;[![Browser checks in Chromium and Firefox at 360 to 1440 px, light and dark, on every pull request](https://img.shields.io/badge/browser_checks-Chromium_%C2%B7_Firefox_%C2%B7_360_to_1440_px_%C2%B7_light%2C_dark-007f78?style=flat-square&labelColor=0b1c2c)](/test/browser/pages.check.ts)&nbsp;[![The product's pages: Dutch and English](https://img.shields.io/badge/languages-Dutch_%C2%B7_English_%28the_product%29-007f78?style=flat-square&labelColor=0b1c2c)](#internationalisation)&nbsp;[![No test session with a screen reader recorded yet](https://img.shields.io/badge/screen--reader_session-not_recorded_yet-46596a?style=flat-square&labelColor=0b1c2c)](#accessibility)

[Accessibility](#accessibility) · [Internationalisation](#internationalisation) · [Report a problem](/.github/ISSUE_TEMPLATE/bug_report.yml)

</div>

What Purser's pages do for people with disabilities, what is checked automatically, what is not, and where Purser
stands on languages and locales. Written on 19 November 2026, brought up to date on 24 December 2026; it states what is in the code and the checks, and names
the gaps.

## Accessibility

**The target** is WCAG 2.2 level AA for the hosted pages (the site, `/try`, `/try/sign`, the CFO's phone pages) and
Purser Cloud's console. Nobody has audited Purser against it: the checks below are the project's own.

What the pages do, and what checks it on every pull request (CI job `judge`, [ci.yml](/.github/workflows/ci.yml)):

- **Structure a screen reader can follow:** every page declares its language (`<html lang="en">`) and has exactly one
  `h1`; every link and button has an accessible name; every image has alt text (decorative ones an empty `alt`); the
  main navigation is a `nav` with a label. Checked in Chromium and Firefox at 360, 390, 768 and 1440 px, light and dark
  ([test/browser/pages.check.ts](/test/browser/pages.check.ts)); a page that fails any of these fails CI.
- **Keyboard:** the navigation's "More" menu needs no script and works from the keyboard (Tab reaches it, Enter opens
  it, focus moves into the menu); the same browser check drives it by keyboard. Approving uses the platform's own passkey
  sheet (Face ID, Touch ID, Windows Hello, a security key), which brings its own accessibility.
- **Touch targets:** links and buttons in a page's main content are at least 44 px tall at phone width (checked in the
  same browser check, on the pages it names).
- **Colour is not the only signal:** a refused or held payment says so in words ("Refused", the reason, the rule), not
  only by colour; amounts, statuses and outcomes are text.
- **Contrast and themes:** the guest pages have a light and a dark theme from the system setting; the browser checks
  render both. The film's subtitles and overlay text are held to WCAG AA contrast by a test (`test/premiere.test.ts`).
- **Motion:** animations stop or shorten under `prefers-reduced-motion` (asserted in `test/try-page.test.ts`,
  `test/try-sign-motion.test.ts`, `test/visuals.test.ts` and others).
- **Phones:** no page scrolls sideways at 360 px; the browser checks fail on any page wider than the screen.

```mermaid
flowchart LR
  PR["Every pull request<br/>CI job judge"] --> BR["Chromium and Firefox<br/>360, 390, 768, 1440 px<br/>light and dark"]
  BR --> C1["One h1, a language,<br/>names on links and buttons,<br/>alt text"]
  BR --> C2["The More menu<br/>by keyboard"]
  BR --> C3["Touch targets 44 px<br/>at phone width, on the<br/>pages the check names"]
  BR --> C4["No sideways scroll<br/>at 360 px"]
  C1 & C2 & C3 & C4 --> PASS["Passes, or CI fails"]
  NOT["Not yet: a person<br/>with a screen reader"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef wait fill:#f59e0b,stroke:#b45309,color:#111827
  class PR,BR purser
  class C1,C2,C3,C4,PASS ok
  class NOT wait
```

**Signing a payment, for everyone** (24 December 2026, [cloud/src/everyone.ts](/cloud/src/everyone.ts)): what the button
signs is said with the button, in sentences; "signed", "refused" and "paid" are said once; the focus is never lost; Easy
reading, Read it to me and a print of an invoice's checks. Checked in Chromium through its accessibility tree by
[everyone.check.ts](/test/browser/everyone.check.ts) and [everyone-site.check.ts](/test/browser/everyone-site.check.ts),
run by hand (not in CI yet).

**The pages people meet first** (25 December 2026, [wcag-aa.check.ts](/test/browser/wcag-aa.check.ts)): Home, `/try`, the
demo, the pilot form, the questions page in both languages, and in Purser Cloud Home, Invoices, an invoice, Suppliers,
Settings and the approval page. By day and by night: axe-core finds nothing; Tab reaches each control in order, with a
focus that can be seen; fields have an edge of 3 to 1; nothing is cut off or scrolls sideways at 320 px, at 200% zoom or
with the text alone at 200%. Run with axe-core in [accessibility.yml](/.github/workflows/accessibility.yml).

axe-core runs nightly and on pull requests that change the site ([the runs](/docs/evidence/accessibility-axe.md)). Not
done yet: no person with a screen reader (VoiceOver, NVDA, TalkBack) has tested the pages. What was measured, the known
gaps and what a person still has to test: [the accessibility statement](/docs/accessibility-statement.md). An
accessibility problem is a bug: report it as an issue ([bug report](/.github/ISSUE_TEMPLATE/bug_report.yml)).

## Internationalisation

**The product is internationalised; the hackathon site is not.**

- **One message catalogue for the product's pages**, in Dutch (the default) and English: the local payables pages, the
  transactions page, the CFO's phone pages and Purser Cloud's console read every word a person sees from
  [src/ui/i18n.ts](/src/ui/i18n.ts). Every key exists in both languages: the type system holds that at compile time,
  and `test/i18n.test.ts` and `test/i18n-keys-used.test.ts` hold it at run time, together with "no English left in
  the words of a Dutch page". Adding a language means a third catalogue and its code in the `Lang`
  type, not changes to the pages.
- **Language choice:** a person's own language (on their account), else the company's, else a choice kept in the
  browser; Cloud's API takes `POST /v1/me/language` and the company's `language` ([cloud.md](/docs/cloud.md)). The API itself
  stays English and keeps its codes; only what a person reads changes.
- **Amounts and dates in the reader's locale:** `fmtMoney`, `fmtAmount` and `fmtDay` in the catalogue write Dutch amounts
  and dates on a Dutch page (`€ 1.850,00`) and English ones on an English page. In code, money is integer minor units
  with ISO 4217 currency codes; dates are stored and exchanged as ISO 8601 in UTC; payments export as ISO 20022
  (`npm run iso20022`).
- **Documents from other countries:** the sample invoices include Dutch and German number formats and German VAT, and
  the tests read them. Text is UTF-8 throughout.

**Not internationalised:** the hackathon site (`src/redesign`, `/try`, `/try/sign`) and the CLIs are English only,
their text in the code. That is said in the catalogue's own header and is not planned to change.
