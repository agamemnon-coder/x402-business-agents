<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum assurance: are the signatures right?

**How Purser checks that its ML-DSA and SLH-DSA signatures are computed and verified correctly: NIST's and Wycheproof's
vectors, a second implementation, fuzzing, and where that stops.**

[Vectors](#1-official-test-vectors) · [Differential](#2-differential-tests-against-openssl) · [Dual verification](#3-dual-verification-on-the-money-path) · [Robustness](#4-robustness) · [Benchmarks](#5-benchmarks) · [Limits](#what-this-does-not-show) · [Run it](#run-it-yourself)

</div>

*4 December 2026. Test money only.*

Purser signs and verifies post-quantum signatures with [`@noble/post-quantum@0.7.1`](post-quantum.md#the-library), pure
JavaScript and **not independently audited**: ML-DSA-44/65/87 (FIPS 204) for post-quantum passkeys, the hybrid audit
checkpoints, money rows' intents, signed manifests and proof bundles; SLH-DSA-SHA2-192s (FIPS 205) for the anchor seal
and the release signature. ML-KEM is in TLS, inside OpenSSL, not in this library, and is not covered here. A bug in
the library's verification would let a forged signature pass, and a forged passkey signature is a forged CFO
approval. This page is what we do so that it would not go unnoticed, and so that one alone could not move money.

| | Result | Where |
|---|---|---|
| NIST ACVP and C2SP Wycheproof vectors, committed subset | **678** cases from 17 source files at pinned commits (ML-KEM of FIPS 203 since 11 Dec 2026, ML-KEM-1024 included); noble gives every one exactly (bytes and verdicts) | `test/pq-vectors.test.ts`, `test/pq-vectors-slh.test.ts` (CI) |
| The same, every case of the full source files | **3,001** of 3,001, all pass: ML-DSA 615 of 615 ACVP and 1,138 of 1,138 Wycheproof; SLH-DSA key generation 120 of 120, signing 624 of 624 and verification 504 of 504 ([the full source files](#the-full-source-files); the run's output: [docs/runs/2026-12-04-pq-vectors-full.log](../runs/2026-12-04-pq-vectors-full.log)) | `npm run pq:vectors -- --all` (opt-in, slow) |
| noble against OpenSSL 3.5 (property-based, fast-check) | noble signs, OpenSSL verifies; OpenSSL signs, noble verifies (Node 24); both refuse every mutation; every committed Wycheproof verification case gives OpenSSL the expected verdict | `test/pq-differential.test.ts` |
| Dual verification of ML-DSA | On by default where both implementations are available: the runner's passkey checks today (Node 22), every ML-DSA check on Node 24; Purser Cloud's passkey checks on a December 2026 workerd | `src/crypto/pqVerify.ts`, `test/pq-verify-dual.test.ts` |
| Malformed keys, signatures, hint encodings, contexts | Never accepted; Purser's verifiers never throw | `test/pq-robustness.test.ts` |
| Timing of ML-DSA-65 signing (dudect-style, opt-in) | max \|t\| = 1.87 at 10,000 measurements (dudect's threshold 4.5): no evidence of a key-dependent time on a noisy VM; [not a proof](#timing) | `npm run pq:timing` |

## 1. Official test vectors

### Sources

Fetched from GitHub at pinned commits (4 December 2026, each repository's default branch that day), each file checked
against the SHA-256 that [`test/fixtures/pq-vectors/provenance.json`](../../test/fixtures/pq-vectors/provenance.json)
records:

| Source | Commit | Files |
|---|---|---|
| [usnistgov/ACVP-Server](https://github.com/usnistgov/ACVP-Server) `gen-val/json-files/` | `c719d09ba78c58c8a2083f0967c23fafb2e088bc` | `ML-DSA-keyGen-FIPS204`, `ML-DSA-sigGen-FIPS204`, `ML-DSA-sigVer-FIPS204`, `SLH-DSA-keyGen-FIPS205`, `SLH-DSA-sigGen-FIPS205`, `SLH-DSA-sigVer-FIPS205` (each `internalProjection.json`: inputs and expected outputs together) |
| [C2SP/wycheproof](https://github.com/C2SP/wycheproof) `testvectors_v1/` | `c0cfeee0654850a5f407628a00381e6e685227cd` | `mldsa_{44,65,87}_verify_test.json`, `mldsa_{44,65,87}_sign_seed_test.json`, `mldsa_{44,65,87}_sign_noseed_test.json` |

Wycheproof has no SLH-DSA vectors at that commit (its `testvectors_v1/` listing has ML-DSA and ML-KEM only), so SLH-DSA
rests on ACVP alone.

### What is committed, and why that subset

The six ACVP files alone are 84 MB; the repository keeps a reproducible selection (7.2 MB, about 3 MB compressed), made
by [`scripts/pq-vectors-fetch.ts`](../../scripts/pq-vectors-fetch.ts) as a pure function of the source bytes:
`npm run pq:vectors -- --check` refetches, reselects and fails if any committed byte differs.

| Fixture | Cases | Rule |
|---|---|---|
| ACVP ML-DSA keyGen | 9 of 75 | each parameter set: the first 3 |
| ACVP ML-DSA sigGen | 30 of 360 | each of the 24 groups (3 sets x deterministic/hedged x external pure / HashML-DSA / internal / internal external-mu): the shortest message; HashML-DSA groups 2 each, so all 12 ACVP hashes appear |
| ACVP ML-DSA sigVer | 60 of 180 | each of the 12 groups: one case of each kind (valid; modified message; modified z, hint, commitment) |
| ACVP SLH-DSA keyGen | 14 of 120 | all 12 FIPS 205 parameter sets; 3 for SHA2-192s |
| ACVP SLH-DSA sigGen | 2 of 624 | SHA2-192s: one deterministic external, one hedged internal (signing an "s" set costs seconds in JavaScript) |
| ACVP SLH-DSA sigVer | 32 of 504 | SHA2-192s: each group, one case of each kind (valid; modified message; modified R, SIGFORS, SIGHT; too small; too large); each other set: one valid |
| Wycheproof ML-DSA verify | 426 of 631 | **every invalid case** (404: hint encodings, infinity-norm violations, wrong lengths, contexts, c-tilde, zero keys, ...); of the valid ones, the first with each distinct set of flags |
| Wycheproof ML-DSA sign (seed and expanded key) | 69 of 507 | every invalid case; of the valid ones, the first with each distinct set of flags |

Each case keeps its source fields and `tcId`, one per line, so any can be found in its source file.

### What "passes" means

[`scripts/pq-vectors.ts`](../../scripts/pq-vectors.ts) runs each case: key generation from the seed gives exactly the
vector's public and secret key; signing (deterministic with `extraEntropy: false`, hedged with the vector's `rnd` or
`additionalRandomness`; pure, HashML-DSA / HashSLH-DSA, internal and external-mu interfaces) gives exactly the vector's
signature; verification gives exactly the vector's verdict. Two library behaviours are part of the expectation, named:

- **A throw is a refusal.** noble throws, rather than returning false, on some malformed input (a public key of the
  wrong length, a context over 255 bytes): 9 Wycheproof verification cases per parameter set. Purser's verifiers
  catch it and answer false (section 4).
- **A prehash weaker than the parameter set is refused.** noble will not sign or verify HashML-DSA / HashSLH-DSA with a
  hash whose collision strength is below the parameter set's (SHA2-224 or SHA2-256 under ML-DSA-65, for example: its
  reading of FIPS 204 section 5.4.1 and FIPS 205 section 10.2.2); ACVP tests every approved hash with every set. Those
  cases expect exactly that refusal (74 of ML-DSA's 540 sigGen and sigVer cases, 88 of SLH-DSA's 504 sigVer cases in
  the full files). Purser uses pure ML-DSA and SLH-DSA only, never a prehash variant.

Everything else is byte for byte. Any case that fails fails CI.

### The full source files

`npm run pq:vectors -- --all` runs every case of the full source files, not just the committed ones (4 December 2026,
Node 22.23.5, this repository's VM): ML-DSA ACVP keyGen 75/75, sigGen 360/360, sigVer 180/180; Wycheproof ML-DSA
1,138/1,138 (verify 631, sign with seed 287, sign with expanded key 220); SLH-DSA ACVP keyGen 120/120, sigVer 504/504;
SLH-DSA sigGen 624/624 (152 of them noble's refusal of a prehash weaker than the parameter set, as the cases expect).
All 3,001 cases pass; the run took 61 minutes and exited 0. Its output is committed as
[docs/runs/2026-12-04-pq-vectors-full.log](../runs/2026-12-04-pq-vectors-full.log). The 2 committed SLH-DSA sigGen
cases also pass in CI (`test/pq-vectors-slh.test.ts`).

## 2. Differential tests against OpenSSL

A second implementation, written independently: OpenSSL 3.5's ML-DSA and SLH-DSA, reached through `node:crypto`.
What each Node can do was found by experiment on this machine (4 December 2026), and agrees with
[Node's documentation](https://nodejs.org/api/crypto.html) (ML-DSA key types and key pairs "Add support for ML-DSA
keys", v24.6.0; the `context` option of `crypto.sign` and `crypto.verify` for ML-DSA and SLH-DSA; Node 22's
documentation has neither):

| | Node 22.23.5 (OpenSSL 3.5.9; this repository's `.nvmrc`, CI) | Node 24.22.3 (OpenSSL 3.5.9) |
|---|---|---|
| Import a raw key as SPKI (RFC 9881 / RFC 9909) | yes (`asymmetricKeyType` undefined: undocumented) | yes (`ml-dsa-65`, ...) |
| `crypto.verify(null, msg, key, sig)` | yes, ML-DSA-44/65/87 and SLH-DSA | yes |
| A FIPS 204/205 context string | **silently ignored**: verified as if the context were empty | honoured |
| `generateKeyPairSync('ml-dsa-65')`, `crypto.sign` | no ("provider signature not supported" even with an imported private key) | yes |
| WebCrypto ML-DSA | no | experimental (`ML-DSA-65`) |

[`test/pq-differential.test.ts`](../../test/pq-differential.test.ts) (fast-check, seeded):

- noble signs (random seed, message up to 1 KiB, deterministic or hedged), OpenSSL verifies; one flipped bit anywhere,
  another message, another key: **both** refuse. ML-DSA-44, -65, -87, 40 runs each.
- Under a random context of 0 to 255 bytes: OpenSSL verifies under it and both refuse any other (Node 24; skipped,
  with the reason in its name, on Node 22).
- OpenSSL generates and signs (hedged), noble verifies; mutations refused by both (Node 24; skipped on Node 22).
- SLH-DSA-SHA2-192s: OpenSSL verifies noble's signature; every flipped bit, truncation, extension or other message is
  refused by both.
- Every committed Wycheproof verification case gives OpenSSL the expected verdict, its key imported from Wycheproof's own
  DER (Purser's SPKI encoding equals Wycheproof's, byte for byte).

Results, 4 December 2026: Node 22.23.5, 12 tests pass and 6 are skipped (context, OpenSSL signing); Node 24.22.3, all
18 pass. No disagreement was found.

## 3. Dual verification on the money path

[`src/crypto/pqVerify.ts`](../../src/crypto/pqVerify.ts) `mlDsaVerifyDual`: an ML-DSA signature counts only when
**both** noble and the platform's own ML-DSA accept it. Disagreement, whichever side said yes, is refused (fail
closed) and raised as an `integrity.alarm` (`pq.verify_disagreement`; `onPqDisagreement`, by default one JSON line on
stderr, with the parameter set, the caller, both verdicts and the first 8 bytes of the public key, never the signature
or the message).

Where the platform can do it is never assumed: the first check of each parameter set runs a self-test (a key and two
signatures from a fixed seed: OpenSSL must accept the signature and refuse it with one byte changed, and must accept a
signature under a context only under that context). Its findings are in `pqVerifyStatus()`.

The call sites: the post-quantum passkey check the execution guard runs (`src/passkey/mlDsa.ts` `mlDsaVerifies`, through
`src/passkey/storedSignature.ts`), and the ML-DSA-65 half of every hybrid record (`src/audit/pq.ts` `pqVerify`:
checkpoints, money rows' intents, manifests, proof bundles). On by default; `PURSER_PQ_DUAL_VERIFY=off` turns it off.

| Where | Passkeys (empty context) | Hybrid records (a context per kind of record) |
|---|---|---|
| Runner, Node 22.23.5 (today) | **both** | noble alone: this OpenSSL ignores a context, so it cannot be the second opinion (said so in `pqVerifyStatus`) |
| Runner, Node 24 | **both** | **both** |
| Purser Cloud, workerd 1.20261201.1 (BoringSSL; in Miniflare, 4 Dec 2026) | **both** | noble alone: workerd refuses the context option |
| Purser Cloud, workerd 1.20260730.1 | noble alone: workerd cannot import an ML-DSA key | noble alone |

WebCrypto has no ML-DSA in workerd or in Node 22. A Worker finds out by itself which case it is in; nothing is
configured per runtime. In a Worker the self-test costs a key generation and two signatures once per isolate and
parameter set (in Miniflare, 0.1 to 0.2 s per parameter set for the self-test and four checks together). Record:
[`pq-workerd-2026-12-04.json`](../evidence/pq-workerd-2026-12-04.json): in workerd 1.20261201.1 a forgery that a
broken noble accepts is refused, with an alarm; in 1.20260730.1 it is not (noble alone). That is local workerd, not
Cloudflare's network: which build serves Purser Cloud at a given moment is Cloudflare's, and the self-test, not this
page, decides.

**What it protects against.** A verification flaw in one implementation (a missing hint check, a norm bound off by
one, a malleable encoding accepted) is no longer enough to accept a forgery: it would have to be in both, written
independently. `test/pq-verify-dual.test.ts` shows it: with noble broken to accept every signature, a forged ML-DSA-44,
-65 or -87 passkey signature is refused by `mlDsaVerifies` with an alarm; with dual verification off, the same forgery
passes.

**What it does not protect against.** A flaw common to both (a misreading of FIPS 204 itself); a flaw in signing or key
generation (verification checks what was signed, not that the key was made well); a forged passkey signature that is
valid (a stolen key); a compromised runtime. And a hybrid record's ML-DSA-65 half is still noble alone on Node 22 and in
the Workers, where the Ed25519 half must verify too. Failing closed trades availability for safety: a bug that made the
platform refuse good signatures would stop post-quantum approvals until it is fixed or dual verification is turned off,
and every such refusal is an alarm.

## 4. Robustness

[`test/pq-robustness.test.ts`](../../test/pq-robustness.test.ts), each input through noble, OpenSSL, the dual
verifier, the passkey check and the hybrid check:

- **Hint encodings FIPS 204 forbids** (Algorithm 21, HintBitUnpack: the checks that make an encoding unique, so a valid
  signature cannot be re-encoded into another valid one): a count over omega, a count going back, positions swapped or
  repeated within a polynomial, non-zero padding after the last hint; and a z coefficient at the norm bound. Every one
  refused, for ML-DSA-44, -65 and -87.
- **Every single-bit flip** of c-tilde and of the hint section of an ML-DSA-65 signature (872 signatures): none
  accepted by noble or OpenSSL.
- **Malformed public keys** (every wrong length up to three times the right one, zero, all-ones, random) and
  **signatures** (every wrong length, truncated, extended, zero, all-ones, random), **contexts over 255 bytes**, and
  arbitrary bytes for everything: never accepted; noble may throw (its API), Purser's verifiers answer false and never
  throw.

### Timing

[`scripts/pq-timing.ts`](../../scripts/pq-timing.ts) (`npm run pq:timing`, opt-in, never in CI): a dudect-style test of
ML-DSA-65 signing, one fixed secret key against a pool of random ones, random messages, deterministic signing; Welch's
t-test on raw times, ten percentile crops and the second order. Record:
[`pq-timing-2026-12-04.json`](../evidence/pq-timing-2026-12-04.json) (Node 22.23.5, 10,000 measurements, a pool of
256 random keys, load average 45 at the start): **max |t| = 1.87** (raw 0.83, second order -0.92); medians 22.0 ms
with the fixed key, 21.4 ms with random keys.

How to read it: dudect's threshold is |t| = 4.5. Above it, the time distribution differs between the classes; that
alone is not a leak of the key, because FIPS 204's signing loop repeats a key- and message-dependent number of times by
design (the repetitions are public: a rejected candidate is never released). Below it, there is no evidence at that
number of measurements, which is **not** a proof of constant time: JavaScript makes no such promise (the JIT, the
garbage collector, BigInt and bounds checks), and the run shares a busy machine whose noise (other processes, about
40 runnable on 4 cores) makes a small difference harder to see, not easier. So the reading of this record is: no
evidence of a key-dependent signing time at 10,000 measurements on a noisy machine; nothing more. Signing runs only in our own runner
process and Durable Object, never for an outside caller to time ([post-quantum.md](post-quantum.md#the-library)).

## 5. Benchmarks

[`scripts/pq-bench.ts`](../../scripts/pq-bench.ts) (`npm run pq:bench -- --out <file>`): key generation, signing and
verification, noble against OpenSSL, on this repository's VM. Records:
[`pq-bench-2026-12-04-node22.json`](../evidence/pq-bench-2026-12-04-node22.json) and
[`pq-bench-2026-12-04-node24.json`](../evidence/pq-bench-2026-12-04-node24.json) (4 December 2026, a 4-core Intel Xeon
at 2.10 GHz VM, Linux; **load average 46 and 41 at the start**: other work was running throughout). Medians, in
milliseconds, from the Node 24 record (Node 22's OpenSSL can only verify; its noble figures are of the same order):

| | noble keygen | noble sign | noble verify | OpenSSL keygen | OpenSSL sign | OpenSSL verify |
|---|---|---|---|---|---|---|
| ML-DSA-44 | 1.04 | 15.3 | 1.22 | 0.13 | 0.53 | 0.11 |
| ML-DSA-65 | 2.75 | 26.6 | 2.42 | 0.20 | 0.95 | 0.18 |
| ML-DSA-87 | 9.04 | 26.1 | 8.19 | 0.30 | 1.21 | 0.29 |
| SLH-DSA-SHA2-192s | 1,451 | 13,462 | 17.6 | 252 | 2,906 | 0.63 |

Signing is hedged (random) in both, so its time varies with the rejection loop. What it means for dual verification:
the second check costs OpenSSL's verify, about 0.1 to 0.3 ms on top of noble's 1 to 14 ms.

These are one machine's numbers at one moment, with other work running (the load average is in each record), **not
production figures**; compare implementations within a record, not records across machines.

## What this does not show

- That noble is correct on inputs no vector and no property reached. Vectors and fuzzing find bugs; they do not prove
  their absence. No formal verification of either implementation is claimed.
- That OpenSSL is independent of noble in every way: both follow the same standard, and a misreading of FIPS 204 shared
  by both would pass every check here (the NIST and Wycheproof vectors are the guard against that).
- Anything about ML-KEM (TLS, OpenSSL's) or about side channels beyond the one timing test above.
- That the library is audited. It is still not independently audited; this is our own testing.

## Run it yourself

```
npx vitest run test/pq-vectors.test.ts test/pq-vectors-slh.test.ts test/pq-differential.test.ts test/pq-verify-dual.test.ts test/pq-robustness.test.ts
npm run pq:vectors -- --check            # refetch at the pinned commits: the committed vectors are what the rules select
npm run pq:vectors -- --all --cache /tmp/pqv   # every case of the full source files (hours: SLH-DSA "s" signing)
npm run pq:bench -- --out /tmp/bench.json
npm run pq:timing -- --n 20000
```

With Node 24 on the path the differential tests run their context and OpenSSL-signing parts as well.

**Not done in this change (a workflow edit, for the maintainer):** a CI job on Node 24 running
`test/pq-differential.test.ts` and `test/pq-verify-dual.test.ts`, so the parts Node 22 skips run on every change; and a
weekly job running `npm run pq:vectors -- --check` and, with the latest commits of both sources
(`--acvp-commit`, `--wycheproof-commit`), `--all`, so new upstream vectors are tried as they appear.
