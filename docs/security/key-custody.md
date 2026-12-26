<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Key custody

**Where Purser's long-lived signing keys live while they sign: whole on one machine today; split across a quorum, or inside a KMS or an HSM, when real money flows.**

[![RFC 9591 test vectors: matched byte for byte](https://img.shields.io/badge/RFC_9591_E.1-matched_byte_for_byte-007f78?style=flat-square&labelColor=0b1c2c)](#threshold-signing-frost)&nbsp;[![Threshold ML-DSA: not standardized](https://img.shields.io/badge/threshold_ML--DSA-not_standardized-46596a?style=flat-square&labelColor=0b1c2c)](#the-post-quantum-half)&nbsp;[![Not wired in: offline tools and an adapter](https://img.shields.io/badge/status-not_wired_in-007f78?style=flat-square&labelColor=0b1c2c)](#integration-note)

[Today and when real money flows](#today-and-when-real-money-flows) · [Threshold signing (FROST)](#threshold-signing-frost) · [The post-quantum half](#the-post-quantum-half) · [One interface, five custodians](#one-interface-five-custodians) · [Integration note](#integration-note) · [Residual risks](#residual-risks) · [Check it](#check-it)

</div>

Purser signs two kinds of record meant to be checked for years: the audit checkpoints and the signed manifests of the
audit pack and the compliance evidence, each hybrid Ed25519 + ML-DSA-65 ([post-quantum.md](post-quantum.md)). The
runner's key is a PKCS#8 file (`PURSER_CHECKPOINT_KEY_FILE`); Purser Cloud's per-company keys are derived from one
Worker secret (`PURSER_CLOUD_CHECKPOINT_KEY`), the ML-DSA-65 key from each Ed25519 seed (`src/audit/pq.ts`). On the
runner the ML-DSA key is a secret of its own for every key made since 25 December 2026 (`src/audit/pqSeed.ts`): two
files, to be kept in two places, and one of them signs nothing that verifies. Since 4 December 2026 the backups of those roots are split 2 of 3 with Shamir's Secret Sharing
([key-management.md](key-management.md#splitting-the-root-keys)), but each key is still **whole wherever it signs**.
This page is what removes that: threshold signing for the classical key, a KMS or an HSM for the post-quantum one, and
one interface that every custodian sits behind. Test money only; none of it is wired into the signing path yet
([Integration note](#integration-note)).

## Today and when real money flows

| | Today (test money) | When real money flows |
|---|---|---|
| Runner's checkpoint key (Ed25519) | One PEM file, mode 0600, read by the runner; backup split 2 of 3 (`npm run key-split`) | A FROST 2-of-3 quorum (`npm run frost`): the key never exists whole after the dealer; or an Ed25519 key in AWS KMS (`ECC_NIST_EDWARDS25519`) or an HSM |
| Its ML-DSA half | A second file, mode 0600, made from its own random bytes (`PURSER_CHECKPOINT_PQ_KEY_FILE`, since 25 Dec 2026); for a key made before, derived from the Ed25519 seed (HKDF-SHA-256) until its next rotation | Its own key, generated in AWS KMS (`ML_DSA_65`, FIPS 140-3 Level 3 HSMs), Cloud KMS (`PQ_SIGN_ML_DSA_65_EXTERNAL_MU`, software protection level) or a PKCS#11 v3.2 HSM (`CKM_ML_DSA`): no standardized threshold ML-DSA exists ([below](#the-post-quantum-half)) |
| Purser Cloud's per-company keys | Derived in the Worker from one secret | A KMS key per company, or per tier of company, behind the same `Signer` ([below](#one-interface-five-custodians)) |
| Who can sign | Whoever reads the file or the Worker secret | t custodians together (FROST), and whoever the KMS key policy lets call Sign, with every call logged by the KMS |

An attacker against the hybrid record must then forge both halves: corrupt t custodians (or break Ed25519) **and** get
the KMS to sign (or break ML-DSA-65).

## Threshold signing (FROST)

**What it is.** FROST(Ed25519, SHA-512), [RFC 9591](https://www.rfc-editor.org/rfc/rfc9591) (June 2024): the group
key s is Shamir-shared among n participants; any t of them sign in two rounds, and a coordinator, trusted with nothing
secret, adds their shares into (R, z): an ordinary RFC 8032 Ed25519 signature under the group key. Every Ed25519
verifier accepts it unchanged: `test/frost.test.ts` checks every signature with `@noble/curves`' `ed25519.verify` and
with `node:crypto`'s `verify` (OpenSSL). Code: `src/crypto/frost/frost.ts` (the protocol), `src/crypto/frost/dkg.ts`
(key generation without a dealer), `src/crypto/frost/files.ts` (the ceremony's files, parsed with zod),
`src/cli/frost.ts` (`npm run frost`). The group arithmetic is `@noble/curves` 1.9.7's edwards25519, now a direct
dependency pinned exactly (it was already in the lockfile through viem).

**Matched byte for byte.** RFC 9591 Appendix E.1, FROST(Ed25519, SHA-512), copied into the test from the RFC's text:
the dealer's three participant shares from the group secret and the listed polynomial coefficient, the group public key,
both participants' hiding and binding nonces from the listed randomness, their four commitments, both binding factor
inputs and binding factors, both signature shares and the aggregate signature `36282629…87b3160b`. All match.

**Key generation.**

- *Trusted dealer* (RFC 9591 Appendix C, the default for Purser's 2 of 3): `npm run frost -- dealer --t 2 --n 3 --out <dir> --labels CFO,director,safe`. It writes the group file (public: the group key, each participant's public key, the Feldman VSS commitment) and one key-share file per custodian, reads them back, checks each share against the VSS commitment and makes a 2-of-3 self-test signature before it reports. With `--import <PEM key file>` it splits an **existing** Ed25519 key: the share polynomial's constant term is the key's secret scalar (SHA-512 of the seed, clamped, reduced mod L), so the group key **is** the key's public key and every pinned `key_id` and verifier stays as it is (`test/frost.test.ts`, `test/frost-cli.test.ts`). The dealer holds the whole key while it splits it: run it offline, then delete the source ([Residual risks](#residual-risks)).
- *Distributed key generation*: `dkgPart1/2/3` in `src/crypto/frost/dkg.ts`, the Pedersen DKG with Schnorr proofs of knowledge from the FROST paper (Komlo and Goldberg, SAC 2020), the challenge computed as ZF FROST's `frost-core` does. No one ever holds the key, not even at its birth. RFC 9591 does not specify a DKG, so this one is not standardized; it is in the library and its tests, not in the CLI.

**Signing ceremony with files** (each custodian on their own computer; the coordinator can be anyone):

```sh
npm run frost -- round1 --share <my key-share file> --message <file> --out <dir>      # each signer: nonce file (secret) + commitment (public)
npm run frost -- package --group <group file> --message <file> --out pkg.json <commitment> <commitment>   # coordinator
npm run frost -- round2 --share <my key-share file> --nonces <nonce file> --package pkg.json --out share.json   # each signer
npm run frost -- aggregate --group <group file> --package pkg.json --out sig.json <share> <share>   # coordinator
npm run frost -- verify --group <group file> --message <file> --signature sig.json
```

The rules of `npm run key-split`: secrets come from files, never the command line; a secret file others can read is
refused; every file is written mode 0600, never over an existing one and never inside a git working tree; nothing
secret is printed.

**Nonces.** A FROST nonce used twice, or for two messages, gives away the key share. So:

- round one binds the nonces to the message (they keep H4(msg)); round two refuses any other message (`message_mismatch`);
- the nonces are held as byte arrays and zeroed the moment they are used; a second use is refused (`nonce_reused`);
- `round2` checks the package first, then appends the commitment's id to the key share's spent-list (`<key-share file>.spent`) and destroys the nonce file (overwritten with zeros, then removed) **before** it computes the share; a copy of a nonce file restored later is refused by the spent-list (`test/frost-cli.test.ts`). A crash after that point loses the round (start again at round one), never reuses a nonce.

**Refusals, each tested** (`test/frost.test.ts`, `test/frost-cli.test.ts`):

- a forged signature share: aggregation checks every share against its signer's public key (RFC 9591 section 5.3, `verify_signature_share`) and refuses, naming the signer (`bad_share`, with the participant's identifier and label);
- fewer than t participants: refused by the signer, by the coordinator's package and by aggregation (`too_few_participants`, naming who has not signed);
- a commitment list that differs between participants: every share carries the digest of the package it signed (SHA-512 under its own prefix over the group key, H4(msg) and the encoded list, as section 7.6 asks a different prefix from H4's), so a coordinator who shows one list to some signers and another to others is caught, naming who saw the other one (`commitment_list_mismatch`); a list that is unsorted, repeats an identifier or leaves out the signer's own commitment is refused by the signer;
- an element that is the identity, of small order or not canonically encoded, and a scalar not below the group order (`bad_element`, `bad_scalar`), as section 6.1's DeserializeElement and DeserializeScalar require;
- in the DKG, a proof of knowledge that does not verify and a share that does not match its sender's commitment, naming the sender (`bad_proof`, `bad_share`).

## The post-quantum half

FROST is not post-quantum (RFC 9591 section 7: "Post-quantum security" is listed among what FROST does not aim to
achieve). The hybrid records' ML-DSA-65 half is what answers a quantum computer, and **there is no standardized
threshold ML-DSA**. NIST's [Multi-Party Threshold Cryptography project](https://csrc.nist.gov/projects/threshold-cryptography)
published [NIST IR 8214C, *NIST First Call for Multi-Party Threshold Schemes*](https://doi.org/10.6028/NIST.IR.8214C)
in January 2026 (read 4 Dec 2026): a call for submissions to "curate a public body of reference materials", not a
standard. Its Class N, category N1 (signing) names EdDSA, ECDSA, RSADSA, ML-DSA (FIPS 204), SLH-DSA (FIPS 205) and
stateful hash-based signatures. The project's [submission page](https://csrc.nist.gov/projects/threshold-cryptography/tcall-1)
lists the previews presented in 2026, threshold ML-DSA and other lattice schemes among them (several flagged as
patented), with full packages expected in March 2027. Purser does not invent a threshold ML-DSA, and nothing here
claims one. A research prototype of the best-documented published scheme (Celi et al., ePrint 2026/013: 2 of 3 parties
make one signature the standard ML-DSA verifier accepts) is in [threshold-mldsa.md](threshold-mldsa.md), off by default
and off the money path. The options, as they stand:

1. **ML-DSA-65 in a KMS or an HSM** (the recommendation). The key is generated inside and never leaves; custody is the
   service's access policy and its log of every Sign call. AWS KMS: `ML_DSA_44/65/87` key specs, signing algorithm
   `ML_DSA_SHAKE_256`, "FIPS 140-3 Security Level 3 validated hardware security modules"
   ([developer guide](https://docs.aws.amazon.com/kms/latest/developerguide/mldsa.html)). Google Cloud KMS:
   `PQ_SIGN_ML_DSA_44/65/87` and their `_EXTERNAL_MU` variants, software protection level only
   ([algorithms](https://docs.cloud.google.com/kms/docs/algorithms)), generally available since July 2026
   ([Google's announcement, 29 July 2026](https://cloud.google.com/blog/products/identity-security/future-proofing-data-integrity-quantum-safe-digital-signatures-in-cloud-kms)).
   An HSM through PKCS#11 v3.2 (`CKM_ML_DSA`, OASIS Standard, 3 June 2026). Paired with a FROST Ed25519 key, a forger
   needs t custodians and the KMS.
2. **k-of-n independent post-quantum signatures** (multi-signature, not threshold): n separate ML-DSA or SLH-DSA keys,
   one per custodian or HSM, and a verifier that requires k valid signatures under k distinct pinned keys. Standard
   primitives only; records grow by k signatures (3,309 bytes each for ML-DSA-65) and the verifiers' rule changes.
3. **SLH-DSA with split custody**: SLH-DSA (FIPS 205) rests on hash functions alone, the most conservative assumption,
   and Purser already uses it for release signatures ([post-quantum.md](post-quantum.md#release-signature-slh-dsa)). It
   has no threshold form either: "split custody" means its seed is Shamir-split for backup (`npm run key-split`) and
   it signs inside one HSM or KMS, or option 2 with SLH-DSA keys. Cloud KMS offers `PQ_SIGN_SLH_DSA_SHA2_128S`.
4. **Wait for NIST's process** and adopt a threshold ML-DSA or SLH-DSA once one is specified and analysed.

**Splitting the checkpoint key with `--import` does not by itself remove the whole seed** of a key made before 25
December 2026: its ML-DSA-65 half is derived from that seed (`src/audit/pq.ts`). To end whole-key custody, the ML-DSA-65 key must move too (option 1 or 2),
introduced by a key rotation the old key signs ([key-management.md](key-management.md#rotation)), after which the seed
is destroyed.

## One interface, five custodians

`src/crypto/signer/signer.ts` defines `Signer`: `sign(message, { context? }) → signature`, with its `algorithm`,
`keyId` (the provider's name for the key), `publicKey` (raw) and `fingerprint` (SHA-256 of the raw public key; its first
16 hex are Purser's `key_id`). Algorithms: Ed25519 (pure), ECDSA P-256 with SHA-256 (DER), ML-DSA-44/65/87 (pure, with
Purser's FIPS 204 context strings). Every provider is trusted to sign and for nothing else. `openSigner(provider,
expectation)` reads the provider's published public key once and refuses it unless it is the configured algorithm
(`algorithm_mismatch`), the configured key id (`key_id_mismatch`) and, when pinned, the expected public key
(`public_key_mismatch`); then every `sign()` refuses an answer for another algorithm or key id, and a signature that
does not verify **here**, with an independent verifier (node:crypto, `@noble/post-quantum`), under that published key
over the exact message and context (`bad_signature`). Each refusal is tested against each provider
(`test/signer.test.ts`).

| Provider | File | How it signs | Tested against |
|---|---|---|---|
| Local key file (today's behaviour) | `src/crypto/signer/local.ts` `localKeyProvider`, `localMlDsaProvider` | A PEM key file (mode 0600, refused otherwise) or a KeyObject; an ML-DSA secret key, deterministic, as `src/audit/pq.ts` signs | real keys made by the test |
| FROST quorum | `src/crypto/signer/local.ts` `frostQuorumProvider` | Coordinates t `FrostParticipantHandle`s (the custodians' devices; `inProcessParticipant` for tests and drills) and aggregates; a forged share is named | in-process participants |
| AWS KMS | `src/crypto/signer/awsKms.ts` | REST (JSON 1.1, `TrentService.GetPublicKey` / `TrentService.Sign`), requests signed with Signature Version 4 | `test/fakes/kms.ts` (recomputes each request's SigV4) |
| Google Cloud KMS | `src/crypto/signer/gcpKms.ts` | REST (`cryptoKeyVersions.getPublicKey`, `.asymmetricSign`), OAuth 2.0 bearer token, CRC32C integrity checks both ways | `test/fakes/kms.ts` |
| PKCS#11 HSM | `src/crypto/signer/pkcs11.ts` | Interface (`Pkcs11Session`) and adapter only | a fake token |

**AWS KMS** ([key specs](https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html),
[Sign](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html),
[GetPublicKey](https://docs.aws.amazon.com/kms/latest/APIReference/API_GetPublicKey.html), read 4 Dec 2026).
`ECC_NIST_EDWARDS25519` with `ED25519_SHA_512` is pure Ed25519 and requires `MessageType: RAW`, so a message of at most
4,096 bytes (KMS's limit; longer is refused here, `message_too_large`; `ED25519_PH_SHA_512` is HashEdDSA, another
signature, never used). `ECC_NIST_P256` with `ECDSA_SHA_256` is sent as `DIGEST` of a SHA-256 computed here (the same
signature for any length; DER, ANSI X9.62). `ML_DSA_44/65/87` with `ML_DSA_SHAKE_256` are sent as `EXTERNAL_MU`: the
64-byte message representative mu of FIPS 204 (Algorithm 7) computed here **with Purser's context string**, which AWS
documents gives "the same as the `RAW` ones" for the same message and key, while `RAW` alone signs with an empty
context ([offline verification](https://docs.aws.amazon.com/kms/latest/developerguide/offline-operations.html#mldsa-offline-verification)).
Requests are signed by [Signature Version 4](https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html):
`test/signer.test.ts` reproduces AWS's own published example signature, and the fake recomputes the signature of every
request and refuses a wrong one. Credentials come from the caller (an IAM role's temporary credentials: instance
profile, ECS task role, IRSA), with the session token signed; the key is configured by its ARN, since KMS answers with
the ARN and an alias would never match.

**Google Cloud KMS** ([asymmetricSign](https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/asymmetricSign),
[getPublicKey](https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/getPublicKey),
[algorithms](https://docs.cloud.google.com/kms/docs/algorithms), read 4 Dec 2026). `EC_SIGN_ED25519` (PureEdDSA over
raw `data`; software protection level only), `EC_SIGN_P256_SHA256` (`digest.sha256`), `PQ_SIGN_ML_DSA_*` (pure, raw
`data`: no context parameter is documented, so a context is refused and the `_EXTERNAL_MU` variant is the one to use)
and `PQ_SIGN_ML_DSA_*_EXTERNAL_MU` (`digest.externalMu`, mu computed here with the context). A post-quantum key's
public key must be asked for as `publicKeyFormat=NIST_PQC` (Cloud KMS returns an error for PEM), so the provider is
configured with the key version's algorithm and refuses a key of another. Integrity as Google recommends: the request
carries a CRC32C of what is signed, the answer must confirm it (`verifiedDataCrc32c` / `verifiedDigestCrc32c`), carry a
matching CRC32C of the signature and name the key version asked; else `integrity_check_failed` or `key_id_mismatch`.
Authentication: an OAuth 2.0 access token (scope `cloudkms` or `cloud-platform`; IAM permission
`cloudkms.cryptoKeyVersions.useToSign`), from the metadata server of the runtime it runs on (`metadataAccessToken`),
never a key file in the repository. In a Cloudflare Worker, which has no metadata server, from a service account's JSON
key held as the Worker secret `PURSER_GCP_KMS_CREDENTIALS`: an RS256 assertion exchanged at Google's token endpoint for a
one-hour token, scope `cloudkms` only (`src/crypto/signer/googleServiceAccount.ts`; the JWT bearer flow as
[Google documents it](https://developers.google.com/identity/protocols/oauth2/service-account), read 10 Dec 2026).
Post-quantum signatures in Cloud KMS (ML-DSA-44/65/87, SLH-DSA-SHA2-128s, with pre-hash and external-mu variants) are
generally available since July 2026, at the software protection level only.

**PKCS#11 HSM** ([PKCS #11 v3.2](https://docs.oasis-open.org/pkcs11/pkcs11-spec/v3.2/pkcs11-spec-v3.2.html), OASIS
Standard, 3 June 2026). `CKM_EDDSA` on a `CKK_EC_EDWARDS` key (pure Ed25519), `CKM_ML_DSA` on a `CKK_ML_DSA` key with
`CK_SIGN_ADDITIONAL_CONTEXT` (the context string and the hedge variant; section 6.67.5), `CKM_ECDSA_SHA256` on a P-256
key (its r || s re-encoded as DER). PKCS#11 is a C API: Node reaches a token only through a native addon, and there is
no pure-JavaScript path, so Purser ships the `Pkcs11Session` interface and the adapter, not a binding. Whoever deploys
an HSM provides the session over their vendor's module; the PIN is theirs, never Purser's code's.

## Integration note

**Since 5 December 2026 (controls B4) the `Signer` is wired in as the owner's option**, `PURSER_SIGNER` (`software`, the
default, `aws-kms`, `gcp-kms`, `pkcs11`; `src/crypto/signer/fromConfig.ts`): in Purser Cloud, Purser's anchor key in AWS
KMS signs every company's checkpoint anchor (`cloud/src/engine/checkpoints.ts` `anchorSignerFrom`; the Worker secrets
`PURSER_SIGNER_AWS_ACCESS_KEY_ID`, `PURSER_SIGNER_AWS_SECRET_ACCESS_KEY`); on the runner, AWS KMS, Cloud KMS or a PKCS#11
token signs the audit pack's manifest (`npm run audit-pack`, `src/audit/pack.ts` `buildAuditPackSigned`). A KMS that
cannot be used fails closed. **Since 10 December 2026 (P04-006, X-PLAN-004) the anchor's ML-DSA-65 half can be made in
Google Cloud KMS** (`src/crypto/signer/googleKmsSigner.ts`, the `KmsSigner` interface in `src/crypto/signer/kmsSigner.ts`):
`PURSER_GCP_KMS_ML_DSA_KEY` names the key version (`PQ_SIGN_ML_DSA_65_EXTERNAL_MU`) and `PURSER_GCP_KMS_CREDENTIALS`
holds the service account's JSON key; both set, the KMS signs, neither, the local key signs, one alone fails closed. The
key's public key is pinned by SHA-256 in the committed `docs/security/kms-public-keys.json` (`npm run kms:pin`): a key
version not pinned there is never used, and a KMS that publishes another public key, or returns a signature that does not
verify under the pinned key, is refused. When the KMS cannot be reached at a company's start, or does not sign an anchor
later, that company's ledger refuses payments, loosening policy changes and key enrolments until it signs again; no local
key signs in its place. Each anchor row names the key version that signed it (`gcp-kms:projects/.../cryptoKeyVersions/<n>`).
The Ed25519 half stays the company's derived checkpoint key. Setting it up: [runbooks/google-kms-signer.md](runbooks/google-kms-signer.md).
Two limits stand: the per-row checkpoints and the money rows' intents are still signed in
the process (they are signed inside the ledger's transaction, where a remote call cannot be awaited), and AWS KMS signs
pure Ed25519 over 4,096 bytes at most, so a manifest (larger) goes to Cloud KMS or PKCS#11. The call sites that would
switch to it, as before this change:

| Call site | Signs today | Would become |
|---|---|---|
| `src/audit/checkpoint.ts` `signCheckpoint` (line 124: `edSign` and `pqSign`) | a checkpoint, Ed25519 + ML-DSA-65 | `await edSigner.sign(msg)`, `await pqSigner.sign(msg, { context: "purser.checkpoint/v1" })` |
| `src/audit/checkpoint.ts` `signIntent` (line 167) | a money row's intent, Ed25519 | `await edSigner.sign(jcs(body))` |
| `src/audit/pack.ts` `signManifest` (line 185), `signManifestPq` (line 195); callers `src/audit/pack.ts` line 289 and `src/compliance/evidence.ts` line 229 | the audit pack's and the compliance evidence's manifests | the same two signers, context `purser.signed-manifest/v1` |
| `src/audit/pq.ts` `pqSign` (line 136), `pqSignerFor` (line 129) | ML-DSA-65 from the Ed25519 seed | a `Signer` of algorithm `ml-dsa-65`; the derivation goes once the key moves |
| `src/audit/checkpointer.ts` `checkpointSigner` (lines 111-135) and `CheckpointSigner` (line 63) | loads the PEM key file | builds the two `Signer`s from configuration (key file, FROST group, KMS key ARN or version) |
| `cloud/src/engine/checkpoints.ts` `companyCheckpointKey` (line 121) | derives each company's key from the Worker secret | a `Signer` per company (a KMS key) |
| `src/nightly/agentsNight.ts` line 561 | the nightly record, with the checkpoint key | the Ed25519 `Signer` |

What switching involves: signing becomes asynchronous (`Signer.sign` returns a Promise), so `signCheckpoint`,
`signIntent` and the manifest signers become `async` and their callers await them; `key_id` stays the first 16 hex of
`Signer.fingerprint`, so pinned keys and verifiers do not change (and a FROST group made with `--import` keeps the
existing key); a KMS signs ML-DSA hedged, so a manifest no longer signs to the same bytes twice (verification is
unaffected); an Ed25519 message through AWS KMS is at most 4,096 bytes; and the providers use `node:crypto`, which a
Worker has only with `nodejs_compat` (`cloud/wrangler.jsonc` sets it). Agent identity keys (90 days), Visa TAP and the
A2A card signature (`cloud/src/cardSignature.ts`) are short-lived or fixed by a partner's protocol and stay as they are.

## Residual risks

- **The dealer holds the whole key** while it splits it (and so does `--import`'s source file): run it on an offline computer and delete the source; the DKG avoids this but is not standardized and not in the CLI.
- **FROST is classical**: a quantum computer that breaks Ed25519 breaks it too. The hybrid's ML-DSA-65 half is what stands, and that half is one key in one KMS or HSM (no standardized threshold ML-DSA).
- **No robustness**: one custodian who refuses or misbehaves stops a signature (identifiable abort names a bad share; it cannot force a signature). ROAST, a wrapper that adds robustness (RFC 9591 section 7), is not implemented.
- **Side channels and memory**: the scalar arithmetic is JavaScript BigInt, which is not constant-time, and a BigInt cannot be wiped; the byte arrays (key shares, nonces) are zeroed after use, the BigInts derived from them are left to the garbage collector. `@noble/curves`' point multiplication is written to be constant-time. Run ceremonies on dedicated, offline computers.
- **Deleting a nonce file is best effort**: overwriting does not reach every copy on an SSD, a journaling or copy-on-write file system or a backup; the spent-list refuses a restored copy only on the computer that keeps it. Keep nonce files on the custodian's own device, outside synced folders.
- **The coordinator sees everything public** and is trusted for nothing secret, but the channel to it must be authenticated for a bad share to be attributed to the right person (RFC 9591 section 5).
- **A KMS is a third party**: its operator, its access policy and its region are trusted; Cloud KMS's post-quantum and Ed25519 keys are at the software protection level, not in an HSM; a cloud outage stops signing.
- **Not independently audited**: the FROST code matches RFC 9591's test vectors and is tested, but no third party has reviewed it; the cloud providers are tested only against fakes built from the providers' documentation, never against a real account.
- **Not wired in**: today's runner and Worker still sign with whole keys; this page describes the tools and the adapter, not a deployment.

## Check it

```sh
npx vitest run test/frost.test.ts test/frost-cli.test.ts test/signer.test.ts   # RFC 9591 vectors, the ceremony, the providers and their refusals
npm run cbom -- --check                                                          # FROST(Ed25519, SHA-512) and SHAKE256 are in the CBOM
```
