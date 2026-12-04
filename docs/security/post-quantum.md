<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum: what holds now, and what does not

**What a future quantum computer would break here, what Purser already signs and encrypts against it, measured, and where it stops.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Audit signatures: Ed25519 and ML-DSA-65, both must verify](https://img.shields.io/badge/signatures-Ed25519_%2B_ML--DSA--65-10b981?style=flat-square&labelColor=1f2937)](#hybrid-signatures-on-the-record)&nbsp;[![TLS: X25519MLKEM768 measured on 2 of 2 public hosts](https://img.shields.io/badge/TLS-X25519MLKEM768_%C2%B7_2_of_2_hosts-2563eb?style=flat-square&labelColor=1f2937)](#tls-key-exchange)&nbsp;[![Passkeys: classical, ES256](https://img.shields.io/badge/passkeys-classical_(ES256)-f43f5e?style=flat-square&labelColor=1f2937)](#passkeys-not-post-quantum-yet)&nbsp;[![Cryptography Bill of Materials: CycloneDX 1.7](https://img.shields.io/badge/CBOM-CycloneDX_1.7-0ea5e9?style=flat-square&labelColor=1f2937)](cbom.cdx.json)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[Hybrid signatures](#hybrid-signatures-on-the-record) · [TLS](#tls-key-exchange) · [Passkeys](#passkeys-not-post-quantum-yet) · [Harvest now, decrypt later](#harvest-now-decrypt-later) · [Verify it](#verify-it-yourself)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/post-quantum-dark.svg"><img src="../assets/pages/post-quantum-light.svg" alt="What holds against a quantum computer: audit checkpoints, money rows' intents and /try proof bundles signed with Ed25519 and ML-DSA-65, both must verify; TLS with the hybrid X25519MLKEM768; sealed data AES-256-GCM; the passkeys still classical (animated)" width="100%"></picture>

*30 November 2026; money rows' intents and /try proof bundles 4 December 2026. Test money only.*

A large quantum computer running Shor's algorithm would break the public-key algorithms most software signs and
agrees keys with today (Ed25519, ECDSA, RSA, ECDH, X25519). None is known to exist. Two risks matter before one does:

- **Harvest now, decrypt later:** traffic recorded today, opened later.
- **Forgery later:** an old signature forged once the key can be broken, to rewrite history.

This page says what Purser does about each, measured, and where it stops. It claims nothing more: nothing here is
"quantum-proof".

| | Now | Status |
|---|---|---|
| Audit checkpoints (runner and Purser Cloud's engine) | Ed25519 **and** ML-DSA-65 (FIPS 204), both must verify; or Ed25519 **and** ML-DSA-87 where the chain's suite is that one | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled. ML-DSA-87 suite since 4 Dec 2026: verified everywhere, not yet a new chain's default ([measured](#ml-dsa-87-the-highest-level)) |
| Audit pack and compliance-evidence manifests | Ed25519 **and** ML-DSA-65, both must verify | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled |
| A money row's intent (written per money row) | Ed25519 **and** ML-DSA-65, both must verify | Post-quantum hybrid since 4 Dec 2026 (about 10 ms of CPU more per money row, [measured](#size-and-cpu)); earlier ones Ed25519 only, labelled |
| Purser's signature on a /try proof bundle | Ed25519 **and** ML-DSA-65 over the whole file, the company's checkpoint keys | Since 4 Dec 2026; `npm run verify-bundle` checks both halves, [/verify in a browser only Ed25519](#pursers-signature-on-a-proof-bundle) (ML-DSA-65 said NOT checked); earlier bundles carry none, labelled |
| TLS to `kit11` and `purser-try` | X25519MLKEM768 (X25519 + ML-KEM-768, FIPS 203) when the client offers it | Post-quantum hybrid key exchange, [measured](#tls-key-exchange); no ECDSA P-256 CA key in the chain ([Chrome distrusts them from 15 March 2027](#the-certificate-chain-chromes-p-256-ca-distrust)), checked nightly |
| Release files (each release's `SHA256SUMS`) | The maintainer's SSH tag signature, Sigstore attestations and SLSA provenance (ECDSA P-256); **and** SLH-DSA-SHA2-192s (FIPS 205) over `SHA256SUMS` once the maintainer's key is set | Post-quantum signature in the release workflow since 4 Dec 2026; no release carries one yet ([below](#release-signature-slh-dsa)) |
| TLS server authentication (the certificate) on our hosts and partners | ECDSA P-256 or RSA leaf keys, leaves signed with ECDSA or RSA, measured per host (`auth` in the TLS check's record) | **Classical**, [measured 4 Dec 2026](pq-certificates.md#measured-4-december-2026): no browser trusts a post-quantum WebPKI chain yet; Merkle Tree Certificates are the route ([pq-certificates.md](pq-certificates.md)) |
| Appliance images and Purser Key firmware | SLH-DSA-SHA2-192s; **and** HSS/LMS (RFC 8554, SP 800-208) beside it once its key is pinned | Code since 4 Dec 2026 ([below](#lmshss-for-firmware-and-images)); stateful, so its signer reserves each index on disk first; no HSS key pinned yet |
| A third family for the seal and releases: FN-DSA (Falcon, FIPS 206) | Not used | **Disabled**: FIPS 206 is not published ([below](#fn-dsa-falcon)); its slots exist, known to the switch and off |
| TLS from the runner to partners (Airwallex sandbox, Anthropic API, Alta testnet, Sigstore Rekor) | X25519MLKEM768 offered first, classical after it (`src/lib/pqTls.ts`) | Post-quantum hybrid: all 7 partner hosts accepted it, [measured 4 Dec 2026](#outbound-the-runner-to-partners) |
| TLS from the Workers to partners (`fetch()` subrequests) | Cloudflare's choice, not ours | **Not measured** ([below](#outbound-the-workers-to-partners)) |
| Sealed data at rest (Purser Cloud) | AES-256-GCM | Not threatened by known quantum attacks |
| Backup of the root keys (the runner's checkpoint key, the Worker master secrets) | Shamir's Secret Sharing over GF(2^8), k of n (2 of 3 by default), offline | Information-theoretically secure: not threatened by a quantum computer ([below](#harvest-now-decrypt-later)) |
| Passkeys (every approval) | WebAuthn ES256 (ECDSA P-256); ML-DSA (RFC 9964) asked for first and verified | **Classical** until platforms ship post-quantum passkeys; Purser's verification is ready ([below](#passkeys-not-post-quantum-yet)) |
| Web Push, partners' tokens, the testnet chain | ECDH P-256, RSA, secp256k1 | Classical; fixed by the standards and partners ([CBOM](cbom.cdx.json)) |

Every cryptographic asset the code uses, where, and its quantum status: the
[Cryptography Bill of Materials](cbom.cdx.json) (CycloneDX 1.7, `npm run cbom`; `test/cbom.test.ts` greps the code
so it cannot go stale). It moved from 1.6 to 1.7 on 4 December 2026: 1.7 was released on 21 October 2025 and is ECMA-424
2nd edition ([CycloneDX](https://cyclonedx.org/specification/overview/)); in its
[schema](https://cyclonedx.org/schema/bom-1.7.schema.json) `algorithmProperties.curve` is deprecated for `ellipticCurve`
(a value from [cryptography-defs](https://cyclonedx.org/schema/cryptography-defs.schema.json), e.g. `other/Ed25519`),
and `algorithmFamily` and a cipher suite's `tlsGroups` are new: the file uses all three.

## Hybrid signatures on the record

The audit log is hash-chained (SHA-256), and signed checkpoints pin it from outside the database
([security.md](../security.md), `src/audit/checkpoint.ts`). Hash chains are not threatened by known quantum attacks;
the signatures were Ed25519 alone, which Shor's algorithm breaks. From 30 November 2026 (a money row's intent from
4 December 2026):

- **What is signed.** A new checkpoint, a money row's intent, an audit pack's manifest and a compliance-evidence manifest carry
  `sig_scheme: "ed25519+ml-dsa-65"` and the ML-DSA-65 public key *inside* the body both keys sign, the Ed25519
  signature as before, and an ML-DSA-65 signature beside it (`pq_sig`, `pq_signature`). A hybrid record verifies only
  when **both** do: a forger who can make Ed25519 signatures still has to forge ML-DSA-65, and a flaw in the younger
  ML-DSA-65 (or in its library) still leaves Ed25519 to forge. Stripping the ML-DSA-65 half fails too: Ed25519 signed
  the marker. Each kind of record is signed under its own FIPS 204 context string (`purser.checkpoint/v1`,
  `purser.checkpoint-intent/v1`, `purser.signed-manifest/v1`, and `purser.proof-bundle/v2` for a bundle, below),
  deterministically, so the same manifest gives the same bytes, as with Ed25519.
- **No downgrade.** Once a chain of checkpoints has a hybrid checkpoint or a hybrid intent, every checkpoint and every
  intent after it must be hybrid under the chain's ML-DSA-65 key (`downgrade` otherwise), and a hybrid line with another
  ML-DSA-65 key is `unknown_key`. Rotation hands both keys on (`rotate_to.pq_public_key`).
- **No new secret.** The ML-DSA-65 key pair is derived from the Ed25519 key's 32-byte seed: HKDF-SHA-256 (salt
  `purser.hybrid-signature/v1`, info `purser/checkpoint/ml-dsa-65/v1`) gives a 32-byte seed for ML-DSA-65 key
  generation (`src/audit/pq.ts`). On the runner the seed is the PKCS#8 file's (`PURSER_CHECKPOINT_KEY_FILE`); in Purser
  Cloud it is the one each company's key is already derived from the Worker secret. Someone who solves the discrete
  logarithm of the Ed25519 public key learns its secret scalar (SHA-512 of the seed, clamped), not the seed, so the
  ML-DSA-65 key stays out of their reach.
- **Records made before** carry Ed25519 alone. They verify as before and are labelled: `npm run verify-audit` prints
  how many checkpoints are "Ed25519 only (signed before hybrid signatures)" and from which one the chain is hybrid, and
  how many money rows' intents are "Ed25519 only (signed before hybrid intents)"; the pack verifier says "Ed25519 only:
  made before hybrid signatures". A forger of Ed25519 could forge those; the test below shows it, on purpose. A chain
  written before goes on hybrid without a break: the next checkpoint or intent is hybrid.
- **Where the keys are published.** `GET /v1/audit/checkpoint-keys` lists each company's Ed25519 key and the ML-DSA-65
  key of its hybrid checkpoints (with `algorithm` on each); each `audit.checkpoint` webhook carries `sig_scheme`,
  `pq_public_key` and `pq_sig`; `npm run verify-audit -- keygen --out <file>` prints both and writes them to
  `<file>.pub.json`; `GET /v1/engine` shows `audit_checkpoints.pq_key_id`. Pin both:
  `npm run verify-audit -- --trust <ed25519 key>,<ml-dsa-65 key>`. With an ML-DSA-65 key pinned, a file vouched for
  only by Ed25519-only checkpoints is `untrusted`.
- **Without the library**, a verifier still checks the Ed25519 half and says the ML-DSA-65 half was **NOT checked**
  (`pq_not_checked`, naming the checkpoints and the intents' rows; the pack's signature check `not_checked`): never a
  pass. The runner and the engine refuse to sign
  without it (a broken configuration, every sensitive operation refused), so a hybrid chain is never continued with
  Ed25519 alone.

**The attack, tested.** `quantum-forged-checkpoint` in the [zero-trust matrix](../zero-trust.md): an attacker who
writes the ledger and can make Ed25519 signatures under the runner's key (simulated by an oracle that signs with the
Ed25519 key and holds nothing else) rewrites a money row, recomputes the hash chain and signs every checkpoint and
intent again, keeping the ML-DSA-65 signatures it cannot make. The gate before a payment refuses
(`audit_checkpoint_mismatch`, `audit.checkpoint_refused`) and `verify-audit` fails on ML-DSA-65; the same forgery over
Ed25519-only checkpoints verifies. Since 4 December the same case also tries the way the intents left open: a money
row appended after the latest checkpoint, with an intent the forger signs to excuse it. Ed25519 alone is a `downgrade`,
an ML-DSA-65 signature copied from a real intent is a `bad_signature`, an ML-DSA-65 key of its own is an `unknown_key`:
the gate refuses each, and the key holder's own intent for the same row (a process killed after the commit) is still
accepted. More cases (stripping, a wrong ML-DSA-65 signature or key, downgrade before any hybrid checkpoint, rotation,
the library missing, intents under the anchor, the pack and the evidence): `test/audit-checkpoint-pq.test.ts`,
`test/audit-pack-pq.test.ts`.

### ML-DSA-87: the highest level

On 30 November 2026 Anthropic published lattice results that the Cryptography Incident Review Group judged far from
practical against ML-KEM and ML-DSA; it recommends that "those adopting the current NIST standards choose the highest
security level each application can support", hybrids across different mathematical foundations, and agile systems
([CIRG statement 1](https://cirg.org/statements/1/), opened 4 December 2026). Its third footnote is why the level
matters: ML-DSA reaches higher levels by raising the module rank with the ring degree fixed, which is not where the new
attack gains. So since 4 December 2026:

- **A second suite, `ed25519+ml-dsa-87`** (ML-DSA-87, FIPS 204 category 5; 2,592-byte key, 4,627-byte signature), for
  audit checkpoints, money rows' intents and Purser's signature on a proof bundle. Its key comes from the same Ed25519
  seed under its own HKDF info, `purser/checkpoint/ml-dsa-87/v1`, so it is never the ML-DSA-65 key; the FIPS 204
  context strings are unchanged (the suite inside the signed body, and the sizes, tell the two apart). Records signed
  under `ed25519+ml-dsa-65` keep verifying; the audit pack's and the evidence's manifests stay ML-DSA-65.
- **A chain keeps its suite.** The suites are ranked, Ed25519 alone < ML-DSA-65 < ML-DSA-87: once a chain has an
  ML-DSA-87 line, a later ML-DSA-65 or Ed25519-only checkpoint or intent is a `downgrade`. An ML-DSA-87 line carrying an
  ML-DSA-65 key (or the reverse), a signature of the other level's size, or a `sig_scheme` this code does not know is
  `malformed`; a rotation must hand on a key of the same level. An ML-DSA-65 chain does not jump to ML-DSA-87 mid-way
  (the new key would be one no checkpoint introduced: `unknown_key`); the runner and the engine continue each chain at
  its own suite (`signerForChain` in `src/audit/checkpointer.ts`), and a proof bundle is countersigned at its company's
  chain's suite. Tests: `test/audit-checkpoint-pq87.test.ts`.
- **Which suite a new chain gets** is configuration: `PURSER_RECORD_SUITE` when set (a hybrid suite in force), else the
  first hybrid suite of `record-suite` in the [crypto-agility list](#crypto-agility). **It is still ML-DSA-65, by the
  rule set before measuring:** ML-DSA-87 goes first when its median CPU per money row (the intent and the checkpoint
  after it, each signed and verified, through `src/audit/checkpoint.ts`) is under 25 ms. Measured on 4 December 2026
  (`npm run pq-cost`, Node 22.23.5, Linux x86-64, 4 cores under heavy load from other work, load average about 39;
  five rounds, the two levels interleaved, CPU time from `process.cpuUsage`): **ML-DSA-87 25.56 ms, ML-DSA-65 20.06 ms**
  (median of the rounds' medians; 1.27x); single rounds gave 24.5–27.1 ms, which is why the rule reads five
  ([record](../evidence/pq-cost-2026-12-04.json)). Not under 25 ms: ML-DSA-65 stays the default, ML-DSA-87 is verified
  everywhere and signs any chain configured for it. On an idle machine the figure is likely lower; the rule is re-run,
  not argued. Each ML-DSA-87 line is about 2.6 kB longer (an intent line 10,027 bytes, a checkpoint line 10,102).

**What it does not cover.**

- **Intents written before 4 December** are Ed25519 alone, on chains that had no hybrid line before them: there a
  forger of Ed25519 could still make one excuse a forged money row after the latest checkpoint (shown in the tests).
  Once a chain has a hybrid checkpoint or intent, it cannot.
- **Purser's signature on a proof bundle is checked in full only offline**, and its keys must be compared or pinned
  (below). The offline receipt verifier (`npm run verify-approval`) stays on Node's own crypto
  (`test/verify-receipt-deps.test.ts`).
- Someone who writes both a company's Durable Object storage and the cloud's D1 and can forge Ed25519 could write a
  whole new chain from its first checkpoint with an ML-DSA-65 key of their own. The customer's copy of each checkpoint
  (the webhook) and the ML-DSA-65 key pinned by the customer are what catch that.

### Purser's signature on a proof bundle

Before 4 December the proof bundle of a /try payment (`purser.proof-bundle/v1`) carried no signature of ours: its
signature is the CFO's passkey (ES256) over the terms, and the engine's decision and ledger entries beside it were checked
only against the signed terms and their own hashes. Now the engine countersigns the whole file
(`src/proof/bundleSignature.ts`, from `src/engine/proofBundle.ts`):

- **What is signed.** A new field, `purser_signature`: `v: "purser.proof-bundle/v2"`, `sig_scheme:
  "ed25519+ml-dsa-65"`, both public keys and their ids, `sig` and `pq_sig`. Both halves sign the same message: the
  context, a line break, and SHA-256 of the whole bundle in canonical JSON (RFC 8785) with `purser_signature` in it minus
  its two signatures, so the scheme and the keys are signed and stripping the ML-DSA-65 half breaks the Ed25519 one.
  ML-DSA-65 under the FIPS 204 context `purser.proof-bundle/v2`. The format stays `purser.proof-bundle/v1`: the passkey
  checks are unchanged.
- **Whose keys.** The company's audit checkpoint key pair, the same as its checkpoints: in Purser Cloud derived per
  company from the Worker secret, so one company's key never signs another's file; published where the checkpoint keys
  are (`GET /v1/audit/checkpoint-keys`, `GET /v1/engine` `audit_checkpoints.key_id` and `pq_key_id`). With checkpoints
  off, the engine signs nothing (never Ed25519 alone).
- **The checks.** `npm run verify-bundle -- <file> [--trust <ed25519 key>,<ml-dsa-65 key>]` checks both halves (the
  library, loaded lazily) and prints `purser signature`; with `--trust`, keys other than the pinned ones fail. The /verify
  page runs the same plain JavaScript, which has WebCrypto only: it checks the **Ed25519 half** and shows the ML-DSA-65
  half as **NOT CHECKED**, never a pass ("{p} of {n} checks pass; Purser's ML-DSA-65 signature is NOT checked in this
  browser"). Any change to the file after signing fails Ed25519 there too.
- **Bundles made before** carry no `purser_signature`, are checked exactly as before, and are labelled "no Purser
  signature (before hybrid bundles)"; one made since without it is labelled as made or left without one. Taking the
  whole signature off a new bundle cannot be stopped: the file then proves only what a bundle before 4 December proves.

**What it does not cover.** The keys travel in the file, so a key pair of the forger's own verifies as a pair: pin the
company's keys (`--trust`) or compare the key ids the check prints. In a browser, a forger of Ed25519 could change a
signed bundle, sign the Ed25519 half again and pass /verify with the ML-DSA-65 half NOT CHECKED; `npm run verify-bundle`
refuses it (tested). It says who made the file, not that the engine decided well. Tests:
`test/proof-bundle-signature.test.ts` (the pay route's real bundles, a change after signing, stripping, a forger of
Ed25519, a wrong ML-DSA-65 key, another company's key, a browser's checks, the bundles before).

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
  never a static import (`src/passkey/mlDsa.ts`, `test/passkey-pq.test.ts`); and the anchor seal's ML-DSA-65 and SLH-DSA legs, a dynamic import (`src/anchor/rootSeal.ts`). Nothing else in the product imports it.
  Outside the product, `scripts/pq-release-sign.ts` imports its SLH-DSA module.

### Size and CPU

Measured on 30 November 2026 (Linux x86-64):

| | Node 22.23.5 | Local workerd (Miniflare, `nodejs_compat`), timed from outside a request |
|---|---|---|
| Sign one hybrid checkpoint (Ed25519 + ML-DSA-65) | about 10 ms (warm) | 9.9–13.7 ms |
| Sign and verify one | about 12 ms (mean of 50, warm) | 13.7–15.3 ms |
| Ed25519 alone, sign and verify | well under 1 ms | 0.24–0.69 ms |
| Key generation (once per key, then cached) | about 22 ms the first time | not measured |

Measured on 4 December 2026 (Linux x86-64, 4 cores, under load from other work; ranges over runs), for the money rows'
intents and the proof bundles:

| | Node 22.23.5 | Local workerd (wrangler 4.169.1's, `nodejs_compat`), timed from outside a request |
|---|---|---|
| Sign and verify one money row's intent, hybrid | 9.4–10.9 ms (mean of 50, 3 runs) | 10.0–19.0 ms (3 runs, 5 × 20 each) |
| The same intent, Ed25519 alone (before 4 Dec) | 0.18–0.25 ms | under 0.6 ms (within the timing noise) |
| One money row end to end (its intent, the row, the checkpoint after it, the walk), now | 18.7–21.2 ms (mean of 30, 6 runs) | not measured end to end |
| The same, before 4 Dec (Ed25519 intent, hybrid checkpoint) | 8.3–13.8 ms | |
| Sign one proof bundle (Purser's signature) | 6.1–9.3 ms (mean of 30) | 8.3–13.0 ms |
| Check a signed bundle, every check and both halves (`npm run verify-bundle`) | 5.6–9.0 ms (an unsigned one 1.2–1.9 ms) | not run there (checked offline) |

An ML-DSA-65 signature is 3,309 bytes and a public key 1,952 (FIPS 204); a hybrid checkpoint line is 7,489 bytes (an
Ed25519-only one a few hundred), a hybrid intent line 7,415 (Ed25519 only: 336), and Purser's signature adds 7,220 bytes
to a bundle (the paid sample: 9,228 to 16,448). A Worker request may use 30 s of CPU by default (paid plans); one money
row now costs about 10 ms of CPU more than before, a few tens of milliseconds in all. To keep it there:

- ML-DSA-65 is signed **once per checkpoint and once per money row's intent** (since 4 Dec), never per ordinary row, and
  only where one is written (a money action, before a sensitive operation, on the schedule) or a /try payment's bundle
  is made, never on an ordinary request. The intent is signed inside the audit row's transaction, so the ledger's write
  lock is held about 10 ms longer per money row.
- It is **verified once**: when a Durable Object starts, the lines up to the checkpoint it already knows (the anchor
  in D1, or the process's memory) are pinned by their hash links to that checkpoint's id, so their ML-DSA-65
  signatures are not verified again (Ed25519 still is, on every line); a store that does not reach that checkpoint, or
  reaches another, is refused as a replay (`WalkOptions.pqCheckedThrough`). An intent under it is verified at the end
  of the walk only when it names a row after the latest checkpoint (one Purser wrote never does): intents are not in
  the checkpoints' hash links, so one slipped in there is never taken on trust.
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
computer at connection time, not later). The group the check counts is the `tls-group` entry of the
[crypto-agility list](#crypto-agility): taken off it, a host that negotiates it is reported classical, naming the switch.

### The certificate chain: Chrome's P-256 CA distrust

On 3 December 2026 Google announced that "as of March 15, 2027, Chrome intends to stop trusting Certification Authority
(CA) keys using ECDSA P-256 (secp256r1)", and will then "display a full-page interstitial to users visiting sites using
TLS certificates that chain to an ECDSA P-256 CA"
([Keeping HTTPS Connections Safe in Chrome](https://blog.google/security/keeping-https-connections-safe-in-chrome/),
opened 4 December 2026). On our hosts that page would be the one where the CFO approves a payment with Face ID. So
since 4 December 2026 the same nightly check also reads the chain each handshake verified (the leaf, the intermediates
the host served and the root Node verified against, a cross-signature followed to its issuer) and records every
certificate's key type and curve in its JSON line (`chain`, `ca`). For our own hosts **a CA certificate (any after
the leaf) with an ECDSA P-256 key fails the run**, whatever the key exchange; a P-256 leaf alone passes with a note (the
leaf's own key is not what Chrome distrusts, though Google asks sites to move off P-256 too). For partners it is
recorded, informational: Node, not Chrome, talks to them. Measured on 4 December 2026 from this sandbox (through the
proxy's CONNECT tunnel, the certificate verified against Node's root store), both `kit11.max-31b.workers.dev` and
`purser-try.max-31b.workers.dev` present the same chain: **leaf `CN=max-31b.workers.dev` ECDSA P-256; intermediate
Let's Encrypt `YE2` ECDSA P-384; `ISRG Root YE` ECDSA P-384, cross-signed by `ISRG Root X2` ECDSA P-384, itself
cross-signed by `ISRG Root X1` RSA 4096**: no P-256 CA key, so it passes, with the leaf note
([record](../evidence/pq-tls-2026-12-04.jsonl)). The Crypto Steward reads the same lines: a P-256 CA key in our chain is
a `tls-p256-ca` finding, high until 15 March 2027 and critical from then (`CA_KEY_RULES` in
`src/crypto/steward/policy.ts`). Fixture chains in `test/fixtures/tls-chains/` (made with OpenSSL, throwaway keys)
test the rule offline: a P-256 root and intermediate fail, one P-256 intermediate under a P-384 root fails, P-384 CAs
with a P-256 leaf pass with the note, a P-256 leaf alone passes with the note (`test/pq-tls-check.test.ts`).

### Outbound: the runner to partners

**What the runner offers (4 December 2026).** Every HTTPS connection the runner (Node) opens offers X25519MLKEM768
first, with key shares for X25519MLKEM768 **and** X25519, so a server without ML-KEM picks X25519 at once, with no
HelloRetryRequest. `src/lib/pqTls.ts` sets Node's `tls.DEFAULT_ECDH_CURVE` once per process to OpenSSL 3.5's own
built-in default list with one change, X25519MLKEM768 required rather than optional:

```
*X25519MLKEM768/?*X25519:?secp256r1/?X448:?secp384r1:?secp521r1/?ffdhe2048:?ffdhe3072
```

OpenSSL 3.5's default is `?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072`
(`TLS_DEFAULT_GROUP_LIST`,
[ssl/t1_lib.c](https://github.com/openssl/openssl/blob/openssl-3.5/ssl/t1_lib.c)); in the group syntax new in 3.5,
`*` sends a key share, `?` skips a group the build lacks and `/` separates tuples, which only servers use
([SSL_CTX_set1_groups_list(3)](https://github.com/openssl/openssl/blob/openssl-3.5/doc/man3/SSL_CTX_set1_curves.pod)).
That page also says why a plain list is worse: "the first group listed will in this case be used as the sole
predicted key_share". Where it applies: every TLS context made without its own list, so Node's `fetch` (undici), the
Anthropic SDK, viem's HTTP transport to Alta's RPC, the Airwallex client and the facilitator calls inside
`@metalntwx/metal-pay`, and also any TLS server in the process. It is process-wide on purpose. Scoping it per client
would need the undici npm package as a new dependency (Node's `fetch` takes an undici dispatcher and Node exposes
none), and the facilitator calls run inside a library on the global `fetch`, out of reach. So the list is chosen so that
nothing else changes. On OpenSSL 3.5 it is what `auto` already gives, for clients and servers alike: measured by
reading the ClientHello (the same eight supported groups, X25519MLKEM768, X25519, P-256, X448, P-384, P-521, ffdhe2048,
ffdhe3072, and the same two key shares), and a server in the process still accepts a client offering any one of those
groups alone. What setting it adds is that the choice is ours, not an OpenSSL build's or an `openssl.cnf`'s, and a build
without ML-KEM is said so rather than going classical silently.

Each partner client calls `ensurePqTls()` before its first request (the Airwallex client, the Anthropic clients,
`rpcUrl()` and the facilitator calls in `src/metal/`). Certificate verification, the roots, TLS versions and ciphers
are untouched. On a Node whose OpenSSL cannot take the list (before 3.5: no ML-KEM, no tuple syntax), the list is
refused, the process keeps `auto` (classical there) without failing, and the one line said at first use says so:
`outbound TLS: post-quantum hybrid X25519MLKEM768 offered first, key shares for it and X25519, classical fallback (...)`
or `outbound TLS: classical key exchange only, ...`.

Tests, all offline, in `test/pq-tls-outbound.test.ts`:

- The ClientHello read off a loopback socket: X25519MLKEM768 first, key shares for X25519MLKEM768 and X25519, the
  same as `auto`.
- Handshakes with loopback servers: one that accepts X25519MLKEM768 alone completes, and a classical-only client is
  refused there. Classical-only servers (X25519, P-256, P-384, P-521, ffdhe2048) all complete.
- A server in the process with the list set still takes every group alone.
- An untrusted certificate is still refused.

The first version of this module set the plain list `X25519MLKEM768:X25519:P-256:P-384`. A review on 4 Dec caught it,
and the test above shows it: one key share only, and X448, P-521 and FFDHE dropped for servers in the process too.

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
| 2026-12-04 | Alta (formerly Metal) | `testnet.metalntwx.com` (testnet API and explorer) | **accepted** (pq-hybrid) | Google Trust Services / WE1 | X25519 |
| 2026-12-04 | Sigstore | `rekor.sigstore.dev` (Rekor transparency log) | **accepted** (pq-hybrid) | Google Trust Services / WR3 | X25519 |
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
the zone's origins, which is what ours are (`purser-cloud` declares no zone route in this repository either). So: **not measured, and not claimed**. All seven partner hosts above accept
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
  `/try`, the relay's enrolment page) lists `pubKeyCredParams` as ML-DSA-87 (-50), ML-DSA-65 (-49), ML-DSA-44 (-48),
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

## Harvest now, decrypt later

- **Sealed data at rest** in Purser Cloud (tokens, alert targets, webhook secrets) is AES-256-GCM under subkeys
  derived with HKDF-SHA-256 (`cloud/src/sealed.ts`): symmetric, and with 256-bit keys Grover's search leaves about 128
  bits. Fine as it is.
- **Backups of the root keys** are split with Shamir's Secret Sharing (`npm run key-split`, since 4 December 2026;
  [key-management.md](key-management.md#splitting-the-root-keys)): fewer than k shares are consistent with every
  possible secret, so no computer, quantum or not, gets anything from them. Each share's SHA-256 commitment to the
  secret is the one computational part (a preimage search; Grover's leaves about 128 bits). What is split: the runner's
  checkpoint key file, whose Ed25519 seed the hybrid Ed25519 + ML-DSA-65 keys come from, and, by the owner, the Purser
  Cloud Worker master secrets ([key-custody.md](key-custody.md): FROST threshold signing for the Ed25519 key, offline, and
  a KMS or an HSM for ML-DSA-65, since no threshold ML-DSA is standardized). Not done yet: online threshold signing and
  multi-party computation, so the key is still whole where it is used.
- **What Purser hands out or backs up** (audit packs, evidence archives, exports, the runner's ledger backups) is
  sealed with RFC 9180 HPKE and X-Wing (ML-KEM-768 + X25519) to its recipient, or with the owner's 256-bit key, since 4
  December 2026 ([pq-encryption.md](pq-encryption.md)); a two-family mode (X-Wing and HQC) for 10-year archives is
  designed and disabled until an HQC implementation can be trusted.
- **In transit**, TLS to our public hosts uses the hybrid X25519MLKEM768 for clients that offer it (above), and the
  runner offers it first to every partner (all seven partner hosts accepted it on 4 Dec 2026), so traffic
  recorded today cannot be opened by breaking X25519 later.
- **What could be opened later**, if recorded: a Web Push message (ECDH P-256, RFC 8291; a short notice, never terms or
  keys), the ICC exchange's RSA-OAEP key transport (a partner's format; a short-lived token, inside TLS), traffic
  from a client that only offers classical groups, and the Workers' subrequests to partners if Cloudflare's client
  does not offer X25519MLKEM768 to them ([not measured](#outbound-the-workers-to-partners)).
- **Test money only**: the on-chain mandates (secp256k1) are on a testnet; every EVM chain shares that exposure.

## Families beyond ML-KEM, ML-DSA and SLH-DSA

*4 December 2026. Each family's standard re-read that day, from the source named; the
[sources](#sources-for-the-families-opened-on-4-december-2026) are at the end of this section.*

| Family | Standard, 4 December 2026 | Implementation here | Where | On the [switch](#crypto-agility) |
|---|---|---|---|---|
| ML-KEM (module lattice) | FIPS 203, final (August 2024) | `@noble/post-quantum` 0.7.1 | X-Wing, TLS | on |
| ML-DSA (module lattice) | FIPS 204, final (August 2024) | `@noble/post-quantum` 0.7.1 | records, passkeys, the seal | on |
| SLH-DSA (stateless hash-based) | FIPS 205, final (August 2024) | `@noble/post-quantum` 0.7.1; OpenSSL on the appliance | the seal, releases, appliance images | on |
| **HSS/LMS** (stateful hash-based) | **Final**: NIST SP 800-208 (October 2020, no revision listed), RFC 8554 (April 2019); NIST IR 8547 (final, October 2026) lists LMS/HSS with SHA-256 as category 5 | `src/crypto/lms/` (this repository, no dependency), held to RFC 8554's test vectors | a second signature beside SLH-DSA on appliance images and Purser Key firmware | `artifact-signature:hss-lms-sha256` on |
| XMSS / XMSS^MT (stateful hash-based) | Final: SP 800-208, RFC 8391 (May 2018) | none | not used: HSS/LMS does the same job, and has OpenSSL's (verify-only) and the secure-element makers' support | not known |
| **FN-DSA** (Falcon, NTRU lattice) | **Not published**: no FIPS 206, not even an initial public draft (NIST's post-quantum news, last item 27 October 2026; project page, updated 2 December 2026: Falcon's standardization "is underway"; IR 8547 final lists no FN-DSA in its Table 3) | **none**: no FN-DSA known answers exist to hold one to | slots only: a fourth seal leg, a release's third leg | known, **off** (`anchor-seal-suite:…+fn-dsa-512/v1`, `artifact-signature:fn-dsa-512`) |
| **HQC** (quasi-cyclic codes) | **Not published**: no FIPS 207 draft (same sources); the HQC specification changed again on 2026-11-09 | **none** trusted ([pq-encryption.md](pq-encryption.md#family-diversity-for-kems)) | the slot of the two-family archive suite | known, **off** (`pq-encryption-suite:purser.pqenc/x-wing+hqc-256-aes256gcm/v1`) |
| Merkle Tree Certificates (server authentication) | **Internet-Draft**: draft-ietf-plants-merkle-tree-certs-09 (2 December 2026, PLANTS working group document); Chrome's Quantum-resistant Root Program is a draft (policy 0.4.0) | not ours to implement (a CA's) | measured: our certificates are classical | n/a ([pq-certificates.md](pq-certificates.md)) |

Each one is on the one switch, in the [CBOM](cbom.cdx.json) (`npm run cbom`: `HSS/LMS`, `FN-DSA-512`, `HQC-256`) and in
the [Crypto Steward](#crypto-steward)'s facts (`readFamilies` in `src/crypto/steward/facts.ts`): a family the code knows
and the switch leaves off is an info finding (`pq-family-disabled`) with the reason it is off, so it is re-checked, not
forgotten; our hosts' classical server authentication is one too (`tls-classical-auth`).

### LMS/HSS for firmware and images

**Why, and where only.** A stateful hash-based signature is small (5,076 bytes here, against 16,224 for
SLH-DSA-SHA2-192s), fast to check (at most about 2,100 SHA-256 compressions, which a secure element or a
microcontroller does at boot) and rests on SHA-256 alone. NIST IR 8547 (final, October 2026) says these schemes are
"not intended for general use but may be useful for applications like software and firmware signing". Its cost is the
state: each signature spends a one-time key, and **one OTS key used for two messages gives the key away** (RFC 8554,
section 4.1; SP 800-208, section 9.1). So it is used only where signing is rare, offline and by one person, and
**never alone**: on appliance images and Purser Key firmware it is a second signature beside SLH-DSA (both must
verify), never instead of it; the anchor seal keeps SLH-DSA, which has no state to lose
([why](#why-a-hash-based-signature-rests-only-on-hashes)).

- **The scheme.** RFC 8554 HSS with two levels, each `LMS_SHA256_M32_H10` with `LMOTS_SHA256_N32_W4` (SP 800-208
  approved), so 2^20 = 1,048,576 signatures per key, a 60-byte public key (OID `id-alg-hss-lms-hashsig`, RFC 9708).
  One 32-byte SEED and one 16-byte I make the key; each second-level tree is derived from them (`src/crypto/lms/signer.ts`
  says how), so nothing but the index is kept. What is signed is `purser.hss/v1`, a zero byte, the context's length and
  the context (`purser.appliance-image/v1` or `purser.key-firmware/v1`), then the file: a signature made for one
  purpose is not one for the other.
- **Verification in TypeScript, held to the RFC.** `hssVerify` (`src/crypto/lms/hss.ts`) is exact: lengths from the
  types, nothing after the last level, levels equal to the key's, only the SHA-256 n = 32 types (the SHA-256/192 and
  SHAKE256 sets of SP 800-208 are refused, not guessed). `test/lms-rfc8554.test.ts` verifies RFC 8554 Appendix F's
  two test cases byte for byte (`test/fixtures/lms/rfc8554-appendix-f.json`, extracted from the RFC's text), refuses
  every changed byte, a truncation, a trailing byte and a wrong level count, and, from Test Case 2's published private
  seeds, regenerates the RFC's public keys and **its signature, every byte**, with the same primitives the signer uses.
- **Reserve, then sign** (`src/crypto/lms/state.ts`, the discipline of the money path's invariant 3). Three files: a
  write-ahead journal (append-only, each line naming the SHA-256 of the one before), a monotonic counter **on another
  medium** (the owner's `KEYS-BUILD` stick, while the state and journal live on `HSS-STATE`), and the state. To sign:
  check all three agree, append `reserve n`, move the counter to n + 1, write the state, each synced (data, then
  directory) before the next, and only then sign at n, verify what was made and record it. SP 800-208 section 9.1 asks
  exactly this: the index "in the nonvolatile memory ... before the corresponding signature ... is exported". Signing is
  **refused** when the state file is missing (it is never re-created by signing), older than its journal (a run stopped
  between reserving and recording, or the state alone restored), when the journal is older than the state or edited,
  when the counter is ahead of the state (state and journal restored together from a backup) or behind it, and when
  another signer holds the lock. `resume` is the person's way out and **only moves forward**: to the highest index any
  surviving record shows, plus one; every index below is burned. `test/lms-state.test.ts` crashes the signer at each
  step between reserve and record and shows no index is ever used twice; it restores old state, old state and journal,
  an old counter, a cut or edited journal, and each is refused.
- **What no local file catches**, and is tested to show it: the state, the journal **and** the counter all restored
  together. Against it: the counter's own medium, never backed up, and `lms-sign.ts audit` over the published
  signatures, which names any index used for two files (`findIndexReuse`); the keys' ceremony says to run it before
  publishing ([appliance/KEYS.md](../../appliance/KEYS.md), part 6).
- **Where it is checked.** `appliance/scripts/install.sh` requires and verifies `SHA256SUMS.hss.sig` once
  `appliance/pins/appliance-hss-key.pub` is committed, and `sign-release.sh` then refuses to sign without it. **Not**
  `purser-update` on the appliance: Fedora 45's OpenSSL 4.0.3 is built without `enable-lms` (its `openssl.spec`,
  read on 4 December 2026), and OpenSSL verifies LMS only when built with it (OpenSSL 3.6 added LMS verification,
  "disabled by default at compile-time"). On the Purser Key, firmware is to be checked at boot by both signatures
  ([02-architecture.md](../../hardware/purser-key/docs/02-architecture.md)); no device code verifies it yet.
- **Not SP 800-208 conformant for federal use, and said so.** SP 800-208 section 8.1 requires key and signature
  generation "only ... within hardware cryptographic modules" validated at FIPS 140 level 3 or higher, with no export of
  private keys. This is software on an offline machine, and the secret is backed up as Shamir shares. The state
  discipline above is what makes that safe enough for a second signature; it does not make it a validated module.

```sh
npx tsx scripts/lms-sign.ts keygen --secret hss.secret --pub hss.pub --state /media/HSS-STATE/hss.state --counter /media/KEYS-BUILD/hss.counter
npx tsx scripts/lms-sign.ts sign SHA256SUMS --context appliance-image --secret hss.secret --expect-key hss.pub --state /media/HSS-STATE/hss.state --counter /media/KEYS-BUILD/hss.counter
npx tsx scripts/lms-sign.ts verify SHA256SUMS SHA256SUMS.hss.sig --key hss.pub --context appliance-image
npx tsx scripts/lms-sign.ts status --key hss.pub --state /media/HSS-STATE/hss.state --counter /media/KEYS-BUILD/hss.counter
```

### FN-DSA (Falcon)

**Not shipped, and why.** FN-DSA would add a third lattice family that shares no assumption with ML-DSA's module
lattices (NTRU lattices), with the smallest signatures of the post-quantum standards (666 bytes for Falcon-512's padded
form). On 4 December 2026 its standard, FIPS 206, **has not been published, not even as an initial public draft**:
NIST's post-quantum news lists none (its last item is NIST IR 8547's final version, 27 October 2026), its project page
(updated 2 December 2026) says Falcon's standardization "is underway", and NIST IR 8547's final Table 3 lists ML-DSA,
SLH-DSA, LMS/HSS and XMSS, not FN-DSA. So there are no FN-DSA known answers and no ACVP vectors to hold any
implementation to. The library Purser pins, `@noble/post-quantum` 0.7.1 (the latest on npm), implements **Falcon
round 3**, passes round 3's known answers, and says itself that it "will change in backwards-incompatible way once
FIPS-206 gets finalized" (`falcon.js`; its README: "This is Falcon Round 3, not FN-DSA"): a signature made with it
today would not verify under FN-DSA. Upgrading it would change nothing (0.7.1 is the newest). So FN-DSA is **known
and off**, as HQC is: the anchor seal's four-leg suite
`purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1` (the three legs **and** FN-DSA-512, added,
never substituted) and the release's third leg `artifact-signature:fn-dsa-512` exist, are refused by the switch as
committed, and are refused as unavailable even if listed (`suite_unavailable`; `UNAVAILABLE` in
`src/crypto/artifactSignature.ts` gives the reason). A verifier that pinned an FN-DSA key would refuse every seal
without that leg, so pinning one early fails closed. The default suites are unchanged.

**Falcon's signing pitfalls, written down for the day it is enabled.**

- **Floating point in the signer.** Falcon's sampler (fast Fourier sampling over the NTRU lattice, a discrete Gaussian
  per coefficient) works on IEEE-754 binary64 values. Floating-point operations are not constant time on every CPU
  (subnormals, some divisions and square roots), and the Gaussian sampler's rejection loop depends on secret values:
  electromagnetic and power side channels on these steps have recovered Falcon keys in published attacks (*FALCON
  Down*, Karabulut and Aysu, 2021, on the floating-point multiplications; *The Hidden Parallelepiped Is Back Again*,
  Guerreau et al., 2022, on the Gaussian sampler). A correct implementation needs constant-time arithmetic, or integer
  emulation of binary64 (the Falcon reference code's emulated mode), and masking where an attacker can measure.
- **JavaScript cannot promise either.** `@noble/post-quantum`'s own notes say its Falcon emulates floats on 64-bit
  integers ("more constant-time", but "in JS there is no fast u64") and that JIT compilers, garbage collection,
  floating point and `bigint` offer no constant-time guarantee; its signing "uses data-dependent Gaussian and
  rejection sampling, floating-point operations".
- **Keys are implementation-specific.** Falcon key generation is not fully specified by the round 3 document: the same
  seed gives different keys in different implementations (`falcon.js`'s notes), so a key cannot be re-derived from a
  seed elsewhere, and a deterministic derivation (as Purser's other legs use) is not available.
- **Randomness is not optional.** Falcon signing is randomized (a fresh 40-byte nonce and sampler seed); its
  `extraEntropy` option is not ML-DSA's hedged mode. A repeated nonce with a different message leaks.
- **So: verify-only where Purser only verifies.** Purser's uses of an FN-DSA leg would be verification (a seal or a
  release checked by anyone, a partner's or the Purser Key's signature); signing would happen only where it can be
  isolated (the owner's offline machine or a hardware module with a constant-time, standard implementation), never on
  a Worker or a request path. When FIPS 206 is final: an implementation of FN-DSA (not Falcon round 3), its known
  answers in the tests byte for byte, verification first, and the suite added to the list in one reviewed change.

### HQC

Unchanged in substance, re-checked: FIPS 207 has no initial public draft either (same sources), the HQC specification
moved again on 2026-11-09 (v5.1), and the HQC team plans "an improved and unified sampling algorithm" for the draft's
comment period. The closest JavaScript candidate, `@webpqc/hqc` 0.1.0, implements v5.1 and says it passes the HQC
team's known answers, but it was published on 3 December 2026, is unaudited and warns its outputs will change with
FIPS 207. An archive sealed under a pre-standard HQC could need that exact code to open in ten years. The two-family
suite stays known and off; the reasons, candidate by candidate, are in [pq-encryption.md](pq-encryption.md) and in
`UNAVAILABLE` (`src/crypto/pqenc/kems.ts`).

### Sources for the families (opened on 4 December 2026)

- NIST CSRC, post-quantum cryptography news (FIPS 203-205 approved 13 August 2024; HQC selected 11 March 2025; SP 800-208 29 October 2020; IR 8547 final 27 October 2026; no FIPS 206 or 207 draft): <https://csrc.nist.gov/news?topics-lg=27651%7Cpost-quantum+cryptography>
- NIST, Post-Quantum Cryptography project page (updated 2 December 2026): <https://csrc.nist.gov/projects/post-quantum-cryptography>
- NIST IR 8547, *Transition to Post-Quantum Cryptography Standards*, final, October 2026, Table 3: <https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf>
- NIST SP 800-208 (October 2020; document history: draft 11 December 2019, final 29 October 2020), sections 1, 8.1 and 9.1: <https://csrc.nist.gov/pubs/sp/800/208/final>, <https://doi.org/10.6028/NIST.SP.800-208>
- RFC 8554, *Leighton-Micali Hash-Based Signatures*, April 2019, Appendix A and F; its errata (7409 verified, 7994 held, 8907 rejected; none on the test vectors): <https://www.rfc-editor.org/rfc/rfc8554.txt>, <https://www.rfc-editor.org/errata/rfc8554>
- RFC 8391, *XMSS: eXtended Merkle Signature Scheme*, May 2018: <https://www.rfc-editor.org/rfc/rfc8391.txt>
- OpenSSL 3.6 `NEWS.md` ("Added LMS signature verification support as per [SP 800-208]") and `EVP_SIGNATURE-LMS(7)` ("verification only", "disabled by default at compile-time"): <https://github.com/openssl/openssl/blob/openssl-3.6/NEWS.md>; Fedora's `openssl.spec`, branch f45 (OpenSSL 4.0.3, no `enable-lms`): <https://src.fedoraproject.org/rpms/openssl/blob/f45/f/openssl.spec>
- `@noble/post-quantum` 0.7.1, `falcon.js` notes and README ("This is Falcon Round 3, not FN-DSA"), in `node_modules/@noble/post-quantum/`; npm: latest 0.7.1 (27 August 2026)
- The HQC team, *Update of HQC*, pqc-forum, 12 October 2026: <https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/8frP-TxHTzo>; HQC specifications 2026-11-09: <https://pqc-hqc.org/resources.html>
- draft-ietf-plants-merkle-tree-certs-09 and Chrome's and Cloudflare's status: [pq-certificates.md](pq-certificates.md#sources-opened-on-4-december-2026)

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
| A money row's intent | Ed25519 + ML-DSA-65, both must verify | Hybrid Ed25519 + ML-DSA-65 | **Done** (4 Dec 2026; intents before are Ed25519 only, labelled) | Purser |
| The /try proof bundle (`purser.proof-bundle/v1`) | The engine's `purser_signature`, Ed25519 + ML-DSA-65 over the whole file (the ML-DSA-65 half checked offline by `npm run verify-bundle`, not in a browser) | Hybrid Ed25519 + ML-DSA-65 | **Done** (4 Dec 2026; bundles before carry no signature of ours, labelled) | Purser |
| Passkey approvals (WebAuthn: payments, four eyes, enrolment) | ES256 (ECDSA P-256) | ML-DSA passkeys (COSE -48/-49/-50, RFC 9964) | Verifying ML-DSA passkeys: **in progress (Dec 2026)**. Authenticators that make them: **waiting on platform** | Purser (verifier); Apple, Google, Microsoft, security-key makers (authenticators) |
| TLS into `kit11` and `purser-try` | X25519MLKEM768 when the client offers it; certificates ECDSA/RSA (leaf ECDSA P-256 signed with ecdsa-with-SHA384, measured 4 Dec 2026) | Hybrid key exchange; post-quantum certificates: Merkle Tree Certificates ([pq-certificates.md](pq-certificates.md)) | Key exchange **done** (measured 30 Nov 2026, nightly). Certificates: **waiting on platform** (Chrome's public MTC bootstrapping targeted for Q1 2027, its Quantum-resistant Root Store for Q3 2027; Cloudflare's MTC CA targeted for early 2027). The record says classical (`auth`) until then | Cloudflare (edge, CA), Chrome; Purser measures it |
| Appliance images and Purser Key firmware | SLH-DSA-SHA2-192s over the image's `SHA256SUMS` | SLH-DSA **and** HSS/LMS (SP 800-208), both required | Code **done** (4 Dec 2026: `src/crypto/lms/`, `scripts/lms-sign.ts`, `install.sh`); **waiting on the owner's HSS key** (offline ceremony, [KEYS.md](../../appliance/KEYS.md)); on the appliance itself, **waiting on platform** (Fedora's OpenSSL without LMS); on the Purser Key, the device does not exist yet | Purser (owner's key); Fedora (OpenSSL build) |
| A third, non-module-lattice family on the seal and releases | none | FN-DSA-512 (FIPS 206) beside the existing legs | Slots, refusals and tests **done**, family **off**: **waiting on the standard** (FIPS 206 not published, 4 Dec 2026) | NIST; then Purser |
| A second KEM family for 10-year archives | X-Wing (ML-KEM-768 + X25519) | X-Wing **and** HQC-256 | Slot **done**, family **off**: **waiting on the standard** (FIPS 207 not published) and a trustworthy implementation | NIST; then Purser |
| TLS out of the runner and the Workers (Airwallex, Alta, Anthropic) | What both ends offer; not measured | X25519MLKEM768 offered by our side | Our side: **in progress (Dec 2026)**. Each partner's server: **waiting on partner** | Purser (client); Airwallex, Alta, Anthropic (servers) |
| Release files (`SHA256SUMS`) | SSH tag signature; Sigstore attestations and SLSA provenance (ECDSA P-256) | SLH-DSA-SHA2-192s (FIPS 205) beside them | Ready in the workflow (4 Dec 2026); no release signed yet: **waiting on the maintainer's key**. Tag and Sigstore signatures: **waiting on platform** | Purser (maintainer's key); OpenSSH, Sigstore, GitHub |
| Agent identity keys, agents' signed requests, key rotations | Ed25519 + ML-DSA-65 (suite `purser.agent-id/ed25519+ml-dsa-65/v1`; ML-DSA-87 its own suite), both must verify; each half its own secret; one context per message type | Hybrid Ed25519 + ML-DSA | **Done** (4 Dec 2026; [agent-identity.md](agent-identity.md#hybrid-keys-ed25519--ml-dsa)). Agents made before keep Ed25519 alone, labelled classical only, until their next rotation; an Ed25519-only proof from a hybrid agent is refused (downgrade); a company can require hybrid agents | Purser |
| Agents' signed offers (`/try/negotiate`) | Ed25519 + ML-DSA-65 under the offer context, both must verify; the filing requires hybrid keys of its company | Hybrid Ed25519 + ML-DSA | **Done** (4 Dec 2026; negotiations before carry Ed25519 alone) | Purser |
| Transparency statements in Sigstore's Rekor | ECDSA P-256 (hashedrekord, as Rekor takes it) + an SLH-DSA-SHA2-192s co-signature beside the entry, by the anchor seal's hash-based key under its own context (`purser.transparency-statement/v1`) | Hash-based co-signature (FIPS 205): the record lives as long as the log | Code **done** (4 Dec 2026; `npm run transparency -- verify` reports each entry as post-quantum verified or NOT). The entry logged on 26 Nov 2026 carries none yet: **waiting on the maintainer's key** (`npm run transparency -- pq-public`, then `cosign`). Rekor's own SET and checkpoints: **waiting on partner** | Purser (co-signature); Sigstore (the log's signatures) |
| Visa TAP message signatures (card actions) | Ed25519, as Visa's format fixes it | What Visa's format adopts | **Waiting on partner** (the Crypto Steward's waiting list) | Visa |
| HTTP message signatures to merchants (RFC 9421, over TAP's headers) | Ed25519 | A post-quantum algorithm in the HTTP Signature Algorithms registry | **Waiting on partner** (the Crypto Steward's waiting list) | IETF, merchants' verifiers |
| The A2A Agent Card's signature | Ed25519 (EdDSA JWS), as A2A 0.3 fixes it | ML-DSA in JWS, when A2A verifiers accept it | **Waiting on partner** (the Crypto Steward's waiting list) | The A2A project, JOSE (IETF) |
| Sealed data at rest, webhook HMACs, key derivation | AES-256-GCM, HMAC-SHA-256, HKDF-SHA-256 | Kept: 256-bit symmetric keys | **Done**: nothing to migrate | Purser |
| Hash chain, terms hash, file hashes | SHA-256, SHA-384, SHA-512, Keccak-256 | Kept | **Done**: nothing to migrate | Purser |
| Web Push to the CFO's phone | ECDH P-256 + AES-128-GCM (RFC 8291), VAPID ES256 | A post-quantum Web Push standard | **Waiting on platform** (IETF, browsers' push services) | Browser vendors |
| Sign-in, partners' tokens and certificates | RSA and ECDSA P-256 (Google and OIDC ID tokens, eIDAS and time-stamp certificates, Apple Wallet passes); RSA-OAEP (the ICC exchange) | The issuers' post-quantum algorithms | **Waiting on partner** | Google and OIDC providers, trust service providers, Apple, ICC |
| On-chain mandates and x402 payments (testnet) | ECDSA secp256k1 | Post-quantum accounts on the chain | **Waiting on platform** | The chain (every EVM chain shares this) |
| Four eyes on chain (the smart account owners' signatures) | ECDSA secp256k1 (ERC-7913 signers over the EIP-712 Execute digest); its nonce lane is a random number, not a signature | Post-quantum ERC-7913 signers on the smart account | **Waiting on platform** (the Crypto Steward's waiting list) | Alta (formerly Metal), the chain |

SHA-1 (only where an outside format names it) and the platform's random number generator are not quantum questions;
the CBOM lists them. None of this makes Purser "quantum-proof": each row says what it holds against, and the hybrid
rows depend on the younger algorithm and its library as well as on the classical one.

## Randomness

Every secret Purser makes (WebAuthn challenges and user ids, session and form tokens, API keys and agent tokens,
AES-GCM IVs, the nonces of signed agent requests, offers and card actions, the four-eyes nonce lane) comes from the
operating system's CSPRNG through WebCrypto's `crypto.getRandomValues`, the same call in Node, Cloudflare Workers and
the browser. `src/crypto/random.ts` is the one source the code draws them from (`cloud/src/crypto.ts`'s `randomToken`
goes through it too). Before it issues its first bytes it tests the generator once: two 32-byte draws that are all
zero, one byte repeated, or equal to each other mean a broken or stubbed source, and it refuses to issue anything
(once, on first use, not at import: a Worker may not draw random values in its global scope).

- **No quantum RNG.** A seeded OS CSPRNG is already unpredictable to any attacker, classical or quantum; a quantum
  source would change nothing an attacker can do. What breaks randomness in practice is how it is used: `Math.random`,
  a time stamp as a nonce, a reused IV, a stubbed generator. That is what is checked.
- **AES-GCM IVs** are 96 bits, random and new for every value sealed (`cloud/src/sealed.ts`, `src/audit/seal.ts`,
  the ICC request JWE with a new content key each time); never a counter that could restart, never reused.
- **Deterministic on purpose:** a payout's request id comes from the company key and the bill
  (`src/payouts/requestId.ts`), so a retry is the same payout and the bank pays it once (invariant 3). It is not a
  secret and is not drawn at random. The seeded generators in simulations, evals and pictures (`src/sim/`,
  `src/evals/`, `src/apworld/`, `src/chaos/`, `src/visuals/`) make reproducible test worlds, never a secret.
- **`test/randomness.test.ts`** fails when `Math.random` appears in `src/`, `cloud/src/` or `worker/src/` outside its
  allow list (four files: retry jitter, sampled housekeeping, made-up lab nonces; each with its reason and its count),
  when one of the call sites above stops drawing from the secure source or calls another one, and when two challenges
  are not different and 32 bytes each, or a value sealed twice gets the same IV. It also checks that the self-test
  refuses a zero, repeating or replaying source.

## Crypto Steward

An agent that watches Purser's cryptography and proposes changes. It never holds, sees or generates a key, and never
changes anything itself: a person approves each proposal through the step it names. `npm run crypto-steward`
(`src/crypto/steward/`, `src/cli/cryptoSteward.ts`) prints the report, offline.

**What it watches**, from facts the repository holds (no secret, no network):

- every asset in the [CBOM](cbom.cdx.json), its algorithm, strength and quantum category;
- a pinned, versioned policy (`src/crypto/steward/policy.ts`, `purser.crypto-policy/v2`): NIST IR 8547 (initial
  public draft) as dates, quantum-vulnerable algorithms of 112-bit strength deprecated after 2030 and every
  quantum-vulnerable algorithm disallowed after 2035; FIPS 203 (ML-KEM), 204 (ML-DSA) and 205 (SLH-DSA) as targets;
  minimum sizes; each key's crypto-period from [key-management.md](key-management.md);
- key ages from public metadata only: the transparency key's id and its first Rekor entry, and when given a checkpoint
  chain file (`--checkpoints`), a saved `GET /v1/audit/checkpoint-keys` answer (`--checkpoint-keys`) or the runner's
  ledger opened read-only for the agent identity keys' ids and dates (`--ledger`); a public key's bytes are not kept;
- the recorded TLS measurements (`docs/evidence/**/pq-tls*.jsonl`, [above](#tls-key-exchange)) for our two hosts and
  the partners' API hosts (Airwallex, Anthropic, Alta, Rekor);
- the versions of `@noble/post-quantum` and the other crypto libraries in `package-lock.json`, against an OSV-Scanner
  output when one is given (`--osv`) and the [VEX statements](vex/README.md); no OSV database is in the repository, so without
  the scanner's output their advisories are reported as **unknown**, never as none.

**What it finds**: a classical asset and its target (`classical-asset`), a size below the minimum (`below-minimum`), a
long-lived key that signs with a classical algorithm alone (`classical-key`), a key over or near its crypto-period
(`key-over-age`) or whose age it was not given (`key-age-unknown`), a host without ML-KEM (`tls-no-mlkem`) or never or
not recently measured (`tls-unmeasured`), a library advisory, unknown advisories, or a loose pin. Each finding has a
severity, its evidence and a proposed action, and the same facts on the same day give the same report, byte for byte:
`npm run crypto-steward -- --record` writes [`docs/evidence/crypto-steward.json`](../evidence/crypto-steward.json), and
`test/crypto-steward.test.ts` fails when it is not what its own day gives (re-record it when the CBOM or the TLS
evidence changes). The first one, 4 December 2026: 15 findings, 0 critical, 0 high, 7 medium, 5 low, 3 info. The
medium ones: ECDH P-256 (Web Push) and RSA-OAEP (the ICC exchange), fixed by their standards; the transparency key,
ECDSA P-256 alone on records meant to last; four partner hosts whose key exchange was never measured.
Since 4 December it also lists, as low and owned by the platform (AMD), the classical chain the confidential notary's
verifier checks: RSASSA-PSS RSA-4096 (AMD's ARK and ASK) and ECDSA P-384 (the attestation report), until AMD publishes a
post-quantum endorsement chain ([confidential-notary.md](confidential-notary.md)).

**What waits on an outside party** (policy v2, 4 December 2026). Each report also lists `waiting_on_outside`: the uses
that stay classical because an outside standard fixes their algorithm, with who has to move. These are Visa TAP, RFC
9421 message signatures to merchants, the A2A card's JWS, x402 and the smart account's four eyes (secp256k1). Purser
invents no format for them. Where Purser alone decides, it moved instead: agent identity keys, signed requests and
offers are hybrid, and the transparency statements are co-signed with SLH-DSA (the transition plan above).

**The agent (optional).** `npm run crypto-steward -- --brief` asks Claude Opus 5.5 (`claude-opus-5-5`, on the
evaluated list, through the same agent loop as every agent) for a short briefing in plain words. It receives the
findings only, after code has stripped anything that looks like a key (a PEM block, base64 over 40 characters, hex
over 32), and refuses to send if anything is left. Its one tool hands the briefing over and changes nothing; the answer
is parsed with zod and is data: code keeps only items that name a finding of the report, and the answer can neither
add, drop nor re-grade a finding. Without `KIT11_ANTHROPIC_API_KEY` there is no call, and the report stands alone. It
is outside the model change gate ([system-card.md](../system-card.md)): advisory, with no eval record yet.

**How a proposal is approved.** `npm run crypto-steward -- --propose` writes each new or re-graded finding to the
ledger's audit trail as `crypto.steward_proposal` (status `proposed`, the steps, "a person's approval: the steward
executes nothing"), and `resolved` once a later run no longer sees it. A person decides; the change is made by the step
the proposal names: a reviewed pull request for code (a hybrid, a pin, a new host for the nightly TLS check), or the
owner's own command for a key (`npm run transparency -- keygen --replace`, `npm run principals -- rotate`, the
checkpoint key's rotation). The executor of a rotation is a separate, deterministic, human-approved step, not part of
the steward. `test/crypto-steward.test.ts` holds that nothing under `src/crypto/steward/` imports anything but itself,
zod, `node:fs` and `node:path`: it cannot sign, pay, write a key or reach the network.

**Next step.** No schedule runs it yet. Running `npm run crypto-steward -- --check` (and the report) beside the nightly
PQ TLS check would need no new secret; it is left for a later change.

## Verify it yourself

```
npm run verify-audit -- --trust <ed25519 key>,<ml-dsa-65 key>   # each checkpoint labelled; hybrid ones need both
npm run verify-audit-pack -- <pack.json> --trust <ed25519 key>,<ml-dsa-65 key>
npm run verify-bundle -- purser-proof.json --trust <ed25519 key>,<ml-dsa-65 key>  # Purser's signature, both halves
npm run pq-tls-check                                             # needs Node with OpenSSL 3.5 (Node 22.20+, 24)
npm run pq-tls-partners -- --out <file.json>                     # what each partner host accepts (informational)
npx vitest run test/pq-tls-outbound.test.ts test/pq-tls-check.test.ts
npm run cbom -- --check                                          # the CBOM is the code's
npm --prefix <your clone> run pq-release-verify                  # in a release's folder: its SLH-DSA signature, once a key is set
npm run crypto-steward                                           # the Crypto Steward's findings and proposals, offline
npx vitest run test/audit-checkpoint-pq.test.ts test/audit-pack-pq.test.ts test/proof-bundle-signature.test.ts test/cbom.test.ts test/verify-receipt-deps.test.ts
npx vitest run test/pq-release-sign.test.ts                      # sign, verify, one byte flipped, another key; release.yml's step
npx vitest run test/randomness.test.ts                            # secrets from the OS CSPRNG; Math.random kept out
npx vitest run test/zero-trust.test.ts -t quantum-forged-checkpoint
npx vitest run test/shamir.test.ts test/key-split-cli.test.ts           # the root keys' shares
```

## Beyond post-quantum

*4 December 2026. Self-contained: the anchor seal, quantum margins, crypto agility, and what Purser does not do.*

"Post-quantum" is a property of today's cryptanalysis, not a promise. ML-KEM (FIPS 203) rests on the Module Learning
with Errors problem and ML-DSA (FIPS 204) is module-lattice-based: **one cryptanalytic advance on module lattices
would take both**, the TLS key exchange and the hybrid checkpoints' second signature at once. Evidence that must stay
checkable for years therefore gets one more signature, from a family that shares no assumption with either.

### Family diversity: the anchor seal

`src/anchor/rootSeal.ts` signs one of Purser's long-lived evidence roots, the anchor head (`purser.anchor/v1`,
`src/anchor/head.ts`) or the Merkle root of the signed payments (`purser.merkle/v1`, `src/anchor/merkle.ts`), with
three keys of three families:

| Leg | Family | Falls to | Standard, category |
|---|---|---|---|
| Ed25519 | elliptic curve | Shor's algorithm on a large quantum computer | RFC 8032; classical |
| ML-DSA-65 | module lattice | a cryptanalytic advance on module lattices | FIPS 204; category 3 |
| SLH-DSA-SHA2-192s | stateless hash-based | a break of SHA-2 itself | FIPS 205; category 3 |

- **All legs or nothing.** A seal names a versioned suite (`purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1`,
  or `purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1` where no ML-DSA-65 key is set), and verifies only when **every
  leg of its suite** verifies under the key the verifier pins. Refused, each with its reason and each tested in
  `test/anchor-root-seal.test.ts`: one byte of the root changed (`root_mismatch`, or `bad_signature` when the record is
  changed to match), a missing leg (`missing_leg`), a leg under another key (`untrusted_key`), another context
  (`wrong_context`, or `bad_signature` for a leg signed under one), an unknown or newer suite (`unknown_suite`), a
  malformed record or leg (`malformed`, parsed with zod first), and a downgrade: a record that claims the full suite
  but carries fewer legs (`missing_leg`), or one relabelled to the smaller suite (`downgrade` when the verifier pins an
  ML-DSA-65 key; `bad_signature` otherwise, because the suite and every leg's key id are inside what each leg signs).
- **Its own keys and context.** Three seeds from three environment variables (`PURSER_SEAL_ED25519_SEED`,
  `PURSER_SEAL_ML_DSA_65_SEED`, `PURSER_SEAL_SLH_DSA_SEED`), none derived from another or from the checkpoints' key
  (whose ML-DSA-65 key *is* derived from its Ed25519 seed, above); a seed reused across legs is refused. Every leg signs
  the context `purser.anchor-root/v1`, a zero byte and the canonical JSON of the seal; ML-DSA-65 and SLH-DSA also take
  it as their FIPS 204/205 context string. Signing is hedged (fresh randomness), FIPS 205's default, which "should be
  used on platforms where side-channel attacks are a concern" (FIPS 205, section 9.2).
- **Why SLH-DSA-SHA2-192s.** Category 3, the same as ML-DSA-65 (NIST IR 8547, Table 3). The "s" (small) set because a
  seal is made once per anchor and kept for years: its signature is 16,224 bytes against 35,664 for the "f" (fast)
  set at the same level and 29,792 for SLH-DSA-SHA2-256s, with a 48-byte public key (FIPS 205, Table 2); signing costs
  seconds of CPU, not milliseconds, so a seal is made offline, never on a request. SHA-2 because the roots it seals
  are SHA-256 already (FIPS 205, section 11.2.2, builds this set from SHA-256 and SHA-512).
- **A fourth leg, known and off.** The suite `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1`
  adds FN-DSA-512 (NTRU lattice) beside the three legs. It is not in `ANCHOR_SEAL_ALLOWED_SUITES`, so a seal under it
  is refused (`suite_disabled`), and even listed it is refused as `suite_unavailable`: FIPS 206 is not published and
  nothing here implements FN-DSA ([FN-DSA (Falcon)](#fn-dsa-falcon)). Tested in `test/anchor-root-seal.test.ts`.
- **How.** `npm run anchor:seal -- seal <record.json>` recomputes the record's root from the repository (offline) and
  refuses when it differs, then seals it; `npm run anchor:seal -- verify <record.json> <seal.json> --trust <trust.json>`
  recomputes it again and checks every leg against the pinned keys (`npm run anchor:seal -- public` prints them). No
  seal of a committed record is published yet: that needs the sealing keys, which exist only where the seal is made.

### Why a hash-based signature rests only on hashes

FIPS 205, section 1.1: "The security of the stateless hash-based digital signature algorithm (SLH-DSA) relies on the
presumed difficulty of finding preimages for hash functions as well as several related properties of the same hash
functions." There is no algebraic structure (no group for Shor's algorithm, no lattice) to attack; what remains are
generic attacks, which its parameter sets are sized for. And Purser's evidence is SHA-256 already: the audit chain,
the anchor head and the Merkle tree are hashes. If SHA-256 fell, that evidence would fall whatever signed it, so the
hash-based leg **adds no assumption the evidence did not already need**. That is why it is the leg that stays.

**Stateless, not stateful.** NIST SP 800-208 (LMS, XMSS and their multi-tree variants) gives smaller, faster
hash-based signatures, but each one-time key must never sign twice: as NIST IR 8547 puts it, their security "relies
on the signer to ensure that no individual OTS key is ever used to sign more than one message", and they "are not
intended for general use". A seal made from a CI runner, a restored backup or a second machine could reuse that state;
SLH-DSA keeps none. HSS/LMS is used here only as a second signature on appliance images and firmware, signed rarely
by one person offline, with its index reserved on disk first ([LMS/HSS for firmware and images](#lmshss-for-firmware-and-images)).

### Symmetric margins

NIST IR 8547 (section 4.1.3): NIST's symmetric standards are "significantly less vulnerable to known quantum attacks
than the public-key cryptography standards", and every approved symmetric primitive with at least 128 bits of
classical security is believed to meet at least category 1. NIST does not ask anyone to leave AES-128; Purser keeps a
wider margin anyway, because what it seals and signs is meant to last:

| | Purser uses | NIST IR 8547 category |
|---|---|---|
| Sealed data at rest | AES-256-GCM, 128-bit tag | 5 (AES-256; AES-128 would be 1) |
| Hash chains, terms hashes, anchor and Merkle roots | SHA-256 | collisions 2, preimages 5 |
| Where a format names it (eIDAS time-stamps, SLH-DSA internals) | SHA-384, SHA-512 | collisions 4 and 5 |
| Webhook and link MACs | HMAC-SHA-256, never cut below 128 bits | keyed, from SHA-256 |
| SHA-1 | only where another party's format fixes it | collisions below 1 (80 bits) |

`test/quantum-margin.test.ts` greps every code file Purser ships or runs and fails on MD5, SHA-1, AES-128 (or an AES
key under 256 bits), a cipher other than AES-256-GCM or ChaCha20-Poly1305, a GCM tag under 128 bits, an HMAC tag cut
below 128 bits, and `randomBytes` or `getRandomValues` of fewer than 16 bytes. Each legitimate use is listed in the
test with its reason, and an entry that no longer matches anything fails it too: SHA-1 in Apple Wallet's `.pkpass`
manifest, in an RFC 3161 token's ESS signing-certificate v1 and in the partner's RSA-OAEP request format; AES-128-GCM
in Web Push (RFC 8188/8291 fix `aes128gcm`); 96-bit GCM IVs (the length NIST SP 800-38D recommends); and short random
identifiers that are not secrets (window ids, MIME boundaries, a time-stamp nonce).

### Crypto agility

Since 4 December 2026 there is **one switch for every scheme**, `CRYPTO_ALLOW_LIST` in `src/config/cryptoAgility.ts`,
by kind: `passkey-alg` (COSE -50, -49, -48, -7, -257), `record-suite` (`ed25519+ml-dsa-65`, `ed25519+ml-dsa-87`,
`ed25519`: checkpoints, intents, bundles), `anchor-seal-suite` (the seal's suites below,
`ANCHOR_SEAL_ALLOWED_SUITES`), `sealed-format` (Purser Cloud's sealed values, `v2` and `v1`), `challenge-version` (`v1`,
and `v0` for approvals made before 1 December 2026), `tls-group` (`X25519MLKEM768`, what the PQ TLS check counts),
`pq-encryption-suite` and, since 4 December 2026, `artifact-signature` (`hss-lms-sha256` on; `fn-dsa-512` known and
off).
Every verifier asks it and refuses, fail closed, with a reason naming the switch (`<kind>:<id> is disabled by the
crypto-agility switch`): passkey enrolment and approval and the execution guard's re-check
(`src/passkey/webauthn.ts`, `src/passkey/storedSignature.ts`), the checkpoint and intent walk (`scheme_disabled`,
`src/audit/checkpoint.ts`), Purser's signature on a bundle (`src/proof/bundleNode.ts`), the anchor seal
(`suite_disabled`), the sealed-value parser (`cloud/src/sealed.ts`) and `scripts/pq-tls-check.ts`. Removing an id
disables that scheme everywhere in one reviewed change, and none is made under it. The list can only narrow what the
code knows (`KNOWN_SCHEMES`, held equal to the code by `test/crypto-agility.test.ts`): an unknown id is refused at load,
by every parser and by every check, so no entry can enable a scheme that does not exist. Two overrides narrow it
further and never widen it, for a cut-over before the deploy: `PURSER_CRYPTO_DISABLE` (`kind:id,...`) and, in Node,
`PURSER_CRYPTO_POLICY_FILE` (`{"allow": {kind: [ids]}}`, intersected with the list); a malformed override refuses every
scheme rather than guess. A suite id never changes meaning; a new algorithm or parameter set is a new id.

**Rehearsed.** `npm run crypto-drill` switches one scheme off at a time in a fresh process (the override, as a deploy
would set it) and runs `test/crypto-drill.test.ts`, which asks every verifier of every scheme
(`test/support/cryptoProbes.ts`): the disabled scheme must be refused everywhere, naming the switch, and everything
else still accepted. On 4 December 2026 ([record](../evidence/crypto-drill-2026-12-04.json)): RS256 passkeys
(`passkey-alg:-257`) refused at approval and at the execution guard; sealed `v1` values refused at the parser;
Ed25519-only checkpoints and intents (`record-suite:ed25519`) refused by the walk; raw-hash `v0` approvals refused at
the re-check; each with every other check still passing (24 of 24 per scenario), 8.7–11.2 s per scenario, process start to report (proving
the cut-over; the cut-over itself is one deploy).

| If this falls | The full suite | The suite without lattices | What to change |
|---|---|---|---|
| Elliptic curves (Shor) | stands on ML-DSA-65 and SLH-DSA | stands on SLH-DSA | nothing |
| Module lattices | stands on Ed25519 (until Shor) and SLH-DSA | stands | nothing here; ML-KEM in TLS is the edge's to replace |
| SHA-2 | stands on ML-DSA-65 (and Ed25519) | falls | remove it from the list; re-hash the evidence itself |

### What Purser does not do, and why

- **Quantum key distribution.** QKD needs special equipment: in the NSA's words it "cannot be implemented in software
  or as a service on a network", needs dedicated fibre or free-space links, and "does not provide a means to
  authenticate the QKD transmission source". Purser is software on Cloudflare Workers; there is no link to put it on,
  and post-quantum algorithms give the same confidentiality.
- **Fully homomorphic encryption.** Purser's checks must read the terms they check (the amount, the payee, the
  limit), and what it stores is already AES-256-GCM at rest and hybrid TLS in transit. Computing on ciphertext would
  defend against nothing on this page.
- **Pairing-based SNARKs** (Groth16, KZG commitments): their security rests on discrete logarithms in elliptic-curve
  groups, which FIPS 205 (section 1.2) lists among what large-scale quantum computers would put at risk. Purser's
  proofs are SHA-256 Merkle inclusion proofs and signatures; it adds no pairing assumption.
- **Not everything is sealed three ways.** The audit checkpoints and manifests stay Ed25519 + ML-DSA-65, or ML-DSA-87 where configured (above);
  passkeys stay ES256; the seal covers the anchor and Merkle roots. Nothing here is "quantum-proof".

### Sources (opened on 4 December 2026)

- NIST FIPS 203, *Module-Lattice-Based Key-Encapsulation Mechanism Standard*, August 2024: <https://csrc.nist.gov/pubs/fips/203/final>
- NIST FIPS 204, *Module-Lattice-Based Digital Signature Standard*, August 2024: <https://csrc.nist.gov/pubs/fips/204/final>
- NIST FIPS 205, *Stateless Hash-Based Digital Signature Standard*, August 2024: <https://doi.org/10.6028/NIST.FIPS.205>
- NIST IR 8547 (initial public draft), *Transition to Post-Quantum Cryptography Standards*, November 2024: <https://nvlpubs.nist.gov/nistpubs/ir/2024/NIST.IR.8547.ipd.pdf>
- NIST SP 800-208, *Recommendation for Stateful Hash-Based Signature Schemes*, October 2020: <https://csrc.nist.gov/pubs/sp/800/208/final>
- NIST SP 800-38D, *Galois/Counter Mode (GCM) and GMAC*: <https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf>
- NSA, *Quantum Key Distribution (QKD) and Quantum Cryptography (QC)*: <https://www.nsa.gov/Cybersecurity/Quantum-Key-Distribution-QKD-and-Quantum-Cryptography-QC/>

```
npx vitest run test/anchor-root-seal.test.ts test/quantum-margin.test.ts
npm run anchor:seal -- verify <record.json> <seal.json> --trust <trust.json>
```
