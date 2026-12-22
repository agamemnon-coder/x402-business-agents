<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# OpenSSF Best Practices: the gold level, criterion by criterion

**Each of the 23 gold criteria checked against the repository, with an answer ready to paste and what still stands in the way.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![OpenSSF Best Practices](https://img.shields.io/badge/openssf_best_practices-silver-46596a?style=flat-square&labelColor=0b1c2c)](https://www.bestpractices.dev/projects/16923)&nbsp;[![Gold criteria: 20 Met, 3 Unmet, 0 N/A](https://img.shields.io/badge/gold_criteria-20_Met_%C2%B7_3_Unmet_%C2%B7_0_N%2FA-007f78?style=flat-square&labelColor=0b1c2c)](#every-criterion)&nbsp;[![Gold not reachable yet: three MUSTs need a second, unaffiliated person](https://img.shields.io/badge/gold-not_reachable_yet_%C2%B7_one_maintainer-46596a?style=flat-square&labelColor=0b1c2c)](#still-unmet-and-why)&nbsp;[![SLSA Build Level 3: slsa-verifier passes, checked every night](https://img.shields.io/badge/SLSA_Build_Level_3-verified_%C2%B7_checked_nightly-007f78?style=flat-square&labelColor=0b1c2c)](release-verification.md#slsa-build-level-3)

[What blocks gold](#what-blocks-gold-30-november-2026) · [Still Unmet](#still-unmet-and-why) · [For the owner](#for-the-owner-what-you-need-to-do) · [What to enter](#what-to-enter-on-bestpracticesdev) · [Every criterion](#every-criterion) · [Silver](openssf-silver.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/openssf-gold-dark.svg"><img src="../assets/pages/openssf-gold-light.svg" alt="OpenSSF Best Practices: passing and silver met, gold not yet; 20 of the 23 gold criteria Met, 3 Unmet (bus_factor, contributors_unassociated, two_person_review), each needing a second person (animated)" width="100%"></picture>

Purser is project [16923](https://www.bestpractices.dev/projects/16923) on bestpractices.dev, at the *silver* level
since 19 November 2026 ([openssf-silver.md](openssf-silver.md)). This page checks each of the 23 gold criteria against
the repository as of 19 November 2026, read again on 2 December 2026, with an answer ready to paste: Met, Unmet or N/A, and an English justification
with its URL. Nothing is claimed that was not run or measured; where an answer turns into Met only after an owner
action, both texts are given. The criteria: <https://www.bestpractices.dev/en/criteria/2>. The form:
<https://www.bestpractices.dev/en/projects/16923/gold/edit>.

**On 2 December 2026, as on 19 November: 20 Met, 3 Unmet, 0 N/A**, the owner's two 2FA checks done on the evening of
19 November. Gold needs
every MUST to be Met, so gold is not reachable yet. Three MUSTs stay Unmet, and we say why: `bus_factor`,
`contributors_unassociated` and `two_person_review` need a second, unaffiliated person with merge rights; the project
has one maintainer. `test_statement_coverage90` and `test_branch_coverage80` are Met since the evening of 19 November:
the suite covers 92.0% of statements and 81.9% of branches of the product (20 November), with tests that check behaviour, not
lines that only run ([docs/evidence/coverage.md](../evidence/coverage.md)).

```mermaid
%%{init: {"themeVariables": {"pie1": "#10b981", "pie2": "#f43f5e"}}}%%
pie showData
  title The 23 gold criteria, 2 December 2026
  "Met" : 20
  "Unmet" : 3
```

<sub>Record: [every criterion below](openssf-gold.md#every-criterion), counted by `test/docs-charts.test.ts` from their headings: 20 Met, 3 Unmet (`bus_factor`, `contributors_unassociated`, `two_person_review`), 0 N/A.</sub>

## For the owner: what you need to do

Written on 19 November 2026 (in Dutch; in English since 30 November), brought up to date on 2 December 2026. Only the
owner of the repository (@agamemnon-coder) can do this; no commit or workflow can. The buttons are named in English, as
GitHub and bestpractices.dev show them. The answers to paste, criterion by criterion:
[What to enter on bestpractices.dev](#what-to-enter-on-bestpracticesdev).

### 0. The links point to `main`

The justifications point to files on `main` (`CONTRIBUTING.md#code-review`, `docs/security/README.md#verify-a-release`,
`docs/badges/coverage.json`, `docs/evidence/formal-proofs.md`); all of them are there on 2 December 2026.

### 1. `bus_factor` must say Unmet

On 19 November bestpractices.dev showed `bus_factor` as **Met**, while the justification says the bus factor is 1; a
session cannot read the form, so check it. That field is the same on silver and gold. Open
<https://www.bestpractices.dev/en/projects/16923/gold/edit>; if `bus_factor` is not **Unmet**, set it to **Unmet**,
paste the text from the table below and click **Save**. Silver stays: there it is a SHOULD, and Unmet with a
justification is allowed.

### 2. Check two-factor authentication (`require_2FA`, `secure_2FA`)

A session cannot see whether your account has 2FA; you can.

1. GitHub → your profile picture → **Settings** → **Password and authentication**. Under *Two-factor authentication*
   it must say that it is on. If it says **Enable two-factor authentication**, click that and choose an authenticator
   app.
2. Look under *Two-factor methods* at which methods there are. Good: **Authenticator app**, **Security keys** or
   **Passkeys**. If **SMS/Text message** is the *only* method, add an authenticator app or security key and click
   **Delete** at SMS (or make the app the *Preferred method*).
3. Do the same for the Cloudflare account that serves `*.max-31b.workers.dev`: **My Profile** → **Authentication** →
   *Two-Factor Authentication* on, with an app or security key.
4. Only then: set `require_2FA` and `secure_2FA` to **Met**, with the text under "After the owner action" at those
   criteria below.

### 3. Small tasks as issues (`small_tasks`, recommended)

`CONTRIBUTING.md#small-tasks-for-a-first-contribution` names four small tasks and the label `good first issue` already
exists, but no issue carries that label yet. Open an issue for each of the four tasks (**Issues** → **New issue**),
paste the sentence from CONTRIBUTING, and set `good first issue` under **Labels** on the right. Then the label shows real
tasks.

### 4. Register with REUSE (for the official badge, optional)

`reuse lint` passes (3,365 of 3,365 files) and runs in CI, so the README shows a static badge "REUSE 3.3: compliant"
that points to `REUSE.toml`. The badge of the REUSE API (`api.reuse.software`) now shows "unregistered", because the
project is not registered there. If you want it: go to <https://api.reuse.software/register>, fill in the repository
URL `https://github.com/agamemnon-coder/x402-business-agents` and your e-mail address, and confirm the e-mail. Then the
static badge can be replaced by
`[![REUSE status](https://api.reuse.software/badge/github.com/agamemnon-coder/x402-business-agents)](https://api.reuse.software/info/github.com/agamemnon-coder/x402-business-agents)`
(and `test/readme-badges.test.ts` with it).

### 5. Filling in the form

Log in at <https://www.bestpractices.dev> (**Log in with GitHub**), open
<https://www.bestpractices.dev/en/projects/16923/gold/edit>, and select and paste per criterion from
[What to enter on bestpractices.dev](#what-to-enter-on-bestpracticesdev). Click **Save** per section.

### What you must not tick

- **`bus_factor`, `contributors_unassociated` and `two_person_review` not to Met** as long as there is no second
  maintainer, from another employer, who really reviews and merges. Claude sessions do not count: they have no rights,
  no keys and are not an independent person.
- **The coverage criteria to Met only** as long as `docs/evidence/coverage.md` shows 90% of statements and 80% of
  branches (on 20 November: 92.0% and 81.9%, so Met now). Merge this branch first: the justification links to that file
  on `main`.
- **`require_2FA` and `secure_2FA` not to Met** before step 2 has been checked.
- **No SLSA Build L3 claim for `v1.2.0`**: it was made before the SLSA generator was added and has no SLSA
  provenance. v1.4.0 and every release since v1.5.0 have it and pass `slsa-verifier`, checked nightly
  ([release-verification.md](release-verification.md)); v1.3.2's names its branch, not its tag.
- **No claim that commits are signed off**: CONTRIBUTING asks for a DCO sign-off on each commit, but the `sign-off`
  check is advisory and most commits carry none (59 of the last 60 on 2 December 2026).

## What to enter on bestpractices.dev

Written on 2 December 2026, for the owner to select and paste on <https://www.bestpractices.dev/en/projects/16923/gold/edit>
(and two fields on the other levels' forms). Each text is the short form of the justification under its heading in
[Every criterion](#every-criterion); either may be pasted. Gold stays out of reach while three MUSTs are Unmet: enter
them as Unmet, never Met.

| Criterion | Select | Paste |
|---|---|---|
| `achieve_silver` | Met | The project has the silver badge: https://www.bestpractices.dev/projects/16923 |
| `bus_factor` | **Unmet** | The bus factor is 1: one maintainer (@agamemnon-coder) writes, reviews, merges and releases. How a second maintainer joins and the continuity plan: https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins |
| `contributors_unassociated` | **Unmet** | One significant contributor, the maintainer; Dependabot and the AI assistant he directs are not unassociated contributors. https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins |
| `copyright_per_file` | Met | Copyright per file through REUSE 3.3 metadata (https://github.com/agamemnon-coder/x402-business-agents/blob/main/REUSE.toml); reuse lint runs in CI (job reuse in https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/ci.yml). |
| `license_per_file` | Met | Licence per file in the same REUSE metadata (https://github.com/agamemnon-coder/x402-business-agents/blob/main/REUSE.toml), the texts in https://github.com/agamemnon-coder/x402-business-agents/tree/main/LICENSES; reuse lint runs in CI. |
| `repo_distributed` | Met | Git on GitHub: https://github.com/agamemnon-coder/x402-business-agents |
| `small_tasks` | Met | https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#small-tasks-for-a-first-contribution names small tasks and the label https://github.com/agamemnon-coder/x402-business-agents/labels/good%20first%20issue |
| `require_2FA` | Met (after step 2) | The only account that can change the repository is the maintainer's GitHub account, with two-factor authentication on; so has the Cloudflare account that serves the site. Checked by the owner on <the date you check>. |
| `secure_2FA` | Met (after step 2) | The maintainer's 2FA uses an authenticator app or a security key or passkey; SMS is not the only method. Checked by the owner on <the date you check>. |
| `code_review_standards` | Met | https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#code-review: how a review is done, what the reviewer checks and what makes a change acceptable; the process: https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-change-is-proposed-reviewed-and-merged |
| `two_person_review` | **Unmet** | One maintainer, whose own pull requests merge after CI without a second person's review; CI, Dependabot and AI assistants are not counted as reviewers. https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins |
| `build_reproducible` | Met | The release artefact is the source tarball, a git archive of the tag, rebuilt from the tag byte for byte and checked every night against the latest release: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/release-verification.md |
| `test_invocation` | Met | npm test (vitest run) after npm ci; npm run test:coverage adds coverage. https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#before-you-open-a-pull-request |
| `test_continuous_integration` | Met | Every push to main and every pull request runs the test suite, type checks, lint, browser checks, the model check, REUSE and the security scans: https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/ci.yml |
| `test_statement_coverage90` | Met | 92.0% of statements of the product (vitest with V8 coverage), with the method and the gaps: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/coverage.md |
| `test_branch_coverage80` | Met | 81.9% of branches, same tool and scope: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/coverage.md |
| `crypto_used_network` | Met | Every call to a partner is HTTPS and the hosted pages are served over HTTPS with HSTS; the runner's local pages answer loopback only. https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md#cryptography |
| `crypto_tls12` | Met | All TLS goes through Node.js's and Cloudflare's TLS stacks, which support TLS 1.2 and 1.3; nothing lowers the minimum. |
| `hardened_site` | Met | CSP, HSTS, nosniff and X-Frame-Options on both sites, asserted in test/security-headers.test.ts; Mozilla HTTP Observatory A+ on both, checked nightly: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/observatory.md |
| `security_review` | Met | Security reviews of the design and code against the requirements (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md) and the trust boundaries (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security.md#trust-boundaries), by the maintainer with tools and by hand in November 2026: the threat model, the sweep of 15 November, the hardening review of 19 November, the zero-trust analysis (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/zero-trust.md) and the red team of the public API. No outside firm has audited the project. |
| `hardening` | Met | https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md#hardening: a strict CSP, HSTS and the other headers, rate and size limits, the signed terms' hash checked before any outside call, least-privilege CI with pinned Actions. |
| `dynamic_analysis` | Met | Property-based fuzzing with fast-check (every property before each release, each at a low count in CI on every pull request) and coverage-guided fuzzing with Jazzer.js on the parsers: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/fuzzing.md, https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/fuzzing-coverage-guided.md |
| `dynamic_analysis_enable_assertions` | Met | The run-time checks (explicit throws, zod schemas, the money invariants) are always on, in production as under test: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/fuzzing.md |

On the other levels' forms, the two fields this page is asked to settle:

| Form | Criterion | Select | Paste |
|---|---|---|---|
| silver (and gold: the same field) | `bus_factor` | **Unmet** | as in the table above |
| passing | `version_semver` | Met | Every release from v1.2.0 on is numbered with Semantic Versioning 2.0.0 (MAJOR.MINOR.PATCH): https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/releasing.md#version-numbers-semantic-versioning-from-v120. The two tags before it, v1.0-submission and v1.1-submission, mark the hackathon submission and stay as they were. |

## What blocks gold (30 November 2026)

Read again on 30 November 2026, with the repository's settings read through GitHub's read-only API (the ruleset
*main protection*, id 27665711: active, no bypass actors, a pull request required with **0 approving reviews**, 13
required checks as read again on 2 December 2026). The blockers have not changed since 19 November, and none of them can be closed by a commit:

| Blocker | Gold criteria it keeps Unmet | Today | What closes it |
|---|---|---|---|
| **One maintainer** (bus factor 1) | `bus_factor` (MUST) | One person holds merge, release and every key (GOVERNANCE.md). GitHub's contributor list shows the owner, the AI coding sessions' commits (`claude`) and Dependabot: neither of the last two is a maintainer. | A second maintainer with merge rights, who could carry on alone ([GOVERNANCE.md](../../GOVERNANCE.md#how-a-second-maintainer-joins)). |
| **No unassociated contributor** | `contributors_unassociated` (MUST) | One significant contributor. | Two significant contributors from different organisations. |
| **No two-person review** | `two_person_review` (MUST) | The ruleset on `main` requires 0 approvals; the maintainer merges his own pull requests after CI. | That second person reviews at least half of the changes, and the ruleset requires an approving review from a code owner other than the author (`required_approving_review_count: 1`, `require_code_owner_review: true`). |

The same three keep OpenSSF Scorecard's Code-Review check low and the OSPS Baseline's
`OSPS-QA-07.01` (a non-author approval before merge) unmet: [osps-baseline.md](osps-baseline.md#owner-actions).

What changed since 19 November and is no longer in the way:

- **SLSA Build Level 3** is no longer "from the next release on": every release since v1.5.0, and v1.4.0, passes
  `slsa-verifier` v2.7.1 with this repository and its tag pinned, and the source tarball rebuilds from the tag byte for
  byte; both are checked again nightly ([release-verification.md](release-verification.md)). The README now has the
  SLSA 3 badge. (v1.3.2's provenance names the branch it was built from, not its tag; see that page.)
- **`build_reproducible`** is now checked every night against the latest release, not only once by hand
  ([release-verify.yml](../../.github/workflows/release-verify.yml)).
- **`dynamic_analysis`** has coverage-guided fuzzing beside fast-check: Jazzer.js on the passkey, invoice, PDF and
  approval-terms parsers ([fuzzing-coverage-guided.md](../evidence/fuzzing-coverage-guided.md)).
- **`hardened_site`**: Mozilla HTTP Observatory grades both sites A+ (135), 0 tests failed, re-checked nightly
  ([observatory.md](../evidence/observatory.md)).
- A machine-readable [SECURITY-INSIGHTS.yml](../../SECURITY-INSIGHTS.yml) (OpenSSF Security Insights v2.2.0).

## Still Unmet, and why

| Criterion | Level | Why | What turns it into Met |
|---|---|---|---|
| `bus_factor` | MUST | One maintainer: the bus factor is 1. | A second maintainer with merge rights (GOVERNANCE.md, "How a second maintainer joins"). |
| `contributors_unassociated` | MUST | One significant contributor; automated update pull requests and the AI coding assistant the maintainer directs are not unassociated contributors. | Two significant contributors from different organisations. |
| `two_person_review` | MUST | The maintainer's own pull requests are merged without a second person's review; CI is the only second check. | A second maintainer reviews at least half of the changes before release; the ruleset on `main` then requires an approving review. |

## SLSA Build Level 3: how it came

> [!NOTE]
> Done since 30 November 2026: the releases pass `slsa-verifier` with their tag pinned, checked again every night
> ([release-verification.md](release-verification.md)). This section is the record of how it was chosen on 19
> November and what it covers.

On 19 November 2026 the owner chose the SLSA project's generic generator
(`slsa-framework/slsa-github-generator`, `generator_generic_slsa3.yml`) for SLSA Build Level 3 provenance, accepting
that it is referenced by tag. Its README says the generator "MUST be referenced by a tag of the form `@vX.Y.Z`": the
build fails with a shorter tag or a commit SHA (the builder is identified by its release tag, which slsa-verifier
checks; the generator's main README explains the design). So `.github/workflows/release.yml` calls it at `@v2.1.0` (the latest release,
24 February 2025) in its job `slsa-provenance`: the one `uses:` in `.github/workflows/` not pinned to a full commit SHA,
which costs a little on OpenSSF Scorecard's Pinned-Dependencies check. Every other action stays pinned by SHA, and
`test/security-page.test.ts` allows exactly this one reusable workflow by tag. The release keeps GitHub's artifact
attestations (`actions/attest`, pinned by SHA) next to it.

What this gives, and from when:

- **Every release built by `release.yml` since the change** (v1.4.0 and v1.5.0 on; v1.3.2's provenance names its
  branch, not its tag) carries `x402-business-agents-<tag>.slsa3.intoto.jsonl`: SLSA Build L3 provenance for the
  source tarball and the bill of materials, signed by the generator's own isolated workflow. It is checked with `slsa-verifier verify-artifact`
  ([security/README.md](README.md#verify-a-release), step 6).
- **Not retroactively.** `v1.2.0` was released before this change: it has the Sigstore-signed provenance of
  `actions/attest`, not SLSA Build L3 provenance, and no SLSA Build level is claimed for it.
- **The badge waited** until a release with L3 provenance existed and `slsa-verifier` passed on its files. On 30
  November 2026 it passed for v1.4.0 and v1.5.0 to v1.5.4 with the tag pinned, so the README has the SLSA 3 badge,
  linked to [release-verification.md](release-verification.md), and `test/readme-badges.test.ts` checks that the
  nightly verification workflow exists beside it.

## Every criterion

Each answer is what to select and paste on the gold form. URLs point to `main`; they resolve once this branch is
merged.

### Prerequisites (1 Met)

#### `achieve_silver` (MUST): **Met**

The project has the silver badge: https://www.bestpractices.dev/projects/16923

### Basics (2 Met, 2 Unmet, 0 N/A)

#### `bus_factor` (MUST): **Unmet**

The bus factor is 1: one maintainer (@agamemnon-coder) writes, reviews, merges and releases, with AI coding assistants he directs. We do not claim otherwise. https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins says how a second maintainer joins, and the continuity plan (https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#continuity-if-the-maintainer-is-gone) covers the gap meanwhile.

#### `contributors_unassociated` (MUST): **Unmet**

There is one significant contributor, the maintainer. The other commit authors are Dependabot's automated update pull requests and the AI coding assistant the maintainer directs, which are neither significant contributors in their own right nor unassociated with him. https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins describes how outside contributors become maintainers.

#### `copyright_per_file` (MUST): **Met**

The copyright of every file is stated per file through REUSE metadata (REUSE specification 3.3, https://reuse.software): https://github.com/agamemnon-coder/x402-business-agents/blob/main/REUSE.toml gives each path its SPDX-FileCopyrightText (the project's files: 2026 Max Geurtsen, the holder in LICENSE; the third-party font, icon paths and logos: their own holders, by file). The REUSE tool resolves it file by file: reuse lint 6.3.0 on this branch on 19 November 2026 reported "Files with copyright information: 3365 / 3365" and compliance with REUSE 3.3, and it runs in CI on every push and pull request (job reuse in https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/ci.yml). `reuse spdx` prints the statement for any single file. We use REUSE.toml rather than a comment header in each file, which the REUSE specification allows.

#### `license_per_file` (MUST): **Met**

The licence of every file is stated per file in the same REUSE metadata: https://github.com/agamemnon-coder/x402-business-agents/blob/main/REUSE.toml gives each path its SPDX-License-Identifier (MIT for the project's files; OFL-1.1 for the Inter font, ISC AND MIT for the Lucide icon paths, LicenseRef-Trademark-Permission for the partners' logos), with every licence text in https://github.com/agamemnon-coder/x402-business-agents/tree/main/LICENSES. reuse lint (REUSE 3.3), run in CI, reported "Files with license information: 3365 / 3365" on 19 November 2026. The three Solidity contracts also carry an SPDX-License-Identifier comment in the file, as Solidity expects.

### Change Control (4 Met, 0 Unmet, 0 N/A)

#### `repo_distributed` (MUST): **Met**

The source is in git, a distributed version control system, on GitHub: https://github.com/agamemnon-coder/x402-business-agents

#### `small_tasks` (MUST): **Met**

https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#small-tasks-for-a-first-contribution names the small tasks for new or casual contributors (tests for an uncovered file, an axe-core accessibility run, a Solidity linter, documentation fixes) and the issue label that marks them: https://github.com/agamemnon-coder/x402-business-agents/labels/good%20first%20issue

#### `require_2FA` (MUST): **Met** (checked by the owner, 19 November 2026)

The only account that can change the repository or read private vulnerability reports is the maintainer's GitHub account (@agamemnon-coder, the only maintainer: https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#roles-and-responsibilities), which has two-factor authentication enabled; so does the Cloudflare account that serves the project's website. Checked by the owner on 19 November 2026.

#### `secure_2FA` (SHOULD): **Met** (checked by the owner, 19 November 2026)

The maintainer's GitHub two-factor authentication uses an authenticator app (TOTP) and/or a security key or passkey (WebAuthn); SMS is not the only method. Checked by the owner on 19 November 2026.

### Quality (6 Met, 1 Unmet, 0 N/A)

#### `code_review_standards` (MUST): **Met**

https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#code-review: how a review is done (CI green first, the whole diff read with the pull request template), what the reviewer must check (behaviour and its tests, money and approval rules, input parsing, secrets and live calls, claims backed by a record, dependencies, style), and what makes a change acceptable (CI green, every point holding, every comment answered). CONTRIBUTING also asks for a DCO sign-off on each commit; the sign-off check is advisory and most commits carry none (59 of the last 60 on 2 December 2026), so it is not claimed here; the process around it is https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-change-is-proposed-reviewed-and-merged.

#### `two_person_review` (MUST): **Unmet**

The project has one maintainer, whose own pull requests are merged after CI without a second person's review; fewer than half of the changes are reviewed by someone other than their author. We do not count CI, Dependabot or an AI assistant as a reviewer. When a second maintainer joins, the ruleset on main will require an approving review from a code owner other than the author (https://github.com/agamemnon-coder/x402-business-agents/blob/main/GOVERNANCE.md#how-a-second-maintainer-joins).

#### `build_reproducible` (MUST): **Met**

The release artefact is the source tarball, a git archive of the tag, which is bit-for-bit reproducible: on 19 November 2026 two local runs of git archive (git 2.43.0, Linux) for v1.2.0 gave SHA-256 e4375a3cc90c5221b25d2efc5b018ab1f32a36222e774f84e51be79011c48fba, the hash in the SHA256SUMS that GitHub's runner published with the release (https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.2.0). The commands: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/README.md#verify-a-release. Nothing else is compiled for a release: TypeScript runs from source; the Solidity bytecode is compiled again in the tests and must match the committed artifacts.

#### `test_invocation` (MUST): **Met**

The standard way for a Node.js project: npm test (vitest run), after npm ci; npm run test:coverage adds coverage. https://github.com/agamemnon-coder/x402-business-agents/blob/main/CONTRIBUTING.md#before-you-open-a-pull-request

#### `test_continuous_integration` (MUST): **Met**

Every push to main and every pull request runs the full test suite, type checks, lint, browser checks, the TLA+ model check, REUSE and the security scans on GitHub Actions (https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/ci.yml). Changes are integrated often: main's history has 356 commits from 29 October to 19 November 2026, on 15 of the 16 days from 4 to 19 November.

#### `test_statement_coverage90` (MUST): **Met**

Measured with vitest and V8 coverage (FLOSS) on 20 November 2026: 92.0% of statements (65,458 of 71,122, in 830 files) of the product (every TypeScript file under src/, cloud/src/ and worker/src/, untested files included, without the command-line entry points and generated files). The command: npm run test:coverage (vitest run --coverage), with the scope set in https://github.com/agamemnon-coder/x402-business-agents/blob/main/vitest.config.ts, which fails the run below 90% of statements. That coverage run was on commit 8d50fc19c, on a local Linux machine, not CI: 8,659 tests passed, 1 failed (a local-only failure of test/cloud-engine-bundle.test.ts from a linked node_modules, explained in the record; it passes in CI) and 5 skipped; it is a separate run from the full-suite count (docs/assets/test-summary.json). The dated record, with the method, the figures per area, the tests that were added (each checks behaviour, not lines) and the largest gaps left: https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/coverage.md. Stated plainly: with the CLI entry points included the figure is 80.1% (65,978 of 82,369).

#### `test_branch_coverage80` (MUST): **Met**

Measured with the same FLOSS tool and scope on 20 November 2026: 81.9% of branches (49,091 of 59,929); vitest.config.ts fails the run below 79%. https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/coverage.md

### Security (5 Met, 0 Unmet, 0 N/A)

#### `crypto_used_network` (MUST): **Met**

Every call to a partner (Airwallex, Alta (formerly Metal), Anthropic, T:0) is HTTPS, and the hosted pages are served over HTTPS, with HSTS; since the v1.7.0 deploy, a request over plain http is sent to https (301) before anything runs (https://github.com/agamemnon-coder/x402-business-agents/blob/main/src/lib/httpsRedirect.ts). The only plain-HTTP servers are the runner's local pages, which answer loopback addresses only; no insecure protocol is offered on the network (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md#cryptography).

#### `crypto_tls12` (MUST): **Met**

All TLS goes through Node.js's and the Cloudflare Workers runtime's TLS clients and Cloudflare's edge, which support TLS 1.2 and 1.3; nothing lowers the minimum version.

#### `hardened_site` (MUST): **Met**

Checked on 19 November 2026 with curl: the website (https://kit11.max-31b.workers.dev/, /try and /proof) and Purser Cloud (https://purser-try.max-31b.workers.dev/) send Content-Security-Policy (default-src 'none', scripts by hash or nonce), Strict-Transport-Security (max-age=31536000; includeSubDomains), X-Content-Type-Options: nosniff and X-Frame-Options: DENY, plus Referrer-Policy no-referrer and COOP same-origin, asserted in test/security-headers.test.ts. The repository and the download site are GitHub, which sends CSP, HSTS, nosniff and X-Frame-Options deny.

#### `security_review` (MUST): **Met**

Security reviews of the design and code against the security requirements (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md) and the trust boundaries (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security.md#trust-boundaries), done by the maintainer with tools and by hand, all in November 2026: the threat model (docs/security.md), the security and bug sweep of 15 November with its findings and fixes (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/audit/security-sweep-2026-11-15.md), the hardening review of 19 November (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/2026-11-19-hardening.md), the zero-trust analysis layer by layer (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/zero-trust.md) and the red team of the public API, 127 attacks (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/redteam-api.md). Stated plainly: no outside firm has audited the project.

#### `hardening` (MUST): **Met**

https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/security/requirements.md#hardening: a strict CSP on every hosted page (default-src 'none', scripts by hash or nonce, never 'unsafe-inline', frame-ancestors 'none'), HSTS, X-Frame-Options DENY, nosniff, no-referrer, no-store, COOP same-origin and a narrow permissions policy, asserted in test/security-headers.test.ts; rate and size limits on every public endpoint; TypeScript strict as type-level hardening; the signed terms' hash checked before any outside call; timeouts and idempotency keys on every external call; least-privilege CI with Actions pinned by SHA and a hardened runner.

### Analysis (2 Met, 0 Unmet, 0 N/A)

#### `dynamic_analysis` (MUST): **Met**

Property-based fuzzing with fast-check (FLOSS) of the parsers, the signed-terms hash, the proof-bundle and receipt verifiers, the webhook signature checks and both MCP servers: the full set (17 properties, 315,305 runs, 0 failed on 19 November 2026, https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/fuzzing.md) runs before every release (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/releasing.md#making-a-release, step 4), and every property runs at a low count, with the property-based tests, in CI on every pull request (test/fuzz.test.ts, test/property-*.test.ts). Also dynamic: the red team of the public API on a local server and the browser checks in Chromium, Firefox and WebKit.

#### `dynamic_analysis_enable_assertions` (SHOULD): **Met**

The product's run-time checks are always on, in production as under test: 1,476 explicit throw statements in the product code (src/, cloud/src/, worker/src/, without the CLI entry points), zod schemas for the inputs from outside in 51 files, and invariant checks in the money and approval code (the signed terms' hash recomputed before any payment, integer cents, payee allowlists). Fuzzing and the tests run with them: a violated check fails the property or the test (https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/evidence/fuzzing.md).
