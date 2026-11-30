<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Accessibility: axe-core on the main pages

**axe-core 4.14.1 on 21 pages, 42 page views: 10 serious violations in 7 pages (colour contrast, a link name), 0 critical; not clean yet, so no badge.**

[![accessibility](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/accessibility.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/accessibility.yml)&nbsp;[![axe-core: 10 serious, 0 critical (30 Nov)](https://img.shields.io/badge/axe--core-10_serious%2C_0_critical_%2830_Nov%29-b45309?style=flat-square&labelColor=0b1730)](#serious-the-check-fails-on-these)

[How it runs](#how-it-runs) · [Serious](#serious-the-check-fails-on-these) · [Moderate and minor](#moderate-and-minor-reported) · [Fixes](#the-fixes-for-the-page-owners) · [Accessibility](../accessibility.md)

</div>

The project's own accessibility checks ([docs/accessibility.md](../accessibility.md)) test structure (one `h1`, page
language, names for links and buttons, alt text) in every browser check. This adds Deque's rules engine, axe-core, over
the WCAG 2.0, 2.1 and 2.2 A and AA rules and axe's best practices. Run on 30 November 2026, 14:53 UTC, on a Linux
machine outside CI. Nothing in the pages was changed for it: the pages belong to other work, and the findings are
listed here for it.

## How it runs

[scripts/a11y-axe.ts](../../scripts/a11y-axe.ts) serves the pages the way the guest-pages check does
([test/browser/pages.check.ts](../../test/browser/pages.check.ts)): the judge's server for the site, and a local relay
with /try/sign on for Home as the hosted bundle builds it and for /try. Chromium (Playwright), at 390 px in light mode
and 1440 px in dark mode, reduced motion. axe-core comes from the npm registry, pinned by version and by the tarball's
SHA-512 ([scripts/a11y-axe-fetch.sh](../../scripts/a11y-axe-fetch.sh)); it is not a dependency of the repository.
The check fails on any violation axe rates **serious** or **critical**; moderate and minor ones are reported.

```sh
scripts/a11y-axe-fetch.sh /tmp/axe
npx tsx scripts/a11y-axe.ts --axe /tmp/axe/axe.min.js --out test-results/axe
```

Pages (each at both views): `/`, `/home`, `/tasks`, `/proof`, `/runs`, `/airwallex`, `/alta`, `/visa`, `/claude`,
`/books`, `/security`, `/docs`, `/status`, `/business`, `/verify`, `/month`, `/lab`, `/trace`, `/privacy` on the judge's
server; `/` and `/try` on the relay. All 42 page views loaded (HTTP 200).

[accessibility.yml](../../.github/workflows/accessibility.yml) runs it nightly, on demand, and on a pull request that
changes `src/redesign/` or `src/ui/`; until the serious findings below are fixed, it fails.

## Serious: the check fails on these

| Rule | Page and view | Element | What axe measured |
|---|---|---|---|
| color-contrast | /tasks and /try, 390 px light | `#n-out > div:nth-child(2) > b` | 4.05:1 (`#7a7981` on `#f7f8fb`, 16 px bold); 4.5:1 needed |
| color-contrast | /tasks and /try, 390 px light | `#n-out > div:nth-child(2) > small` | 2.41:1 (`#a3a0ae` on `#f7f8fb`, 14 px) |
| color-contrast | /tasks and /try, 1440 px dark | `#n-out > div:nth-child(2) > small` | 3.62:1 (`#6c7282` on `#15192a`, 14 px) |
| color-contrast | /alta, 390 px light | `.s3 > small > .pf` (a link) | 4.46:1 (`#2469db` on `#fdecec`, 14 px) |
| color-contrast | /month, 390 px light | `#play` (a button) | 3.75:1 (white on `#4382e8`, 14 px) |
| color-contrast | /lab, 390 px light | `#count` | 4.1:1 (`#0f8a4f` on `#f6f7f9`, 16 px bold) |
| color-contrast | /lab, 390 px light | `article > h2 > .pill.ok` (4 pills) | 3.94:1 (`#0f8a4f` on `#e7f6ee`, 12 px) |
| color-contrast | /books, 1440 px dark | `.go` (a button) | 1.86:1 (white on `#98bfff`, 17 px) |
| label-content-name-mismatch | /trace, both views | `a[href$="#refund-7"]`, `#refund-10`, `#refund-13` | the link's visible text is not part of its accessible name (`aria-label`) |

10 serious results (rule and page view), 0 critical. Every page not in this table had no serious or critical
violation in either view.

## Moderate and minor: reported

| Rule | Impact | Where |
|---|---|---|
| landmark-no-duplicate-banner, landmark-unique | moderate | /month and /lab: a second `banner` landmark (`.top`) |
| image-redundant-alt | minor | /, /home, /docs (both servers): the Moneybird and MCP logos' alt text repeats the text next to them |
| aria-allowed-role | minor | /proof: `#pf-invoice` has `role="tabpanel"` on an element that does not allow it |

## The fixes, for the page owners

These are in `src/redesign/` and `src/ui/` (the page code), not changed here:

1. **Contrast** (ratios computed with the WCAG 2 formula; 4.5:1 needed). The muted text on /tasks and /try:
   `#6b6876` on `#f7f8fb` is 5.11:1 (for `#a3a0ae` and `#7a7981`), `#8a90a0` on `#15192a` 5.46:1 (for `#6c7282`).
   The /lab greens: `#0b7041` is 5.52:1 on `#e7f6ee` and 5.75:1 on `#f6f7f9`. The /month play button: white on
   `#2563eb` is 5.17:1. The /books dark-mode `.go` button: `#0b1730` text on its `#98bfff` is 9.52:1 (white there is
   1.87:1). The /alta link on the red tint: `#1d4ed8` on `#fdecec` is 5.87:1.
2. **/trace.** Make each refund link's `aria-label` start with its visible text, or drop the `aria-label` and put the
   extra words in visually hidden text inside the link.
3. **/month and /lab.** One `<header>` per page as the banner: make `.top` a `div` (or give the second a different role).
4. **Logos.** `alt=""` on a logo whose name is written beside it.
5. **/proof.** Put `role="tabpanel"` on a `div` or `section`, not on the element it is on now.

Once the serious ones are fixed, the nightly run goes green, and an "axe: 0 serious" badge can be added from that run.
