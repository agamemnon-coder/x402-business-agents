<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Roadmap

**What Purser has shipped, what it intends to do next, and what it will not do: November 2026 to the end of 2027.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Latest release notes: v1.9.0](docs/assets/badges/latest_release_notes-v1.9.0-007f78.svg)](docs/releases/v1.9.0.md)&nbsp;[![Versions: SemVer from v1.2.0](docs/assets/badges/versions-SemVer_from_v1.2.0-007f78.svg)](docs/releasing.md)&nbsp;[![Written: 19 Nov 2026](docs/assets/badges/written-19_Nov_2026-46596a.svg)](#roadmap)&nbsp;[![Real customer money: not yet](docs/assets/badges/real_customer_money-not_yet-46596a.svg)](docs/go-live.md)&nbsp;[![Test money only](docs/assets/badges/money-test_only-46596a.svg)](README.md#built-with)

[Shipped](#shipped-so-far) · [Next](#what-the-project-intends-to-do) · [Not doing](#what-the-project-does-not-intend-to-do)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/roadmap-dark.svg"><img src="docs/assets/pages/roadmap-light.svg" alt="Shipped so far, release by release, then the five intents; real customer money only after the go-live list and an outside security audit (animated)" width="100%"></picture>

> [!IMPORTANT]
> **Intent, not dates.** The maintainer's intent from November 2026 to the end of 2027, not a promise. Nothing under
> "What the project intends to do" is built unless it says so; everything that runs today runs on test money (the
> Airwallex sandbox and Alta (formerly Metal) testnet). The detail, layer by layer and agent by agent:
> [docs/roadmap-v2.md](docs/roadmap-v2.md). Decided as [GOVERNANCE.md](GOVERNANCE.md) says. Written 19 November 2026.

## Shipped so far

From the tags on GitHub and the notes in [docs/releases/](docs/releases/); every merged pull request is in
[CHANGELOG.md](CHANGELOG.md).

```mermaid
timeline
  title Shipped, test money only
  3 Nov 2026 : The Kit 11 main run, live on the Airwallex sandbox and Alta testnet
  8 Nov 2026 : v1.0-submission, the hackathon entry
  15 Nov 2026 : v1.1-submission
  19 Nov 2026 : v1.2.0, the first SemVer release
  20 Nov 2026 : v1.3.0 and v1.3.1 : v1.3.2, the outside audit round
  21 Nov 2026 : v1.4.0, the redesign and the pre-judging round
  26 Nov 2026 : v1.5.0, the governance round : v1.5.1
  27 Nov 2026 : v1.5.2, v1.5.3 and v1.5.4, fixes and the red-team release
  1 Dec 2026 : v1.6.0, security layers, post-quantum and mutation testing
  2 Dec 2026 : v1.6.1, the lost answer run live and approval resilience : v1.7.0, bank files, approver continuity and AI governance
  3 Dec 2026 : v1.7.1, bank statement reconciliation, tripwires and agent framework guards
  4 Dec 2026 : v1.8.0, post-quantum approvals, notaries, AI defence, proofs and Purser OS, tagged but never published
  5 Dec 2026 : v1.8.1, the first published release of v1.8.0's work
  12 Dec 2026 : v1.9.0, post-quantum Cloud and OS, the pilot for real companies, Purser OS Brain
  13 Dec 2026 : v2.0.0 notes, Headless Purser, voice, the dry run and agent files
  27 Dec 2026 : v2.1.1, the first pilot, one thread per invoice, Dutch bills, Purser OS Workstation
  2 Jan 2027 : v2.2.0 notes, Ask for the key, the Caseworker, the month's end, Microsoft 365, a second home on Azure
```

| Release | Date | What it brought | Notes |
|---|---|---|---|
| ✅ `v1.0-submission` | 8 Nov 2026 | The Kit 11 main run of 3 Nov and `/try/sign`: the entry to the Airwallex Agentic Banking Hackathon | [tag](https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.0-submission) |
| ✅ `v1.1-submission` | 15 Nov 2026 | The release after the submission, with its new live runs | [notes](docs/releases/v1.1-submission.md) |
| ✅ `v1.2.0` | 19 Nov 2026 | Proven live, attacked on purpose, AI under control, verifiable and auditable; SemVer from here | [notes](docs/releases/v1.2.0.md) |
| ✅ `v1.3.0`, `v1.3.1` | 20 Nov 2026 | Every figure leads to its record; connect it to your own systems | [notes](docs/releases/v1.3.0.md) |
| ✅ `v1.3.2` | 20 Nov 2026 | The outside audit round: safer approvals, bugs fixed | [notes](docs/releases/v1.3.2.md) |
| ✅ `v1.4.0` | 21 Nov 2026 | The redesign and the pre-judging round | [notes](docs/releases/v1.4.0.md) |
| ✅ `v1.5.0` | 26 Nov 2026 | The governance round: the CFO's emergency stop, several legal entities, segregation of duties, a signed audit pack ([#486](https://github.com/agamemnon-coder/x402-business-agents/pull/486)) | [notes](docs/releases/v1.5.0.md) |
| ✅ `v1.5.1` to `v1.5.4` | 26 and 27 Nov 2026 | Patches: independent-review fixes, the money loop live, the red-team release, the engine's approvals fuzzed | [v1.5.4 notes](docs/releases/v1.5.4.md) |
| ✅ `v1.6.0` | 1 Dec 2026 | Security layers (restore-safe payout ids, two people for an unusual amount, signed checkpoints in Purser Cloud, sealed secrets, GDPR erasure), post-quantum signatures, mutation testing complete (4,502 of 4,502 caught), the fraud check's recursion fixed | [notes](docs/releases/v1.6.0.md) |
| ✅ `v1.6.1` | 1 and 2 Dec 2026 | The lost-answer case run live on the Airwallex sandbox, every way an approval can be interrupted written down with its proof, `/mcp` listing its tools without a token, the receipt verifier's base64url fix, dependency advisories; signed tag published 2 Dec | [notes](docs/releases/v1.6.1.md) |
| ✅ `v1.7.0` | 2 Dec 2026 | The MINOR held back from v1.6.1: for finance teams (a SEPA bank file, a DATEV export, Verification of Payee in the signed terms, KSeF intake, shadow mode, a per-payment dossier, mail authentication), approver continuity (a second key per person, the veto), Purser Cloud's engine resuming after a crash and reconciling hourly, AI governance (models pinned, a change gate, the system card, the MCP approval firewall, erasable model output); signed tag published 2 Dec | [notes](docs/releases/v1.7.0.md) |
| ✅ `v1.7.1` | 3 Dec 2026 | camt.053 bank statements reconciled against bank file payouts, the canary IBAN tripwire and the structuring check on the payment path, `withPurserGuard` for the Vercel AI SDK, the OpenAI Agents SDK and LangChain, the dossier, shadow mode and the bank file in both clients, Purser Cloud onboarding (sign-in, enrolment and OIDC no longer tell whether a company exists, a session-end warning, lost-passkey help); the notes are written, the maintainer signs the tag | [notes](docs/releases/v1.7.1.md) |
| ⛔ `v1.8.0` | 4 Dec 2026 | The security round: a post-quantum ML-DSA leg beside the CFO's passkey, approval and partner notaries with the bank key behind their quorum, the PAP-1 specification, AI defence (reading kept apart from acting, fraud defences, Sentinel Guard), Purser Security, a verified core of the execution guard with zero-knowledge and STARK proofs, and Purser OS; most of it built and tested offline, not yet deployed. Tagged on 5 Dec on 8a806624 but never published: its release gate failed (GHSA-3924-r96c-gp9w in minimatch, published overnight, turned `static` red) and the release tags ruleset keeps a `v*` tag from moving, so its work ships in v1.8.1 | [notes](docs/releases/v1.8.0.md) |
| ✅ `v1.8.1` | 5 Dec 2026 | The first published release of v1.8.0's work, with minimatch 11.0.10 for GHSA-3924-r96c-gp9w ([#573](https://github.com/agamemnon-coder/x402-business-agents/pull/573)) | [notes](docs/releases/v1.8.1.md) |
| ✅ `v1.9.0` | 12 Dec 2026 | Post-quantum in Purser Cloud (hybrid X-Wing data-key wraps, Ed25519 + ML-DSA-65 signed exports, webhooks and security checkpoints, the Post-quantum page) and on Purser OS (a post-quantum VPN key, TPM records, Brain, Office, Files, Print, VPS, radios); the pilot for real companies (Shadow mode, the supplier list, the sandbox, onboarding); Sentinel's 14 layers; security round 4 (card authorisation once per window, restorable exports, redirect and relay hardening); the master checklist tracked; most of it built and tested offline, not yet deployed; the notes are written, the maintainer signs the tag | [notes](docs/releases/v1.9.0.md) |
| ✅ `v2.0.0` | 13 Dec 2026 | Headless Purser: an AI, a chat, an e-mail or your voice asks; only the CFO approves with Face ID. A dry run ("would this payment pass?"), agent files built from records, talk in English and Dutch, ask and talk in the TypeScript and Python clients, the purseragent.com domain | [notes](docs/releases/v2.0.0.md) |
| ⛔ `v2.1.0` | 27 Dec 2026 | Tagged, never published: the release scan stopped on made-up keys in new tests that were not on its list. Its work ships in v2.1.1 | none |
| ✅ `v2.1.1` | 27 Dec 2026 | Ready for the first pilot (v2.1.0's work, and the owner's page, the pilot pass by e-mail and a log-in code): one key and a company is in, one thread per invoice, own invoices by upload and e-mail, Dutch bills read as small firms write them, a bank gateway that checks the signed terms itself, encrypted invoice files, named administrators, terms and privacy in plain words, and Purser OS Workstation. Test money only | [notes](docs/releases/v2.1.1.md) |
| 📝 `v2.2.0` | 2 Jan 2027 | Fewer invoices wait for a person, and a caller can be asked for their key: Ask for the key, the Caseworker, a rule the CFO signs for paying by itself (off until signed), a payment day, the month's end, statements beside the books, Purser in Outlook, Word, Excel, PowerPoint and Teams, a second home on Microsoft Azure with a nightly backup, and Purser on one's own computer. Test money only | [notes](docs/releases/v2.2.0.md) |

## What the project intends to do

```mermaid
flowchart LR
  T["Today<br/>test money only:<br/>Airwallex sandbox, Alta testnet"] --> G1["1 · Close the list<br/>before real money"]
  G1 --> G2["2 · A record<br/>checkable offline"]
  G2 --> G3["3 · Release properly"]
  G3 --> G4["4 · Grow beyond<br/>one maintainer"]
  G4 --> G5["5 · Keep the<br/>evidence honest"]
  G1 -.->|"and an outside<br/>security audit"| RM["Only then:<br/>real customer money"]
```

Status: 🔜 next · 🔁 ongoing, with every release · 🙋 needs a second person to join.

1. 🔜 **Close the list before real money** ([docs/go-live.md](docs/go-live.md)) and the accepted risks in
   [docs/security.md](docs/security.md#accepted-risks-and-what-is-out-of-scope), first the two that fit a first
   customer: a signer the relay cannot serve (a native app that parses the terms itself, with hardware attestation),
   and policies compiled to code and checked for contradictions before the CFO signs them.
2. 🔜 **Make the record checkable offline**: a Merkle-tree transparency log with inclusion and consistency proofs instead
   of a linear hash chain.
3. 🔁 **Release properly**: SemVer from `v1.2.0`, signed tags, attested artefacts ([docs/releasing.md](docs/releasing.md)).
4. 🙋 **Grow beyond one maintainer**: a second maintainer with review rights ([GOVERNANCE.md](GOVERNANCE.md#how-a-second-maintainer-joins)),
   then required reviews on `main`, and a second moderator for the [code of conduct](CODE_OF_CONDUCT.md#how-a-report-is-handled).
5. 🔁 **Keep the evidence honest**: every figure from a run record, coverage above 80% of statements and 90% per money
   area, the OpenSSF Best Practices silver level ([docs/security/openssf-silver.md](docs/security/openssf-silver.md)).

> [!TIP]
> The six infrastructure layers behind these intents (an attested runner, a native signer, threshold signatures, a Merkle log,
> policies as code, portable mandates) and the next step for each agent are tabled in
> [docs/roadmap-v2.md](docs/roadmap-v2.md).

## What the project does not intend to do

| | Not doing | Why, and where it is said |
|---|---|---|
| ⛔ | **Move real customer money** before the list in [docs/go-live.md](docs/go-live.md) is closed and an outside security audit has been done ([docs/compliance.md](docs/compliance.md#what-a-real-launch-would-add)). | Until then: the Airwallex sandbox and Alta testnet only. |
| ⛔ | **Let an AI model approve a payment, or give a model a key.** | That is a rule of the project, not a phase ([CONTRIBUTING.md](CONTRIBUTING.md#the-rules-this-repository-keeps)). |
| ⛔ | **Translate the hackathon site** (`/try`, the landing pages) or the CLIs. | The product's pages are in Dutch and English through one catalogue ([docs/accessibility.md](docs/accessibility.md#internationalisation)); the site stays English. |
| ⛔ | **Maintain old versions in parallel.** | Fixes go to `main` and the latest release only ([docs/releasing.md](docs/releasing.md#supported-versions-and-upgrading)). |
