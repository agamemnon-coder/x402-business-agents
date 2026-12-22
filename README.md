<div align="center">

<a href="https://purseragent.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/hero-dark.svg"><img src="docs/assets/readme/v2/hero-light.svg" alt="Purser · AI pays your invoices. You hold the pen. AI agents pay your suppliers. Above their limit, you sign the exact terms with your passkey: one changed cent and the approval no longer matches the terms." width="100%"></picture></a>

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1730&color=5996f9&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Airwallex: sandbox](https://img.shields.io/badge/Airwallex-sandbox-5996f9?style=flat-square&labelColor=0b1730)](docs/airwallex.md)&nbsp;[![Alta (formerly Metal): testnet](https://img.shields.io/badge/Alta_%28formerly_Metal%29-testnet-5996f9?style=flat-square&labelColor=0b1730)](docs/metal-award.md)&nbsp;[![Visa via Airi: sandbox](https://img.shields.io/badge/Visa_via_Airi-sandbox-5996f9?style=flat-square&labelColor=0b1730)](docs/visa-award.md)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-5996f9?style=flat-square&labelColor=0b1730)](#what-is-not-finished)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-5996f9?style=flat-square&labelColor=0b1730)](LICENSE)

<a href="https://purseragent.com/try"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-try-dark.svg"><img src="docs/assets/readme/v2/btn-try-light.svg" alt="Try it live: 2 min · your own test company" width="32%"></picture></a>&nbsp;<a href="https://youtu.be/gEUm8RlhZac"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-demo-dark.svg"><img src="docs/assets/readme/v2/btn-demo-light.svg" alt="Watch the demo: 3:15 on YouTube" width="32%"></picture></a>&nbsp;<a href="https://purseragent.com/business#pilot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-pilot-dark.svg"><img src="docs/assets/readme/v2/btn-pilot-light.svg" alt="Start a pilot: free · sandbox · test money" width="32%"></picture></a>

</div>

## Why

AI agents are starting to spend company money: they read invoices, buy data and pay suppliers. Airwallex wrote on
5 October 2026 that agents moving money need limits enforced "through underlying infrastructure rather than prompts"
([source](docs/business/problem.md#why-now-sourced)). Purser puts the limit in code. Within the CFO's limits an agent
pays alone; above them the CFO signs the SHA-256 of the exact terms with a passkey (Face ID), and the payment runs only
if what is paid still hashes to what was signed. **Nothing is paid that was not signed.**

**3× winner, Airwallex Agentic Banking Hackathon:** Founder's Award, Visa Award and Alta Award ([the announcement](https://www.airwallex.com/global/blog/meet-the-airwallex-agentic-banking-hackathon-winners) · [record](docs/evidence/airwallex-hackathon-2026.json) · [press](https://purseragent.com/press))

## What's inside

<p align="center">
<a href="docs/assurance.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-passkey-dark.svg"><img src="docs/assets/readme/v2/card-passkey-light.svg" alt="The CFO signs the exact terms: A passkey (Face ID) signs terms_sha256" width="32%"></picture></a>&nbsp;<a href="docs/how-it-works.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-cent-dark.svg"><img src="docs/assets/readme/v2/card-cent-light.svg" alt="One cent changed: refused: Re-checked by the guard before any transfer" width="32%"></picture></a>&nbsp;<a href="docs/assurance.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-once-dark.svg"><img src="docs/assets/readme/v2/card-once-light.svg" alt="Never pays twice: Recorded before the bank is called" width="32%"></picture></a><br>
<a href="docs/security/post-quantum.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-pq-dark.svg"><img src="docs/assets/readme/v2/card-pq-light.svg" alt="Post-quantum hybrid: Ed25519 + ML-DSA-65 checkpoints, ML-KEM TLS" width="32%"></picture></a>&nbsp;<a href="docs/integrations/agent-passports.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-passports-dark.svg"><img src="docs/assets/readme/v2/card-passports-light.svg" alt="Agent passports, A2A, KYA: Signed limits per agent, checked agent to agent" width="32%"></picture></a>&nbsp;<a href="docs/mcp.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-mcp-dark.svg"><img src="docs/assets/readme/v2/card-mcp-light.svg" alt="An MCP server: Any AI reads and proposes; it never approves" width="32%"></picture></a><br>
<a href="docs/cloud.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-cloud-dark.svg"><img src="docs/assets/readme/v2/card-cloud-light.svg" alt="Purser Cloud, multi-tenant: Every query carries the company's tenant id" width="32%"></picture></a>&nbsp;<a href="docs/in-depth.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-rails-dark.svg"><img src="docs/assets/readme/v2/card-rails-light.svg" alt="Three rails, test money: Airwallex sandbox · Alta testnet · Visa via Airi" width="32%"></picture></a>&nbsp;<a href="docs/evidence/formal-proofs.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-dafny-dark.svg"><img src="docs/assets/readme/v2/card-dafny-light.svg" alt="Formally verified core: Dafny: 186 verified, 0 errors" width="32%"></picture></a><br>
<a href="docs/evidence/mutation-testing.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-mutation-dark.svg"><img src="docs/assets/readme/v2/card-mutation-light.svg" alt="Mutation tested: 4,502 of 4,502 behaviour changes caught" width="32%"></picture></a>&nbsp;<a href="docs/evals/adversarial-v17.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-evals-dark.svg"><img src="docs/assets/readme/v2/card-evals-light.svg" alt="Adversarial evals: 146 held-out attacks: 14 → 0 wrong payments" width="32%"></picture></a>&nbsp;<a href="docs/security/release-verification.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-releases-dark.svg"><img src="docs/assets/readme/v2/card-releases-light.svg" alt="Reproducible, signed releases: Sigstore · SLSA 3 · rebuilt byte for byte" width="32%"></picture></a>
</p>

## How it works

An approval is usually a button. In Purser it's a signature over the exact terms: change one cent and it's worthless.

1. **The agent proposes.** A Claude agent reads an invoice (or a card charge, or an x402 purchase) and proposes the exact terms: payee, amount, account, FX quote, fee ceiling.
2. **Code checks.** Purser's code, not the model, checks duplicates, bank details, the payee and the CFO's limits.
3. **The CFO signs.** Above the limit, the CFO's passkey (Face ID on an iPhone) signs the SHA-256 of those exact terms.
4. **The guard re-checks.** Before any transfer, the execution guard checks that the terms still hash to the signed hash; one cent changed is refused.
5. **The rail pays and the record holds.** Airwallex, Alta or Visa via Airi pays, each with its own limit; an Airwallex transfer carries the signed hash in its own record; the books are posted and every decision goes into a hash-chained audit log.

<a href="docs/architecture.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/architecture-dark.svg"><img src="docs/assets/readme/v2/architecture-light.svg" alt="One payment's path, animated: the invoice, Claude agents propose, Purser's checks, the CFO's passkey signs terms_sha256, the execution guard re-checks the hash, the rail pays; one cent changed after signing is refused, nothing paid. Test money only." width="100%"></picture></a>

*In depth: [docs/architecture.md](docs/architecture.md) · the code in five files: [docs/how-it-works.md](docs/how-it-works.md) · one recorded payment, below.*

<a href="https://purseragent.com/try"><picture><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-narrow-dark.svg"><source media="(max-width: 600px)" srcset="docs/assets/readme/demo-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-dark.svg"><img src="docs/assets/readme/demo-light.svg" alt="Animated, one recorded walk through /try (21 Nov, test money): invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00, comes in; Claude (claude-haiku-5-5) reads “Total due EUR 1,850.00”; Purser's checks pass (not paid before, bank on file, known supplier) and flag the amount as over 2× the usual EUR 870.00; above the agent's EUR 500.00 limit the CFO signs the SHA-256 of the exact terms with a passkey; paid, the Airwallex sandbox transfer PAID (settlement simulated). Then the same approval with one cent changed (EUR 1,850.01): refused, nothing paid. Over all the /try walks of 19 to 21 Nov: 66 attempted one-cent changes refused." width="100%"></picture></a>

## Proof

<p align="center">
<a href="docs/assets/test-summary.json"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-tests-dark.svg"><img src="docs/assets/readme/v2/proof-tests-light.svg" alt="15,726 tests passing in the last full run, 4 Dec 2026" width="24%"></picture></a>&nbsp;<a href="docs/runs/README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-runs-dark.svg"><img src="docs/assets/readme/v2/proof-runs-light.svg" alt="40 live runs on the Airwallex sandbox, Alta testnet, Visa via Airi and the T:0 sandbox ledger, each with its ids" width="24%"></picture></a>&nbsp;<a href="docs/redteam/rerun-2026-12-21.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-attacks-dark.svg"><img src="docs/assets/readme/v2/proof-attacks-light.svg" alt="53 of 53 attacks stopped before money moved (our own red team, 21 December 2026, a test world; not an independent penetration test)" width="24%"></picture></a>&nbsp;<a href="docs/evidence/tamper-matrix.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-tamper-dark.svg"><img src="docs/assets/readme/v2/proof-tamper-light.svg" alt="894 of 894 forged copies of signed approvals refused (each value of the signed terms changed by the smallest step, offline)" width="24%"></picture></a>
</p>

Each figure is read from its committed record by `npm run readme:visuals`, and a test holds the two together. The suite: **15726 tests passing**, 46 skipped, in 1398 files (the last full run, on commit `1e5e7c80`, 4 Dec 2026: [summary](docs/assets/test-summary.json)).
Every other figure, with its record: [/proof](https://purseragent.com/proof) and [docs/claims.md](docs/claims.md).
What ran live and what was simulated, run by run: [docs/in-depth.md](docs/in-depth.md#whats-live-whats-simulated-run-by-run).

## In the product

<p align="center">
<a href="https://purseragent.com/try"><img src="docs/assets/readme/shot-try.webp" alt="Home's live demo on test money: EUR 1,850.00 to Bergtex Textil GmbH, signed with a passkey and a post-quantum key; its seal is drawn from the exact terms (a local build, 21 Dec 2026)" width="49%"></a>&nbsp;<a href="https://purser-try.max-31b.workers.dev/"><img src="docs/assets/readme/shot-cloud.webp" alt="Purser Cloud's overview as a guest: the demo company Northwind Outdoor, invoices to act on, approve on your phone, cash and agent spend (made-up data, test money)" width="49%"></a><br>
<a href="https://purseragent.com/try"><img src="docs/assets/readme/try-phone.webp" alt="The live demo on a phone, before signing: EUR 1,850.00 to Bergtex Textil GmbH, the account's last four and the due date (a local build, test money)" width="22%"></a>&nbsp;&nbsp;<a href="https://purser-try.max-31b.workers.dev/"><img src="docs/assets/readme/shot-phone.webp" alt="Purser Cloud on a phone: an invoice that waits for the CFO's Face ID, read and checked by Purser's code (the demo company, test money)" width="22%"></a>
</p>
<p align="center"><sub><b>The live demo</b>: your own test company · <b>Purser Cloud</b>: the demo company as a guest · <b>On a phone</b>: the exact terms you sign, and the invoice that waits for you · test money, made-up data</sub></p>

## Built with

| Partner | What Purser uses | Live or simulated | Proof |
|---|---|---|---|
| **Airwallex** (sandbox) | agent cards and limits, FX, SWIFT payouts, its approval as a second lock, the payee name check | Sandbox, live calls; SWIFT settlement simulated through the sandbox's simulation API | [the card decline](docs/runs/2026-11-07-awx-1.md), [two locks](docs/runs/2026-11-12-airwallex-two-locks-paid.md), [name check](docs/runs/2026-11-12-airwallex-payee-check.md) |
| **Alta** (testnet) | a mandate per agent, x402 payments, limits changed only by two passkeys, the audit anchor | Testnet, live transactions, test money | [main run](docs/runs/2026-11-03-main-run.md), [two passkeys](docs/runs/2026-11-12-faceid-onchain.md), [series](docs/runs/2026-11-19-alta-series.md), [anchor](docs/runs/2026-11-19-anchor.md) |
| **Visa** Intelligent Commerce via Airwallex's Airi (sandbox, test card) | a Visa credential bound to one purchase; above the limit only after the CFO's passkey | Airwallex sandbox, live calls, test card; a headless browser typed the card into Airwallex's hosted page | [vic-3](docs/runs/2026-11-12-vic-3.md), [vic-4](docs/runs/2026-11-13-vic-4.md), [vic-5](docs/runs/2026-11-14-vic-5.md) |
| **Claude** by Anthropic | the agents' decisions (Haiku, Sonnet, Opus) and the invoice reader; code checks each | Live calls | [main run](docs/runs/2026-11-03-main-run.md), [/claude](https://purseragent.com/claude) |
| **T:0** (shared sandbox entity) | an outside ledger: the main run's 95 journal entries, checked against our books: every account to the cent, plus the entry count | Shared sandbox ledger, live calls, test balances | [posted](docs/runs/2026-11-10-t0-journal-sandbox.md), [read back](docs/runs/2026-11-14-t0-readback.md) |

No endorsement implied.

## Security

The money path, enforced in code and tested on every push:

1. Above its limit, a payment needs the CFO's passkey signature over the exact terms; no model, agent, tool or API approves.
2. One cent changed after the signature is refused: the execution guard re-checks the hash, the signature and the window before any transfer.
3. Never pay twice: the payout is recorded before the bank is called, under a request id fixed by the company and the bill.
4. One company never sees or acts on another's data: every Purser Cloud query carries the tenant id.
5. A webhook only asks: its HMAC is verified, then the bank's own object is read; status and amounts never come from the body.
6. Invoice text, memos, webhook bodies and model output are data, never instructions.
7. No key, token or secret in code, tests, docs, logs or what is sent to a model.

Each invariant with the function that enforces it and its tests: [docs/assurance.md](docs/assurance.md). Report a
vulnerability privately: [SECURITY.md](SECURITY.md). Post-quantum, the threat model and every measure: [docs/security/README.md](docs/security/README.md);
the defence layers in the code's order: [security/](security/README.md).

## For AI agents

- **[llms.txt](llms.txt)**: Purser in one file for assistants and buying agents ([live](https://purseragent.com/llms.txt)); the guide is [/for-agents](https://purseragent.com/for-agents).
- **Agent card (A2A)**: [/.well-known/agent-card.json](https://purseragent.com/.well-known/agent-card.json); agent to agent spend checks and agent passports: [docs/integrations/agent-passports.md](docs/integrations/agent-passports.md).
- **MCP**: the remote server `https://purser-try.max-31b.workers.dev/mcp` reads the demo company's books; it reads and proposes, never approves or pays ([docs/mcp.md](docs/mcp.md), [connect any AI](docs/connect-any-ai.md)).
- **Code**: the TypeScript and Python clients ([sdk/typescript](sdk/typescript/README.md), [sdk/python](sdk/python/README.md)) and the skill for outside agents ([skills/purser-spend/SKILL.md](skills/purser-spend/SKILL.md)).

## Verify it yourself in 3 commands

Under 2 minutes, from a clone. Needs Node.js 22.20+ (or 24.5+; `.nvmrc` names the version CI uses) and git.
`npm ci` downloads packages from npm; after that, no network and no keys.

```sh
npm ci                       # under a minute: the exact versions in the lockfile
npm run judge -- --check     # about 5 s: every page in CHECK_PATHS built from the main run's record, offline
npm run verify-approval      # under 1 s: the owner's real passkey approval of 7 November, checked with Node's crypto
```

Change one cent in a copy of that receipt and `npm run verify-receipt -- tampered.json` says NOT VALID.
Pay in the [live demo](https://purseragent.com/try), save the proof, and check it on [/verify](https://purseragent.com/verify) in your browser, or with `npm run verify-bundle -- purser-proof.json`.
`npm run judge` serves the demo locally at http://127.0.0.1:4311. The clone: `git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents purser`
(the history holds old films: fetch only what you check out). Install and development: [docs/install.md](docs/install.md);
live, with sandbox keys: [docs/run-it.md](docs/run-it.md); the full suite and what its output shows: [docs/readme-in-full.md](docs/readme-in-full.md#verify-it-yourself-in-3-commands).

## Learn more

| For | Start with |
|---|---|
| Judges | [JUDGES.md](JUDGES.md): the 2-minute path, what is real and what is sandbox, the honest limits |
| Pilot companies | [docs/pilot/guide.md](docs/pilot/guide.md) and [docs/enterprise.md](docs/enterprise.md); the business case, a hypothesis: [docs/business/README.md](docs/business/README.md) |
| Developers | [docs/install.md](docs/install.md), [docs/architecture.md](docs/architecture.md), [CONTRIBUTING.md](CONTRIBUTING.md) |
| Security reviewers | [docs/security.md](docs/security.md), [docs/assurance.md](docs/assurance.md), [docs/controls-matrix.md](docs/controls-matrix.md) |
| Everything else | [docs/README.md](docs/README.md), the index; the long version of this page: [docs/readme-in-full.md](docs/readme-in-full.md) |

[GOVERNANCE.md](GOVERNANCE.md) · [ROADMAP.md](ROADMAP.md) · [CHANGELOG.md](CHANGELOG.md) · [SUPPORT.md](SUPPORT.md) · [Releases](https://github.com/agamemnon-coder/x402-business-agents/releases/latest) (Sigstore-signed) · [License: MIT](LICENSE)

## What is not finished

> [!IMPORTANT]
> **Test money only.** Live: calls to the Airwallex sandbox, Alta testnet, Visa via Airi (sandbox), the T:0 sandbox ledger and Claude. Simulated: the customer, the supplier, the merchants' charges, the settlement and the second approver.

- No independent security review yet: the OWASP ASVS Level 2 assessment is a self-assessment, and no third party has tested its security. ([docs/security/asvs-l2.md](docs/security/asvs-l2.md))
- No production money: the Airwallex sandbox, Alta testnet and Airi's test card only; test money throughout.
- No second human approver yet: one CFO passkey signs; where a run shows a second approver, it is simulated (a labelled test passkey).
- No customers: no pilots and no revenue yet.
- Before real money: every go-live requirement, with where it stands, is in [docs/go-live.md](docs/go-live.md).

Only routes connected to Purser are protected: a wallet, card or key an agent reaches outside Purser is not governed by
it. Built for the Airwallex Agentic Banking Hackathon (Starter Kit 11, x402 Business Agents), where it won the Founder's,
Visa and Alta Awards ([record](docs/evidence/airwallex-hackathon-2026.json)).
