<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# After post-quantum: removing trust

**There is no stronger algorithm after post-quantum. The next step is to need less trust: in a single party, in a claim, in the code, in the machine, in whoever sees the data, in whoever keeps the records.**

[The idea](#the-idea) · [Six ways to remove trust](#six-ways-to-remove-trust) · [What Purser has and what is next](#what-purser-has-and-what-is-next) · [What none of this does](#what-none-of-this-does)

</div>

*An explainer for the owner, 4 December 2026. Test money only, as everywhere in Purser.*

## The idea

Post-quantum cryptography replaces the algorithms a quantum computer would break (RSA, elliptic curves) with ones it is
not known to break (ML-KEM, ML-DSA, SLH-DSA). Purser has done most of that ([post-quantum.md](post-quantum.md)). Once
it is done, there is no further "stronger algorithm" to move to: ML-DSA-87 and SLH-DSA are already the top of the
standards, and a longer key does not help against a stolen key, a lying server or a bug.

What is left is **trust**: every system still believes someone. Today Purser believes that the engine that calls the
bank sends what it says and reports what the bank answered; that the code does what it claims; that the machine runs
that code; that whoever computes on a figure may see it; and that nobody rewrote the records. The next level is to
replace each of those beliefs with something checkable. Six techniques do that, each for a different belief.

## Six ways to remove trust

| Technique | It replaces trust in... | With... |
|---|---|---|
| **Multi-party computation (MPC)** | one party holding a key or a session | a computation no single party can run alone |
| **Zero-knowledge proofs** | someone's word that a rule was met | a proof anyone can check, revealing nothing else |
| **Formally verified code** | tests that sample inputs | a machine-checked proof that the code is right for every input |
| **Attested hardware** | the operator of a machine | a signed measurement, by the chip, of exactly what runs |
| **Fully homomorphic encryption (FHE)** | whoever computes on the data | computing on ciphertexts that party cannot open |
| **Transparency logs** | whoever keeps the records | an append-only public log in which a rewrite is visible |

None of them is post-quantum by nature: each still rests on some cryptography, and part of the work below is making
that part post-quantum too.

## What Purser has and what is next

| Technique | Where Purser already has it | What is next |
|---|---|---|
| MPC | Threshold signing: FROST 2-of-3 for Ed25519 ([key-custody.md](key-custody.md)) and a 2-of-3 threshold ML-DSA prototype ([threshold-mldsa.md](threshold-mldsa.md)); approval notaries, including partner notaries the owner does not run ([partner-notaries.md](partner-notaries.md)). **New:** MPC-TLS, a prototype in which the engine and a notary jointly hold the TLS session to the bank, so neither alone can send a request or forge the bank's answer, and a third party can check a receipt of what the bank said ([mpc-tls.md](mpc-tls.md)) | The bank credential itself behind a quorum of notaries ([bank-key-quorum.md](bank-key-quorum.md), merged; MPC-TLS is its complement, not a copy); MPC-TLS on TLS 1.3 when TLSNotary ships it; threshold ML-DSA once NIST standardises one |
| Zero-knowledge | A STARK proof per payment that it met the company's committed policy, hash-based and so post-quantum, verified offline in about 20 ms ([stark-proofs.md](stark-proofs.md)). MPC-TLS adds selective disclosure of the bank's answer (a proof of four fields, not the whole answer) | Prove the SHA-256 of the terms inside the STARK (today code binds it); combine the two: a STARK over the bank receipt's disclosed fields |
| Formally verified code | The payment state machine checked by TLC over 1,102,845 states ([formal-model.md](../evidence/formal-model.md)); the functions that decide whether money moves proven in Dafny for every input and tied to the TypeScript by a differential test ([formal-proofs.md](../evidence/formal-proofs.md)) | Extend the Dafny proofs to the execution guard's full re-check and to the parsers of untrusted text; verified cryptography where it exists (libcrux's ML-DSA, [libcrux-wasm.md](libcrux-wasm.md)) |
| Attested hardware | Verifiers for AMD SEV-SNP and Intel TDX, checked against the vendors' real certificates; a measured engine released only to an attested image, off by default ([confidential-notary.md](confidential-notary.md), [confidential-engine.md](confidential-engine.md)) | Rent a confidential VM and run the engine and one notary in it; no engine runs in a CVM yet |
| FHE | Limit checks on encrypted amounts: a partner checks amount <= limit without seeing either, BFV (lattice, so post-quantum), off by default ([fhe.md](fhe.md)) | SEAL's security update before any use beyond the prototype; a partner to run the evaluator |
| Transparency logs | The keys that can approve in an append-only log ([key-transparency.md](key-transparency.md)); every deploy's code manifest signed and in a public log ([code-transparency.md](code-transparency.md)); release signatures in Sigstore's Rekor ([release-verification.md](release-verification.md)) | Independent witnesses for the logs beyond Purser's own; the bank receipts of MPC-TLS in the same log, so a receipt cannot be withdrawn quietly |

## What none of this does

- It does not make a wrong rule right. A proof shows the policy was met, not that the policy is wise; the CFO's passkey
  over the exact terms stays the authority above the limit.
- It removes trust in one party at a time, and adds trust elsewhere: MPC trusts that the parties do not all collude,
  attested hardware trusts the chip vendor, a STARK trusts its hash function, Dafny trusts its model of the code.
- Most of it is prototype and off by default. Each page above says, figure by figure, what is built, what is measured
  and what is not in place. No auditor has tested any of it ([controls.md](../controls.md#not-in-place-summary)).
