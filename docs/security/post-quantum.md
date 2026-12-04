<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum: what holds now, and what does not

**What a future quantum computer would break here, what Purser already signs and encrypts against it, measured, and where it stops.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Audit signatures: Ed25519 and ML-DSA-65, both must verify](https://img.shields.io/badge/signatures-Ed25519_%2B_ML--DSA--65-10b981?style=flat-square&labelColor=1f2937)](#hybrid-signatures-on-the-record)&nbsp;[![TLS: X25519MLKEM768 measured on 2 of 2 public hosts](https://img.shields.io/badge/TLS-X25519MLKEM768_%C2%B7_2_of_2_hosts-2563eb?style=flat-square&labelColor=1f2937)](#tls-key-exchange)&nbsp;[![Passkeys: classical, ES256](https://img.shields.io/badge/passkeys-classical_(ES256)-f43f5e?style=flat-square&labelColor=1f2937)](#passkeys-not-post-quantum-yet)&nbsp;[![Cryptography Bill of Materials: CycloneDX 1.6](https://img.shields.io/badge/CBOM-CycloneDX_1.6-0ea5e9?style=flat-square&labelColor=1f2937)](cbom.cdx.json)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[Hybrid signatures](#hybrid-signatures-on-the-record) · [TLS](#tls-key-exchange) · [Passkeys](#passkeys-not-post-quantum-yet) · [Harvest now, decrypt later](#harvest-now-decrypt-later) · [Verify it](#verify-it-yourself)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/post-quantum-dark.svg"><img src="../assets/pages/post-quantum-light.svg" alt="What holds against a quantum computer: audit checkpoints signed with Ed25519 and ML-DSA-65, both must verify; TLS with the hybrid X25519MLKEM768; sealed data AES-256-GCM; a money row's intent and the passkeys still classical (animated)" width="100%"></picture>

*30 November 2026. Test money only.*

A large quantum computer running Shor's algorithm would break the public-key algorithms most software signs and
agrees keys with today (Ed25519, ECDSA, RSA, ECDH, X25519). None is known to exist. Two risks matter before one does:

- **Harvest now, decrypt later:** traffic recorded today, opened later.
- **Forgery later:** an old signature forged once the key can be broken, to rewrite history.

This page says what Purser does about each, measured, and where it stops. It claims nothing more: nothing here is
"quantum-proof".

| | Now | Status |
|---|---|---|
| Audit checkpoints (runner and Purser Cloud's engine) | Ed25519 **and** ML-DSA-65 (FIPS 204), both must verify | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled |
| Audit pack and compliance-evidence manifests | Ed25519 **and** ML-DSA-65, both must verify | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled |
| A money row's intent (written per money row) | Ed25519 | Classical, by design (below) |
| TLS to `kit11` and `purser-try` | X25519MLKEM768 (X25519 + ML-KEM-768, FIPS 203) when the client offers it | Post-quantum hybrid key exchange, [measured](#tls-key-exchange) |
| Release files (each release's `SHA256SUMS`) | The maintainer's SSH tag signature, Sigstore attestations and SLSA provenance (ECDSA P-256); **and** SLH-DSA-SHA2-192s (FIPS 205) over `SHA256SUMS` once the maintainer's key is set | Post-quantum signature in the release workflow since 4 Dec 2026; no release carries one yet ([below](#release-signature-slh-dsa)) |
| TLS from the runner to partners (Airwallex sandbox, Anthropic API, Alta testnet) | X25519MLKEM768 offered first, classical after it (`src/lib/pqTls.ts`) | Post-quantum hybrid: all 5 partner hosts accepted it, [measured 4 Dec 2026](#outbound-the-runner-to-partners) |
| TLS from the Workers to partners (`fetch()` subrequests) | Cloudflare's choice, not ours | **Not measured** ([below](#outbound-the-workers-to-partners)) |
| Sealed data at rest (Purser Cloud) | AES-256-GCM | Not threatened by known quantum attacks |
| Backup of the root keys (the runner's checkpoint key, the Worker master secrets) | Shamir's Secret Sharing over GF(2^8), k of n (2 of 3 by default), offline | Information-theoretically secure: not threatened by a quantum computer ([below](#harvest-now-decrypt-later)) |
| Passkeys (every approval) | WebAuthn ES256 (ECDSA P-256); ML-DSA (RFC 9964) asked for first and verified | **Classical** until platforms ship post-quantum passkeys; Purser's verification is ready ([below](#passkeys-not-post-quantum-yet)) |
| Hybrid post-quantum approval (the default for a passkey with PRF) | The passkey's ES256 **and** ML-DSA-87 (FIPS 204, category 5) over the same terms, the ML-DSA key a software key wrapped under the passkey's PRF output | **Post-quantum hybrid** for every key whose passkey gives a PRF output, since 4 Dec 2026; one without stays "classical (no post-quantum leg)", labelled; a new company requires hybrid approvals ([below](#hybrid-post-quantum-approval-passkey--ml-dsa-87-today)) |
| Web Push, partners' tokens, the testnet chain | ECDH P-256, RSA, secp256k1 | Classical; fixed by the standards and partners ([CBOM](cbom.cdx.json)) |

Every cryptographic asset the code uses, where, and its quantum status: the
[Cryptography Bill of Materials](cbom.cdx.json) (CycloneDX 1.6, `npm run cbom`; `test/cbom.test.ts` greps the code
so it cannot go stale).

## Hybrid signatures on the record

The audit log is hash-chained (SHA-256), and signed checkpoints pin it from outside the database
([security.md](../security.md), `src/audit/checkpoint.ts`). Hash chains are not threatened by known quantum attacks;
the signatures were Ed25519 alone, which Shor's algorithm breaks. From 30 November 2026:

- **What is signed.** A new checkpoint, an audit pack's manifest and a compliance-evidence manifest carry
  `sig_scheme: "ed25519+ml-dsa-65"` and the ML-DSA-65 public key *inside* the body both keys sign, the Ed25519
  signature as before, and an ML-DSA-65 signature beside it (`pq_sig`, `pq_signature`). A hybrid record verifies only
  when **both** do: a forger who can make Ed25519 signatures still has to forge ML-DSA-65, and a flaw in the younger
  ML-DSA-65 (or in its library) still leaves Ed25519 to forge. Stripping the ML-DSA-65 half fails too: Ed25519 signed
  the marker. Each kind of record is signed under its own FIPS 204 context string (`purser.checkpoint/v1`,
  `purser.signed-manifest/v1`), deterministically, so the same manifest gives the same bytes, as with Ed25519.
- **No downgrade.** Once a chain of checkpoints has a hybrid one, every checkpoint after it must be hybrid under the
  chain's ML-DSA-65 key (`downgrade` otherwise), and a hybrid checkpoint with another ML-DSA-65 key is `unknown_key`.
  Rotation hands both keys on (`rotate_to.pq_public_key`).
- **No new secret.** The ML-DSA-65 key pair is derived from the Ed25519 key's 32-byte seed: HKDF-SHA-256 (salt
  `purser.hybrid-signature/v1`, info `purser/checkpoint/ml-dsa-65/v1`) gives a 32-byte seed for ML-DSA-65 key
  generation (`src/audit/pq.ts`). On the runner the seed is the PKCS#8 file's (`PURSER_CHECKPOINT_KEY_FILE`); in Purser
  Cloud it is the one each company's key is already derived from the Worker secret. Someone who solves the discrete
  logarithm of the Ed25519 public key learns its secret scalar (SHA-512 of the seed, clamped), not the seed, so the
  ML-DSA-65 key stays out of their reach.
- **Records made before** carry Ed25519 alone. They verify as before and are labelled: `npm run verify-audit` prints
  how many checkpoints are "Ed25519 only (signed before hybrid signatures)" and from which one the chain is hybrid; the
  pack verifier says "Ed25519 only: made before hybrid signatures". A forger of Ed25519 could forge those; the test
  below shows it, on purpose. A chain written before goes on hybrid without a break: the next checkpoint is hybrid.
- **Where the keys are published.** `GET /v1/audit/checkpoint-keys` lists each company's Ed25519 key and the ML-DSA-65
  key of its hybrid checkpoints (with `algorithm` on each); each `audit.checkpoint` webhook carries `sig_scheme`,
  `pq_public_key` and `pq_sig`; `npm run verify-audit -- keygen --out <file>` prints both and writes them to
  `<file>.pub.json`; `GET /v1/engine` shows `audit_checkpoints.pq_key_id`. Pin both:
  `npm run verify-audit -- --trust <ed25519 key>,<ml-dsa-65 key>`. With an ML-DSA-65 key pinned, a file vouched for
  only by Ed25519-only checkpoints is `untrusted`.
- **Without the library**, a verifier still checks the Ed25519 half and says the ML-DSA-65 half was **NOT checked**
  (`pq_not_checked`; the pack's signature check `not_checked`): never a pass. The runner and the engine refuse to sign
  without it (a broken configuration, every sensitive operation refused), so a hybrid chain is never continued with
  Ed25519 alone.

**The attack, tested.** `quantum-forged-checkpoint` in the [zero-trust matrix](../zero-trust.md): an attacker who
writes the ledger and can make Ed25519 signatures under the runner's key (simulated by an oracle that signs with the
Ed25519 key and holds nothing else) rewrites a money row, recomputes the hash chain and signs every checkpoint and
intent again, keeping the ML-DSA-65 signatures it cannot make. The gate before a payment refuses
(`audit_checkpoint_mismatch`, `audit.checkpoint_refused`) and `verify-audit` fails on ML-DSA-65; the same forgery over
Ed25519-only checkpoints verifies. More cases (stripping, a forger's own ML-DSA-65 key, downgrade, rotation, the pack and
the evidence): `test/audit-checkpoint-pq.test.ts`, `test/audit-pack-pq.test.ts`.

**What it does not cover.**

- **A money row's intent stays Ed25519.** An intent is signed for every money row, before the row is committed, and
  only bridges the seconds until the checkpoint after it (`src/audit/checkpointer.ts`). ML-DSA-65 is signed once per
  checkpoint, never per row (the CPU budget, below). A forger of Ed25519 who also writes the ledger could make an intent
  excuse a forged money row appended after the latest checkpoint; every checkpoint already written still holds.
- **The proof bundle of a /try payment** (`purser.proof-bundle/v1`) carries no signature of ours: its signature is the
  CFO's passkey (ES256 today; ML-DSA once a platform makes one, below), and the engine's record beside it is checked
  against its own hashes. The offline receipt
  verifier (`npm run verify-approval`) stays on Node's own crypto (`test/verify-receipt-deps.test.ts`).
- Someone who writes both a company's Durable Object storage and the cloud's D1 and can forge Ed25519 could write a
  whole new chain from its first checkpoint with an ML-DSA-65 key of their own. The customer's copy of each checkpoint
  (the webhook) and the ML-DSA-65 key pinned by the customer are what catch that.

### The library

[`@noble/post-quantum@0.7.1`](https://www.npmjs.com/package/@noble/post-quantum), pinned exactly in `package.json` and
the lockfile, MIT licence.

- **What it is:** pure JavaScript, no native code, the same in Node and in a Cloudflare Worker. It implements ML-DSA
  from FIPS 204 (final, August 2024) and SLH-DSA from FIPS 205, checked against NIST's ACVP vectors and Wycheproof, as
  its README states. Purser uses its ML-DSA in the product and its SLH-DSA only in the release script
  ([below](#release-signature-slh-dsa)).
- **Audit status, in its own words: "The library has not been independently audited yet"; version 0.6.1 was
  self-audited by its author in April 2026**, and 0.7.1 has changes since.
- **Timing:** its README does not claim constant-time execution (JavaScript cannot promise it). Signing runs only in
  our own runner process and in our own Durable Object, never for an outside caller to time.
- **Dependencies:** `@noble/hashes`, `@noble/curves` and `@noble/ciphers` 2.4.0, pinned by it.
- **Loaded lazily:** a dynamic import where Purser Cloud sets a company's checkpoints up, and in Node a synchronous
  load the first time a checkpoint is signed or a hybrid record verified (`test/verify-receipt-deps.test.ts`); for an
  ML-DSA passkey (4 Dec), a dynamic import where its signature is first checked, or in Node a synchronous load, and
  never a static import (`src/passkey/mlDsa.ts`, `test/passkey-pq.test.ts`). Nothing else in the product imports it.
  Outside the product, `scripts/pq-release-sign.ts` imports its SLH-DSA module.

### Size and CPU

Measured on 30 November 2026 (Linux x86-64):

| | Node 22.23.5 | Local workerd (Miniflare, `nodejs_compat`), timed from outside a request |
|---|---|---|
| Sign one hybrid checkpoint (Ed25519 + ML-DSA-65) | about 10 ms (warm) | 9.9–13.7 ms |
| Sign and verify one | about 12 ms (mean of 50, warm) | 13.7–15.3 ms |
| Ed25519 alone, sign and verify | well under 1 ms | 0.24–0.69 ms |
| Key generation (once per key, then cached) | about 22 ms the first time | not measured |

An ML-DSA-65 signature is 3,309 bytes and a public key 1,952 (FIPS 204); a hybrid checkpoint line is 7,489 bytes (an
Ed25519-only one a few hundred). A Worker request may use 30 s of CPU by default (paid plans); one checkpoint is a few
tens of milliseconds at most. To keep it there:

- ML-DSA-65 is signed **once per checkpoint**, never per row, and only where a checkpoint is written (after a money
  action, before a sensitive operation, on the schedule), never on an ordinary request.
- It is **verified once**: when a Durable Object starts, the lines up to the checkpoint it already knows (the anchor
  in D1, or the process's memory) are pinned by their hash links to that checkpoint's id, so their ML-DSA-65
  signatures are not verified again (Ed25519 still is, on every line); a store that does not reach that checkpoint, or
  reaches another, is refused as a replay (`WalkOptions.pqCheckedThrough`).
- Bundle: the cloud Worker (`purser-cloud` and `purser-try` share `cloud/src/entry.ts`) grew from 12,664,294 to
  12,716,782 bytes (+52,488), **gzipped 3,056,595 → 3,069,292 bytes (+12,697)**, measured with the esbuild settings of
  `test/cloud-engine-bundle.test.ts`; Cloudflare limits the compressed size (3 MiB = 3,145,728 bytes on the free
  plan, 10 MiB paid), and that test's budget holds. The relay Worker (`kit11`, `worker/src/index.ts`) does not reach
  the library: 8,457,407 bytes, 2,397,951 gzipped, unchanged.

## TLS key exchange

`scripts/pq-tls-check.ts` (`npm run pq-tls-check`; nightly in [`.github/workflows/pq-tls.yml`](../../.github/workflows/pq-tls.yml))
opens a TLS 1.3 connection to each host offering **one** key-exchange group, X25519MLKEM768, so a server without it has
nothing to choose and the handshake fails. It checks the certificate against Node's own root store only (a proxy that
re-terminates TLS cannot pass that, and is never read as the host), then asks Cloudflare's `/cdn-cgi/trace` over the
same connection which group it negotiated (`kex=`). A host passes only when both say X25519MLKEM768. Node does not
report the hybrid group itself (`getEphemeralKeyInfo()` is empty for it), hence the two independent signs.

| Date | Host | Group | Result | Evidence |
|---|---|---|---|---|
| 2026-11-30 | `kit11.max-31b.workers.dev` | `X25519MLKEM768` | pq-hybrid | TLSv1.3, X25519MLKEM768 offered alone; certificate Let's Encrypt YE2, verified; trace `kex=X25519MLKEM768` (colo DFW); Node 22.23.5, OpenSSL 3.5.9 |
| 2026-11-30 | `purser-try.max-31b.workers.dev` | `X25519MLKEM768` | pq-hybrid | TLSv1.3, X25519MLKEM768 offered alone; certificate Let's Encrypt YE2, verified; trace `kex=X25519MLKEM768` (colo BOS); Node 22.23.5, OpenSSL 3.5.9 |

Run from a sandbox whose HTTPS goes through a proxy's CONNECT tunnel: the certificate verified against the public roots
shows the handshake was the host's own. For contrast, curl there (OpenSSL 3.0.13, which has no ML-KEM) got
`kex=X25519`: **a client that does not offer the hybrid group gets classical X25519**. Current Chromium-based browsers
and Firefox offer X25519MLKEM768 by default; the certificates themselves are classical (forging one needs a quantum
computer at connection time, not later).

### Outbound: the runner to partners

**What the runner offers (4 December 2026).** Every HTTPS connection the runner (Node) opens offers X25519MLKEM768
first, then X25519, P-256 and P-384 for a server without it: `src/lib/pqTls.ts` sets Node's `tls.DEFAULT_ECDH_CURVE`
to `X25519MLKEM768:X25519:P-256:P-384` once per process, which every TLS context made without its own list uses, the
client side included: Node's `fetch` (undici), so the Anthropic SDK, viem's HTTP transport to Alta's RPC and the
Airwallex client. Each partner client calls `ensurePqTls()` before its first request (the Airwallex client, the
Anthropic clients, `rpcUrl()` and the facilitator calls in `src/metal/`). Certificate verification, the roots, TLS
versions and ciphers are untouched. On a Node whose OpenSSL has no ML-KEM (before 3.5) the list is refused, the
process keeps its classical default without failing, and the one line said at first use says so:
`outbound TLS: post-quantum hybrid X25519MLKEM768 offered first, classical fallback (...)` or
`outbound TLS: classical key exchange only, ...`. Tests (offline): `test/pq-tls-outbound.test.ts`, including a
loopback server that accepts X25519MLKEM768 alone, which the runner's list completes and a classical-only client
does not, and an untrusted certificate still refused.

Honestly said: on Node 22.23.5 with OpenSSL 3.5.9 (`.nvmrc`), `fetch` already offered X25519MLKEM768 before this
change (OpenSSL 3.5's own default groups; measured: Cloudflare's trace said `kex=X25519MLKEM768` with
`tls.DEFAULT_ECDH_CURVE` left at `auto`, and `kex=X25519` with it set to `X25519:P-256`). The module makes it our
choice rather than the OpenSSL build's, and says which set is in use.

**What each partner accepts.** `npm run pq-tls-partners` (the same script, `--partners`) opens two TLS 1.3
handshakes to each partner host the runner's code calls, sending nothing over either: one offering X25519MLKEM768
**alone** (completing it means the host chose it: a TLS 1.3 server can only pick a group the client offered), and a
control offering only `X25519:P-256` (so a refusal is read as "no ML-KEM" only when the same host completes a classical
handshake end to end). Certificates are verified against Node's own root store only. Record:
[`docs/evidence/pq-tls-partners-2026-12-04.json`](../evidence/pq-tls-partners-2026-12-04.json).

| Date | Partner | Host | X25519MLKEM768 alone | Certificate (verified) | Classical control |
|---|---|---|---|---|---|
| 2026-12-04 | Airwallex | `api.sandbox.airwallex.com` (sandbox API) | **accepted** (pq-hybrid) | DigiCert / GeoTrust TLS RSA CA G1 | X25519 |
| 2026-12-04 | Airwallex | `files.sandbox.airwallex.com` (sandbox file uploads) | **accepted** (pq-hybrid) | Google Trust Services / WE1 | X25519 |
| 2026-12-04 | Anthropic | `api.anthropic.com` (Claude API) | **accepted** (pq-hybrid) | Google Trust Services / WE1 | X25519 |
| 2026-12-04 | Alta (formerly Metal) | `x402-testnet.metalntwx.com` (testnet x402 facilitator) | **accepted** (pq-hybrid) | Google Trust Services / WR3 | X25519 |
| 2026-12-04 | Alta (formerly Metal) | `rpc-testnet.metalntwx.com` (testnet RPC host) | **accepted** (pq-hybrid) | Google Trust Services / WR3 | X25519 |

Node 22.23.5, OpenSSL 3.5.9, TLSv1.3 every time; run from a sandbox whose HTTPS goes through a proxy's CONNECT
tunnel, so the certificate verified against the public roots is what shows each handshake was the host's own. The
method discriminates through that same proxy: `npm run pq-tls-check -- httpbin.org` was refused the X25519MLKEM768-only
handshake (TLS alert 40, handshake failure) on the same day. Limits, said plainly:

- The Alta RPC URL the runner uses is a credential (`METAL_RPC_URL`) and is not in the repository; the host measured
  is the one its shape in the tests carries (`rpc-testnet.metalntwx.com`), handshake only, no path or key sent. A
  `METAL_RPC_URL` on another host is not covered by this row.
- The Anthropic API from the engine in Purser Cloud is a Worker's `fetch()`, not the runner's (next section).
- One day's reading from one place. The nightly workflow repeats it (informational: a partner without ML-KEM does
  not fail it; only our own hosts do).

### Outbound: the Workers to partners

Purser Cloud (`purser-cloud`, `purser-try`) and the relay (`kit11`) run as Cloudflare Workers, the two public ones on
`workers.dev`; their `fetch()` subrequests to Airwallex, the Anthropic API and Alta leave from Cloudflare's network
with Cloudflare's TLS client, which code here does not configure (a Worker has no `tls.DEFAULT_ECDH_CURVE`;
`ensurePqTls()` does nothing there). What Cloudflare states:

- *Automatic key exchange* "applies to all outbound connections for the zone, including `fetch()` requests from
  Workers"; Cloudflare scans origins about every 24 hours and "selects `X25519MLKEM768` when the origin supports it and
  compliance requirements allow it", otherwise a classical group
  ([developers.cloudflare.com/ssl/origin-configuration/automatic-key-exchange](https://developers.cloudflare.com/ssl/origin-configuration/automatic-key-exchange/),
  updated 23 Nov 2026; also [pqc-to-origin](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-to-origin/)).
- Earlier (29 Sep 2023), Cloudflare announced post-quantum key agreement "for fetch() requests made by Workers on your
  zone", then the draft X25519Kyber768 after a HelloRetryRequest
  ([blog.cloudflare.com/post-quantum-to-origins](https://blog.cloudflare.com/post-quantum-to-origins/)).

Both speak of Workers **on a zone**; neither page mentions `workers.dev` or subrequests to third-party hosts outside
the zone's origins, which is what ours are (`purser-cloud` declares no zone route in this repository either). So: **not measured, and not claimed**. All five partner hosts above accept
X25519MLKEM768, so a Cloudflare client that offers it would get it; whether ours does is unknown. Measuring it needs a
Worker that fetches a Cloudflare-fronted host's `/cdn-cgi/trace` and reports `kex=`; no deployed Worker does, and none
was deployed for this.

## Release signature (SLH-DSA)

Every signature a release carried until now is classical: the maintainer's SSH tag signature, GitHub's Sigstore
attestations and the SLSA provenance (ECDSA P-256, [release-verification.md](release-verification.md)). Someone who
could one day break those keys could forge a release that verifies. From 4 December 2026 the release workflow can add a
post-quantum signature beside them: **SLH-DSA** (FIPS 205) over the release's `SHA256SUMS`, which names every release
file by its SHA-256, so one signature covers them all.

- **Why SLH-DSA.** It is the stateless hash-based signature among NIST's post-quantum standards: its security rests on
  the hash function (SHA-256 here), not on a lattice problem as ML-DSA's does, so it is the most conservative choice for
  a key that signs rarely and must hold for years. It is slow to sign and its signatures are large, neither of which
  matters once per release. The stateful hash-based schemes (LMS, XMSS) are also post-quantum, and NIST IR 8547 says
  they "may be useful for applications like software and firmware signing", but each signature uses up a one-time key
  that must never be used again, a counter to keep safe across machines and restores; SLH-DSA has no state to lose.
- **Why SLH-DSA-SHA2-192s.** NIST security category 3, the category of the ML-DSA-65 that already signs the audit
  record, rather than the minimum (category 1, `128s`): a release key is long-lived and a forgery under it would vouch
  for any later `SHA256SUMS`, so it gets the margin. The "s" (small) variant: a 16,224-byte signature instead of 35,664
  for "f", paid for in signing time, about 3.4 s on Node 22.23.5 (measured 4 Dec 2026, Linux x86-64; `128s` took
  1.6 s), once per release; verifying takes about 5 ms. SHA2 rather than SHAKE: the hash the release already uses, and
  several times faster in the library. The public key is 48 bytes.
- **What is signed.** The exact bytes of `SHA256SUMS`, as pure SLH-DSA (not the pre-hash variant), under the FIPS 205
  context string `purser.release-sha256sums/v1`, so a signature this key made for anything else is not a release
  signature. Signing is hedged (fresh randomness mixed in, the library's default), so two signatures over one file
  differ and both verify. The file `SHA256SUMS.slh-dsa.sig` holds the algorithm, the context, the key's SHA-256, the
  signed file's SHA-256 and the signature (base64); those fields only explain a refusal, the SLH-DSA verification
  decides.
- **Where the key is.** The maintainer makes the key pair on their own computer; nothing in the repository or in CI
  generates one. The public key is committed at `docs/security/pq-release-key.pub` (one line,
  `purser-release-key-v1 slh-dsa-sha2-192s <base64>`); the secret key goes in one GitHub secret,
  `PQ_RELEASE_SIGNING_KEY`, in the `release` environment, which the release job names. **No key is committed yet**,
  so no release carries this signature yet.
- **In the release workflow** ([release.yml](../../.github/workflows/release.yml), job `release`): one step, right
  after `SHA256SUMS` is written, gets the secret through its own `env` (never in a `run:` line, never printed, unset
  before the check that follows), signs with `scripts/pq-release-sign.ts`, refuses a secret key whose public key is
  not the tag's `docs/security/pq-release-key.pub`, verifies the signature and writes the result to the run's summary;
  `SHA256SUMS.slh-dsa.sig` is then published with the other files. Without the secret, or for a tag without the
  script or the public key, it writes a notice and the release is made as before. Signing needs no network, so
  Harden-Runner's list is unchanged. `test/pq-release-sign.test.ts` holds the step to that.

**Verify a release's post-quantum signature**, in the folder with the release's files, with a clone of this repository
(Node 22.18 or later, `npm ci` once in the clone):

```sh
sha256sum -c SHA256SUMS                                       # the files are the ones SHA256SUMS names
npm --prefix <your clone> run pq-release-verify -- SHA256SUMS SHA256SUMS.slh-dsa.sig --key <your clone>/docs/security/pq-release-key.pub
```

It prints `OK: SHA256SUMS (sha256 …) is signed with slh-dsa-sha2-192s (FIPS 205) by the key …` and exits 0, or
`REFUSED: …` and exits 1. Without `--key` it uses the clone's `docs/security/pq-release-key.pub`. For a release signed
before a key rotation, take the key the release's own tag committed: `git -C <your clone> show
vX.Y.Z:docs/security/pq-release-key.pub > key.pub` and pass `--key key.pub`. A key read from the repository is only as
trustworthy as the repository: compare its SHA-256 (the `key` the check prints) with the one in the release notes.

**The maintainer's steps, once** (on your own computer, signed in to GitHub as the maintainer):

1. In an up-to-date clone of `main`, after `npm ci`, make the key pair. The secret key goes outside the repository; the
   command refuses to overwrite an existing file and never prints the secret:

   ```sh
   npm run pq-release-keygen -- --out ~/purser-release-slh-dsa.key --pub docs/security/pq-release-key.pub
   ```

2. Keep a copy of `~/purser-release-slh-dsa.key` offline (a password manager or an encrypted drive). It is the only
   copy: lose it and the next release needs a new key.
3. Put the secret key in GitHub. Settings, Environments: open `release` (create it if no release has run since this
   change; the release job names it), under Deployment branches and tags choose Selected and add the tag rule `v*`,
   then Add environment secret: name `PQ_RELEASE_SIGNING_KEY`, value the one line of the secret key file. Or with the
   GitHub CLI, which reads the value from the file without showing it:

   ```sh
   gh secret set PQ_RELEASE_SIGNING_KEY --env release -R agamemnon-coder/x402-business-agents < ~/purser-release-slh-dsa.key
   ```

   A repository secret of the same name works too (leave out `--env release`), but then a workflow on any branch could
   read it; the environment limited to `v*` tags keeps it to release runs.
4. Commit `docs/security/pq-release-key.pub` on a branch and merge it as a pull request, before the next release is
   tagged: the release job signs only for a tag that holds the public key. Put the key's SHA-256 (the `key-sha256`
   line of the first `SHA256SUMS.slh-dsa.sig`, or the one keygen printed) in that release's notes.
5. Tag the next release as before ([releasing.md](../releasing.md#making-a-release)). In the run's summary, the step
   "Post-quantum signature over SHA256SUMS" prints `SHA256SUMS.slh-dsa.sig: OK: …`, and the release lists
   `SHA256SUMS.slh-dsa.sig`. Check it once from a download, as above.

To rotate the key: the same steps with a new file name, replacing the secret and the committed public key together;
releases signed before stay verifiable with the public key their tag holds.

**What it does not cover.**

- It does not replace the other signatures; it sits beside them. Sigstore and SLSA say which workflow built the files;
  this signature says the maintainer's key vouched for `SHA256SUMS`. The SSH tag signature and the Sigstore and SLSA
  certificates stay classical until OpenSSH, Sigstore and GitHub offer post-quantum ones.
- The secret key is a GitHub secret: whoever can run code in the release job with that environment (GitHub itself, or
  code the signing step loads, which is `@noble/post-quantum` and its `@noble` dependencies from the tag's lockfile)
  could sign. Our code never sends it anywhere or writes it out.
- Each file is bound to `SHA256SUMS` by SHA-256, which the [CBOM](cbom.cdx.json) puts at NIST category 2; the
  signature is category 3. The library is not independently audited ([above](#the-library)).
- Releases made before the key is set carry no post-quantum signature, and the nightly
  [release-verify.yml](../../.github/workflows/release-verify.yml) does not check this one yet.

## Passkeys: not post-quantum yet

Every approval is a WebAuthn passkey signature over the hash of the exact terms. Today that signature is ES256 (ECDSA
P-256): WebAuthn and FIDO2 platforms (Apple, Google, Microsoft, security keys) do not make post-quantum passkeys yet.
**Purser's side is ready for the day they do** (4 December 2026, below); what remains is the platforms. Until then,
the risk is the classical one:

- An approval **expires in minutes** and is used once, so forging one *later* buys nothing: the payment it approved
  has run, and a new payment needs a new signature over new terms, checked live.
- What remains is **long-term forgery of old approvals**: someone who can one day break P-256 forges an approval for
  terms that were never signed, to make a past payment look approved. The audit log records each approval (who, the
  credential, the terms hash, the stored assertion's hash), and the **hybrid checkpoints** over the audit log pin those
  rows: a forged approval written in later does not match a checkpoint that ML-DSA-65 signed. That holds for approvals
  recorded after hybrid checkpoints began (30 November 2026).

**Verification is ready.** RFC 9964 (May 2026) puts ML-DSA (FIPS 204) in COSE, and Purser implements exactly that:

- **The key.** COSE key type **AKP** (kty `7`), with `alg` (label 3) **-48** ML-DSA-44, **-49** ML-DSA-65 or **-50**
  ML-DSA-87, and `pub` (label -1) the FIPS 204 public key of exactly 1312, 1952 or 2592 bytes; a key with `priv`
  (label -2), another algorithm, another size or another key type claiming ML-DSA is refused
  (`src/passkey/mlDsa.ts`). Pure ML-DSA with the empty context, never HashML-DSA (RFC 9964 section 5).
- **Enrolment asks for it first.** Every page that makes an approval passkey or a security key (Purser Cloud's console,
  `/try`, the relay's enrolment page) lists `pubKeyCredParams` as ML-DSA-65 (-49), ML-DSA-87 (-50), ML-DSA-44 (-48),
  then ES256 (-7) and RS256 (-257). WebAuthn reads the Relying Party's order as its preference, and a platform skips an
  algorithm it does not support, so every device today makes ES256 exactly as before, and the first that supports
  ML-DSA makes an ML-DSA passkey. Where the verifier is ES256 alone (a Purser Cloud sign-in key, the relay's MFA
  sign-in, the `/try` desk Worker), the page still asks for ES256 alone. An ML-DSA passkey is enrolled with attestation
  "none" only, as every enrolment asks.
- **The signature is checked where an ES256 one is.** The same bytes are signed (authenticatorData ‖
  SHA-256(clientDataJSON)) over the same challenge (SHA-256("purser/approve/v1" ‖ terms_sha256)), with every other
  check unchanged: the passkey verifier (`src/passkey/webauthn.ts`), the execution guard's synchronous re-check
  (`src/passkey/storedSignature.ts`), `npm run verify`, and `/verify`'s plain-JavaScript checks of a proof bundle
  (`src/proof/bundle.ts`: WebCrypto ML-DSA where the browser has it, `@noble/post-quantum` in `npm run
  verify-bundle`; where neither is there, the signature check fails and says so, never passes). The fingerprint a
  person compares is SHA-256 of the key's SubjectPublicKeyInfo as RFC 9881 encodes it, which the test checks against
  RFC 9881's own example. `@simplewebauthn/server` checks ML-DSA only through WebCrypto ML-DSA, which neither Node 22 nor
  a Worker has, so ML-DSA passkeys take Purser's own path; ES256 and RS256 still go through the library.
- **Tests** (`test/passkey-pq.test.ts`): a software ML-DSA passkey enrols and approves on the runner and pays in
  Purser Cloud; one changed cent, another key, a COSE key that is not what it says, a counter going back and a missing
  library are each refused; ES256 flows are unchanged beside it.

**What remains.** The platforms: when Apple, Google, Microsoft or a security-key maker ships ML-DSA passkeys, each
person enrols one (the existing key flows: a second key, endorsed by the active one) and retires the ES256 key; while
both exist, an approval over a high amount can ask for both. Not done here: the offline receipt (`npm run
verify-approval`) stays ES256 on Node's own crypto, so an approval made with an ML-DSA passkey gets no receipt
(`src/dossier/dossier.ts` makes them for P-256 keys only; `npm run verify` and the proof bundle check it); an ML-DSA
key cannot be an on-chain account owner (the contract verifies P-256); and composite (hybrid) COSE algorithms are still
drafts (draft-prabel-jose-pq-composite-sigs).

### Hybrid post-quantum approval (passkey + ML-DSA-87), today

The passkey itself stays classical: platform passkeys (iCloud Keychain with Face ID, Google Password Manager, Windows
Hello) make their keys inside the authenticator and offer ES256, EdDSA or RS256, so nothing a website does makes Face ID
sign with ML-DSA. What Purser builds today is a **second, post-quantum key that only the passkey unlocks**: an
ML-DSA-87 key (FIPS 204, the highest category; ML-DSA-65 is accepted too) made in the browser, whose 32-byte seed is
wrapped under a key that only this passkey's **PRF output** gives (the WebAuthn PRF extension, W3C WebAuthn Level 3 section 10.1.4 [1]). Its accurate name, in the console
and the records: **hybrid post-quantum approval (passkey + ML-DSA-87)**. A key without it is labelled **classical
(no post-quantum leg)**.

**Hybrid is the default** (the owner's decision, 4 December 2026). Every new approval key asks for PRF when it is
created; when the passkey reports it, the console sets up the ML-DSA-87 key at once (one more Face ID, right after). A
classical-only key is made only when the passkey gives no PRF output: it is labelled "classical (no post-quantum leg)",
and the next time that key is used in a ceremony that does give a PRF output, the console offers the upgrade.

**"Require hybrid approvals", per company.** On for a new company (its first approval key enrolled from now on), off
for an existing company until every one of its approval keys is hybrid, when it turns on by itself (audited, told to
every owner). It is in force from the day the company has its first post-quantum key, so a new company whose devices
give no PRF output still approves with its classical keys (labelled) instead of being locked out. In force, an approval
by a classical key is refused at intake and does not run at the execution guard; a post-quantum key cannot be removed
(it would leave its passkey unable to approve); and it is turned off only by a change both legs of a hybrid key sign,
over on or off, the policy's next version and the company (`POST /v1/engine/passkey/pq/policy`; the runner's
`pq_key` inbox, op `policy`), so neither a forged classical signature nor a replayed old change turns it off
(`src/passkey/pqLegs.ts`, `src/passkey/pqApproval.ts` setRequireHybrid).

**Why ML-DSA-87.** Measured on 4 December 2026 with `@noble/post-quantum` 0.7.1 on Node 22, one 2.1 GHz Xeon core (the
average of 50 runs after warm-up, the approval message and context as signed):

| | Public key | Signature | Key generation | Sign | Verify |
| --- | --- | --- | --- | --- | --- |
| ML-DSA-65 (category 3) | 1952 B | 3309 B | 4.9 ms | 20.9 ms | 4.7 ms |
| ML-DSA-87 (category 5) | 2592 B | 4627 B | 7.1 ms | 23.7 ms | 7.6 ms |

The highest category costs about 3 ms more to sign in the worker, 3 ms more to verify in the engine and the guard, and
1318 bytes more per approval: within every limit (the relay's 16 KB submission, the approve route's 64 KB; the /try pay
route, which carries the terms, the credential and the leg, went from 8 KB to 16 KB for it). So a new key is ML-DSA-87;
an ML-DSA-65 key (COSE alg -49) is still accepted and verified the same way. These are server timings; a phone's browser
signs more slowly, and was not measured here.

**It is never weaker than the passkey alone.** The passkey's signature over SHA-256("purser/approve/v1" ‖ terms_sha256)
is still required and checked exactly as before, at intake and again by the execution guard (money-path invariants 1
and 2 unchanged). The ML-DSA leg is added beside it, never instead of it. Once a passkey has a post-quantum key:

- an approval needs **both legs over the same terms_sha256**: ES256 alone is refused (no downgrade), ML-DSA alone is
  refused (the passkey signature still has to verify), a leg over other terms (0.61 against 0.60), a leg replayed from
  other terms and a leg by another key are refused (`src/passkey/pqLegs.ts` approvalLeg, in `src/passkey/process.ts`);
- the execution guard re-verifies the stored leg before any transfer, with the key that was enrolled for that passkey
  when it signed; a missing, changed or moved leg refuses the payment (`storedLegRefusal`, in
  `src/policy/signedApproval.ts`), and `npm run verify` checks the same;
- the key is **bound to exactly this passkey**: at enrolment the passkey signs a binding of SHA-256 of the ML-DSA public
  key, the credential id and the company's id, and the ML-DSA key signs the same binding (proof of possession). A stolen
  ML-DSA key cannot be paired with another credential or another company;
- **removing** the key needs a request both legs signed (over the key id, the credential and the company): a forged
  classical signature alone cannot strip the leg. A key id is never enrolled twice, so an old enrolment replayed brings
  nothing back.

An attacker therefore has to defeat **both**: the passkey (the person's Face ID on their device, or a quantum computer
against ES256) **and** the ML-DSA key, which exists unwrapped only on the person's device, in the browser, during a
signature (malware on that device at that moment). Against a quantum adversary who forges ES256 it holds while ML-DSA
holds; against everything else it is at least the passkey it was before.

**The bytes** (`src/passkey/pqShared.ts`, shared by the page and the server; every variable field length-prefixed):

| What | How |
| --- | --- |
| PRF input | `eval.first` = SHA-256("purser/pq-approval-key/v1"); the browser hashes it again as SHA-256("WebAuthn PRF" ‖ 0x00 ‖ input) [1] |
| Wrapping key | HKDF-SHA-256 of the 32-byte PRF output, info "purser/pq-approval-key/wrap/v1", into a non-extractable WebCrypto AES-256-GCM key |
| Wrapped seed | AES-256-GCM, random 96-bit IV, additional data = credential id ‖ company id ‖ version 1 (48 bytes stored) |
| Approval leg | ML-DSA-87 (or -65) over "purser/approve-pq/v1" ‖ the 32 bytes of terms_sha256, ML-DSA context "purser/approve-pq/v1" |
| Enrolment | binding = SHA-256("purser/pq-enrol/v1", SHA-256(public key), credential id, company id, version, alg); the passkey signs SHA-256("purser/approve/v1" ‖ binding) (as an endorsement does), ML-DSA-65 signs "purser/pq-enrol/v1" ‖ binding |
| Removal | binding = SHA-256("purser/pq-remove/v1", key id, credential id, company id); both legs as for enrolment |

**One Face ID per approval.** The same `navigator.credentials.get()` ceremony signs the unchanged challenge and returns
the PRF output. Enrolment is one more ceremony (made right after the passkey is created when it reports `prf.enabled`,
or offered after the first ceremony of a classical key that gave a PRF output, and in Settings under "Your approval
keys"). Purser does not use a PRF output from `create()`: the enrolment's passkey signature must cover the ML-DSA public
key, which the enrolment window's `create()` challenge cannot carry, so enrolment is a `get()` ceremony either way. That
also means it works where an authenticator gives PRF output only at assertion: the specification says "not all
authenticators support evaluating the PRFs during credential creation" [1], and for security keys evaluation at
creation is CTAP 2.2's separate `hmac-secret-mc` extension [2].

**Where the key lives.** Never on the server: the engine stores the public key, the wrapped seed, the IV and both
enrolment signatures (`pq_approval_keys`), and each approval's leg (`pq_approval_signatures`); it never receives the
seed or the PRF output and cannot unwrap. A credential that still carries the PRF output (`toJSON()` includes it [1]) is
refused at every door and nothing of it is stored. In the browser the key is handled only in a **dedicated module Web
Worker** served from Purser Cloud's own origin (`/assets/pq-approval-worker.mjs`, `src/passkey/pqWorker.ts` bundled by
`npm run pq:worker` with `@noble/post-quantum` and nothing else; no CDN). It has no DOM and runs under a CSP of its own
that allows no network, no further script and no eval; the console's CSP is unchanged (`script-src 'nonce-…' 'self'`,
`worker-src 'self'`, no `'unsafe-eval'`). The page hands the PRF output to the worker as a transferred buffer (the page's
copy is detached) and overwrites the browser's own copy; the worker unwraps the seed, signs, and overwrites the seed,
the secret key and the PRF output with zeros; a new key's seed is made in the worker and never leaves it unwrapped;
nothing unwrapped is ever stored.

**Synced passkeys.** WebAuthn associates the PRF with the credential "for the lifetime of the credential" [1], so a
passkey synced to another device should give the same output there, and with the wrapped seed kept by the server every
device of that passkey can approve. Whether a given provider syncs it so is the provider's; a device whose passkey gives
no PRF output cannot unlock the key, says so, and sends nothing.

**Residual risks, honestly.**

- **This is a software ML-DSA key unlocked by the passkey's PRF and Face ID, not a key in the Secure Enclave, a TPM or a
  security key.** While it signs, the seed and the secret key are in the browser's memory.
- **A compromised page or dependency (XSS, a supply-chain change of what Purser serves)** runs in the console's origin.
  It could start the worker itself or ask for a ceremony; the person would still see a Face ID prompt, but in that
  moment it could obtain the PRF output and so the seed. The mitigations are the strict CSP (nonce scripts, own origin,
  no eval), the separate worker with no network, the module loaded only when needed, zeroization, and the shortest life
  in memory; they reduce, they do not remove, this risk. Even then the attacker still needs the passkey signature for
  every approval (the hybrid is never weaker than the passkey).
- **JavaScript cannot promise erasure**: the library's internal buffers and any copies the engine made are not zeroed;
  the derived AES key is a non-extractable CryptoKey that is dropped, not wiped.
- **Before "require hybrid approvals" is in force** (an existing company with a classical key left, or a new company
  with no hybrid key yet), the leg is required per passkey: another person's classical key still approves, labelled.
  Once it is in force, a classical key approves nothing; a new classical approval key can still be enrolled (through the
  existing endorsement or a second owner, an endorsement being a passkey signature only), but it approves nothing until
  it is upgraded.
- **Whoever can write the database** can delete a key row and its legs (a downgrade to the classical check), as they
  can change other policy rows (`docs/security.md`, accepted risks); the post-quantum key rows are not sealed with the
  enrolment seal.
- **Out of this change:** the runner's phone page and the relay route for enrolment (the runner accepts `pq_key`
  submissions from its inbox and checks every approval's leg; the relay forwards an approval's `pq` field as it is, but
  has no enrolment route yet); `/try`'s own pages, which stay classical; the second key of high-risk payments (a security
  key) carries no ML-DSA leg; the offline receipt (`npm run verify-approval`) does not show the leg (`npm run verify` and
  the proof bundle do).

**Platform support** (feature-detected every time; a ceremony without PRF output never breaks an approval of a classical
key). From the primary sources opened on 4 December 2026:

- **Safari / iCloud Keychain:** "WebKit for Safari 18.0 adds support for the WebAuthn prf extension", Safari 18.0 on
  iOS 18, iPadOS 18, macOS Sequoia, Sonoma and Ventura and visionOS 2 [3]. The post does not say whether output is
  given at creation, or anything about iCloud Keychain specifically: Purser does not rely on either.
- **Chrome:** the PRF extension shipped in Chrome (Intent to Ship, 28 April 2023), with the caveats it states: "Not every
  security key supports the underlying hmac_secret functionality", Windows "depends on having a recent version of
  Windows", and "some passkey providers on Android 14 may not support it" [4]. Google Password Manager's support is not
  stated there; it is detected, not assumed.
- **Windows Hello:** the Windows WebAuthn API has PRF fields, including evaluation at creation (`bEnablePrf`,
  `pPRFGlobalEval`, and `bPrfEnabled` / `pHmacSecret` in the answer) [5]. Whether the Windows Hello authenticator itself
  returns PRF output depends on the Windows build; Microsoft's notes for KB5077181 (February 2026), which third parties
  name as the update that added it, say nothing about it [6]. Treated as unknown until detected.
- **Security keys:** CTAP2 `hmac-secret` (two secrets per credential, one with and one without user verification; the
  PRF extension uses the user-verified one [1][2]); output at creation only with CTAP 2.2 `hmac-secret-mc` [2]. Yubico
  documents PRF as the browser name of `hmac-secret`, evaluated "during an authentication ceremony" [7].

**What runs where.** The server needs SHA-256 and ML-DSA-87 / ML-DSA-65 verification only: `node:crypto` (supported in Workers
under `nodejs_compat` [9]) and `@noble/post-quantum` 0.7.1, loaded lazily as before (a Worker loads it at open for a
company with any ML-DSA key, now including a hybrid approval key). The browser needs WebCrypto HKDF, AES-GCM and
`getRandomValues` (Cloudflare documents the same algorithms for Workers [8]; Node 22's global WebCrypto runs the same
browser code in the tests) and ML-DSA from the bundled worker. WebCrypto ML-DSA is not needed (Workers have it only
behind the `webcrypto_modern_algorithms` flag [8]).

**The record.** Each approval's audit row names the key (`passkey.pq_key_id`, `pq_alg: "ML-DSA-87"`); `pq_key.enrolled`,
`pq_key.removed`, `pq_policy.require_hybrid_on` and `pq_policy.require_hybrid_off` are audit events; every owner is
told of each. A /try proof bundle carries the leg (`pq`: scheme,
alg -50 or -49, key id, public key, signature) and `/verify` and `npm run verify-bundle` check it as "post-quantum leg"
(WebCrypto ML-DSA with the context where a browser has it, `@noble/post-quantum` on the command line; where neither is
there the check fails and says so). `npm run verify` re-checks every key's enrolment and removal (both legs) and every
approval's leg.

**Tests** (`test/passkey-pq-hybrid.test.ts`, offline, the browser's own worker code with a PRF authenticator in
`test/support/prfAuthenticator.ts`): enrol with PRF (ML-DSA-87 by default); approve hybrid (runner and Purser Cloud, pay and proof bundle);
ES256 alone and ML-DSA alone refused; a leg over 0.61 when the terms are 0.60, a leg by another key and a leg replayed
from other terms refused; a key bound to another passkey or company refused; a wrong PRF output does not unwrap
(AES-GCM) and no approval is sent; a removal without both legs refused; a passkey without PRF still approves classically
and is labelled; a tampered, deleted or moved stored leg stops the transfer at the guard; "require hybrid approvals" on by default
for a new company and refusing a classical key's approval (intake and guard) once a key is hybrid, off for an existing
company until every key is hybrid, and turned off only with both legs at the next version (a classical signature, another
key's leg and a replay refused); the console's default path, fallback label and upgrade prompt; a credential carrying the PRF
output refused; the worker served from this origin under its own CSP, and the committed bundle is what the build makes.

**What a real deployment needs.** Measure PRF on each platform the company uses (iPhone and Mac with iCloud Keychain,
Chrome with Google Password Manager on Android and desktop, Windows Hello on the company's Windows build, the security
key model) and record which give output at `get()`; a security review of the worker bundle and the console's script
supply chain (Subresource Integrity is not available for a worker; the bundle's SHA-256 is in `cloud/src/pqWorker.gen.ts`);
the runner's phone page and relay route for enrolment; a decision on refusing the enrolment of new classical keys while "require hybrid approvals" is in force
(today they enrol, labelled, and approve nothing until upgraded); and, when platforms ship ML-DSA passkeys (above), moving from this software
key to the authenticator's own.

Sources (opened 4 December 2026): [1] W3C, Web Authentication Level 3, Recommendation 25 August 2026, section 10.1.4,
https://www.w3.org/TR/webauthn-3/#prf-extension · [2] FIDO Alliance, Client to Authenticator Protocol 2.2, Proposed
Standard 14 July 2025, sections 12.7 and 12.8,
https://fidoalliance.org/specs/fido-v2.2-ps-20250714/fido-client-to-authenticator-protocol-v2.2-ps-20250714.html ·
[3] WebKit, "WebKit Features in Safari 18.0", 16 September 2024, https://webkit.org/blog/15865/webkit-features-in-safari-18-0/ ·
[4] Chromium blink-dev, "Intent to Ship: WebAuthn PRF extension", 28 April 2023,
https://groups.google.com/a/chromium.org/g/blink-dev/c/iTNOgLwD2bI · [5] Microsoft, `webauthn.h` (WebAuthn API version
9), https://github.com/microsoft/webauthn/blob/master/webauthn.h · [6] Microsoft, "February 10, 2026—KB5077181",
https://support.microsoft.com/en-us/kb/5077181 · [7] Yubico, "PRF Extension",
https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/ · [8] Cloudflare Workers, Web Crypto,
https://developers.cloudflare.com/workers/runtime-apis/web-crypto/ · [9] Cloudflare Workers, Node.js crypto,
https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/

## Harvest now, decrypt later

- **Sealed data at rest** in Purser Cloud (tokens, alert targets, webhook secrets) is AES-256-GCM under subkeys
  derived with HKDF-SHA-256 (`cloud/src/sealed.ts`): symmetric, and with 256-bit keys Grover's search leaves about 128
  bits. Fine as it is.
- **Backups of the root keys** are split with Shamir's Secret Sharing (`npm run key-split`, since 4 December 2026;
  [key-management.md](key-management.md#splitting-the-root-keys)): fewer than k shares are consistent with every
  possible secret, so no computer, quantum or not, gets anything from them. Each share's SHA-256 commitment to the
  secret is the one computational part (a preimage search; Grover's leaves about 128 bits). What is split: the runner's
  checkpoint key file, whose Ed25519 seed the hybrid Ed25519 + ML-DSA-65 keys come from, and, by the owner, the Purser
  Cloud Worker master secrets. Not done yet: online threshold signing and multi-party computation, so the key is still
  whole where it is used.
- **In transit**, TLS to our public hosts uses the hybrid X25519MLKEM768 for clients that offer it (above), and the
  runner offers it first to every partner (all five partner hosts accepted it on 4 Dec 2026), so traffic
  recorded today cannot be opened by breaking X25519 later.
- **What could be opened later**, if recorded: a Web Push message (ECDH P-256, RFC 8291; a short notice, never terms or
  keys), the ICC exchange's RSA-OAEP key transport (a partner's format; a short-lived token, inside TLS), traffic
  from a client that only offers classical groups, and the Workers' subrequests to partners if Cloudflare's client
  does not offer X25519MLKEM768 to them ([not measured](#outbound-the-workers-to-partners)).
- **Test money only**: the on-chain mandates (secp256k1) are on a testnet; every EVM chain shares that exposure.

## Transition plan

*4 December 2026. The rows marked "in progress (Dec 2026)" are being built now and are updated here as each change is
merged; none of them is claimed before it is.*

**Why now.** On 2 December 2026 Amazon, Anthropic, Apple, Cloudflare, Google, Meta, Microsoft, OpenAI and Oracle
published a [joint statement](https://www.anthropic.com/news/joint-statement-post-quantum-cryptography): "We strongly
support the guidance issued by the U.S. government urging organizations to move to the algorithms in the National
Institute of Standards and Technology (NIST) Post-Quantum Cryptography (PQC) standards and to accelerate the migration
as soon as possible." Those standards are FIPS 203 (ML-KEM, key establishment), FIPS 204 (ML-DSA, signatures) and FIPS
205 (SLH-DSA, hash-based signatures), final since August 2024. The government statement it supports, from the Office
of the National Cyber Director, the NSA and CISA on the same day
([CISA](https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities)),
says that frontier AI models ("SI" in its words) have solved hard mathematical problems with implications for
cryptography, that its "current assessment ... is that recent SI advances do not present an immediate and widespread
threat to that cryptography", and that industry and government should upgrade expeditiously; it cites Executive Order
14412 (June 2026), which accelerates the move to post-quantum cryptography.

**The dates.** [NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), *Transition to Post-Quantum Cryptography
Standards* (final, 27 October 2026; the initial public draft was November 2024), lists ECDSA, EdDSA and RSA signatures
and finite-field and elliptic-curve Diffie-Hellman and RSA key establishment as **deprecated after 2030 and disallowed
after 2035** under NIST standards (its Tables 2 and 4). Under EO 14412 and OMB M-26-15, federal high-value assets and
high-impact systems must use post-quantum key establishment by 31 December 2030 and post-quantum signatures by 31
December 2031. Purser is not a federal system; we take those dates as the outer bounds, and aim to have nothing of our
own that signs or agrees keys to last remain classical-only by 2030. What waits on a platform or a partner is listed
with who has to move.

**Every cryptographic use, from the [CBOM](cbom.cdx.json)**, with what it is now, where it goes and who moves it. Owner
"Purser" is this repository (its maintainer); hybrid means the classical and the post-quantum algorithm together, both
required.

| Use | Now | Post-quantum target | Status | Owner |
|---|---|---|---|---|
| Audit checkpoints, audit packs, compliance-evidence manifests | Ed25519 + ML-DSA-65, both must verify | ML-DSA-65 (FIPS 204), hybrid | **Done** (30 Nov 2026; records before are Ed25519 only, labelled) | Purser |
| A money row's intent | Ed25519 | Hybrid Ed25519 + ML-DSA-65 | **In progress (Dec 2026)** | Purser |
| The /try proof bundle (`purser.proof-bundle/v1`) | No signature of ours (the CFO's ES256 passkey inside, the engine's record checked by its hashes) | A hybrid Ed25519 + ML-DSA-65 signature over the bundle | **In progress (Dec 2026)** | Purser |
| Passkey approvals (WebAuthn: payments, four eyes, enrolment) | ES256 (ECDSA P-256) | ML-DSA passkeys (COSE -48/-49/-50, RFC 9964) | Verifying ML-DSA passkeys: **in progress (Dec 2026)**. Authenticators that make them: **waiting on platform** | Purser (verifier); Apple, Google, Microsoft, security-key makers (authenticators) |
| TLS into `kit11` and `purser-try` | X25519MLKEM768 when the client offers it; certificates ECDSA/RSA | Hybrid key exchange; post-quantum certificates | Key exchange **done** (measured 30 Nov 2026, nightly). Certificates: **waiting on platform** | Cloudflare (edge), certificate authorities; Purser measures it |
| TLS out of the runner and the Workers (Airwallex, Alta, Anthropic) | What both ends offer; not measured | X25519MLKEM768 offered by our side | Our side: **in progress (Dec 2026)**. Each partner's server: **waiting on partner** | Purser (client); Airwallex, Alta, Anthropic (servers) |
| Release files (`SHA256SUMS`) | SSH tag signature; Sigstore attestations and SLSA provenance (ECDSA P-256) | SLH-DSA-SHA2-192s (FIPS 205) beside them | Ready in the workflow (4 Dec 2026); no release signed yet: **waiting on the maintainer's key**. Tag and Sigstore signatures: **waiting on platform** | Purser (maintainer's key); OpenSSH, Sigstore, GitHub |
| Agents' signed offers, agent identity keys | Ed25519 | Hybrid Ed25519 + ML-DSA-65 | Not started | Purser |
| Visa TAP message signatures | Ed25519, as Visa's format fixes it | What Visa's format adopts | **Waiting on partner** | Visa |
| Sealed data at rest, webhook HMACs, key derivation | AES-256-GCM, HMAC-SHA-256, HKDF-SHA-256 | Kept: 256-bit symmetric keys | **Done**: nothing to migrate | Purser |
| Hash chain, terms hash, file hashes | SHA-256, SHA-384, SHA-512, Keccak-256 | Kept | **Done**: nothing to migrate | Purser |
| Web Push to the CFO's phone | ECDH P-256 + AES-128-GCM (RFC 8291), VAPID ES256 | A post-quantum Web Push standard | **Waiting on platform** (IETF, browsers' push services) | Browser vendors |
| Sign-in, partners' tokens and certificates | RSA and ECDSA P-256 (Google and OIDC ID tokens, eIDAS and time-stamp certificates, Apple Wallet passes); RSA-OAEP (the ICC exchange) | The issuers' post-quantum algorithms | **Waiting on partner** | Google and OIDC providers, trust service providers, Apple, ICC |
| On-chain mandates and x402 payments (testnet) | ECDSA secp256k1 | Post-quantum accounts on the chain | **Waiting on platform** | The chain (every EVM chain shares this) |

SHA-1 (only where an outside format names it) and the platform's random number generator are not quantum questions;
the CBOM lists them. None of this makes Purser "quantum-proof": each row says what it holds against, and the hybrid
rows depend on the younger algorithm and its library as well as on the classical one.

## Verify it yourself

```
npm run verify-audit -- --trust <ed25519 key>,<ml-dsa-65 key>   # each checkpoint labelled; hybrid ones need both
npm run verify-audit-pack -- <pack.json> --trust <ed25519 key>,<ml-dsa-65 key>
npm run pq-tls-check                                             # needs Node with OpenSSL 3.5 (Node 22.20+, 24)
npm run pq-tls-partners -- --out <file.json>                     # what each partner host accepts (informational)
npx vitest run test/pq-tls-outbound.test.ts test/pq-tls-check.test.ts
npm run cbom -- --check                                          # the CBOM is the code's
npm --prefix <your clone> run pq-release-verify                  # in a release's folder: its SLH-DSA signature, once a key is set
npx vitest run test/audit-checkpoint-pq.test.ts test/audit-pack-pq.test.ts test/cbom.test.ts test/verify-receipt-deps.test.ts
npx vitest run test/pq-release-sign.test.ts                      # sign, verify, one byte flipped, another key; release.yml's step
npx vitest run test/zero-trust.test.ts -t quantum-forged-checkpoint
npx vitest run test/shamir.test.ts test/key-split-cli.test.ts           # the root keys' shares
```
