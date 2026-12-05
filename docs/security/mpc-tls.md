<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The bank call without a single trusted party (MPC-TLS prototype)

**The Purser engine and a notary jointly hold the TLS session to the bank, so neither alone can send a request or forge the bank's answer, and anyone can later check a receipt of what the bank said, without the bank key. A prototype: off by default, never approves or pays, not on the money path.**

[![Refusals: 4 of 4 kinds](https://img.shields.io/badge/refusals-server_%C2%B7_tamper_%C2%B7_undisclosed_%C2%B7_notary-16a34a?style=flat-square&labelColor=1f2937)](#the-verifier)&nbsp;[![Status: prototype, off by default](https://img.shields.io/badge/status-prototype_%C2%B7_off_by_default-5996f9?style=flat-square&labelColor=1f2937)](#off-by-default-behind-the-switch)&nbsp;[![TLS key exchange: classical](https://img.shields.io/badge/TLS_key_exchange-classical_(ECDHE_P--256)-f43f5e?style=flat-square&labelColor=1f2937)](#is-the-key-exchange-post-quantum)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-d97706?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[The problem](#the-problem) · [How MPC-TLS works](#how-mpc-tls-works) · [What it adds](#what-it-adds) · [What it does not do](#what-it-does-not-do) · [Post-quantum?](#is-the-key-exchange-post-quantum) · [The prototype](#the-prototype) · [The verifier](#the-verifier) · [Measured](#measured) · [Path to production](#the-path-to-production) · [Sources](#sources)

</div>

*4 December 2026. Code: `mpctls/` (Rust: the demo session and the verifier), `src/proof/mpcTls.ts` (the verifier's
policy), `scripts/mpc-tls/` (the fake bank, the demo, the WebAssembly build). Tests: `test/mpc-tls.test.ts`.
Measurements: [mpc-tls-2026-12-04.json](../evidence/mpc-tls-2026-12-04.json). Test money only: a fake bank on this
computer, a test CA, a fake token. Why this matters beyond post-quantum: [after-pq.md](after-pq.md).*

## The problem

Today, whoever makes the bank API call holds the TLS session to the bank alone: the Purser engine (or the runner)
opens TLS to Airwallex, sends the request with the API key, and reads the answer. Everything Purser knows about what
the bank did, that a transfer exists, its status, its amount, comes through that one party. It could send a request
nobody asked for, and it could report an answer the bank never gave. Hybrid ML-KEM on the connection
([post-quantum.md](post-quantum.md)) protects the session from an eavesdropper; it does nothing about the party at the
end of it.

## How MPC-TLS works

TLSNotary (and DECO before it) add a second party, a **notary**, to the client side of the TLS connection. To the bank
it is an ordinary TLS 1.2 client; on Purser's side two parties run it together by two-party computation:

```mermaid
sequenceDiagram
  participant P as Purser engine (prover)
  participant N as Notary
  participant B as Bank (TLS server)
  P->>N: MPC setup (oblivious transfer, garbled-circuit preprocessing)
  P->>B: ClientHello (P-256 key share = P's share + N's share)
  B->>P: ServerHello, certificate, signed ECDHE key
  Note over P,N: 3-party ECDH: P and N each hold only an additive share of the pre-master secret
  Note over P,N: TLS PRF, AES-GCM keys and tags computed in 2PC (garbled circuits, DEAP)
  P->>B: request, encrypted in 2PC (N never sees the plaintext)
  B->>P: answer; P and N check its tag together
  P->>N: commitments to the plaintext, proven in zero knowledge (QuickSilver)
  N->>P: attestation: N's signature over the server's handshake, the connection and the commitments
  Note over P: later: a presentation discloses chosen bytes; anyone verifies it with N's public key
```

- **Key exchange.** The bank sends its ECDHE public key; the prover and the notary each pick a private share, and the
  client key share the bank sees is the sum. The shared secret (the pre-master secret) exists only as two additive
  shares, converted by oblivious-transfer-based share conversion ([TLSNotary, key exchange](https://tlsnotary.org/docs/mpc/key_exchange)).
- **Record encryption.** The PRF, the session keys, AES-GCM encryption and the GHASH tags run as two-party computation:
  garbled circuits with *Dual Execution with Asymmetric Privacy* (DEAP), the prover as garbler so a malicious notary
  cannot corrupt or learn its data, and the notary's view checked by a zero-knowledge proof. In v0.1.0-beta.1 the
  garbler is `mpz-garble`'s semi-honest garbler inside DEAP, the oblivious transfers are Chou-Orlandi (base) extended by
  KOS and Ferret, and the zero-knowledge proofs are QuickSilver (VOLE-based, interactive) (`crates/tlsn/src/deps/prover.rs`
  and `mpz` at the pinned commit).
- **Attestation.** After the session the prover commits to the plaintext (BLAKE3 or SHA-256 hash commitments, proven
  against the authenticated ciphertext in QuickSilver), and the notary signs an attestation: the server's ephemeral key
  and certificate commitment, the connection time and length, and the commitments. It signs with secp256k1 or P-256
  ECDSA; this prototype's notary uses P-256.
- **Presentation.** The prover opens chosen ranges of the commitments: here the request line, the Host header and four
  fields of the answer. A verifier checks the notary's signature, the bank's certificate chain and handshake signature,
  and the opened bytes against the commitments. Bytes not opened stay hidden; their lengths do not.

DECO (Zhang, Maram, Malvai, Goldfeder and Juels, CCS 2020) introduced the three-party handshake that makes this work
without trusted hardware or any change on the server; its measured WAN cost was 2.85 s online for the TLS 1.2
three-party handshake and 2.52 s for 2PC query execution; it focused on TLS 1.2 and described how to generalise to TLS 1.3. TLSNotary is
the maintained open implementation (Privacy Stewards of Ethereum, Ethereum Foundation), rebuilt in Rust in 2022.

## What it adds

- **No single party controls the bank call.** The session keys exist only as shares: the engine alone cannot encrypt a
  request inside *this* session or decrypt the answer, and the notary alone cannot either. The notary never sees the
  plaintext (the API key, the transfer, the amounts).
- **No single party can misreport the answer.** The notary checks the answer's authentication tag with the prover, and
  signs commitments to exactly the bytes exchanged. The engine cannot later present a different status or amount: one
  byte changed and the presentation does not verify (`test/mpc-tls.test.ts`, the byte-flip sweep).
- **Verifiable bank receipts.** A third party (an auditor, the CFO, a partner notary, a regulator) can verify "transfer
  `tr_2` at `bank.purser.test` had status `PAID` for EUR 1,850.00 at time T" with only the notary's public key and the
  CA roots. They never see the API key, the beneficiary or the reference, which stay hidden. This is the receipt
  Purser's proof bundle lacks today: the bank's own word on the outcome, not Purser's account of it.
- **Complements the quorum on the bank key** (the `bank-key-quorum` branch, in progress elsewhere): that work puts the
  credential behind the notaries; MPC-TLS binds what is done with a session and what the bank answered. Neither copies
  the other.

## What it does not do

- **It does not stop a party that holds the API key from calling the bank alone.** In MPC-TLS the prover knows the
  request's plaintext, including the `Authorization` header: it can open its own ordinary TLS session to the bank
  beside the notarised one. MPC-TLS proves what happened in the notarised session, not that no other session exists.
  Closing that gap needs the credential out of any single party's hands: the bank-key quorum, or a bank that accepts
  only requests co-signed by a notary.
- **It does not make the notary harmless.** The notary is trusted not to sign false attestations together with a
  dishonest prover: a colluding notary and prover can attest anything. The defence is several notaries run by
  different operators ([partner-notaries.md](partner-notaries.md)), each attesting the same session; TLSNotary's own
  docs say a verifier "can also require signed data from multiple Notaries to rule out collusion". The prototype has
  one notary.
- **It does not hide lengths, timing or the server's name** from the notary's attestation, and the presentation shows
  the length of every hidden value.
- **It does not authorise anything.** A receipt is evidence. Above the CFO's limit a payment still needs the CFO's
  passkey over the exact terms; the execution guard does not read receipts, and webhooks still only ask
  (invariants 1, 2 and 5 of [assurance.md](../assurance.md)).
- **It does not cover context it cannot see.** A disclosed substring means something only in its place in the answer
  (DECO's "context integrity"). Purser's verifier accepts a field only as a disclosed top-level pair of a JSON object
  whose top-level structure is disclosed and whose other values are hidden whole, so a key inside a hidden or nested
  value cannot pass for a top-level field ([the verifier](#the-verifier)). Nested objects are not accepted at all.
- **It is not production software.** TLSNotary's README, at the pinned release: "This project is currently under
  active development and should not be used in production. Expect bugs and regular major breaking changes." I found
  no published third-party audit of v0.1.0-beta.1.

## Is the key exchange post-quantum?

**No.** In TLSNotary v0.1.0-beta.1, everything that protects the session's secrecy or the receipt's authenticity
against a future quantum computer rests on classical, discrete-log cryptography, except the hashes and the symmetric
parts:

| Part | What it is at the pinned release | Quantum status |
|---|---|---|
| TLS key exchange (prover + notary to the bank) | ECDHE over **P-256 only**: the client offers one group, `secp256r1` ("The MPC backend only supports P-256", `crates/mpc-tls/src/client/hs.rs`); proxy mode also allows only `secp256r1` | **Classical.** Shor breaks it; a recorded session can be decrypted later (harvest now, decrypt later). No ML-KEM, no X25519MLKEM768 |
| TLS version | **TLS 1.2 only**: `ALL_VERSIONS` has TLS 1.3 commented out (`crates/tls-core/src/versions.rs`); suites ECDHE-ECDSA/RSA with AES-128-GCM | Hybrid ML-KEM groups exist only in TLS 1.3, so they cannot be negotiated at all |
| The bank's authentication | its certificate chain and ECDHE signature (RSA or ECDSA) | Classical, as for any TLS client today ([pq-certificates.md](pq-certificates.md)) |
| Base oblivious transfer between prover and notary | Chou-Orlandi over Ristretto (`mpz-ot-core/src/chou_orlandi.rs`) | **Classical** (discrete log). The OT extensions on top (KOS, Ferret's LPN) and the garbled circuits (AES) are symmetric or LPN-based and not known to fall to Shor, but they are bootstrapped from these base OTs |
| Zero knowledge (QuickSilver) | information-theoretic given its VOLE correlations, which come from the OT stack above | inherits the base OT's assumption |
| Commitments | BLAKE3 / SHA-256 | Hash-based: post-quantum at reduced (Grover) margin |
| The notary's attestation signature | ECDSA secp256k1 or P-256 (this prototype: P-256) | **Classical.** A quantum forger could forge old receipts |

What follows for Purser: MPC-TLS removes *single-party* trust today, and its receipts are as strong as ECDSA. To keep
a receipt meaningful past a quantum computer, Purser would countersign it with its hybrid record suite (Ed25519 +
ML-DSA-65, [post-quantum.md](post-quantum.md)) and time-stamp it ([long-term-evidence.md](long-term-evidence.md)) while
ECDSA still holds. A post-quantum MPC-TLS needs a TLS 1.3 MPC client first (TLSNotary's stated next priority) and then
a hybrid ML-KEM decapsulation computed jointly by prover and notary; I found no implementation of the second, and it is
research, not configuration.

## The prototype

```mermaid
flowchart LR
  subgraph PC["This computer (test world)"]
    D["mpctls/demo<br/>prover + notary<br/>(TLSNotary v0.1.0-beta.1)"]
    B["scripts/mpc-tls/fakeBank.ts<br/>HTTPS, TLS 1.2, ECDHE P-256<br/>the Airwallex fake behind it"]
    V["src/proof/mpcTls.ts<br/>WebAssembly verifier + Purser's policy"]
  end
  D -- "MPC-TLS session: GET /api/v1/transfers/tr_2" --> B
  D -- "presentation (4 fields disclosed)" --> V
```

- **Pinned and locked.** `mpctls/Cargo.toml` depends on `github.com/tlsnotary/tlsn` at commit
  `40a069565a2eaecbb5e691dbc634be20e8498daf` (tag `v0.1.0-beta.1`, 14 Nov 2026); `mpctls/Cargo.lock` starts from that
  release's own lock and adds only Purser's two crates, so every transitive crate is the version TLSNotary tested. The
  release itself was built from its tag with `cargo build --locked --release -j2` (its examples and server fixture),
  and so are Purser's crates. Toolchain 1.95.0, as the release pins.
- **The fake bank** is the Airwallex fake (`test/fakes/airwallex.ts`) behind a Node HTTPS server restricted to what
  MPC-TLS speaks (TLS 1.2, `ECDHE-ECDSA-AES128-GCM-SHA256`, P-256). It holds one PAID EUR 1,850.00 transfer and answers
  `GET /api/v1/transfers/<id>` with its JSON, only for `Bearer <token>`; the token, the test CA and the notary keys are
  made for the run and deleted after it.
- **One session** (`mpctls/demo`): the prover and the notary run in one process over an in-memory channel; every MPC
  byte crosses the prover's end of it and is counted there. The prover asks for the transfer, the notary signs the
  attestation (P-256), and the prover writes a presentation disclosing the request line, the Host header, the answer's
  status line, headers and top-level structure, and the values of `id`, `status`, `amount` and `currency`. The
  `Authorization` value, `request_id`, `beneficiary_id`, `reference` and `fee` stay hidden.
- **Committed fixtures** (`mpctls/fixtures/`): the receipt, one from a second server name under the same CA, one signed
  by a second notary, the test CA's certificate and a second CA's. Public material only.

Run it: `(cd mpctls && cargo build --locked --release -j2 -p purser-mpctls-demo)`, then `npm run mpc-tls:demo`
(`-- --fixtures` rewrites the fixtures, `-- --out docs/evidence/mpc-tls-<date>.json` the measurements).

## The verifier

Two layers, as for the STARK verifier ([stark-proofs.md](stark-proofs.md)):

1. **TLSNotary's verification, in WebAssembly** (`mpctls/verify`, built by `npm run mpc-tls:wasm` to
   `mpctls/wasm/purser_mpctls_verify.wasm`, pinned by SHA-256 in `src/proof/mpcTls.ts`; no wasm-bindgen, the raw ABI of
   the STARK verifier): the notary's signature over the attestation, the bank's certificate chain to the given root at
   the attested time and its signature over the handshake bound in the attestation, and every disclosed byte against
   the signed commitments. It returns the disclosed bytes, hidden bytes as zero, and which ranges are authenticated.
2. **Purser's policy, in TypeScript** (`checkPolicy`), over that output (parsed by zod; all of it untrusted data):

| Check | Refused when |
|---|---|
| The notary | its key is not one of the pinned keys |
| The server | no identity proof, or a name other than the bank's; a chain to another root fails in layer 1 |
| The request | not exactly one `GET /api/v1/transfers/<the claimed id> HTTP/1.1`, Host not the bank's, or **any byte of the `Authorization` value disclosed** (the credential never leaves) |
| The answer | not 200, a header hidden, not `application/json`, chunked or encoded, or `Content-Length` not ending at the transcript's end |
| The fields | a claimed field missing, hidden ("claimed but the presentation does not disclose it"), duplicated, nested, or with another value; a key inside a hidden value never counts |
| The time | outside a window, when the caller gives one |

`test/mpc-tls.test.ts` holds it to the four refusals asked for, on real presentations: a different server, a tampered
transcript (the disclosed status rewritten, and a sweep flipping one byte in every 13 across the whole presentation,
none accepted), an undisclosed field claimed as disclosed, and another notary's key (both ways); and to the policy's
other refusals on synthetic transcripts (the credential disclosed, a second request, a field quoted out of context, a
duplicated key, a nested object, a wrong status code, a short body).

### Licensing of the WebAssembly verifier

The `.wasm` links 91 crates besides Purser's own. Every one, with its version, source, declared licence and the
licence it is taken under, is in [mpctls/wasm/THIRD-PARTY.txt](../../mpctls/wasm/THIRD-PARTY.txt), generated from
`mpctls/Cargo.lock` by `npm run mpc-tls:third-party` (cargo tree for the verifier on the wasm target, proc-macros left
out; cross-checked against `cargo-license` 0.7: the same 91 crates and licences, which also lists 18 compile-time
crates). REUSE.toml gives the file `MIT AND ISC AND Apache-2.0 AND BSD-3-Clause AND BSD-2-Clause AND CC0-1.0 AND
CDLA-Permissive-2.0 AND Unicode-3.0`, each text under `LICENSES/`; `reuse lint` passes, and
`test/mpc-tls-licensing.test.ts` holds the notice, the annotation and the texts to each other.

GitHub's dependency review will see `mpctls/Cargo.lock` (310 crates since 5 December, the demo's native tree included) and, with
`allow-licenses` as it stands, has two concerns: **CDLA-Permissive-2.0** (`webpki-roots` and `webpki-root-certs` 1.0.12,
Mozilla's root certificates, linked into the `.wasm` through TLSNotary's core crate) and **Zlib** (`foldhash` 0.1.5 and
0.2.0, native only). 27 crates from TLSNotary's git repositories (`mpz-*`, `tlsn-attestation`, `tlsn-deap`,
`tlsn-formats`, `futures-plex`, `clmul`, `matrix-transpose`) declare no licence in their manifests; their repositories
state MIT OR Apache-2.0. Admitting the first two is an owner's change to `.github/workflows/dependency-review.yml`
(both are permissive); this branch does not edit workflows.

## Off by default, behind the switch

Two locks, both must open, as for the FHE prototype ([fhe.md](fhe.md)):

1. the crypto-agility switch lists the scheme (`src/config/cryptoAgility.ts`, kind `mpc-tls-proof`, id
   `purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0`): removing it there, or
   `PURSER_CRYPTO_DISABLE=mpc-tls-proof:<id>`, refuses every receipt, naming the switch; Sentinel maps it to the CBOM's
   ECDH P-256, AES-128-GCM, HMAC-SHA-256, ECDSA P-256 and SHA-256;
2. the prototype's own opt-in, `PURSER_MPC_TLS_PROTOTYPE=1`: off by default.

Nothing on the money path imports it. The engine still calls Airwallex as before.

## Measured

One session, five runs, on this computer (4 vCPU Xeon at 2.1 GHz, 16 GB, shared: other builds ran at the same time,
load average 17 at the start), recorded in [mpc-tls-2026-12-04.json](../evidence/mpc-tls-2026-12-04.json). The prover
and the notary ran in one process over an in-memory channel: **no network latency or bandwidth limit**, so the times are
a floor. Allowances: 2 KB sent, 4 KB received; the request was 196 bytes and the answer 320.

| Measure | Median of 5 | Range |
|---|---|---|
| **Time of one session**, prover and notary, to a signed attestation | **2.10 s** | 1.96 to 2.39 s |
| of which setup and preprocessing (OT, garbled circuits for the allowances) | 1.14 s | 1.10 to 1.35 s |
| of which the TLS session itself (handshake, request, answer, in 2PC) | 0.42 s | 0.34 to 0.51 s |
| of which commitments and their zero-knowledge proof | 0.51 s | 0.40 to 0.63 s |
| of which the attestation | 13 ms | 7 to 79 ms |
| **Bandwidth**, prover to notary | **39.56 MB** | within 400 bytes across runs |
| Bandwidth, notary to prover | 0.67 MB | within 800 bytes across runs |
| **Peak memory**, prover and notary together (one process, VmHWM) | **291 MiB** | 274 to 298 MiB |
| The presentation (what a third party receives) | 7.6 kB | |
| Verifying it (WebAssembly + policy, Node, module loaded; 20 runs) | 12 ms | 5 to 21 ms |
| The WebAssembly verifier | 843 KiB | 844 KiB in the 4 December record; rebuilt on 5 December with the patched `rustls-webpki` and `webpki-roots` |

What it means: the bank's answer is tiny (320 bytes) and nearly all the cost is fixed. The traffic is the garbled
circuits the prover sends, about 40 MB per session whatever the answer: at 100 Mbps of upload that is 3.2 s on the wire
alone, at 20 Mbps 16 s. TLSNotary's own benchmark on dedicated machines (1 KB request, 2 KB answer) puts a session at
3.4 s on fibre and 13.4 s on cable with 30.08 MB of traffic ([sources](#sources)); the difference in traffic is
consistent with this prototype's larger allowances (preprocessing is sized by them). The verifier's side is cheap: a
7.6 kB file, checked in about 12 ms.

## The path to production

1. **A notary network.** One notary only moves the trust; several notaries run by different operators (the owner, a
   partner bank, a payment partner) remove it. Each would attest the same session (TLSNotary attests per
   prover-notary pair, so this is one session per notary today, or a multi-party extension), and Purser's policy would
   count distinct operators as partner notaries already do ([partner-notaries.md](partner-notaries.md)). Notaries would
   run attested ([confidential-notary.md](confidential-notary.md)) and publish their keys in the key-transparency log
   ([key-transparency.md](key-transparency.md)).
2. **The real Airwallex endpoints.** MPC-TLS needs the bank to accept TLS 1.2 with ECDHE P-256 and AES-128-GCM, and
   answers small enough for the preprocessed limits. Whether Airwallex's API hosts still accept TLS 1.2, and with which
   suites, has to be measured against the sandbox (not done here: this prototype touches no network). If a bank is TLS
   1.3 only, MPC-TLS waits for TLSNotary's TLS 1.3 support, announced as the priority after beta.1. Answers must be
   uncompressed (`Accept-Encoding: identity`).
3. **Latency.** Each bank read through MPC-TLS costs seconds, not milliseconds: TLSNotary's own beta.1 benchmark gives
   3.4 s on fibre (100 Mbps, 15 ms), 9.6 s on 5G and 13.4 s on cable for a 1 KB request and 2 KB answer, about 30 MB
   of prover-notary traffic, about 48 round trips. So it suits the reads that settle a payment's outcome (one status
   per payment, for the proof bundle), not every poll. Proxy mode is about 1 s but trusts the network path between the
   notary and the bank, a weaker model.
4. **Where the receipt goes.** Into the payment's proof bundle beside the STARK, countersigned with Purser's hybrid
   record suite and time-stamped, so a receipt outlives ECDSA; and the bank-key quorum so that the credential is not
   in any single party's hands.

## Sources

Opened on 4 December 2026:

- TLSNotary, Introduction, <https://tlsnotary.org/docs/intro/>: the protocol's three steps, the general-purpose notary,
  multiple notaries against collusion, proxy mode, "TLSNotary currently supports TLS 1.2. Support for TLS 1.3 is on the
  roadmap."
- TLSNotary, Key Exchange, <https://tlsnotary.org/docs/mpc/key_exchange/>: the three-party ECDH and A2M/M2A share conversion.
- TLSNotary, FAQ, <https://tlsnotary.org/docs/faq/>: the trust model (no trusted hardware; a malicious prover cannot
  convince the verifier of false data, a malicious verifier cannot learn the prover's private data), QuickSilver,
  the bandwidth overhead.
- TLSNotary, "Beta.1 performance and next steps", 14 November 2026, <https://tlsnotary.org/blog/beta1-performance-next-steps/>:
  the benchmark figures quoted above, the traffic (30.08 MB per default run), the round trips, TLS 1.3 next.
- TLSNotary, "Proxy mode benchmarks", 10 May 2026, <https://tlsnotary.org/blog/2026/05/10/blog-proxy-mode>, and
  "TLSNotary Updates", 19 September 2023, <https://tlsnotary.org/blog/2023/09/19/tlsnotary-updates> (DEAP), from search
  results.
- The source, `github.com/tlsnotary/tlsn` at `v0.1.0-beta.1` (commit `40a06956`, 14 November 2026), and `tlsnotary/mpz2`
  at the commit it pins (`23e2cc08`): the files named above.
- F. Zhang, D. Maram, H. Malvai, S. Goldfeder, A. Juels, "DECO: Liberating Web Data Using Decentralized Oracles for
  TLS", ACM CCS 2020, doi:10.1145/3372297.3417239; extended version arXiv:1909.00938v6, 2 August 2024,
  <https://arxiv.org/abs/1909.00938>: the three-party handshake, context integrity, CBC-HMAC and GCM, the WAN timings.
