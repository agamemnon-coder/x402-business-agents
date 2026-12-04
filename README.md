<div align="center">

<a href="https://kit11.max-31b.workers.dev/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser · AI agents spend. You sign off.

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/16923/badge)](https://www.bestpractices.dev/projects/16923)&nbsp;[![Airwallex: sandbox](https://img.shields.io/badge/Airwallex-sandbox-475569?style=flat-square&labelColor=0b1730)](https://kit11.max-31b.workers.dev/airwallex)&nbsp;[![Alta (formerly Metal): testnet](https://img.shields.io/badge/Alta_%28formerly_Metal%29-testnet-475569?style=flat-square&labelColor=0b1730)](https://kit11.max-31b.workers.dev/alta)&nbsp;[![Visa via Airi: sandbox](https://img.shields.io/badge/Visa_via_Airi-sandbox-475569?style=flat-square&labelColor=0b1730)](https://kit11.max-31b.workers.dev/visa)&nbsp;[![T:0: sandbox ledger](https://img.shields.io/badge/T%3A0-sandbox_ledger-475569?style=flat-square&labelColor=0b1730)](https://kit11.max-31b.workers.dev/books#t0)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-d97706?style=flat-square&labelColor=0b1730)](#built-with)

**AI agents pay your suppliers. Above their limit, you sign the exact terms with your passkey: one changed cent and the approval no longer matches the terms.**

[![Tests: from docs/assets/test-summary.json](https://img.shields.io/badge/tests%2C%20last%20full%20run-15663%20passing-15803d?style=flat-square&labelColor=0b1730)](docs/assets/test-summary.json)&nbsp;[![Coverage: from docs/badges/coverage.json](https://img.shields.io/badge/coverage%2C%20run%20on%207d42f9209-95.1%25%20statements%20%C2%B7%2086.0%25%20branches-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/coverage.md)&nbsp;[![Claude: 111 decisions, 20 Nov long run](https://img.shields.io/badge/Claude-111_decisions%2C_20_Nov_long_run-15803d?style=flat-square&labelColor=0b1730)](docs/runs/2026-11-20-long-run.md)&nbsp;[![TLA+ model: 1,102,845 states, 0 errors](https://img.shields.io/badge/TLA%2B_model-1%2C102%2C845_states%2C_0_errors-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/formal-model.md)&nbsp;[![Dafny: verified](https://img.shields.io/badge/Dafny-172%20verified%2C%200%20errors-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/formal-proofs.md)&nbsp;[![Held-out eval v17, offline: 14 → 0 wrong payments](https://img.shields.io/badge/held--out_eval_v17_%28offline%29-14_%E2%86%92_0_wrong_payments-15803d?style=flat-square&labelColor=0b1730)](docs/evals/adversarial-v17.md)&nbsp;[![Mutation tests: 4,502 of 4,502 caught](https://img.shields.io/badge/mutation_tests-4%2C502_of_4%2C502_caught-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/mutation-testing.md)&nbsp;[![Mozilla HTTP Observatory: A+ on both public sites](https://img.shields.io/badge/Mozilla_Observatory-A%2B_%C2%B7_A%2B-15803d?style=flat-square&labelColor=0b1730)](docs/evidence/observatory.md)<br>[![Post-quantum: ML-KEM, ML-DSA, SLH-DSA](https://img.shields.io/badge/post--quantum-ML--KEM_%C2%B7_ML--DSA_%C2%B7_SLH--DSA-2563eb?style=flat-square&labelColor=0b1730)](docs/security/post-quantum.md)&nbsp;[![CodeQL](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql)&nbsp;[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/agamemnon-coder/x402-business-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/agamemnon-coder/x402-business-agents)&nbsp;[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb?style=flat-square&labelColor=0b1730)](LICENSE)&nbsp;[![REUSE 3.3: compliant](https://img.shields.io/badge/REUSE_3.3-compliant-2563eb?style=flat-square&labelColor=0b1730)](REUSE.toml)&nbsp;[![Releases: Sigstore-signed](https://img.shields.io/badge/releases-Sigstore--signed-2563eb?style=flat-square&labelColor=0b1730)](docs/security/README.md#verify-a-release)&nbsp;[![SLSA 3](https://slsa.dev/images/gh-badge-level3.svg)](docs/security/release-verification.md#slsa-build-level-3)&nbsp;[![Reproducible build: source tarball, byte for byte](https://img.shields.io/badge/reproducible_build-source_tarball%2C_byte_for_byte-2563eb?style=flat-square&labelColor=0b1730)](docs/security/release-verification.md#reproducible-build)&nbsp;[![TLS: post-quantum hybrid (X25519MLKEM768)](https://img.shields.io/badge/TLS-post--quantum_hybrid_%28X25519MLKEM768%29-2563eb?style=flat-square&labelColor=0b1730)](docs/security/post-quantum.md#tls-key-exchange)&nbsp;[![Latest release](https://img.shields.io/github/v/release/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb&label=latest%20release)](https://github.com/agamemnon-coder/x402-business-agents/releases/latest)&nbsp;[![MCP server: read, propose only](https://img.shields.io/badge/MCP_server-read%2C_propose_only-2563eb?style=flat-square&labelColor=0b1730)](#try-it-in-2-minutes)

<table><tr><td width="36%">

<a href="https://kit11.max-31b.workers.dev/security"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/security-shield-dark.svg"><img src="docs/assets/pages/security-shield-light.svg" alt="Purser Security: Purser's mark turns into a shield around the feather; then four layers: the passkey over the exact terms, hybrid ML-DSA signatures on the audit record, ML-KEM TLS on both public hosts, and the crypto inventory; passkeys still classical (animated)" width="100%"></picture></a>
</td><td align="left">

**Purser Security · new in [v1.8.0](docs/releases/v1.8.0.md)** · 3,001 of 3,001 post-quantum test vectors pass · a CBOM of 49 assets · 55 of 55 attacks on the payment path stopped (test money only)
- **Hybrid post-quantum passkeys (experimental):** an ML-DSA leg signs beside the passkey; once bound, both must verify ([pq-passkey.md](docs/security/pq-passkey.md)).
- **Post-quantum on every channel Purser owns:** audit checkpoints, TLS, notary links, runner sync, admin SSH, release signatures, the bank-key quorum ([post-quantum.md](docs/security/post-quantum.md#post-quantum-what-holds-now-and-what-does-not)).
- **AI defence:** Sentinel Guard only tightens, never approves; a model that read untrusted text never acts ([sentinel-guard.md](docs/security/sentinel-guard.md), [agent-separation.md](docs/security/agent-separation.md)).
- **Formal proofs:** Dafny, a TLA+ model with a quantum attacker, Kani on the guard's decision ([formal-proofs.md](docs/evidence/formal-proofs.md), [formal-model.md](docs/evidence/formal-model.md#the-approval-model-4-december-2026), [verified-core.md](docs/security/verified-core.md)).
- **Purser OS:** the approval laptop's image, with a verified boot; not booted yet ([purser-os.md](docs/security/purser-os.md)).
</td></tr></table>

<a href="https://kit11.max-31b.workers.dev/try"><picture><source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-narrow-dark.svg"><source media="(max-width: 600px)" srcset="docs/assets/readme/demo-narrow-light.svg"><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/demo-dark.svg"><img src="docs/assets/readme/demo-light.svg" alt="Animated, one recorded walk through /try (21 Nov, test money): invoice BTX-2026-21 from Bergtex Textil GmbH, EUR 1,850.00, comes in; Claude (claude-haiku-5-5) reads “Total due EUR 1,850.00”; Purser's checks pass (not paid before, bank on file, known supplier) and flag the amount as over 2× the usual EUR 870.00; above the agent's EUR 500.00 limit the CFO signs the SHA-256 of the exact terms with a passkey; paid, the Airwallex sandbox transfer PAID (settlement simulated). Then the same approval with one cent changed (EUR 1,850.01): refused, nothing paid. Over all the /try walks of 19 to 21 Nov: 66 attempted one-cent changes refused." width="100%"></picture></a>

<a href="https://youtu.be/gEUm8RlhZac"><img src="docs/assets/readme/demo-thumb.jpg" alt="1 · Watch the demo: Purser on YouTube (3:15)" width="32%"></a>&nbsp;<a href="https://kit11.max-31b.workers.dev/try"><img src="docs/assets/readme/step-try.svg" alt="2 · Try it live: /try · your own test company · 2 min. “Approve & sign EUR 1,850.00 with Face ID” (the button on /try, recorded 21 Nov; test money)" width="32%"></a>&nbsp;<a href="https://kit11.max-31b.workers.dev/proof"><img src="docs/assets/readme/step-proof.svg" alt="3 · See the proof: /proof · every id, every record. “VALID · every check passes (11 of 11)” (/verify on the walk’s proof file, 21 Nov; test money)" width="32%"></a>

**1 · [Watch the demo (3:15)](https://youtu.be/gEUm8RlhZac)** &nbsp;·&nbsp; **2 · [Try it live on /try](https://kit11.max-31b.workers.dev/try)** (2 min, test money) &nbsp;·&nbsp; **3 · [See the proof on /proof](https://kit11.max-31b.workers.dev/proof)**

<div align="left">

## Contents

1. **[The proof](#the-proof)**: [/proof](https://kit11.max-31b.workers.dev/proof), [zero trust](docs/zero-trust.md), [mutation testing](docs/evidence/mutation-testing.md), [formal proofs](docs/evidence/formal-model.md), [run records](docs/runs/)
2. **[How it works](#how-it-works)**: [5 files](docs/how-it-works.md), [diagrams](docs/diagrams.md), [who does what](docs/who-does-what.md), [controls](docs/controls.md)
3. **[Try it](#try-it-in-2-minutes)**: [/try](https://kit11.max-31b.workers.dev/try), [run it](docs/run-it.md), [connect any AI](docs/connect-any-ai.md), [MCP server](docs/mcp.md), [TypeScript client](sdk/typescript/README.md)
4. **[Verify it yourself](#verify-it-yourself-in-3-commands)**: [for judges](JUDGES.md#how-to-verify-it-yourself), [releases](docs/security/release-verification.md), [coverage](docs/evidence/coverage.md)
5. **[For judges](JUDGES.md)**: [real or sandbox](JUDGES.md#what-is-real-and-what-is-sandbox), [honest limits](JUDGES.md#the-honest-limits), [Airwallex](docs/airwallex.md), [Visa](docs/visa-award.md), [Alta](docs/metal-award.md)
6. **[Security](SECURITY.md)**: [threat model](docs/security.md), [post-quantum](docs/security/post-quantum.md), [red team](docs/redteam/learning-loop.md), [ASVS L2](docs/security/asvs-l2.md), [go-live](docs/go-live.md)
7. **[The project](#the-business-hypothesis)**: [built with](#built-with), [enterprise](docs/enterprise.md), [roadmap](ROADMAP.md), [changelog](CHANGELOG.md), [more](#more)

</div>

<picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-head-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-head-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-head-dark.svg"><img src="docs/assets/readme/nav-head-light.svg" alt="Chapters" width="100%"></picture>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-proof-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-proof-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-proof-dark.svg"><img src="docs/assets/readme/nav-proof-light.svg" alt="01 · The proof: 55 attacks on the payment path stopped" width="94%"></picture></summary><div align="left"><p><i>Every figure, with the record it is read from</i></p><ul><li><b><a href="#the-proof">The proof, in this README</a></b>: the proof strip, the judges' four things, what ran live</li><li><b><a href="https://kit11.max-31b.workers.dev/proof">/proof on the site</a></b>: every figure, each opening its record</li><li><b><a href="docs/zero-trust.md">Zero trust, layer by layer</a></b>: each attack, the layer that stopped it, its test</li><li><b><a href="docs/evidence/mutation-testing.md">Mutation testing</a></b>: the tests caught every behaviour-changing mutant</li><li><b><a href="docs/evidence/formal-model.md">Formal model and proofs</a></b>: TLA+ states explored, Dafny proofs</li><li><b><a href="docs/runs/">Every run record</a></b>: dated, live or simulated, said in each</li><li><b><a href="docs/claims.md">Every claim and its evidence</a></b>: what is claimed, where it is shown</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-how-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-how-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-how-dark.svg"><img src="docs/assets/readme/nav-how-light.svg" alt="02 · How it works: 1 cent changed: refused" width="94%"></picture></summary><div align="left"><p><i>An agent asks, code checks, a person signs, a rail pays</i></p><ul><li><b><a href="#how-it-works">The architecture map, in this README</a></b>: the live map, then one payment, step by step</li><li><b><a href="docs/how-it-works.md">How it works in 5 files</a></b>: the code path of one payment</li><li><b><a href="docs/diagrams.md">Diagrams</a></b>: the system, the flows, the deployment</li><li><b><a href="docs/who-does-what.md">Who does what</a></b>: the model, the code, the CFO, the rails</li><li><b><a href="docs/controls.md">Controls</a></b>: each control, where it is enforced, its test</li><li><b><a href="docs/payables.md">Payables</a></b>: invoices in, payments out, the books</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-try-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-try-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-try-dark.svg"><img src="docs/assets/readme/nav-try-light.svg" alt="03 · Try it: 2 minutes · test money" width="94%"></picture></summary><div align="left"><p><i>Your own test company: the agent pays, you sign, one cent breaks it</i></p><ul><li><b><a href="https://kit11.max-31b.workers.dev/try">/try, live</a></b>: a sandbox company, deleted after 24 hours</li><li><b><a href="#try-it-in-2-minutes">Try it in 2 minutes, in this README</a></b>: the clone, the quick start, the SDK</li><li><b><a href="docs/run-it.md">Run it yourself</a></b>: locally, against stand-ins or the sandbox</li><li><b><a href="docs/connect-any-ai.md">Connect any AI</a></b>: Claude, ChatGPT, Cursor and others</li><li><b><a href="docs/mcp.md">The MCP server</a></b>: read and propose; never approves or pays</li><li><b><a href="sdk/typescript/README.md">The TypeScript client</a></b>: npm install purser-client</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-verify-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-verify-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-verify-dark.svg"><img src="docs/assets/readme/nav-verify-light.svg" alt="04 · Verify it yourself: 3 commands" width="94%"></picture></summary><div align="left"><p><i>Offline: no keys, no account, no trust in us</i></p><ul><li><b><a href="#verify-it-yourself-in-3-commands">Verify it yourself in 3 commands</a></b>: the receipt, then one cent changed</li><li><b><a href="JUDGES.md#how-to-verify-it-yourself">How to verify, for judges</a></b>: each check, what it proves</li><li><b><a href="docs/security/release-verification.md">Verify a release</a></b>: the signed tag, Sigstore, SLSA 3, the reproducible build</li><li><b><a href="docs/evidence/coverage.md">Test coverage</a></b>: statements and branches, per area</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-judges-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-judges-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-judges-dark.svg"><img src="docs/assets/readme/nav-judges-light.svg" alt="05 · For judges: 1 page" width="94%"></picture></summary><div align="left"><p><i>The 2-minute path, real versus sandbox, the honest limits</i></p><ul><li><b><a href="JUDGES.md">JUDGES.md</a></b>: the whole entry on one page</li><li><b><a href="JUDGES.md#what-is-real-and-what-is-sandbox">What is real, and what is sandbox</a></b>: every partner, live or simulated</li><li><b><a href="JUDGES.md#what-you-judged-and-what-came-after">What you judged, and what came after</a></b>: the 15 November tag against main</li><li><b><a href="JUDGES.md#the-honest-limits">The honest limits</a></b>: what is not finished</li><li><b><a href="docs/airwallex.md">Airwallex</a></b>: the APIs called, the sandbox runs</li><li><b><a href="docs/visa-award.md">Visa via Airi</a></b>: the agent credential bound to one purchase</li><li><b><a href="docs/metal-award.md">Alta (formerly Metal)</a></b>: the on-chain mandates</li><li><b><a href="docs/governance.md">Airwallex's governance principles, in code</a></b>: each principle, its code, its test</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-security-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-security-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-security-dark.svg"><img src="docs/assets/readme/nav-security-light.svg" alt="06 · Security: Post-quantum · SLSA 3" width="94%"></picture></summary><div align="left"><p><i>Limits in code, passkeys on the exact terms, tested by attack weekly</i></p><ul><li><b><a href="SECURITY.md">Security policy</a></b>: how to report, what is in scope</li><li><b><a href="docs/security.md">The threat model</a></b>: who can do what, and what stops them</li><li><b><a href="docs/security/post-quantum.md">Post-quantum</a></b>: hybrid signatures and TLS, measured</li><li><b><a href="docs/redteam/learning-loop.md">The red team's learning loop</a></b>: every week, new attacks become tests</li><li><b><a href="docs/security/asvs-l2.md">OWASP ASVS Level 2</a></b>: a self-assessment, verdict by verdict</li><li><b><a href="docs/security/openssf-gold.md">OpenSSF Best Practices</a></b>: silver held; gold, item by item</li><li><b><a href="docs/go-live.md">Before real money</a></b>: every go-live requirement and where it stands</li></ul></div></details>
<details><summary><picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-project-wide-dark.svg"><source media="(min-width:601px)" srcset="docs/assets/readme/nav-project-wide-light.svg"><source media="(prefers-color-scheme:dark)" srcset="docs/assets/readme/nav-project-dark.svg"><img src="docs/assets/readme/nav-project-light.svg" alt="07 · The project: v1.8.0 · signed release" width="94%"></picture></summary><div align="left"><p><i>The business, what it is built with, where it goes, how to join</i></p><ul><li><b><a href="#the-business-hypothesis">The business hypothesis</a></b>: who pays and why</li><li><b><a href="#built-with">Built with</a></b>: Airwallex, Visa via Airi, Alta, T:0, Claude</li><li><b><a href="docs/enterprise.md">Enterprise</a></b>: roles, audit, data, deployment</li><li><b><a href="ROADMAP.md">Roadmap</a></b>: what comes next</li><li><b><a href="CHANGELOG.md">Releases and changelog</a></b>: every merged change</li><li><b><a href="GOVERNANCE.md">Governance and contributing</a></b>: who decides, how a change gets in</li><li><b><a href="#more">Everything else</a></b>: the full map of the repository</li></ul></div></details>

| Sponsor track | What ran live (test money) | Record |
|---|---|---|
| **Airwallex** (sandbox) | Main run, 3 Nov: an agent's EUR 240.00 SWIFT payment; Airwallex's own transfer record carries the hash of the exact terms the CFO signed (`metadata.approval_sha256`, read back 6 Nov) | [transfer record](docs/runs/airwallex-transfer-approval-2026-11-06.json) |
| **Visa** via Airwallex's Airi (sandbox, test card) | 14 Nov: EUR 45.00 above the CFO's limit, paid with a Visa credential bound to that one purchase, only after the CFO's passkey; reused, or for another amount, refused by Purser before any call | [run log](docs/runs/2026-11-14-vic-5.md) |
| **Alta (formerly Metal)** (testnet) | Main run, 3 Nov: x402 agents buy and sell data under on-chain mandates, 86 Alta payments; purchase #24, over its mandate, refused on chain by Alta itself | [run log](docs/runs/2026-11-03-main-run.md) |
| **T:0** (shared sandbox ledger) | 14 Nov: all 95 of the main run's journal entries read back from T:0, every account matching Purser's books to the cent | [read-back](docs/runs/2026-11-14-t0-readback.md) |

</div>

> [!IMPORTANT]
> **Test money only.** Live: calls to the Airwallex sandbox, Alta testnet, Visa via Airi (sandbox), the T:0 sandbox ledger and Claude. Simulated: the customer, the supplier, the merchants' charges, the settlement and the second approver.

**What it is:** the control layer between a company's AI agents and its money on Airwallex and Alta (formerly Metal): one engine runs agents that pay supplier invoices and agents that buy and sell data over x402, hence the repository's name, x402-business-agents, after Starter Kit 11 ("x402 Business Agents"), the hackathon brief it was built for.

<details><summary><b>Words used here</b></summary>

- **VIC, Airi:** Visa Intelligent Commerce (VIC) through Airwallex's Airi: an agent pays with a Visa credential from Airi that Purser binds to one purchase (sandbox, test card).
- **T:0:** an outside general ledger; Purser posts its books to T:0's shared sandbox entity and reads them back, account by account.
- **/try/sign:** the hands-on page at the submission tag, where you sign with your own passkey; today's [/try](https://kit11.max-31b.workers.dev/try) came after it.
- **Purser Cloud:** the console with the demo company's dashboard and books, its API, /try's engine and the MCP server, on Cloudflare Workers.
</details>

**For judges:** [JUDGES.md](JUDGES.md), one page: the 2-minute path, what is real and what is sandbox, how to verify, and the honest limits. **Governance:** each principle of Airwallex's "Agentic banking starts with governance", mapped to code, test and record: [docs/governance.md](docs/governance.md).

**What is not finished:**

- No independent security review yet: the OWASP ASVS Level 2 assessment is a self-assessment, and no third party has tested its security. ([docs/security/asvs-l2.md](docs/security/asvs-l2.md))
- No production money: the Airwallex sandbox, Alta testnet and Airi's test card only; test money throughout.
- No second human approver yet: one CFO passkey signs; where a run shows a second approver, it is simulated (a labelled test passkey).
- No customers: no pilots and no revenue yet.
- Before real money: every go-live requirement, with where it stands, is in [docs/go-live.md](docs/go-live.md).

## Security and post-quantum

**Above its limit, the CFO's passkey signs the exact terms; audit checkpoints carry Ed25519 and ML-DSA-65 signatures, both must verify; TLS to both public hosts uses X25519MLKEM768.** Since 4 December a money row's intent is hybrid too (Ed25519 and ML-DSA-65). Still classical: the passkeys (ES256); nothing here is quantum-proof. [/security](https://kit11.max-31b.workers.dev/security) · [every measure, with its record](docs/security/README.md) · [report a vulnerability privately](SECURITY.md) · the six layers as cards: [PDF](docs/assets/security/cards/purser-security-cards.pdf) · [the globe, full size](docs/assets/security/trust-globe-3200x1800.png) · [all the visuals](docs/assets/security/README.md)

<img src="docs/assets/security/trust-globe-3200x1800.png" alt="The Purser Security trust network as of 4 December 2026: Purser Cloud and Sigstore Rekor live; notaries N1 (France) and N2 (Netherlands) and OpenTimestamps integrated, not live; partner notaries planned" width="100%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security/trust-architecture-dark.svg"><img src="docs/assets/security/trust-architecture-light.svg" alt="The trust architecture as of 4 December 2026: seven layers from the AI proposal to the bank, each part's status and cryptographic family (animated)" width="100%"></picture>
- **Families and assurance:** NIST's FIPS 203, 204 and 205 (ML-KEM, ML-DSA, SLH-DSA) first, LMS/HSS for firmware and images; the other families are off by default, only ever an extra leg, each behind the crypto-agility switch ([families](docs/security/post-quantum.md#families-beyond-ml-kem-ml-dsa-and-slh-dsa)). NIST ACVP and Wycheproof vectors: 642 in CI, 3,001 of 3,001 in the full files ([pq-assurance.md](docs/security/pq-assurance.md), [the full run's log](docs/runs/2026-12-04-pq-vectors-full.log), [the vectors' sources](test/fixtures/pq-vectors/provenance.json)); the [CBOM](docs/security/cbom.cdx.json) and the [Crypto Steward](docs/security/post-quantum.md#crypto-steward) keep the inventory.
- **Not live yet:** no notary runs with its keys pinned, Purser OS has not been booted and the passkey leg is experimental ([what v1.8.0 only simulates](docs/releases/v1.8.0.md#what-is-simulated-or-not-deployed)); TLS certificates are still classical ([pq-certificates.md](docs/security/pq-certificates.md)).

## The proof

<a href="https://kit11.max-31b.workers.dev/proof"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/proof-strip-dark.svg"><img src="docs/assets/readme/proof-strip-light.svg" alt="From the records, test money: Airwallex sandbox; Alta (formerly Metal) testnet; Visa via Airi sandbox; T:0 sandbox ledger; Claude 111 decisions, live. 15,663 tests passing (4 Dec); 262 checks passed, 0 failed (20 Nov); 55 attacks on the payment path stopped, money moved in 0 (zero-trust harness, 4 Dec, test world)." width="100%"></picture></a>

**Evidence wall, from the records:** 60 soak payments read back · 132 /try payouts PAID · 894 forged copies refused · 71 Airwallex endpoints live · [every figure, with its record](https://kit11.max-31b.workers.dev/proof#evidence) · [the index of /proof's figures](docs/evidence/proof-index.md)

| **For judges:** the four things every entry shows, and where every id is | Check it |
|---|---|
| **User:** a CFO whose AI agents pay suppliers; above an agent's limit, the CFO signs | [/try](https://kit11.max-31b.workers.dev/try) · [for the CFO](docs/finance-value.md) |
| **Airwallex action:** a SWIFT transfer that carries the hash of the signed terms in `metadata.approval_sha256` (main run of 3 Nov, read back from Airwallex on 6 Nov) | [record](docs/runs/airwallex-transfer-approval-2026-11-06.json) |
| **Financial context:** the agent spends only what is available (balance − holds − payouts in flight), above a cash floor; FX buys only the shortfall | [available.ts](src/policy/available.ts) · [treasury.ts](src/policy/treasury.ts) |
| **Controls:** per-agent limits; a passkey over the exact terms; duplicates held; a payout that fails after PAID goes back to a person | [approvals.ts](src/policy/approvals.ts) · [euroBill.ts](src/agents/euroBill.ts) · [follow.ts](src/payouts/follow.ts) |
| **Proof:** one id per rail, and every run with its record, live or simulated | [one id per rail](docs/in-depth.md#what-ran-live-one-id-per-rail) · [every run](docs/runs/README.md) · [/proof](https://kit11.max-31b.workers.dev/proof) |

- **The agent trace, live:** on [/try](https://kit11.max-31b.workers.dev/try), each Claude call, its lookups and its decision, as the engine recorded them ([record](docs/evidence/try-agentic-2026-11-15/README.md)).
- **Agents negotiate:** on [/try](https://kit11.max-31b.workers.dev/try) (the Clean invoice) and [/try/negotiate](https://kit11.max-31b.workers.dev/try/negotiate), two Claude agents agree a deal; code holds the limits, you sign it ([the rails](src/negotiate/rails.ts)).
- **The newest held-out eval (v17, offline, test data):** 146 adversarial invoices, committed before they were first run (commit `d83b80a3b`). The blind run, with a model that always says pay, found 14 payments Purser's rules let through (none past the CFO; 88 with no rules), and 5 false holds of 67 clean invoices ([docs/evals/adversarial-v17.md](docs/evals/adversarial-v17.md), [the blind run](docs/evals/adversarial-v17.json)). Those 14 gaps are fixed: the same 146 cases now give 0 wrong payments and 0 false holds ([the rerun](docs/evals/adversarial-v17-after.json)). That rerun is no longer blind; the next held-out set (v18) is the real test.
- **Airwallex declines one cent over, live (15 Nov):** EUR 30.00 approved, EUR 30.01 declined, `LIMIT_EXCEEDED` (charges simulated; the decline is Airwallex's) ([record](docs/runs/airwallex-card-cent-2026-11-15.json)).
- **The Airwallex sandbox calls in the run records**, listed with what came back and its record: [/airwallex/calls](https://kit11.max-31b.workers.dev/airwallex/calls).
- **Verify it yourself:** [/verify](https://kit11.max-31b.workers.dev/verify) checks a /try payment in your browser; the newest live report, 20 Nov: 262 checks passed, 3 could not run here, 0 failed ([report](docs/evidence/verification-2026-11-20.md)).

**Kit 11, step by step.** The Kit 11 scenario, run live on 3 November. The brief's eight steps, what Purser does in each, and one proof each from that main run: [docs/kit11.md](docs/kit11.md).

**One engine, two jobs.** In the Kit 11 run, the agents Sourcing, Support and Treasury bought and sold data over x402 on Alta testnet; the payables agents (Reader, Checker, Coder, Payer) pay supplier invoices through Airwallex. Both run under the same CFO limits, the same passkey and the same books.

**What stood at the submission:** the tag `v1.0-submission` (8 Nov), Purser's entry to the Airwallex Agentic Banking Hackathon (entered for the Founder's Choice Award, the Judges' Choice Award, the Metal Award and the Visa Award), holds the Kit 11 main run of 3 Nov and /try/sign; the payables inbox (`src/ap/`), Purser Cloud and today's /try came after, with run records dated 10 to 17 Nov ([CHANGELOG.md](CHANGELOG.md), [v1.1 notes](docs/releases/v1.1-submission.md)).

## How it works

An approval is usually a button. In Purser it's a signature over the exact terms: change one cent and it's worthless.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/anim/architecture-live-dark.svg"><img src="docs/assets/anim/architecture-live-light.svg" alt="Animated: an invoice comes in, Claude agents propose, the CFO's passkey signs the exact terms, the execution guard re-checks the hash, the Airwallex sandbox pays; one cent more is refused" width="100%"></picture>
*The architecture, live (test money). In depth: [docs/architecture.md](docs/architecture.md).*

| 1 · The agent asks | 2 · Code checks the limit | 3 · You sign the exact terms |
|---|---|---|
| A Claude agent proposes a payment: an invoice, a card charge, an x402 purchase. | Within the CFO's limits it pays alone; Airwallex and Alta hold the limit again. | Above them, the CFO's passkey (Face ID on iPhone) signs the SHA-256 of the exact terms. |

**Above your limit: not signed, never paid.**

```mermaid
flowchart LR
  I["Invoice or purchase<br/>(PDF, card, x402)"]:::cash --> RD["Reader<br/>Claude reads it"]:::agent
  RD --> CK["Checker<br/>Purser's code: duplicates,<br/>bank details, payee"]:::purser
  CK --> PO{"CFO policy<br/>(code, also exported<br/>as OPA/Rego)"}:::purser
  PO -- "within the agent's limit<br/>e.g. EUR 120.00" --> PAY["Agent pays alone"]:::paid
  PO -- "above it<br/>e.g. EUR 1,850.00" --> FID["CFO signs the SHA-256<br/>of the exact terms<br/>(passkey, Face ID)"]:::purser
  FID --> HC{"Before paying:<br/>terms still match<br/>the signed hash?"}:::purser
  HC -- "yes" --> PAY
  HC -- "one cent changed" --> X["Payment refused.<br/>Nothing was paid."]:::refused
  PAY --> RAIL["Rails, each with its own limit<br/>Airwallex sandbox · Alta testnet<br/>· Visa via Airwallex Airi"]:::testmoney
  RAIL --> BK["Books<br/>T:0 · Moneybird (sandboxes)"]:::proof
  BK --> LOG["Hash-chained audit log"]:::proof --> ANC["Head anchored on Alta testnet<br/>npm run verify-all"]:::proof
  classDef purser fill:#246bdd,stroke:#89b5fc,color:#fff
  classDef agent fill:#356fcd,stroke:#89b5fc,color:#fff
  classDef paid fill:#047857,stroke:#34d399,color:#fff
  classDef refused fill:#be123c,stroke:#fb7185,color:#fff
  classDef testmoney fill:#b45309,stroke:#fbbf24,color:#fff
  classDef cash fill:#0369a1,stroke:#38bdf8,color:#fff
  classDef proof fill:#334155,stroke:#94a3b8,color:#fff
```

- **A passkey signs the exact terms.** The approval is a signature over the SHA-256 of the terms; change one cent and it no longer verifies. The owner's real approval of 7 November is checked offline by `npm run verify-approval` ([record](docs/runs/2026-11-07-awx-1.md)).
- **Limits are enforced in 3 layers: Purser's code, Airwallex's card controls and Alta's on-chain mandate.** Airwallex itself declined an agent's card over the CFO's limit ([record](docs/runs/2026-11-07-awx-1.md)); Alta refused a purchase over the mandate on chain ([record](docs/runs/2026-11-03-main-run.md)). The mandates: [/api/metal/mandates](https://kit11.max-31b.workers.dev/api/metal/mandates), a live read from Alta testnet, or the recorded 12 Nov snapshot when the chain does not answer (the answer says which).
- **The audit chain is anchored on chain.** Every event goes into a hash-chained log; its head is in a value-0 Alta testnet transaction, and `npm run verify-anchor` prints MATCH ([record](docs/runs/2026-11-13-anchor.md); run live again on 15 Nov: MATCH, [record](docs/runs/2026-11-15-anchor-verified.md)).

**Run live on test money** (Alta testnet, Airwallex sandbox, Visa via Airwallex Airi (sandbox), Claude): the main run of 3 November (86 Alta payments, 16 stops, nothing paid over a limit) and 40 live runs through 26 Nov, every id on [/proof](https://kit11.max-31b.workers.dev/proof), every figure on its [evidence wall](https://kit11.max-31b.workers.dev/proof#evidence).

Airwallex's AgentOS says its "components do not initiate money-out actions (transfers, FX conversions, or payouts) on
your behalf" ([docs](https://www.airwallex.com/docs/developer-tools/ai/agentos), read 13 November 2026). Purser is the control layer for when agents do move money on Airwallex: within limits the CFO signs, and above them only with the CFO's passkey on the exact terms.

<details><summary><b>One payment, step by step</b>: the sequence, from the agent to Airwallex</summary>

The approval path in [src/policy/approvals.ts](src/policy/approvals.ts) and the Airwallex transfer in [src/airwallex/adapter.ts](src/airwallex/adapter.ts):

```mermaid
sequenceDiagram
  participant A as Agent (Claude)
  participant P as Purser rails (code)
  participant C as CFO passkey
  participant X as Airwallex / Alta
  A->>P: proposes a payment: the exact terms
  P->>P: checks the CFO's limits
  Note over P: above the limit: a proposal with the SHA-256 of the terms
  rect rgba(54,126,241,0.16)
  P->>C: asks the CFO to approve those terms
  C->>P: signs the SHA-256 of the exact terms (WebAuthn)
  end
  P->>P: before paying: do the stored terms still hash to the signed hash?
  rect rgba(2,132,199,0.13)
  alt the terms as signed
    P->>X: pays, the transfer carrying the signed hash (approval_sha256)
    X-->>P: Airwallex's record of the transfer carries the hash
  else one cent changed after signing
    P--xA: refused: the terms do not match the approved hash
  end
  end
```

</details>

<details><summary><b>Architecture</b>, in more pictures: the whole system, the four layers, where it runs</summary>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/anim/defence-layers-dark.svg"><img src="docs/assets/anim/defence-layers-light.svg" alt="The six defence layers as rings around the money, each lighting as it stops an attack" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/system-map-dark.svg"><img src="docs/assets/readme/system-map-light.svg" alt="Purser's whole system in six zones: users, surfaces, Claude agents, rails in code, money rails, proof" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-dark.svg"><img src="docs/assets/readme/architecture-light.svg" alt="Purser in four layers: the CFO and company, the Purser engine, the payment rails and the proof, with the path of one payment" width="100%"></picture>

- **CFO & company:** /try, the Purser Cloud console, /verify; the CFO's passkey signs the exact terms.
- **Purser engine:** Claude agents propose (Reader, Checker, Sourcing, Support, Treasury); the CFO policy, terms hash and audit log decide, in code.
- **Payment rails:** the Airwallex sandbox (cards, transfers, FX), Alta testnet (a mandate per agent) and Visa via Airwallex Airi; each holds its limit.
- **Proof:** the log's head anchored on Alta, the T:0 read-back, proof files anyone can check, `npm run verify-all`.
- **Where it runs:** two Cloudflare Workers with Durable Objects and D1; keys are Worker secrets; deployed by hand, CI only checks ([docs/architecture.md](docs/architecture.md#where-it-runs)).

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/deployment-dark.svg"><img src="docs/assets/readme/deployment-light.svg" alt="Where Purser runs: the browser with the passkey, two Cloudflare Workers, the test rails and models outside, and CI" width="100%"></picture>

</details>

<details><summary>Where each part lives in the code</summary>

| Path | What it does |
|---|---|
| `src/claude/reader.ts`, `src/ap/read.ts` | The Claude reader (Haiku, Sonnet, Opus) and the Reader of invoices |
| `src/ap/checkerAgent.ts` | The Checker: pay, ask the CFO, hold or reject; code enforces it |
| `src/agents/` | Sourcing, Support, Treasury and the other agents |
| `src/policy/rules.ts`, `src/policy/cardRules.ts` | The CFO policy, and its limits as Airwallex card controls |
| `src/lib/terms.ts`, `src/policy/approvals.ts`, `src/passkey/` | The terms hash, the approvals, the passkey checks |
| `src/audit/log.ts` | The hash-chained audit log |
| `src/negotiate/` | The negotiation: two Claude agents, rails in code |
| `src/airwallex/`, `src/metal/`, `src/airi/` | The rails: Airwallex sandbox, Alta testnet, Visa via Airi |
| `src/anchor/`, `src/accounting/t0.ts`, `src/proof/bundle.ts`, `src/cli/verifyAll.ts` | The anchor, T:0, the proof file, verify-all |
| `worker/wrangler.jsonc` | Worker kit11: the site, the relay, the Airwallex entrypoints |
| `cloud/wrangler.try.jsonc` | Worker purser-try: the console, /try's engine, /mcp, D1 |
| `.github/workflows/ci.yml` | CI: tests, browsers, secrets scan, security; no deploy |

</details>

<details><summary><b>Invariants</b>: what holds even if the AI is wrong</summary>

| Invariant | How the code holds it |
|---|---|
| **Intent integrity** | The passkey signs the SHA-256 of the canonical terms (keys sorted, money as decimal strings); one changed cent fails the check before any rail is called ([src/policy/approvals.ts](src/policy/approvals.ts)). |
| **No keys for agents** | Claude agents and the MCP server read and propose; they hold no payment credentials and cannot approve. |
| **No double payment** | A payout's request_id is fixed before payment; a lost answer is resolved by looking that id up, never by a blind resend ([src/executors/invoicePayment.ts](src/executors/invoicePayment.ts)). |
| **Tamper-evident log** | Every decision is hash-chained, and the chain's head is anchored on Alta testnet (`npm run verify-anchor`). |
| **The payee's bank checks the name** | Before a new supplier or changed bank details reach the CFO, Airwallex's account verification (`POST /beneficiaries/verify_account`) must match: a mismatch is refused, a partial match held (live, 12 Nov: [run](docs/runs/2026-11-12-airwallex-payee-check.md)). |
| **Money spoken for before it moves** | Available = balance − holds − payouts under way, the same everywhere, so two payments never count on the same euro ([src/policy/available.ts](src/policy/available.ts)). |
| **A payout that comes back** | PAID is not final at Airwallex: a `payout.transfer.failed` webhook gets the payout read again; the invoice goes to a person, the books take the payment back (the fee stays, Airwallex keeps it), and nothing is sent again under the old approval ([src/payouts/follow.ts](src/payouts/follow.ts)). Sandbox, 17 Nov: two PAID payouts failed by the simulation endpoint, a read of each in place of the webhook; both invoices went to a person, nothing was sent again ([record](docs/runs/2026-11-17-airwallex-late-failure.json)). The books taking a payment back: tested only. |

</details>

<details><summary><b>What the code enforces</b>, and who enforces it (tested on test money)</summary>

| Guarantee | Enforced by | Evidence |
|---|---|---|
| Beyond the limits, money moves only on the CFO's signature over the exact terms. | Purser's code + the CFO | [Passkey decisions](https://kit11.max-31b.workers.dev/proof#faceid) |
| An agent's card cannot spend over the CFO's limit. | Airwallex | [Airwallex's own decline](https://kit11.max-31b.workers.dev/airwallex#awx-1-steps) |
| A Visa card purchase above the limit waits for the CFO's passkey. | Purser's code + the CFO | [The Airi runs](https://kit11.max-31b.workers.dev/visa) |
| An agent cannot pay past its on-chain budget. | Alta (on chain) | [A refusal on chain](https://kit11.max-31b.workers.dev/alta) |
| An invoice is paid once. | Purser's code | [A renamed duplicate refused](test/invoice-duplicate-key.test.ts) |
| No key, token or credential reaches Claude. | Purser's code | [The test that checks it](test/adversarial.test.ts) |
| The record cannot be changed quietly. | Purser's code | [The offline verify](#verify-it-yourself-in-3-commands) |

</details>

## Built with

| Partner | What Purser uses | Live or simulated | Proof |
|---|---|---|---|
| **Airwallex** (sandbox) | agent cards and limits, FX, SWIFT payouts, its approval as a second lock, the payee name check | Sandbox, live calls; SWIFT settlement simulated through the sandbox's simulation API | [the card decline](docs/runs/2026-11-07-awx-1.md), [two locks](docs/runs/2026-11-12-airwallex-two-locks-paid.md), [name check](docs/runs/2026-11-12-airwallex-payee-check.md) |
| **Alta** (testnet) | a mandate per agent, x402 payments, limits changed only by two passkeys, the audit anchor | Testnet, live transactions, test money | [main run](docs/runs/2026-11-03-main-run.md), [two passkeys](docs/runs/2026-11-12-faceid-onchain.md), [series](docs/runs/2026-11-19-alta-series.md), [anchor](docs/runs/2026-11-19-anchor.md) |
| **Visa** Intelligent Commerce via Airwallex's Airi (sandbox, test card) | a Visa credential bound to one purchase; above the limit only after the CFO's passkey | Airwallex sandbox, live calls, test card; a headless browser typed the card into Airwallex's hosted page | [vic-3](docs/runs/2026-11-12-vic-3.md), [vic-4](docs/runs/2026-11-13-vic-4.md), [vic-5](docs/runs/2026-11-14-vic-5.md) |
| **Claude** by Anthropic | the agents' decisions (Haiku, Sonnet, Opus) and the invoice reader; code checks each | Live calls | [main run](docs/runs/2026-11-03-main-run.md), [/claude](https://kit11.max-31b.workers.dev/claude) |
| **T:0** (shared sandbox entity) | an outside ledger: the main run's 95 journal entries, checked against our books: every account to the cent, plus the entry count | Shared sandbox ledger, live calls, test balances | [posted](docs/runs/2026-11-10-t0-journal-sandbox.md), [read back](docs/runs/2026-11-14-t0-readback.md) |

No endorsement implied.

**Built on Airwallex.** Purser calls Airwallex's API for a card per agent with the CFO's limits (Issuing), FX quotes inside the signed terms, transfers that carry the hash the CFO signed, the payee's bank check, Airwallex's own approval as a second lock, and signed webhooks (the sandbox, test money: [docs/airwallex.md](docs/airwallex.md)).

The FX quote in the signed terms, the sandbox transfer, the Cloud's Airwallex tab, signed events, agent cards: [docs/airwallex-centre.md](docs/airwallex-centre.md).

What the sandbox taught us: eight things we hit in Airwallex's API, what we did, what we would ask for ([docs/feedback-for-metal-and-airwallex.md](docs/feedback-for-metal-and-airwallex.md#airwallex)).

**Metal Award.** Each agent pays x402 under its own mandate on Alta testnet, and Alta refuses what is over it: in the main run of 3 November, 86 Alta payments and purchase #24 refused on chain ([tx](https://testnet.metalntwx.com/tx/0x2e92f9cb4549246f58b9b888881c258bf117c6233c1d8f126f4833ae6ae41871), [run](docs/runs/2026-11-03-main-run.md)). On 12 November a passkey account with two owners (the CFO's passkey and a labelled test passkey) changed the mandate only when both signed, and Alta refused a payment over its cap ([record](docs/runs/2026-11-12-faceid-onchain.md), [diagram](docs/diagrams.md#3-the-mandate-on-alta-bound-refused-raised-revoked)). [/alta](https://kit11.max-31b.workers.dev/alta) · [docs/metal-award.md](docs/metal-award.md)

## Verify it yourself in 3 commands

The quick start: under 2 minutes, no keys. Needs Node.js 22.20+ (or 24.5+; `.nvmrc` names the version CI uses) and git. `npm ci` downloads packages from npm; after that, no network and no keys.

```sh
npm ci                       # under a minute: the exact versions in the lockfile
npm run judge -- --check     # about 5 s: every page in CHECK_PATHS built from the main run's record, offline
npm run verify-approval      # under 1 s: the owner's real passkey approval of 7 November, checked with Node's crypto
```

<p align="center"><img src="docs/assets/readme/refusal.webp" width="600" alt="Live on /try, test money: the CFO signs EUR 1,850.00 with a passkey and it is paid; one cent changed is refused"></p>

> [!NOTE]
> **Verify it yourself, offline:** `npm run verify-approval` checks the real approval; change one cent in a copy and `npm run verify-receipt -- tampered.json` says NOT VALID. Below, the real output of both.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/terminal-verify-dark.svg"><img src="docs/assets/readme/terminal-verify-light.svg" alt="A terminal, animated: npm run -s verify-approval prints eleven ok checks and VALID for the owner's passkey approval of 7 November; then the amount is changed from 240.00 to 240.01 in a copy, and npm run -s verify-receipt -- tampered.json prints FAIL terms hash and NOT VALID. The real output, captured 15 Nov 2026; test money." width="100%"></picture>

<details><summary>What you should see (abridged)</summary>

```text
ok    /  200  63106 bytes
ok    /proof  200  138535 bytes
…
ok    signature          the ES256 signature verifies with the receipt's public key

VALID: docs/runs/2026-11-07-awx-1/receipt-P-0002.json
Proves: the holder of this public key signed exactly these terms, with the authenticator reporting user verification, on this site.
Does not prove: who holds the key, or that it was Face ID (no attestation is checked). A test world's terms: nothing real moved.
```

</details>

`npm run verify-receipt -- receipt.json`
checks any receipt of the same format. `npm run airwallex-trail` lists the Airwallex sandbox API calls in the run records it reads and re-checks, offline, that each transfer carries the hash the passkey signed (exit 1 on any mismatch; the same list is on [/airwallex/calls](https://kit11.max-31b.workers.dev/airwallex/calls)). Pay on [/try](https://kit11.max-31b.workers.dev/try), download the proof (JSON), and check it on [/verify](https://kit11.max-31b.workers.dev/verify) in your browser, or with `npm run verify-bundle -- purser-proof.json`: the same checks, the same code, no server ([samples](docs/proof/)).

The full suite, `npm test` (about 8 to 9 min on a laptop): **15663 tests passing**, 45 skipped, in 1393 files (the last full run, on commit `76f857b9`, 4 Dec 2026: [summary](docs/assets/test-summary.json)), on stand-ins for Airwallex, Alta and Claude. The skipped ones run only on local D1 (`npm run test:d1`). Two kinds of line in its output are expected noise, not failures: Node's "ExperimentalWarning: SQLite is an experimental feature" and "try-sign: a live agent call failed" (a test that checks the fallback when the model is down).

`npm run test-count` writes that count from the last full run; `npm run test:coverage` measures coverage per area. The coverage badge is from a separate, earlier coverage run on commit `7d42f9209` (10,229 passed, 6 failed, each fixed after it, 5 skipped: [coverage.md](docs/evidence/coverage.md)). CI runs these checks on every push, with CodeQL and gitleaks; the CI badge at the top shows the result of the latest run on main.

<details><summary><b>Where things are</b>: the folders</summary>

| Folder | What it holds |
|---|---|
| `src/` | Purser itself: the agents, the policy and its checks, the rails (Airwallex, Alta, Visa via Airi), the ledger |
| `cloud/` | Purser Cloud on Cloudflare Workers: the console, its API, /try and the engine |
| `worker/` | The public site's Worker (kit11): the pages and the relay for the dashboard and passkey approvals |
| `docs/` | The runs and their records (`docs/runs/`: ids, amounts, timestamps), the long description, security, claims |
| `test/` | The tests (`npm test`, vitest) and the browser checks (`test/browser/`) |
| `contracts/` | The Solidity contracts used on Alta testnet, with their ABIs |
| `examples/` | The Dispute desk, reusable by any seller on Alta |
| `scripts/` | Charts, changelog and other generators |

</details>

## Try it in 2 minutes

1. **Pay an invoice yourself:** [kit11.max-31b.workers.dev/try](https://kit11.max-31b.workers.dev/try). A test company of your own; Claude reads a sample invoice, you approve the exact terms with your own passkey, it is paid on a simulated bank and booked. Change what you signed: refused.
2. **Look around a company:** [Purser Cloud as a guest](https://purser-try.max-31b.workers.dev/), then *Try as guest*: the demo company's dashboard and books, read-only, made-up data, test money.
3. **Ask your own AI:** add the remote MCP server `https://purser-try.max-31b.workers.dev/mcp` and choose the demo company (public token `purser-demo-read-only`): ask "what's waiting for the CFO?". It reads; it cannot approve or pay ([Connect any AI](#more)). Everything else Purser connects to, each labelled: [Connect Purser to anything](docs/integrations/README.md).

**From code, the same question:** the TypeScript and Python clients ([sdk/typescript](sdk/typescript/README.md), [sdk/python](sdk/python/README.md)), no dependencies. TypeScript: `npm install purser-client`; Python: not on PyPI yet, so the snippets run from a clone. As pasted they read purser-try's demo company; your own key needs the read scope. Neither can approve, nor [`withPurserGuard`](sdk/typescript/README.md#use-with-agent-frameworks).

```sh
git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents purser && cd purser   # the history holds old films: fetch only what you check out
export PURSER_BASE_URL=https://purser-try.max-31b.workers.dev
export PURSER_API_KEY=purser-demo-api-read-only   # the demo's public read-only key; yours: pck_..., never in code
```

```ts
// quickstart.ts, in the clone: npx tsx quickstart.ts
import { Purser } from "./sdk/typescript/src/index.js";
const purser = Purser.fromEnv();
for await (const i of purser.invoices({ status: "waiting_cfo" }))
  console.log(i.id, i.vendor, i.currency, i.total, "waits for the CFO");
```

```python
# quickstart.py, in the clone: python3 quickstart.py
import sys; sys.path.insert(0, "sdk/python")
from purser_client import Purser
purser = Purser.from_env()
for i in purser.invoices(status="waiting_cfo"):
    print(i["id"], i["vendor"], i["currency"], i["total"], "waits for the CFO")
```

## The business hypothesis

Not validated with customers yet: 2 finance conversations (a CFO and a bank finance professional, quoted, anonymous); more in progress; no pilots, no revenue. Every line below is a hypothesis except the cited source.

- **The problem:** when an AI agent pays today, its limit lives in a prompt it can be talked out of, or in a month-end review that finds the money after it has left. ([problem.md](docs/business/problem.md#what-goes-wrong))
- **Who buys:** the finance team of a small company or scale-up that already banks with Airwallex and lets AI agents pay; the CFO uses it and decides. ([model.md](docs/business/model.md#who-buys-and-who-uses-it-hypothesis))
- **Pilot pricing:** Starter €49 a month (100 invoices, then €0.25 each); Business from €249 a month; a small fee per payout. A hypothesis. ([model.md](docs/business/model.md#pilot-pricing-hypothesis))
- **Why now:** Airwallex wrote on 5 October 2026 that agents moving money need limits enforced "through underlying infrastructure rather than prompts" ("Agentic banking starts with governance", source S1). ([problem.md](docs/business/problem.md#why-now-sourced))
- **Why Purser:** it builds on Airwallex's own card controls and Alta's mandates, and adds what sits on top: one CFO policy for card and chain, approvals signed over the exact terms, a hash-chained audit log. ([model.md](docs/business/model.md#risks-and-what-we-do-not-know))

**Why not Airwallex's own approvals?** Purser signs the exact terms with the CFO's passkey before the API call, enforces per-agent limits across Airwallex and Alta, and can additionally require Airwallex's approval workflow (`IN_APPROVAL` handled, [src/airwallex/approvals.ts](src/airwallex/approvals.ts)). Live in the sandbox, 10 and 12 Nov: Airwallex held a payout signed by a labelled test passkey `IN_APPROVAL` until the owner approved it in Airwallex's web app; then `PAID`, settlement simulated ([run](docs/runs/2026-11-12-airwallex-two-locks-paid.md)).

<details><summary><b>Questions judges ask</b></summary>

- **Can an agent bypass Purser?** Only routes connected to Purser are protected. An agent pays through the routes Purser governs (the company's Airwallex account, through Purser, and the agents' Alta mandates); a wallet, card or key it can reach outside Purser is not governed by it.
- **What is the moat if the code is open source?** The code is MIT: anyone may run it. What a company would pay for is the hosted service: the rails kept current with Airwallex and Alta, the CFO's policy, passkeys and audit log operated for it, and support. A hypothesis, not tested with customers.
- **Why not an existing spend or AP tool?** They control a person with a card, or review an invoice after it is paid. Purser sits before the payment for an AI agent: code holds the agent's limit, and above it the CFO signs the exact terms, which the rail then carries.
- **Why isn't this just Airwallex?** Purser runs on Airwallex and uses its own controls. It adds what sits on top for agents: one CFO policy across Airwallex and Alta, a passkey over the exact terms before the API call, and a hash-chained audit log.
- **Are you ASVS Level 2 certified?** No: the document is a self-assessment, not a certification and not an audit. Claude wrote it for the maintainer from the code, and nobody independent has verified it.
- **What does "55 attacks on the payment path stopped" mean?** The zero-trust harness, 4 Dec: our own attacks on Purser's real code, each with part of the system in the attacker's hands; rails, model and phones simulated. Each of the 55 was stopped; money moved in 0. An internal test, not an independent penetration test.
- **What does the one-cent test prove, and what not?** It proves that an approval signed over one set of terms is refused for any other: the amount changed by one cent after the CFO signed, refused on the signed hash before any transfer was made (test money, on /try). It does not prove who holds the passkey, that it was Face ID, or anything about a route outside Purser.

Also on [/security](https://kit11.max-31b.workers.dev/security#judge-questions).

</details>

## More

**Project health**, live ([every badge and chart](docs/badges.md)):

[![OSV-Scanner: live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/osv-scanner.yml?branch=main&style=flat-square&labelColor=0b1730&label=OSV-Scanner)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/osv-scanner.yml?query=branch%3Amain)&nbsp;[![Nightly evidence: live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/nightly-evidence.yml?branch=main&style=flat-square&labelColor=0b1730&label=nightly%20evidence)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/nightly-evidence.yml)&nbsp;[![Dependabot updates: live](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/dynamic/dependabot/dependabot-updates?style=flat-square&labelColor=0b1730&label=Dependabot)](https://github.com/agamemnon-coder/x402-business-agents/network/updates)&nbsp;[![Last commit: live](https://img.shields.io/github/last-commit/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/commits/main)&nbsp;[![Commit activity: live](https://img.shields.io/github/commit-activity/m/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/graphs/commit-activity)&nbsp;[![Open issues: live](https://img.shields.io/github/issues/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/issues)&nbsp;[![Open pull requests: live](https://img.shields.io/github/issues-pr/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents/pulls)&nbsp;[![Top language: live](https://img.shields.io/github/languages/top/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1730&color=2563eb)](https://github.com/agamemnon-coder/x402-business-agents)&nbsp;[![Node.js: package.json engines](https://img.shields.io/badge/node-%5E22.20.0%20%7C%7C%20%3E%3D24.5.0-2563eb?style=flat-square&labelColor=0b1730)](package.json)

**[The demo (3:15)](https://youtu.be/gEUm8RlhZac)**, the video in the submission (its thumbnail is at the top) · test money only

More videos: [the Purser Cloud 1.5 film (1:54)](https://youtu.be/RXZt1NoXEG4) · [the film, under the hood (3:29)](https://youtu.be/PNLuqhRzVfE) · test money only

| Topic | In one line | Where |
|---|---|---|
| Gallery | The pages and the console, as screenshots | [docs/gallery.md](docs/gallery.md) |
| Visa Award | Purser's Visa Award entry: Visa Intelligent Commerce through Airwallex's Airi, sandbox | [docs/visa-award.md](docs/visa-award.md) |
| Enterprise | What a finance team gets beyond the demo, test money today | [docs/enterprise.md](docs/enterprise.md) |
| See it | The hands-on demo as a clip, and each page's first screen | [docs/see-it.md](docs/see-it.md) |
| How it works in 5 files | The five files that make a payment safe, and the policy's worst case | [docs/how-it-works.md](docs/how-it-works.md) |
| Proof in numbers | The charts, drawn from the run records | [docs/charts.md](docs/charts.md) |
| Connect any AI | Connect Claude or any MCP client to the demo company's books: it reads and proposes, never approves or pays | [docs/mcp.md](docs/mcp.md) · [docs/connect-any-ai.md](docs/connect-any-ai.md) |
| Connect to anything | Every way in or out, each labelled, with a quickstart: rails, AI over MCP, the API and webhooks, no-code tools, accounting, Peppol, chat | [docs/integrations/README.md](docs/integrations/README.md) |
| Built after the kit | What was built after the kit (test environment, test money) | [docs/built-after-the-kit.md](docs/built-after-the-kit.md) |
| Who does what | Who built what, and what each partner runs | [docs/who-does-what.md](docs/who-does-what.md) |
| What's live, what's simulated | Every run, live or simulated, with its record (one column per rail in [Built with](#built-with)) | [docs/in-depth.md](docs/in-depth.md#whats-live-whats-simulated-run-by-run) |

- **Read:** [docs/in-depth.md](docs/in-depth.md) (each judging criterion, the live runs with every id, real versus mock) · [docs/README.md](docs/README.md) (docs by reader) · [docs/diagrams.md](docs/diagrams.md) · [docs/claims.md](docs/claims.md) (each claim's source) · [docs/runs/](docs/runs/) (dated run logs) · [docs/controls.md](docs/controls.md) · [docs/security.md](docs/security.md) · [security/](security/README.md) (Purser Security)
- **Partners:** [docs/metal-award.md](docs/metal-award.md) and [docs/airwallex.md](docs/airwallex.md) (what Purser uses from each) · [The Visa TAP note](docs/submission/long-description.md#visa): built and verified against Visa's public reference verifier; not eligible Visa tooling for this hackathon (Visa, 5 Nov)
- **Run and build:** [docs/run-it.md](docs/run-it.md) (live, with sandbox keys and an Alta RPC) · [docs/payables.md](docs/payables.md) (the invoice inbox, built after the submission; code in [src/ap](src/ap)) · [skills/purser-spend/SKILL.md](skills/purser-spend/SKILL.md) (for outside agents) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
- **Plans and questions:** [ROADMAP.md](ROADMAP.md) (what comes next) · [GitHub Discussions](https://github.com/agamemnon-coder/x402-business-agents/discussions) (questions and ideas) · [security advisories](https://github.com/agamemnon-coder/x402-business-agents/security/advisories) (published advisories; report a vulnerability privately: [SECURITY.md](SECURITY.md))
- **Site:** [Hands-on demo](https://kit11.max-31b.workers.dev/try) (a test company of your own, test money) · [The replay of the main run of 3 November](https://kit11.max-31b.workers.dev/replay) (under Proof, not in the menu) · [/security](https://kit11.max-31b.workers.dev/security)
- **Releases:** [the latest release](https://github.com/agamemnon-coder/x402-business-agents/releases/latest) (Sigstore-signed; [verify one](docs/security/README.md#verify-a-release)) · [CHANGELOG.md](CHANGELOG.md) (every pull request, generated from git) · [release notes](docs/releases/) · [`v1.0-submission`](https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.0-submission) (8 November, the hackathon submission)
- **Submission:** [docs/submission/README.md](docs/submission/README.md) (the submission text, with the short Description) · [docs/submission/long-description.md](docs/submission/long-description.md) (the long form it replaced)
- **Pilot or partnership:** **[Become a Founding Partner →](https://kit11.max-31b.workers.dev/business#pilot)**

All money here is test money: the Airwallex sandbox and Alta testnet. Licence: MIT.
