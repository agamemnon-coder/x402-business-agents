<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Accessibility: axe-core on the main pages

**axe-core 4.14.1 on 21 pages, 42 page views: 0 serious, 0 critical, and 0 moderate or minor violations (local run, 30 Nov, after the fixes below).**

[![accessibility](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/accessibility.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/accessibility.yml)&nbsp;[![axe-core: 0 serious, 0 critical (local run, 30 Nov)](https://img.shields.io/badge/axe--core-0_serious%2C_0_critical_%28local%2C_30_Nov%29-15803d?style=flat-square&labelColor=0b1730)](#the-result)

[How it runs](#how-it-runs) · [The result](#the-result) · [What was fixed](#what-was-fixed-30-november) · [The first run](#the-first-run-before-the-fixes) · [Accessibility](../accessibility.md)

</div>

The project's own accessibility checks ([docs/accessibility.md](../accessibility.md)) test structure (one `h1`, page
language, names for links and buttons, alt text) in every browser check. This adds Deque's rules engine, axe-core, over
the WCAG 2.0, 2.1 and 2.2 A and AA rules and axe's best practices.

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
server; `/` and `/try` on the relay.

[accessibility.yml](../../.github/workflows/accessibility.yml) runs it nightly, on demand, and on a pull request that
changes `src/redesign/` or `src/ui/`.

## The result

Run on 30 November 2026, 16:52 UTC, on a Linux machine outside CI, exactly as the workflow runs it (the two commands
above): **42 page views loaded (HTTP 200); 0 serious or critical, 0 moderate or minor; exit code 0.** This is a local
run on the branch with the fixes; the badge above says so. The nightly workflow's own result is its badge, beside it.

## What was fixed (30 November)

| Finding of the first run | Page | The fix |
|---|---|---|
| color-contrast: the waiting "The outcome" node (4.05:1, 2.41:1 light; 3.62:1 dark) | /tasks, /try (`src/try/try.html`) | A waiting node is dimmed by colour, not by opacity: its text in the muted colour (5.26:1 light, 6.50:1 dark), only its icon faded |
| color-contrast: the record link on the red tint (4.46:1) | /alta (`src/redesign/altaScene.ts`) | `#1d4ed8` in light (5.87:1), the accent in dark |
| color-contrast: white on the Play button (3.75:1) | /month (`src/dashboard/month.html`) | Button blue `#2f6fd6` in light (4.81:1); dark keeps its dark text on the light blue |
| color-contrast: the green count and pills (4.1:1, 3.94:1) | /lab (`src/dashboard/lab.html`) | Green `#0b7041` in light (5.75:1 and 5.52:1); the "Run all again" button as on /month |
| color-contrast: white on the light-blue "+ 1 cent" button in dark (1.86:1) | /books (`src/redesign/booksLedger.ts`) | The button's ink follows the theme (`--btn-ink`: dark ink on the dark theme's light blue, 9.69:1; white on the light theme's blue, 5.10:1) |
| label-content-name-mismatch: the refund links' names left out their visible text | /trace (`src/redesign/trace.ts`) | Each name starts with what is seen ("#7: Refund · …") |
| landmark-no-duplicate-banner, landmark-unique (moderate) | /month, /lab | The page's own heading block is a labelled section, not a second `header` |
| image-redundant-alt (minor) | /, /home, /docs (`src/redesign/integrations.ts`) | A logo with its name written beside it has empty alt; a wordmark keeps its name |
| aria-allowed-role (minor) | /proof (`src/redesign/proofFlow.ts`) | The stage panels with `role="tabpanel"` are `section`s, not `article`s |

Ratios are the WCAG 2 formula on the colours as drawn. With the same pass, links named only "record", "Open run",
"View logs", "See code" or "Verify yourself" on Home and /proof say which record or stage they open and, for a file on
GitHub, "(JSON, GitHub, new tab)" or "(GitHub, new tab)", in visually hidden words after the visible ones
([src/redesign/linkNames.ts](../../src/redesign/linkNames.ts), [test/link-names.test.ts](../../test/link-names.test.ts)).

## The first run, before the fixes

30 November 2026, 14:53 UTC: 10 serious violations in 7 pages (colour contrast, a link name), 0 critical; moderate and
minor: the duplicate banner landmark on /month and /lab, the logos' redundant alt text, and `role="tabpanel"` on an
`article` on /proof. Each is a row of the table above.
