<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Project health

**Every badge and chart here is read live from its source when you open the page: GitHub, the workflows, or a file in this repository. One maintainer, no customers yet, test money only: the numbers are small, and real.**

[![CI: ci.yml on main, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1730&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![CodeQL: code scanning, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/github-code-scanning/codeql?style=flat-square&labelColor=0b1730&label=CodeQL)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql)&nbsp;[![Last commit, live](https://img.shields.io/github/last-commit/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/commits/main)&nbsp;[![Latest release, live](https://img.shields.io/github/v/release/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb&label=latest%20release)](https://github.com/agamemnon-coder/x402-business-agents/releases/latest)

[Build and tests](#build-and-tests) · [Security and supply chain](#security-and-supply-chain) · [Code and activity](#code-and-activity) · [Packages (later)](#packages-later) · [Community](#community) · [Can be enabled by the owner](#can-be-enabled-by-the-owner) · [Not used, and why](#not-used-and-why) · [How this page is checked](#how-this-page-is-checked)

</div>

The badges come from two services: [shields.io](https://shields.io) (flat, the README's style) and
[shieldcn](https://shieldcn.dev) (shadcn-styled, light and dark), and from the official OpenSSF, SLSA and Mozilla
Observatory badges. A badge is here only if it renders a real value from a real source today; the last column of each
table is a dated note of what it showed on 30 November 2026, so you can see if it has moved. No badge is typed by
hand: a figure on a badge is the source's, at the moment you look. The list of badges and charts comes from
[awesome-github-badges](https://github.com/chetanraj/awesome-github-badges) and shieldcn's documentation, read in full on
30 November 2026; what was left out is under [Not used, and why](#not-used-and-why).

> [!NOTE]
> The shieldcn badges marked "read live from" a file fetch that file from `main` on GitHub
> (`raw.githubusercontent.com`) each time. shields.io's own badges never do that in this repository: on 24 November it
> could not reach `raw.githubusercontent.com` (on 30 November it could again; the rule stays), so the README's figures
> are static badges checked against their records by a test ([test/readme-badges.test.ts](../test/readme-badges.test.ts)).

## Build and tests

The workflows' state on `main` (green passing, red failing, live: a red badge here means the latest run failed).

| Badge | Reads | 30 Nov 2026 |
|---|---|---|
| [![CI: ci.yml on main, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1730&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain) | [ci.yml](../.github/workflows/ci.yml), the latest run on `main`: lint, types, the tests in four shards, REUSE, Semgrep | failing (on commit 052d534e5; the next run was still going) |
| [![Windows: windows.yml on main, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/windows.yml?branch=main&style=flat-square&labelColor=0b1730&label=Windows)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/windows.yml?query=branch%3Amain) | [windows.yml](../.github/workflows/windows.yml): a clean `npm ci` and the offline passkey check on Windows | passing |
| [![TAP interop: tap-interop.yml on main, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/tap-interop.yml?branch=main&style=flat-square&labelColor=0b1730&label=TAP%20interop)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/tap-interop.yml?query=branch%3Amain) | [tap-interop.yml](../.github/workflows/tap-interop.yml): our TAP checkout against Visa's public reference, run unchanged | passing |
| [![Nightly evidence: nightly-evidence.yml, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/nightly-evidence.yml?branch=main&style=flat-square&labelColor=0b1730&label=nightly%20evidence)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/nightly-evidence.yml) | [nightly-evidence.yml](../.github/workflows/nightly-evidence.yml): chaos, fuzz and the API red team, every night, a new seed | passing |
| [![Release: release.yml, the latest tag, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/release.yml?style=flat-square&labelColor=0b1730&label=release)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/release.yml) | [release.yml](../.github/workflows/release.yml), the latest tag: the release, attested with Sigstore | passing |

The project's own records, each read from its file on `main` by shieldcn (what `npm run badges` and `npm run test-count`
wrote; [badges/README.md](badges/README.md) says how each is computed):

| Badge | Reads | 30 Nov 2026 |
|---|---|---|
| <a href="assets/test-summary.json"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fassets%2Ftest-summary.json&amp;query=%24.passed&amp;label=tests%20passing%2C%20last%20full%20run&amp;mode=dark"><img alt="Tests passing in the last full run, read live from docs/assets/test-summary.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fassets%2Ftest-summary.json&amp;query=%24.passed&amp;label=tests%20passing%2C%20last%20full%20run&amp;mode=light"></picture></a> | `$.passed` in [assets/test-summary.json](assets/test-summary.json), the last full run of the suite | 15726 (the run of 4 Dec 2026) |
| <a href="evidence/coverage.md"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fcoverage.json&amp;query=%24.message&amp;label=coverage%2C%20one%20run&amp;mode=dark"><img alt="Coverage, one separate run, read live from docs/badges/coverage.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fcoverage.json&amp;query=%24.message&amp;label=coverage%2C%20one%20run&amp;mode=light"></picture></a> | `$.message` in [badges/coverage.json](badges/coverage.json), one coverage run (its commit is in the record) | 95.1% statements · 86.0% branches |
| <a href="evidence/formal-proofs.md"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fdafny.json&amp;query=%24.message&amp;label=Dafny&amp;mode=dark"><img alt="Dafny, read live from docs/badges/dafny.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fdafny.json&amp;query=%24.message&amp;label=Dafny&amp;mode=light"></picture></a> | `$.message` in [badges/dafny.json](badges/dafny.json) | 186 verified, 0 errors |
| <a href="evidence/tamper-matrix.md"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Ftamper-matrix.json&amp;query=%24.message&amp;label=tamper%20matrix&amp;mode=dark"><img alt="Tamper matrix, read live from docs/badges/tamper-matrix.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Ftamper-matrix.json&amp;query=%24.message&amp;label=tamper%20matrix&amp;mode=light"></picture></a> | `$.message` in [badges/tamper-matrix.json](badges/tamper-matrix.json) | 894/894 refused |
| <a href="evidence/fuzzing.md"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Ffuzz.json&amp;query=%24.message&amp;label=fuzz%20runs&amp;mode=dark"><img alt="Fuzz runs, read live from docs/badges/fuzz.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Ffuzz.json&amp;query=%24.message&amp;label=fuzz%20runs&amp;mode=light"></picture></a> | `$.message` in [badges/fuzz.json](badges/fuzz.json) | 315,305 · 0/17 properties failed |
| <a href="evidence/chaos-money.md"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fchaos.json&amp;query=%24.message&amp;label=chaos%20invariants%20broken&amp;mode=dark"><img alt="Chaos invariants broken, read live from docs/badges/chaos.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fchaos.json&amp;query=%24.message&amp;label=chaos%20invariants%20broken&amp;mode=light"></picture></a> | `$.message` in [badges/chaos.json](badges/chaos.json) | 0 in 317 scenarios |
| <a href="evidence/airwallex-api-coverage.json"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fairwallex-endpoints.json&amp;query=%24.message&amp;label=Airwallex%20endpoints%20live%20(sandbox)&amp;mode=dark"><img alt="Airwallex endpoints live in the sandbox, read live from docs/badges/airwallex-endpoints.json" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fairwallex-endpoints.json&amp;query=%24.message&amp;label=Airwallex%20endpoints%20live%20(sandbox)&amp;mode=light"></picture></a> | `$.message` in [badges/airwallex-endpoints.json](badges/airwallex-endpoints.json) | 71/72 |

<a href="evidence/try-timed-2026-11-15.json"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fevidence%2Ftry-timed-2026-11-15.json&amp;query=%24.runs%5B*%5D.start_to_paid_ms&amp;title=%2Ftry%2C%20start%20to%20paid%20(ms)&amp;subtitle=10%20timed%20runs%2C%2015%20Nov%202026%2C%20test%20money&amp;theme=blue&amp;yMax=30000&amp;width=800&amp;height=300&amp;mode=dark"><img alt="Chart, read live from docs/evidence/try-timed-2026-11-15.json: /try, start to paid in milliseconds, each of the 10 timed runs of 15 Nov 2026, between 17,900 and 25,714 ms" src="https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fevidence%2Ftry-timed-2026-11-15.json&amp;query=%24.runs%5B*%5D.start_to_paid_ms&amp;title=%2Ftry%2C%20start%20to%20paid%20(ms)&amp;subtitle=10%20timed%20runs%2C%2015%20Nov%202026%2C%20test%20money&amp;theme=blue&amp;yMax=30000&amp;width=800&amp;height=300&amp;mode=light"></picture></a>

<sub>Record: [evidence/try-timed-2026-11-15.json](evidence/try-timed-2026-11-15.json), `$.runs[*].start_to_paid_ms`: the
10 timed runs of the deployed /try on 15 Nov 2026 (a headless browser with a virtual passkey, test money), from start to
paid, between 17,900 and 25,714 ms. The x axis is the run, 1 to 10. There is no chart of tests per run: the repository
keeps only the last full run's count ([assets/test-summary.json](assets/test-summary.json)), one point, not a
history.</sub>

## Security and supply chain

| Badge | Reads | 30 Nov 2026 |
|---|---|---|
| [![CodeQL: code scanning, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/github-code-scanning/codeql?style=flat-square&labelColor=0b1730&label=CodeQL)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql) | GitHub code scanning's CodeQL setup, the latest run | passing |
| [![OSV-Scanner: osv-scanner.yml on main, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/osv-scanner.yml?branch=main&style=flat-square&labelColor=0b1730&label=OSV-Scanner)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/osv-scanner.yml?query=branch%3Amain) | [osv-scanner.yml](../.github/workflows/osv-scanner.yml) on `main`: every lockfile against osv.dev | passing |
| [![DAST, OWASP ZAP baseline: dast-zap.yml, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/dast-zap.yml?branch=main&style=flat-square&labelColor=0b1730&label=DAST%20%28ZAP%20baseline%29)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/dast-zap.yml) | [dast-zap.yml](../.github/workflows/dast-zap.yml): OWASP ZAP's passive baseline scan of our two public test sites, weekly | passing |
| [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/agamemnon-coder/x402-business-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/agamemnon-coder/x402-business-agents) | OpenSSF Scorecard's published result ([scorecard.yml](../.github/workflows/scorecard.yml)) | 7.6 |
| [![OpenSSF Best Practices](https://img.shields.io/badge/openssf_best_practices-silver-c0c0c0?style=flat-square&labelColor=555555)](https://www.bestpractices.dev/projects/16923) | A static shields.io badge since 4 Dec 2026 (bestpractices.dev's own image showed broken on GitHub); its level is the one project 16923 holds, silver since 19 November 2026 as [openssf-gold.md](security/openssf-gold.md) records it | silver |
| [![SLSA 3](https://slsa.dev/images/gh-badge-level3.svg)](security/release-verification.md#slsa-build-level-3) | The official SLSA image; the claim is checked by slsa-verifier ([release-verification.md](security/release-verification.md)) | level 3 |
| [![Mozilla HTTP Observatory: kit11.max-31b.workers.dev](https://img.shields.io/mozilla-observatory/grade/kit11.max-31b.workers.dev?style=flat-square&labelColor=0b1730&color=15803d&label=observatory%2C%20kit11)](https://developer.mozilla.org/en-US/observatory/analyze?host=kit11.max-31b.workers.dev) | Mozilla's public grade of the relay Worker's headers ([observatory.md](evidence/observatory.md)) | A+ |
| [![Mozilla HTTP Observatory: purser-try.max-31b.workers.dev](https://img.shields.io/mozilla-observatory/grade/purser-try.max-31b.workers.dev?style=flat-square&labelColor=0b1730&color=15803d&label=observatory%2C%20purser-try)](https://developer.mozilla.org/en-US/observatory/analyze?host=purser-try.max-31b.workers.dev) | The same for /try's site | A+ |
| <a href="https://github.com/agamemnon-coder/x402-business-agents/network/updates"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/dependabot/agamemnon-coder/x402-business-agents.svg?mode=dark"><img alt="Dependabot enabled, read live from GitHub" src="https://shieldcn.dev/github/dependabot/agamemnon-coder/x402-business-agents.svg?mode=light"></picture></a> | Whether Dependabot is on for the repository ([dependabot.yml](../.github/dependabot.yml)) | enabled |
| [![Dependabot updates: the last run, live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/dynamic/dependabot/dependabot-updates?style=flat-square&labelColor=0b1730&label=Dependabot%20updates)](https://github.com/agamemnon-coder/x402-business-agents/network/updates) | Dependabot's own update job, the latest run | passing |

## Code and activity

| Badge | Reads | 30 Nov 2026 |
|---|---|---|
| [![Last commit, live](https://img.shields.io/github/last-commit/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/commits/main) | The newest commit on the default branch | today |
| [![Commit activity per month, live](https://img.shields.io/github/commit-activity/m/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/graphs/commit-activity) | Commits in the last month | 3.6k/month |
| [![Commits, all time, live](https://img.shields.io/github/commit-activity/t/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb&label=commits)](https://github.com/agamemnon-coder/x402-business-agents/commits/main) | Commits on the default branch, all time | 3.9k |
| <a href="https://github.com/agamemnon-coder/x402-business-agents/pulls?q=is%3Apr+is%3Amerged"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/merged-prs/agamemnon-coder/x402-business-agents.svg?mode=dark"><img alt="Merged pull requests, read live from GitHub" src="https://shieldcn.dev/github/merged-prs/agamemnon-coder/x402-business-agents.svg?mode=light"></picture></a> | Pull requests merged, all time (nearly all the maintainer's own) | 464 |
| [![Open pull requests, live](https://img.shields.io/github/issues-pr/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/pulls) | Pull requests open now | 6 open |
| [![Top language, live](https://img.shields.io/github/languages/top/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents) | GitHub's language count, the largest share | typescript 98.2% |
| [![Languages, live](https://img.shields.io/github/languages/count/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents) | Languages GitHub counts in the repository | 10 |
| <a href="../package.json"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fpackage.json&amp;query=%24.engines.node&amp;label=node&amp;mode=dark"><img alt="Node.js versions, read live from package.json's engines" src="https://shieldcn.dev/badge/dynamic/json.svg?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fpackage.json&amp;query=%24.engines.node&amp;label=node&amp;mode=light"></picture></a> | `$.engines.node` in [package.json](../package.json) on `main` | ^22.20.0 \|\| >=24.5.0 |
| [![License, live](https://img.shields.io/github/license/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](../LICENSE) | The licence GitHub detects | MIT |
| [![Latest release, live](https://img.shields.io/github/v/release/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb&label=latest%20release)](https://github.com/agamemnon-coder/x402-business-agents/releases/latest) | The latest GitHub release | v1.5.4 |
| [![Latest release date, live](https://img.shields.io/github/release-date/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/releases/latest) | When it was published | last friday |
| <a href="https://github.com/agamemnon-coder/x402-business-agents/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/releases/agamemnon-coder/x402-business-agents.svg?mode=dark"><img alt="Releases, read live from GitHub" src="https://shieldcn.dev/github/releases/agamemnon-coder/x402-business-agents.svg?mode=light"></picture></a> | GitHub releases, all time | 12 |

<a href="https://github.com/agamemnon-coder/x402-business-agents/graphs/commit-activity"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fapi.github.com%2Frepos%2Fagamemnon-coder%2Fx402-business-agents%2Fstats%2Fcommit_activity&amp;query=%24%5B*%5D.total&amp;title=Commits%20to%20main%20per%20week%2C%20last%2052%20weeks&amp;subtitle=GitHub's%20commit-activity%20statistics&amp;theme=blue&amp;width=800&amp;height=300&amp;mode=dark"><img alt="Chart, read live from GitHub's commit-activity statistics: commits to main per week over the last 52 weeks; zero until the repository was created on 29 Oct 2026" src="https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fapi.github.com%2Frepos%2Fagamemnon-coder%2Fx402-business-agents%2Fstats%2Fcommit_activity&amp;query=%24%5B*%5D.total&amp;title=Commits%20to%20main%20per%20week%2C%20last%2052%20weeks&amp;subtitle=GitHub's%20commit-activity%20statistics&amp;theme=blue&amp;width=800&amp;height=300&amp;mode=light"></picture></a>

<sub>Record: [the commit-activity graph](https://github.com/agamemnon-coder/x402-business-agents/graphs/commit-activity),
GitHub's statistics API (`/stats/commit_activity`, `$[*].total`): commits to `main` per week, oldest first. The
repository was created on 29 October 2026, so the weeks before it are zero. GitHub computes these statistics on
request: right after a cold start the API can answer "not ready", and the chart says "no numeric data points" until it
is; the nightly [badges.yml](../.github/workflows/badges.yml) check then warns about this chart instead of failing.</sub>

<a href="https://github.com/agamemnon-coder"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/chart/github/commits/agamemnon-coder.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=dark"><img alt="Chart, read live from GitHub: the maintainer account's public commits over its lifetime, all repositories, accumulated month by month" src="https://shieldcn.dev/chart/github/commits/agamemnon-coder.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=light"></picture></a>

<sub>Record: [the maintainer's GitHub profile](https://github.com/agamemnon-coder). shieldcn's commit-history chart is by
account, not by repository: this is the maintainer account's public commits on GitHub, all repositories, since the
account opened on 21 April 2026, as GitHub's contribution graph counts them.</sub>

## Packages (later)

No package is published yet, so there is no version or download badge and no npm-download chart: the SDKs
(`purser-client` for npm and PyPI, [sdk/](../sdk/)) and the n8n node (`n8n-nodes-purser`,
[integrations/n8n](../integrations/n8n/)) are built and checked by [publish.yml](../.github/workflows/publish.yml) in
dry-run mode. On 30 November 2026 shields.io answered "package not found" for both npm names and "package or version not
found" for `purser-client` on PyPI. (A different project already holds the PyPI name `purser`, so a badge must name
`purser-client`.) Once they are published, these are the badges to add, each with its live value checked first:

- npm version and weekly downloads: `https://img.shields.io/npm/v/purser-client`, `https://img.shields.io/npm/dw/purser-client`, and the same for `n8n-nodes-purser`.
- PyPI version and Python versions: `https://img.shields.io/pypi/v/purser-client`, `https://img.shields.io/pypi/pyversions/purser-client`.
- shieldcn's npm-download chart: `https://shieldcn.dev/chart/npm/purser-client.svg` (today it answers "could not load downloads for purser-client").

## Community

Small numbers, live: one maintainer, a hackathon finalist, no customers yet.

| Badge | Reads | 30 Nov 2026 |
|---|---|---|
| [![Stars, live](https://img.shields.io/github/stars/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/stargazers) | Stars | 1 |
| [![Forks, live](https://img.shields.io/github/forks/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/forks) | Forks | 0 |
| [![Watchers, live](https://img.shields.io/github/watchers/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/watchers) | Watchers | 1 |
| [![Open issues, live](https://img.shields.io/github/issues/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/issues) | Issues open now | 0 open |
| [![Closed issues, live](https://img.shields.io/github/issues-closed/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/issues?q=is%3Aissue+is%3Aclosed) | Issues closed, all time | 2 closed |
| [![Discussions, live](https://img.shields.io/github/discussions/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=475569)](https://github.com/agamemnon-coder/x402-business-agents/discussions) | [GitHub Discussions](https://github.com/agamemnon-coder/x402-business-agents/discussions), all time | 0 total |

<a href="https://github.com/agamemnon-coder/x402-business-agents/stargazers"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/chart/github/stars/agamemnon-coder/x402-business-agents.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=dark"><img alt="Chart, read live from GitHub's star history: stars over time" src="https://shieldcn.dev/chart/github/stars/agamemnon-coder/x402-business-agents.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=light"></picture></a>

<sub>Record: [the stargazers](https://github.com/agamemnon-coder/x402-business-agents/stargazers), from GitHub's weekly
star-history counts (`/stargazers/history`). One star on 30 November 2026.</sub>

<a href="https://github.com/agamemnon-coder/x402-business-agents/issues?q=is%3Aissue"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/chart/github/issues/agamemnon-coder/x402-business-agents.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=dark"><img alt="Chart, read live from GitHub's search API: issues opened over time, pull requests excluded" src="https://shieldcn.dev/chart/github/issues/agamemnon-coder/x402-business-agents.svg?theme=blue&amp;width=800&amp;height=300&amp;mode=light"></picture></a>

<sub>Record: [the issues](https://github.com/agamemnon-coder/x402-business-agents/issues?q=is%3Aissue), cumulative issues
opened, from GitHub's search API, pull requests excluded. Two on 30 November 2026.</sub>

## Can be enabled by the owner

Each of these needs an account or a sign-up that does not exist for this repository today, so its badge would show
nothing true yet. What each answered on 30 November 2026, and the one step that makes it real:

| Service | What it answered today | The step |
|---|---|---|
| Codecov | shields.io: "coverage: unknown" (no Codecov project) | Sign in at codecov.io with GitHub, add this repository, then upload the coverage run's report from CI with `codecov/codecov-action` pinned by SHA |
| Coveralls | "coverage: unknown" | Sign in at coveralls.io with GitHub, switch the repository on, then upload the report with `coverallsapp/github-action` pinned by SHA |
| SonarQube Cloud | "Project not found" | Sign in at sonarcloud.io with GitHub, import the repository, then use the badge from the project's Information page |
| Snyk | Its GitHub badge says "monitored" with no Snyk project we can see, so it is not used | Sign in at snyk.io with GitHub, import this repository, then copy the badge from the project's settings |
| DeepSource | "Not Found" | Sign in at app.deepsource.com with GitHub, activate the repository (it adds `.deepsource.toml`), then copy the badge from its settings |
| Code Climate | No badge without a project: the badge URL needs the id a project gets at sign-up | Sign in at codeclimate.com with GitHub, add the repository, then copy the badge from the repository's settings |
| CodeTriage | 404: the repository is not listed | Sign in at codetriage.com with GitHub and add the repository; its badge counts people who help triage, so it means something only once someone does |
| REUSE API | "REUSE: unregistered" (the README's REUSE badge is static, backed by CI's `reuse lint`) | Register the repository at https://api.reuse.software/register; its live badge is then `https://api.reuse.software/badge/github.com/agamemnon-coder/x402-business-agents` |
| Gitter | Its badge says "chat on gitter" for any name; there is no room | Create a room at app.gitter.im linked to the repository, or keep [Discussions](https://github.com/agamemnon-coder/x402-business-agents/discussions) as the one place to ask |
| GitHub Sponsors, Buy Me a Coffee | shieldcn: "Sponsors 0" for the account; no Buy Me a Coffee page | Join GitHub Sponsors at github.com/sponsors, or open a page at buymeacoffee.com, then add `.github/FUNDING.yml` |
| npm, PyPI | "package not found" ([Packages (later)](#packages-later)) | Run [publish.yml](../.github/workflows/publish.yml) with `dry_run` off from a release tag |

Workflows that exist in the repository but have not run on GitHub's `main` yet: shields.io answers "repo or workflow not
found" for [fuzz.yml](../.github/workflows/fuzz.yml), [observatory.yml](../.github/workflows/observatory.yml),
[release-verify.yml](../.github/workflows/release-verify.yml), [python-sdk.yml](../.github/workflows/python-sdk.yml),
[accessibility.yml](../.github/workflows/accessibility.yml),
[dast-zap-nightly.yml](../.github/workflows/dast-zap-nightly.yml),
[security-insights.yml](../.github/workflows/security-insights.yml) and [badges.yml](../.github/workflows/badges.yml).
Their status badges go in once each has run on `main` (push, then run each once from the Actions tab).

## Not used, and why

- Badges that run on pull requests only ([dco.yml](../.github/workflows/dco.yml),
  [dependency-review.yml](../.github/workflows/dependency-review.yml),
  [threat-model.yml](../.github/workflows/threat-model.yml)): their latest result is whatever pull request ran last, not
  `main`. Deploys ([deploy.yml](../.github/workflows/deploy.yml)) and [publish.yml](../.github/workflows/publish.yml):
  "no status", they are run by hand.
- Contributors (3): the maintainer, Claude (the AI pair that writes most commits) and a noreply address; as a badge it
  would read as a community that does not exist.
- Release downloads (109): it counts every fetch of a release file, including the project's own jobs and bots, so it
  would read as users.
- Branches (435), repository size, code size: true, but they say nothing about health.
- The version in package.json: from the version bump until the tag it names a release that is not out yet (v1.6.0
  beside v1.5.4 on 30 November), which beside the latest release would confuse.
- The OpenSSF Best Practices percentage from shields.io (it showed "239%").
- From awesome-github-badges: AppVeyor, Codeship, Semaphore CI and Travis CI (not used here: CI is GitHub Actions),
  Grunt (not used), JavaScript Standard Style (the code is linted with ESLint, not `standard`), RubyGems, NodeICO and
  badge.fury.io (no published package), Stability Badges and FORTHEBADGE (static text, not read from anything),
  AwesomeTime (dates, nothing about this project), Related Repos (its badge page answers 404 for this repository).

## How this page is checked

- [test/badges-page.test.ts](../test/badges-page.test.ts), with the unit tests: every badge and chart on this page and
  in the README comes from an allowed host (img.shields.io, shieldcn.dev, api.scorecard.dev, www.bestpractices.dev,
  slsa.dev, GitHub's own workflow badges), points at this repository (or its own sites, its OpenSSF project or its
  maintainer's account), names a workflow that exists, and has an alt text.
- [scripts/badges-check.ts](../scripts/badges-check.ts) (`npm run badges:check`) fetches every one of them and reports
  any that is not an SVG, fails, or says "not found", "unknown", "invalid", "no status" or an error; it uses the
  network, so it is not part of the unit tests. [badges.yml](../.github/workflows/badges.yml) runs it every night with a
  read-only token.
