<div align="center">

<!-- readme:hero -->
<a href="https://purseragent.com/"><picture><source media="(prefers-reduced-motion: reduce) and (max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/hero-narrow-dark-still.svg"><source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/assets/readme/v2/hero-narrow-light-still.svg"><source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/hero-wide-dark-still.svg"><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/v2/hero-wide-light-still.svg"><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/hero-narrow-dark.svg"><source media="(max-width: 600px)" srcset="docs/assets/readme/v2/hero-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/hero-wide-dark.svg"><img src="docs/assets/readme/v2/hero-wide-light.svg" alt="Purser. AI pays your invoices. Your Face ID signs the big ones. AI agents can make mistakes. So above your limit, nothing is paid until you sign the exact amount with Face ID. Beside it, moving: a payment of €1,850.00 to Bergtex Textil GmbH waits as empty rings; you sign, and its seal is engraved, drawn from the fingerprint of the exact terms; one cent more is asked, the right half no longer fits and turns red: refused, nothing more was paid. Test money only." width="100%"></picture></a>
<!-- /readme -->

<!-- readme:buttons -->
<a href="https://purseragent.com/try"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-try-dark.svg"><img src="docs/assets/readme/v2/btn-try-light.svg" alt="Try it live: 2 minutes, your own test company" width="212"></picture></a>
<a href="https://youtu.be/gEUm8RlhZac"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-demo-dark.svg"><img src="docs/assets/readme/v2/btn-demo-light.svg" alt="Watch the demo: 3:15 on YouTube" width="212"></picture></a>
<a href="https://purseragent.com/business#pilot"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-pilot-dark.svg"><img src="docs/assets/readme/v2/btn-pilot-light.svg" alt="Start a pilot: free, in the sandbox, with test money" width="212"></picture></a>
<!-- /readme -->

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Test money only](docs/assets/badges/money-test_only-007f78.svg)](#what-is-not-finished)&nbsp;[![Releases: signed and reproducible](docs/assets/badges/releases-signed_~C2~B7_reproducible-007f78.svg)](docs/security/release-verification.md)&nbsp;[![OpenSSF Best Practices: silver](docs/assets/badges/OpenSSF_best_practices-silver-007f78.svg)](https://www.bestpractices.dev/projects/16923)&nbsp;[![License: MIT](docs/assets/badges/license-MIT-007f78.svg)](LICENSE)

</div>

## Why

AI agents now read invoices and pay suppliers, and they can make mistakes. With Purser an agent pays alone only within the
limit you set. Above it, you sign the exact amount, supplier and account with a passkey: Face ID on an iPhone.
**Change one cent after that, and nothing is paid.**

**What is unusual.** A limit in a prompt can be talked around; a limit in code cannot ([why now, with sources](docs/business/problem.md#why-now-sourced)).
So the AI only proposes, and you sign the terms themselves, not a yes button. That two different payments never share one signed text is
[checked by machine](docs/evidence/formal-proofs.md). One maintainer built it, with AI ([who decides](GOVERNANCE.md#the-model-a-single-maintainer)).

**Where to look first.** [The code in five files](docs/how-it-works.md#the-code-in-5-files) · [each promise, the function that keeps it, its tests](docs/assurance.md) · [our own attacks on it](docs/redteam/rerun-2026-12-21.md) · [what is not finished](#what-is-not-finished)

**3× winner, Airwallex Agentic Banking Hackathon:** Founder's Award, Visa Award and Alta (formerly Metal) Award ([the announcement](https://www.airwallex.com/global/blog/meet-the-airwallex-agentic-banking-hackathon-winners) · [record](docs/evidence/airwallex-hackathon-2026.json) · [press](https://purseragent.com/press))

## What sets it apart

<!-- readme:cards -->
<p align="center">
<a href="docs/how-it-works.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-sign-dark.svg"><img src="docs/assets/readme/v2/card-sign-light.svg" alt="You sign the exact terms. Not a yes button: your passkey signs their fingerprint." width="262"></picture></a>
<a href="docs/evidence/tamper-matrix.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-cent-dark.svg"><img src="docs/assets/readme/v2/card-cent-light.svg" alt="One cent more: refused. Purser checks again, right before any transfer." width="262"></picture></a>
<a href="docs/security/post-quantum.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-pq-dark.svg"><img src="docs/assets/readme/v2/card-pq-light.svg" alt="Two signatures together. Face ID and a post-quantum key, on a device that can." width="262"></picture></a><br>
<a href="docs/assurance.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-once-dark.svg"><img src="docs/assets/readme/v2/card-once-light.svg" alt="Never paid twice. Every payment is written down before the bank is called." width="262"></picture></a>
<a href="docs/architecture.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-agents-dark.svg"><img src="docs/assets/readme/v2/card-agents-light.svg" alt="Agents propose, code checks. Above your limit, no AI can approve." width="262"></picture></a>
<a href="#verify-it-yourself-in-3-commands"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/card-verify-dark.svg"><img src="docs/assets/readme/v2/card-verify-light.svg" alt="Check it yourself. On your own computer, without asking us." width="262"></picture></a>
</p>
<!-- /readme -->

## How it works

An approval is usually a button. In Purser it's a signature over the exact terms: change one cent and it's worthless.

1. **The agent proposes.** Claude reads an invoice, a card charge or an x402 purchase, and proposes the exact terms: payee, amount, account, FX quote, fee ceiling.
2. **Code checks.** Purser's code, not the model, checks duplicates, bank details, the payee and the CFO's limits.
3. **The CFO signs.** Above the limit, the CFO's passkey signs the SHA-256 of those exact terms.
4. **The guard checks again.** Before any transfer, the terms must still hash to the signed hash; one cent changed is refused.
5. **The bank pays, the record holds.** Airwallex, Alta or Visa via Airi pays, each with its own limit. The books are posted, and every decision goes into a hash-chained audit log.

<!-- readme:architecture -->
<a href="docs/architecture.md"><picture><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/architecture-narrow-dark.svg"><source media="(max-width: 600px)" srcset="docs/assets/readme/v2/architecture-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/architecture-dark.svg"><img src="docs/assets/readme/v2/architecture-light.svg" alt="One payment's path: Invoice (PDF, card charge or x402), then Claude agents (read it and propose terms), then Purser's code (limit, payee, account, duplicates), then Your passkey (signs the exact terms' SHA-256), then The guard (is it still the signed hash?), then The bank pays (Airwallex, Alta or Visa, in test); then the books, the audit log and a proof file. Within your limit the agent pays alone. One cent changed after you signed: the guard refuses it and nothing is paid. Test money only." width="100%"></picture></a>
<!-- /readme -->

One recorded payment, on test money:

<!-- readme:demo -->
<a href="https://purseragent.com/try"><picture><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-narrow-dark.svg"><source media="(max-width: 600px)" srcset="docs/assets/readme/demo-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-dark.svg"><img src="docs/assets/readme/demo-light.svg" alt="One recorded walk through /try (21 Nov, test money): invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00, comes in; Claude (claude-haiku-5-5) reads “Total due EUR 1,850.00”; Purser's checks pass (not paid before, bank on file, known supplier) and flag the amount as over 2× the usual EUR 870.00; above the agent's EUR 500.00 limit the CFO signs the SHA-256 of the exact terms with a passkey; paid, the Airwallex sandbox transfer PAID (settlement simulated). Then the same approval with one cent changed (EUR 1,850.01): refused, nothing paid. Over all the /try walks of 19 to 21 Nov: 66 attempted one-cent changes refused." width="100%"></picture></a>
<!-- /readme -->

*In depth: [docs/architecture.md](docs/architecture.md) · the code in five files: [docs/how-it-works.md](docs/how-it-works.md)*

## In the product

<!-- readme:product -->
<p align="center">
<a href="https://purseragent.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-home-signed-dark.webp"><img src="docs/assets/readme/product-home-signed-light.webp" alt="Home's example, signed: EUR 1,850.00 to Bergtex Textil GmbH, the seal is drawn from the exact terms (a local build; test money, made-up companies)" width="408"></picture></a>
<a href="https://purseragent.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-home-refused-dark.webp"><img src="docs/assets/readme/product-home-refused-light.webp" alt="Home's example with one cent changed: EUR 1,850.01, refused, nothing paid; half of the seal no longer matches (a local build; test money, made-up companies)" width="408"></picture></a><br>
<a href="https://purseragent.com/try"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-pilot-sign-dark.webp"><img src="docs/assets/readme/product-pilot-sign-light.webp" alt="The pilot on a test company: three invoices read; one signed with Face ID, one Purser would pay, one held (a local build; test money, made-up companies)" width="408"></picture></a>
<a href="https://purseragent.com/try"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-pilot-report-dark.webp"><img src="docs/assets/readme/product-pilot-report-light.webp" alt="The pilot's report: what Purser would have paid, what needed a signature and what it held (a local build; test money, made-up companies)" width="408"></picture></a><br>
<a href="https://purser-try.max-31b.workers.dev/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-cloud-home-dark.webp"><img src="docs/assets/readme/product-cloud-home-light.webp" alt="Purser Cloud's Home: four payments wait for a signature, seven are held, each with its reason (a local build; test money, made-up companies)" width="408"></picture></a>
<a href="https://purser-try.max-31b.workers.dev/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-cloud-payment-dark.webp"><img src="docs/assets/readme/product-cloud-payment-light.webp" alt="One payment in Purser Cloud: its payment note with the seal, signed with a passkey, and what happened, step by step (a local build; test money, made-up companies)" width="408"></picture></a>
</p>
<!-- /readme -->
<p align="center"><sub>A local build, 22 December 2026: test money, made-up companies, a virtual test passkey.</sub></p>

## Proof

<!-- readme:proof -->
<p align="center">
<a href="docs/assets/test-summary.json"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-tests-dark.svg"><img src="docs/assets/readme/v2/proof-tests-light.svg" alt="15,726 tests passing in the last full run, 4 Dec 2026" width="172"></picture></a>
<a href="docs/runs/README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-runs-dark.svg"><img src="docs/assets/readme/v2/proof-runs-light.svg" alt="40 live runs on the Airwallex sandbox, Alta testnet, Visa via Airi and the T:0 sandbox ledger, each with its ids" width="172"></picture></a>
<a href="docs/redteam/rerun-2026-12-21.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-attacks-dark.svg"><img src="docs/assets/readme/v2/proof-attacks-light.svg" alt="53 of 53 attacks stopped before money moved (our own red team, 21 December 2026, a test world; not an independent penetration test)" width="172"></picture></a>
<a href="docs/evidence/tamper-matrix.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/proof-tamper-dark.svg"><img src="docs/assets/readme/v2/proof-tamper-light.svg" alt="894 of 894 forged copies of signed approvals refused (each value of the signed terms changed by the smallest step, offline)" width="172"></picture></a>
</p>
<!-- /readme -->

Each figure is read from its committed record, and a test holds the two together. The suite: **15726 tests passing**, 46 skipped, in 1398 files (the last full run, on commit `1e5e7c80`, 4 Dec 2026: [summary](docs/assets/test-summary.json)).
Every other figure, with its record: [/proof](https://purseragent.com/proof) and [docs/claims.md](docs/claims.md). What ran live and what was simulated, run by run: [docs/in-depth.md](docs/in-depth.md#whats-live-whats-simulated-run-by-run).

## Built with

- **Airwallex** (sandbox, live calls; settlement simulated): agent cards and limits, currency exchange, SWIFT payouts, the payee name check, its own approval as a second lock.
- **Alta** (testnet, live transactions): a mandate per agent, x402 payments, limits that only two passkeys change, the audit anchor.
- **Visa** through Airwallex's Airi (sandbox, live calls, a test card): a card credential for one purchase; above the limit only after the CFO's passkey.
- **Claude** by Anthropic (live calls): reads invoices and makes the agents' decisions; code checks each one.
- **T:0** (shared sandbox, live calls, test balances): an outside ledger that our books are checked against, to the cent.
- **Microsoft Azure** (a second sandbox since 30 December 2026; test money, a simulated bank): the same program on Azure's services; [which run, and which do not yet](docs/azure.md).

Every run, with its ids: [docs/runs/README.md](docs/runs/README.md). No endorsement implied.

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

## Verify it yourself in 3 commands

Under 2 minutes, from a clone. Needs Node.js 22.20+ (or 24.5+; `.nvmrc` names the version CI uses) and git.
`npm ci` downloads packages from npm; after that, no network and no keys.

```sh
npm ci                       # under a minute: the exact versions in the lockfile
npm run judge -- --check     # about 5 s: every page in CHECK_PATHS built from the main run's record, offline
npm run verify-approval      # under 1 s: a real passkey approval of 7 November, checked again
```

Change one cent in a copy of that receipt and `npm run verify-receipt -- tampered.json` says NOT VALID.
Pay in the [live demo](https://purseragent.com/try), save the proof, and check it on [/verify](https://purseragent.com/verify) in your browser, or with `npm run verify-bundle -- purser-proof.json`.
`npm run judge` serves the demo locally at http://127.0.0.1:4311. The clone: `git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents purser`
(the history holds old films: fetch only what you check out). Install and development: [docs/install.md](docs/install.md);
live, with sandbox keys: [docs/run-it.md](docs/run-it.md); the full suite and what its output shows: [docs/readme-in-full.md](docs/readme-in-full.md#verify-it-yourself-in-3-commands).

## What is not finished

> [!IMPORTANT]
> **Test money only.** Live: calls to the Airwallex sandbox, Alta testnet, Visa via Airi (sandbox), the T:0 sandbox ledger and Claude. Simulated: the customer, the supplier, the merchants' charges, the settlement and the second approver.

- No independent security review yet: the OWASP ASVS Level 2 assessment is a self-assessment, and no third party has tested its security. ([docs/security/asvs-l2.md](docs/security/asvs-l2.md))
- No production money: the Airwallex sandbox, Alta testnet and Airi's test card only; test money throughout.
- No second human approver yet: one CFO passkey signs; where a run shows a second approver, it is simulated (a labelled test passkey).
- No customers: no pilot has run yet, and there is no revenue.
- Before real money: every go-live requirement, with where it stands, is in [docs/go-live.md](docs/go-live.md).

Only routes connected to Purser are protected: a wallet, card or key an agent reaches outside Purser is not governed by
it. Built for the Airwallex Agentic Banking Hackathon (Starter Kit 11, x402 Business Agents), which gave the repository its name.

## Learn more

**The folders that matter:** `src` the agents, the limits, the payments and the books · `cloud` Purser Cloud · `worker` the site · `test` the tests · `docs` every page and record. [The rest, one line each](docs/repo-structure.md).

- **Judges:** [JUDGES.md](JUDGES.md), the 2-minute path: what is real, what is sandbox, the honest limits.
- **Pilot companies:** [the pilot guide](docs/pilot/guide.md) · [for enterprises](docs/enterprise.md) · [Purser Cloud](docs/cloud.md) · [the business case, a hypothesis](docs/business/README.md)
- **Developers:** [install](docs/install.md) · [Purser on your own computer](docs/local.md) · [run it with sandbox keys](docs/run-it.md) · [architecture](docs/architecture.md) · [contributing](CONTRIBUTING.md)
- **Security reviewers:** [security](docs/security.md) · [assurance](docs/assurance.md) · [controls matrix](docs/controls-matrix.md) · [formal proofs (Dafny)](docs/evidence/formal-proofs.md) · [mutation tests](docs/evidence/mutation-testing.md) · [adversarial evals](docs/evals/adversarial-v17.md)
- **AI agents:** [llms.txt](llms.txt) · [/for-agents](https://purseragent.com/for-agents) · [the agent card (A2A)](https://purseragent.com/.well-known/agent-card.json) · [agent passports](docs/integrations/agent-passports.md) · the MCP server `https://purser-try.max-31b.workers.dev/mcp`, which reads and proposes, never approves or pays ([docs/mcp.md](docs/mcp.md), [connect any AI](docs/connect-any-ai.md))
- **Clients:** [sdk/typescript](sdk/typescript/README.md), [sdk/python](sdk/python/README.md) · [the skill for outside agents](skills/purser-spend/SKILL.md)
- **The project:** [governance](GOVERNANCE.md) · [roadmap](ROADMAP.md) · [changelog](CHANGELOG.md) · [support](SUPPORT.md) · [releases](https://github.com/agamemnon-coder/x402-business-agents/releases/latest)
- **Research, not the product:** [Purser OS](appliance/README.md), a locked-down computer for whoever approves (a first build started on a laptop, today's has not) · [a signing device](hardware/purser-key/README.md) (a design; its firmware [ran on a development key](docs/runs/2026-12-19-purser-key-solo2-hardware.md))
- **Everything else:** [docs/README.md](docs/README.md), the index · this page until 13 December: [docs/readme-in-full.md](docs/readme-in-full.md)
