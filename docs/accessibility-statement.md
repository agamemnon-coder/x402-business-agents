<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Accessibility statement

**Purser aims for WCAG 2.2 level AA on its public pages and the approval page. This says what is tested, what is known not to meet it yet, and how to tell us.**

[![Target: WCAG 2.2 AA](https://img.shields.io/badge/target-WCAG_2.2_AA-5996f9?style=flat-square&labelColor=1f2937)](#the-target)&nbsp;[![Status: partially conformant](https://img.shields.io/badge/status-partially_conformant-f59e0b?style=flat-square&labelColor=1f2937)](#known-issues)&nbsp;[![Audited by a third party: no](https://img.shields.io/badge/third--party_audit-none-475569?style=flat-square&labelColor=1f2937)](#how-it-is-tested)

[Target](#the-target) · [Tested](#how-it-is-tested) · [Known issues](#known-issues) · [Contact](#feedback-and-contact)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer | 1.0 | 30 November 2026 | When the axe run changes, and at least on 30 May 2027 |

## The target

The public site (kit11), the hands-on demo (`/try`), Purser Cloud's console and the phone approval page aim for
**WCAG 2.2 level AA**. Status on 30 November 2026: **partially conformant**. Some content does not meet AA yet (the
[known issues](#known-issues)). This statement is the maintainer's own; no third party has audited the pages. It is
written in the spirit of the European Accessibility Act and EN 301 549; whether those apply to Purser as a business is
not assessed here (not legal advice).

## How it is tested

| What | How | Where |
|---|---|---|
| Structure in every browser check | One `h1`, the page's language, names for links and buttons, alt text, on each guest page | [docs/accessibility.md](accessibility.md), `test/browser/pages.check.ts` |
| Deque's axe-core over WCAG 2.0, 2.1 and 2.2 A and AA | 21 pages at 390 px (light) and 1440 px (dark), reduced motion; the run fails on any serious or critical violation; nightly, on demand and on pages' pull requests | [docs/evidence/accessibility-axe.md](evidence/accessibility-axe.md), [scripts/a11y-axe.ts](../scripts/a11y-axe.ts) |
| Keyboard and reduced motion | The navigation's "More" menu works from the keyboard, driven by keyboard in a browser check; animations stop or shorten under `prefers-reduced-motion` (asserted in tests) | [docs/accessibility.md](accessibility.md) |
| Not done | A screen-reader walk-through by a person, a test with disabled users, a third-party audit | — |

## Known issues

From the axe run of 30 November 2026 ([details and fixes](evidence/accessibility-axe.md)): **10 serious results, 0
critical**.

| Issue | WCAG 2.2 | Where |
|---|---|---|
| Text with too little contrast (muted text, green pills, buttons) | 1.4.3 Contrast (Minimum) | /tasks and /try (light and dark), /alta, /month, /lab, /books (dark) |
| A link's visible text is not part of its accessible name | 2.5.3 Label in Name | /trace, the refund links |
| A second banner landmark | best practice (1.3.1) | /month, /lab |
| A logo's alt text repeats the text beside it | best practice (1.1.1) | /, /home, /docs |
| `role="tabpanel"` on an element that does not allow it | 4.1.2 Name, Role, Value | /proof |

The fixes are known and listed for the pages' code; until the serious ones are made, the nightly accessibility run
fails, as it should. Content outside Purser (Airwallex's hosted onboarding, the demo film's player) is the provider's.

## Feedback and contact

If something on a Purser page is hard or impossible to use, or you need it in another form, write to the privacy
contact published on [/privacy](https://kit11.max-31b.workers.dev/privacy) (the same address handles accessibility),
saying which page and what happened. Or open an issue in the repository. The maintainer answers within 10 working
days (a target, one person). There is no other complaints route yet.

## See also

- [accessibility.md](accessibility.md): how the pages are built for accessibility.
- [evidence/accessibility-axe.md](evidence/accessibility-axe.md): the latest axe run.
