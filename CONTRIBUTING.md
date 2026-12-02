<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Contributing

**How to make a change to Purser that gets merged: run it, find your way, keep the rules, bring the tests, sign off.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![dco](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/dco.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/dco.yml)&nbsp;[![Tests: from docs/assets/test-summary.json](https://img.shields.io/badge/tests%2C%20last%20full%20run-10239%20passing-15803d?style=flat-square&labelColor=0b1730)](docs/assets/test-summary.json)&nbsp;[![Coverage: from docs/badges/coverage.json](https://img.shields.io/badge/coverage%2C%20run%20on%207d42f9209-95.1%25%20statements%20%C2%B7%2086.0%25%20branches-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/coverage.md)&nbsp;[![REUSE 3.3: compliant](https://img.shields.io/badge/REUSE_3.3-compliant-2563eb?style=flat-square&labelColor=0b1730)](REUSE.toml)&nbsp;[![Code of conduct: Contributor Covenant 3.0](https://img.shields.io/badge/code_of_conduct-Contributor_Covenant_3.0-2563eb?style=flat-square&labelColor=0b1730)](CODE_OF_CONDUCT.md)&nbsp;[![Sign-off: DCO 1.1, advisory](https://img.shields.io/badge/sign--off-DCO_1.1%2C_advisory-475569?style=flat-square&labelColor=0b1730)](#sign-off-developer-certificate-of-origin)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb?style=flat-square&labelColor=0b1730)](LICENSE)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-d97706?style=flat-square&labelColor=0b1730)](#the-rules-this-repository-keeps)

[First 5 minutes](#your-first-five-minutes) · [Where the code lives](#where-the-code-lives) · [Before you open a PR](#before-you-open-a-pull-request) · [The rules](#the-rules-this-repository-keeps) · [Style](#coding-style) · [Tests](#tests-come-with-the-change) · [Sign-off](#sign-off-developer-certificate-of-origin) · [Review](#code-review) · [First tasks](#small-tasks-for-a-first-contribution)

</div>

Purser is a hackathon project (Airwallex Agentic Banking Hackathon, Starter Kit 11) on test money only: the Airwallex
sandbox and Alta (formerly Metal) testnet. Issues and pull requests are welcome. Everyone who takes part follows the
[code of conduct](CODE_OF_CONDUCT.md); security reports go to [SECURITY.md](SECURITY.md), never to a public issue.

## Your first five minutes

| Minute | Do | You get |
|---|---|---|
| 1 | `git clone` the repository, then `npm ci` | the lockfile's exact versions; Node.js 22.13 or newer ([docs/install.md](docs/install.md)) |
| 2 | `npm run judge` | the recorded demo, the simulated month and the hands-on /try at http://127.0.0.1:4311, no keys, test money |
| 3 | Read [the picture below](#one-payments-life) and [docs/architecture.md](docs/architecture.md) | how one payment moves, and which layer can stop it |
| 4 | `npm test` | the suite against stand-ins for Airwallex, Alta and Claude: no network, no keys |
| 5 | Pick a [first task](#small-tasks-for-a-first-contribution) | a change that `npm test` can check |

### One payment's life

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/anim/payment-life-dark.svg"><img src="docs/assets/anim/payment-life-light.svg" alt="One payment's life, from the recorded /try walk of 21 Nov 2026: invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00. Proposed: Claude reads the invoice. Checked: three checks pass in Purser's code; above the agent's EUR 500.00 limit the CFO signs. Signed: the CFO's passkey signs the SHA-256 of the exact terms. The execution guard checks that the hash sent is the hash signed. Executed: the Airwallex sandbox payout, PAID. The same signature sent with EUR 1,850.01 is refused at the execution guard: nothing paid. Test money only." width="100%"></picture>

<sub>Drawn by `npm run visuals` (scripts/docs-anim.ts) from the walk's record, [docs/runs/2026-11-21-phone-try/run-1.json](docs/runs/2026-11-21-phone-try/run-1.json). It stops moving for a reader who asks for reduced motion.</sub>

## Where the code lives

```mermaid
flowchart LR
  AG["src/agents/<br/>the agents propose"] --> PO["src/policy/<br/>Purser's checks in code"]
  PO --> TE["src/lib/terms.ts<br/>the exact terms and their hash"]
  TE --> PK["src/passkey/, src/approve/<br/>the CFO's passkey signs"]
  PK --> HF["src/policy/hashFirst.ts,<br/>beginExecution<br/>the execution guard"]
  HF --> EX["src/executors/<br/>the only code that moves money"]
  EX --> RL["src/airwallex/, src/metal/<br/>the rails, sandbox and testnet"]
  EX --> AU["src/audit/, src/anchor/<br/>hash-chained log, anchored"]
  CL["cloud/<br/>Purser Cloud Worker"] -.-> PO
  WK["worker/<br/>the site and the relay"] -.-> PK
  TS["test/, test/fakes/<br/>stand-ins, no network"] -.-> EX
```

A change to `src/policy/`, `src/lib/terms.ts`, `src/passkey/` or `src/executors/` touches the money rules: it gets a
test of the refusal as well as the success ([Tests come with the change](#tests-come-with-the-change)). The full map is
[docs/architecture.md](docs/architecture.md#code-map).

## Before you open a pull request

```mermaid
flowchart LR
  B["Your branch"] --> L["Run the checks locally<br/>typecheck, lint, npm test,<br/>judge --check"]
  L --> PR["Open a pull request<br/>the template filled in,<br/>every commit signed off"]
  PR --> CI{"CI<br/>types, lint, tests with coverage,<br/>browser checks, npm audit,<br/>Semgrep, gitleaks, REUSE"}
  CI -- "red" --> B
  CI -- "green" --> RV{"Code review<br/>behaviour, money and approval,<br/>inputs, secrets, claims"}
  RV -- "changes requested" --> B
  RV -- "approved" --> M["Merged by a maintainer"]
```

```sh
npm ci
npm run typecheck
npm run lint
npm test                    # stand-ins for Airwallex, Alta and Claude; no network, no keys
npm run judge -- --check    # every page built offline from the committed records
```

Run the tests with the API keys unset, as CI does. The browser checks (`test/browser/*.check.ts`) need Playwright's
Chromium; `BROWSER=firefox` or `BROWSER=webkit` runs them in the other engines. Changed a picture under `docs/assets/`?
`npm run visuals` redraws it from the code.

Use the pull request template (what changed, why, tests and checks run, live calls made, not done). One topic per pull
request; merge `main` into your branch rather than rebasing a shared one. The changelog is generated
(`npm run changelog`).

## The rules this repository keeps

| | Rule | What it means |
|---|---|---|
| 📎 | **Nothing claimed that did not run.** | A figure on a page or in a doc is read from a run record (`docs/runs/`, `docs/demo/`) or listed in [docs/claims.md](docs/claims.md); a test checks it. Simulated, sandbox, testnet and stand-in parts are labelled; what has not run is "next". |
| 🔑 | **No secrets.** | No key, token, password or environment value in code, tests, docs, commits or logs. gitleaks runs on every push; a false positive goes in `.gitleaksignore` with the reason. |
| 🧪 | **No real money.** | Live runs use sandboxes and testnets, within a call budget agreed before the run, each with a dated record under `docs/runs/`. |
| 🔌 | **Tests never use the network.** | Partners are faked in `test/fakes/`. |
| 🔏 | **Above the CFO's limits, the CFO's passkey signs the exact terms.** | A change that weakens that, or lets a model approve, will not be merged. |

## Coding style

TypeScript (the three Solidity contracts in `contracts/` aside). The style guide is what the tools enforce; CI fails a
pull request that breaks it.

| What | Where it is enforced |
|---|---|
| `strict` mode with `noUncheckedIndexedAccess` and `verbatimModuleSyntax` | [tsconfig.json](tsconfig.json), `npm run typecheck` |
| ESLint's and typescript-eslint's recommended rules, no `any`, no unused variables | [eslint.config.js](eslint.config.js), `npm run lint` |
| ES modules with `.js` import paths | review |
| Money as integer cents in code and a two-decimal string in terms and logs, never a float | [src/lib/money.ts](src/lib/money.ts), review |
| Every outside input (HTTP bodies, webhooks, partner answers, model output, files) parsed with zod or an equally strict parser first | [requirements.md](docs/security/requirements.md#input-validation), review |

A lint exception is rare, written at its line (`// eslint-disable-next-line <rule> -- <why>`) and reviewed like any
change. The Solidity contracts follow the [Solidity style guide](https://docs.soliditylang.org/en/latest/style-guide.html),
compiled with a pinned `solc` in the tests; no linter checks their style yet.

## Tests come with the change

The project's test policy; a pull request that does not keep it is not merged.

- **New functionality comes with tests** in `test/` (run by `npm test` and CI): what it must do and what it must refuse.
  A new money path, approval rule or partner call also tests the refusal (the wrong amount, the wrong payee, the
  changed cent).
- **A bug fix comes with a regression test** that fails before the fix, unless that is impractical (a wording or layout
  fix); the pull request then says why.
- **Tests never use the network or a key**; partners are faked in `test/fakes/`.
- **A doc test checks the fact, not the wording:** the figure against its record, the link, the honesty label in its
  section, the order of blocks; never a whole sentence or a line number
  ([test/README-docs-tests.md](test/README-docs-tests.md)).
- **Coverage does not drop:** CI holds each area (money, policy, passkey, executors, relay, clearing and the others in
  [test/coverage-areas.ts](test/coverage-areas.ts)) at 90% of lines or more; the product's figures are in
  [docs/evidence/coverage.md](docs/evidence/coverage.md).

## Sign-off (Developer Certificate of Origin)

Sign off every commit: you state that you wrote the change, or may submit it under the project's licence (MIT), as the
[Developer Certificate of Origin 1.1](https://developercertificate.org/) words it. `git commit -s` adds the line, with
your name and the commit author's e-mail address:

```text
Signed-off-by: Your Name <you@example.com>
```

To sign off commits already on your branch: `git rebase --signoff main`, then push with `--force-with-lease`. A commit
drafted with an AI assistant is signed off by the person who submits it, who answers for it as for their own.

The [dco check](.github/workflows/dco.yml) is advisory: it lists unsigned commits and never fails
([GOVERNANCE.md](GOVERNANCE.md#legal-the-developer-certificate-of-origin) says why, and when it will block).

## Code review

Every pull request is reviewed before it is merged ([GOVERNANCE.md](GOVERNANCE.md#how-a-change-is-proposed-reviewed-and-merged)).

1. **CI first.** Review starts once the checks are green; a red check is answered before anything else.
2. **Read the whole diff** in *Files changed*, with the pull request's template.
3. **Check each point**, and name the one that fails:

   | Point | Holds when |
   |---|---|
   | **Behaviour** | The change does what the pull request says and nothing else; a new path tests what it must do and refuse; a fix has a regression test. |
   | **Money and approval** | No model approves; no limit is lowered or skipped; nothing pays without the CFO's passkey over the exact terms beyond the limits; the signed hash is still checked before any outside call; amounts stay integer cents. |
   | **Inputs** | Every new outside input is parsed with zod or an equally strict parser. |
   | **Secrets and money** | No key, token or environment value anywhere; live calls only to sandboxes and testnets, within the stated budget. |
   | **Claims** | Every figure comes from a run record or a named measurement; simulated, sandbox and stand-in parts are labelled. |
   | **Dependencies** | A new dependency is needed, maintained, pinned in the lockfile and passes `npm audit`. |
   | **Style** | What the tools do not catch: names that say what a thing is, comments that say why, no dead code. |

4. **Decide:** *Approve*, or *Request changes* with each failing point named. The author answers every comment, by a
   change or a reason.
5. **Merge** (squash or merge commit), by a maintainer, once CI is green, every point holds and the commits are signed off.

While there is one maintainer, the maintainer's own pull requests are reviewed by CI and the maintainer; from 1 December
2026 a reviewer ([GOVERNANCE.md](GOVERNANCE.md#roles-and-responsibilities)) reads the ones the maintainer asks him to.
A second person's review becomes required on every change when a second maintainer joins ([GOVERNANCE.md](GOVERNANCE.md#how-a-second-maintainer-joins)).

## Small tasks for a first contribution

Issues that suit a first contribution carry the label
[`good first issue`](https://github.com/agamemnon-coder/x402-business-agents/labels/good%20first%20issue): small, with
the files named, no key or live call needed, checkable with `npm test`. Comment on the issue to take it. None is open
under that label as of 30 November 2026; these tasks are of that size:

| Task | Where to start |
|---|---|
| **Tests for an uncovered file** | [coverage.md](docs/evidence/coverage.md#the-largest-gaps-left-in-the-measured-scope) lists the largest gaps; `src/agents/treasury.ts` (the treasury agent's price-rise planning) is one. Test what it must do and refuse, with `test/fakes/`. |
| **An automated accessibility rule set** | Run axe-core on the pages the browser checks already open (`test/browser/*.check.ts`), as [accessibility.md](docs/accessibility.md) lists under "Not done yet". |
| **A linter for the Solidity contracts** | The three in `contracts/` (for example solhint with its recommended rules), run in CI. |
| **A broken link or an unclear sentence** | Fix it in a pull request of its own. |
