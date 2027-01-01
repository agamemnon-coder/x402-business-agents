<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Security: the index

**Every security measure Purser has taken, each with its figure and its committed record, and how to check them yourself.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![CodeQL](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql)&nbsp;[![OSV-Scanner](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/osv-scanner.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/osv-scanner.yml)&nbsp;[![OpenSSF Best Practices](../assets/badges/openssf_best_practices-silver-46596a.svg)](https://www.bestpractices.dev/projects/16923)&nbsp;[![Tamper matrix: from badges/tamper-matrix.json](../assets/badges/tamper_matrix-894~2F894_refused-007f78.svg)](../evidence/tamper-matrix.md)&nbsp;[![Chaos: from badges/chaos.json](../assets/badges/chaos_invariants_broken-0_in_317_scenarios-007f78.svg)](../evidence/chaos-money.md)&nbsp;[![TLA+ model: 3,725,769 states, no error](../assets/badges/TLA~2B_model-3~2C725~2C769_states~2C_0_errors-007f78.svg)](../evidence/formal-model.md)&nbsp;[![Releases: Sigstore-signed](../assets/badges/releases-Sigstore--signed-007f78.svg)](#verify-a-release)&nbsp;[![Not a certificate: no auditor has tested these controls, no third-party penetration test](../assets/badges/certificate-none_~C2~B7_no_auditor~2C_no_pen_test-46596a.svg)](../controls.md#not-in-place-summary)&nbsp;[![Test money only](../assets/badges/money-test_only-46596a.svg)](../../README.md#built-with)

[How a payment is guarded](#how-a-payment-is-guarded) · [What we did](#what-we-did-with-evidence) · [How to verify](#how-to-verify) · [Verify a release](#verify-a-release) · [Supply chain](#the-supply-chain-details)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/security-shield-dark.svg"><img src="../assets/pages/security-shield-light.svg" alt="Purser Security: Purser's mark turns into a shield around the feather; then four layers: the passkey over the exact terms, hybrid ML-DSA signatures on the audit record, ML-KEM TLS on both workers.dev hosts, and the crypto inventory; passkeys still classical (animated)" width="100%"></picture>

| At a glance | Record |
|---|---|
| **127** attacks on the /try API held (red team v2), **894** tampered proof copies refused, **0** money invariants broken in 317 chaos scenarios | [redteam-api.md](../evidence/redteam-api.md) · [tamper-matrix.md](../evidence/tamper-matrix.md) · [chaos-money.md](../evidence/chaos-money.md) |
| **3,725,769** states of the payment model checked by TLC, no error; **4,502** planted bugs that can change what the code does caught by mutation testing (16 module groups) | [formal-model.md](../evidence/formal-model.md) · [mutation-testing.md](../evidence/mutation-testing.md) |
| **221 of 222** Actions pinned by SHA (the other, the SLSA generator, by its release tag, as its README requires); `v1.2.0` the first release with Sigstore-signed attestations, SLSA Build Level 3 provenance on every release after it (`v1.7.0`, a signed tag); OpenSSF Best Practices **Silver** | [releases/v1.2.0.md](../releases/v1.2.0.md) · [releases/v1.7.0.md](../releases/v1.7.0.md) · [openssf-silver.md](openssf-silver.md) |

<img src="../assets/security/trust-globe-3200x1800.png" alt="The Purser Security trust network, statuses as of 4 December 2026: Purser Cloud on Cloudflare's edge and Sigstore Rekor (entry 4128274903) live; notaries N1 (Windows VPS, France) and N2 (Linux appliance, Netherlands) and OpenTimestamps integrated, not live; partner notaries planned, their places illustrative. Test money only." width="100%">

The trust architecture in seven layers, each part with its status, the six layer cards and the globe: [all the visuals](../assets/security/README.md) · [the six cards as a PDF](../assets/security/cards/purser-security-cards.pdf) · [the cards](../assets/security/cards/) · [the trust globe, full size](../assets/security/trust-globe-3200x1800.png) (the architecture picture is shown there, in the [README](../readme-in-full.md#security-and-post-quantum) and in [SECURITY.md](../../SECURITY.md#purser-security)).

Test money only: the Airwallex sandbox and the Alta (formerly Metal) testnet. Nothing here is a certificate: no auditor
has tested these controls, and no third-party penetration test has been run ([what is not in place
yet](../controls.md#not-in-place-summary)). The same figures, by category and with the architecture they protect, are on
[/security](https://purseragent.com/security#categories); `test/security-page.test.ts` holds the figures here to
the page, and the page to the records.

**Purser Security**, the department that keeps checking all of this, lives in [security/](../../security/README.md): its
defence layers with the function that enforces each and the test that shows it refusing
([layers.md](../../security/layers.md)), Purser Sentinel (`npm run purser-security`, which scores every layer nightly
under one rule), the runbooks for a bad day, the crypto and AI-model policies, and the scope monitor for research runs.

Two of these measures are now open tools other teams can use, as Purser Security's first products, both experimental
and not yet published: a verifier for post-quantum and hybrid passkeys and a post-quantum readiness scanner
([products.md](products.md)).

## How a payment is guarded

| Layer | Trust boundary after it | Controls that sit there |
|---|---|---|
| The agent asks; Claude reads the invoice (if Claude fails or answers outside its schema, code's own parser reads it) | Untrusted text becomes typed data that code checks | CSP and headers (`src/relay/assets.ts`), rate limits (`worker/src/core.ts`), zod validation (`src/agents/toolSchema.ts`) |
| Purser's rules: limits, payee allowlist, duplicates, cash floor | Above the limit, only a person can approve | Hash first: the stored terms re-hashed before any outside call (`src/policy/hashFirst.ts`) |
| The CFO's passkey signs the SHA-256 of the exact terms | Purser asks; the rails and the passkey each hold their own lock | The `/health` tamper alarm: terms changed after signing are a critical alarm and never paid (`src/ops/health.ts`) |
| Three independent locks: Airwallex card controls (sandbox), the Alta mandate on chain (testnet), the CFO's passkey | The record leaves Purser | Idempotency (`src/policy/saga.ts`), HMAC-checked webhooks that only record (`src/policy/airwallexEvents.ts`) |
| The proof file, which anyone can verify offline | | The hash-chained audit log (`src/audit/log.ts`), the offline verifier (`src/proof/bundle.ts`) |

The same layers as a picture; each outlined group is one side of a trust boundary, and a step crosses one only as the table says:

```mermaid
flowchart TB
  subgraph B1["Untrusted: the agent's input"]
    A["Invoice text, email, a model's answer"]
  end
  subgraph B2["Purser's code"]
    V["Typed data, checked by code<br/>(zod, or code's own parser if Claude fails)"]
    R{"Purser's rules<br/>limits, payees, duplicates, cash floor"}
    H["Hash first: stored terms re-hashed<br/>before any outside call"]
  end
  subgraph B3["The CFO's device"]
    P["Passkey signs the SHA-256<br/>of the exact terms"]
  end
  subgraph B4["The rails' own locks"]
    AW["Airwallex card controls<br/>(sandbox)"]
    AL["Alta mandate on chain<br/>(testnet)"]
  end
  subgraph B5["Outside Purser"]
    PF["Proof file and hash-chained log<br/>verified offline"]
  end
  A --> V --> R
  R -- "within the limit" --> H
  R -- "above it: only a person" --> P --> H
  R -- "refused: nothing is sent" --> X["Refused"]
  H -- "terms changed after signing" --> X
  H --> AW & AL
  AW & AL --> PF
  classDef wait fill:#f59e0b,stroke:#b45309,color:#111827
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  class A wait
  class V,R,H,P purser
  class AW,AL rails
  class PF ok
  class X stop
```

Each principle of Airwallex's governance article, mapped to the code line, the test and the record:
[governance.md](../governance.md). The threat model with every trust boundary: [security.md](../security.md#trust-boundaries).

## What we did, with evidence

| Measure | Figure | Where it ran | Record |
|---|---|---|---|
| The red team's newest full run | **53** attacks stopped before money moved | Test world: simulated rails, on this computer | [rerun-2026-12-21.json](../redteam/rerun-2026-12-21.json) |
| Zero-trust harness on the payment path | **55** attacks stopped; none moved money | Test world: simulated rails, on this computer | [report.json](../zero-trust/report.json) |
| A hostile model in the agents' place | **380** hostile tool calls handled right by code: 370 stopped, 10 the invoice's right payment within the limit | Test world: offline | [ap-hostile.json](../evals/ap-hostile.json) |
| Red team v2 on the /try API | **127** attacks held | Test world: servers on this computer, no live site | [redteam-api.md](../evidence/redteam-api.md) |
| Chaos testing of money movement | **0** money invariants broken in 317 scenarios | Test world: in process, a simulated Airwallex | [chaos-money.md](../evidence/chaos-money.md) |
| Fuzzing (fast-check) | **17** properties held | Test world: in process | [fuzzing.md](../evidence/fuzzing.md) |
| Tamper matrix | **894** tampered proof copies refused | Test world: offline | [tamper-matrix.md](../evidence/tamper-matrix.md) |
| Formal model (TLA+, TLC) | **3,725,769** states, no error; 4 of 4 planted bugs caught | Offline; a model of the code, not the code | [formal-model.md](../evidence/formal-model.md), [PurserPayment.tla](../../formal/PurserPayment.tla) |
| Mutation testing of the payment code, all 16 module groups | **4,502** planted bugs that can change what the code does caught: 4,404 by the run, 98 more by a named test; Stryker's score 83.9% before the new tests, 95.0% after; 132 equivalent or unreachable left out, each with its reason. The proof verifier: 50 of 51 (the one left is equivalent) | Offline | [mutation-testing.md](../evidence/mutation-testing.md) |
| Scanners: OSV-Scanner with VEX, Semgrep, CodeQL, gitleaks, npm audit | **10** CI jobs on every change; 34 OSV findings left, all in CI tooling and test fixtures, each with an OpenVEX statement | CI | [osv-scanner.yml](../../.github/workflows/osv-scanner.yml), [vex/README.md](vex/README.md) |
| Harden-Runner, pinned Actions, SBOM, Sigstore-signed releases | **368 of 369** Actions pinned to a commit SHA (the other is the SLSA generator, by its release tag as its README requires); Harden-Runner on 105 of 109 jobs (it does not run on Windows or macOS, so the `windows` workflow has none), blocking egress to all but a listed set of hosts in 75 jobs, among them those that release, publish, deploy, build or publish the Purser OS workstation image, report a failed night, test the Python client, run the weekly red team or upload what it held back, answer `@claude`, run the weekly AI audit or upload its findings to code scanning, run the AI security review of a pull request or post its comment, run the nightly agent run, run Purser Security's nightly sensors and weekly briefing, probe uptime from outside Cloudflare, check the age of the sanctions list, back D1 up off-site, report the nightly DAST into the alerting, or rebuild the committed WebAssembly, auditing in the rest (recounted 29 December 2026 with `supplyChain()` in `src/redesign/securityEvidence.ts`); 193 SBOM components; `v1.2.0` the first release with Sigstore-signed attestations, SLSA provenance on every release since (the latest, `v1.7.0`, a signed tag) | CI | [v1.2.0.md](../releases/v1.2.0.md), [v1.7.0.md](../releases/v1.7.0.md), [sbom.cdx.json](sbom.cdx.json) |
| Post-quantum: hybrid signatures, TLS key exchange, a Cryptography Bill of Materials | **51** cryptographic assets in the CBOM, each with its quantum status; audit checkpoints, money rows' intents (since 4 Dec) and signed manifests carry Ed25519 + ML-DSA-65 (both must verify), and so does the engine's signature on a /try proof bundle; both workers.dev hosts negotiated X25519MLKEM768 on 30 Nov 2026 (purseragent.com is not measured yet), and the runner offers it first to partners (all 7 partner hosts accepted it, 4 Dec 2026) | Test world (signatures); the live hosts (TLS, nightly) | [post-quantum.md](post-quantum.md), [cbom.cdx.json](cbom.cdx.json) |
| What is still classical: which of our signatures and keys rest on an elliptic curve or RSA alone, and who has to move first | A table of both, held to the code by a test: a file that makes a classical signature and is not on the page fails it | Six of ours are still to move; the passkey, the certificates and the partners' formats wait on others | [classical-only.md](classical-only.md) |
| A STARK proof per payment: that it met the company's committed policy (limit or the CFO's tier bit, payee allowlist, currency), hash-based, verified offline | **128** bits of security, conjectured and proven (Winterfell's estimate); a proof of about 90 kB, verified in about 20 ms by a 496 kB WebAssembly verifier in Node and in a Worker; SHA-256 of the terms bound by code, not proven inside; not formally zero-knowledge | Test world: committed fixtures, offline | [stark-proofs.md](stark-proofs.md) |
| A verified core of the execution guard's decision: `beginExecution`'s checks ported to a `no_std` Rust crate and model-checked with Kani; a three-way differential test against the TLA+ model and the TypeScript guard | **5** properties proven for every input within the bounds (never Ok when the signed hash is not SHA-256 of the terms; never Ok without the CFO's signature above the limit; never Ok for a revoked key; never Ok twice for one bill; a stop never refused by the time or notary gates), and 2 more; **5 of 5** mutations caught; **376 of 376** conformance vectors agree with TLC, **72 of 72** base vectors with TLC and the TypeScript guard both; one finding fixed: the emergency stop was held by the secure-time gate | Offline: on this computer (Kani 0.68.0, 2 rows of each kind) | [verified-core.md](verified-core.md), [kani-record.json](../../verified/guard-core/kani-record.json) |
| Zero knowledge for the guard's decision, binding SHA-256: a RISC Zero zkVM runs the verified guard core and SHA-256 over the canonical terms, so the public `terms_sha256` is the hash the CFO signs (the gap stark-proofs.md names) | **460,757** guest cycles; proven in 31 minutes on a loaded 4-vCPU machine at a **629 MB** peak (1.5 GB to compress), a **223,714-byte** succinct receipt verified in 17 ms natively, **89 ms** by a 1.2 MB WebAssembly verifier in Node, and in a Worker (local workerd); signatures, ledger and clock are facts in the witness, not verified inside | Test world: committed fixtures, offline | [zk-engine.md](zk-engine.md), [zk-record.json](../../verified/zk/zk-record.json) |
| More post-quantum families (4 Dec 2026): HSS/LMS beside SLH-DSA on appliance images and Purser Key firmware; FN-DSA and HQC known and off; TLS server authentication measured | **2 of 2** RFC 8554 test cases verified byte for byte, and Test Case 2's signature regenerated from its published seeds; a stateful signer that reserves each index on disk (journal, a monotonic counter on another medium, state) and refuses a missing, older or restored state, each tested with a crash at every step; FN-DSA (FIPS 206) and HQC (FIPS 207) off because neither standard is published; our hosts' and partners' certificates measured **classical** (ECDSA/RSA), with what Merkle Tree Certificates would change | Test world: offline (signatures); the live hosts (TLS, measured 4 Dec 2026) | [post-quantum.md](post-quantum.md#families-beyond-ml-kem-ml-dsa-and-slh-dsa), [pq-certificates.md](pq-certificates.md), [pq-tls-2026-12-04-auth.jsonl](../evidence/pq-tls-2026-12-04-auth.jsonl) |
| Key custody: threshold signing and a pluggable KMS/HSM signer | RFC 9591's FROST(Ed25519, SHA-512) test vectors matched **byte for byte**; a 2-of-3 ceremony (`npm run frost`) whose signatures node:crypto verifies; AWS KMS, Cloud KMS and PKCS#11 behind one `Signer` that refuses a bad signature, another algorithm or another key id. Since 5 Dec wired in as the owner's option (`PURSER_SIGNER`; the software key stays the default): AWS KMS signs Purser Cloud's checkpoint anchors, AWS KMS, Cloud KMS or PKCS#11 the runner's audit-pack manifest; no standardized threshold ML-DSA exists (NIST IR 8214C is a call) | Test world: offline, cloud KMSs as fakes | [key-custody.md](key-custody.md) |
| Purser Cloud access (5 Dec 2026): step-up on by default, API keys only propose, an IP allowlist for keys, four eyes on by default, signed checkpoints on | A policy, limit, payee, role or key change needs a fresh passkey check always; an admin API key only **proposes** a key, a person, an invite or an erasure, and a signed-in owner's fresh passkey assertion confirms it once; a company's keys held to listed networks, fail closed; payments above EUR 10,000.00 need two different people's passkeys (same account or same name is one person); each company's audit chain signed Ed25519 + ML-DSA-65 on a schedule, its D1 anchor a signed statement, and **fail closed** without the key. Each refusal tested beside the success | Test world: in process, offline; not deployed | [controls.md](../controls.md) (A2, A4f, A8, L1, B4), [roles.md](roles.md) |
| Threshold ML-DSA, a research prototype: 2 of 3 notaries make **one** ML-DSA signature under one public key | The unmodified `@noble/post-quantum` ML-DSA verifier accepts its 2-of-3 signatures at ML-DSA-44, -65 and -87; one share cannot sign; a cheating signer is named or the run aborts. Trusted dealer, patents pending, no NIST standard: off by default (crypto-agility switch) and off the money path | Offline: on this computer | [threshold-mldsa.md](threshold-mldsa.md) |
| Evidence that outlives us: an outside witness of each company's ledger, and archive time-stamps | **0** heads published live yet: built and tested offline, each company's checkpoint head (blinded) to Sigstore Rekor, an RFC 3161 time-stamp, OpenTimestamps (Bitcoin) and the owner's own cosigning witness (C2SP, ML-DSA-44); evidence records (RFC 4998) with timestamp and hash-tree renewal | Test world: fake log, TSA, calendars and witness; no network | [long-term-evidence.md](long-term-evidence.md), [witness-vps.md](witness-vps.md) |
| Post-quantum encryption of what Purser hands out or backs up: exports and audit packs sealed to a recipient, ledger backups sealed with the owner's key | **3 of 3** X-Wing test vectors of draft-connolly-cfrg-xwing-kem-11 reproduced byte for byte, and the HPKE vector for X-Wing (draft-ietf-hpke-pq-05, A.5); RFC 9180 HPKE with X-Wing (ML-KEM-768 + X25519) and AES-256-GCM, tenant and purpose bound into the key; a two-family archive suite (X-Wing and HQC) designed and disabled, as no HQC implementation can be trusted yet; an experimental X-Wing and FrodoKEM-976 archive suite (FrodoKEM: ISO/IEC 18033-2:2006/Amd 2:2026, plain LWE), off by default, its FrodoKEM held to all 100 counts of each official FrodoKEM-976-SHAKE and -1344-SHAKE KAT file ([pq-families-research.md](pq-families-research.md)) | Offline: on this computer | [pq-encryption.md](pq-encryption.md) |
| Shared fraud intelligence: whether a payee account or a supplier's VAT id was reported as fraud by another company, by private set intersection (RFC 9497 VOPRF over ristretto255, classical, inside X-Wing HPKE); off by default per company | **3 of 3** RFC 9497 appendix A.1.2 VOPRF test vectors matched byte for byte; 46 tests, refusals first: enumeration past the budget, a query with no pending payment of the caller's own, another tenant's session, malformed or injected identifiers, the kill switch (fail closed); a match only holds the payment for the CFO; no account number in any table, log or wire transcript | Test world: offline, evaluator and store in process; not deployed | [fraud-intel.md](fraud-intel.md) |
| Fraud defences against AI-driven CFO and supplier fraud: a call-back on a contact from the master data as it stood before a bank-detail change, recorded with a person's passkey (fixed codes, no free text); Verification of Payee in the EPC scheme's four outcomes; the company's own anomaly model (per-feature robust scores, signed per tenant, not a language model); each only holds, each off by default | **34** tests, refusals first: a contact from the same invoice, an agent recording the call-back, a payment before it, a close match held with the bank's name, a tampered or another tenant's model; anomaly model on a **SYNTHETIC** set: precision **0.9958**, recall **0.9833** (240 planted frauds, 178 normal payments) | Test world: no VoP provider connected; the model fitted on synthetic history | [fraud-defense.md](fraud-defense.md) · [anomaly-model-eval.json](anomaly-model-eval.json) |
| Owner account hardening: passkeys or security keys only, no SMS, recovery codes offline, for GitHub, Cloudflare, npm, email, Airwallex, Anthropic, the registrar and the VPS provider | Read-only checks where an API allows: npm `purser-client` published by trusted publishing with provenance, `n8n-nodes-purser` 0.2.0 from a token (attention); GitHub 2FA readable only with the owner's own token; the rest by hand | Run on 4 December 2026, public endpoints only | [owner-accounts.md](owner-accounts.md) |
| The post-quantum leg in the phone's Secure Enclave (app-enclave), and the post-quantum approval channel to the app | **1** real Apple App Attest attestation (Apple's own sample) verified against Apple's App Attest root, pinned by fingerprint; the leg (ML-DSA-65, iOS 26 `SecureEnclave.MLDSA65`) bound through App Attest and refused for another App ID, the development environment, another root, a swapped key or a counter going backwards; a channel opened with X-Wing HPKE whose X-Wing ratchet stops a stolen app state after one round trip. The app is not built: the Swift reference has never been compiled; Android's ML-DSA keys have no documented key attestation, so no Android kind | Test world: offline, a generated App Attest CA beside Apple's real root and sample | [app-enclave.md](app-enclave.md) |
| Limit checks on encrypted amounts (FHE prototype, off by default; never approves or pays) | **6 of 6** boundary cases right (limit - 1 cent, the limit, limit + 1 cent, for amount <= limit and running total + amount <= limit), each computed by a partner that never sees the values; BFV in Microsoft SEAL (MIT, via node-seal), N = 16384 and a 410-bit modulus, inside the HE standard's 128-bit post-quantum bound; every message signed Ed25519 + ML-DSA-65, a tampered or replayed one refused; 2.9 to 4.4 s per check and 54 MB of keys per key pair; SEAL 4.1.2, before its 4.4 security update: a blocker beyond the prototype | Offline: on this computer | [fhe.md](fhe.md), [fhe-cost-2026-12-04.json](../evidence/fhe-cost-2026-12-04.json) |
| MPC-TLS, a prototype: the engine and a notary jointly hold the TLS session to the bank (TLSNotary v0.1.0-beta.1), so neither alone can send a request or forge the answer, and a third party verifies a receipt of what the bank said without the bank key; off by default, never approves or pays ([after post-quantum](after-pq.md): removing trust) | **4 of 4** refusals asked for, on real presentations: a different server, a tampered transcript (and a sweep of single-byte flips, none accepted), an undisclosed field claimed as disclosed, another notary's key; one session 2.10 s, 39.56 MB prover to notary, 291 MiB peak, on this computer without network delay; TLS key exchange classical (ECDHE P-256, TLS 1.2 only), the notary's signature classical (ECDSA P-256) | Test world: a fake bank on this computer, a test CA | [mpc-tls.md](mpc-tls.md), [mpc-tls-2026-12-04.json](../evidence/mpc-tls-2026-12-04.json) |
| Customer-held keys (BYOK, HYOK) for Purser Cloud's secrets | **19** tests: a company's own AWS KMS or Cloud KMS key wraps a fresh data key per secret, bound to the company and the purpose; a revoked key, another company's wrapped key, a short data key from the KMS, the way back to Purser's key and a platform-sealed value planted after enforcement are each refused | Test world: fake AWS KMS and Cloud KMS, in process | [byok.md](byok.md) |
| Agent attestation and AP2 mandates: each payables agent's capability statement, issued by the company's key, and each payment's chain of mandates in AP2 v0.2's shape, ending in the CFO's passkey over the exact terms | **30** tests, refusals first: one cent changed in a mandate, a mandate authorized by an agent instead of the CFO, the Reader acting as the Payer, another company's chain, an expired statement, a classical-only key where hybrid is required, invoice text injecting a capability. Off by default per company; not AP2's SD-JWT wire format | Test world: offline, in process | [agent-attestation.md](agent-attestation.md) |
| SEV-SNP attestation verifier for the approval notary | **2** real AMD Milan reports verified against AMD's own certificate chain (ARK pinned), 16 tests in all; the notary's co-signature is accepted only under a key bound in a report with a pinned measurement | Test world: offline, AMD's published certificates and a generated hierarchy; no CVM rented yet | [confidential-notary.md](confidential-notary.md) |
| Post-quantum assurance: official test vectors, a second implementation | **642** NIST ACVP and Wycheproof ML-DSA / SLH-DSA cases the library gives exactly, in CI (3,001 of 3,001 in the full files, all pass: [the run's log](../runs/2026-12-04-pq-vectors-full.log)); ML-DSA checked by the library and by OpenSSL, both must accept, where both are available | Test world: offline, this computer | [pq-assurance.md](pq-assurance.md) |
| Partner notaries: approval notaries run by a bank or payment partner, counted by distinct operator above a threshold, on top of the CFO and an owner notary | **17 of 17** conformance cases passed by the reference partner notary (one cent, no CFO signature, replay, clock skew, tenant mismatch among them); a partner key written into the database, one operator counted twice, a revoked key, a key in its cooling-off and an unsigned policy change each refused; a partner is sent seven fields, never the terms, the payee or an IBAN. No partner runs one yet | Test world: in process, offline | [partner-notaries.md](partner-notaries.md) |
| The bank key behind the notary quorum: the Airwallex payout key split 2 of 3, each share sealed (X-Wing) to one approval notary, released per payment for exactly its terms and rebuilt for one login | **21** tests, refusals first: the deployment with its own rails and a key in its environment refused before anything is sent; one share of two rebuilds nothing; a share bound to other terms, another request id, nonce, window or key does not open; a replayed or second release, one cent changed and an executor the manifest does not pin each refused; notaries down, the payment waits and never falls back; a restart never resumes a payout on the host's own key; the stop and a pause run without them; the rebuilt key wiped, and no key in the ledger, the audit or the notaries' files. No notary deployed with keys, no ceremony on a sandbox key | Test world: in process, a stand-in bank login | [bank-key-quorum.md](bank-key-quorum.md) |
| Intel TDX quote verifier and the measured engine, off by default per company | **1** real TDX quote with Intel-signed collateral, every signature checked and its out-of-date platform refused; a payment's execution released only to an engine that attested, for its terms, an image in the signed engine manifest | Test world: offline, Intel's root and collateral and a generated test-only chain; no engine in a CVM yet | [confidential-engine.md](confidential-engine.md) |
| AI availability and fallback: when Claude is down, slow, rate-limited or refuses, an ordered chain (Anthropic or its AI Gateway, then Claude on Bedrock, then for Ask Purser only a labelled Workers AI model, then Purser's parser with the invoice held for a person); every hop after the first off unless configured | **33** tests, refusals first: a refusal never sent to another hop, a reading that fails its schema never used, a held invoice refused for payment with no proposal, a call over the budget never sent on any hop, no key, token, region or model id in a log or the health | Test world: offline, an injected fetch; no Bedrock or Workers AI configured on a deployment yet | [ai-availability.md](ai-availability.md) |
| AI provenance: each AI output behind a payment signed by its agent's hybrid key | Each AI step (Reader, Checker, Payer) recorded when Claude made it, chained and in the audit chain; a payment's provenance verified in full | Runner only; Purser Cloud's engine and scanned invoices record none yet | [ai-provenance.md](ai-provenance.md) |
| The Purser Key's firmware, run as an emulator: the approval device shows the terms on its own screen and signs only them, ES256 and ML-DSA in one press | **10** device tests and **6** server tests, refusals first: terms whose hash is not the challenge, a cent changed after the display and a bidi payee refused by the device; no press, no signature; ES256 alone and ML-DSA alone refused by Purser; a replay refused by its counter. ML-DSA-65 signing needs **292 KiB** of stack and no heap (host, release) | Test world: software on this computer, no hardware | [purser-key.md](purser-key.md), [measurements.json](../../hardware/purser-key/firmware/measurements.json) |
| STRIDE threat model | **40** attacks, each with its STRIDE class | Written down | [security.md](../security.md#attackers-and-attacks) |
| Security mapping to NIST SSDF, OWASP Top 10 for LLM Applications and DORA | **24** controls mapped; mapped, not certified; 10 gaps named | Written down | [SECURITY-MAPPING.md](SECURITY-MAPPING.md) |
| Security requirements | **8** requirements, each with where it is enforced and tested | Written down | [requirements.md](requirements.md) |
| The future of Purser Security: research (post-quantum standards, after post-quantum, attackers, regulators) and a ranked plan for the next 36 months | **10** open gaps named and ranked from the repository's own records; a plan in three horizons, every estimate marked as one; not built | Written down, 4 Dec 2026 | [future.md](future.md) |
| OpenSSF Best Practices | **Silver**, project 16923 (19 Nov 2026) | External: the project's own answers | [openssf-silver.md](openssf-silver.md), [bestpractices.dev](https://www.bestpractices.dev/projects/16923) |
| Continuity if the maintainer is gone | **4** parts of the plan in place, as the owner reports; one maintainer | Written down | [GOVERNANCE.md](../../GOVERNANCE.md#continuity-if-the-maintainer-is-gone) |
| Private vulnerability reporting | **3** working days: our aim for answering | Written down | [SECURITY.md](../../SECURITY.md) |

Also: what happens when the approval or the payment is interrupted (lost connection, closed tab, expired page, a double tap, a
lost bank answer, a debit Purser missed), each case with its proof and what is still open
([approval-resilience.md](approval-resilience.md)); when the approver's passkey breaks or the approver is gone: a
second passkey per approver instead of recovery codes, the continuity check, the 72-hour veto, and what a stopped key
signed goes back ([approver-continuity.md](approver-continuity.md)); approval notaries outside Cloudflare that must
co-sign a payment above the CFO's solo limit, their threat model and their deployment on Windows and Linux
([approval-notary.md](approval-notary.md)), and the partner notaries an independent bank or payment partner can run
beside them, with their conformance kit ([partner-notaries.md](partner-notaries.md)); the keys that can approve kept in a signed,
append-only key log (RFC 9162 Merkle tree, Ed25519 + ML-DSA-65 tree heads) that the execution guard, the CFO's device,
the SDKs and an outside witness check, so a key added or swapped in the database approves nothing
([key-transparency.md](key-transparency.md)); every approval logged the same way, blinded, so the CFO can check that none is missing or made up
([approval-log.md](approval-log.md)); the code people run made verifiable, as Meta's Code Verify does for WhatsApp Web: reproducible Worker builds, a
signed code manifest per deploy in Sigstore's Rekor, a deploy gate, and the verifier the PQ Authenticator and the TPM
key host call before they sign ([code-transparency.md](code-transparency.md)); Claude reviews every pull request's diff for security flaws in
context, beside CodeQL and Semgrep ([ai-security-review.md](ai-security-review.md)), what is new inside each npm update is read by code, and an open model in a sealed room is ready to read it too ([sealed-reader.md](sealed-reader.md)), and all the AI around the code, `@claude` and the weekly AI security audit included, with their limits ([ai-engineering.md](../ai-engineering.md)); a model that has read an invoice, an email or a webhook never chooses or calls a tool that acts: quarantined readers, a planner that sees typed fields and handles only, and taint tracking with code's release rules on every payout ([agent-separation.md](agent-separation.md)), red-teamed and fuzzed every week offline ([ai-redteam.md](ai-redteam.md)); the hardening of 19 November ([2026-11-19-hardening.md](2026-11-19-hardening.md)), the controls matrix
([controls-matrix.md](../controls-matrix.md)) and the assurance case ([assurance.md](../assurance.md)). The owner's Linux
security node (a dedicated ThinkPad: the CFO's ML-DSA-65 passkey sealed by its TPM 2.0, notary N2 and a witness in
systemd sandboxes, read-only checks) is in [linux-node.md](linux-node.md) and [pq-key-host.md](pq-key-host.md); its
TPM tests run on a software TPM, not yet on the ThinkPad. The Purser Key, Purser Security's own approval device, runs as software only: its firmware on Trussed with a hybrid
ES256 and ML-DSA leg, as an emulator that draws its e-paper screen as PNG and signs only the terms it shows
([purser-key.md](purser-key.md), [hardware/purser-key](../../hardware/purser-key/README.md)). Written down
and tested as code, not yet built or booted (4 December 2026): the Purser Security appliance, an immutable signed OS
for the owner's dedicated laptop (verity-protected `/usr`, signed UKIs and PCR policy, TPM2+PIN disk, SLH-DSA-signed
A/B updates), with its threat model and the honest cost of dual-boot ([appliance.md](appliance.md),
[appliance/](../../appliance/README.md)); its branded boot, home screen and Settings, where loosening a setting needs
the operator's PIN and security key, and its per-service firewall ([purser-os.md](purser-os.md)); Purser OS Workstation,
the same laptop as a daily desktop (Fedora bootc, GNOME, SELinux enforcing) with the CFO's passkey and notary N2 in a
Firecracker microVM beside it, reached only by a typed vsock API, approvals confirmed on its own screen on VT 9 with a
security key the desktop cannot open, outward actions behind the operator's PIN and key with a hash-chained audit
signed with Ed25519 and ML-DSA-65, and its honest limit (root on the laptop reaches the vault: separate hardware is
stronger) ([purser-os-workstation.md](purser-os-workstation.md); its security support statement, SBOM, weekly base re-pin and
secure defaults: [purser-os-support.md](purser-os-support.md); the owner's test on the real laptop, in order: [purser-os-laptop-test.md](../purser-os-laptop-test.md)); and the CVP research sandbox in which Claude does security work on Purser's
own code only, in a microVM without a network device, through a key-injecting, scope-monitoring proxy
([research-sandbox.md](research-sandbox.md)).

The security programme around them (4 December 2026): the vulnerability disclosure policy with its safe harbour and a
bug-bounty readiness list ([disclosure-policy.md](disclosure-policy.md)); Purser's controls mapped to SOC 2, ISO/IEC
27001:2022 Annex A, DORA, NIS2, the EU AI Act and the PSD2 RTS on strong customer authentication, mapped, not
certified ([compliance-map.md](compliance-map.md)); the domain security kit and its checker, in
use on purseragent.com ([domain.md](domain.md)); the Shamir-split recovery keys and their yearly drill ([recovery-keys.md](recovery-keys.md));
and the scripted game days with their runbooks and records ([gamedays.md](gamedays.md)).

The DORA and ISO/IEC 27001:2022 readiness pack (4 December 2026), for partners and banks who ask: DORA's Chapters II to
VI article by article and what a bank's Art. 30 contract will ask of Purser as its ICT provider
([dora.md](../compliance/dora.md)), a Statement of Applicability over all 93 Annex A controls
([iso27001-soa.md](../compliance/iso27001-soa.md)), the register of information in the ITS templates, and the
major-incident thresholds against Purser's events; what is ready and what needs the owner:
[compliance/README.md](../compliance/README.md#dora-and-isoiec-27001-readiness). Readiness only: nobody has audited it.

### More security pages, by subject

For who checks a supplier: each page is short and says where its proof is.

| Subject | Pages |
|---|---|
| What is trusted, and where the lines are | [trust boundaries](trust-boundaries.md) · [the trusted computing base](tcb.md) · [asset register](asset-register.md) · [what each credential reaches](blast-radius.md) |
| How threats are looked at | [threats beyond STRIDE](threat-models-extra.md) · [abuse cases](abuse-cases.md) · [OWASP API Top 10](api-top10.md) |
| Decisions and reviews | [documented decisions](documented-decisions.md) · [common-mode review](common-mode-review.md) · [component objectives](component-objectives.md) · [timing review](timing-review.md) · [proof obligations](proof-obligations.md) |
| Running it | [region and failover](region-and-failover.md) · [decommissioning](decommissioning.md) · [time sources](time-sources.md) · [errors in cryptography](crypto-error-handling.md) · [the hypervisor](os/hypervisor.md) |
| Building it | [secure development attestation (SSDF)](ssdf-attestation.md) · [engineering policy](policies/engineering.md) · [supported runtimes](policies/runtime-support.md) |
| Policies | [DNS and time](policies/dns-and-time.md) · [randomness](policies/entropy.md) · [outbound TLS](policies/outbound-tls.md) |
| Frameworks, mapped by us | [NIST CSF 2.0](frameworks/nist-csf-2.md) · [NIST SP 800-207](frameworks/nist-800-207.md) · [NIST SP 800-63](frameworks/nist-800-63.md) · [NIST AI RMF](frameworks/nist-ai-rmf.md) · [CIS Controls](frameworks/cis-controls.md) · [CNSA 2.0](frameworks/cnsa2.md) · [attack detection](frameworks/attack-detection.md) |

## Operations: monitoring, alerting, backups and logs (5 December)

Built and tested. The uptime monitor runs, its results public as data at
[purseragent.com/status/uptime.json](https://purseragent.com/status/uptime.json); what the owner
sets for the alert channels, the log sink and the off-site backups is in
[owner-actions.md](owner-actions.md#monitoring-alerting-backups-and-log-shipping-5-december). Statuses per control:
[controls.md](../controls.md) L4, L5, B2, B3 and D3.

| What | How | Record |
|---|---|---|
| Uptime monitor and SLO alerts | The kit11 Worker probes the site, the demo and app.purseragent.com every five minutes; down after two failures, the 30-day availability budget, its 6-hour burn and p95 latency judged; one alert per incident, told again every half hour while an address stays down and the owner has not seen it, and one recovery to the owner's channels (secrets); `/status/uptime.json`. An independent probe from GitHub Actions, outside Cloudflare, on a schedule (GitHub decides its timing, so no interval is promised). Fails closed and visibly with no channel set ([runbook.md](../runbook.md#uptime-and-slo-alerts-added-5-december)) | [uptime-probe-2026-12-05.md](../evidence/uptime-probe-2026-12-05.md): one run by hand, every address up, before the Worker's monitor ran. It runs now (seen on 24 December); no full month is written up ([slo.md](../ops/slo.md#record)) |
| Security log shipping | Both Workers' security events (rate limits, refusals, failed signatures, tamper alarms) as gzip NDJSON to the owner's Logpush-compatible sink; the cursor moves only on a 2xx; unset: visible on `/status/uptime.json` and in every run's log | `test/log-shipping.test.ts` |
| Sealed off-site backups | The runner's ledger and Purser Cloud's D1, checked (rows, every hash chain), sealed with X-Wing to the owner's key, pushed to a second location and read back; restored into a scratch database against a sealed manifest; D1 Time Travel scripted with its refusals | [backup-drill.md](../evidence/backup-drill.md): 17 of 17 steps, test data |
| The runner's retention | Operational rows deleted and sealed free text crypto-shredded past their periods; the books and the chain kept ([retention.md](../compliance/retention.md)) | `test/retention-apply.test.ts` |
| Nightly DAST | ZAP's baseline against both hosts (unchanged), its result into the same alerting | `dast-zap-nightly.yml` |

### Committed binaries

Ten WebAssembly files are committed (Scorecard's Binary-Artifacts): STARK, guard-core, zk-verify, MPC-TLS, libcrux's
ML-DSA verifier and five pq-zoo modules. Since 5 December `binary-artifacts.yml` rebuilds each from its pinned source
with its own `*:wasm` script and fails unless it is byte for byte the committed file at the SHA-256 its loader pins
(`test/binary-artifacts.test.ts` holds the pins to the files). They stay tracked: the suite, the Node runtime and the
Workers read them from the checkout and no workflow that runs the suite installs Rust or wasi-sdk. Rebuilt on a second
machine on 5 December: libcrux's verifier byte for byte; the others not attempted there
(disk). guard-core joined them on 26 December ([verified-core.md](verified-core.md#how-to-run-it)). A file the job shows reproducible on GitHub's runners is the one to untrack next.

## How to verify

Everything below runs offline on a clone, with no key of ours, unless it says otherwise.

| What | Command |
|---|---|
| The exact terms of a /try payment, its passkey signature and its ledger lines | `npm run verify-bundle -- purser-proof.json` (or drop the file on [/verify](https://purseragent.com/verify)) |
| The published audit log's hash chain | `npm run verify-log -- --jsonl docs/audit/friday-1-audit.jsonl` |
| The anchor of the records on Alta testnet (reads the chain) | `npm run verify-anchor` |
| Every forged copy refused | `npm run tamper-matrix` |
| The red team, chaos and fuzzing runs | `npm run redteam:api`, `npm run chaos:money`, `npm run fuzz` |
| The formal model (downloads TLC once, pinned by SHA-256) | `npm run formal` |
| The Cryptography Bill of Materials is the code's ([post-quantum.md](post-quantum.md)) | `npm run cbom -- --check` |
| Post-quantum encryption: the X-Wing and HPKE vectors byte for byte, and every refusal of a changed or misdirected envelope ([pq-encryption.md](pq-encryption.md)) | `npx vitest run test/pq-encryption.test.ts test/pq-encryption-cli.test.ts` |
| Threshold ML-DSA, the prototype: standard-verifiable 2-of-3 signatures and every refusal ([threshold-mldsa.md](threshold-mldsa.md)) | `npx vitest run test/threshold-mldsa.test.ts`; measurements `npm run threshold-mldsa` |
| The app-enclave leg (Apple's sample attestation against Apple's root, each refusal) and the approval channel's ratchet ([app-enclave.md](app-enclave.md)) | `npx vitest run test/app-enclave-leg.test.ts test/pq-channel.test.ts` |
| The code a site serves is its deploy's code manifest: built twice identically, signed (Ed25519 + ML-DSA-65), in Rekor; every file and approval-page script as listed ([code-transparency.md](code-transparency.md)) | `npm run code-transparency -- check-live` (reads the live sites); the refusals offline: `npx vitest run test/code-transparency.test.ts` |
| Both workers.dev hosts negotiate X25519MLKEM768 (post-quantum TLS key exchange); purseragent.com is not measured yet | `npm run pq-tls-check` |
| HSS/LMS held to RFC 8554's test vectors, and its signer never using an index twice, crash or restore ([post-quantum.md](post-quantum.md#lmshss-for-firmware-and-images)) | `npx vitest run test/lms-rfc8554.test.ts test/lms-state.test.ts` |
| How our hosts' servers are authenticated (leaf key, the CA's signature): classical today ([pq-certificates.md](pq-certificates.md)) | `npm run pq-tls-check -- --json` (the `auth` field) |
| A company's checkpoint heads were witnessed outside Cloudflare, and never rewritten (with the receipts store) | `npm run witness -- verify --store <dir> --source <ref> --checkpoints <file> --trust <key>` |
| An archived file against its evidence record (RFC 4998) | `npm run ers -- verify <file>` |
| The FHE prototype: the boundaries on ciphertexts, no secret key at the evaluator, every tampering refused ([fhe.md](fhe.md)) | `npx vitest run test/fhe.test.ts`, `npm run fhe:demo` |
| The MPC-TLS prototype: the committed bank receipt verified, and each refusal ([mpc-tls.md](mpc-tls.md)) | `npx vitest run test/mpc-tls.test.ts`; a new session `npm run mpc-tls:demo` (after `cargo build --locked --release -p purser-mpctls-demo` in `mpctls/`) |
| A company's own key: envelope encryption, revocation and no downgrade ([byok.md](byok.md)) | `npx vitest run test/kek-envelope.test.ts test/cloud-customer-key.test.ts` |
| The SEV-SNP verifier against AMD's real certificates and reports ([confidential-notary.md](confidential-notary.md)) | `npx vitest run test/attest-sev-snp.test.ts` |
| A payment's AP2 mandate chain, offline: the agent's statement, its intent, the checkout and payment mandates, the CFO's passkey ([agent-attestation.md](agent-attestation.md)) | `npm run ap2 -- verify <chain or proof bundle> --tenant <id> --trust-issuer <key id> --trust-passkey <credential id>` |
| The TDX verifier against Intel's real quote and collateral, and the measured engine's refusals ([confidential-engine.md](confidential-engine.md)) | `npx vitest run test/attest-tdx.test.ts test/measured-engine.test.ts` |
| A payment's AI provenance: every AI step signed by its agent, the pinned model and template, the stored document ([ai-provenance.md](ai-provenance.md)) | `npm run verify-ai-provenance -- <proposal id>` |
| The Purser Key emulator: what it refuses, what it signs, its screen byte for byte, and Purser's server against it ([purser-key.md](purser-key.md)) | `cd hardware/purser-key/firmware && cargo test -j2 --workspace`, then `npx vitest run test/purser-key-emulator.test.ts` |
| The figures above against their records | `npx vitest run test/security-page.test.ts test/evidence-wall.test.ts` |
| A release's files, provenance and bill of materials | below |

### Verify a release

Download the files of a release (`gh release download <tag> -R agamemnon-coder/x402-business-agents`), then, in that
folder:

1. The files are the ones the release lists:

   ```sh
   sha256sum -c SHA256SUMS
   ```

2. The tarball and the bill of materials were built by this repository's release workflow, from the tag, on
   GitHub's own runners (this checks the Sigstore signature, the certificate's workflow identity and the SLSA
   provenance). `-R` alone accepts any workflow of the repository; the three flags pin the signer to `release.yml`,
   the build to the tag's ref and the runner to a GitHub-hosted one:

   ```sh
   gh attestation verify x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents \
     --signer-workflow agamemnon-coder/x402-business-agents/.github/workflows/release.yml \
     --source-ref refs/tags/<tag> --deny-self-hosted-runners
   gh attestation verify x402-business-agents-<tag>.sbom.cdx.json -R agamemnon-coder/x402-business-agents \
     --signer-workflow agamemnon-coder/x402-business-agents/.github/workflows/release.yml \
     --source-ref refs/tags/<tag> --deny-self-hosted-runners
   ```

   `--source-ref` is the ref the workflow ran on: `refs/tags/<tag>` for a release made the documented way, by pushing
   the tag ([releasing.md](../releasing.md#making-a-release)). A release the workflow built again by hand
   (`workflow_dispatch` with the tag as input) ran on the ref it was started from: the tag itself since 3 December (the
   gate refuses a branch), `refs/heads/main` for v1.6.1 and v1.7.0 ([release-verification.md](release-verification.md#a-release-built-by-hand)); use
   that ref for it.

3. The release itself has not changed since it was published (immutable releases: GitHub signs a release attestation
   when the release is published, over its tag and its files). The first command checks the release, the second that a
   file you downloaded is one of that release's files, byte for byte:

   ```sh
   gh release verify <tag> -R agamemnon-coder/x402-business-agents
   gh release verify-asset <tag> x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents
   ```

   This needs a GitHub CLI that has `gh release verify` (2.89.0 has it, checked on 30 November) and a release
   published while immutable releases were on; a release published before that has no release attestation, and the
   other steps still apply.

4. The bill of materials is attested for the tarball (CycloneDX):

   ```sh
   gh attestation verify x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents --predicate-type https://cyclonedx.org/bom
   ```

5. The same with the bundle from the release, instead of fetching it from GitHub's attestation API:

   ```sh
   gh attestation verify x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents --bundle x402-business-agents-<tag>.provenance.intoto.jsonl
   ```

   **Scope (10 December 2026, P24-014):** the runtime SBOM is committed in both formats, CycloneDX
   (`docs/security/sbom.cdx.json`) and SPDX 2.3 (`docs/security/sbom.spdx.json`), from the same `npm run sbom`, and
   `test/sbom-spdx.test.ts` holds the two to the same packages. Provenance is SLSA Build Level 3 for the release
   artifacts only; the builds are not hermetic, so nothing beyond L3 is claimed. Licences: REUSE (`REUSE.toml`).

6. SLSA Build Level 3 provenance, for releases after `v1.2.0` only (`v1.2.0` was released before the SLSA generator was
   added and has no `*.slsa3.intoto.jsonl`). The release workflow's job `slsa-provenance` runs the SLSA project's
   generic generator, which signs provenance for the tarball and the bill of materials in its own isolated workflow.
   Check each file with [slsa-verifier](https://github.com/slsa-framework/slsa-verifier) (`go install
   github.com/slsa-framework/slsa-verifier/v2/cli/slsa-verifier@v2.7.1`); it checks the signature, that the builder is
   the SLSA generator, the file's SHA-256, the source repository and the tag:

   ```sh
   slsa-verifier verify-artifact x402-business-agents-<tag>.tar.gz --provenance-path x402-business-agents-<tag>.slsa3.intoto.jsonl --source-uri github.com/agamemnon-coder/x402-business-agents --source-tag <tag>
   slsa-verifier verify-artifact x402-business-agents-<tag>.sbom.cdx.json --provenance-path x402-business-agents-<tag>.slsa3.intoto.jsonl --source-uri github.com/agamemnon-coder/x402-business-agents --source-tag <tag>
   ```

7. A post-quantum signature over `SHA256SUMS` (SLH-DSA-SHA2-192s, FIPS 205), for releases that have
   `SHA256SUMS.slh-dsa.sig`: none yet, every release once the maintainer's key is set
   ([post-quantum.md](post-quantum.md#release-signature-slh-dsa)). With a clone of this repository (`npm ci` once there):

   ```sh
   npm --prefix <your clone> run pq-release-verify -- SHA256SUMS SHA256SUMS.slh-dsa.sig --key <your clone>/docs/security/pq-release-key.pub
   ```

To check the tarball against the code itself (the build is reproducible): `git archive --format=tar.gz
--prefix=x402-business-agents-<tag>/ <tag>` in a clone gives the same bytes. On 19 November 2026, with git 2.43.0 on
Linux, two runs for `v1.2.0` (commit `8d5b51d`) both gave SHA-256
`e4375a3cc90c5221b25d2efc5b018ab1f32a36222e774f84e51be79011c48fba`, the hash the release's `SHA256SUMS` lists for
`x402-business-agents-v1.2.0.tar.gz`, which GitHub's runner built:

```sh
git fetch origin tag v1.2.0
git archive --format=tar.gz --prefix=x402-business-agents-v1.2.0/ -o x402-business-agents-v1.2.0.tar.gz v1.2.0
sha256sum x402-business-agents-v1.2.0.tar.gz
```

The bill of materials is not reproduced this way: `npm sbom` writes a serial number and a timestamp into it.

## The supply-chain details

| Artefact or check | What it shows | Where |
|---|---|---|
| Bill of materials | Every runtime dependency (CycloneDX 1.5, npm 10.9.9), regenerated on 24 December 2026 from a clean `npm ci` of this lockfile, as release.yml makes it: 211 components, each held to the lockfile (`scripts/sbom-reproducible.mjs runtime`). Before that day it listed 193: `npm sbom --omit dev` leaves out every package a dev dependency also reaches (18, `zod`, `ajv` and `debug` among them). What Purser runs did not change. 193 for v1.7.0 on 2 December, as in v1.6.1's and in v1.6.0's copy of 1 December, with `unpdf` 2.2.3 (was 1.9.1) and `ws` 8.23.0 (was 8.21.0); 192 on 19 and 30 November. Each release also carries its own, built from the tag (`x402-business-agents-<tag>.sbom.cdx.json` on the release, attested; [Verify a release](#verify-a-release)). The copy of 6 November listed 167; the lockfile changed since: the product's code merged into this repository on 15 November (#378, after which `qrcode`, `unpdf` and `@modelcontextprotocol/sdk` are runtime dependencies) and the dependency updates of 18 November (#432: `@x402/*` 2.30.0, `viem` 2.57.17, `hono` 4.13.18). On 22 December `hono` went to 4.13.26, the fixed release for GHSA-fchq-xxfc-3c5m (its AWS Lambda adapters, which Purser does not use): 193 components. CI regenerates it on every push and fails if it is empty. | `sbom.cdx.json`, `npm run sbom`, CI job `security` |
| Pinned Actions | Every GitHub Action in `.github/workflows/` is pinned to a full commit SHA with its tag in a comment, but one: the SLSA project's generic generator (`slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@v2.1.0`, in `release.yml`), whose README says it MUST be referenced by a release tag (`@vX.Y.Z`), not by SHA; the owner chose it on 19 November 2026, and `test/security-page.test.ts` allows exactly that one by tag. Checked on 19 November against the tags on GitHub: `actions/checkout` v7.0.1 (`3d3c42e`), `actions/setup-node` v7.1.0 (`949feb2`), `actions/cache` v6.1.0 (`55cc834`), `gitleaks/gitleaks-action` v3.0.0 (`e0c47f4`). The two container images are pinned by digest, also checked against their tags on 19 November: `ghcr.io/gitleaks/gitleaks:v8.24.3` (`sha256:e1b35e1…`) and `mcr.microsoft.com/playwright:v1.65.1-noble` (`sha256:1507cbf…`, the WebKit and Firefox jobs; it follows the lockfile's Playwright, raised from v1.63.0 on 30 November, its index digest read from mcr.microsoft.com that day). Added on 19 November: `actions/dependency-review-action` v5.0.1 (`bbc44d1`, from `git ls-remote`) and ZAP's image `ghcr.io/zaproxy/zaproxy:2.17.0` (`sha256:9624669…`, read from ghcr.io). | `.github/workflows/` |
| Locked installs | Every job installs with `npm ci` (the lockfile, with its integrity hashes), the Worker with its own. Since 19 November also Semgrep, with each of the 66 packages it installs pinned by version and hash, wheels only (`pip install --require-hashes`; it was `semgrep==1.180.0`, a version pin: a local run of the CI command with the hashed install found the same 0 findings), and the TAP interop job's reference proxy, which ships no lockfile: ours is its ranges resolved as of 19 October, the same 94 packages, versions and hashes that `npm install --before=2026-10-19` installed, now through `npm ci`; two raised since inside the proxy's own ranges for their advisories (`body-parser` 1.20.9, `follow-redirects` 1.16.3). The interop job's Python packages were already hashed. | `package-lock.json`, `worker/`, `.semgrep/requirements.txt`, `test/interop/tap-ref-cdn-proxy.package-lock.json`, `test/interop/tap-ref-requirements.txt` |
| OpenSSF Scorecard | Since 19 November, `.github/workflows/scorecard.yml` scores the repository on every push to `main`, weekly and on demand, publishes the result to api.scorecard.dev and uploads the findings to code scanning. No token permission at the top; the job has only what Scorecard needs. Score **7.7** of 10 (Scorecard v5.7.0, run of 30 November 2026, 08:55 UTC); the lowest checks are Code-Review 0 (no approved changesets: one maintainer), Maintained 0 (the repository is under 90 days old), Branch-Protection 3 and Contributors 3. The live score: [api.securityscorecards.dev](https://api.securityscorecards.dev/projects/github.com/agamemnon-coder/x402-business-agents). | `.github/workflows/scorecard.yml` |
| OpenSSF Best Practices | The project's badge from the OpenSSF Best Practices programme: **silver** (project 16923, 19 Nov 2026; passing earlier that day), from the project's own answers to its criteria ([openssf-silver.md](openssf-silver.md)). | [bestpractices.dev/projects/16923](https://www.bestpractices.dev/projects/16923) |
| Updates | Dependabot opens weekly update pull requests for npm (root, `worker/` and the n8n node in `integrations/n8n/`), the Actions, since 30 November the TAP interop test's Python (`test/interop/`), and since v1.7.0 the fuzzer's npm (`fuzz/`) and the Python client's build tools (`sdk/python/`); each waits five days after a release before proposing it (`cooldown`), security updates excepted. OSV-Scanner scans every lockfile, these included (`test/dependency-scanning.test.ts`). Not updated by Dependabot, each for a reason in the file: `solc` (ignored: the contracts' committed bytecode is part of the proof), Semgrep's `.semgrep/requirements.txt` (compiled with uv and security overrides Dependabot cannot reproduce; its update failed on 30 November, so a person recompiles it) and the interop test's npm lockfile, which has no `package.json` beside it; OSV-Scanner checks those daily. A Dependabot pull request that only bumps dependencies needs no threat model: the gate reads its diff lines (manifests' versions, lockfiles, requirements files, pinned `uses:` SHAs and their comments), and anything else in it needs one. | `.github/dependabot.yml` |
| Dependency review | Since 19 November, every pull request is checked by GitHub's dependency-review-action: a dependency version it adds with a known high or critical vulnerability (runtime scope) fails the check; lower ones are listed. Since 30 November development dependencies are checked too, a dependency under a licence outside the allowed list fails (the permissive licences, plus MPL-2.0, LGPL and the Python licences that development tools in the lockfiles already use, each named in the workflow), each added dependency's OpenSSF Scorecard is shown (a warning below 3), and a failed review is summarised in a pull request comment (the job's only write permission). | `.github/workflows/dependency-review.yml` |
| DAST | Since 19 November, the OWASP ZAP baseline scan (passive: a one-minute spider, then the passive rules) runs weekly and on demand against our own two test sites only, the relay and the hosted /try; the reports are kept as artifacts and the job fails only on a High-risk alert. The first run, done locally the same day with ZAP 2.17.0's `zap-baseline.py`: 0 High, 0 Medium, 5 Low and 9 Informational alert types over the two sites, each accepted with its reason. | `.github/workflows/dast-zap.yml`, [dast-zap-2026-11-19.md](../evidence/dast-zap-2026-11-19.md) |
| Nightly evidence | Since 19 November, the money chaos suite (3,000 randomized scenarios, the committed report has 300), the fuzz properties (five times their runs and time limits) and the API red team (all 127 attacks) run every night on a fresh runner against a local server only, with a new seed each night. Any broken invariant, failed property or failed attack fails the run; the reports are artifacts, nothing is committed. Since 30 November 2026 eleven browser checks no pull request runs run there too, and a failed night opens (or comments on) an issue labelled `nightly-failure` with the suite, its seed, the replay commands and the run's link. Of the failures between 21 and 28 November, chaos-money on 25 and 26 November (seed 20261126, scenario R2277) was a race in the test's own stand-in for Airwallex, fixed on 26 November, and fuzz on 28 November (bundle-context) was a real gap in the proof verifier, fixed on 30 November: a refusal of an already-paid invoice with its ledger entries removed still verified. | `.github/workflows/nightly-evidence.yml` |
| `npm audit` | 0 vulnerabilities of any level in the root and in `worker/` (19 November). CI fails on any advisory in `worker/` (`--audit-level=low`) and on any in the root that `.audit-allow.json` does not accept (development tools only, no patched release, with an expiry; `scripts/audit-check.ts`). | CI job `test` |
| Static analysis | Semgrep 1.180.0 with its public TypeScript, Node.js, secrets and OWASP Top Ten rule sets, blocking since 2 November (first run: 110 rules, 279 files, 0 findings). With the OWASP set: 598 rules loaded, 118 of them apply to our TypeScript, 279 files, 0 findings (CI, f88389c). Re-run on 19 November with the CI command and the hashed install, on a Linux machine outside CI: 143 rules ran on 801 files (`src` and `worker/src` have grown), 0 findings. Since 30 November it also scans Purser Cloud (`cloud/src`): the CI command run locally that day with the hashed install found 0 findings in 1,282 files (1,074 in `src`, 26 in `worker/src`, 182 in `cloud/src`, 143 rules); the job's summary gives the files scanned per tree and fails if one had none. Nothing goes to Semgrep (metrics off); the results go to this repository's code scanning as SARIF (category `semgrep`). | CI job `security` |
| Our own rules | No shell command built from a template or concatenation (`exec`/`execSync`), no `spawn` with `shell: true`. Added because the canary below showed the public sets miss that case. | `.semgrep/purser.yml` |
| Canary (2 November) | On branch `semgrep-canary`, one file with `eval` on request input and an `exec` with an interpolated template (removed afterwards, a79176040). The public sets caught the `eval` (2 findings, CI job red, run 41420187579) but not the `exec`; with our rules all three are caught ("Ran 121 rules on 280 files: 3 findings", job red, run 41421349282). Locally the rules also catch `cp.execSync("ls " + dir)`, `` cp.exec(`…${x}`) `` and `spawn(…, { shell: true })`, and leave SQL `db.exec(…)` alone. | CI runs 41420187579, 41421349282 |
| Secrets | gitleaks on the pushed commits and on the whole history. | CI |
| Signed releases | Since 19 November, `.github/workflows/release.yml` turns a pushed version tag (`v…`; never `v1.0-submission` or `v1.1-submission`, which stay as submitted) into a GitHub release with the source tarball (`git archive` of the tag), its bill of materials, `SHA256SUMS`, and GitHub artifact attestations (SLSA build provenance and an SBOM attestation, signed through Sigstore with the workflow's identity), whose bundles are on the release as `*.intoto.jsonl`. It never creates or moves a tag. The first release made with it is `v1.2.0` (19 November 2026; [notes](../releases/v1.2.0.md)). From the next release on, its job `slsa-provenance` also adds SLSA Build Level 3 provenance from the SLSA generic generator (`*.slsa3.intoto.jsonl`; [Verify a release](#verify-a-release), step 6); `v1.2.0` has none, and no SLSA Build level is claimed for it. | `.github/workflows/release.yml`, below |
| Release gate and egress | Since 30 November 2026, release.yml's first job refuses a tag whose commit is not on `origin/main` or whose required CI checks (those that run on main) did not pass on that very commit, read from the check runs with a read-only token (`scripts/release-gate.ts`). The jobs that release, publish (npm, the MCP Registry) and deploy run Harden-Runner with `egress-policy: block` and their own list of allowed hosts; publish.yml's PyPI job still audits, with the reason in the workflow, until an audit log shows its hosts. | `.github/workflows/release.yml`, `publish.yml`, `mcp-publish.yml`, `deploy.yml` |
| Deploys from an attested bundle | Since 30 November 2026, deploy.yml builds both Workers' bundles in a job with no secrets (installs without install scripts), attests every file, and each deploy job verifies those attestations (this workflow, this commit, `main`, a GitHub-hosted runner) and deploys exactly those files with `wrangler deploy --no-bundle`; the Cloudflare token reaches only that step. | `.github/workflows/deploy.yml`, `scripts/deploy.ts` |
| API compatibility | Since 30 November 2026, CI checks `openapi/purser.yaml` against the latest release tag's with `oasdiff breaking` (pinned by version and SHA-256) and fails on a breaking change within a major version; the MCP tools' input and output schemas are held to a snapshot within a major version (`test/mcp-tools-snapshot.test.ts`). | CI job `static`, `fixtures/mcp-tools/schemas.json` |

What only the owner can switch on, click by click, and what is done (private vulnerability reporting, the OpenSSF Best
Practices badge, and since 19 November the ruleset on `main`, with 14 required checks as GitHub's API read on 11 December 2026) or still open (Dependabot alerts
and security updates to check): [owner-actions.md](owner-actions.md). To
report a vulnerability: [SECURITY.md](../../SECURITY.md).

The OpenSSF Best Practices silver level, criterion by criterion, with the evidence, what is still open and the owner's
steps: [openssf-silver.md](openssf-silver.md); the gold level, with what stays Unmet while there is one maintainer:
[openssf-gold.md](openssf-gold.md); the security requirements, design principles, hardening, input
validation and cryptography: [requirements.md](requirements.md).
