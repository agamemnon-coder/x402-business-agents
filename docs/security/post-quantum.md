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
| Sealed data at rest (Purser Cloud) | AES-256-GCM | Not threatened by known quantum attacks |
| Passkeys (every approval) | WebAuthn ES256 (ECDSA P-256) | **Classical**: no platform offers a post-quantum passkey yet ([below](#passkeys-not-post-quantum-yet)) |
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
  CFO's passkey (ES256), and the engine's record beside it is checked against its own hashes. The offline receipt
  verifier (`npm run verify-approval`) stays on Node's own crypto (`test/verify-receipt-deps.test.ts`).
- Someone who writes both a company's Durable Object storage and the cloud's D1 and can forge Ed25519 could write a
  whole new chain from its first checkpoint with an ML-DSA-65 key of their own. The customer's copy of each checkpoint
  (the webhook) and the ML-DSA-65 key pinned by the customer are what catch that.

### The library

[`@noble/post-quantum@0.7.1`](https://www.npmjs.com/package/@noble/post-quantum), pinned exactly in `package.json` and
the lockfile, MIT licence.

- **What it is:** pure JavaScript, no native code, the same in Node and in a Cloudflare Worker. It implements ML-DSA
  from FIPS 204 (final, August 2024), checked against NIST's ACVP vectors and Wycheproof, as its README states.
- **Audit status, in its own words: "The library has not been independently audited yet"; version 0.6.1 was
  self-audited by its author in April 2026**, and 0.7.1 has changes since.
- **Timing:** its README does not claim constant-time execution (JavaScript cannot promise it). Signing runs only in
  our own runner process and in our own Durable Object, never for an outside caller to time.
- **Dependencies:** `@noble/hashes`, `@noble/curves` and `@noble/ciphers` 2.4.0, pinned by it.
- **Loaded lazily:** a dynamic import where Purser Cloud sets a company's checkpoints up, and in Node a synchronous
  load the first time a checkpoint is signed or a hybrid record verified; nothing else imports it
  (`test/verify-receipt-deps.test.ts`).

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
computer at connection time, not later). Connections from the Workers and the runner to partners (Airwallex, Alta,
Anthropic) are not measured here.

## Passkeys: not post-quantum yet

Every approval is a WebAuthn passkey signature, ES256 (ECDSA P-256), over the hash of the exact terms. WebAuthn and
FIDO2 platforms (Apple, Google, Microsoft, security keys) offer no post-quantum algorithm yet, so this cannot be
changed on our side alone. The risk it leaves:

- An approval **expires in minutes** and is used once, so forging one *later* buys nothing: the payment it approved
  has run, and a new payment needs a new signature over new terms, checked live.
- What remains is **long-term forgery of old approvals**: someone who can one day break P-256 forges an approval for
  terms that were never signed, to make a past payment look approved. The audit log records each approval (who, the
  credential, the terms hash, the stored assertion's hash), and the **hybrid checkpoints** over the audit log pin those
  rows: a forged approval written in later does not match a checkpoint that ML-DSA-65 signed. That holds for approvals
  recorded after hybrid checkpoints began (30 November 2026).

**Migration, when platforms ship it.** RFC 9964 (May 2026) registers COSE algorithm identifiers for ML-DSA: **-48**
(ML-DSA-44), **-49** (ML-DSA-65), **-50** (ML-DSA-87). When authenticators offer one: list it first in
`pubKeyCredParams` beside ES256 (-7) at enrolment; verify it in the passkey verifier and in `/verify`'s plain-JavaScript
checks (`src/proof/bundle.ts`); have each person enrol a post-quantum passkey and retire the old one; and, while both
exist, an approval over a high amount can ask for both. Composite (hybrid) COSE algorithms are still drafts
(draft-prabel-jose-pq-composite-sigs).

## Harvest now, decrypt later

- **Sealed data at rest** in Purser Cloud (tokens, alert targets, webhook secrets) is AES-256-GCM under subkeys
  derived with HKDF-SHA-256 (`cloud/src/sealed.ts`): symmetric, and with 256-bit keys Grover's search leaves about 128
  bits. Fine as it is.
- **In transit**, TLS to our public hosts uses the hybrid X25519MLKEM768 for clients that offer it (above), so traffic
  recorded today cannot be opened by breaking X25519 later.
- **What could be opened later**, if recorded: a Web Push message (ECDH P-256, RFC 8291; a short notice, never terms or
  keys), the ICC exchange's RSA-OAEP key transport (a partner's format; a short-lived token, inside TLS), and traffic
  from a client that only offers classical groups.
- **Test money only**: the on-chain mandates (secp256k1) are on a testnet; every EVM chain shares that exposure.

## Verify it yourself

```
npm run verify-audit -- --trust <ed25519 key>,<ml-dsa-65 key>   # each checkpoint labelled; hybrid ones need both
npm run verify-audit-pack -- <pack.json> --trust <ed25519 key>,<ml-dsa-65 key>
npm run pq-tls-check                                             # needs Node with OpenSSL 3.5 (Node 22.20+, 24)
npm run cbom -- --check                                          # the CBOM is the code's
npx vitest run test/audit-checkpoint-pq.test.ts test/audit-pack-pq.test.ts test/cbom.test.ts test/verify-receipt-deps.test.ts
npx vitest run test/zero-trust.test.ts -t quantum-forged-checkpoint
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
SLH-DSA keeps none.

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

The suites a seal may be made or verified under are one list, `ANCHOR_SEAL_ALLOWED_SUITES` in
`src/config/cryptoAgility.ts`. Removing a suite there disables it everywhere in one reviewed change: a seal under it is
refused (`suite_disabled`, fail closed, naming the file) and none is made under it. The list can only narrow what the
code knows: an unknown suite is refused before the list is read. A suite id never changes meaning; a new algorithm or
parameter set is a new id.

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
- **Not everything is sealed three ways.** The audit checkpoints and manifests stay Ed25519 + ML-DSA-65 (above);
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
