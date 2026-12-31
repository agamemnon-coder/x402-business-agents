<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser for judges, on one page

**The 2-minute path, what is real and what is sandbox, how to verify it yourself, and the honest limits.**

[![Airwallex: sandbox](docs/assets/badges/Airwallex-sandbox-46596a.svg)](docs/airwallex.md)&nbsp;[![Alta (formerly Metal): testnet](docs/assets/badges/Alta_~28formerly_Metal~29-testnet-46596a.svg)](docs/metal-award.md)&nbsp;[![Visa via Airi: sandbox](docs/assets/badges/Visa_via_Airi-sandbox-46596a.svg)](docs/visa-award.md)&nbsp;[![T:0: sandbox ledger](docs/assets/badges/T~3A0-sandbox_ledger-46596a.svg)](docs/t0.md)&nbsp;[![Test money only](docs/assets/badges/money-test_only-46596a.svg)](#what-is-real-and-what-is-sandbox)&nbsp;[![Tests: from docs/assets/test-summary.json](docs/assets/badges/tests~2C_last_full_run-15726_passing-007f78.svg)](docs/assets/test-summary.json)

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Verify: offline, no keys](docs/assets/badges/verify-offline~2C_no_keys-007f78.svg)](#how-to-verify-it-yourself)&nbsp;[![License: MIT](docs/assets/badges/license-MIT-007f78.svg)](LICENSE)

**1 · [Take the tour on /judge](https://kit11.max-31b.workers.dev/judge)** &nbsp;·&nbsp; **2 · [Try it on /try](https://kit11.max-31b.workers.dev/try)** (test money) &nbsp;·&nbsp; **3 · [See the proof on /proof](https://kit11.max-31b.workers.dev/proof)**

[The 2-minute path](#the-2-minute-path) · [Real or sandbox](#what-is-real-and-what-is-sandbox) · [Verify it](#how-to-verify-it-yourself) · [Submitted vs now](#what-you-judged-and-what-came-after) · [On Azure](#the-second-purser-on-microsoft-azure) · [The honest limits](#the-honest-limits)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/judges-dark.svg"><img src="docs/assets/pages/judges-light.svg" alt="The 2-minute path: the /judge tour, your own test company on /try, sign above the limit, one cent changed is refused, every figure on /proof; verify offline (animated)" width="100%"></picture>

Purser is the control layer between a company's AI agents and its money: agents pay supplier invoices within limits
the CFO sets in code, and above a limit nothing is paid until the CFO signs the exact terms with a passkey. **Test
money only** throughout.

## The 2-minute path

```mermaid
flowchart LR
  J["1 · /judge<br/>the tour on Home,<br/>seven stops"] --> T["2 · /try<br/>your own test company"]
  T --> A["The agent pays<br/>a small invoice alone,<br/>within its limit"]
  T --> S["Above the limit:<br/>you sign the exact terms<br/>with your passkey"]
  S --> C["Change one cent:<br/>refused, nothing paid"]
  A & C --> P["3 · /proof<br/>every figure<br/>with its record"]
```

1. **[/judge](https://kit11.max-31b.workers.dev/judge)** opens the judge tour on Home: seven stops (the film, /try,
   Purser Cloud as a guest, Alta, Visa, T:0 and the proof), each with one sentence on what to look at.
2. **[/try](https://kit11.max-31b.workers.dev/try)**: your own test company. Claude reads a sample invoice; a small one
   the agent pays alone, within its limit; above the limit you sign the exact terms with your own passkey (Face ID on
   an iPhone); then change one cent of what you signed and see it refused, with nothing paid.
3. **[/proof](https://kit11.max-31b.workers.dev/proof)**: every figure with its record, organised by the questions a
   judge asks; each tile opens the run record it is read from.

## What is real, and what is sandbox

| Live calls (test money) | Simulated |
|---|---|
| The Airwallex sandbox (transfers, FX quotes, cards; a sandbox PAID is the sandbox's own simulation) | The customer and the supplier |
| Alta (formerly Metal) testnet: mandates and payments on chain | The merchants' charges and the settlement |
| Visa via Airwallex's Airi: Airi's single-use credential on Airi's test card (sandbox), one recorded run | The second approver, where a run shows one |
| The T:0 shared sandbox ledger, read back | On /try: the bank each payment is made on, with payouts also sent to the Airwallex sandbox |
| Claude (the agents and the invoice reader) | |

Every run, live or simulated, is listed with its record in [docs/runs/README.md](docs/runs/README.md) and on
[/runs](https://kit11.max-31b.workers.dev/runs).

## How to verify it yourself

Offline, no keys, under 2 minutes (Node.js 22.20+ and git):

```sh
npm ci
npm run judge -- --check     # every page built from the main run's record, offline
npm run verify-approval      # the owner's real passkey approval of 7 November, checked with Node's crypto
```

Change one cent in a copy of that receipt and `npm run verify-receipt -- tampered.json` says NOT VALID. Any proof file
downloaded from /try checks on [/verify](https://kit11.max-31b.workers.dev/verify) and with `npm run verify-bundle`.

## What you judged, and what came after

The entry you judged is the tag **[`v1.1-submission`](https://github.com/agamemnon-coder/x402-business-agents/tree/v1.1-submission)**
(15 November 2026, the end of the build phase). The repository kept going after it, in the open, in tagged releases. Every
figure below is from the records at that tag or on `main`; nothing after the tag was part of the entry.

| | At `v1.1-submission` (15 Nov) | On `main` now ([`v2.1.1`](docs/releases/v2.1.1.md), 27 Dec) |
|---|---|---|
| The thesis | Change one cent after the CFO signs: refused, nothing paid | The same, unchanged |
| Zero-trust attacks ([then](https://github.com/agamemnon-coder/x402-business-agents/blob/v1.1-submission/docs/zero-trust.md), [now](docs/zero-trust.md)) | 53 run, 53 stopped, money moved in 0 | 55 run, 55 stopped (adds `quantum-forged-checkpoint`) |
| Tests, last full run | 7,044 passing, 634 files | 15,726 passing, 1,398 files (4 Dec) |
| Files in `docs/runs/` (run records) | 143 | 226 |
| Rails | Airwallex sandbox, Alta testnet, Visa via Airi sandbox, T:0 sandbox ledger | The same rails; test money throughout |

**After the tag**, release by release, each with its notes: [docs/releases/](docs/releases/) and [CHANGELOG.md](CHANGELOG.md);
the newest is the one the table names. What each release added, in brief: [ROADMAP.md](ROADMAP.md#shipped-so-far).

To look at exactly what was submitted:

```sh
git clone https://github.com/agamemnon-coder/x402-business-agents && cd x402-business-agents
git checkout v1.1-submission
```

The hosted site runs the latest release, not the tag.

## The second Purser, on Microsoft Azure

Since 30 December 2026 the same program also runs as a sandbox of its own on Microsoft Azure, with made-up companies, test money and a
simulated bank: Container Apps, Key Vault, Azure Files, Blob Storage, Azure Monitor, Service Bus, Event Grid and Defender for Storage. What it
is made of is in [`infra/azure/`](infra/azure), and [one workflow](.github/workflows/azure-deploy.yml), started by a person, puts it there after a few steps of its owner by hand. **Three of its fourteen parts are on.**
Which, what the first runs showed, what Azure refused, and what nobody has seen yet is on [its page](docs/azure.md). No invoice has come in through Azure's own services yet.

What that server does when it breaks was tried on our own machine, with stand-ins for Azure and a made-up bank: killed after each step of a payment, at random, with a full disk, a silent bank, a second server. In 172 breaks no
bill was paid twice, none without its signature and none was lost; one way to lose a bill was found and repaired: [the exercise](docs/exercise.md).

## The honest limits

> [!IMPORTANT]
> **Test money only.** No production money, no outside security review yet, no customers: the full list is below.

**What is not finished:**

- No independent security review yet: the OWASP ASVS Level 2 assessment is a self-assessment, and no third party has tested its security. ([docs/security/asvs-l2.md](docs/security/asvs-l2.md))
- No production money: the Airwallex sandbox, Alta testnet and Airi's test card only; test money throughout.
- No second human approver yet: one CFO passkey signs; where a run shows a second approver, it is simulated (a labelled test passkey).
- No customers: no pilots and no revenue yet.
- Before real money: every go-live requirement, with where it stands, is in [docs/go-live.md](docs/go-live.md).

Also: only routes connected to Purser are protected (a wallet or card an agent reaches outside Purser is not); the red
team's figures are our own scripted attacks, not an independent penetration test. The questions people ask, answered
briefly: [/security](https://kit11.max-31b.workers.dev/security#judge-questions) and "Questions people ask" in
[the README in full](docs/readme-in-full.md#the-business-hypothesis).
