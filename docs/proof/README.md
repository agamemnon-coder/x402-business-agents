<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Proof bundles

**The file /try hands over on Paid and on the one-cent refusal, so anyone can check the payment without trusting our server.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Format: purser.proof-bundle/v1](https://img.shields.io/badge/format-purser.proof--bundle%2Fv1-007f78?style=flat-square&labelColor=0b1c2c)](../../src/proof/bundle.ts)&nbsp;[![Checks: 7, the same in the browser and offline](https://img.shields.io/badge/checks-7%2C_browser_and_offline-007f78?style=flat-square&labelColor=0b1c2c)](#check-one)&nbsp;[![Tamper matrix: from badges/tamper-matrix.json](https://img.shields.io/badge/tamper_matrix-894%2F894_refused-007f78?style=flat-square&labelColor=0b1c2c)](../evidence/tamper-matrix.md)&nbsp;[![Samples: one paid, one refused](https://img.shields.io/badge/samples-1_paid_%C2%B7_1_refused-007f78?style=flat-square&labelColor=0b1c2c)](#the-two-samples-here)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[What it holds](#what-it-holds) · [Check one](#check-one) · [The two samples](#the-two-samples-here) · [/verify](https://kit11.max-31b.workers.dev/verify) · [Tamper matrix](../evidence/tamper-matrix.md)

</div>

| At a glance | Record |
|---|---|
| Format `purser.proof-bundle/v1`: the signed terms, the passkey's signature, the decision, the ledger entries | [src/proof/bundle.ts](../../src/proof/bundle.ts) |
| **7 checks**, the same code in the browser and offline | [/verify](https://kit11.max-31b.workers.dev/verify) · `npm run verify-bundle` |
| **2 samples** from the live /try, 15 Nov 2026: EUR 1,850.00 paid; EUR 1,850.01 refused | [try-paid.json](try-paid.json) · [try-refused.json](try-refused.json) |
| Every signed field of both samples (and of the other signed files committed here) changed by one step: every changed copy refused, 0 accepted | [tamper-matrix.md](../evidence/tamper-matrix.md) · `npm run tamper-matrix` |

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/payment-life-wide-dark.svg"><img src="../assets/payment-life-wide-light.svg" alt="One payment's life: invoice, read by Claude, checked by Purser's code, the exact terms hashed, signed by the CFO's Face ID, checked again by the rail's own control, paid, booked. Sandbox and testnet runs, test money." width="100%"></picture>

## What it holds

In the live demo on Home it is "Save the proof" (in the full demo, "Download the proof (JSON)"); the format is `purser.proof-bundle/v1`.

- the signed terms, their canonical JSON (RFC 8785) and its SHA-256;
- the WebAuthn assertion (authenticatorData, clientDataJSON, signature) and the passkey's public key (COSE), with the rpId;
- for a payment approved with two signatures, the post-quantum one over the same terms (ML-DSA-87) and its public key (`pq_approval`);
- the engine's decision (both layers' words);
- the payment's ledger entries and the ledger's head;
- for a refusal, the terms that were asked, and their hash.

There are no secrets and no personal data: a test company and test money only.

## Check one

| Where | How |
|---|---|
| In a browser | Drop it on [/verify](https://kit11.max-31b.workers.dev/verify): no server call; WebCrypto, and the site's own ML-DSA code, on your device |
| Offline | `npm run verify-bundle -- docs/proof/try-paid.json`: exit 0 when every check passes, 1 when one fails |

Both run the same code. The checks:

1. The SHA-256 of the canonical terms equals the file's hash.
2. `clientDataJSON.challenge` equals that hash.
3. The authenticator data's first 32 bytes are SHA-256 of the rpId, and its flags say "user present" and "user verified".
4. The ES256 or RS256 signature verifies over `authenticatorData ‖ SHA-256(clientDataJSON)` with the public key.
5. The decision names the signed hash.
6. A refusal's asked terms hash differently, so the signature cannot cover them.
7. Every ledger entry balances and hashes as posted.
8. When the file carries one, the post-quantum signature verifies over the same terms; without one it says the passkey signed alone.

```mermaid
flowchart LR
  F["purser-proof.json<br/>from /try"] --> C1["1 · terms hash"]
  C1 --> C2["2 · challenge = hash"]
  C2 --> C3["3 · rpId, user present<br/>and verified"]
  C3 --> C4["4 · passkey signature"]
  C4 --> C5["5 · decision names<br/>the signed hash"]
  C5 --> C6["6 · a refusal's asked terms<br/>hash differently"]
  C6 --> C7["7 · ledger entries<br/>balance and hash"]
  C7 --> OK["VALID<br/>exit 0"]
  C1 & C2 & C3 & C4 & C5 & C6 & C7 -.->|any check fails| NO["NOT VALID<br/>exit 1"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  class C1,C2,C3,C4,C5,C6,C7 purser
  class OK ok
  class NO stop
```

## A second verifier

The checks above are one piece of code, so a bug in it would be in both the browser and the command line. A second
verifier, written separately from the format and these checks, is held to the same verdict:
[src/proof/verifyIndependent.ts](../../src/proof/verifyIndependent.ts). It shares none of the first one's code paths:

| Step | The first (/verify, `npm run verify-bundle`) | The second |
|---|---|---|
| Shape | hand-written type tests | zod |
| SHA-256, base64url | WebCrypto, `atob` | `node:crypto`, `Buffer` |
| COSE key | a hand-written CBOR reader | @simplewebauthn's CBOR decoder |
| ES256, RS256 | WebCrypto, a hand-converted DER signature | @noble/curves P-256 over the DER signature; `node:crypto` for RSA |
| Purser's Ed25519 + ML-DSA-65/87 | WebCrypto, and the ML-DSA verifier handed in | @noble/curves Ed25519, @noble/post-quantum ML-DSA |

[test/proof-verifier-differential.test.ts](../../test/proof-verifier-differential.test.ts) runs both over the two
samples, bundles signed in the test (ES256, RS256 and ML-DSA-65 passkeys; unsigned, and countersigned by Purser with
Ed25519 + ML-DSA-65 and + ML-DSA-87), every change the tamper matrix makes to them, and 2,420 seeded random changes
anywhere in the files, some countersigned again by Purser after the change. They must give the same verdict, the same
answer on every check both make, and the same state for Purser's signature. Downgrades both refuse: the ML-DSA half
taken off, the suite relabelled, another company's key, a passkey signature replayed over other terms.

What it found (12 December 2026): the first verifier's ledger balance counted each line's amount with `| 0`, so 413.5
cents counted as 413, and 2^32 cents as 0. The entry's hash still failed, so no changed file was accepted, but the
balance check said so wrongly. Each line's amount must now be whole, non-negative cents (`pvCent`). The second
verifier does not check the STARK proof, the AP2 mandate chain or the AI provenance a bundle may carry; each has its
own verifier.

## The two samples here

`try-paid.json` and `try-refused.json` come from the deployed site, on 15 November 2026:

- paid at 04:26:10 UTC and refused at 04:26:16 UTC (each file's `made_at`);
- one run of the live /try, https://purser-try.max-31b.workers.dev/try, so the rpId is `purser-try.max-31b.workers.dev`;
- a fresh test company, on the simulated bank (test money; ids such as `tr_5`), signed by Chromium's virtual passkey (user verification on);
- the clean sample invoice, EUR 1,850.00 to Bergtex Textil GmbH (a test supplier), paid; then the same signature sent with EUR 1,850.01, refused.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/anim/one-cent-dark.svg"><img src="../assets/anim/one-cent-light.svg" alt="Animated: one changed cent breaks the signature. EUR 1,850.00 to Bergtex Textil GmbH hashes to f168e40f…ec5d, which the CFO's passkey signed: paid. The same signature sent with EUR 1,850.01 hashes to aa4e2b59…0aca: refused. The /try samples of 15 Nov 2026, test money." width="100%"></picture>

Both pass every line on the live [/verify](https://kit11.max-31b.workers.dev/verify) and with `npm run verify-bundle`.
`npx tsx test/browser/proof.check.ts --live --write` makes them again; without `--live` it runs the same walk on this
machine, on `localhost`.
