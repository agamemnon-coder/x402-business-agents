<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum: what holds now, and what does not

**What a future quantum computer would break here, what Purser already signs and encrypts against it, measured, and where it stops.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Audit signatures: Ed25519 and ML-DSA-65, both must verify](https://img.shields.io/badge/signatures-Ed25519_%2B_ML--DSA--65-10b981?style=flat-square&labelColor=1f2937)](#hybrid-signatures-on-the-record)&nbsp;[![TLS: X25519MLKEM768 measured on 2 of 2 public hosts](https://img.shields.io/badge/TLS-X25519MLKEM768_%C2%B7_2_of_2_hosts-2563eb?style=flat-square&labelColor=1f2937)](#tls-key-exchange)&nbsp;[![Passkeys: classical, ES256](https://img.shields.io/badge/passkeys-classical_(ES256)-f43f5e?style=flat-square&labelColor=1f2937)](#passkeys-not-post-quantum-yet)&nbsp;[![Cryptography Bill of Materials: CycloneDX 1.6](https://img.shields.io/badge/CBOM-CycloneDX_1.6-0ea5e9?style=flat-square&labelColor=1f2937)](cbom.cdx.json)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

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
| Audit checkpoints (runner and Purser Cloud's engine) | Ed25519 **and** ML-DSA-65 (FIPS 204), both must verify | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled |
| Audit pack and compliance-evidence manifests | Ed25519 **and** ML-DSA-65, both must verify | Post-quantum hybrid since 30 Nov 2026; earlier ones Ed25519 only, labelled |
| A money row's intent (written per money row) | Ed25519 **and** ML-DSA-65, both must verify | Post-quantum hybrid since 4 Dec 2026 (about 10 ms of CPU more per money row, [measured](#size-and-cpu)); earlier ones Ed25519 only, labelled |
| Purser's signature on a /try proof bundle | Ed25519 **and** ML-DSA-65 over the whole file, the company's checkpoint keys | Since 4 Dec 2026; `npm run verify-bundle` checks both halves, [/verify in a browser only Ed25519](#pursers-signature-on-a-proof-bundle) (ML-DSA-65 said NOT checked); earlier bundles carry none, labelled |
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
npm run verify-bundle -- purser-proof.json --trust <ed25519 key>,<ml-dsa-65 key>  # Purser's signature, both halves
npm run pq-tls-check                                             # needs Node with OpenSSL 3.5 (Node 22.20+, 24)
npm run cbom -- --check                                          # the CBOM is the code's
npx vitest run test/audit-checkpoint-pq.test.ts test/audit-pack-pq.test.ts test/proof-bundle-signature.test.ts test/cbom.test.ts test/verify-receipt-deps.test.ts
npx vitest run test/zero-trust.test.ts -t quantum-forged-checkpoint
```
