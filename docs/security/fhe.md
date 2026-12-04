<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Limit checks on encrypted amounts (FHE prototype)

**A partner checks a payment amount, or a running total plus an amount, against its own limit without ever seeing either value. A prototype: off by default, never approves or pays, not on the money path.**

[![Boundaries: 6 of 6 right](https://img.shields.io/badge/boundaries-6_of_6_right-16a34a?style=flat-square&labelColor=1f2937)](#measured-costs)&nbsp;[![Status: prototype, off by default](https://img.shields.io/badge/status-prototype_%C2%B7_off_by_default-5996f9?style=flat-square&labelColor=1f2937)](#off-by-default-behind-the-switch)&nbsp;[![SEAL 4.1.2: before the 4.4 security update](https://img.shields.io/badge/SEAL_4.1.2-before_the_4.4_security_update-d97706?style=flat-square&labelColor=1f2937)](#limits)

[Use cases](#the-use-cases) · [Threat model](#threat-model) · [Choosing the library](#choosing-the-library) · [Scheme and parameters](#scheme-and-parameters) · [The circuit](#the-circuit) · [Integrity](#integrity) · [Measured costs](#measured-costs) · [Limits](#limits) · [The path to use](#the-path-to-use) · [Check it](#check-it)

</div>

Fully homomorphic encryption (FHE) lets a party compute on ciphertexts without the key that opens them. Here, Purser
(the **client**, the only holder of the secret key) encrypts an amount in integer cents; a partner (the **evaluator**)
computes `amount <= limit`, or `running_total + amount <= limit`, against a limit it holds itself, in the clear; Purser
decrypts the one-bit answer. The evaluator never sees the amount, the total or the answer. BFV, the scheme used, rests
on Ring-LWE, a lattice problem, so it is also post-quantum ([parameters](#scheme-and-parameters)).

Test money only. Nothing here moves money, approves a payment or changes a limit: above the CFO's limit a payment still
needs the CFO's passkey signature over the exact terms (`src/policy/approvals.ts`), and the prototype's answer is
advice to a person or a rule at most.

## The use cases

| | (a) A shared fraud service | (b) A partner notary's spend limit |
|---|---|---|
| Who evaluates | A partner, or a fraud service several companies share | A partner notary that co-signs approvals |
| What it holds in the clear | Its own thresholds (here one: `fraud.single-payment`, $10,000.00) | Its spend limit (here `notary.daily-spend`, $50,000.00) |
| What it receives, encrypted | The payment amount | The running total and the amount |
| What it computes | `amount <= limit` | `running_total + amount <= limit` |
| What it learns | That a check of this rule was asked, when, and the (fixed) sizes | The same |
| What the client learns | One bit per request, signed by the evaluator | The same |

Both are built and tested (`src/fhe/`, `test/fhe.test.ts`). (b) has a hard limit of its own: the client supplies the
encrypted running total, so the notary cannot tell whether it is the true one ([Limits](#limits)).

## Threat model

| Party | Trusted for | Not trusted for | What stops it |
|---|---|---|---|
| The evaluator (honest but curious) | Running the circuit it was given | Seeing amounts, totals or answers | BFV's IND-CPA security; it holds the evaluation keys only, never the secret key (no field for one, and a test that scans every byte it receives) |
| The evaluator (dishonest) | Nothing beyond its own answer | Signing a result that is not the circuit's | It can always lie about the bit: a signature proves who answered, not that the answer is right ([Integrity](#integrity)). A malformed result is refused and retires the client's key pair ([CPA-D](#limits)) |
| The network | Nothing | Changing, replaying or redirecting a message | Every message is signed (Ed25519 **and** ML-DSA-65) over SHA-256 digests of its parts; a response names the one request it answers; a request id is accepted once |
| The client (Purser) | The values it encrypts | n/a: it is the key holder | (b): a dishonest client can understate its running total ([Limits](#limits)) |

Out of scope: hiding which rule is checked, or when; side channels in the WebAssembly build; a compromised client host
(it holds the secret key).

## Choosing the library

Researched on 4 December 2026; each claim is from the page linked.

| | License | Maturity, version | JavaScript / WASM | Comparison cost |
|---|---|---|---|---|
| **Zama TFHE-rs** | [BSD-3-Clause-Clear](https://github.com/zama-ai/tfhe-rs/blob/main/LICENSE), which says "NO EXPRESS OR IMPLIED LICENSES TO ANY PARTY'S PATENT RIGHTS ARE GRANTED BY THIS LICENSE"; the [README](https://github.com/zama-ai/tfhe-rs#faq): "free to use under the BSD 3-Clause Clear license only for development, research, prototyping, and experimentation purposes. However, for any commercial use of Zama's open source code, companies must purchase Zama's commercial patent license", and "all Zama's technologies are patented" | First stable v1.0.0 in February 2025 (README); latest [releases](https://github.com/zama-ai/tfhe-rs/releases) 1.8.2 and 1.7.2 (19 Oct 2026); parameters with failure probability at most 2^-128 for the IND-CPA^D model (README, "Security model") | The [JS on WASM API](https://docs.zama.org/tfhe-rs/integration/js-on-wasm-api) is client-side: key generation, encryption and decryption, "However, it does not support FHE computations"; some parameter sets exceed WASM's 2 GB memory | `FheUint32` comparisons 35.0 ms, `FheUint64` 49.7 ms encrypted/encrypted; 24.1 and 35.4 ms against a clear value, on two 96-core AMD EPYC 9R45 ([benchmarks](https://docs.zama.org/tfhe-rs/get-started/benchmarks/cpu/cpu-integer-operations)) |
| **OpenFHE** | [BSD-2-Clause](https://github.com/openfheorg/openfhe-development/blob/main/LICENSE) | 1.6.1 (9 Oct 2026); BFV, BGV, CKKS, FHEW/TFHE-style Boolean schemes ([repository](https://github.com/openfheorg/openfhe-development)) | [OpenFHE-WASM](https://github.com/openfheorg/openfhe-wasm): "Work in Progress", "a subset of BGV, BFV, and CKKS", built from source with emscripten | Not measured here |
| **Microsoft SEAL** | [MIT](https://github.com/microsoft/SEAL) | 4.7.3 (28 Nov 2026); "Microsoft SEAL 4.4 is a critical security update" ([README](https://github.com/microsoft/SEAL)); 4.4.0 "Hardened untrusted deserialization" and fixed memory-safety defects ([CHANGES.md](https://github.com/microsoft/SEAL/blob/main/CHANGES.md)) | No bindings of its own: "Microsoft SEAL does not include any definitions at this time" (README, "Building for WebAssembly") | BFV/BGV exact integers; comparison is a circuit ([below](#the-circuit)) |
| **node-seal** | [MIT](https://github.com/s0l0ist/node-seal) | 7.0.0 (8 Nov 2025), the latest release on npm; its README: "Currently aligned with Microsoft SEAL 4.1.2". Its main branch has "Support Seal 4.7.2" (#168, 31 Oct 2026), not released | WebAssembly, Node and browsers, no build step, no dependencies | Measured [below](#measured-costs) |

**Chosen: node-seal 7.0.0 (SEAL 4.1.2), BFV.** It is the only one that is permissively licensed for a commercial
product, runs the computation in JavaScript, and fits this machine without a native build.

**License implication.** TFHE-rs would be the better engine for comparisons (its programmable bootstrapping makes them
cheap and allows an encrypted running total to be updated for ever), but Zama states that any commercial use needs its
commercial patent license, and Purser is a commercial product: code built on TFHE-rs could be used here only for
research, and would need that license (or rewriting) before it served a company. SEAL, node-seal and OpenFHE are under
MIT and BSD-2-Clause, which name no field-of-use or patent restriction; neither license has an express patent grant
either, and no patent search was done. Before production: a lawyer's review of both points.

`node-seal` is pinned exactly (`7.0.0`) as a **dev dependency**: nothing deployed imports `src/fhe/`, so the runtime
SBOM does not change. It moves to the runtime dependencies only with [the path to use](#the-path-to-use).

## Scheme and parameters

| | |
|---|---|
| Scheme | BFV (Brakerski/Fan-Vercauteren), exact arithmetic modulo t, with batching (N slots) |
| Ring dimension N | 16384 |
| Coefficient modulus q | 410 bits: seven 50-bit primes and one 60-bit special prime (`COEFF_BITS`, `src/fhe/params.ts`) |
| Plaintext modulus t | 65537 (a prime = 1 mod 2N: the smallest that allows batching at this N) |
| Secret, error | Ternary secret; SEAL's centered binomial error, standard deviation 3.2 |
| Security | The [HomomorphicEncryption.org Security Standard](https://homomorphicencryption.org/standard/) (v1.1, 21 November 2018), Table 2 (cost model BKZ.qsieve, an attacker with a quantum computer), secret in (-1, 1): **log q <= 411** at N = 16384 for 128-bit security. Table 1 (BKZ.sieve, classical) allows 438, which is what SEAL's `BFVDefault(16384)` uses; we take the post-quantum row. SEAL enforces the classical row when the context is made (`SecLevelType.tc128`) |
| Scheme id on the switch | `purser.fhe/bfv-n16384-q410-t65537/v1` (kind `fhe-scheme`) |

The CBOM lists it as `pke`, classical 128, NIST category 1: category 1 is that 128-bit estimate, not a NIST
evaluation (BFV is not a NIST standard). The standard's estimates are from 2018 lattice-estimator runs; a re-estimate
with today's lattice estimator (the tool TFHE-rs's README says Zama re-runs on each update) is part of [the path to use](#the-path-to-use).

## The circuit

`src/fhe/circuit.ts`. A value is 64 bits in a block of 64 slots, least significant bit first. For the evaluator's limit
L, let K = 2^64 - 1 - L. Then `amount <= L` exactly when `amount + K` does not carry out of 64 bits, and
`total + amount <= L` exactly when `total + amount + K` does not. The carry out of X + Y is a parallel-prefix tree of
(generate, propagate) pairs, g = x AND y, p = x XOR y: six rotate-and-combine steps (1, 2, 4, 8, 16, 32 slots), six
multiplications deep. For (b), one carry-save step first turns three operands into two (s = a XOR b XOR K,
c = majority(a, b, K), c shifted up one bit): one more multiplication. The result is 1 - carry in slot 0 and zero in
every other slot (a mask, so no partial sum of the limit's bits reaches the client), switched down to the last modulus
level: 238 KiB instead of 1.6 MiB, with 25 to 26 bits of noise budget left in every case measured.

The client checks the result before it believes it: the signature, that it answers its own open request and rule,
that it loads, that it has noise budget left, and that it decrypts to exactly 0 or 1 in slot 0 and 0 in every other
slot. Anything else is **refused**, never "within the limit".

## Integrity

FHE gives no integrity: BFV ciphertexts are malleable, and anyone with the evaluation keys can compute a valid
ciphertext of something else. So every message is a signed envelope (`src/fhe/envelope.ts`):

- a strict header (zod) naming its type, the scheme, what it answers, and the SHA-256 and length of each binary part;
- Ed25519 **and** ML-DSA-65 (FIPS 204, context `purser.fhe/v1`) over `purser.fhe/v1\n<type>\n` + SHA-256 of the
  canonical header: both must verify;
- the signer is pinned out of band and never taken from the message.

A receiver checks the gate, the frame's sizes, the header, the signer, both signatures, then each part's length and
digest, **before any byte reaches SEAL's loader**: SEAL 4.1.2 predates 4.4.0's hardened deserialization, so only bytes
from the pinned party are ever parsed. A response carries the id (SHA-256 of the signed message) of the one request it
answers; the evaluator accepts a request id once and refuses one more than five minutes from its clock.

What the signatures do not give: proof that the evaluator ran the circuit. A dishonest evaluator holding the evaluation
keys can compute a valid encryption of "1 in slot 0" from any request (multiply by zero, add one) and sign it. The
answer is as trustworthy as the evaluator, exactly as a plaintext check by that partner would be; what FHE adds is that
the partner never sees the values. Verifiable computation over FHE is research, not used here.

## Off by default, behind the switch

Two locks, both must open, asked first by every client and evaluator entry (`src/fhe/gate.ts`):

1. the crypto-agility switch lists `fhe-scheme:purser.fhe/bfv-n16384-q410-t65537/v1` (`src/config/cryptoAgility.ts`):
   removing it there, or `PURSER_CRYPTO_DISABLE=fhe-scheme:purser.fhe/bfv-n16384-q410-t65537/v1`, refuses it
   everywhere, naming the switch (`test/crypto-agility.test.ts` and `test/crypto-drill.test.ts` run its probe);
2. `PURSER_FHE_PROTOTYPE=1`, off by default: `npm run fhe:demo` sets it for its own process only, and the tests pass
   it to the parties they make; nothing else does.

## Measured costs

`npm run fhe:demo -- --out docs/evidence/fhe-cost-2026-12-04.json`, on 4 December 2026: one run on a shared 4-core
Intel Xeon @ 2.10 GHz with 16 GiB, load average 9.98 at the time, Node 22.23.5, WebAssembly on one thread. The times are
that run's, not a benchmark ([record](../evidence/fhe-cost-2026-12-04.json)).

| What | Size | Time |
|---|---|---|
| Context (WebAssembly compile, SEAL's precomputation) | | 3,064 ms |
| Secret key (stays with the client) | 1,048,664 bytes | |
| Relinearization keys, seeded, zstd (sent once) | 6,690,809 bytes | |
| Galois keys for 7 rotations, seeded, zstd (sent once) | 46,868,791 bytes | |
| The signed key envelope | 53,567,315 bytes | made in 1,803 ms; checked and loaded by the evaluator in 765 ms |
| (a) request: one encrypted amount, signed | 829,758 to 829,896 bytes | encrypt 29 to 73 ms |
| (a) evaluation | | 2,873 to 3,179 ms |
| (b) request: encrypted total and amount, signed | 1,654,436 to 1,654,627 bytes | encrypt 60 to 141 ms |
| (b) evaluation | | 3,405 to 4,388 ms |
| Response: one result ciphertext at the last level, signed | 243,267 to 243,374 bytes | decrypt and check 8 to 32 ms |
| Noise budget left in the result | 25 to 26 bits | |
| Peak resident memory of the whole demo | 767,090,688 bytes | |

All six boundary cases right ($9,999.99, $10,000.00 and $10,000.01 against $10,000.00; $42,500.00 plus $7,499.99,
$7,500.00 and $7,500.01 against $50,000.00); a flipped bit in a response and a replayed response both refused. For
scale only: TFHE-rs's own figure for an encrypted 64-bit comparison is 49.7 ms on 192 cores
([above](#choosing-the-library)); ours is a different scheme on one WebAssembly thread of a busy 4-core machine.

## Limits

- **SEAL 4.1.2.** node-seal's only npm release bundles SEAL 4.1.2, before the 4.4.0 critical security update
  (untrusted deserialization, memory safety). Mitigated, not removed: nothing is parsed before its signature verifies,
  so only the pinned counterpart's bytes reach the loader, inside the WebAssembly sandbox. **A blocker for any use
  beyond the prototype.**
- **No proof of honest evaluation** ([Integrity](#integrity)).
- **(b) trusts the client's running total.** The notary cannot check that the encrypted total is the true one. Keeping
  the total itself (adding each amount it saw) would need the sum's bits back after every addition: more depth each
  time, and BFV in SEAL has no bootstrapping to reset it. That needs TFHE-style bootstrapping (TFHE-rs, under its
  commercial license, or OpenFHE's native build), or a proof from the client.
- **CPA-D.** Exact FHE schemes, BFV included, are not secure against an attacker who sees decryption results of
  ciphertexts of its choosing: [Checri et al., CRYPTO 2024](https://eprint.iacr.org/2024/116) recover the key with "a few
  thousand ciphertexts as well as up to around a million evaluations/decryptions". The evaluator makes the result
  ciphertext, so the client's reactions must not become its oracle: the client never sends a verdict back, and the
  first malformed signed result retires its key pair (`retiredReason`, tested). Not done: rotating keys on a schedule
  or after a number of requests.
- **No circuit privacy.** The result's noise can depend on the evaluator's limit. Masking every slot but one and
  switching to the last level shrink what the client sees; noise flooding, which would hide it, is not done. And each
  answer leaks one bit about the limit by design: a client could find a limit in about 53 requests.
- **Not bound to the payment's terms.** A request names a rule, not `terms_sha256`.
- **Cost.** 54 MB of keys per client key pair, 3 to 4.4 s per check on one thread. Batching would amortise it (8192
  slots per row hold 128 blocks of 64), not done.
- **Not audited**, by anyone.

## The path to use

1. A node-seal (or own emscripten) build of SEAL 4.4 or later, reproducible in CI, pinned by hash.
2. Bind each request to the payment's `terms_sha256`, and record the evaluator's signed answer as advisory evidence in
   the audit log, never as an approval.
3. Key rotation per day and per request count; a re-estimate of the parameters with the current lattice estimator.
4. For (b), decide who holds the running total, and with what: client proofs, or bootstrapping (a licensed TFHE-rs,
   or OpenFHE as a native service).
5. Batching, and a partner's evaluator as a service with the size caps and replay store it has here.
6. A lawyer's review of the licenses and patents, and an outside review of the protocol.

Until then it stays a prototype: off, and refused by the switch the moment it is removed from the list.

## Check it

```sh
npm run fhe:demo                                  # the six boundary cases, a tampered and a replayed response
npx vitest run test/fhe.test.ts                   # boundaries, no secret key at the evaluator, every tampering refused
npx vitest run test/crypto-agility.test.ts test/crypto-drill.test.ts   # the switch refuses it, naming itself
npm run cbom -- --check                           # BFV is in the CBOM, with each file that uses it
```
