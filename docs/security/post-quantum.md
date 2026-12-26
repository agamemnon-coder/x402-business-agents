<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum: what holds now, and what does not

**What a future quantum computer would break here, what Purser already signs and encrypts against it, measured, and where it stops.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Audit signatures: Ed25519 and ML-DSA-65, both must verify](https://img.shields.io/badge/signatures-Ed25519_%2B_ML--DSA--65-007f78?style=flat-square&labelColor=0b1c2c)](#hybrid-signatures-on-the-record)&nbsp;[![TLS: X25519MLKEM768 measured on 2 of 2 workers.dev hosts](https://img.shields.io/badge/TLS-X25519MLKEM768_%C2%B7_2_of_2_hosts-007f78?style=flat-square&labelColor=0b1c2c)](#tls-key-exchange)&nbsp;[![Passkeys: classical, ES256](https://img.shields.io/badge/passkeys-classical_(ES256)-46596a?style=flat-square&labelColor=0b1c2c)](#passkeys-not-post-quantum-yet)&nbsp;[![Cryptography Bill of Materials: CycloneDX 1.7](https://img.shields.io/badge/CBOM-CycloneDX_1.7-007f78?style=flat-square&labelColor=0b1c2c)](cbom.cdx.json)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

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
| Purser's signature on a /try proof bundle | Ed25519 **and** ML-DSA-65 over the whole file, the company's checkpoint keys | Since 4 Dec 2026; `npm run verify-bundle` checks both halves, and since 21 Dec 2026 [/verify in a browser](#pursers-signature-on-a-proof-bundle) too; earlier bundles carry none, labelled |
| TLS to `kit11` and `purser-try` | X25519MLKEM768 (X25519 + ML-KEM-768, FIPS 203) when the client offers it | Post-quantum hybrid key exchange, [measured](#tls-key-exchange); no ECDSA P-256 CA key in the chain ([Chrome distrusts them from 15 March 2027](#the-certificate-chain-chromes-p-256-ca-distrust)), checked nightly |
| Release files (each release's `SHA256SUMS`) | The maintainer's SSH tag signature, Sigstore attestations and SLSA provenance (ECDSA P-256); **and** SLH-DSA-SHA2-192s (FIPS 205) over `SHA256SUMS` once the maintainer's key is set | Post-quantum signature in the release workflow since 4 Dec 2026; no release carries one yet ([below](#release-signature-slh-dsa)) |
| TLS server authentication (the certificate) on our hosts and partners | ECDSA P-256 or RSA leaf keys, leaves signed with ECDSA or RSA, measured per host (`auth` in the TLS check's record) | **Classical**, [measured 4 Dec 2026](pq-certificates.md#measured-4-december-2026): no browser trusts a post-quantum WebPKI chain yet; Merkle Tree Certificates are the route ([pq-certificates.md](pq-certificates.md)) |
| Appliance images and Purser Key firmware | SLH-DSA-SHA2-192s; **and** HSS/LMS (RFC 8554, SP 800-208) beside it once its key is pinned | Code since 4 Dec 2026 ([below](#lmshss-for-firmware-and-images)); stateful, so its signer reserves each index on disk first; no HSS key pinned yet |
| A further family for the seal and releases: Falcon-512 **round 3** (NTRU lattice), an extra leg | Not used by default | **Pre-standard, off** ([below](#pre-standard-families-falcon-512-round-3-and-hqc-v51)): `falcon-512-round3` implemented and held to the round 3 KATs, known to the switch and off; FN-DSA's own slots (FIPS 206, not published) wait for the standard ([below](#fn-dsa-falcon)) |
| Every remaining family, as extra legs: MAYO-1 and UOV-Is (multivariate), SQIsign (isogeny), FAEST-128s (VOLE-in-the-head over AES) on the seal and releases; Classic McEliece mceliece6688128f (Goppa codes) in an archive suite beside X-Wing | Not used | **Built, experimental, off by default** (4 Dec 2026, the owner's decision): liboqs 0.17.0-rc1 in WebAssembly, every official known answer matched; known to the switch and not listed; never on the payment approval path ([below](#the-experimental-families-every-remaining-family-as-an-extra-leg)) |
| TLS from the runner to partners (Airwallex sandbox, Anthropic API, Alta testnet, Sigstore Rekor) | X25519MLKEM768 offered first, classical after it (`src/lib/pqTls.ts`) | Post-quantum hybrid: all 7 partner hosts accepted it, [measured 4 Dec 2026](#outbound-the-runner-to-partners) |
| TLS from the Workers to partners (`fetch()` subrequests) | Cloudflare's choice, not ours | **Not measured**: no Worker deployed to measure it; the probe route `GET /v1/admin/tls-probe` (platform operator only) measures it once deployed ([below](#outbound-the-workers-to-partners)) |
| Our own channels: the notary dial-out (N2 to N1's hub) and the notary link | TLS 1.3 with X25519MLKEM768 only, each end signing the TLS exporter with Ed25519 **and** ML-DSA-65 under a pinned key; the hub's certificate ML-DSA-65 from Purser's private CA where set | **Post-quantum end to end**: a forged classical certificate does not impersonate an end; ML-DSA-65 mutual TLS measured on Node 22.23.5 / OpenSSL 3.5.9, 4 Dec 2026 ([below](#our-own-channels)) |
| The runner's sync with Purser Cloud (`/v1/sync`, `/v1/sync/state`, and every other route a sync key calls: the mail, the health report, the connected account's token, the Airwallex binding) | Cloudflare's classical certificate and a bearer API key, **and** a per-request Ed25519 + ML-DSA-65 proof by the runner key pinned to that API key | **Post-quantum authentication** since 4 Dec 2026: required for every new company, optional for one made before ([below](#our-own-channels)) |
| Admin SSH (N1, N2, the appliance) | `mlkem768x25519-sha256` or `sntrup761x25519-sha512` only; host and user keys Ed25519 | Key exchange **post-quantum hybrid** in every committed config, `go-live:status` checks it; signatures classical, waiting on OpenSSH ([below](#admin-ssh)) |
| Release tags and their tree | A detached attestation: Ed25519 **and** ML-DSA-87 **and** SLH-DSA-SHA2-192s over the tag object, the commit and a SHA-256 of every file | Code and checks since 4 Dec 2026 (`npm run verify-release`, the appliance's update check); no key made yet, so no release carries one ([below](#release-attestation-tags-and-trees)) |
| Sealed data at rest (Purser Cloud) | AES-256-GCM | Not threatened by known quantum attacks |
| Each company's data keys at rest (Purser Cloud) | AES-256-GCM under the Worker's key, **and** inside it AES-256-GCM under a key from a fresh X-Wing encapsulation (X25519 + ML-KEM-768, FIPS 203) to `PURSER_DEK_PQ_KEY`: both secrets needed | Since 12 Dec 2026 once the key is set ([below](#purser-clouds-own-records)): new data keys hybrid at once, old ones on use and by the daily job; no downgrade once the owner sets `PURSER_DEK_CLASSICAL_REFUSED` (the database's per-company mark is defence in depth only). No key set in a deployment yet |
| Purser Cloud's staged exports (the company's archive), security-event checkpoints | Ed25519 **and** ML-DSA-65, both must verify, by the company's own key | Since 12 Dec 2026 ([below](#purser-clouds-own-records)); `npm run verify-cloud-export` refuses a manifest with either signature stripped; earlier exports unsigned, labelled |
| Purser Cloud's outbound webhooks | HMAC-SHA256 under the customer's secret, **and** ML-DSA-65 by the company's webhook key (`x-purser-signature-pq`, key at `GET /v1/pq/keys`) | Since 12 Dec 2026: the customer can check either; without the signing secret the HMAC alone, never a weaker header |
| Purser Cloud's A2A Agent Card (`/.well-known/agent-card.json`) | JWS EdDSA (Ed25519) **and** JWS ML-DSA-65 (FIPS 204, in JOSE as RFC 9964 puts it) over the same canonical card, both in its `signatures`; keys derived from `PURSER_CLOUD_CARD_KEY` | **Post-quantum hybrid** since 21 Dec 2026 once the secret is set ([below](#the-a2a-agent-card-21-december-2026)); `verifyAgentCardHybrid` requires both; the TLS that delivers it is classical-authenticated, so pin the two key ids |
| The site's Web Bot Auth key directory and the status checks it signs (`kit11`) | Ed25519 (RFC 9421, `draft-ietf-webbotauth-httpsig-protocol`) | **Classical**: the HTTP Message Signatures algorithm registry has no ML-DSA entry yet, so a post-quantum key there would be one no verifier reads ([below](#the-a2a-agent-card-21-december-2026)) |
| Backup of the root keys (the runner's checkpoint key, the Worker master secrets) | Shamir's Secret Sharing over GF(2^8), k of n (2 of 3 by default), offline | Information-theoretically secure: not threatened by a quantum computer ([below](#harvest-now-decrypt-later)) |
| Passkeys (every approval) | WebAuthn ES256 (ECDSA P-256); ML-DSA (RFC 9964) asked for first and verified | **Classical** until platforms ship post-quantum passkeys; Purser's verification is ready ([below](#passkeys-not-post-quantum-yet)) |
| Hybrid post-quantum approval (the default: a post-quantum leg for a passkey with PRF) | The passkey's ES256 **and** an ML-DSA-87 leg (FIPS 204, category 5) over the same challenge, the leg a software key wrapped under the passkey's PRF output | **Post-quantum hybrid** for every key whose passkey gives a PRF output, since 4 Dec 2026; one without stays "classical (no post-quantum leg)", labelled; a new company requires hybrid approvals ([below](#hybrid-post-quantum-approval-passkey--ml-dsa-87-today)) |
| Large payments (`approval.pq_large_eur`, EUR 10,000.00 by default for a company) | The passkey's ES256 **and** the ML-DSA leg over the same terms, also where the company switched the requirement on every approval off; a bill cut into parts counts as one | Since 25 Dec 2026, in force from the company's first post-quantum key; one without is offered it and approves with its passkey as before (`src/policy/pqLarge.ts`, `test/pq-large-payments.test.ts`) |
| A hardware security key as the post-quantum leg | An ML-DSA credential (COSE -48/-49/-50) with packed attestation, checked against the FIDO Metadata Service | Since 4 Dec 2026, **ready for when keys ship**: no physical key tested ([below](#hardware-security-keys-a-post-quantum-leg-kind)) |
| Key rotation (approver legs, notary keys, checkpoint keys, BYOK data keys) | The old key, the new key and (where the policy says) the CFO's passkey sign; logged; ML-DSA-44 and Ed25519 witnesses cosign; never a step down | Engine and log since 4 Dec 2026; wired for the CFO's leg, hooks for the rest ([key-rotation.md](key-rotation.md)) |
| Requests to the approval notaries and their answers | X-Wing HPKE end to end, signed inside with Ed25519 + ML-DSA-65 | Since 4 Dec 2026, whatever TLS or WireGuard negotiated ([below](#the-link-to-the-approval-notaries)) |
| What a Web Push carries | ECDH P-256 (RFC 8291), fixed by the browser standard | Since 4 Dec 2026 only that something waits and an opaque reference; the terms are fetched over our hybrid TLS ([below](#web-push)) |
| The ICC exchange (Visa Intelligent Commerce Connect) | The service's RSA-OAEP JWE, inside TLS 1.3 offering X25519MLKEM768 alone | RSA fixed by the partner's format; the channel around it **hybrid post-quantum** since 4 Dec 2026, refused otherwise ([below](#the-icc-exchange-rsa-oaep-inside-hybrid-tls)) |
| Purser's head log (the heads of every ledger, cosigned by outside witnesses) | Ed25519 (the C2SP note's own) **and** ML-DSA-87 on the same note, by a key made apart | Since 25 Dec 2026 where the second key is set; heads from before verify as they did, and once a head has both a later one with one is refused (`src/witness/tlog.ts`, `test/witness-head-log-pq.test.ts`) |
| Transparency statements in Rekor | ECDSA P-256 (Rekor's format) + Ed25519 + ML-DSA-87 by the owner's hybrid key | Hybrid code done 4 Dec 2026; waiting on the owner's key ([below](#transparency-the-hybrid-key)) |
| Web Push, partners' tokens, the testnet chain | ECDH P-256, RSA, secp256k1 | Classical; fixed by the standards and partners ([CBOM](cbom.cdx.json)) |

What still rests on a classical signature alone, and who has to move first: [classical-only.md](classical-only.md).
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
  A payment's dossier is signed as a whole the same way since 24 December 2026, under `purser.payment-dossier/v1`
  ([dossier.md](../dossier.md)).
- **No downgrade.** Once a chain of checkpoints has a hybrid checkpoint or a hybrid intent, every checkpoint and every
  intent after it must be hybrid under the chain's ML-DSA-65 key (`downgrade` otherwise), and a hybrid line with another
  ML-DSA-65 key is `unknown_key`. Rotation hands both keys on (`rotate_to.pq_public_key`).
- **Two secrets on the runner, since 25 December 2026.** `npm run verify-audit -- keygen` makes the ML-DSA key from 32
  random bytes of its own, in a file of its own (`PURSER_CHECKPOINT_PQ_KEY_FILE`, `src/audit/pqSeed.ts`): whoever gets
  one of the two files cannot make the other key. A chain begun with the derived key below keeps it, and still
  verifies; it moves at a rotation (`rotate --new-key --new-pq-key`), and never back. Tested in
  `test/audit-checkpoint-own-pq-key.test.ts`.
- **One secret, in Purser Cloud and for a runner key made before.** The ML-DSA-65 key pair is derived from the Ed25519 key's 32-byte seed: HKDF-SHA-256 (salt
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

#### ML-DSA-87: where it is the default (re-measured 4 December 2026)

The roadmap asks for ML-DSA-87 as the default for new chains after CIRG statement 1 and the lattice papers of
30 November. The rule above was re-run before deciding, and the 25 ms budget was kept, not moved to fit the figure.

| Measure | ML-DSA-65 | ML-DSA-87 | Record |
|---|---|---|---|
| CPU per money row (its intent and checkpoint, each signed and verified; median of 5 rounds' medians) | 23.92 ms | **29.41 ms** (1.23x) | [pq-cost-2026-12-04-closeout.json](../evidence/pq-cost-2026-12-04-closeout.json) |
| Single rounds | 20.71–24.97 ms | 28.52–31.43 ms | same |
| Earlier run, same day | 20.06 ms | 25.56 ms | [pq-cost-2026-12-04.json](../evidence/pq-cost-2026-12-04.json) |
| Sign, noble (median) | 10.28 ms | 16.30 ms | [pq-bench-2026-12-04-closeout-node22.json](../evidence/pq-bench-2026-12-04-closeout-node22.json) |
| Verify, noble / OpenSSL (median) | 2.85 / 0.20 ms | 7.06 / 0.25 ms | same |

Both runs used Node 22.23.5 on Linux x86-64 with 4 cores, under heavy load from other work (load average about 29 at
the start of the second run). The machine sets the absolute figures. The ratio does not depend on it: ML-DSA-87 costs
about 1.2 to 1.3 times as much on each run. The budget was set before measuring, because it is a money row's share of
the engine's time on one request. Raising it to 30 ms so that 29.41 ms fits would be arguing, not measuring. So:

- **Where the budget binds, ML-DSA-65 stays first.** This is the `record-suite`: a money row's intent and the audit
  checkpoint after it. They are one chain with one suite (a chain keeps its suite, above), so checkpoints cannot move to
  87 while intents stay at 65. `npm run pq-cost` decides again on an unloaded machine. If it gives under 25 ms, the
  change is putting `ed25519+ml-dsa-87` first in `record-suite`.
- **Where no budget binds, ML-DSA-87 is now the default for new keys and seals.** Each of these signs once per event,
  never on a request:
  - **The anchor seal.** `purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1` is first in `anchor-seal-suite`
    and is used whenever the sealer has an ML-DSA-87 seed ([below](#family-diversity-the-anchor-seal)).
  - **The transparency key.** It is hybrid with ML-DSA-87 from day one ([below](#transparency-the-hybrid-key)).
- **Where both ends must agree, ML-DSA-65 stays for now.** The approval notaries' link and co-signatures pin an
  ML-DSA-65 key in a format that partners run (`purser.notary-link/x-wing+ed25519+ml-dsa-65/v1`, `notary/`). The
  code-transparency key's public file is read by every client page that pins it (`ml_dsa_65`). Key rotation keeps
  each key's level unless the rotation names a higher one. It never lowers a level (`algorithmRefusal`), and its policy
  already allows `ed25519+ml-dsa-87` for checkpoint and notary keys. Moving any of these to 87 is a versioned format
  change made on both ends, not a default flipped here.
- **Verification of both levels stays everywhere.** Records, seals, co-signatures and rotation events made at
  ML-DSA-65 keep verifying. Tests: `test/audit-checkpoint-pq87.test.ts`, `test/anchor-root-seal.test.ts` and
  `test/transparency.test.ts`.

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

### Transparency: the hybrid key

Before 4 December 2026, Purser's transparency statements in Sigstore's Rekor (`src/transparency/transparency.ts`)
were signed by one ECDSA P-256 key. The Crypto Steward flags that key as `classical-key` (medium). Rekor's
`hashedrekord` format takes only ECDSA, RSA or Ed25519 over a digest, with no post-quantum algorithm, so the Rekor
submission key stays ECDSA P-256. That is the log's format, not ours. What is ours is the entry record that Purser
keeps and publishes, and it now carries a second signature over the same statement digest, in the repository's own
hybrid format:

- **The key.** It is the owner's hybrid transparency key: an Ed25519 key whose ML-DSA-87 half is derived from its seed
  under its own label (`purser/transparency/ml-dsa-87/v1`), so it is never the checkpoints' key or the code key. It is
  read from `PURSER_TRANSPARENCY_HYBRID_KEY`, or from a 0600 file outside the repository named by
  `PURSER_TRANSPARENCY_HYBRID_KEY_FILE`. Its public halves are pinned in
  `docs/transparency/purser-transparency-hybrid.pub.json`. `npm run go-live:keys` makes it hybrid from day one, at
  ML-DSA-87, beside the release and code transparency keys (`ops/go-live/owner-keys.ts`). An existing public file is
  never overwritten: rotating the key is its own decision.
- **The signature.** `hybrid_cosignature` (`purser.transparency-hybrid-cosign/v1`, `src/transparency/hybridCosign.ts`)
  covers the statement's SHA-256 and the ECDSA key it pairs with. Its suite is inside what both keys sign. It verifies
  only when both halves do, under the pinned key, at the pinned key's level: a record cannot pick its own level. The
  FIPS 204 context is `purser.transparency-statement.hybrid/v1`.
- **Old signatures still verify.** An entry with ECDSA alone, or with ECDSA and the SLH-DSA co-signature, verifies as
  before. `npm run transparency -- verify` reports an entry as post-quantum verified when either co-signature
  verifies, and a forged one fails the entry. `npm run transparency -- cosign-hybrid <entry>` adds the hybrid
  co-signature to an entry that was logged before. Tests: `test/transparency.test.ts`, "the hybrid co-signature";
  `test/go-live-owner-keys.test.ts`.
- **Code transparency and key transparency** were already hybrid. A deploy's code manifest is signed with Ed25519 +
  ML-DSA-65 by the code transparency key (`src/codeTransparency/sign.ts`). Each signed head of a company's
  approver-key log is signed the same way (`src/keylog/head.ts`). In both, only the Rekor submission of the code log
  record is ECDSA. A forged Rekor entry still cannot produce a manifest that the pinned hybrid code key signed. Their
  ML-DSA-65 level is pinned by every client: see [ML-DSA-87: where it is the default](#ml-dsa-87-where-it-is-the-default-re-measured-4-december-2026).
- **Not done.** The owner has not made the key yet, so no committed entry carries the hybrid co-signature. The
  steward's `classical-key:transparency:…` finding therefore stays medium until the owner runs
  `npm run go-live:keys` and `npm run transparency -- cosign-hybrid` on the entry of 26 November 2026. Rekor's own SET
  and checkpoints are ECDSA: that is the partner's part.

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
  library, loaded lazily) and prints `purser signature`; with `--trust`, keys other than the pinned ones fail. Without it
  the answer is `UNPINNED` (exit 3), never `VALID`: both halves hold, and by whom is not known. The /verify page pins no
  key, so its headline over a signed file says "by whom is not known" too. The /verify
  page runs the same plain JavaScript: WebCrypto for the **Ed25519 half**, and since 21 December 2026 the site's own ML-DSA
  worker (`/assets/pq-approval-worker.mjs`, the pinned library) for the **ML-DSA half**. If a browser cannot start the
  worker, that half is shown as **NOT CHECKED**, never a pass. Any change to the file after signing fails both.
- **The approval's own second signature.** Since 21 December 2026 a file also carries `pq_approval` when the payment was
  approved with two signatures: the ML-DSA-87 assertion over the same terms, with its public key. It is checked beside
  the passkey's; one changed cent, another key's signature or a damaged one fails the file. Without the field the check
  says the passkey signed alone. A field taken off cannot be told from one never made, unless Purser's own signature over
  the whole file is there: that then fails. Tests: `test/proof-bundle-hybrid.test.ts`.
- **Bundles made before** carry no `purser_signature`, are checked exactly as before, and are labelled "no Purser
  signature (before hybrid bundles)"; one made since without it is labelled as made or left without one. Taking the
  whole signature off a new bundle cannot be stopped: the file then proves only what a bundle before 4 December proves.

**What it does not cover.** The keys travel in the file, so a key pair of the forger's own verifies as a pair: neither
the page nor the command calls that Purser's signature, and only pinning the company's keys (`--trust`), or comparing the
key ids the check prints, says whose it is. A file with the signature taken off is judged by its passkey alone, and
says so. Where a browser could not start the ML-DSA worker, a
forger of Ed25519 could change a signed bundle, sign that half again and pass with the ML-DSA half NOT CHECKED (the page
says so); `npm run verify-bundle` refuses it (tested). It says who made the file, not that the engine decided well. Tests:
`test/proof-bundle-signature.test.ts` (the pay route's real bundles, a change after signing, stripping, a forger of
Ed25519, a wrong ML-DSA-65 key, another company's key, a file signed wholly with a stranger's keys, a browser's checks, the bundles before).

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

**Set at start, and said when it cannot be (12 December 2026).** The runner's entry (`src/ops/runnerStart.ts`) now
calls `ensurePqTls()` before the start gate and before anything connects, so every outbound connection of the process
offers the list above, not only the partner clients that call it. Rule 5 of the start gate (`pqKexWarnings` in
`src/ops/startGate.ts`) warns on every start when this Node's OpenSSL has no ML-KEM group, or when
`tls.DEFAULT_ECDH_CURVE` was set elsewhere to a list without X25519MLKEM768: "outbound TLS uses classical key exchange
only". A warning, not a refusal: a partner reached classically still works. Tests: `test/pq-start-gate.test.ts`.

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
Worker that fetches a Cloudflare-fronted host's `/cdn-cgi/trace` and reports `kex=`.

**The probe (4 December 2026), not run yet.** It cannot be measured from here: this sandbox deploys nothing, and a
Worker's subrequest is made by Cloudflare's TLS client, which no code outside a deployed Worker can observe. So Purser
Cloud has a probe route, `GET /v1/admin/tls-probe` (`cloud/src/tlsProbe.ts`; `need: "platform"`, so only the platform
operator's key reaches it). From the Worker it fetches `https://<host>/cdn-cgi/trace` for a fixed list (the seven partner
hosts above, and `www.cloudflare.com` as a control), with no credential and never an address from the request. It reads
the trace as data (`key=value` lines of a fixed alphabet; the rest is dropped) and answers per host `pq-hybrid`
(`kex=X25519MLKEM768`), `classical`, `not-measurable` (no trace: the host is not fronted by Cloudflare, so its group
from a Worker stays unknown) or `error`. To measure, after a deploy:

```sh
curl -s -H "authorization: Bearer $PURSER_PLATFORM_ADMIN_KEY" https://<purser-cloud host>/v1/admin/tls-probe | jq .
```

Then commit the answer as `docs/evidence/pq-tls-workers-<date>.json` and update the row above. What it cannot show: a
subrequest between two Cloudflare-fronted zones may never leave Cloudflare's network, so the `kex=` there describes a
hop Cloudflare chooses. Tests: `test/cloud-tls-probe.test.ts`.

### The Claude calls through Cloudflare AI Gateway (21 December 2026)

Optional, off unless the owner sets the plain (not secret) var `ANTHROPIC_GATEWAY_URL` to the account's gateway,
`https://gateway.ai.cloudflare.com/v1/<account id>/purser-anthropic/anthropic` (`src/lib/anthropicBase.ts`). Then the
runner's reader (`src/claude/reader.ts`), the engine's client in Purser Cloud and the Workers' fetch calls (Ask Purser,
/try's models, the negotiation and the agent line) send the same Messages API request, headers and key to that URL
instead of `api.anthropic.com`; Cloudflare, already a sub-processor, relays it to Anthropic. The gateway has logging off
(no prompt or answer stored), its cache off and a rate limit of 60 requests a minute. A value that is not exactly that
form is not used: the calls go direct, and one event word (`anthropic_gateway_url_refused`) is logged, never the value.

What this changes for the rows above, said plainly:

- **The hop Purser makes is to Cloudflare, not to Anthropic.** `ensurePqTls()` on the runner offers X25519MLKEM768
  first on the TLS to `gateway.ai.cloudflare.com`; the 4 December measurement of `api.anthropic.com` describes the
  direct path only. The hop from Cloudflare to Anthropic is made by Cloudflare's client and is **not measured and not
  claimed** here.
- **Not measured yet.** `gateway.ai.cloudflare.com` is in the partner check (`scripts/pq-tls-check.ts` PARTNERS, marked
  `since: 2026-12-21`, so it is not read as part of the 4 December record), in the Crypto Steward's partner hosts (from
  21 December on it reports it as unmeasured until a line for it is committed; earlier days' records stay as they were) and in the Worker probe's list (`cloud/src/tlsProbe.ts`;
  being on Cloudflare, it serves a trace). Run `npm run pq-tls-partners -- --json` and the probe to record it.
- Unset, nothing changes: every call goes to `api.anthropic.com` as before.

### The ICC exchange: RSA-OAEP inside hybrid TLS

Visa's Intelligent Commerce Connect requires Message-Level Encryption: a request is a compact JWE whose content key is
wrapped with RSA-OAEP for the service's certificate, and an answer is wrapped with RSA-OAEP-256 for our response key
(`src/icc/auth.ts`, [visa-icc.md](../visa-icc.md)). **RSA remains because the counterparty mandates it.** The service
opens no other key transport, so a request sealed with X-Wing or ML-KEM would be one it cannot read. That layer
changes when the service offers a post-quantum key transport.

What is ours is the channel the JWE travels in. Since 4 December 2026, `src/icc/pqTransport.ts` makes every ICC call
over TLS 1.3 with **one** key-exchange group offered: X25519MLKEM768. A host that cannot negotiate it fails the
handshake before a byte of the request is written, and the client ends the call as `IccNotAllowed` ("nothing was
sent"), never as an unknown outcome. A recording of the exchange opens only if both the hybrid key exchange
(ML-KEM-768 and X25519) and the RSA key transport inside it are broken.

- **Behind the kill switch.** The kind is `icc-mle` in `src/config/cryptoAgility.ts`:
  `purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1` (the default) and `purser.icc-mle/rsa-oaep-jwe/v1` (the JWE
  over ordinary TLS). The classical id stays listed only as the migration path, because the overrides can only
  narrow. If the ICC test host is measured not to offer the hybrid group, the owner can take the hybrid id off
  (`PURSER_CRYPTO_DISABLE=icc-mle:purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1`). Once the host is measured
  hybrid, the classical id should be removed. With neither id in force, no ICC client is made.
- **Old data still readable.** The wire format is the same under both ids. Answers in both documented forms
  (RSA-OAEP-256 and RSA-OAEP) are still opened. The ICC run record keeps no JWE, key or content (`src/icc/record.ts`),
  so no ciphertext of ours needs re-sealing.
- **Not measured.** `apitest.cybersource.com` is not among the partner hosts measured on 4 December 2026. Nothing has
  been sent to the service yet, so whether it negotiates X25519MLKEM768 is unknown. If it does not, the first call
  refuses, and nothing is sent.
- Tests: `test/icc-pq-transport.test.ts`. Loopback stand-ins check that a classical-only host receives nothing, that a
  hybrid host receives the JWE, that an untrusted certificate is refused, and that the switch chooses the suite.

## Our own channels

**Where Purser runs both ends, it authenticates post-quantum today.** Public TLS server authentication stays classical
until Merkle Tree Certificates or a post-quantum WebPKI arrive, and browsers decide when that happens
([pq-certificates.md](pq-certificates.md)). On the channels below, nothing waits on a browser. Since 4 December 2026 the
aim on each of them is the same: a quantum attacker who forges the classical certificate at connection time still cannot
impersonate an end, because each end also proves itself with a pinned hybrid key, bound to that one TLS session.

| Channel | Ends | TLS | Above TLS | Status |
|---|---|---|---|---|
| Notary dial-out | N2 (the appliance) to N1's hub | 1.3, X25519MLKEM768 only; the hub's certificate pinned, Ed25519 or **ML-DSA-65** from Purser's private CA | Ed25519 **and** ML-DSA-65 over the TLS exporter, both ends, pinned keys | Post-quantum end to end |
| Notary link | Purser to N1 and N2 | as the host serves it | X-Wing HPKE end to end, Ed25519 **and** ML-DSA-65 inside | Post-quantum end to end ([below](#the-link-to-the-approval-notaries)) |
| Node-to-Node mutual TLS (`pqMtlsServerOptions`) | any two of Purser's Node endpoints | 1.3, X25519MLKEM768 only, **ML-DSA-65 certificates both ways**, the private CA the only trust anchor | the exporter proof, as on the dial-out | Built and tested; the dial-out is its first user |
| Runner to Purser Cloud sync | the runner to a Worker | Cloudflare's edge, classical certificate | the request proof: Ed25519 **and** ML-DSA-65 by the runner key pinned to the sync API key, single-use nonce | Post-quantum authentication; required for new companies |
| Appliance to Purser Cloud | none | - | - | No such link: the appliance's only link is the dial-out |

**What the runtimes support** (checked 4 December 2026):

- **Node 22** (22.23.5 here, with OpenSSL 3.5.9; `.nvmrc`): TLS 1.3 with ML-DSA-65 certificates works, in both
  directions. `test/pq-channel-auth.test.ts` measures it: a loopback handshake with ML-DSA-65 certificates on both sides
  and `sigalgs: "mldsa65"` completes, both ends are `authorized`, and the shared signature scheme is `id-ml-dsa-65`.
  Node 22's own key API does not know the key type: `generateKeyPairSync("ml-dsa-65")` is refused, and a parsed ML-DSA
  key has no `asymmetricKeyType`. TLS does not need either, because the PEM goes to OpenSSL as it is. OpenSSL 3.5 is the
  first release with ML-DSA, in X.509 and as the TLS 1.3 signature schemes `mldsa44/65/87`.
- **Node 24**: the same OpenSSL 3.5 line, plus key support in Node's own crypto API. Node's history lists "Add support
  for ML-DSA key pairs" in v24.6.0, ML-KEM in v24.7.0 and SLH-DSA in v24.8.0
  ([Node.js crypto](https://nodejs.org/api/crypto.html), asymmetric key types `ml-dsa-44/65/87`, "requires OpenSSL 3.5").
- **workerd (Cloudflare Workers)**: no. TLS ends at Cloudflare's edge, with Cloudflare's certificate. A Worker cannot
  present an ML-DSA certificate, check a client's, or read an RFC 8446 exporter. `request.cf` carries
  `tlsExportedAuthenticator` (the client's and server's handshake and Finished hashes, per `@cloudflare/workers-types`),
  which is not a keying-material exporter, and which TLS hop it describes is Cloudflare's choice. So for Purser Cloud the
  TLS certificate stays classical, and the proof moves into the request (below).
- **Composite signatures**: no OpenSSL release Purser runs has the composite ML-DSA draft
  (draft-ietf-lamps-pq-composite-sigs), so no certificate here is composite. The hybrid sits one layer up instead: the
  exporter proof needs both Ed25519 and ML-DSA-65.

**Purser's private CA** (`src/crypto/pqCa.ts`, `npm run pq-ca`) has an ML-DSA-65 root, valid ten years, made from a
32-byte seed that stays on one computer of the owner's. It issues ML-DSA-65 endpoint certificates, valid 90 days, with
the RFC 9881 identifiers: `id-ml-dsa-65` with parameters absent, pure ML-DSA with the empty context, and the private key
in the seed-only PKCS#8 form that OpenSSL 3.5 reads. The DER is built by hand, as in `notary/src/selfCert.ts`: no
dependency and no openssl command. To use it on the dial-out (25 December 2026):

1. `npm run pq-ca -- init --dir <ca folder>`, then `npm run pq-ca -- issue --dir <ca folder> --name n1-hub --use server
   --hub-dir <N1's key folder>`. It writes `link-tls-cert.pem`, `link-tls-key.pem` and the revocation list
   `link-tls-crl.pem`. It overwrites nothing: move N1's older self-signed pair out of that folder first, and do step 2
   at the same time, because an N2 that pins the older one stops linking.
2. On N2: `notary-n2 --configure-link <N1's IP> 7443 <N1's key_sha256> --ca roots.pem` (`HUB_CA_FILE`).
3. Every day, from a timer on the computer with the CA folder: `npm run pq-ca -- renew --dir <ca folder>` (cron:
   `17 5 * * *`). Where that computer is not N1, the timer also copies the three files to N1.

**What N2 then asks** (`notary/src/linkPki.ts`), at every dial and every hour on an open link: a certificate for the hub's
name, inside its validity, signed by the pinned root; and a current revocation list by the CA that does not name it. The
hub hands the lists over on the link itself (ALPN `purser-notary-link-pki/1`), so N2 needs no other address; a hub cannot
make or date one. No list, a stale one (a list counts a week), a forged one, or one numbered below the last one N2 kept on
its disk, and there is no link. So a CA nobody renews for a week stops the link to N2: N1's log warns two days before.

- **Renewal**: `renew` issues a fresh key and certificate once two thirds of the life has gone and signs a new list every
  day. N1's hub reads the files again every minute and serves the new pair to the next link, without a restart; a key that
  is not the certificate's is not taken. N2 needs nothing.
  A timer that runs as root leaves the files to the owner of N1's key folder, so the hub can read its key. A folder that
  cannot be written stops only itself; the run ends as an error that names it, and the next one finishes what a crash
  left half done. One run at a time in a CA folder.
- **Revocation**: `npm run pq-ca -- revoke --name n1-hub` lists every certificate made for the hub that has not ended (also
  one renewed since its key was stolen) and issues a new one at once. An open link on a revoked one ends within the hour after the list reaches N1. A thief who runs a hub on the stolen pair can hand
  over the last list from before the revocation: that counts until it ends, a week at most, and not at all once N2 has
  seen a newer one. The thief still lacks the hub's notary key, without which there is no link.
- **Root rollover**: `rollover` makes a new root beside the old one for an overlap of 60 days. Every certificate is
  issued again under the new root and carries its cross-certificate by the old one, so an N2 that still holds the old root
  alone keeps its link. Before the overlap ends, give N2 the new `roots.pem` (both roots). After it, `renew` drops the
  old root and removes its seed. For a root that leaked, give N2 a `roots.pem` with the new root alone at once: the open
  link ends within the hour, and what the old root signed counts nowhere.

`test/notary-link-pki.test.ts` rehearses all three over real TLS, refusals included, and holds the notary's reading and
Purser's (`chainRefusal`, `crlRefusal`) to the same answers. The timer, the copy to N1 and the roots file on N2 are the
owner's steps. With `HUB_CERT` instead, N2 trusts exactly one self-signed certificate as before (made once, ten years).
The CA adds to the hybrid proof below, it does not replace it: a stolen CA seed impersonates neither end by itself.

**The hybrid proof** (`src/crypto/pqChannelAuth.ts`) is the dial-out's handshake, generalised. Each end sends its public
keys and a nonce, checks the other's role and pinned key hash, then signs

```
context ‖ 0x00 ‖ role ‖ 0x00 ‖ TLS exporter (32) ‖ nonce A ‖ nonce B ‖ SHA-256(A's keys) ‖ SHA-256(B's keys)
```

with Ed25519 and with ML-DSA-65 under the channel's context string (FIPS 204). Both must verify. A man in the middle
holds two TLS sessions with two different exporters, so a recorded or relayed proof verifies in neither.
`notary/src/dialout.ts` stays self-contained (the notary imports nothing from Purser) and speaks the same bytes; the test
runs the module against the notary's own handshake in both roles.

Where no exporter reaches the code (a Worker), the **request form** applies instead. It signs the method, the path, the
SHA-256 of the body, the time and a 16-byte single-use nonce, plus the TLS binding when one exists. A man in the middle
may read the traffic under a classical certificate, but cannot forge or replay a request.

Refusals, each tested in `test/pq-channel-auth.test.ts` (real TLS on 127.0.0.1, no other network):

- **A wrong ML-DSA key**:
  - a certificate signed by another CA, on either side;
  - an unpinned peer key;
  - the right Ed25519 key with another ML-DSA key (the pinned hash covers both);
  - a proof whose ML-DSA leg another key made;
  - a request signed by another runner.
- **A classical-only peer, when PQ auth is required**:
  - a server with a classical certificate;
  - a client offering no ML-DSA signature scheme;
  - a hello without an ML-DSA key;
  - an auth or a request proof with Ed25519 alone;
  - a request with no proof.
- **A replayed exporter proof**:
  - an auth recorded in one session fails in the next (another exporter);
  - the same exporter twice is refused by the process's guard;
  - a second auth in one session;
  - a request proof used twice;
  - a stale time.
- **The kill switch fails closed** (`pq-channel-auth:purser.pq-channel/ed25519+ml-dsa-65/v1` on the crypto-agility
  switch). Off, no handshake starts, none in progress completes, and no request is signed or verified. There is never a
  classical fallback.

**Not done, said plainly.**

- Purser Cloud verifies the request proof on `POST /v1/sync` and `GET /v1/sync/state`, and since the follow-up of 4 Dec on every other route a sync-scoped key can call (`GET /v1/mail`, `GET /v1/mail/{id}/raw`, `POST /v1/mail/{id}/done`, `POST /v1/health/report`, `GET /v1/connect/{provider}/token`, `GET /v1/airwallex/binding`; the signed path includes the query) (`cloud/src/syncChannel.ts`,
  migration `0020_sync_channel.sql`). An admin pins a runner's public keys to one sync API key, once
  (`POST /v1/keys/{id}/pq-channel`; `npm run cloud -- channel-key` prints them from `PURSER_CLOUD_CHANNEL_SEED`). Each
  nonce is kept in D1 until it would have expired and swept on use; every query is tenant-scoped. Every company made
  from 4 Dec 2026 requires the proof (`GET/POST /v1/security/sync-pq`); a company made before is optional until an admin
  turns it on, and a key with a pinned runner key must prove it either way. Turning it off is a loosening
  (`sync.pq_channel` in `src/policy/loosens.ts`): only a signed-in owner, with a fresh passkey check. Tests:
  `test/cloud-sync-pq.test.ts` (a wrong key, a replayed nonce, another tenant's key, a missing proof when required, the
  setting, the runner's own client). The other sync-scope routes (mail, health report, the connect token) do not ask
  for the proof yet, and the TLS certificate stays Cloudflare's: a man in the middle who forges it can read a sync, not
  forge or replay one.
- No N1 or N2 has an ML-DSA-65 certificate deployed yet: the owner runs the three steps under "Purser's private CA".
- Caddy (Go's `crypto/tls`) in front of N1's HTTPS takes no ML-DSA certificate. The notary link therefore keeps relying
  on its own end-to-end layer there, which does not depend on TLS.

### Admin SSH

Every SSH configuration Purser commits for its own machines offers only hybrid post-quantum key exchange:
`mlkem768x25519-sha256` (ML-KEM-768 + X25519) and `sntrup761x25519-sha512` (Streamlined NTRU Prime + X25519). Nothing
classical is offered, so a peer without either cannot connect. Authentication is by key only: the owner's FIDO2 key,
with touch and PIN; on the appliance with a certificate of at most eight hours over it ([appliance.md](appliance.md)).

| Machine | File | OpenSSH needed |
|---|---|---|
| N1, the Windows VPS (server) | [`ops/go-live/ssh/n1-sshd_config`](../../ops/go-live/ssh/n1-sshd_config) | Win32-OpenSSH **10.0.0.0p2-Preview** or later, whose release notes say "add support for mlkem768x25519-sha256 and sntrup761x25519-sha512" ([PowerShell/Win32-OpenSSH releases](https://github.com/PowerShell/Win32-OpenSSH/releases), #2391; the latest is 10.4.0.0p1-Preview, 15 Oct 2026). The OpenSSH that Windows installs as an optional feature is an older port: its sshd refuses this file and does not start |
| N2, the ThinkPad (server) | [`node-linux/ssh/50-purser-node.conf`](../../node-linux/ssh/50-purser-node.conf) | Fedora 45 ships 10.6p1 ([linux-node.md](linux-node.md)) |
| The appliance (server, remote-admin profile only) | `appliance/mkosi.profiles/remote-admin/.../10-purser.conf` | OpenSSH 10.x in Fedora 45. **sshd is off by default**: `10-purser.preset` disables `sshd.service` and `sshd.socket` |
| The owner's client | [`ops/go-live/ssh/admin-ssh_config`](../../ops/go-live/ssh/admin-ssh_config) | 9.9 or later: `mlkem768x25519-sha256` arrived in 9.9 and became the default in 10.0 ([openssh.com/pq.html](https://www.openssh.org/pq.html)); `sntrup761x25519-sha512` was 9.0's default |
| Purser OS Workstation, system-wide client (since 12 Dec 2026) | [`appliance/workstation/rootfs/etc/ssh/ssh_config.d/05-purser-pq.conf`](../../appliance/workstation/rootfs/etc/ssh/ssh_config.d/05-purser-pq.conf) | OpenSSH 10.x in Fedora 45; read before Fedora's crypto-policy drop-ins, so every `ssh` and `git` over SSH on the machine refuses a server without a hybrid exchange |
| Purser OS Workstation, server (sshd off in Silverblue; not enabled) | [`appliance/workstation/rootfs/etc/ssh/sshd_config.d/05-purser-pq.conf`](../../appliance/workstation/rootfs/etc/ssh/sshd_config.d/05-purser-pq.conf) | the same; keys only |

`npm run go-live:status` has a layer for this (`ssh-pq`, `ops/go-live/sshPq.ts`). It reads `staged` while every
committed file is post-quantum only and the appliance keeps sshd off. It reads **`wrong`** (exit 1) if any of these
happens:

- a file offers a classical exchange;
- a file edits the default list (`+`, `-`, `^`) instead of replacing it;
- a file has no `KexAlgorithms` at all;
- a server file takes passwords;
- the appliance enables sshd.

What a machine actually runs is checked on that machine: `sshd -V` and `sshd -T | findstr kexalgorithms` on N1, and
`node-linux/check.sh` on the ThinkPad. Tests: `test/ssh-pq.test.ts`.

What stays classical: the host keys and the owner's FIDO key sign with Ed25519, because OpenSSH has no post-quantum
signature in any release through 10.6. Forging one needs a quantum computer at connection time, not later, and the
Crypto Steward lists it as waiting on OpenSSH.

## Purser Cloud's own records

*12 December 2026. Test money only. Code: `src/crypto/compositeSig.ts`, `src/crypto/xwingLean.ts`, `cloud/src/pqSigning.ts`, `cloud/src/tenantDek.ts`,
`cloud/src/exports.ts`, `cloud/src/monitor.ts`, `cloud/src/securityCheckpoints.ts`; tests: `test/cloud-pq.test.ts`,
`test/pq-cloud-composite.test.ts`.*

What Purser Cloud keeps and sends for a company, beside the engine's ledger:

- **Composite signatures.** Ed25519 and ML-DSA-65 over the same bytes; a record counts only when both verify, and one
  with either signature stripped, its scheme changed or its signer swapped is refused. Each company has its own key
  per purpose (export manifests, security-event checkpoints, webhooks), a 32-byte seed derived with HKDF-SHA256 from
  `PURSER_CLOUD_CHECKPOINT_KEY` (no new secret) with the purpose and the company's id. One company's key signs nothing
  that verifies as another's. `GET /v1/pq/keys` gives the public keys to pin; during a rotation of the secret
  (`PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` set) it gives the old keys as `previous` too, and both verify; only the
  current one signs. Since 26 December the ML-DSA-65 half of exports and security checkpoints can come from a secret of its
  own (`PURSER_CLOUD_CHECKPOINT_PQ_KEY`, made apart from the first): the key before signs the new one over (`hand_over`, and a
  checkpoint whose `rotate_to` names it), and a checkpoint chain never goes back. ML-DSA-65 signs hedged (FIPS 204's randomised mode: nothing needs the same bytes twice, and it
  denies a fault or side channel a repeated signing), Ed25519 deterministically.
- **Exports and the archive.** The staged export's manifest (the parts' SHA-256 inside it) is signed this way.
  `npm run verify-cloud-export -- <manifest.json> --parts <dir> --keys <keys.json>` checks it offline: VALID only with
  both signatures, the pinned key and, given the parts, every part present and matching its hash (a listed part
  missing from the folder is NOT VALID). Without the secret an export is still made,
  labelled unsigned (`sig_scheme` `none`), and never valid.
- **Webhooks.** Beside `x-purser-signature` (HMAC-SHA256), `x-purser-signature-pq: t=<seconds>,kid=<16 hex>,ml-dsa-65=<base64url>`:
  ML-DSA-65 over `${t}.${raw body}` under the FIPS 204 context `purser.cloud-webhook/v1`. A receiver may check either;
  `verifyWebhookPq` in `src/crypto/compositeSig.ts` is the reference check (key id, five-minute window, signature).
- **Security-event checkpoints.** Each company's security events (sign-ins, keys, exports, recoveries, settings) are
  hash-chained in order; the daily job signs a checkpoint over the chain's head whenever there are new events, or a
  day has passed, each naming the one before. A changed, removed or slipped-in event, a stripped signature, a checkpoint
  cut out of the chain, or a newest one not signed by this cloud's key for the company (current, or previous during a
  rotation) is refused. The job verifies the whole chain before it signs another: over a chain or an event that does
  not verify it signs nothing, and says so (an error line, a tamper alarm, a security event of the company), so a
  tampered log is never laundered under a fresh signature. Each checkpoint made is also a security event
  (`security.checkpoint_signed`, its number and id), which the company's evidence sink and signed webhook receive: a copy
  of every signed head outside Purser's database. Checkpoints deleted while those records remain are refused; a company
  with events and no checkpoint is shown as not protected, never as hybrid. What Purser Cloud alone does not stop: a
  writer of the database who deletes the newest checkpoints together with every event after the one left (their
  records included), or all of a company's checkpoints and security events: the chain ends earlier or starts afresh, and
  only the copies outside (the evidence sink, the webhook's receiver) show it. The engine's anchors carry the same limit.
- **Data keys at rest.** The data keys were already wrapped with AES-256-GCM, which no known quantum attack breaks. The
  hybrid wrap adds a second, independent secret with a post-quantum KEM: with `PURSER_DEK_PQ_KEY` set (32 random bytes,
  an X-Wing decapsulation key), each data key is wrapped inside under a key derived from a fresh X-Wing encapsulation,
  outside under the Worker's key as before. New keys are hybrid at once; an old one is wrapped again when next used and
  by the daily job (`PURSER_DEK_PQ_KEY_PREVIOUS` moves keys off an old post-quantum key). Once none of a company's keys
  is classical only, the daily job marks it (`tenant_pq_policy`; only the job marks, after a deploy's old isolates,
  which still wrap classically, are gone) and rotates its data keys, so what it seals next is under a key that never
  had a classical-only wrapping. **The no-downgrade guarantee rests on a Worker setting, not on the database:** once the
  job logs `tenant_deks_hybrid_wrapped` with `classical_left` 0, the owner sets `PURSER_DEK_CLASSICAL_REFUSED=1`, and from
  then on a classical-only wrapping is refused for every company, read or written. The mark in the database refuses one
  for its company too, but only as defence in depth: someone who can write the database and holds `OAUTH_TOKEN_KEY` can
  delete the mark and plant a classical wrapping, which without the setting would open (and be wrapped again). Without
  the post-quantum key, a marked company (or every company under the setting) gets no new data key rather than a
  classical one; a malformed key fails only what needs it, never every request. Copies of the old classical wrappings
  stay in the database's backups (D1 Time Travel, 30 days) until they expire: with `OAUTH_TOKEN_KEY` such a backup opens
  what the old keys sealed then. A company with its own KMS key keeps that key's AES-256 wrap; no layer is added
  inside the customer's KMS.
  X-Wing here is `src/crypto/xwingLean.ts` (ML-KEM-768 and X25519 combined exactly as the draft writes it, so the
  Worker's bundle carries no other hybrid), held to the draft's own vectors (draft-11, key generation, encapsulation
  and decapsulation) and byte for byte to the X-Wing of `src/crypto/pqenc/kems.ts`, a changed ciphertext included.

### The A2A Agent Card (21 December 2026)

*Code: `cloud/src/cardSignature.ts`, `cloud/src/discovery.ts`; tests: `test/a2a-card-pq.test.ts` (refusals, a vector, and
the signature checked by OpenSSL through `node:crypto` as a second implementation), `test/a2a-card-signature.test.ts`.*

The card Purser Cloud serves for agent discovery was signed with Ed25519 alone (A2A 0.3 `AgentCard.signatures`, a
JWS over the card in RFC 8785 form). It now carries a second JWS in the same array: alg `ML-DSA-65`, its public key a
JWK of kty `AKP` with the raw key in `pub` (RFC 9964), over the same signing input, with the empty context as RFC 9964
asks of JWS. The ML-DSA-65 key is derived from the same Worker secret under its own HKDF info (`agent-card/ml-dsa-65`),
then ML-DSA-65 key generation from that 32-byte seed: no new secret, never the Ed25519 key. Signing is deterministic,
so a card signs to the same bytes (the isolate keeps the last few signatures; about 3.3 KB of signature and 2.6 KB of
key more per card). `verifyAgentCardHybrid` counts the card only when both signatures verify under the two pinned key
ids; a card with either one stripped, the two swapped, one byte changed, or signed by another secret is refused, and so
is any card while ML-DSA-65 cannot be loaded (never "verified" by one half).

Where it stops, said plainly: a generic A2A client checks the signature whose algorithm it knows (the Ed25519 one stays
first, as before), so the hybrid guarantee is for a verifier that checks both. The card reaches a reader over TLS whose
certificate is ECDSA or RSA: a reader who takes the keys from the card on first contact trusts that classical channel,
so pin the two key ids (the card's extension names both) instead. Without `PURSER_CLOUD_CARD_KEY` the card is unsigned
and says so, as before.

Not done, and why (the same review):

- **Web Bot Auth with an ML-DSA key beside Ed25519.** The directory (`worker/src/webBotAuth.ts`) is a JWK Set, and an
  `AKP` key could be listed, but RFC 9421's HTTP Signature Algorithms registry has no ML-DSA entry and the webbotauth
  drafts name Ed25519: a post-quantum key there would be one no verifier reads, and a signature with an unregistered
  `alg` value is not standards-honest. It waits for the registry.
- **TLS of purseragent.com itself.** The site moved to the zone on 21 December; its key exchange is not measured yet
  (`scripts/pq-tls-check.ts` HOSTS are the two workers.dev hosts of the 4 December record). The script takes hosts as
  arguments: `npm run pq-tls-check -- purseragent.com --json`, run from a machine without an intercepting proxy, then commit
  the line under `docs/evidence/` and add the host. Until then this page claims nothing for it.
- **The site Worker's data at rest.** The pilot requests in the "pilot" Durable Object are stored under Cloudflare's
  own at-rest encryption (AES-256, which no known quantum attack breaks); the sign-in's cookies and the rate limits'
  address keys are HMAC-SHA256 (symmetric). No public-key wrapping to replace there.

The console's **Post-quantum** page (Settings, `GET /v1/pq`) shows, for the signed-in company and from its records,
which of these is hybrid, partly hybrid, classical or not set up, beside the sign-in passkeys (classical), the approval
signatures and their post-quantum leg (the engine's `approval.pq_required`), the runner's sync channel and the engine's
audit checkpoints.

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
  `PQ_RELEASE_SIGNING_KEY`, in the `release` environment, which the release job names. The public key is
  committed; v2.0.0 (14 December 2026) is the first release that carries the signature.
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

### Release attestation (tags and trees)

The SLH-DSA signature above covers the release *files*. The **tag** itself, and the source it names, were vouched for
only by git's classical signature. Git signs with OpenPGP, X.509 or SSH keys (`gpg.format`), none of them post-quantum,
and it cannot carry ML-DSA. Since 4 December 2026 a release tag can carry a detached attestation
(`scripts/release-attest.ts`):

- **What it states**: the tag name, the tag object's id and the SHA-256 of its bytes, the commit's id and the SHA-256 of
  its object, the tree's id, and `tree-sha256`. That last one is a SHA-256 over every file's *content* in git's order
  (`mode type sha256(content) path`), so the attestation does not rest on git's SHA-1 object ids. A lightweight tag is
  refused: a release tag is an annotated tag object.
- **Who signs**: one key from each of three families, and **all three must verify**: Ed25519, ML-DSA-87 (FIPS 204,
  category 5) and SLH-DSA-SHA2-192s (FIPS 205). The post-quantum legs sign under the context
  `purser.release-attestation/v1`. The attestation stands while lattices OR SHA-2 hold. All three keys are derived from
  one 64-byte secret the maintainer makes offline (`npm run release-attest -- keygen`). Its public line goes to
  `docs/security/release-attest-key.pub`.
- **Where it is checked**:
  - `npm run verify-release -- <tag>.purser-attestation --tag <tag>` recomputes the statement from the clone and checks
    the three signatures.
  - The appliance's update check (`purser-update-verify`, the Updates centre's verifier) requires a
    `*.purser-attestation` with all three legs once the image pins the three keys (`/usr/lib/purser/release-attest/<leg>.pem`,
    from `npm run release-attest -- spki`). It verifies them with OpenSSL and refuses an attestation whose `commit` is not
    the image manifest's `source_commit`.
- **Per commit on main (optional)**: `sign --commit <rev>` attests one commit and its tree. The result is kept as a git
  note: `git notes --ref=purser-attestation add -F <file> <commit>`.

Refusals tested in `test/release-attest.test.ts`:

- a wrong tree (another tag's, or a statement edited to name it);
- a wrong tag (the same name re-tagged);
- each missing leg, a broken leg, and another key;
- on the appliance: no attestation when one is required, a missing leg, a broken leg and another commit.

**In the release workflow** ([release.yml](../../.github/workflows/release.yml), job `release`): one step, after the
SLH-DSA signature over `SHA256SUMS`, signs the tag into `dist/<tag>.purser-attestation` with the secret
`PQ_RELEASE_ATTEST_KEY`, verifies it against the tag's `docs/security/release-attest-key.pub` and uploads it with the
release. Without the secret, or for a tag without the script or the public key, it skips with a notice.

**Not done.** No attestation key exists yet, so no release carries the file. Until the maintainer makes the key
offline, commits its public half and sets the secret on the `release` environment, the step skips.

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

### Hybrid post-quantum approval (passkey + ML-DSA-87), today

The passkey itself stays classical: platform passkeys (iCloud Keychain with Face ID, Google Password Manager, Windows
Hello) make their keys inside the authenticator and offer ES256, EdDSA or RS256, so nothing a website does makes Face ID
sign with ML-DSA. What Purser does today is the **post-quantum leg** ([pq-passkey.md](pq-passkey.md),
`src/passkey/pqLeg.ts`): an ML-DSA WebAuthn credential bound to the person's hardware passkey, never an approval key on
its own. This section is its **default kind**: an ML-DSA-87 credential held by Purser Cloud's own console in a dedicated
Web Worker, whose 32-byte seed is wrapped under a key that only the hardware passkey's **PRF output** gives (the WebAuthn
PRF extension, W3C WebAuthn Level 3 section 10.1.4 [1]); no extension to install. Its name in the console and the
records: **hybrid post-quantum approval (passkey + ML-DSA-87, unlocked by the passkey's PRF)**. A passkey without a leg
is labelled **classical (no post-quantum leg)**. The Purser PQ Authenticator extension and the TPM key host are other
kinds of the same leg ([pq-passkey.md](pq-passkey.md)); the engine checks every kind with the same code.

**Hybrid is the default** (the owner's decision, 4 December 2026). Every new approval key asks for PRF when it is
created; when the passkey reports it, the console binds a worker leg at once (one more Face ID, right after). A passkey
that gives no PRF output stays classical, labelled, and the next time it is used in a ceremony that does give a PRF
output, the console offers the upgrade.

**"Require hybrid approvals", per company.** A policy key of the CFO's, `approval.pq_required` (4 Dec review, M1):
on for a new company (its first approval key enrolled from this version on), and otherwise switched on or off only by a
CFO-signed policy change; switching it off loosens the policy (Face ID, and the leg's signature while it is in force).
Binding a leg does not switch it on by itself. In force (`pqRequired`) from the company's first leg; read from the audit
log (hash-chained, checkpointed): an "off" counts only when the passkey signature of the policy change behind it
verifies, so deleting the settings or policy rows, or writing a `policy.changed` row, lifts nothing. In force, an
approval by a passkey without a leg is refused at the engine and does not run at the execution guard. A new company
whose devices give no PRF output keeps approving with its classical keys until a leg exists, rather than being locked
out. The console shows the state; it does not switch it (`src/passkey/pqLegGuard.ts` hybridPolicyOf).

**Required by default for every real company in Purser Cloud** (X-PLAN-029, 10 December 2026). `approval.pq_required`
"on" is one of Purser Cloud's labelled secure defaults (`src/policy/companyDefaults.ts` CLOUD_COMPANY_DEFAULTS, beside
the cancel window, four eyes and the call-back), written by a company's engine where it has no value yet and recorded
as a hash-chained `policy.system_default` row, which `pqPolicyOn` counts as an "on" (it only tightens: deleting the
settings row lifts nothing). Unlike the other defaults it is written over an unsigned row: only a value the CFO signed
(`signedPolicyValue`) keeps it from being written, so an "off" planted in the database keeps nothing off. The migration, decided here: **required where a post-quantum key is enrolled**. A company
made before gets the default at its engine's next start; where it already bound a leg, the requirement is in force at
once (an approval it gave with the passkey alone and that has not run yet is refused at the execution guard and must
be approved again with both signatures); where it has no leg at all, nothing changes until its first leg binds, so no
company is locked out. A company that already holds a value (the CFO's signed "off") keeps it. The public demo (a /try
visitor's test company, `isDemoCompany`) keeps it off: its engine writes the demo's own "off" and, deciding by the
tenant id alone (`markDemoLedger`; no row or label in a ledger makes it a demo's), its first passkey does not turn it on
(`markNewCompanyHybrid`); the runner's own ledgers are unchanged (on for a new company from its
first passkey; an older ledger keeps its setting). In force, an approver whose passkey has no leg is refused with that
reason at the approval and at the guard, never a silent fallback to ES256. **The recorded exception** is the CFO's
signed change of `approval.pq_required` to "off": a loosening from the written "on" (`pqPolicyLoosens`), so it is
proposed on the runner, never on the phone's tighten-only path, approved with the
passkey and, while the requirement is in force, the leg too; it is audited as a `policy.changed` row that counts only
while its signature verifies (`policyChangeRecords`), and the engine's next start writes nothing over it. Tests:
`test/pq-required-default.test.ts`.

**When a leg is lost.** A passkey that is revoked, replaced or erased takes its legs with it (`src/passkey/pqLegRevoke.ts`),
so none of them vouches again. Once the requirement is in force, a new leg needs an active leg's vouch; with the only
leg on a lost device, or every leg gone, the way back is a recovery (`src/passkey/pqLegRecovery.ts`): a person asks,
two different people confirm with their own active, sealed passkeys (or, in Purser Cloud, one person where nobody else's
approval key can confirm, once every owner and CFO is told: [approver-continuity.md](approver-continuity.md), case 18; a
colleague's key of a kind reported unsafe confirms nothing, so it is not waited for), it cools off for
72 hours on the secure clock's waiting time (any owner and the CFO can stop it meanwhile), and for seven days after that the passkey's next leg binds without a
vouch, once, revoking the lost one. A key revoked in that time, or whose kind is reported unsafe, no longer counts for
it. A passkey that can take no new leg is refused when the recovery is asked for, with what comes first; a person with
more than one passkey gets the leg on the one that signs. It never lifts the requirement, and every step is audited. In
Purser Cloud
its routes take an owner or the CFO, after a fresh passkey assertion. The binding windows of legs are judged on the secure
clock too, as every other window.

**It is never weaker than the passkey alone.** The passkey's signature over SHA-256("purser/approve/v1" ‖ terms_sha256)
is still required and checked exactly as before, at intake and again by the execution guard (money-path invariants 1
and 2 unchanged). The leg's ML-DSA-87 signature is over the very same challenge, as WebAuthn signs (authenticatorData ‖
SHA-256(clientDataJSON), pure ML-DSA). Once a company has a leg (the leg model, unchanged here):

- an approval needs **both signatures over the same challenge**: ES256 alone is refused (no downgrade), ML-DSA alone is
  refused (the leg is not an approval key), a leg over other terms (0.61 against 0.60), a leg replayed from other terms
  and another key's signature are refused (`checkPqLeg`, in the engine's approve and pay);
- the execution guard re-verifies the stored leg signature over the exact terms before any transfer; a changed or
  deleted one refuses the payment (`pqLegRefusal`, `src/policy/signedApproval.ts`);
- the leg is **bound to exactly this passkey**: both sign `pqBindHash(passkey id, leg id, SHA-256 of the leg's SPKI)`
  under the approval tag; a second leg in the company needs an active leg's vouch; a passkey's own worker leg is
  replaced with the old leg's vouch, which the worker gives with the same PRF output in the same Face ID;
- a leg is **removed only with its own signature**; the requirement stays, so its passkey approves nothing until a new
  leg is bound;
- the leg says how it unlocked inside the signed authenticator data (`purser-uv`): the worker always says `prf`, and the
  engine refuses a worker leg that does not.

An attacker therefore has to defeat **both**: the passkey (the person's Face ID on their device, or a quantum computer
against ES256) **and** the ML-DSA key, which exists unwrapped only on the person's device, in the worker, during a
signature (malware on that device at that moment). Against a quantum adversary who forges ES256 it holds while ML-DSA
holds; against everything else it is at least the passkey it was before.

**Why ML-DSA-87.** Measured on 4 December 2026 with `@noble/post-quantum` 0.7.1 on Node 22, one 2.1 GHz Xeon core (the
average of 50 runs after warm-up):

| | Public key | Signature | Key generation | Sign | Verify |
| --- | --- | --- | --- | --- | --- |
| ML-DSA-65 (category 3) | 1952 B | 3309 B | 4.9 ms | 20.9 ms | 4.7 ms |
| ML-DSA-87 (category 5) | 2592 B | 4627 B | 7.1 ms | 23.7 ms | 7.6 ms |

The highest category costs about 3 ms more to sign in the worker, 3 ms more to verify in the engine and the guard, and
1318 bytes more per approval: within every limit (the approve route's 64 KB, the /try pay route's 16 KB). So a new worker
leg is ML-DSA-87; ML-DSA-65 is accepted too. These are server timings; a phone's browser signs more slowly and was not
measured here.

**The bytes** (`src/passkey/pqShared.ts`, `src/passkey/pqClient.ts`):

| What | How |
| --- | --- |
| PRF input | `eval.first` = SHA-256("purser/pq-approval-key/v1"); the browser hashes it again as SHA-256("WebAuthn PRF" ‖ 0x00 ‖ input) [1] |
| Wrapping key | HKDF-SHA-256 of the 32-byte PRF output, info "purser/pq-approval-key/wrap/v1", into a non-extractable WebCrypto AES-256-GCM key |
| Wrapped seed | AES-256-GCM, random 96-bit IV, additional data = framed "purser/pq-approval-key/aad/v1", passkey id, company id, version 1, leg id (48 bytes kept, `pq_leg_wraps`) |
| The leg | a WebAuthn credential: COSE AKP key (kty 7, alg -50), attestation "none", AAGUID 42b68eaf-284d-4e0a-a383-f0e7e8885558, flags UP, UV, BE, BS (it is as synced as its passkey), counter 0, authenticator extension `purser-uv: "prf"` |
| Binding, approval, removal | exactly the leg model's: `pqBindHash`, the proposal's challenge, `pqRevokeHash`, each under the approval tag |

The engine accepts a backup-eligible leg only of this kind, and only with its wrapped seed for this passkey and this
company (`finishPqLeg`); any other kind of leg must stay on its device, as before.

**One Face ID per approval.** The same `navigator.credentials.get()` ceremony signs the unchanged challenge with the
passkey and returns the PRF output; the worker signs the same challenge with the leg. Binding is one more ceremony (the
passkey signs the binding and gives the PRF output), made right after the passkey is created when it reports
`prf.enabled`, or offered after the first ceremony of a classical key that gave a PRF output. Purser does not use a PRF
output from `create()`: the binding must name the leg's public key, which a `create()` challenge cannot carry, so binding
is a `get()` ceremony either way. That also means it works where an authenticator gives PRF output only at assertion:
"not all authenticators support evaluating the PRFs during credential creation" [1], and for security keys evaluation at
creation is CTAP 2.2's separate `hmac-secret-mc` extension [2].

**Where the key lives.** Never on the server: the engine keeps the leg's public key and the wrapped seed it cannot open
(`GET /v1/engine/passkey/pq/wraps` hands a person their own). A credential that still carries the PRF output (`toJSON()`
includes it [1]) is refused at the passkey's door and the leg's, and nothing of it is stored. In the browser the key is
handled only in a **dedicated module Web Worker** served from Purser Cloud's own origin (`/assets/pq-approval-worker.mjs`,
`src/passkey/pqWorker.ts` bundled by `npm run pq:worker` with `@noble/post-quantum` and nothing else; no CDN). It has no
DOM and runs under a CSP of its own that allows no network, no further script and no eval; the console's CSP is unchanged
(`script-src 'nonce-…' 'self'`, `worker-src 'self'`, no `'unsafe-eval'`). The page hands the PRF output to the worker as
a transferred buffer (the page's copy is detached) and overwrites the browser's own copy; the worker unwraps the seed,
signs, and overwrites the seed, the secret key and the PRF output with zeros; a new leg's seed is made in the worker and
leaves it only wrapped; nothing unwrapped is ever stored.

**Synced passkeys.** WebAuthn associates the PRF with the credential "for the lifetime of the credential" [1], so a
passkey synced to another device should give the same output there, and with the wrapped seed kept by the engine every
device of that passkey can sign with the leg. Whether a given provider syncs it so is the provider's; a device whose
passkey gives no PRF output cannot unlock the leg, says so, and sends nothing.

**Residual risks, honestly.**

- **This is a software ML-DSA key unlocked by the passkey's PRF and Face ID, not a key in the Secure Enclave, a TPM or a
  security key** (the TPM key host is the leg kind for that, [pq-passkey.md](pq-passkey.md)). While it signs, the seed
  and the secret key are in the worker's memory.
- **A compromised page or dependency (XSS, a supply-chain change of what Purser serves)** runs in the console's origin.
  It could start the worker itself or ask for a ceremony; the person would still see a Face ID prompt, but in that
  moment it could obtain the PRF output and so the seed. The worker's `clientDataJSON` is written by Purser's own code,
  not by the browser, so its origin is the worker's word. The mitigations are the strict CSP (nonce scripts, own origin,
  no eval), the separate worker with no network, zeroization and the shortest life in memory; they reduce, they do not
  remove, this risk. Even then every approval still needs the passkey's own signature (never weaker than the passkey).
- **JavaScript cannot promise erasure**: the library's internal buffers and any copies the engine made are not zeroed;
  the derived AES key is a non-extractable CryptoKey that is dropped, not wiped.
- **The leg is as synced as its passkey** (BE): whoever takes over the account that syncs the passkey can unlock the leg
  too; a company that requires device-bound keys should use the extension's or the key host's leg.
- **A second person's first leg needs an active leg's vouch** (the leg model's rule), which the console cannot give for
  them; it says so (they vouch with the Purser PQ Authenticator).
- **Whoever can write the database** cannot lift the requirement (it is read from the audit log), but can change other
  policy rows (`docs/security.md`, accepted risks).
- **Out of this change:** the runner's phone page (the runner's guard requires the leg once a company has one, but its
  intake takes no leg yet); `/try`'s own pages (the leg page script, `src/passkey/pqLegPage.ts`, is there for them);
  the proof bundle and the offline receipt carry the passkey's signature, not the leg's.

**Platform support** (feature-detected every time; a ceremony without PRF output never breaks a classical key's
approval). From the primary sources opened on 4 December 2026:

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

**What runs where.** The engine needs SHA-256 and ML-DSA verification only: `node:crypto` (supported in Workers under
`nodejs_compat` [9]) and `@noble/post-quantum` 0.7.1, loaded lazily; a Worker now loads it at open for a company with any
leg as well, since the execution guard checks a leg's stored signature synchronously (`hasMlDsaKey`, which before this
change looked at passkeys and security keys only). The browser needs WebCrypto HKDF, AES-GCM and `getRandomValues`
(Cloudflare documents the same algorithms for Workers [8]; Node 22's global WebCrypto runs the same worker code in the
tests) and ML-DSA from the bundled worker. WebCrypto ML-DSA is not needed (Workers have it only behind the
`webcrypto_modern_algorithms` flag [8]).

**Tests** (`test/passkey-pq-hybrid.test.ts`, offline, the worker's own code with a PRF authenticator in
`test/support/prfAuthenticator.ts`, on a ledger and over Purser Cloud's routes): bind an ML-DSA-87 worker leg; refuse
one without its wrapped seed or with one for another company, and any credential carrying the PRF output; approve and
pay with both from one Face ID; refuse ES256 alone, ML-DSA alone, a leg over 0.61 when the terms are 0.60, a replayed
leg and another key's signature, and one cent more at pay; a wrong PRF output (or a seed moved to another company,
passkey or leg) does not unwrap and nothing is sent; the guard refuses a tampered or deleted stored leg; removal only
with the leg's own signature; "require hybrid approvals" on by default for a new company and refusing a classical key
once in force, off for an existing one until its CFO's signed policy change (binding a leg does not switch it on), never
lifted by deleting rows; a leg bound again after its removal only with a vouch or a recovery; the fallback label; the
console's default path and upgrade prompt; the worker served from this origin under its own CSP, and the committed
bundle is what the build makes. The leg model's own refusals are in `test/pq-leg.test.ts`.

**What a real deployment needs.** Measure PRF on each platform the company uses (iPhone and Mac with iCloud Keychain,
Chrome with Google Password Manager on Android and desktop, Windows Hello on the company's Windows build, the security
key model) and record which give output at `get()`; a security review of the worker bundle and the console's script
supply chain (Subresource Integrity is not available for a worker; the bundle's SHA-256 is in `cloud/src/pqWorker.gen.ts`);
the runner's phone page with the leg; the leg in the proof bundle; and, when platforms ship ML-DSA passkeys (above),
moving from this software key to the authenticator's own.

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

## A native ML-DSA-65 passkey as the leg

*10 December 2026.* A standard authenticator that makes ML-DSA-65 passkeys itself (RFC 9964, COSE alg -49, key type
AKP), for example a password manager's post-quantum passkeys or a coming security key, is accepted as the post-quantum
leg with no Purser extension. The binding window advertises it: `startPqLeg` (and `POST /v1/engine/passkey/pq/start`)
answers `pub_key_cred_params` with ML-DSA-65 (-49) first, then ML-DSA-87 (-50), never a classical algorithm
(`PQ_LEG_ALGORITHMS`, `src/passkey/pqLeg.ts`); the leg page asks the authenticator for exactly those. Nothing else is
new: the credential is verified as the extension's leg is (`finishPqLeg`: attestation "none", or a security key's
packed attestation against the FIDO metadata below; the UV flag required; an AKP key), bound to the hardware passkey
with the same `pqBindHash` signed by both, held to the same vouch, and re-checked by the same execution guard
(`pqLegRefusal`) before any transfer. ES256 alone, the leg alone, the leg over other terms and a leg bound to another
person's passkey are refused exactly as before.

**User verification.** A native authenticator writes no `purser-uv`; its UV flag (required at the binding and at every
signature) is its word that it verified the person, as for any passkey (`uvRefusal`: an authenticator whose AAGUID is
not one of Purser's and that says nothing in `purser-uv`). An authenticator that claims one of Purser's own AAGUIDs is
still held to `purser-uv`. This is what the code already allowed for "another ML-DSA authenticator" since 4 December;
it is not loosened here, and it is weaker than Purser's own legs in one way: the UV flag does not say *how* the person
was verified, so a native authenticator that unlocks with a software PIN or a vault password counts where Purser's own
leg unlocked by a software PIN counts only with `approval.pq_pin_fallback` on. **Proposed rule (not built):**
`approval.pq_native_leg`, "attested" by default for a real company (a native leg binds only with a verified FIDO
attestation, `legAttestationRequired`, so the UV method is the certified authenticator's), "any" as a CFO-signed
loosening.

**Synced passkeys are refused, as before.** A leg that says it can be backed up (BE), as a password manager's synced
passkey does, is refused at the binding ("the post-quantum leg must stay on this device"): only the console's own worker
leg, whose seed is wrapped under its passkey's PRF output, may be synced. Accepting a synced native leg would loosen
that rule; it would need a CFO-signed opt-in of its own (proposed: `approval.pq_synced_leg`, off by default, a
loosening) and is not built. Tests: `test/pq-native-leg.test.ts` (a native -49 leg made from the repository's NIST ACVP
ML-DSA-65 key-generation vectors binds and approves with the passkey; ES256 alone refused at the approval and the
guard; the leg over other terms, bound to another passkey, without the UV flag, synced, or claiming a Purser AAGUID:
refused).

## Hardware security keys: a post-quantum leg kind

*4 December 2026.* The CFO's post-quantum leg ([pq-passkey.md](pq-passkey.md), `src/passkey/pqLeg.ts`) is an ML-DSA
WebAuthn credential bound to the hardware passkey. Until now it could only come from a software authenticator that
attests nothing: the leg model took attestation `"none"` only (`verifyMlDsaEnrolment` refused any other format), and an
AAGUID was the authenticator's own claim. A FIDO2 security key that makes an ML-DSA credential and **attests** it is now
a leg kind of its own, `security-key` (`src/passkey/pqSecurityKeyLeg.ts`):

- **The attestation** (`src/passkey/attestation.ts`, WebAuthn Level 3, section 8.2, packed). The attestation statement
  carries `{alg, sig, x5c}`, and the signature over authenticatorData ‖ SHA-256(clientDataJSON) must verify with
  x5c[0]. The certificate's subject OU must be "Authenticator Attestation", it must not be a CA, and its AAGUID
  extension (1.3.6.1.4.1.45724.1.1.4) must match the authenticator data. The credential's own key is the RFC 9964 AKP
  key the leg already checks.
- **The FIDO Metadata Service** (`src/passkey/mds.ts`, MDS 3.0, section 3.2). The BLOB is verified offline: its x5c
  chain to the pinned GlobalSign Root CA - R3 (SHA-256 `cbb522d7…c53b`), the JWS signature (RS256, as FIDO signs it),
  and staleness (refused after `nextUpdate`). The attestation chain must then lead to a root the MDS entry for that
  AAGUID lists. A model whose status reports `REVOKED`, `ATTESTATION_KEY_COMPROMISE`, `USER_VERIFICATION_BYPASS`,
  `USER_KEY_REMOTE_COMPROMISE` or `USER_KEY_PHYSICAL_COMPROMISE` is refused. A compromise report that names one
  certificate refuses only a chain that holds it.
- **The policy.** A company can require attestation (`pq_policy` `attestation = required`, audited, and read back from
  the audit log, so deleting the row lifts nothing). From then on a leg without a verified attestation is refused:
  none asked for, `"none"` given, or self attestation. Leg rotation ([key-rotation.md](key-rotation.md)) honours it
  too. A newer BLOB that revokes a model revokes every bound leg of that model (`revalidateLegs`). The passkey then
  approves nothing until a new leg is bound.
- **The BLOB's CRLs and its refresh (P08-007, 12 Dec 2026).** Given the CRLs of the BLOB's signing chain (DER, from
  each certificate's CRL distribution point), `verifyMdsBlob` holds every certificate to a current CRL from its issuer,
  signed by it, that covers it and does not list it. What a list covers is read from its extensions
  (`src/attest/crlScope.ts`, RFC 5280 5.2 and 6.3.3, 25 Dec 2026): a list for CA certificates only, for another
  distribution point, for some reasons only, an indirect or a delta list, and one with a critical extension the code
  does not read, are refused. AMD's and Intel's lists for the confidential machines are held to the same.
- **Every day, by itself (25 Dec 2026).** `npm run relay` fetches the BLOB and those CRLs once a day
  (`src/passkey/mdsFeed.ts`) while a key in use names its model, and applies them (`refreshMds`): the CRLs are required,
  and a BLOB numbered below the last one applied is refused (a replayed older BLOB would undo a revocation). A model
  reported unsafe revokes its attested legs, and its passkeys and security keys approve nothing new, vouch for no key
  and are not enrolled (`src/passkey/modelStatus.ts`); what was signed before stands. The change is audited
  (`mds.status_changed`), /health says it, and the owner is told on their alert channels, again each hour until one takes
  it. The model of a passkey is the
  key's own word (attestation "none"), so it is only used to refuse.
- **Late is never a lock-out.** A feed that is down, stale, older, forged, or signed with a revoked certificate stops no
  key; the models already stopped stay stopped. After 14 days without a good answer the owner is told once and /health
  warns. `npm run mds:refresh` fetches now, or takes files (`-- --blob <file> --crl <file> ...`).
  Tested: test/mds-feed.test.ts, test/pq-security-key-leg.test.ts. Still open: an enrolment may still pass no BLOB when
  the company does not require attestation.
- **In Purser Cloud (26 Dec 2026).** The Cloud's daily job reads the same file once for every company
  (`cloud/src/keyModels.ts`, `cloud/src/keyModelsFetch.ts`), before the step that opens each company's engine. The file
  is bounded in size and time, its one redirect is followed to the FIDO Alliance's own host only, and its chain, the
  revocation lists and its signature are checked with the runner's code before anything in it is read
  (`badModelsInBlob`: it says exactly what the full reading says, one entry at a time, because a Worker has 128 MB).
  Only the models reported unsafe are kept, in one row of D1; an older number never replaces a newer. A day that fails
  keeps the last good list, and `GET /v1/health` (`key_models`) says since when and why. An attempt that got no file (the
  site was down, too slow or busy) is made again after three hours, at most eight in a day, and a busy site that names a
  longer wait is given it, up to a day (`cloud/src/askAgain.ts`). A file that was read and refused waits for the next
  day. The uptime monitor tells the owner when the list was not read for more than three days. Each engine takes the list into
  the company's own ledger before an action, asking at most every five minutes
  (`cloud/src/engine/keyModelsLoad.ts`), so the same refusals as on the runner work there. Every owner and the key's
  person are told once, by which key it is, and the console says what to do in English and Dutch, also when it was the
  only approval key ([approver-continuity.md](approver-continuity.md), case 19). Tested: test/cloud-key-models.test.ts;
  in Cloudflare's own runtime, test/cloud-key-models-workerd.test.ts.
- **What else such a key does not do (26 Dec 2026), on the runner and in the Cloud.** It opens no enrolment of a second
  confirmation device, confirms no large payment as the second person, says no "yes" to a changed bank account on a
  call-back, takes back no "no" about an account, binds no post-quantum key and confirms no recovery of one (what it
  confirmed before the report counts no more either), and signs no key rotation. Its CFO does not count as one who signs
  where another CFO's say is taken away ([roles.md](roles.md#taking-the-cfos-say-away)). A "no", which only ever holds a
  payment, still counts. Tested: test/model-stopped-signs-nothing.test.ts, test/cloud-bill-call.test.ts,
  test/cloud-two-rules-at-once.test.ts,
  test/key-rotation.test.ts.
- **Never a lock-out, by the company's own list either (26 Dec 2026).** When every model on `approval.aaguids` is reported
  unsafe, and so is every key in use, nobody can sign a change of the list and none on it may be added. Then one key of
  another model that names itself may be enrolled; it is confirmed and cools off as any new key
  (`src/policy/deviceBound.ts` `enrolmentRefusal`). Tested: test/device-bound-keys.test.ts. A report about the all-zero
  AAGUID, which names no model, stops nobody.
- **What this does not reach.** A key that names no model (many synced passkeys send the all-zero AAGUID) is never on the
  list. The passkeys people sign in to Purser Cloud with are not held against it: the Cloud keeps no model of them.
- **Not taken.** A platform authenticator posing as a security key; an attestation key or CA that signs with ML-DSA
  (Node's X.509 cannot check one yet: refused, with that reason); ECDAA; and revocation of the authenticator's own
  attestation chain by CRL (its status comes from the BLOB).

**Checked against the real BLOB.** On 4 December 2026 the MDS3 BLOB (no 305, next update 2027-01-01, 548 entries) was
fetched and verified with this code: RS256, signer `mds.fidoalliance.org`, root GlobalSign R3. The summary is in
[`docs/evidence/fido-mds3-2026-12-04.json`](../evidence/fido-mds3-2026-12-04.json); the BLOB itself is not committed,
because FIDO's legal terms govern its use. What it says:

- No entry names ML-DSA among its `authenticationAlgorithms`.
- One entry's `authenticatorGetInfo.algorithms` lists COSE -49 (ML-DSA-65): **CanoKey Canary** (AAGUID
  `244eb29e-e090-4e49-81fe-1f20f8d3b8f4`), `NOT_FIDO_CERTIFIED` since 2026-09-21. Not tested here.

**What Yubico says (opened 4 December 2026).**

- The [PQC beta program](https://www.yubico.com/pqc-beta-program) says: "The next-gen YubiKey is in Beta, with
  post-quantum cryptography built in", with "Post-quantum algorithms: ML-DSA (FIPS 204) for digital signatures and
  ML-KEM (FIPS 203) for key encapsulation".
- The beta's scope includes "Passkey generation and authentication based on the Post-Quantum ML-DSA algorithm" and "New
  FIDO attestation: Designed to evolve alongside emerging FIDO standards for post-quantum authentication".
- On availability: "Public Beta begins on November 3, 2026", and "This is early access for testing and evaluation, not
  production use".
- The shipping [YubiKey 5.8 firmware](https://docs.yubico.com/hardware/yubikey/yk-tech-manual/yk5-firmware-5.8.html) says
  it "supports a post-quantum enabled ecosystem" through CTAP 2.3's `attestationFormats`, "enabling platforms to
  prepare for future features like post-quantum cryptography (PQC)". It names no ML-DSA credential.

So **no Yubico key that makes ML-DSA passkeys ships today**. The page names neither an AAGUID nor the attestation format
of the beta key, so whether its attestation is packed, and signed classically, is not known.

**Ready for when keys ship.** No physical key was tested. The leg kind was exercised two ways:

- **Chrome's own virtual authenticator** as a USB security key (`test/browser/pq-security-key.check.ts`, Chrome for
  Testing 158.0.8127.36, 4 December 2026, [record](../evidence/pq-security-key-virtual-2026-12-04.md)). Asked for
  attestation `"direct"`, it makes ML-DSA-44, -65 and -87 credentials with packed attestation, signed ES256 by
  Chromium's built-in batch certificate (AAGUID `01020304-0506-0708-0102-030405060708`). Purser's server code, on a
  ledger that requires attestation:
  - binds the leg when the (test) MDS BLOB lists that certificate for that AAGUID;
  - refuses it when the BLOB lists another root, when it reports the model REVOKED, and when the key gives attestation
    `"none"`;
  - verifies Chrome's ML-DSA-65 signature over the terms as the leg's.

  A manual check, like the other browser checks: CI does not run it.
- **The offline tests** (`test/pq-security-key-leg.test.ts`). A software ML-DSA-65 key attests the way a
  packed-attestation security key does:
  - a committed MDS snapshot (`test/fixtures/mds/`, made by `scripts/mds-test-snapshot.ts`, its keys dropped when it was made) and
    recorded registrations: the listed chain passes; a chain not in MDS, a revoked model, a compromised attestation key,
    `"none"` and an unknown AAGUID are refused; so are a changed BLOB, one chained to another root and a stale one;
  - a BLOB and keys made in the test: a security key binds, labelled by its MDS model, and approves. Where attestation
    is required, these are refused: a key with no attestation, self attestation, a chain not in MDS, a revoked or
    compromised model, a platform authenticator and a classical key. A newer BLOB revokes the bound leg.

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
- **In transit**, TLS to our two workers.dev hosts uses the hybrid X25519MLKEM768 for clients that offer it (above), and the
  runner offers it first to every partner (all seven partner hosts accepted it on 4 Dec 2026), so traffic
  recorded today cannot be opened by breaking X25519 later. A payment's terms and the CFO's assertions sent to the
  approval notaries are also sealed end to end with X-Wing since 4 December 2026 ([below](#the-link-to-the-approval-notaries)),
  whatever the transport negotiated.
- **Per data class**, the Crypto Steward's report carries the table (`hndl`, since policy v3). It gives each class, how
  long it must stay secret, and each path's layers from the CBOM. A path is protected when any layer is post-quantum
  or symmetric, exposed when every layer is classical key agreement, and unknown when a layer is not measured. Under
  policy v4 on 4 December 2026, none is exposed and two are unknown: the Workers' subrequests to partners (medium,
  kept 7 years) and Web Push notices (low, an opaque reference only). The ICC exchange is now protected: its JWE
  travels only inside TLS that negotiated X25519MLKEM768 ([above](#the-icc-exchange-rsa-oaep-inside-hybrid-tls)).
- **What could be opened later**, if recorded: a Web Push message (ECDH P-256, RFC 8291), which now holds only that
  something waits and an opaque reference ([Web Push](#web-push)); traffic
  from a client that only offers classical groups, and the Workers' subrequests to partners if Cloudflare's client
  does not offer X25519MLKEM768 to them ([not measured](#outbound-the-workers-to-partners)).
- **Test money only**: the on-chain mandates (secp256k1) are on a testnet; every EVM chain shares that exposure.

### Web Push

Web Push encrypts each message for the browser's subscription with ECDH P-256 (RFC 8291, `aes128gcm`), and the push
service carries it. This is a browser standard that Purser cannot change. A recording of a push opens once P-256
breaks. So since 4 December 2026, a push says only that something waits, plus an opaque reference. The content is
fetched by the device itself over Purser's TLS, which is hybrid (X25519MLKEM768) at our hosts:

- **One check before every send.** `src/lib/pushPayload.ts` `pushPayloadRefusal` runs in the relay
  (`worker/src/core.ts` `pushNew`) and in the second channel (`src/policy/secondChannel.ts`). A push may have only
  `type`, `title`, `body`, `url` and `ref`, and `ref` must be a digest. It is refused, and nothing is sent, when any
  field reads as an amount, a currency amount, an IBAN, a long account number or an account's details, or contains one
  of the payment's own values (its payee, amount or account digits).
- **The second channel** used to push its signed notice, with the amount, the payee and the account's last four
  digits. It now pushes a wake-up with `ref` = SHA-256("purser/second-channel-ref/v1" ‖ 0 ‖ nonce), truncated to 32
  hex. The device fetches the signed notice by that reference (`signedNoticeByRef`) and checks it against the pinned
  notice key, as before. The reference opens the notice only while the challenge is open (15 minutes), so a push
  decrypted years later points at nothing. The route that serves `signedNoticeByRef` to the device is still to be
  wired, as for the rest of the second-device app.
- **The relay's push** was already "Payment needs your signature" plus the proposal id and the page to open. It is
  now checked against the proposal's own terms before it is sent.
- Tests: `test/push-payload.test.ts` checks that no amount, payee or IBAN appears in a push, with the refusals;
  `test/second-channel.test.ts` covers the fetch.

## The link to the approval notaries

N1 (the Windows VPS) and N2 (the Linux node) are reached over HTTPS through Caddy, and N2 inside WireGuard with mutual
TLS ([linux-node.md](linux-node.md)). Each layer depends on its own configuration:

- TLS is X25519MLKEM768 only where both ends offer it.
- WireGuard's own handshake is classical (X25519).
- Rosenpass, which would make it post-quantum, has no Windows peer.

Since 4 December 2026 the notary requests and answers no longer rely on any of it (`src/notary/link.ts`, and the notary's
own side, written apart, `notary/src/link.ts`, behind `POST /v1/link`):

- **Encrypted end to end** with RFC 9180 HPKE: base mode, X-Wing (0x647a), HKDF-SHA256, AES-256-GCM, the repository's own
  schedule ([pq-encryption.md](pq-encryption.md)). A request is sealed to the notary's X-Wing link key. The answer is
  sealed to the reply key the signed request names. The info and the AAD bind the version, the direction and the
  recipient.
- **Signed inside** with Ed25519 **and** ML-DSA-65 (FIPS 204 context `purser.notary-link/v1`), checked against the keys
  each side pinned: Purser's link keys at the notary (`NOTARY_LINK_PURSER_KEYS`), and the notary's co-signing keys and
  link key at Purser. The signed message names its recipient, so it cannot be re-sealed to another notary.
- **Fresh.** Every message carries a random 128-bit id and its time. A receiver refuses one more than 120 s from its
  own clock, or one it has already seen. An answer names the id and SHA-256 of the request it answers.
- **Fail closed.** The link has its own entry on the crypto-agility switch (`notary-link`) and rests on X-Wing's entry
  (`pq-encryption-suite`). With either switched off, nothing is sent to a linked notary, never plaintext instead, and a
  payment that needs the notary does not run. A notary URL with no link key pinned gets nothing. A notary can require
  the link (`NOTARY_LINK_REQUIRED=1`), and then refuses plaintext requests with 403.

What counts as a co-signature does not change: the execution guard still re-verifies each stored co-signature against
the notary's pinned keys (`src/notary/guard.ts`). The link changes how the co-signature travels, and what a recording of
it shows: none of the terms. Tests (`test/notary-link.test.ts`):

- a payment co-signed and paid over the link, with the recording showing no amount, request id or payee;
- a changed request or answer;
- a replayed request or answer, and an answer to another request;
- a request sealed to N2 and sent to N1;
- an unpinned signer and a stale clock;
- the switch off (nothing sent, the payment refused) and X-Wing off;
- Purser's and the notary's code agreeing on the bytes, both ways.

**Not done.** No deployed notary has a link key yet: the owner pins Purser's link keys on N1 and N2 and their link keys
in Purser. Purser's link identity is derived from a 32-byte seed (`linkIdentityFromSeed`); the runner and the engine
read it, with the notaries' pins, from `PURSER_NOTARY_LINK_SEED` and `PURSER_NOTARY_LINK_PINS` and then send every
notary request over the link (`src/notary/linkSetup.ts`; the steps in [bank-key-quorum.md](bank-key-quorum.md#the-notary-link-in-production)),
but no host has been given a seed yet. A notary's seen-id store is in memory: after a restart, a request replayed within the 120 s window is
taken again. The co-signature it gets back is one the guard would accept anyway, and it pays nothing twice: the payout
row and the request id are what stop a double payment.

## Key rotation

The keys that sign money-path records rotate on a schedule and on demand
([key-rotation.md](key-rotation.md), `src/crypto/rotation/`):

- the CFO's ML-DSA leg, the notaries' keys, the checkpoint keys and BYOK data keys;
- the old key, the new key and, where the class's policy says so, the CFO's passkey sign the rotation's hash;
- it is appended to the company's key-rotation transparency log, and counts once Ed25519 and ML-DSA-44 witnesses
  cosigned it;
- the old key overlaps for a bounded window and is then revoked;
- never a step down: ML-DSA-65 becomes ML-DSA-65 or ML-DSA-87, never a classical-only key or ML-DSA-44 (tested).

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
| **FN-DSA** (Falcon, NTRU lattice) | **Not published**: no FIPS 206, not even an initial public draft (NIST's post-quantum news, last item 27 October 2026; project page, updated 2 December 2026: Falcon's standardization "is underway"; IR 8547 final lists no FN-DSA in its Table 3) | **none**: no FN-DSA known answers exist to hold one to | slots only, kept for the standard: a fourth seal leg, a release's further leg | known, **unavailable** (`anchor-seal-suite:…+fn-dsa-512/v1`, `artifact-signature:fn-dsa-512`) |
| **Falcon-512 round 3** (NTRU lattice), **pre-standard** | Round 3 specification v1.2 (2020), NIST's round 3 submission; FIPS 206 will change it | `@noble/post-quantum` 0.7.1 `falcon512`, all 100 official round 3 KATs passed here | an extra leg: the seal's four-leg suite, a release's signature file | known, **off** (`anchor-seal-suite:…+falcon-512-round3/v1`, `artifact-signature:falcon-512-round3`) |
| **HQC** (quasi-cyclic codes) | **Not published**: no FIPS 207 draft (same sources); the HQC specification changed again on 2026-11-09 | **none** under the standard's id | the slot of the two-family archive suite, kept for FIPS 207 | known, **unavailable** (`pq-encryption-suite:purser.pqenc/x-wing+hqc-256-aes256gcm/v1`) |
| **HQC v5.1** (quasi-cyclic codes), **pre-standard** | The HQC team's specification v5.1 (2026-11-09); FIPS 207 will change it | `@webpqc/hqc` 0.1.0, all 100 of the HQC team's v5.1.0 KATs per parameter set passed here | X-Wing **and** HQC-5 v5.1 for archives | known, **off** (`pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1`) |
| FrodoKEM-976-SHAKE (unstructured lattice) | ISO/IEC 18033-2:2006/Amd 2:2026; BSI and ANSSI recommend it | `src/crypto/pqenc/frodokem.ts` (a port, all reference KATs) | archive suite beside X-Wing | **experimental, off** (`pq-encryption-suite:…+frodokem-976-shake-…/v1`) |
| **MAYO** (multivariate) | **Not a standard**: NIST additional signatures round 3 (MAYO-1, round-3 package, September 2026) | liboqs 0.17.0-rc1 in WebAssembly; all 100 official KAT counts | extra seal leg, extra release leg | **experimental, off** (`artifact-signature:mayo-1-r3`, `anchor-seal-suite:…+mayo-1-r3/v1`) |
| **UOV** (multivariate) | **Not a standard**: round 3 (UOV specification 3.0, 30 August 2026; uov-Is, compressed keys) | the same; all 100 counts | extra seal leg, extra release leg | **experimental, off** (`artifact-signature:uov-Is-pkc-skc-r3`, `…+uov-Is-pkc-skc-r3/v1`) |
| **SQIsign** (isogeny) | **Not a standard**: round 3 (SQIsign_p324_3, level I) | the same; all 100 counts | extra seal leg, extra release leg | **experimental, off** (`artifact-signature:sqisign-p324-3-r3`, `…+sqisign-p324-3-r3/v1`) |
| **FAEST** (symmetric, VOLE-in-the-head) | **Not a standard**: round 3 (FAEST specification 3.0, FAEST-128s) | the same; all 100 counts | extra seal leg, extra release leg | **experimental, off** (`artifact-signature:faest-128s-r3`, `…+faest-128s-r3/v1`) |
| **Classic McEliece** (binary Goppa codes) | ISO/IEC 18033-2:2006/Amd 2:2026 (mceliece6688128f); the BSI advises against it for new developments (29 September 2026) | the same; all 10 official KAT counts | archive suite beside X-Wing | **experimental, off** (`pq-encryption-suite:purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1`) |
| QR-UOV, SNOVA, MQOM, SDitH (round 3) | Not standards | **not built** | none | not known: one family member each is enough here (UOV and MAYO for multivariate; FAEST for MPC/VOLE-in-the-head), and SNOVA lost most of its sets to the wedge attacks ([research](pq-families-research.md)) |
| Merkle Tree Certificates (server authentication) | **Internet-Draft**: draft-ietf-plants-merkle-tree-certs-09 (2 December 2026, PLANTS working group document); Chrome's Quantum-resistant Root Program is a draft (policy 0.4.0) | not ours to implement (a CA's) | measured: our certificates are classical | n/a ([pq-certificates.md](pq-certificates.md)) |

Each one is on the one switch, in the [CBOM](cbom.cdx.json) (`npm run cbom`: `HSS/LMS`, `FN-DSA-512`, `HQC-256`, the
pre-standard `Falcon-512 (round 3)` and `HQC-256 (specification v5.1)` with `purser:status` `pre-standard: …`, and the
experimental `FrodoKEM-976-SHAKE`, `MAYO-1`, `UOV Is-pkc-skc`, `SQIsign p324_3`, `FAEST-128s` and `Classic McEliece`,
each with `purser:status` experimental, its family and its kill-switch entry) and in the
[Crypto Steward](#crypto-steward)'s facts (`readFamilies` in `src/crypto/familyStatus.ts`): a family the code knows
and cannot run is an info finding (`pq-family-disabled`) with the reason, so it is re-checked, not forgotten; a
pre-standard one is `pre-standard-asset` and an experimental one `experimental-asset`, each **info while off, medium
once switched on**; our hosts' classical server authentication is one too (`tls-classical-auth`). Sentinel's
post-quantum coverage counts only algorithms in use: a pre-standard or experimental one the switch keeps off is not
counted (`pqCoverage`, `src/sentinel/sensors/steward.ts`).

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
- **Where it is checked.** `appliance/scripts/install.sh` and `verify-release.sh` (both through `lib.sh`'s
  `verify_release`) require and verify `SHA256SUMS.hss.sig` once `appliance/pins/appliance-hss-key.pub` is committed,
  and `sign-release.sh` then refuses to sign without it. **Not** `purser-update-verify` on the appliance: Fedora 45's OpenSSL 4.0.3 is built without `enable-lms` (its `openssl.spec`,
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

**Not shipped under its own name, and why.** (Falcon **round 3** is shipped, pre-standard and off, under its own id:
[below](#pre-standard-families-falcon-512-round-3-and-hqc-v51).) FN-DSA would add a third lattice family that shares no assumption with ML-DSA's module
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
without that leg, so pinning one early fails closed. The default suites are unchanged. These `fn-dsa-512` ids are kept
for the final standard: a pre-standard implementation never fills them.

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

FIPS 207 has no initial public draft either (same sources), the HQC specification moved again on 2026-11-09 (v5.1),
and the HQC team plans "an improved and unified sampling algorithm" for the draft's comment period. So the standard's
slot (`purser.pqenc/x-wing+hqc-256-aes256gcm/v1`, KEM `hqc-256`) stays unavailable until FIPS 207 exists; the
specification v5.1 is shipped beside it, **pre-standard and off**, under its own versioned id
([below](#pre-standard-families-falcon-512-round-3-and-hqc-v51); [pq-encryption.md](pq-encryption.md#hqc-v51-pre-standard)).

### Pre-standard families: Falcon-512 round 3 and HQC v5.1

*4 December 2026.* Two families whose NIST standards are not published are implemented as they stand today, each
named with its exact version, each **known to the [switch](#crypto-agility) and off by default**:

| Scheme | What it implements | Where it can be used | Kill-switch entries (off) |
|---|---|---|---|
| `falcon-512-round3` | Falcon-512, round 3 specification v1.2 (NIST's round 3 submission), **not** FIPS 206 | an extra leg on the anchor seal and on a release's (or image's) signatures | `artifact-signature:falcon-512-round3`, `anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1` |
| `hqc-256-v5.1` | HQC-5 of the HQC team's specification v5.1 (2026-11-09), **not** FIPS 207 | the second KEM beside X-Wing for archives | `pq-encryption-suite:purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1` |

**Why it is safe as an extra leg.** Each is only ever AND-combined with legs that stand on their own: the seal's
four-leg suite needs Ed25519 **and** ML-DSA-65 **and** SLH-DSA-SHA2-192s **and** Falcon to verify, and its first three
legs are exactly the default suite's; the archive suite's key is HKDF over **both** X-Wing's and HQC's shared secrets
(`combineFamilies`, `src/crypto/pqenc/kems.ts`), with X-Wing always first. A forger must break every leg of the seal; a
reader of a recorded archive must break ML-KEM-768 **and** HQC (**and** X25519). So a flaw in a pre-standard scheme, or
in its unaudited JavaScript, cannot make a seal forgeable or an archive readable that the standard legs protect. What
it can do is **availability**: a record made under it needs that exact scheme to verify or open. That is the real risk,
and it is designed for:

- **The version is in the record.** A seal's `suite` and its leg's `alg` say `falcon-512-round3`; a release file's
  `algorithm:` line says it; an envelope's header names `hqc-256-v5.1` in `recipient.kems` and in each `enc[].kem`, and
  its `suite`. Each id is inside what is signed or bound (the seal's signed message; the envelope's HPKE info and AEAD
  data), so a record is never relabelled from the pre-standard id to the standard's.
- **When the standard lands**, it gets its own id beside this one (`fn-dsa-512`, `hqc-256`: the slots exist and are
  refused as unavailable today), listed first for new records; the pre-standard id stays known, so old seals keep
  verifying and old archives keep opening under it. Tested: `test/falcon.test.ts` ("an archive sealed under
  falcon-512-round3 still verifies once the standard's id (fn-dsa-512) is added beside it") and `test/hqc.test.ts`
  ("an archive sealed under hqc-256-v5.1 opens after the standard's suite is enabled"). A verifier keeps the trust file
  of each era: one that pins a newer leg's key refuses an older seal without it, by design (`downgrade`).
- **The code is pinned exactly**: `@noble/post-quantum` 0.7.1 (unchanged; still the latest on npm) and `@webpqc/hqc`
  0.1.0 (`package-lock.json`, one package, no dependencies). An upgrade that changed a byte fails the known answers.
- **Off by default, fail closed.** Not listed in `CRYPTO_ALLOW_LIST`, so every use is refused naming the switch; the
  overrides only narrow, so nothing outside `src/config/cryptoAgility.ts` turns one on; a malformed override refuses
  everything. Removing a family is refused as a downgrade (`missing_leg`, `downgrade`). The default suites are
  unchanged (`test/pre-standard.test.ts`). Enabling one is a reviewed change; for the seal, list the four-leg suite
  first so new seals use it, and set `PURSER_SEAL_FALCON_512_ROUND3_KEY` where the seal is made.

**Known answers, run here** (4 December 2026):

| | Source (pinned) | Result |
|---|---|---|
| Falcon-512 round 3 | `falcon512-KAT.rsp` (SHA-256 `dd75c946…`) from NIST's round 3 submission package `Falcon-Round3.zip` (SHA-256 `fd58f045…`), `scripts/falcon-kat.ts` → `test/fixtures/falcon/kat-512-round3.json` | 100 of 100: every message and signed message rebuilt and matched, every signature verifies (attached, and in the detached form Purser carries), one bit off refused; key generation and signing reproduce the file **byte for byte** |
| HQC-1, HQC-3, HQC-5 (v5.1) | the HQC team's `kats/ref/hqc-{1,3,5}/PQCkemKAT_32.rsp` at tag v5.1.0 (`06567ccb`), each SHA-256 pinned, `scripts/hqc-kat.ts` → `test/fixtures/hqc/kat-v5.1.json`; the reference C built at that tag regenerates the three files byte for byte | 100 of 100 per set: key generation, encapsulation and decapsulation **byte for byte** through Purser's adapter |

**Falcon: verify-first, and signing only on the owner's machine.** Everywhere Purser reads a Falcon leg it only
verifies. Signing (`signFalconOffline`, `src/crypto/falcon.ts`) is called from the owner's machine only: `npm run
anchor:seal -- seal`, and `signFalconArtifact` for a release file (no release script or workflow calls it yet). **Falcon's signing has side-channel risk**: its Gaussian sampler uses
floating-point (here 64-bit emulated) arithmetic, data-dependent rejection loops and `bigint` paths, published attacks
have recovered Falcon keys from such leaks, and JavaScript promises no constant time
([pitfalls above](#fn-dsa-falcon)). So never on a Worker, a request path or a shared host; randomness is always fresh
(no way to pass it in); the key is stored whole (1,281 bytes), never as a seed, because round 3 key generation is
implementation-specific. Signatures are the variable-length detached form (at most 752 bytes), the reference's own.

**HQC: the asynchronous API.** `@webpqc/hqc`'s operations return promises, so the archive suite runs through
`sealToRecipientAsync`, `openWithRecipientAsync`, `generateRecipientAsync` and `parseSecretKeyFileAsync`
(`src/crypto/pqenc/`); the synchronous functions refuse it by name. The library is loaded only when the suite is used.

**What changes when the standards land.** FIPS 206: FN-DSA's encoding (and likely its hashing) differs from round 3;
implement `fn-dsa-512` beside `falcon-512-round3`, hold it to FIPS 206's KATs and ACVP vectors, list its suite first.
FIPS 207: HQC's sampling and possibly its encodings change; implement `hqc-256` (the existing slot) beside
`hqc-256-v5.1`, hold it to the standard's KATs, list it first. In both cases the pre-standard id stays for reading old
records, and the Crypto Steward's `pre-standard-asset` finding says so while it is on.

**Sources.** Falcon: NIST PQC round 3 submissions, <https://csrc.nist.gov/projects/post-quantum-cryptography/post-quantum-cryptography-standardization/round-3-submissions>
(the package: <https://csrc.nist.gov/CSRC/media/Projects/post-quantum-cryptography/documents/round-3/submissions/Falcon-Round3.zip>);
the Falcon specification v1.2, <https://falcon-sign.info/>; `@noble/post-quantum` 0.7.1 README and `falcon.js`
("This is Falcon Round 3, not FN-DSA"; "Constant-timeness"; self-audited at 0.6.1, not independently audited),
<https://github.com/paulmillr/noble-post-quantum>. HQC: the HQC team's reference implementation, tag v5.1.0,
<https://gitlab.com/pqc-hqc/hqc>; specifications, <https://pqc-hqc.org/resources.html>; `@webpqc/hqc` 0.1.0,
<https://www.npmjs.com/package/@webpqc/hqc>, source <https://github.com/dajiaji/webpqc> (npm provenance: commit
`e303bd06`, tag `webpqc-hqc-0.1.0`).

### The experimental families: every remaining family, as an extra leg

*4 December 2026.* **The owner's decision: Purser has every post-quantum family.** Beside the standard ones (module
lattices, hash-based), the remaining families are built and kept ready as **extra legs**: multivariate (MAYO-1 and
UOV-Is), isogeny (SQIsign), symmetric VOLE-in-the-head over AES (FAEST-128s), and code-based (Classic McEliece). The
**BSI's note on Classic McEliece** of 29 September 2026 ([bsi-mce](pq-families-research.md#sources-all-opened-on-4-december-2026))
says it "should currently no longer be used in new developments or when planning new cryptographic applications" and
limits its recommendation to hybrid use. That is advice, not a rule for this company: the owner keeps Classic McEliece,
**hybrid only** (X-Wing beside it, always), behind the switch, as the BSI's own reasoning allows ("a hybrid combination
with Classic McEliece therefore still provides at least the security of the classical scheme"). The research and the
reasons for each parameter set: [pq-families-research.md](pq-families-research.md#the-experimental-families).

The rules each family follows, each tested in `test/pq-zoo.test.ts`:

- **An additional leg, AND-combined, never a replacement.** A signature family is a fourth leg on the anchor seal
  (the full suite's Ed25519, ML-DSA-65 and SLH-DSA-SHA2-192s **and** it) and an extra leg beside SLH-DSA on a release
  or image (`src/crypto/pqzoo/artifactLeg.ts`: a verifier that pins a family's key requires that family's leg). Classic
  McEliece is the second KEM of an archive suite through `combineFamilies`, X-Wing always first.
- **Off by default, behind the one switch.** Known in `KNOWN_SCHEMES`, not in `CRYPTO_ALLOW_LIST`; the overrides only
  narrow, so nothing outside `src/config/cryptoAgility.ts` turns one on. Off, a seal under its suite is refused
  (`suite_disabled`), a release leg is refused (`switch_off`), an archive is neither sealed nor opened
  (`suite_disabled`), and none is made.
- **Named with its exact specification version**, and that name is inside every record: `mayo-1-r3`,
  `uov-Is-pkc-skc-r3`, `sqisign-p324-3-r3`, `faest-128s-r3` (NIST additional signatures round 3, September 2026) and
  `classic-mceliece-6688128f-iso` (ISO/IEC 18033-2:2006/Amd 2:2026). A later version is a new id beside the old one;
  the records committed on 4 December 2026 (`test/fixtures/pqzoo/records.json`) are verified on every test run.
- **Never on the payment approval path.** Only the anchor seal, artifact and release signatures and the archive
  encryption suite; no file under `src/policy`, `src/passkey`, `src/payouts`, `src/approve`, `src/notary` or
  `cloud/src` names one (tested).

**Where verification runs.** Each family is one WebAssembly module (`src/crypto/pqzoo/<id>.wasm`, 97 to 638 KB),
compiled from liboqs with wasi-sdk by `npm run pq-zoo:wasm`, which rebuilds them and compares them byte for byte with the
committed files. **Node**: every family, verify and sign (`zooModule`, the module's SHA-256 checked before it is
compiled). **Workers**: the same modules, imported by wrangler as `WebAssembly.Module` and handed to
`registerZooModule` (a Worker cannot compile bytes at run time); verification needs no host capability beyond
`crypto.getRandomValues`, which it never draws. Not wired into a Worker today: nothing on a Worker verifies a seal or a
release. **Signing**: on the owner's offline machine, in the same WebAssembly (no native helper is needed);
SQIsign's signing is not constant time, so never on a server.

**Switching one on** (each a reviewed pull request, merged by a person):

1. Re-read its standing and cryptanalysis ([research](pq-families-research.md#cryptanalysis-status-on-4-december-2026)) and
   the liboqs release: 0.17.0 final (or later) replaces the release candidate; rebuild with `npm run pq-zoo:wasm --
   --write`, update `wasmSha256` in `src/crypto/pqzoo/families.ts`, and run `npm run pq-zoo-kat -- check --record`
   (every count must match).
2. Make the keys offline: `npm run pq-zoo-sign -- keygen <id> --out <secret>` for a release leg, or a 48-byte seed in
   `PURSER_SEAL_<ID>_SEED` for the seal (`SEAL_ZOO_ENV` in `src/anchor/rootSeal.ts`); for Classic McEliece, a recipient
   key of the archive suite (`generateRecipient`), whose `.pub` file is 1.4 MB.
3. Add the id to `CRYPTO_ALLOW_LIST` in `src/config/cryptoAgility.ts` (after the default suites, never before them),
   run `npm run cbom` and `npm run crypto-steward -- --record`: the Steward then reports it as a medium finding until a
   person confirms it.
4. Pin its public key where it is verified; from then on a record without that family's leg is refused (a downgrade).
5. To switch it off again: remove the id, or `PURSER_CRYPTO_DISABLE=<kind>:<id>` at once.

**Risks, said plainly.** The modules come from a liboqs **release candidate** (0.17.0-rc1, 1 December 2026; the last
release, 0.16.0, has neither SQIsign nor FAEST and only the round-2 MAYO and UOV sets) and are not audited; liboqs
calls itself a prototype not for production. They are compiled for an architecture liboqs does not support
(`OQS_PERMIT_UNSUPPORTED_ARCHITECTURE`, portable C only), so constant-time behaviour in WebAssembly engines is not
promised: verification touches public data only, and signing happens offline. The round-3 schemes are candidates whose
specifications may change in a further round (NIST expects one for the multivariate schemes); a change is a new id.
Classic McEliece is under active structural attack (below) and leaves liboqs in 0.18.0. None of this weakens a
default suite: every family is a leg added to legs that already must all verify.

#### Classic McEliece

`src/crypto/pqenc/mceliece.ts`, the suite `purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1`. Why
**mceliece6688128f** and not the 261 KB mceliece348864: the ISO standard does not include mceliece348864 (only 460896
and up; the team's ISO page), the team "recommends the mceliece6\* sizes for long-term security" (ibid.), and the
2024 to 2026 structural attacks cost more the larger the code, so an archive leg takes the margin. Category 5, 1,044,992-
byte public key, 13,932-byte secret key, 208-byte ciphertext. **Where the large key lives**: only in the recipient's key
files (`recipient.pub`, about 1.4 MB as JSON, and `recipient.key`) on the machines that seal and open archives; never
in Purser Cloud, a request or an envelope, which carries the 208-byte ciphertext and SHA-256 of the key (inside the HPKE
info) and stays under 4 KB beyond its payload. Key files are bounded (1.5 MB of base64url) and checked to the exact
length. Key generation takes about 2 s in WebAssembly and about 9.5 MB of module memory; encapsulation 6 ms,
decapsulation 0.25 s ([bench](../evidence/pq-zoo-bench-2026-12-04.json)). The command line's `export-sealed` reads
secret key files up to 64 KB (`src/cli/sealedFiles.ts`): switching the suite on for the CLI needs that bound raised.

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

### Enabling an experimental primitive: an independent review first

The rule (10 December 2026, [`src/config/experimentalGate.ts`](../../src/config/experimentalGate.ts)): no experimental,
pre-standard or prototype primitive (every family above that is off, FrodoKEM, HQC v5.1, Falcon round 3, threshold
ML-DSA, the FHE and MPC-TLS prototypes) is enabled, or put on the money path, before a person other than its author has
reviewed that step and the review is on record in [`experimental-reviews.json`](experimental-reviews.json): who wrote
it, who reviewed it (a named person, not an AI or a bot), when, what was reviewed, and the review itself committed in
the repository. The two steps it covers are the only ways to enable one, since the switch's overrides only narrow:
listing it in `CRYPTO_ALLOW_LIST`, and importing its code from the money path's core (`src/policy`, `src/executors`,
`src/payouts`, `src/passkey`, `src/lib/terms.ts`, `cloud/src/engine`). The terms hash, the passkey's algorithm and the
challenge's version take no experimental scheme at all, reviewed or not. `test/experimental-gate.test.ts` holds it on
every CI run: either step without its review fails the build. The core already reaches five experimental files through
the sealed-backup and anchor-seal suites while the switch keeps them off (`REACHED_WHILE_OFF`); that list only shrinks.
The FHE and MPC-TLS prototypes were listed before the rule, each behind its own opt-in that is off by default; putting
either on the money path needs the review too. No review is on record today, so nothing experimental is enabled.

## Readiness report

`npm run pq:report` (`src/crypto/pqReadiness.ts`, `src/cli/pqReport.ts`) lists every use of cryptography Purser has in
one place, read from the [CBOM](cbom.cdx.json), Purser OS's [CBOM](os-cbom.json) and the committed configuration (each
SSH file, checked line by line; the appliance's Rosenpass tunnel; the Workstation's ML-KEM pre-shared key and crypto
policy; Firefox; the runner's TLS groups), as post-quantum, hybrid, symmetric (nothing Shor's algorithm breaks) or
classical only. Each classical-only use carries its reason and its plan. The record is
[`docs/evidence/pq-readiness.json`](../evidence/pq-readiness.json), with a summary in
[`pq-readiness.md`](../evidence/pq-readiness.md). The report refuses to be written, and `test/pq-readiness-report.test.ts`
fails, when a new classical-only use has no listed reason, when a configuration falls back to a classical exchange, when
a status line is one it does not understand, or when a reason is left for a use that is gone. After `npm run cbom` or
`npm run os:cbom` changes a status, run it again.

## Transition plan

*4 December 2026, re-read the same day after the key-rotation, security-key, notary-link and steward changes: each
row says its status as the code and the records show it; nothing is claimed before it is merged.*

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
| Passkey approvals (WebAuthn: payments, four eyes, enrolment) | ES256 (ECDSA P-256); an ML-DSA leg beside it where a company bound one | ML-DSA passkeys (COSE -48/-49/-50, RFC 9964) | Verifying ML-DSA passkeys: **done** (4 Dec 2026; `test/passkey-pq.test.ts`). The ML-DSA leg beside the hardware passkey: **done** (4 Dec 2026, [pq-passkey.md](pq-passkey.md)). Authenticators that make them: **waiting on platform** | Purser (verifier); Apple, Google, Microsoft, security-key makers (authenticators) |
| A hardware security key as the post-quantum leg | None | An attested ML-DSA security key, checked against the FIDO Metadata Service | Code: **done** (4 Dec 2026), ready for when keys ship. Keys: **waiting on platform** (Yubico's is a beta, "not production use"; [above](#hardware-security-keys-a-post-quantum-leg-kind)) | Purser (verifier); security-key makers |
| TLS into `kit11` and `purser-try` | X25519MLKEM768 when the client offers it; certificates ECDSA/RSA (leaf ECDSA P-256 signed with ecdsa-with-SHA384, measured 4 Dec 2026) | Hybrid key exchange; post-quantum certificates: Merkle Tree Certificates ([pq-certificates.md](pq-certificates.md)) | Key exchange **done** (measured 30 Nov 2026, nightly). Certificates: **waiting on platform** (Chrome's public MTC bootstrapping targeted for Q1 2027, its Quantum-resistant Root Store for Q3 2027; Cloudflare's MTC CA targeted for early 2027). The record says classical (`auth`) until then | Cloudflare (edge, CA), Chrome; Purser measures it |
| Appliance images and Purser Key firmware | SLH-DSA-SHA2-192s over the image's `SHA256SUMS` | SLH-DSA **and** HSS/LMS (SP 800-208), both required | Code **done** (4 Dec 2026: `src/crypto/lms/`, `scripts/lms-sign.ts`, `install.sh`); **waiting on the owner's HSS key** (offline ceremony, [KEYS.md](../../appliance/KEYS.md)); on the appliance itself, **waiting on platform** (Fedora's OpenSSL without LMS); on the Purser Key, the device does not exist yet | Purser (owner's key); Fedora (OpenSSL build) |
| A third, non-module-lattice family on the seal and releases | none | FN-DSA-512 (FIPS 206) beside the existing legs | Slots, refusals and tests **done**, family **off**: **waiting on the standard** (FIPS 206 not published, 4 Dec 2026). Meanwhile Falcon-512 round 3 is **implemented, pre-standard, off** ([above](#pre-standard-families-falcon-512-round-3-and-hqc-v51)) | NIST; then Purser |
| A second KEM family for 10-year archives | X-Wing (ML-KEM-768 + X25519) | X-Wing **and** HQC-256 | Slot **done**, standard family **off**: **waiting on the standard** (FIPS 207 not published). Meanwhile X-Wing **and** HQC-5 v5.1 is **implemented, pre-standard, off** ([above](#pre-standard-families-falcon-512-round-3-and-hqc-v51)) | NIST; then Purser |
| TLS out of the runner (Airwallex, Alta, Anthropic, Rekor) | X25519MLKEM768 offered first (`src/lib/pqTls.ts`) | X25519MLKEM768 offered by our side | **Done** (4 Dec 2026): all 7 partner hosts accepted it ([measured](#outbound-the-runner-to-partners)) | Purser (client); partners (servers) |
| TLS out of the Workers (`fetch()` subrequests) | Cloudflare's client | X25519MLKEM768 | **Not measured** (no deployed Worker reports `kex=`; the steward's `hndl-exposure:partner-api-workers`) | Cloudflare; Purser measures it |
| Requests to the approval notaries and their answers | TLS (and WireGuard for N2), each as negotiated | End to end: X-Wing HPKE, Ed25519 + ML-DSA-65 inside | Code: **done** (4 Dec 2026, [above](#the-link-to-the-approval-notaries)). On N1 and N2: **waiting on the owner** (link keys pinned both ways) | Purser |
| Rotation of the money path's keys (CFO's ML-DSA leg, notary keys, checkpoint keys, BYOK data keys) | By hand, per key ([key-management.md](key-management.md#rotation)) | Scheduled and on demand, introduced by the old key, logged, witnessed (ML-DSA-44), never a step down | Engine, log and witnesses: **done** (4 Dec 2026). Wired for the CFO's leg; the checkpointer's signer, the notaries' pinned keys and BYOK: **not started** (hooks only). No schedule runs it yet: **not started** ([key-rotation.md](key-rotation.md#what-it-does-not-do-yet)) | Purser |
| Release files (`SHA256SUMS`) | SSH tag signature; Sigstore attestations and SLSA provenance (ECDSA P-256) | SLH-DSA-SHA2-192s (FIPS 205) beside them | Ready in the workflow (4 Dec 2026); no release signed yet: **waiting on the maintainer's key** (`docs/security/pq-release-key.pub` is absent: the steward's `release-key-absent`, medium). Tag and Sigstore signatures: **waiting on platform** | Purser (maintainer's key); OpenSSH, Sigstore, GitHub |
| Agent identity keys, agents' signed requests, key rotations | Ed25519 + ML-DSA-65 (suite `purser.agent-id/ed25519+ml-dsa-65/v1`; ML-DSA-87 its own suite), both must verify; each half its own secret; one context per message type | Hybrid Ed25519 + ML-DSA | **Done** (4 Dec 2026; [agent-identity.md](agent-identity.md#hybrid-keys-ed25519--ml-dsa)). Agents made before keep Ed25519 alone, labelled classical only, until their next rotation; an Ed25519-only proof from a hybrid agent is refused (downgrade); a company can require hybrid agents | Purser |
| Agents' signed offers (`/try/negotiate`) | Ed25519 + ML-DSA-65 under the offer context, both must verify; the filing requires hybrid keys of its company | Hybrid Ed25519 + ML-DSA | **Done** (4 Dec 2026; negotiations before carry Ed25519 alone) | Purser |
| Transparency statements in Sigstore's Rekor | ECDSA P-256 (hashedrekord, as Rekor takes it), plus beside the entry an SLH-DSA-SHA2-192s co-signature by the anchor seal's hash-based key (`purser.transparency-statement/v1`) and a hybrid Ed25519 + ML-DSA-87 co-signature by the owner's hybrid transparency key | Hybrid and hash-based co-signatures: the record lives as long as the log | Code **done** (4 Dec 2026; `npm run transparency -- verify` reports each entry as post-quantum verified or NOT; [hybrid key](#transparency-the-hybrid-key)). The entry logged on 26 Nov 2026 carries neither yet: **waiting on the owner's keys** (`npm run go-live:keys`, then `cosign-hybrid`; or `pq-public` and `cosign`). Rekor's own SET and checkpoints: **waiting on partner** | Purser (co-signatures); Sigstore (the log's signatures) |
| Visa TAP message signatures (card actions) | Ed25519, as Visa's format fixes it | What Visa's format adopts | **Waiting on partner** (the Crypto Steward's waiting list) | Visa |
| HTTP message signatures to merchants (RFC 9421, over TAP's headers) | Ed25519 | A post-quantum algorithm in the HTTP Signature Algorithms registry | **Waiting on partner** (the Crypto Steward's waiting list) | IETF, merchants' verifiers |
| The A2A Agent Card's signature | Ed25519 (EdDSA JWS), as A2A 0.3 fixes it | ML-DSA in JWS, when A2A verifiers accept it | **Waiting on partner** (the Crypto Steward's waiting list) | The A2A project, JOSE (IETF) |
| Sealed data at rest, webhook HMACs, key derivation | AES-256-GCM, HMAC-SHA-256, HKDF-SHA-256 | Kept: 256-bit symmetric keys | **Done**: nothing to migrate | Purser |
| Hash chain, terms hash, file hashes | SHA-256, SHA-384, SHA-512, Keccak-256 | Kept | **Done**: nothing to migrate | Purser |
| Web Push to the CFO's phone | ECDH P-256 + AES-128-GCM (RFC 8291), VAPID ES256; the payload holds only that something waits and an opaque reference, and the terms are fetched over our hybrid TLS (since 4 Dec 2026, [Web Push](#web-push)) | A post-quantum Web Push standard | What a push carries: **done**. The encryption: **waiting on platform** (IETF, browsers' push services) | Browser vendors |
| The ICC exchange (Visa Intelligent Commerce Connect) | The service's RSA-OAEP JWE, inside TLS 1.3 offering X25519MLKEM768 alone (`icc-mle` on the switch) | A post-quantum key transport in the service's MLE | The channel: **done** (4 Dec 2026, [above](#the-icc-exchange-rsa-oaep-inside-hybrid-tls)); the host's support **not measured**. The JWE's RSA: **waiting on partner** | Purser (channel); Visa (MLE format) |
| Apple App Attest (the app-enclave leg's proof of a genuine app) | ECDSA P-256 key, P-384 chain (Apple's) | Apple's post-quantum attestation | **Waiting on platform**. The leg never rests on it alone: the ML-DSA key is pinned at binding, the passkey is still required, and the execution guard checks only the ML-DSA signature ([app-enclave.md](app-enclave.md#app-attest-is-classical-and-what-does-not-rest-on-it)) | Apple |
| Sign-in, partners' tokens and certificates | RSA and ECDSA P-256 (Google and OIDC ID tokens, eIDAS and time-stamp certificates, Apple Wallet passes) | The issuers' post-quantum algorithms | **Waiting on partner** | Google and OIDC providers, trust service providers, Apple |
| On-chain mandates and x402 payments (testnet) | ECDSA secp256k1 | Post-quantum accounts on the chain | **Waiting on platform** | The chain (every EVM chain shares this) |
| Four eyes on chain (the smart account owners' signatures) | ECDSA secp256k1 (ERC-7913 signers over the EIP-712 Execute digest); its nonce lane is a random number, not a signature | Post-quantum ERC-7913 signers on the smart account | **Waiting on platform** (the Crypto Steward's waiting list) | Alta (formerly Metal), the chain |

### Per algorithm: the dates (X-PLAN-030)

Each classical public-key algorithm in the [CBOM](cbom.cdx.json), with the date by which Purser's own uses of it are
hybrid or gone, and the outer bounds it is held to: NIST IR 8547 (deprecated after 2030, disallowed after 2035) and
the NSA's CNSA 2.0 (software and firmware signing post-quantum only by 2030; most other uses by 2033). A date for a
use that waits on a partner or a platform is the date we raise it again, not one we control.
`test/pq-dates.test.ts` fails when an algorithm in the CBOM has no row here.

| Algorithm | Purser's own uses by | Uses waiting on others | Outer bound |
|---|---|---|---|
| Ed25519 | 2026-12-04: hybrid with ML-DSA-65 (audit, intents, agents, offers, the proof bundle) | Visa TAP, RFC 9421 signatures, the A2A Agent Card: raised again 2027-06-30 | 2035-12-31 |
| ECDSA P-256 | 2030-12-31: an ML-DSA leg beside every passkey approval, as authenticators ship it | Web Push (VAPID), Sigstore, Apple App Attest, CA certificates: raised again 2027-06-30 | 2035-12-31 |
| ECDSA P-384 | none of our own | Apple's attestation chain, issuers' certificates: raised again 2027-06-30 | 2035-12-31 |
| ECDSA secp256k1 | none of our own beyond testnet mandates | EVM chains (accounts, x402): raised again 2027-06-30 | 2035-12-31 |
| ECDH P-256 | none of our own | Web Push payload encryption (RFC 8291): raised again 2027-06-30 | 2035-12-31 |
| RSA | none of our own | Partners' ID tokens and certificates: raised again 2027-06-30 | 2035-12-31 |
| RSA-OAEP | none of our own | The ICC exchange's JWE (inside hybrid TLS): raised again 2027-06-30 | 2035-12-31 |
| RSASSA-PSS (RSA-2048+, SHA-256) | none of our own | Microsoft Entra's certificate credentials: the five-minute PS256 client assertion of a read-only sign-in (`cloud/src/oidc.ts`): raised again 2027-06-30 | 2035-12-31 |
| RSASSA-PSS (RSA-4096, SHA-384) | none of our own | AMD SEV-SNP attestation chains (`src/attest/sevSnp.ts`): raised again 2027-06-30 | 2035-12-31 |
| FROST(Ed25519, SHA-512) | 2030-12-31: an ML-DSA threshold leg beside it (`src/crypto/threshold/mlDsa.ts`) | none | 2035-12-31 |
| VOPRF(ristretto255, SHA-512) | 2030-12-31: a post-quantum OPRF once one is standardised; the fraud-intel exchange it blinds holds no money | none | 2035-12-31 |
| X-Wing (ML-KEM-768 + X25519) | 2026-12-04: already hybrid; X25519 stays only inside it | none | kept as a hybrid |

### Publications watched (X-PLAN-031)

Library advisories come in through OSV and the Crypto Steward. Standards and agency guidance are recorded here, each with
the algorithms it moves; the rows are re-read with each release and dated when read.

| Publication | What it moves | Last read |
|---|---|---|
| NIST IR 8547 (final, 27 Oct 2026) | ECDSA, EdDSA, RSA, ECDH, finite-field DH: deprecated after 2030, disallowed after 2035 (`src/crypto/steward/policy.ts`) | 2026-12-11 |
| FIPS 203, 204, 205 (Aug 2024) | ML-KEM, ML-DSA, SLH-DSA: the algorithms we move to | 2026-12-11 |
| FIPS 206 (FN-DSA), FIPS 207 (HQC) | FN-DSA-512 and HQC-256 slots, off until final | 2026-12-11 |
| NIST SP 800-208 | HSS/LMS beside SLH-DSA on images and firmware | 2026-12-11 |
| NSA CNSA 2.0 | Signing of software and firmware post-quantum only by 2030; other uses by 2033 | 2026-12-11 |
| ONCD, NSA and CISA joint statement (2 Dec 2026); EO 14412; OMB M-26-15 | Move expeditiously; federal key establishment by 31 Dec 2030, signatures by 31 Dec 2031 | 2026-12-11 |
| Chrome's distrust of P-256 certificate chains (from 15 Mar 2027) | ECDSA P-256 in CA certificates (`p256DistrustFrom`) | 2026-12-11 |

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
(once, on first use, not at import: a Worker may not draw random values in its global scope). After that, every draw
is tested as it is made, in the spirit of NIST SP 800-90B's continuous health tests (not a conformance claim: those test
an entropy source's raw samples, this checks the OS DRBG's output): a block equal to the previous block of the same size
(from 4 bytes), or a block of 16 bytes or more that is all zero or one byte repeated, is refused and never issued. One
comparison of at most 64 bytes per draw.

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
  refuses a zero, repeating or replaying source, and that a source that sticks after its first draw is refused on the
  second.

## Crypto Steward

An agent that watches Purser's cryptography and proposes changes. It never holds, sees or generates a key, and never
changes anything itself: a person approves each proposal through the step it names. `npm run crypto-steward`
(`src/crypto/steward/`, `src/cli/cryptoSteward.ts`) prints the report, offline.

**What it watches**, from facts the repository holds (no secret, no network):

- every asset in the [CBOM](cbom.cdx.json), its algorithm, strength and quantum category;
- a pinned, versioned policy (`src/crypto/steward/policy.ts`, `purser.crypto-policy/v4` since 4 December 2026). Its
  dates come from [NIST IR 8547, final](https://csrc.nist.gov/pubs/ir/8547/final) (27 October 2026), Tables 2 and 4:
  every quantum-vulnerable signature and key-establishment algorithm at or above 112 bits is deprecated after 2030
  and disallowed after 2035, whatever its strength. Policy v3 pinned the November 2024 draft, under which only
  112-bit algorithms were deprecated after 2030. So under v4, 128-bit ECDSA, EdDSA and ECDH P-256 also become
  deprecated (high) from 1 January 2031 (`test/crypto-steward.test.ts`). Its targets are FIPS 203 (ML-KEM), 204
  (ML-DSA; ML-DSA-87 for what must last, after CIRG statement 1) and 205 (SLH-DSA). It also holds minimum sizes and
  each key's crypto-period from [key-management.md](key-management.md);
- key ages from public metadata only: the transparency key's id and its first Rekor entry, and when given a checkpoint
  chain file (`--checkpoints`), a saved `GET /v1/audit/checkpoint-keys` answer (`--checkpoint-keys`) or the runner's
  ledger opened read-only for the agent identity keys' ids and dates (`--ledger`); a public key's bytes are not kept;
- the recorded TLS measurements (`docs/evidence/**/pq-tls*.jsonl`, [above](#tls-key-exchange)) for our two hosts and
  the partners' API hosts (Airwallex, Anthropic, Alta, Rekor);
- the versions of `@noble/post-quantum` and the other crypto libraries in `package-lock.json`, against an OSV-Scanner
  output when one is given (`--osv`) and the [VEX statements](vex/README.md); no OSV database is in the repository, so without
  the scanner's output their advisories are reported as **unknown**, never as none.

**What it finds** (policy v3 since 4 December 2026, the readiness rules last): a classical asset and its target (`classical-asset`), a size below the minimum (`below-minimum`), a
long-lived key that signs with a classical algorithm alone (`classical-key`), a key over or near its crypto-period
(`key-over-age`) or whose age it was not given (`key-age-unknown`), a host without ML-KEM (`tls-no-mlkem`) or never or
not recently measured (`tls-unmeasured`), a library advisory, unknown advisories, or a loose pin; and an algorithm the
CBOM marks experimental (`experimental-asset`: FrodoKEM since 4 December 2026), info while the kill switch keeps it
off, medium once it is listed, and not counted in the post-quantum coverage while off; and, in v3: a long-lived secret or record left on classical
signatures only (`classical-long-lived`), a rotated key past its rotation policy, an old key still overlapping after its
window, or a new key no witness cosigned (`rotation-over-age`, `rotation-overlap-ended`, `rotation-unwitnessed`, read
from the ledger's `rotation_keys` with `--ledger`; without it, `rotation-age-unknown`), the release's SLH-DSA key absent
or malformed (`release-key-absent`), and harvest-now-decrypt-later exposure per data class (`hndl-exposure`, with the
per-class table in the report). Each finding has a
severity, its evidence and a proposed action, and the same facts on the same day give the same report, byte for byte:
`npm run crypto-steward -- --record` writes [`docs/evidence/crypto-steward.json`](../evidence/crypto-steward.json), and
`test/crypto-steward.test.ts` fails when it is not what its own day gives (re-record it when the CBOM or the TLS
evidence changes). The first one, 4 December 2026: 15 findings, 0 critical, 0 high, 7 medium, 5 low, 3 info. Under v3,
the same day: 21 findings, 0 critical, 0 high, 5 medium, 12 low, 4 info. Under v4 (final IR 8547), with the hybrid ICC
channel, the opaque Web Push and the hybrid transparency code, the same day gives 25 findings: 0 critical, 0 high,
5 medium, 11 low, 9 info. The ICC exchange's harvest-now-decrypt-later finding is gone. The five medium ones stay:
the two outside formats, which are now wrapped or emptied, though their algorithms remain classical; the transparency
key, until the owner's hybrid key co-signs its entry; the Workers; and the release key. Since the own-channels change (4 December 2026, same day and policy), the Steward also reads `OWN_CHANNELS` in its
policy: the channels where Purser runs both ends, each `pq-hybrid` or `classical`. Four are post-quantum: the notary
dial-out, the notary link, admin SSH's key exchange and release tags. The runner's sync with Purser Cloud joined them the same day, once
Purser Cloud verified the request proof; a channel left classical would be a medium finding (`own-channel-classical-auth`). SSH's and
git's own signatures move to `waiting_on_outside` (OpenSSH, git). That day's report: 27 findings, 0 critical, 0 high,
5 medium, 11 low, 11 info, as before the change: no own channel is left on classical authentication alone, and the two
signatures that stay classical are named as waiting on OpenSSH and git. Under v3, the medium ones were ECDH P-256 (Web Push),
RSA-OAEP (the ICC exchange), the transparency key (ECDSA P-256 alone), the Workers' subrequests to partners (not
measured), and the release key (absent). Rules: `test/crypto-steward-pq-readiness.test.ts`. The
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

## Assurance: official vectors and a second implementation

*4 December 2026. Self-contained; the details, sources and limits are in [pq-assurance.md](pq-assurance.md).*

The library is not independently audited, so Purser checks it itself, and does not let it decide alone where it does
not have to:

- **Official vectors.** 678 cases selected from NIST's ACVP vectors (FIPS 203 ML-KEM, FIPS 204 ML-DSA, FIPS 205 SLH-DSA; usnistgov/ACVP-Server
  at `c719d09b`) and C2SP Wycheproof's ML-DSA vectors (at `c0cfeee0`), committed with the source URL, commit and
  SHA-256 of every file (`test/fixtures/pq-vectors/provenance.json`, `npm run pq:vectors`); the library gives each one
  exactly, in CI. Every case of the full files passes too (3,001 of 3,001, 4 Dec 2026:
  [the run's log](../runs/2026-12-04-pq-vectors-full.log); ML-KEM's 240 of 240, 11 Dec 2026:
  [its log](../runs/2026-12-11-ml-kem-vectors-full.log)); the cases of a HashML-DSA or HashSLH-DSA prehash weaker
  than the parameter set expect the library's refusal, and get it (Purser never uses a prehash variant).
- **A second implementation.** Property-based differential tests against OpenSSL 3.5 through `node:crypto`: one signs,
  the other verifies, both refuse every mutation (`test/pq-differential.test.ts`).
- **Dual verification.** An ML-DSA signature counts only when both the library and the platform's own ML-DSA accept it,
  and a disagreement is refused and raised as an integrity alarm (`src/crypto/pqVerify.ts`): today the runner's
  post-quantum passkey checks (the execution guard's), every ML-DSA check on Node 24, and Purser Cloud's passkey checks
  on a workerd of December 2026 or later. Where the platform cannot be the second opinion (a context string on Node 22
  or in a Worker, an older workerd), the library checks alone, as before, and says so.
- **Robustness.** Hint encodings FIPS 204 forbids, malformed keys and signatures, contexts over 255 bytes: never
  accepted, and Purser's verifiers never throw (`test/pq-robustness.test.ts`). A timing check of ML-DSA-65 signing and
  benchmarks against OpenSSL are opt-in records, not claims (`npm run pq:timing`, `npm run pq:bench`).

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
npx vitest run test/key-rotation.test.ts test/pq-leg-rotation.test.ts   # rotation: witnessed, overlapping, never a step down
npx vitest run test/pq-security-key-leg.test.ts                         # a security key's attestation against the MDS snapshot
npx vitest run test/notary-link.test.ts                                 # the notary link: tamper, replay, wrong recipient, switch off
npx vitest run test/crypto-steward-pq-readiness.test.ts                 # the steward's v3 readiness rules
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
| ML-DSA-87 (since 4 Dec, the default) or ML-DSA-65 | module lattice | a cryptanalytic advance on module lattices | FIPS 204; category 5 or 3 |
| SLH-DSA-SHA2-192s | stateless hash-based | a break of SHA-2 itself | FIPS 205; category 3 |

- **All legs or nothing.** A seal names a versioned suite and verifies only when **every
  leg of its suite** verifies under the key the verifier pins. The suites are:
  - `purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1`: the default since 4 December, when an ML-DSA-87 seed is
    set ([why](#ml-dsa-87-where-it-is-the-default-re-measured-4-december-2026));
  - `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1`: used when only an ML-DSA-65 seed is set. Seals made
    before 4 December carry it, and they still verify;
  - `purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1`: used where no ML-DSA seed is set.

  ML-DSA-65 and ML-DSA-87 are one family. A verifier that pins both levels accepts a seal at either level, and refuses
  a suite with no lattice leg at all (`downgrade`). Refused, each with its reason and each tested in
  `test/anchor-root-seal.test.ts`: one byte of the root changed (`root_mismatch`, or `bad_signature` when the record is
  changed to match), a missing leg (`missing_leg`), a leg under another key (`untrusted_key`), another context
  (`wrong_context`, or `bad_signature` for a leg signed under one), an unknown or newer suite (`unknown_suite`), a
  malformed record or leg (`malformed`, parsed with zod first), and a downgrade: a record that claims the full suite
  but carries fewer legs (`missing_leg`), or one relabelled to the smaller suite (`downgrade` when the verifier pins an
  ML-DSA-65 key; `bad_signature` otherwise, because the suite and every leg's key id are inside what each leg signs).
- **Its own keys and context.** A seed per leg, each from its own environment variable (`PURSER_SEAL_ED25519_SEED`,
  `PURSER_SEAL_ML_DSA_87_SEED`, `PURSER_SEAL_ML_DSA_65_SEED`, `PURSER_SEAL_SLH_DSA_SEED`), none derived from another or from the checkpoints' key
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
- **A pre-standard fourth leg, off.** The suite
  `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1` adds Falcon-512 **round 3** beside the
  three legs ([pre-standard families](#pre-standard-families-falcon-512-round-3-and-hqc-v51)). Implemented and held to
  the round 3 known answers, but not in `ANCHOR_SEAL_ALLOWED_SUITES`, so a seal under it is refused (`suite_disabled`)
  until a reviewed change lists it. Its key is a whole Falcon secret key from `PURSER_SEAL_FALCON_512_ROUND3_KEY`
  (base64url), used only when that suite is listed; the Falcon leg's signature is 42 to 752 bytes; a verifier that pins
  a Falcon key refuses any seal without that leg (`downgrade`). Tested in `test/falcon.test.ts`.
- **Four more legs, experimental and off.** Each suite adds one more family beside the three legs:
  `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1`,
  `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1` (multivariate),
  `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1` (isogeny) and
  `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1` (VOLE-in-the-head over AES), each leg's
  key from its own 48-byte seed (`PURSER_SEAL_MAYO_1_R3_SEED`, `PURSER_SEAL_UOV_IS_PKC_SKC_R3_SEED`,
  `PURSER_SEAL_SQISIGN_P324_3_R3_SEED`, `PURSER_SEAL_FAEST_128S_R3_SEED`). None is in `ANCHOR_SEAL_ALLOWED_SUITES`, so a
  seal under one is refused (`suite_disabled`) and a sealer holding such a key still seals under the full suite; a
  verifier that pins such a key refuses every seal without its leg (`downgrade`). Their legs take no FIPS context
  string: the message itself begins with the context and a zero byte. Tested in `test/pq-zoo.test.ts`
  ([the experimental families](#the-experimental-families-every-remaining-family-as-an-extra-leg)).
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

**A hash-based proof, too.** The per-payment STARK ([stark-proofs.md](stark-proofs.md)) is the same family for another
job: not a signature over a record but a public proof that a payment met its company's committed policy, sound on
SHA3-256 (its commitments and Fiat–Shamir) and Rescue-Prime (its in-proof hash), with no lattice or curve under it.
It is an attestation beside the evidence above, never a control on the money path.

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
and `v0` for approvals made before 1 December 2026) and `tls-group` (`X25519MLKEM768`, what the PQ TLS check counts);
since the same day also `pq-encryption-suite` (sealed exports and backups, [pq-encryption.md](pq-encryption.md)) and
`psi-suite` (shared fraud intelligence: an RFC 9497 VOPRF over ristretto255, **classical**, carried in X-Wing HPKE;
[fraud-intel.md](fraud-intel.md)); and `fhe-scheme`, the FHE prototype's one parameter set, listed so the switch can
take it out but off by default all the same ([fhe.md](fhe.md)); and `mpc-tls-proof`, the MPC-TLS prototype's bank
receipts (TLSNotary, TLS 1.2 ECDHE P-256 and an ECDSA P-256 notary: **classical**), also off by default
([mpc-tls.md](mpc-tls.md)); and `notary-link`
(`purser.notary-link/x-wing+ed25519+ml-dsa-65/v1`, [the notary link](#the-link-to-the-approval-notaries)); and
`artifact-signature` (`hss-lms-sha256` on; `fn-dsa-512` known and unavailable; `falcon-512-round3` pre-standard and off;
`mayo-1-r3`, `uov-Is-pkc-skc-r3`, `sqisign-p324-3-r3` and `faest-128s-r3` known, implemented, experimental and off, as
are their four anchor-seal suites and the Classic McEliece archive suite:
[the experimental families](#the-experimental-families-every-remaining-family-as-an-extra-leg)); and, since
5 December 2026 (ASVS V6.2.4), `session-mac` (Purser Cloud's session and access tokens, HMAC-SHA256, named by their
`pcs.` and `pca.` prefixes: off, every such token is refused before it is checked) and `terms-hash` (`sha256`, the
`terms_sha256` every approval signs: off, no terms are hashed, so nothing is proposed, approved or paid).
Every verifier asks it and refuses, fail closed, with a reason naming the switch (`<kind>:<id> is disabled by the
crypto-agility switch`): the notary link, passkey enrolment and approval and the execution guard's re-check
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
- NIST IR 8547 (final), *Transition to Post-Quantum Cryptography Standards*, 27 October 2026, Tables 2 and 4 (what the Crypto Steward's policy v4 enforces): <https://csrc.nist.gov/pubs/ir/8547/final>, <https://doi.org/10.6028/NIST.IR.8547>
- NIST IR 8547 (initial public draft), *Transition to Post-Quantum Cryptography Standards*, November 2024 (superseded; policy v3 pinned it): <https://nvlpubs.nist.gov/nistpubs/ir/2024/NIST.IR.8547.ipd.pdf>
- NIST SP 800-208, *Recommendation for Stateful Hash-Based Signature Schemes*, October 2020: <https://csrc.nist.gov/pubs/sp/800/208/final>
- NIST SP 800-38D, *Galois/Counter Mode (GCM) and GMAC*: <https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf>
- NSA, *Quantum Key Distribution (QKD) and Quantum Cryptography (QC)*: <https://www.nsa.gov/Cybersecurity/Quantum-Key-Distribution-QKD-and-Quantum-Cryptography-QC/>

```
npx vitest run test/anchor-root-seal.test.ts test/quantum-margin.test.ts
npm run anchor:seal -- verify <record.json> <seal.json> --trust <trust.json>
```
