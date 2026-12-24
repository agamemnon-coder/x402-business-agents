<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Governance

**Who decides in Purser, how a change and a release get in, and how the project goes on without its one maintainer.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![OpenSSF Best Practices](https://img.shields.io/badge/openssf_best_practices-silver-46596a?style=flat-square&labelColor=0b1c2c)](https://www.bestpractices.dev/projects/16923)&nbsp;[![Maintainers: 1](https://img.shields.io/badge/maintainers-1-46596a?style=flat-square&labelColor=0b1c2c)](#the-model-a-single-maintainer)&nbsp;[![Second maintainer: vacant](https://img.shields.io/badge/second_maintainer-vacant-46596a?style=flat-square&labelColor=0b1c2c)](#how-a-second-maintainer-joins)&nbsp;[![Sign-off: DCO 1.1, advisory](https://img.shields.io/badge/sign--off-DCO_1.1%2C_advisory-46596a?style=flat-square&labelColor=0b1c2c)](#legal-the-developer-certificate-of-origin)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-007f78?style=flat-square&labelColor=0b1c2c)](LICENSE)

[The model](#the-model-a-single-maintainer) · [Roles](#roles-and-responsibilities) · [Changes](#how-a-change-is-proposed-reviewed-and-merged) · [Releases](#how-a-release-is-made) · [Continuity](#continuity-if-the-maintainer-is-gone) · [DCO](#legal-the-developer-certificate-of-origin)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/governance-dark.svg"><img src="docs/assets/pages/governance-light.svg" alt="How a change gets into main: propose, the required checks in CI, the maintainer's review, merge; and a release, a second maintainer and continuity if the maintainer is gone (animated)" width="100%"></picture>

> [!NOTE]
> **One maintainer today.** Every final decision, merge and release is the maintainer's. AI coding assistants draft in
> branches and never merge or change a setting; during a run, a short-lived GitHub token and the Anthropic API key are
> in their job ([docs/ai-engineering.md](docs/ai-engineering.md)). The bus factor is 1; this page says where that falls
> short.
> Written 19 November 2026; the conduct role added 30 November 2026.

## The model: a single maintainer

Purser (`agamemnon-coder/x402-business-agents`) has one maintainer, the repository owner,
**[@agamemnon-coder](https://github.com/agamemnon-coder)** (Max in the docs and run records).

- **Anyone** may propose, review, argue and fork: the code is MIT ([LICENSE](LICENSE)).
- **Only the maintainer** merges, releases and changes the repository's settings, and makes the final decision.
- **AI coding assistants** (Claude, in Claude Code sessions the maintainer starts) draft much of the code. Their commits
  carry a `Co-Authored-By` line; they reach `main` only through a pull request the maintainer merges. The maintainer
  answers for every merged change, whoever drafted it.

## Roles and responsibilities

| Role | Held by | What the role does |
|---|---|---|
| **Maintainer** | @agamemnon-coder (the only one) | Reviews and merges every pull request ([CODEOWNERS](.github/CODEOWNERS)); keeps [CONTRIBUTING.md](CONTRIBUTING.md); triages issues; decides proposals and records architecture decisions ([docs/decisions.md](docs/decisions.md), [docs/adr/](docs/adr/README.md)); merges or closes Dependabot's pull requests; owns the settings, the Actions secrets and the Cloudflare account that serves the test preview; runs the live sandbox and testnet runs ([docs/runbook.md](docs/runbook.md)); rotates a leaked key. |
| **Security response** | the maintainer | Receives private reports ([SECURITY.md](SECURITY.md)), answers within 3 working days, fixes, publishes the advisory, credits the reporter. |
| **Conduct moderator** | the maintainer | Receives code of conduct reports in private, acknowledges them within 3 working days, decides and hears appeals ([CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md#how-a-report-is-handled)). No second moderator yet. |
| **Release manager** | the maintainer | Cuts versions as [docs/releasing.md](docs/releasing.md) says: SemVer from `v1.2.0`, a signed tag, attested artefacts, release notes. |
| **Contributor** | anyone | Opens issues and pull requests that follow [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md): checks green, tests with the change, commits signed off. |
| **AI coding assistant** | Claude sessions the maintainer starts, and `@claude` in issues and pull requests | Drafts code, tests and docs in a branch on the maintainer's instructions; never merges or changes a setting. It keeps no key: during a run, a short-lived GitHub token and the Anthropic API key are in its job, and gone when the run ends ([docs/ai-engineering.md](docs/ai-engineering.md)). |
| **Second maintainer** | vacant | Once filled: reviews and merges, shares triage, security response and conduct moderation, holds the continuity access below ([how to get there](#how-a-second-maintainer-joins)). |

[.github/CODEOWNERS](.github/CODEOWNERS) (20 November 2026) names the code owner of the money-moving, approval and
passkey, security, cryptography, deployment and migration paths: today the one maintainer for all of them. A change
to any of them gets a second human review only once a second maintainer joins.

## How a change is proposed, reviewed and merged

```mermaid
flowchart LR
  P["1 · Propose<br/>an issue, or a pull request<br/>with the template"] --> C{"2 · Check<br/>CI: types, lint, tests,<br/>browser checks, npm audit,<br/>Semgrep, gitleaks"}
  C -- "red" --> P
  C -- "green" --> R{"3 · Review<br/>the maintainer, against<br/>CONTRIBUTING.md's rules"}
  R -- "changes asked" --> P
  R -- "approved" --> M["4 · Merge<br/>squash or merge commit;<br/>the changelog generated"]
  S["A security problem"] -.->|"never a public issue"| SEC["SECURITY.md<br/>private report"]
```

| Step | What happens |
|---|---|
| **1 · Propose** | A bug or an idea is an issue (the [templates](.github/ISSUE_TEMPLATE/)); a change is a pull request with the [template](.github/pull_request_template.md). A larger change (a new money flow, a new partner, a change to the approval rules) starts as an issue, so the design is agreed first. A security problem goes to [SECURITY.md](SECURITY.md), never to a public issue. |
| **2 · Check** | CI ([ci.yml](.github/workflows/ci.yml)) runs on every pull request. Since 19 November 2026 the ruleset on `main` (*main protection*, no bypass) refuses deletion and force pushes, takes changes only through a pull request, and requires 14 checks: `test`, `judge`, `firefox`, `webkit`, `security`, `secrets`, `formal`, `formal-dafny`, `reuse`, `sign-off`, `threat-model`, `Dependency review`, `change-ticket` and `verify-windows` (read from GitHub's API on 11 December 2026: [github-settings.json](docs/evidence/github-settings.json); [owner-actions.md](docs/security/owner-actions.md#3-a-ruleset-on-main-done-19-november)). It asks for no approving review while there is one maintainer. |
| **3 · Review** | The maintainer is to read each pull request against [CONTRIBUTING.md](CONTRIBUTING.md#code-review); GitHub keeps no record of that reading, because an author cannot approve their own pull request. What to look for: nothing claimed that did not run, no secrets, no real money, tests for new behaviour, nothing that lets a model approve or weakens the passkey signature over the exact terms. The maintainer's own pull requests (and the assistants') get no second human review yet; CI is the second check. |
| **4 · Merge** | The maintainer merges (squash or merge commit). The changelog is generated from the merged pull requests (`npm run changelog`). |
| **Disagreement** | Argued in public, in the issue or pull request; the maintainer decides and says why. An architecture decision is written down with its reason and its cost if wrong ([docs/decisions.md](docs/decisions.md)). |

## How a release is made

```mermaid
flowchart LR
  V["Version in package.json<br/>and server.json<br/>SemVer from v1.2.0"] --> N["Release notes<br/>docs/releases/"]
  N --> T["A signed tag<br/>pushed to GitHub"]
  T --> W["release.yml<br/>source tarball, SBOM,<br/>SHA256SUMS"]
  W --> A["Attested through<br/>Sigstore"]
  A --> CHK["Anyone verifies it<br/>docs/security/README.md"]
```

The steps are in [docs/releasing.md](docs/releasing.md); [release.yml](.github/workflows/release.yml) builds the
artefacts. How anyone verifies a release: [docs/security/README.md](docs/security/README.md#verify-a-release).

## How a second maintainer joins

```mermaid
flowchart LR
  W["1 · A record of work<br/>non-trivial pull requests<br/>over at least a month"] --> ASK["2 · The maintainer asks<br/>in a public issue;<br/>the person accepts there"]
  ASK --> ACC["3 · Access<br/>2FA, the Maintain role,<br/>CODEOWNERS, continuity plan"]
  ACC --> RULES["4 · Then the rules change<br/>a code owner's review<br/>required on main"]
```

The project wants a second maintainer, and a second conduct moderator with it.

1. **A record of work here:** several non-trivial pull requests merged over at least a month, and reviews or triage
   that show they know the money rules ([docs/security.md](docs/security.md), [docs/assurance.md](docs/assurance.md)).
2. **The maintainer asks** in a public issue; the person accepts there and agrees to this page,
   [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [code of conduct](CODE_OF_CONDUCT.md).
3. **Access:** two-factor authentication; the *Maintain* role; a line in [CODEOWNERS](.github/CODEOWNERS); a place in
   the continuity plan. Live keys stay with whoever runs the live runs: reviewing, merging and releasing need none.
4. **Then the rules change:** the ruleset on `main` requires one approving review from a code owner other than the
   author ([owner-actions.md](docs/security/owner-actions.md#3-a-ruleset-on-main-done-19-november)), this page lists both
   names, and the OpenSSF answer on the bus factor is updated.

A maintainer who stops says so in an issue; the other removes their access within a week. A maintainer who breaks the
code of conduct or the money rules loses the role by the other maintainer's decision, stated in public.

## Continuity: if the maintainer is gone

```mermaid
flowchart LR
  G["The maintainer is gone:<br/>dies, is incapacitated<br/>or stops"] --> SN["The sealed note<br/>a password manager's emergency access,<br/>with a waiting period the owner can deny"]
  SN --> GH["The GitHub account's<br/>recovery codes"]
  SN --> CF["The Cloudflare account<br/>that serves the test preview"]
  SN --> LS["The written statement:<br/>the right to continue"]
  GH & CF & LS --> ON["The project can go on<br/>within a week:<br/>issues, merges, releases"]
  K["Keys for live runs"] -.->|"not handed over: new<br/>sandbox and testnet keys"| ON
```

The project must be able to go on (issues, merges, releases) within a week if its maintainer dies, is incapacitated or
stops. With one maintainer, that rests on this plan, in place since 19 November 2026, as the owner reports:

| What someone else needs | How it reaches them | Status |
|---|---|---|
| The repository itself | Through the sealed note below: the GitHub account's recovery codes reach a trusted person. GitHub's *successor* setting (Settings → Account → **Successor settings**) is a further option, not set. Anyone can also fork the code under the MIT licence. | In place since 19 November 2026 (sealed note) |
| Merge and release rights within a week | A sealed recovery note in a password manager's emergency access (or a lockbox with a trusted person) holding the GitHub account's recovery codes, with a waiting period the owner can deny while able | In place since 19 November 2026: a password manager's emergency access, with a waiting period |
| The hosted test preview | The Cloudflare account that serves the Workers (`*.max-31b.workers.dev`), in the same sealed note. The site is a test preview with test money only; losing it stops no user's payments. | In place since 19 November 2026 (same note) |
| The legal right to continue | A short written statement (in the will, or a signed letter with the sealed note) that the successor may run the project, its name and its accounts | In place since 19 November 2026 (with the sealed note) |
| Keys for live runs | Not needed to continue: every live run uses the Airwallex sandbox and Alta testnet, and a successor creates new sandbox and testnet keys of their own ([docs/runbook.md](docs/runbook.md)). The private keys repository is not passed on. | Nothing to hand over |

Once a second maintainer joins, they hold merge and release rights directly and this plan becomes the fallback. The
owner's steps, click by click: [docs/security/openssf-silver.md](docs/security/openssf-silver.md).

## Legal: the Developer Certificate of Origin

Every contributor signs off each commit with the [Developer Certificate of Origin 1.1](https://developercertificate.org/)
(`git commit -s`), stating they may contribute it under the project's licence
([CONTRIBUTING.md](CONTRIBUTING.md#sign-off-developer-certificate-of-origin) says how).

| | |
|---|---|
| **The check** | [dco.yml](.github/workflows/dco.yml) lists every commit of a pull request without a matching sign-off. The ruleset on `main` requires it to run (`sign-off`). |
| **Today: advisory** | It warns and never fails (`BLOCKING: "false"`): the history before 19 November has no sign-offs, and most commits since (the maintainer's own, and those drafted with AI assistants) carry none; a failing check would hold every pull request while the only contributor is the maintainer. |
| **When it blocks** | `BLOCKING: "true"` once a contributor other than the maintainer opens pull requests. |

## Governing the product: AI, money and compliance

This page governs the project. Who may approve a payment, change a limit or stop the agents, and with which signature,
is [docs/governance.md](docs/governance.md#who-can-change-what-and-with-which-signature). The maintainer is also the AI
system owner and the incident lead, and keeps these documents, each with a version and a review date
([docs/compliance/README.md](docs/compliance/README.md)):

| Document | What it governs | Review by |
|---|---|---|
| [AI policy](docs/compliance/ai-policy.md) | No model output moves money; roles, human oversight, acceptable use of Claude agents | 26 May 2027 |
| [AI impact assessment](docs/compliance/ai-impact-assessment.md) | Risks per agent and feature, scored, mitigated, with a register of owners | 26 May 2027 |
| [Incident response](docs/compliance/incident-response.md) | Severity classes from audit events, the runbook, who is told | 26 May 2027 |
| [Third-party register](docs/compliance/third-parties.md) and [exit plans](docs/compliance/exit-plans.md) | Every outside service the code calls, and how to leave it | 26 May 2027 |

With one maintainer, each has one author and no second reviewer: the same shortfall as the code's
([controls.md](docs/compliance/controls.md)).

## Changing this document

A pull request like any other, merged by the maintainer; once there are two maintainers, both must approve it.
