<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser documentation

**Twenty-five documents to start with, in five groups; every other one is a click further. Test money only throughout.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Tests: from assets/test-summary.json](assets/badges/tests~2C_last_full_run-15726_passing-007f78.svg)](assets/test-summary.json)&nbsp;[![Coverage: from badges/coverage.json](assets/badges/coverage~2C_run_on_a005340a-93.3~25_statements_~C2~B7_84.4~25_branches-007f78.svg)](evidence/coverage.md)&nbsp;[![Dafny: from badges/dafny.json](assets/badges/Dafny-186_verified~2C_0_errors-007f78.svg)](evidence/formal-proofs.md)&nbsp;[![Tamper matrix: from badges/tamper-matrix.json](assets/badges/tamper_matrix-894~2F894_refused-007f78.svg)](evidence/tamper-matrix.md)&nbsp;[![Airwallex: sandbox](assets/badges/Airwallex-sandbox-46596a.svg)](airwallex.md)&nbsp;[![Alta (formerly Metal): testnet](assets/badges/Alta_~28formerly_Metal~29-testnet-46596a.svg)](metal-award.md)&nbsp;[![Test money only](assets/badges/money-test_only-46596a.svg)](../README.md#built-with)

[Start here](#start-here) · [The money path](#the-money-path) · [The AI](#the-ai) · [Proof](#proof) · [Build and run](#build-and-run) · [Every document](all.md) · [History](all.md#history)

</div>

| At a glance | Record |
|---|---|
| **15,726 tests passing**, 0 failed, in the last full run of the suite, on commit `1e5e7c80` (coverage is a separate run: [evidence/coverage.md](evidence/coverage.md)) | [assets/test-summary.json](assets/test-summary.json) |
| **40 live runs**, the last on 26 Nov 2026 | [runs/README.md](runs/README.md) |
| **262 checks passed**, 3 could not run here, 0 failed | [evidence/verification-2026-11-20.md](evidence/verification-2026-11-20.md) |
| **53 of 53** red-team attacks stopped, 0 caught afterwards (full re-run of 21 Dec, a test world, not held out) | [redteam/rerun-2026-12-21.md](redteam/rerun-2026-12-21.md) |

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/architecture-wide-dark.svg"><img src="assets/architecture-wide-light.svg" alt="AI agents propose; three layers that do not trust each other can each stop a payment: Purser's checks in code, the CFO's Face ID over the exact terms above a limit, the rail's own controls; then the ledger. Sandbox and testnet runs, test money." width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/payment-life-dark.svg"><img src="assets/anim/payment-life-light.svg" alt="One payment's life, from the recorded /try walk of 21 Nov 2026: invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00. Proposed: Claude reads the invoice. Checked: three checks pass in Purser's code; above the agent's EUR 500.00 limit the CFO signs. Signed: the CFO's passkey signs the SHA-256 of the exact terms. The execution guard checks that the hash sent is the hash signed. Executed: the Airwallex sandbox payout, PAID. The same signature sent with EUR 1,850.01 is refused at the execution guard: nothing paid. Test money only." width="100%"></picture>

## Start here

Read these five first, in this order:

1. [how-it-works.md](how-it-works.md): what Purser does, one payment from end to end, and the code in five files.
2. [architecture.md](architecture.md): the layers a payment crosses, where each part runs, where the data lives.
3. [assurance.md](assurance.md): each promise about money, the function that keeps it, its tests.
4. [runs/README.md](runs/README.md): every live run, newest first, with its ids and what was simulated; generated from the records.
5. [claims.md](claims.md): every number and factual claim, with where it comes from.

**Where the numbers come from.** The figures above are read from their records by a test, so they cannot drift: the
test count from [assets/test-summary.json](assets/test-summary.json) (written by `npm run test-count`), the live runs
from [runs/README.md](runs/README.md), the checks from the newest verification report,
[evidence/verification-2026-11-20.md](evidence/verification-2026-11-20.md), and the red team from its newest full re-run,
[redteam/rerun-2026-12-21.md](redteam/rerun-2026-12-21.md) (the first run, of 30 Oct, is
[redteam/report.json](redteam/report.json)). Every other headline figure is on the evidence wall,
[evidence/evidence-wall.json](evidence/evidence-wall.json) (written by `npm run evidence:wall`, shown on
[/proof](https://purseragent.com/proof#evidence)), and every claim with its source is in [claims.md](claims.md).
A document that needs a figure points to one of these instead of typing it again.

## The money path

- [security.md](security.md): what Purser protects, who might attack it and how, what stops each attack.
- [fraud-and-injection.md](fraud-and-injection.md): a changed bank account, a lookalike supplier, an order hidden in an invoice, and what happens then.
- [worst-case-ai.md](worst-case-ai.md): the worst a model can do, measured.
- [cfo-policy.md](cfo-policy.md): the limits the agents work within, set by the CFO and changed only with the CFO's Face ID.
- [go-live.md](go-live.md): what is still open before real customers and real money, and who does it.

## The AI

- [ai-engineering.md](ai-engineering.md): the AI in the product and around the code, and its limits.
- [agents.md](agents.md): each agent, its job and what it may do.
- [agent-evals.md](agent-evals.md): how the agents are measured.
- [system-card.md](system-card.md): each agent's model and limits, generated from the code.
- [mcp.md](mcp.md): connect any AI to Purser Cloud: it reads and proposes, it never approves or pays.

## Proof

- [evidence/tamper-matrix.md](evidence/tamper-matrix.md): every signed value changed by the smallest step, and refused.
- [evidence/formal-proofs.md](evidence/formal-proofs.md): what a machine has proven about the signed text and the limits.
- [evidence/mutation-testing.md](evidence/mutation-testing.md): faults planted in the code, and the tests that catch them.
- [redteam/rerun-2026-12-21.md](redteam/rerun-2026-12-21.md): our own attacks on it, run again.
- [decisions.md](decisions.md): what was decided during the build, why, and what it costs if it is wrong.

## Build and run

- [install.md](install.md): install, a quick start of five minutes, offline and without keys.
- [local.md](local.md): Purser on your own computer, with a company of your own and made-up money.
- [cloud.md](cloud.md): Purser Cloud, the product a company uses in the browser.
- [integrations/README.md](integrations/README.md): **Connect Purser to anything**: every way in or out, each with a quickstart.
- [releasing.md](releasing.md): how a release is made, signed and checked.

[Every document](all.md) · [security](security/README.md) · [compliance](compliance/README.md) · [the pilot guide](pilot/guide.md) · [the README](../README.md) · [archive/](archive/)
