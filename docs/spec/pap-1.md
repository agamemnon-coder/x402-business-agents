# PAP-1: The Purser Approval Protocol, Version 1

```
Document:      PAP-1 (draft-purser-pap-01)
Category:      Informational specification of an implemented protocol
Status:        Draft, 4 December 2026. Describes the code on branch purser-approval-protocol.
Author:        agamemnon-coder (the Purser project)
Repository:    https://github.com/agamemnon-coder/x402-business-agents
Test vectors:  docs/spec/pap-1-vectors.json (42 vectors, generated from the code by scripts/pap-vectors.ts)
Formal models: formal/tamarin/pap1.spthy (symbolic, Tamarin); formal/PurserApproval.tla (state machine, TLA+)
Money:         test money only (the Airwallex sandbox and the Alta testnet)
```

## Abstract

PAP-1 is the protocol by which a payment that an AI agent proposes is approved by a company's CFO, co-signed by
independent notaries and paid exactly once. It binds a CFO's hybrid passkey signature (a classical ES256 leg and a
post-quantum ML-DSA leg) to the SHA-256 hash of the exact payment terms. It also binds the co-signatures of a quorum of
notaries to the same hash and the payout's request id, and the keys of all of them to a genesis pin and an
append-only key log. Before any money moves, an execution guard re-verifies all of it from the stored terms. This document
specifies the message formats byte for byte, the order of the guard's checks and the security properties. It also
states what is not protected.

## Status of this memo

This is not an IETF document. It borrows the IETF's form (BCP 14 keywords, registries, normative references) so that the
protocol can be reviewed, implemented independently and cited. The code is normative where this text and the code
disagree, and that disagreement is a bug: `test/pap-vectors.test.ts` recomputes every value of Appendix A from the code
and requires that this document names every tag, context and suite identifier that the code uses.

## Table of contents

1. [Introduction: a protocol, not a primitive](#1-introduction-a-protocol-not-a-primitive)
2. [Conventions and terminology](#2-conventions-and-terminology)
3. [Roles](#3-roles)
4. [Protocol overview](#4-protocol-overview)
5. [Terms and their canonicalisation](#5-terms-and-their-canonicalisation)
6. [The approval challenge](#6-the-approval-challenge)
7. [The hybrid passkey legs and their binding](#7-the-hybrid-passkey-legs-and-their-binding)
8. [Approver key transparency and rotation](#8-approver-key-transparency-and-rotation)
9. [The notary quorum and its policy chain](#9-the-notary-quorum-and-its-policy-chain)
10. [The execution guard](#10-the-execution-guard)
11. [Exactly-once payout](#11-exactly-once-payout)
12. [Crypto agility](#12-crypto-agility)
13. [Security properties](#13-security-properties)
14. [Security considerations](#14-security-considerations)
15. [Registries](#15-registries)
16. [References](#16-references)
- [Appendix A. Test vectors](#appendix-a-test-vectors)
- [Appendix B. Formal analysis](#appendix-b-formal-analysis)
- [Appendix C. Deviations of the implementation](#appendix-c-deviations-of-the-implementation)
- [Appendix D. How to cite](#appendix-d-how-to-cite)

## 1. Introduction: a protocol, not a primitive

The owner asked for "our own algorithm". Purser does not design one. A new cryptographic primitive (a cipher, a hash or
a signature scheme) is trustworthy only after years of public cryptanalysis, and new primitives are how systems get
broken. Purser can legitimately own its **protocol**: a precise composition of standardised primitives that gives
properties none of them gives alone. PAP-1 uses only primitives that are standardised or in the
standards process:

| Primitive | Standard | Where in PAP-1 |
|---|---|---|
| SHA-256 | FIPS 180-4 | terms hash, challenges, key ids, request ids, Merkle trees |
| JSON canonicalisation | RFC 8785 (JCS) | the terms, the notary policy, AP2 bodies |
| ES256 (ECDSA P-256) | FIPS 186-5, RFC 9053 | the classical passkey leg (WebAuthn) |
| ML-DSA-44/65/87 | FIPS 204; COSE: RFC 9964 | the post-quantum passkey leg, notary and log keys |
| Ed25519 | RFC 8032 | the classical half of every notary, log and link signature |
| SLH-DSA, LMS/HSS | FIPS 205; RFC 8554, SP 800-208 | anchor seals and release artifacts (Section 12) |
| WebAuthn, PRF extension | W3C WebAuthn Level 3 | both passkey legs; unwrapping the post-quantum leg |
| HKDF, AES-256-GCM | RFC 5869; SP 800-38D | wrapping the post-quantum leg's seed |
| HPKE with X-Wing | RFC 9180; draft-connolly-cfrg-xwing-kem | the end-to-end notary link |
| Shamir secret sharing | Shamir 1979 | recovery shares (outside the approval path) |
| Merkle trees, consistency proofs | RFC 9162 | the approver-key log and the notary-key log |
| STARKs | (research use) | proofs over the ledger (outside the approval path) |

What PAP-1 contributes is the composition. Taken together, these properties appear in no other approval
protocol we know of:

- the human approval is a signature over the hash of the **exact** canonical terms, under a domain-separation tag that
  no other ceremony of the same authenticator can produce;
- that signature is **hybrid**, and neither leg approves alone. The required legs follow from the key's type in an
  append-only, witnessed key log, never from the approval record (no downgrade);
- above a limit, **independent notaries** outside the operator's infrastructure co-sign the same hash and the payout's
  request id. Each notary independently checks the CFO's legs, the payee allow-list and its own replay store. Their
  policy is a hash chain from a **genesis pin** held outside the database;
- an **execution guard** re-derives every one of these facts from the stored terms immediately before the bank is
  called, and the payout's request id is derived from the company and the bill, so that a replay, a restored backup or
  a re-plan cannot pay twice.

PAP-1 is versioned by its tags (`purser/approve/v1`, `purser.notary/v1`, ...). A change to any byte layout in this
document is a new version with new tags.

## 2. Conventions and terminology

### 2.1 Requirements language

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT
RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 [RFC2119] [RFC8174]
when, and only when, they appear in all capitals, as shown here.

### 2.2 Notation

- `‖` is byte concatenation. `0x00` is a single zero byte.
- `"text"` in a byte layout is the UTF-8 encoding of the text, without a terminator or a length.
- `H(x)` is SHA-256 of the bytes `x`. `hex(x)` is lowercase hexadecimal; `b64u(x)` is base64url without padding
  [RFC4648].
- A *hash* in JSON (`terms_sha256`, `policy_sha256`) is 64 lowercase hex characters. Where a layout says "the 32
  bytes of" a hash, the hex is decoded.
- Times are UTC ISO 8601 with `Z` (`2026-12-04T09:00:00Z` or with milliseconds).
- Money is a decimal string with exactly two fraction digits (`"250.00"`), compared as integer cents.

### 2.3 Terminology

Terms
: The JSON object that describes one decision exactly: what is paid, to whom, how much, under which request id, until
  when (Section 5).

terms_sha256
: `hex(H(canonical terms))`.

Approval challenge
: `H("purser/approve/v1" ‖ the 32 bytes of terms_sha256)` (Section 6).

Leg
: One signature of a hybrid approval: the classical leg (ES256, a hardware or platform passkey) or the post-quantum leg
  (ML-DSA, Section 7).

Hybrid tenant
: A company whose approver-key log holds a hybrid key that the CFO endorsed. From then on, every approval needs both
  legs.

Notary
: An independent co-signer outside Purser Cloud, holding an Ed25519 + ML-DSA-65 key pair (Section 9).

Tier
: A band of amounts in the notary policy: at or below the CFO's solo limit (no notary), above it (k of a set), above a
  higher threshold (a larger k).

Genesis pin
: The SHA-256 of the first notary policy version, held outside the database (`PURSER_NOTARY_GENESIS`).

Request id
: The idempotency key of a payout at the bank, derived from the company's key and the bill (Section 11).

Guard
: The execution guard: the checks of Section 10, run inside the write lock before the payment begins and again before
  the bank call.

## 3. Roles

| Role | Holds | Trusted for | Code |
|---|---|---|---|
| **Agent** | nothing that approves | nothing: its output is data (invariant 6). It proposes terms. | `src/ap/` |
| **Engine** (Purser, Purser Cloud) | the ledger, the terms, stored signatures; the key-log signing key | nothing that approves: PAP-1 assumes the database and the deployment may be hostile (Section 14) | `src/policy/`, `cloud/src/engine/` |
| **CFO / approver** | the approval passkey (ES256) and its bound post-quantum leg (ML-DSA) | approving exactly the terms the device shows | `src/passkey/` |
| **Notaries** (N1, N2, N3) | an Ed25519 + ML-DSA-65 key, the company's enrolment (pinned CFO keys, payee allow-list, limits), a replay store | co-signing only what they verified themselves | `notary/src/` |
| **Partner notaries** | as a notary, run by an independent organisation | the same, counted by distinct operator | `src/notary/partners.ts`, `notary/src/partner.ts` |
| **Witnesses** | a cosigning key, the last head seen per log | refusing to cosign a head that is not an append-only extension | `witness-server/` |
| **Bank** (the rail) | the money | making at most one transfer per request id | `src/airwallex/` |
| **Measured executor** | the bank credential, in a TPM, released only to the measured guard | calling the bank only after the guard passed | `src/policy/measuredEngine.ts`, `src/linuxNode/` |

No role except the bank moves money, and the bank moves it only on a request from the measured executor.

## 4. Protocol overview

```
 Agent          Engine (untrusted store)          CFO device            Notaries N1..Nn          Bank
   |  terms -------->|                                 |                       |                   |
   |                 | canonicalise, terms_sha256      |                       |                   |
   |                 |---- terms, challenge ---------->|                       |                   |
   |                 |                                 | shows terms; Face ID  |                   |
   |                 |<--- ES256 leg + ML-DSA leg -----|                       |                   |
   |                 |  (above the solo limit)                                 |                   |
   |                 |---- terms, terms_sha256, request id, legs ------------->|                   |
   |                 |                                 |  each: recompute hash, verify legs with   |
   |                 |                                 |  ITS pinned keys, payee allow-list,       |
   |                 |                                 |  limits, replay store                     |
   |                 |<--- hybrid co-signature (Ed25519 + ML-DSA-65) ----------|                   |
   |                 | GUARD (Section 10): recompute hash; verify legs against the key log;    |
   |                 | count k distinct notaries; window; payee; ...; row SUBMITTING           |
   |                 |---- transfer(request id) -------------------------------------------------->|
   |                 |<--- transfer, or ambiguous: look up by request id, adopt only this one ------|
```

## 5. Terms and their canonicalisation

### 5.1 The terms object

The terms are a JSON object. It MUST carry:

| Member | Value |
|---|---|
| `schema` | `kit11.approval-terms/v1`, or `kit11.approval-terms/v2` (v1 plus `payee_check`) |
| `kind` | the decision: `invoice_payment`, `supplier_payment`, `payee_add`, `policy_change`, `notary_enrolment`, ... |
| `proposal_id` | the proposal's id |
| `expires_at` | the end of the approval window, UTC with `Z` |

A payment (`invoice_payment`, `supplier_payment`) also carries `amount` and `currency`, the payee (`beneficiary_id`
and the payee's details) and `transfer_request_id`, the request id of Section 11. The payee and the request id are
inside the signed bytes, so an approval cannot be moved to another payee or another payout.

Terms of schema v2 MUST carry `payee_check` `{result, checked_at, provider_ref[, name_returned]}`, the
Verification-of-Payee answer the CFO saw, with `result` one of `match`, `close_match`, `no_match`, `not_checked`.
Terms are refused when it is missing, when it has another member, or when it is malformed.

### 5.2 Canonicalisation

`canonical(terms)` is RFC 8785 (JCS) of the object [RFC8785]: members sorted by their UTF-16 code units, no
insignificant white space, strings escaped as JCS requires. An implementation MUST refuse, and MUST NOT hash:

1. a `schema` other than the two above;
2. an `expires_at` that is not a string of the form `YYYY-MM-DDThh:mm:ss[.sss]Z`;
3. **any JSON number anywhere in the terms**. Money and counts are strings, so floating-point drift cannot change a hash.

`terms_sha256 = hex(H(UTF-8(canonical(terms))))`. Code: `canonicalTerms`, `termsHash` in `src/lib/terms.ts`.

A verifier MUST recompute `terms_sha256` from the stored terms. It MUST NOT read it from a stored column or
from a message (property P1, mutation `MUT_TRUST_HASH_COLUMN`, Appendix B).

### 5.3 Other hashes over a decision

| Decision | Hash signed (under the approval tag of Section 6) |
|---|---|
| approve the terms | `terms_sha256` |
| reject the terms | `hex(H("kit11 reject v1 " ‖ terms_sha256 as hex text))` (`rejectionSha256`) |
| bind a post-quantum leg | `pqBindHash`, Section 7.3 |
| endorse a new approval key | `hex(H("purser.approval-key.endorse/v1\n" ‖ credential_id ‖ "\n" ‖ spki_sha256))` |
| revoke an approval key | `hex(H("purser.approval-key.revoke/v1\n" ‖ credential_id ‖ "\n" ‖ spki_sha256))` |
| remove a post-quantum leg | `hex(H("purser.pq-leg.revoke/v1\n" ‖ leg credential id))` |
| an `owners_execute` on-chain call | the EIP-712 Execute digest itself (its own domain separation), not under the tag |

Each preimage begins with a distinct prefix. Canonical terms begin with `{`, and each other preimage begins with a fixed
ASCII prefix. As a result, no decision hash can equal another decision's hash without a SHA-256 collision.

## 6. The approval challenge

Every passkey ceremony that decides over a hash signs this challenge:

```
challenge = H( "purser/approve/v1" ‖ the 32 bytes of the hash )          -- 17 + 32 = 49 bytes hashed
```

It is sent to WebAuthn as `b64u(challenge)` [WebAuthn]. A sign-in signs a different challenge,
`H("purser/signin/v1" ‖ the server's nonce bytes)`, which the page derives itself, so that a sign-in assertion never verifies as an
approval and an approval never verifies as a sign-in, whatever challenge the server sends. Other ceremonies of the same
key have their own tags: `purser/confirm/v1` (the second-channel confirmation), `purser/key-rotation/v1` (a key
rotation, Section 8.4).

Challenge versions (`challenge-version`, Section 12): `v1` is the construction above. `v0`, the raw hash, is accepted
only for an approval recorded before `2026-12-01T00:00:00.000Z` (`CHALLENGE_V1_SINCE`). A v0 signature dated at or
after it MUST be refused. Code: `src/lib/challengeDomain.ts`; the browser worker's copy `taggedChallenge` in
`src/passkey/pqClient.ts` is held equal by the vectors.

## 7. The hybrid passkey legs and their binding

### 7.1 What each leg signs

Both legs are WebAuthn assertions (`webauthn.get`) over the **same** challenge, and each signs

```
signed_bytes = authenticatorData ‖ H(clientDataJSON)
clientDataJSON = {"type":"webauthn.get","challenge":b64u(challenge),"origin":<origin>,"crossOrigin":false}
```

A verifier MUST check, for each leg, that:

1. `clientDataJSON.type` is `webauthn.get` (or Secure Payment Confirmation, whose shown payment MUST then be the
   signed terms');
2. `clientDataJSON.challenge` is `b64u(challenge)` of the hash it is deciding;
3. `crossOrigin` is not true, no `topOrigin` is present, and `origin` is the key's enrolled origin;
4. `authenticatorData` begins with `H(rp_id)` of the enrolled RP id, has UP and UV set, has no BS bit without BE, and
   has no bytes after the 37-byte header unless the AT or ED flag says what they are;
5. the signature verifies under the key **as the key log enrolled it** (Section 8), with the key's own algorithm (COSE
   `-7` ES256, `-257` RS256, `-48`/`-49`/`-50` ML-DSA-44/65/87 [RFC9964]).

Code: `verifyStoredSignature` (`src/passkey/storedSignature.ts`) for ES256/RS256, `mlDsaVerifies`
(`src/passkey/mlDsa.ts`) for ML-DSA, `pqLegRefusal` (`src/passkey/pqLegGuard.ts`).

### 7.2 Both legs, no downgrade

The legs a key MUST show are determined by the key's type in the key log, never by the approval record:

| Tenant | Key | Legs required |
|---|---|---|
| classical | classical | ES256 |
| any | hybrid | ES256 **and** ML-DSA |
| hybrid | classical | none: the key approves nothing |

The post-quantum leg is not an approval key on its own: it is not in the passkeys table, so ML-DSA alone approves
nothing. ES256 alone is refused once a leg is bound. The requirement, once set, is also read from the audit log, so
deleting the policy row from the database does not lift it.

### 7.3 Kinds of post-quantum leg

| Kind (AAGUID registry, `src/passkey/pqLegGuard.ts`) | Key | Unlocked by (signed extension `purser-uv`) |
|---|---|---|
| console worker (default), `42b68eaf-284d-4e0a-a383-f0e7e8885558` | ML-DSA-87 (`-50`; `-49` accepted) in the console's Web Worker | `prf`: the hardware passkey's PRF output |
| Purser PQ Authenticator | ML-DSA-65 in a browser extension | `prf`, or `pin` where the company allows it |
| PQ key host | ML-DSA-65 sealed in a TPM | the host's own UV |
| app enclave | ML-DSA-65 behind Secure Enclave biometry, App Attest | `secure-enclave` |

The default leg's seed (FIPS 204 `ξ`, 32 bytes) is never stored unwrapped:

```
prf_input   = H("purser/pq-approval-key/v1")                      -- PRF eval.first, the same salt for every ceremony
wrap_key    = HKDF-SHA-256(ikm = PRF output (32 bytes), salt = empty, info = "purser/pq-approval-key/wrap/v1", L = 32)
aad         = frame("purser/pq-approval-key/aad/v1") ‖ frame(passkey credential id) ‖ frame(company id)
              ‖ frame(u32be(version = 1)) ‖ frame(leg credential id)        where frame(x) = u32be(len(x)) ‖ x
wrapped     = AES-256-GCM(wrap_key, iv = 12 random bytes, aad, seed)   -- 48 bytes with the tag
```

The engine keeps `wrapped` and the IV but cannot open them. The worker unwraps the seed for one signature and zeroes it
afterwards.

### 7.4 The binding of a leg to its passkey

Both keys sign, under the approval tag, the hash that names both of them:

```
pqBindHash = hex(H("purser.pq-leg.bind/v1\n" ‖ passkey credential id ‖ "\n" ‖ leg credential id ‖ "\n" ‖ hex(H(leg SPKI))))
```

A stolen ML-DSA key therefore cannot be paired with another passkey, because its binding names this passkey. Another
ML-DSA key cannot be paired with this passkey unless an active leg vouches for it by signing the same binding. A leg is
removed only with its own signature over `pqRevokeHash`.

## 8. Approver key transparency and rotation

### 8.1 Entries

Every approval key is enrolled, replaced or revoked by an entry in the company's append-only log. The leaf of an entry
is `H(0x00 ‖ UTF-8(canonical JSON of the entry))` (RFC 9162 [RFC9162]). Its fields are `v`
(`purser.keylog.entry/v1`), `log` (the company's blinded log id, 16 bytes of HKDF over the Worker secret, never the
tenant id), `seq`, `event` (`enrol`, `replace`, `revoke`), `key_type`, `credential_id`, `fingerprint`
(`hex(H(SPKI))`), `algorithm`, `key` (COSE and SPKI, RP id, origin), `at`, `not_before`, and `authorised_by`:

- `first_key`: valid only as entry 0;
- `approver_key`: an active key's assertion over the endorsement (or revocation) hash of Section 5.3;
- `operator` (`cosigned`, `recovery`, `restart`, `adopted`; for revocations `own`, `veto`, `erasure`): an enrolment
  on an operator's word MUST NOT approve before its `not_before` (its cooling-off), and every owner MUST be told of it.

### 8.2 Signed tree heads

A head is `{v: "purser.keylog.head/v1", log, size, root, ts, key_id, pq_key_id, sig_scheme}`. It is signed over its canonical
JSON with Ed25519 **and** ML-DSA-65 (FIPS 204 context `purser.keylog.head/v1`), and verifies only when both signatures
verify against the pinned log keys. Heads leave Purser for the CFO's devices, the company's webhook and the witness.

### 8.3 What the guard requires of a key

For every signature it counts, the guard MUST establish all of the following (`keyLogRefusal`, `src/keylog/log.ts`):

1. the key is enrolled by an entry included (inclusion proof) at the latest signed head;
2. that head is consistent (consistency proof) with the last head seen;
3. the enrolment is valid, the key is not revoked (or was revoked only after it signed, for a payment already under
   way), and it is past `not_before`;
4. the database's public key for it is the key the log enrolled, and the passkey row carries its enrolment seal (a MAC
   under a key outside the ledger, `src/passkey/seal.ts`).

**Witnesses.** A witness cosigns a checkpoint of a log only when the checkpoint is consistent with the last one it
cosigned for that log. It cosigns with ML-DSA-44 by default, or with Ed25519 (c2sp.org/tlog-cosignature;
`witness-server/witness.mjs`). The approver-key heads are handed to the witness blinded, with no tenant id, no entry
and no person in them. Self-consistency alone cannot detect a fork, which is why the heads leave Purser.

### 8.4 Key rotation

A rotation of any key class is an event whose hash everyone signs:

```
rotation_hash = H("purser.key-rotation/v1\n" ‖ canonical JSON of the event)
```

The event is signed by the old key (it asked for the rotation) and by the new key (proof of possession). Where the
class's policy requires the CFO, the CFO's passkey also signs it over `H("purser/key-rotation/v1" ‖ rotation_hash)`.
That tag is not the approval tag, so a rotation is never a payment approval. Hybrid keys sign with ML-DSA under the
FIPS 204 context `purser.key-rotation/v1`. Rotations are logged with heads `purser.key-rotation.head/v1`. Code:
`src/crypto/rotation/`.

## 9. The notary quorum and its policy chain

### 9.1 The notary policy

The policy is a JSON document of kind `notary_enrolment`: `company`, `version` (a decimal string), `passkeys` (the CFO
keys the notaries pin: credential id, `alg` (`ES256` or `ML-DSA-44/65/87`), SPKI, RP id, origin, person, and for a
post-quantum leg `bound_to`, the credential id of the ES256 passkey it is bound to), `policy` (`currency`, `min_people`,
the limits and the payee allow-list the notaries enforce, and `hybrid: "required"` once the company requires hybrid
approvals), and `quorum`:

- `notaries`: each `{name, key_id, ed25519, ml_dsa_65, online}`, where
  `key_id = hex(H(Ed25519 public (32 bytes) ‖ ML-DSA-65 public (1952 bytes)))[0..16)`. Names, keys and key ids MUST each
  be unique, and every key id MUST follow from its keys;
- `tiers`: strictly rising `{above, k, from}`. A payment whose amount (in the policy's currency) is above `above` falls
  in that tier and needs `k` **distinct** notaries of `from`. Another currency, or an amount the guard cannot read,
  falls in the **highest** tier;
- `partners` (optional): partner notaries and partner tiers (Section 9.6).

A leg MUST be an ML-DSA key bound to a pinned ES256 passkey of the same person, with at most one leg per passkey; a
notary refuses an enrolment otherwise. Purser pins each active passkey and, beside it, its active bound leg, and sets
`policy.hybrid` from the guard's own signal (`pqRequired`: the company bound a leg once; Section 7.2).

Defaults: tier B (above the solo limit) needs 1 of N1, N2; tier C (above the high threshold) needs 2 of N1, N2, N3.

`policy_sha256 = hex(H(policy text))`, where the text is the policy's canonical JSON as adopted.

### 9.2 The genesis pin and the chain

- **Genesis.** `PURSER_NOTARY_GENESIS`, held outside the database (the runner's environment, or a Worker secret handed
  to the engine), is the `policy_sha256` of version 1. Version 1 MUST hash to it, MUST carry the CFO's passkey approval
  by the keys it pins, and MUST carry the receipt of every online notary it pins.
- **Change.** Version n+1 MUST carry the CFO's passkey approval, verifying against the CFO keys pinned **in version n**
  under version n's rule (number of people, post-quantum leg). It MUST also carry the receipts of every online notary of
  version n (with the keys pinned in version n) and of its own online notaries, and it MUST have a higher version
  number for the same company.
- The guard verifies the **whole chain** from the pin at every payment (`verifyChain`, `src/notary/policyChain.ts`).
  A policy row without a pin, a pin without a policy, or a link that does not verify refuses **every** payment out. It
  never switches the notaries off.

A notary's receipt of a policy version:

```
receipt_msg = "purser.notary/policy/v1" ‖ 0x00 ‖ the 32 bytes of policy_sha256 ‖ company ‖ 0x00 ‖ active_from
```

### 9.3 The notarize request

Purser sends a notary (`POST /v1/notarize`), wire version `purser.notarize/v2`:

```json
{"v": "purser.notarize/v2", "company": "<company>", "terms": "<canonical terms text>", "terms_sha256": "<hex>",
 "request_id": "<request id>", "assertions": [<each CFO passkey signature>, <each bound leg's signature>],
 "hybrid_required": <true once the company requires hybrid>}
```

The body is `JSON.stringify` of that object, in that member order (`src/notary/client.ts`). The vectors give
`H(body)` as the **notary request digest**. The schema is strict on both sides. A notary that predates v2 refuses a v2
request (an unknown member), and a v2 notary refuses a request without `v`, so neither side misreads the other.
`hybrid_required` can only add to what the enrolment requires: a request that says `false` lifts nothing that the
enrolment's `policy.hybrid` requires. A notary MUST parse the body with a strict schema and, before co-signing,
MUST check all of the following, itself, from what it holds (`notary/src/notarize.ts`):

1. the terms are exact canonical JSON and hash to `terms_sha256` (recomputed, never taken from the request);
2. they are a payment it understands (`invoice_payment`, `supplier_payment`) whose `transfer_request_id` is `request_id`;
3. the approval window: not expired, and not longer than the policy allows;
4. the enrolment it holds: the currency, the most for one payment, the payee on the allow-list; this notary is in the
   quorum, and the amount falls in a tier that counts it;
5. every signature verifies against the keys **it** pinned for the company, under the challenge of Section 6, with as
   many people as the policy needs (a leg adds no person). **Both legs** (`passkeysApprove`, `notary/src/enrolment.ts`):
   a passkey whose leg is pinned counts only with that leg's ML-DSA signature over the same challenge, and a leg counts
   only beside its own passkey's signature. When the enrolment's `policy.hybrid` or the request's `hybrid_required` says
   hybrid, a passkey with no pinned leg approves nothing. A standalone ML-DSA passkey (no `bound_to`) keeps the older
   rule: at least one ML-DSA and one ES256 signature;
6. its replay store: it never co-signed other terms under this request id, nor these terms under another request id.
   The same terms under the same request id get the same co-signature back (a lost answer is not a new signature).

Only then does it co-sign, and it records the co-signature on disk before returning it.

### 9.4 The co-signature

```
cosig_msg = "purser.notary/v1" ‖ 0x00 ‖ the 32 bytes of terms_sha256 ‖ the 32 bytes of policy_sha256
            ‖ request_id ‖ 0x00 ‖ notarized_at
cosignature = {scheme: "ed25519+ml-dsa-65", key_id, terms_sha256, policy_sha256, request_id, notarized_at,
               ed25519: b64u(Ed25519(cosig_msg)), ml_dsa_65: b64u(ML-DSA-65(cosig_msg, ctx = "purser.notary/v1"))}
```

The ML-DSA-65 half is signed deterministically (FIPS 204 with `rnd` = 0, `extraEntropy: false`). **Both** halves MUST
verify against the pinned keys; neither alone counts. `policy_sha256` MUST be the version in force, so that a
co-signature counts only under the policy it was given under.

### 9.5 How the guard counts

The guard (`notaryRefusal`, `src/notary/guard.ts`) reads the stored co-signatures for these terms and this request id
and counts a notary **once** (by its pinned key) when:

- its `key_id` is in the policy in force and its name is in the tier's `from`;
- the co-signature verifies (both halves) over exactly the recomputed `terms_sha256`, the terms' request id and the policy
  in force;
- `notarized_at` is no more than 5 minutes ahead of the guard's clock and before the terms' `expires_at`.

The payment is refused unless the number of distinct counted notaries is at least `k`. A replacement payout (a new
request id) above the first tier is refused, because the notaries co-signed only the first. Kinds that move no money out
are exempt. Any other kind above the first tier is refused while a policy is in force.

### 9.6 Partner notaries

Above a partner tier, `k` distinct **operators** among the tier's partner notaries must also co-sign:

```
partner_msg = "purser.notary.partner/v1" ‖ 0x00 ‖ terms_sha256 (32) ‖ enrolment_sha256 (32) ‖ tenant ‖ band ‖ 0x00
              ‖ request_id ‖ 0x00 ‖ expires_at ‖ 0x00 ‖ notarized_at
partner_receipt_msg = "purser.notary.partner/enrolment/v1" ‖ 0x00 ‖ enrolment_sha256 (32) ‖ tenant ‖ 0x00 ‖ active_from
```

`tenant` is a 32-hex blinded reference, and `band` is `<CUR>><amount>`. The partner's request (`POST /v1/partner/cosign`,
wire version `purser.notary.partner-cosign/v2`) carries the tenant reference, the hash, the request id, the band, the
expiry, Purser's clock, each CFO signature with its bound leg's, and `hybrid_required`. It never carries the terms. A
partner applies the rule of Section 9.3, step 5, to the keys pinned in its own enrolment (which carries `hybrid` too). The policy never falls back to fewer signers: when
partners are short, the payment waits. Partner keys are kept in a notary-key log (`purser.notary-keys/v1`).

### 9.7 The link

Requests and answers travel end to end through the link, whatever the transport. Each message is signed by its sender
with Ed25519 **and** ML-DSA-65 (FIPS 204 context `purser.notary-link/v1`) over
`"purser.notary-link/v1" ‖ 0x00 ‖ canonical JSON of the message`. It is then sealed with HPKE base mode (X-Wing, HKDF-SHA256,
AES-256-GCM) to the recipient's pinned link key, with info `"purser.notary-link/v1" ‖ 0x00 ‖ kind ‖ 0x00 ‖ to` and
AAD `"purser.notary-link/v1\n" ‖ kind ‖ "\n" ‖ to ‖ "\n" ‖ enc`. A message carries a random 128-bit id and its time.
A receiver refuses a message more than 120 s from its own clock and refuses a repeated id. An answer names the id and
`H(signed bytes)` of the request it answers (the vectors' `link_message_sha256`). Suite: `notary-link`
`purser.notary-link/x-wing+ed25519+ml-dsa-65/v1`. When the suite is off, nothing is sent to a linked notary, and nothing
is sent in plaintext instead.

## 10. The execution guard

The guard runs at three points: when a payment begins (`beginExecution`, `src/policy/approvals.ts`, its decisive checks
inside one immediate write transaction), before any outside call (`hashFirst`, `src/policy/hashFirst.ts`), and on a
restart's resume. Purser Cloud runs the same code in its engine (`cloud/src/engine/`). A refusal of an APPROVED
payment is recorded with its reason. A wait (a cancel window, a cooling-off) is not a refusal. The checks, in order:

**Before the write lock** (each refusal is committed on its own):

1. **Expiry.** The approval window, from the signed terms' `expires_at`, is judged on the later of the local clock and the
   verified secure-time floor (`src/time/secureClock.ts`). A clock set back revives nothing.
2. **Secure time** is available (except on a resume).
3. **The audit chain** is intact (`auditChainRefusal`): a tampered ledger runs nothing.
4. **Canary tripwire.** Terms that carry or pay a canary account or document run nothing.
5. **Checkpoint anchoring.** The ledger's latest checkpoint is anchored (for a payment, and for a loosening policy
   change).
6. **The hub gate** (where the company enabled hub decisions).
7. **The cancel window** after an approval (a wait).

**Inside the write lock:**

8. **Status.** APPROVED or FAILED, or EXECUTING only for a restart's resume.
9. **The hash.** `termsHash(stored terms)` MUST equal the stored `terms_sha256` **and** the approved hash on the approval
   row. One cent changed after the signature fails here.
10. **The signatures** (`approvalSignatureRefusal`, `src/policy/signedApproval.ts`). The stored assertions behind the
    approval verify now, over these exact terms (Sections 6 and 7). They are made by keys active in the key log (Section 8.3)
    and carrying the enrolment seal, with as many distinct people as the approval and four-eyes require, and with the
    high-risk security key where required. Once a leg is bound, the **ML-DSA leg** must verify too (no downgrade). An
    approval by code within the CFO's solo limit instead needs its record and a limit in force that covers the exact amount,
    with the CFO's signature on that limit where the CFO signed it.
11. **The notary quorum** (Section 9.5) above the first tier, from a policy chain that verifies from the genesis pin.
12. The hub gate and the cancel window again (nothing changes between gate and transition).
13. **Payee check** (terms v2): a `no_match`, or a check older than the policy allows, is refused.
14. **Second channel** at or above the company's threshold: a confirmation under `purser/confirm/v1`, re-verified over
    these terms.
15. **Measured engine** (where on): a release to an engine instance that attested the reviewed image for exactly these
    terms.
16. **New-payee cooling-off.** No payment above the small amount goes to a payee account that is still cooling off after
    it was added or changed.
17. **AP2 mandate chain** (where `approval.mandate_chain` is on). The agent's attested capability, its intent, Purser's
    checkout and payment mandates over exactly these terms, and the CFO's passkey over them must all verify. Mandates are signed over
    `"purser.ap2-mandate/v1" ‖ 0x00 ‖ JCS(body)` and capability statements over `"purser.agent-attestation/v1" ‖ 0x00 ‖
    JCS(body)`, each with both legs of a hybrid agent key.
18. The executor's own preconditions (balances, floors, holds, a changed payee). Then the status becomes EXECUTING.

Before the bank call, `hashFirst` repeats checks 4, 7 to 11 and 13 before anything outside Purser is
read.

## 11. Exactly-once payout

1. **Derived request id.** Attempt 0 of a bill's payout has the request id
   `uuid5shape(H("purser:payout:1:" ‖ company_key ‖ "\n" ‖ skeleton(supplier) ‖ "\n" ‖ invoice_key(number)))`.
   `company_key` is 32 random bytes made with the ledger, never changed (a trigger refuses an update) and carried by
   every backup. Each later attempt (after a payout closed for good) uses
   `uuid5shape(H("purser:replacement:1:" ‖ previous id))`. Here `uuid5shape(h)` is `h[0..8)-h[8..12)-5h[13..16)-v h[17..20)-h[20..32)`
   with `v = (h[16] & 3) | 8` (`src/payouts/requestId.ts`). Amount, payee, proposal id and times are deliberately not
   inputs, so a restore or a re-plan of the same bill gets the same id.
2. **SUBMITTING before the call.** The payout row is written with status SUBMITTING, in its own committed
   transaction, **before** the bank is called. A crash therefore never leaves a request that the ledger does not
   know about.
3. **Adopt, never resend.** After an ambiguous answer (a timeout, a lost answer, a duplicate-request error), the executor
   looks the request id up at the bank. It adopts the transfer only when it is exactly this payout (same request id,
   amount and currency, and the payee where the bank states one: `sameTransfer`). Otherwise it leaves the payout open for
   a person. It never sends under a new id.
4. **The bank's idempotency.** The rail keeps at most one transfer per request id (recorded for the Airwallex sandbox:
   docs/runs/2026-11-20-airwallex-replay.md). This is an assumption about the rail (Section 14.1).
5. **Webhooks only ask.** A webhook's HMAC is verified, and the bank's object is then read back. Status and amounts are
   never taken from the body.

## 12. Crypto agility

Every verifier asks one allow-list (`src/config/cryptoAgility.ts`) before it accepts a record. A scheme that is not on
it is refused, fail closed, with a reason naming `<kind>:<id>`. This allow-list is the **kill switch**:

- removing an id from `CRYPTO_ALLOW_LIST` in one reviewed change disables that scheme at every verifier from the next
  deploy;
- operational overrides can only narrow the list, never widen it: `PURSER_CRYPTO_DISABLE` (`kind:id,kind:id`) and
  `PURSER_CRYPTO_POLICY_FILE` (intersected with the list). A malformed override refuses **every** scheme of every kind;
- an id the code does not implement (`KNOWN_SCHEMES`) is refused at load. A versioned id never changes its meaning.

Hybrid suites need **all** their legs (AND, never OR), so a suite falls only when every family in it falls. The suite
identifiers are registered in Section 15.4.

## 13. Security properties

### 13.1 The adversary

The adversary is Dolev-Yao. It controls the network, Purser Cloud's database (every row: terms, the hash column,
approval rows, status, stored signatures, co-signature rows, payees) and the deployment (it can run its own code with the
Worker's secrets, sign key-log heads, append to the log and serve a forked one). It can ask the CFO's device and the
notaries for anything, and it chooses the terms the CFO is shown. With a quantum computer it breaks every classical key
(ES256, Ed25519, X25519).

It does **not** hold: the CFO's device (both legs), the notaries' keys, the TPM that holds the bank credential and runs
the measured guard, the genesis pin, or the witness's and the CFO's devices' view of the key log.

### 13.2 Properties

Each property is checked by at least one formal model (Appendix B). S1 to S7 are the invariants of the TLA+ model
(`formal/PurserApproval.tla`, model-checked by TLC within stated bounds). P1 to P6 are the lemmas of the Tamarin model
(`formal/tamarin/pap1.spthy`, proved symbolically for an unbounded number of sessions).

| Id | Property | Where |
|---|---|---|
| **S1** | Every transfer at the bank has terms that the CFO's device approved. | TLA+ `S1_OnlyCfoApprovedTermsPaid` |
| **S2** | At most one transfer per bill. | TLA+ `S2_NeverPaidTwice` |
| **S3** | A tier B transfer has a real co-signature of N1 or N2 over its terms; a tier C transfer has co-signatures of 2 distinct notaries. | TLA+ `S3_QuorumBehindEveryPayment` |
| **S4** | No guard pass ever used a key that is not active in the **witnessed** key log. | TLA+ `S4_OnlyLoggedKeysAuthorise` |
| **S5** | With classical forgery possible, a transfer authorised while the tenant was hybrid has terms that the CFO approved. | TLA+ `S5_QuantumSafeForHybrid` |
| **S6** | After the tenant went hybrid, every guard pass carried a verified ML-DSA leg of a hybrid key in the witnessed log (no downgrade). | TLA+ `S6_NoDowngrade` |
| **S7** | No payment to a new payee leaves inside its cooling-off period or after the CFO vetoed it. | TLA+ `S7_NewPayeeCoolsOff` |
| **P1** | No execution without the CFO's signature over exactly those terms, unless **both** legs of the CFO's key are broken. | Tamarin `cfo_signature_over_exact_terms` |
| **P2** | No execution without a quorum of two **distinct** notaries, each of which co-signed exactly these terms (or had both legs of its key broken). | Tamarin `notary_quorum_of_distinct_notaries` |
| **P3** | No replay: one approval of terms pays at most once, and its request id is inside the signed terms. | Tamarin `no_replay` |
| **P4** | A classical-leg compromise alone does not suffice: with **every** classical key broken (the CFO's ES256 and every notary's Ed25519) and the CFO's ML-DSA leg intact, every payment has the CFO's approval of exactly its terms. | Tamarin `classical_compromise_alone_insufficient` |
| **P6** | A notary is not the oracle that turns a forged ES256 signature into a co-signature: with every classical key broken and the CFO's ML-DSA leg intact, a notary co-signs only terms that the CFO approved. | Tamarin `notary_cosigns_only_cfo_approved_terms_under_classical_break` |
| **P5** | **No single party can move money** to a payee that the CFO did not enrol: not the Cloud (database, deployment, network), not the CFO's device (tricked or broken), not one notary. It takes both legs of two distinct notaries' keys. | Tamarin `no_single_party_pays_a_new_payee` |

Taken together, P1 and P2 say that every payment carries the participation (an honest signature, or the full
compromise of a key) of at least three distinct parties: the CFO and two notaries. The Cloud, the database and the network
count for none of them. P5 bounds what remains if the CFO's device alone is compromised: payments to payees that the CFO
already enrolled with the notaries, within the limits the notaries enforce. Below the first tier (the CFO's solo limit),
no notary is involved, and only P1, P3 and P4 apply.

## 14. Security considerations

### 14.1 Assumptions

1. **The measured guard.** The bank is reached only through the measured executor, which holds the bank credential in a
   TPM and runs the reviewed guard. Without this assumption, an attacker who controls the deployment pays anything
   (TLA+ `ApprovalExp_no_tpm` finds the violation of S1). Purser Cloud's own Worker holds a sandbox key, and the TPM-bound
   executor is the design for live money (docs/security/confidential-engine.md).
2. **The pins.** The genesis pin and the CFO's devices' and witness's view of the key log are outside the attacker's
   reach. Whoever can change the pin **and** the ledger can introduce a notary policy.
3. **The rail's idempotency.** At most one transfer per request id. P3 rests on it; the Tamarin mutation
   `MUT_NO_BANK_DEDUP` falsifies P3 without it.
4. **The CFO watches.** An operator-enrolled key (a recovery) cools off, and the CFO vetoes a rogue one in time. Key
   transparency makes a rogue key **visible**; it does not stop it. Above the solo limit, the notaries still refuse it
   (TLA+ `ApprovalUnwatched` holds; `ApprovalExp_cfo_not_watching` shows the assumption carries S1 at tier A).
5. **Primitives.** SHA-256 is collision and preimage resistant. ML-DSA (FIPS 204) is EUF-CMA. ES256 and Ed25519 are
   EUF-CMA against classical adversaries only.
6. **What the CFO sees.** The device signs the terms it shows. A swapped page can get terms signed that the CFO did not
   mean. P1 and S1 count such terms as approved. What bounds them is the notaries' payee allow-list (P5), the new-payee
   cooling-off (S7) and the payee check signed into v2 terms.

### 14.2 What is classical

- **The ES256 leg** of every passkey, and the RS256 passkeys that are still accepted. Against a quantum adversary,
  approvals of a **classical** tenant are forgeable (TLA+ `ApprovalExp_quantum_classical`). S5 and P4 hold only for hybrid
  tenants.
- **Sign-in** (`purser/signin/v1`) is classical. A forged sign-in gives a session, which approves nothing.
- **The witness's Ed25519 cosignatures** (its ML-DSA-44 mode is the default).
- **The key-log heads, notary co-signatures and link messages** are hybrid and stand while either half stands. Their
  Ed25519 halves are classical.
- **Shared fraud intelligence** (`psi-suite`) uses a classical VOPRF over ristretto255, carried in X-Wing.
- **Transport:** WireGuard's handshake is X25519. TLS is X25519MLKEM768 where both ends offer it. The link (Section 9.7) does not
  rely on either.

### 14.3 Residual risks

- **An XSS or a compromised dependency** in the console's origin can obtain a PRF output during a ceremony, and with it
  the default leg's seed. The leg is then as strong as that origin, not as the hardware.
- **The browser cannot zero everything:** library buffers and engine copies of the seed may outlive a signature.
- **Liveness:** an attacker who controls the database can always stop a payment. Refusal is the safe outcome, and PAP-1
  does not claim liveness under attack.
- **Bounds and abstraction:** the TLA+ results hold within their bounds (one payment, three terms, two attacker steps).
  The Tamarin model abstracts the key log and the policy chain as authentic pins, and time (expiry, cooling-off) as absent
  (Appendix B).
- **The witness's cosignature is not yet checked by the guard.** The guard checks consistency with the last head it
  saw. A fork shown only to Purser is detected when the heads reach the witness or the CFO's devices.
- **Below the solo limit**, the CFO's device alone approves, by design.

## 15. Registries

These registries are maintained in this document and in the code. A new value is added by a reviewed change to both,
and `test/pap-vectors.test.ts` fails while the two disagree.

### 15.1 Challenge tags and hash prefixes

| Value | Use | Defined in |
|---|---|---|
| `purser/approve/v1` | every passkey decision over a hash (Section 6) | `src/lib/challengeDomain.ts` |
| `purser/signin/v1` | sign-in, step-up, enrolment proof | `src/lib/challengeDomain.ts` |
| `purser/confirm/v1` | the second-channel confirmation | `src/policy/secondChannel.ts` |
| `purser/key-rotation/v1` | the CFO's passkey over a key rotation | `src/crypto/rotation/event.ts` |
| `kit11 reject v1` (with a trailing space) | rejection hash prefix | `src/lib/terms.ts` |
| `purser.pq-leg.bind/v1` | leg binding | `src/passkey/pqLeg.ts` |
| `purser.pq-leg.revoke/v1` | leg removal | `src/passkey/pqLeg.ts` |
| `purser.approval-key.endorse/v1` | key endorsement | `src/keylog/entry.ts` |
| `purser.approval-key.revoke/v1` | key revocation | `src/keylog/entry.ts` |
| `purser/pq-approval-key/v1` | PRF input label | `src/passkey/pqShared.ts` |
| `purser/pq-approval-key/wrap/v1` | HKDF info of the leg's wrapping key | `src/passkey/pqShared.ts` |
| `purser/pq-approval-key/aad/v1` | AES-GCM AAD tag of the wrapped seed | `src/passkey/pqShared.ts` |
| `purser.notarize/v2` | the notarize request's wire version | `src/notary/client.ts`, `notary/src/notarize.ts` |
| `purser.notary.partner-cosign/v2` | the partner cosign request's wire version | `src/notary/partners.ts`, `notary/src/partner.ts` |
| `purser:payout:1:` | attempt-0 request id prefix | `src/payouts/requestId.ts` |
| `purser:replacement:1:` | later attempts' request id prefix | `src/payouts/requestId.ts` |
| `kit11.approval-terms/v1`, `kit11.approval-terms/v2` | terms schemas | `src/lib/terms.ts` |
| `purser/intent/v1` | an agent run's intent commitment, SHA-256(tag ‖ salt ‖ prompt as sent) | `src/evidence/intent.ts` |

### 15.2 Signing contexts (prefix ‖ 0x00, and the FIPS 204 context string)

| Context | Signed record | Defined in |
|---|---|---|
| `purser.notary/v1` | a notary's co-signature | `src/notary/cosignature.ts`, `notary/src/cosign.ts` |
| `purser.notary/policy/v1` | a notary's policy receipt | same |
| `purser.notary.partner/v1` | a partner notary's co-signature | `src/notary/partners.ts` |
| `purser.notary.partner/enrolment/v1` | a partner notary's receipt | same |
| `purser.notary-link/v1` | a link message | `src/notary/link.ts` |
| `purser.transparency-statement.hybrid/v1` | the hybrid co-signature on a transparency statement logged in Rekor | `src/transparency/hybridCosign.ts` |
| `purser.dispute-evidence/v1` | a payment's dispute evidence pack, ML-DSA beside Ed25519 by the audit checkpoint key | `src/evidence/disputePack.ts` |
| `purser.payment-dossier/v1` | a payment's whole authorisation dossier, by the audit checkpoint key, ML-DSA beside Ed25519 when the key has that half | `src/dossier/signature.ts` |
| `purser.keylog.entry/v1` | (schema) an approver-key log entry | `src/keylog/entry.ts` |
| `purser.keylog.head/v1` | an approver-key log head | `src/keylog/head.ts` |
| `purser.approval-log.head/v1` | an approval log head | `src/approvallog/log.ts` |
| `purser.checkpoint/v1` | an audit checkpoint | `src/audit/pq.ts` |
| `purser.signed-manifest/v1` | a signed manifest | same |
| `purser.checkpoint-intent/v1` | a money row's intent | same |
| `purser.proof-bundle/v2` | the engine's countersignature of a proof bundle | same |
| `purser.code-manifest/v1` | a deploy's code manifest | same |
| `purser.engine-image-manifest/v1` | the measured engine's image manifest | same |
| `purser.key-rotation/v1` | a key rotation | same |
| `purser.key-rotation.head/v1` | a key-rotation log head | same |
| `purser.head-log/v1` | the head log's own checkpoint, beside its Ed25519 signature | same |
| `purser.agents-night/v1` | the nightly agent run's record | same |
| `purser.agent-request/v2` | an agent's request envelope | `src/crypto/agentIdentitySuite.ts` |
| `purser.agent-offer/v2` | an agent's offer envelope | same |
| `purser.agent-key-rotation/v1` | an agent key rotation | same |
| `purser.agent-attestation/v1` | an AP2 capability statement | same |
| `purser.ap2-mandate/v1` | an AP2 mandate | same |
| `purser.ai-provenance/v1` | an AI provenance record | same |

### 15.3 Post-quantum leg kinds

| AAGUID | Kind |
|---|---|
| `42b68eaf-284d-4e0a-a383-f0e7e8885558` | console worker (ML-DSA-87, unlocked by PRF) |
| others | `PQ_LEG_KINDS` in `src/passkey/pqLegGuard.ts` (PQ Authenticator, PQ key host, app enclave, Purser Key emulator) |

### 15.4 Suite identifiers (the crypto-agility switch)

Status: **allowed** (on `CRYPTO_ALLOW_LIST`), or **known, off** (implemented, refused everywhere).

| Kind | Identifier | Status |
|---|---|---|
| `passkey-alg` | `-50` (ML-DSA-87), `-49` (ML-DSA-65), `-48` (ML-DSA-44), `-7` (ES256), `-257` (RS256) | allowed |
| `record-suite` | `ed25519+ml-dsa-65` (first for new chains), `ed25519+ml-dsa-87`, `ed25519` | allowed |
| `anchor-seal-suite` | `purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1` (first since 4 Dec 2026), `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1`, `purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1` | allowed |
| `anchor-seal-suite` | `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1`, `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1` (pre-standard) | known, off |
| `anchor-seal-suite` | `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1`, `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1`, `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1`, `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1` | known, off (experimental) |
| `sealed-format` | `v4`, `v3`, `v2`, `v1` | allowed |
| `challenge-version` | `v1` (Section 6), `v0` (before 1 Dec 2026 only) | allowed |
| `tls-group` | `X25519MLKEM768` | allowed |
| `pq-encryption-suite` | `purser.pqenc/x-wing-aes256gcm/v1`, `purser.pqenc/local-aes256gcm/v1` | allowed |
| `pq-encryption-suite` | `purser.pqenc/x-wing+hqc-256-aes256gcm/v1`, `purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1` (pre-standard), `purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1`, `purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1` (experimental), `purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1` (CNSA 2.0, opt-in) | known, off |
| `psi-suite` | `purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1` | allowed |
| `agent-suite` | `purser.agent-id/ed25519+ml-dsa-65/v1`, `purser.agent-id/ed25519+ml-dsa-87/v1`, `purser.agent-id/ed25519/v1` | allowed |
| `threshold-signature` | `purser.thmldsa/ml-dsa-44/v0`, `purser.thmldsa/ml-dsa-65/v0`, `purser.thmldsa/ml-dsa-87/v0` | known, off (research prototype) |
| `pq-channel-suite` | `purser.pqchannel/x-wing-ratchet/v1` | allowed |
| `fhe-scheme` | `purser.fhe/bfv-n16384-q410-t65537/v1` | allowed, and off unless `FHE_PROTOTYPE_ENV=1` |
| `notary-link` | `purser.notary-link/x-wing+ed25519+ml-dsa-65/v1` | allowed |
| `artifact-signature` | `hss-lms-sha256` | allowed |
| `artifact-signature` | `fn-dsa-512`, `falcon-512-round3` (pre-standard), `mayo-1-r3`, `uov-Is-pkc-skc-r3`, `sqisign-p324-3-r3`, `faest-128s-r3` (experimental) | known, off |
| `icc-mle` | `purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1` (preferred), `purser.icc-mle/rsa-oaep-jwe/v1` | allowed |
| `mpc-tls-proof` | `purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0` | allowed, and off unless the prototype's environment flag is set |
| `pq-channel-auth` | `purser.pq-channel/ed25519+ml-dsa-65/v1` (Purser's own channels: each end signs the TLS exporter, or the request, with Ed25519 and ML-DSA-65 under a pinned key; off refuses every proof, never falls back to classical) | allowed |
| `session-mac` | `pcs/hmac-sha256`, `pca/hmac-sha256` (Purser Cloud's session and access tokens, named by their prefix; off refuses every such token before it is checked) | allowed |
| `terms-hash` | `sha256` (the SHA-256 of the canonical terms, `terms_sha256`; off, no terms are hashed, so nothing is approved or paid) | allowed |

The notary co-signature scheme `ed25519+ml-dsa-65` is fixed in PAP-1 version 1 and is not on the switch. A change to it
is PAP-2.

## 16. References

### 16.1 Normative references

- [FIPS180-4] NIST, "Secure Hash Standard (SHS)", FIPS 180-4, 2015.
- [FIPS186-5] NIST, "Digital Signature Standard (DSS)", FIPS 186-5, 2023.
- [FIPS204] NIST, "Module-Lattice-Based Digital Signature Standard", FIPS 204, 2024.
- [FIPS205] NIST, "Stateless Hash-Based Digital Signature Standard", FIPS 205, 2024.
- [RFC2119] Bradner, S., "Key words for use in RFCs to Indicate Requirement Levels", BCP 14, RFC 2119, 1997.
- [RFC8174] Leiba, B., "Ambiguity of Uppercase vs Lowercase in RFC 2119 Key Words", BCP 14, RFC 8174, 2017.
- [RFC4648] Josefsson, S., "The Base16, Base32, and Base64 Data Encodings", RFC 4648, 2006.
- [RFC5869] Krawczyk, H., Eronen, P., "HMAC-based Extract-and-Expand Key Derivation Function (HKDF)", RFC 5869, 2010.
- [RFC8032] Josefsson, S., Liusvaara, I., "Edwards-Curve Digital Signature Algorithm (EdDSA)", RFC 8032, 2017.
- [RFC8785] Rundgren, A., Jordan, B., Erdtman, S., "JSON Canonicalization Scheme (JCS)", RFC 8785, 2020.
- [RFC9053] Schaad, J., "CBOR Object Signing and Encryption (COSE): Initial Algorithms", RFC 9053, 2022.
- [RFC9162] Laurie, B., Messeri, E., Stradling, R., "Certificate Transparency Version 2.0", RFC 9162, 2021.
- [RFC9180] Barnes, R., et al., "Hybrid Public Key Encryption", RFC 9180, 2022.
- [RFC9964] "ML-DSA for JOSE and COSE" (COSE algorithm identifiers -48, -49, -50; AKP key type).
- [SP800-38D] NIST, "Galois/Counter Mode (GCM) and GMAC", SP 800-38D, 2007.
- [WebAuthn] W3C, "Web Authentication: An API for accessing Public Key Credentials, Level 3" (including the PRF
  extension, section 10.1.4).
- [XWING] Connolly, D., Schwabe, P., Westerbaan, B., "X-Wing: general-purpose hybrid post-quantum KEM",
  draft-connolly-cfrg-xwing-kem.

### 16.2 Informative references

- [RFC8554] McGrew, D., Curcio, M., Fluhrer, S., "Leighton-Micali Hash-Based Signatures", RFC 8554, 2019; NIST SP 800-208.
- [TLOG-COSIG] C2SP, "tlog-cosignature", c2sp.org/tlog-cosignature.
- [KEYTRANS] IETF KEYTRANS working group, "Key Transparency Architecture".
- [AP2] "Agent Payments Protocol" mandates (docs/security/agent-attestation.md).
- [TAMARIN] Meier, S., Schmidt, B., Cremers, C., Basin, D., "The TAMARIN Prover for the Symbolic Analysis of Security
  Protocols", CAV 2013.
- [TLA] Lamport, L., "Specifying Systems", 2002; TLC model checker.
- [CIRG1] CIRG statement 1, "designing agile systems so that individual schemes can be replaced quickly",
  https://cirg.org/statements/1/.
- Purser's own records: docs/evidence/formal-model.md (the TLA+ results), docs/security/approval-notary.md,
  docs/security/key-transparency.md, docs/security/post-quantum.md, docs/security/pq-passkey.md,
  docs/security/partner-notaries.md, docs/security/key-rotation.md.

## Appendix A. Test vectors

`docs/spec/pap-1-vectors.json` holds **42 vectors**: for each of 3 sets of terms (tier A v1, tier B v2 with a payee
check, tier C with characters to escape), it gives the canonical terms, `terms_sha256`, the challenge and its input,
the rejection hash, the ES256 leg (authenticator data, signed bytes, signature, assertion) and the ML-DSA-87 leg (the same),
the notary tier and co-signature bytes, each counted notary's co-signature, the notary request digest and the link message
digest. It also gives the sign-in challenge, the leg binding and its wrap, the leg removal, the notary policy, its
genesis pin and receipts, a partner co-signature, the key-log entry, leaf, root and signed head, an endorsement and a
revocation, three request ids of one bill, and the AP2 signing bytes. The keys are derived from public labels (SHA-256 of
`PAP-1 test vector: <label>`). They are test keys and sign nothing else.

Every value is computed by Purser's own functions (`scripts/pap-vectors.ts`). `test/pap-vectors.test.ts` (1) requires
the code to compute the committed file exactly, (2) re-derives the byte layouts of this document with `node:crypto` alone,
and (3) requires this document to quote the values below.

**A.1, tier A terms (`tier-a-invoice-v1`).** Canonical terms (UTF-8, 306 bytes):

```
{"amount":"250.00","beneficiary_id":"ben_test_0001","currency":"EUR","expires_at":"2026-12-05T09:00:00Z","invoice_no":"TEST-INV-001","kind":"invoice_payment","proposal_id":"P-0001","schema":"kit11.approval-terms/v1","transfer_request_id":"a52db710-ee63-51f5-bc94-c80e6c27092a","vendor":"Test Supplier One"}
```

| Value | |
|---|---|
| request id (attempt 0 of the bill) | `a52db710-ee63-51f5-bc94-c80e6c27092a` |
| `terms_sha256` | `d89e17f3cd133d6be6ee3f210a711d50d248f7cf847a403b340ea7ad65642f56` |
| challenge input (`"purser/approve/v1"` ‖ 32 bytes) | `7075727365722f617070726f76652f7631d89e17f3cd133d6be6ee3f210a711d50d248f7cf847a403b340ea7ad65642f56` |
| challenge (hex) | `02fca345240714eca022c71deb162ac3973ee6107cea57f60ad1d1433e5e83d0` |
| challenge (b64u, what WebAuthn signs) | `AvyjRSQHFOygIscd6xYqw5c-5hB86lf2CtHRQz5eg9A` |
| rejection hash | `b31e4c5df14450852e69557bb151882d620de157697c9cd4cf91fcabfde15472` |
| ES256 leg authenticator data | `bd99b28ab6f72234f7155d1bfb3e5bfde2beecf2963fa535210af23f522952331d00000000` |
| ML-DSA-87 leg authenticator data (ED flag, `{"purser-uv":"prf"}`) | `bd99b28ab6f72234f7155d1bfb3e5bfde2beecf2963fa535210af23f522952339d00000000a1697075727365722d757663707266` |

Both legs' `clientDataJSON`:

```
{"type":"webauthn.get","challenge":"AvyjRSQHFOygIscd6xYqw5c-5hB86lf2CtHRQz5eg9A","origin":"https://approve.example","crossOrigin":false}
```

**A.2, the notary policy.** It pins the CFO's ES256 passkey and its ML-DSA-87 leg (`bound_to` the passkey), with
`policy.hybrid` `"required"`. Genesis pin (`policy_sha256` of version 1):
`2652058ae6ae5b212f4d38aa998864902a6de13a3c6e9cc0fa37e1ebc1da9099`. Tier B terms (`tier-b-supplier-v2-payee-check`)
have `terms_sha256` `4c1fe05c522b1400f00ebced9447984c078984f4b92e9047bc4db1287a820bc9`. Their co-signature message
begins `7075727365722e6e6f746172792f7631 00 4c1fe0…`. Their v2 notary request (both legs, `hybrid_required` true) has
the digest `26a55f71ee08ff2982f543db42784c0343004d2c2b62cfcab5b6dc458a2da0c9`. The generator also runs the notary's
own rule over each vector: both legs are accepted, and the ES256 leg alone is refused.

## Appendix B. Formal analysis

### B.1 Symbolic proof (Tamarin)

`formal/tamarin/pap1.spthy` models the approval and notary flow against a Dolev-Yao adversary that controls the
network, the database and the deployment (Section 13.1). The CFO's key has two independent legs (`sign`, `pqsign`), and
every leg of every key can be broken separately. The CFO's device also serves the attacker as an oracle for sign-in,
rejection and leg binding. Run with `bash formal/tamarin/run.sh` (Tamarin 1.10.0, Maude 3.5); the output is in
`formal/tamarin/output/`.

| Lemma | Kind | Result |
|---|---|---|
| `executable` | exists-trace (sanity) | verified |
| `executable_with_every_classical_key_broken` | exists-trace (sanity) | verified |
| `cfo_signature_over_exact_terms` (P1) | all traces | verified |
| `classical_compromise_alone_insufficient` (P4) | all traces | verified |
| `notary_quorum_of_distinct_notaries` (P2) | all traces | verified |
| `no_replay` (P3) | all traces | verified |
| `no_single_party_pays_a_new_payee` (P5) | all traces | verified |
| `notary_cosigns_only_cfo_approved_terms_under_classical_break` (P6) | all traces | verified |

Each mutation removes one check, and Tamarin must then **falsify** the lemma that check carries:

| Mutation (`-D=`) | Check removed | Falsified |
|---|---|---|
| `MUT_CLASSICAL_ONLY` (with `MUT_NOTARY_CLASSICAL_CFO`) | every post-quantum leg | P4 |
| `MUT_TRUST_HASH_COLUMN` | the guard recomputing `terms_sha256` | P1 |
| `MUT_SAME_NOTARY_TWICE` | counting distinct notaries | P2 |
| `MUT_NO_ALLOWLIST` | the notaries' payee allow-list | P5 |
| `MUT_NO_BANK_DEDUP` | the rail's one transfer per request id | P3 |
| `MUT_NOTARY_CLASSICAL_CFO` | the notaries' check of the CFO's ML-DSA leg (deviation D1, before it was closed) | P6 |

What the symbolic model abstracts: the key log and the policy chain are modelled as authentic pins (their own
mechanisms are in the TLA+ model and in Sections 8 and 9). Time is not modelled, so expiry, cooling-off and the cancel
window are absent. There is one tier, which needs 2 distinct notaries. Hashes and signatures are perfect (symbolic). P3
rests on the rail assumption of Section 14.1.

### B.2 State machine (TLA+)

`formal/PurserApproval.tla` with `formal/ApprovalGuard.tla` checks S1 to S7, plus the ledger half of exactly-once
(`LedgerKnowsEverySend`) and liveness (`Completes`). It covers hybrid legs and upgrade, the three tiers, key
transparency with forks, cooling-off, crashes, lost messages and timeouts. Each control has a mutation that TLC must
catch. Results and bounds: docs/evidence/formal-model.md. The guard operator's verdicts are replayed against the code
(`test/formal-approval-conformance.test.ts`).

## Appendix C. Deviations of the implementation

None is open.

**D1 (resolved, 4 December 2026): the notary request carried only the passkey table's assertions.** Before this fix,
`src/notary/client.ts` sent only the rows of `passkey_assertions`, while a bound leg's assertion is stored in
`pq_leg_assertions`. The enrolment did not pin legs either. A notary therefore checked the CFO on the classical leg
alone, and an enrolment that pinned an ML-DSA key could never be satisfied. The guard still required the ML-DSA leg, so
P1 and P4 held, but P6 did not (Tamarin mutation `MUT_NOTARY_CLASSICAL_CFO` falsifies it). Now:

- the enrolment pins each passkey's bound leg (`bound_to`) and the guard's hybrid signal (`policy.hybrid`);
- the request (wire version `purser.notarize/v2`; partners `purser.notary.partner-cosign/v2`) carries each leg's
  signature beside its passkey's, together with `hybrid_required`;
- the notary, the partner notary and Purser's policy-chain check (`cfoApproval`, `src/notary/policyChain.ts`) apply the
  rule of Section 9.3, step 5.

Tests: `test/notary-service.test.ts` (both legs of each CFO signature), and the partner conformance kit
(`src/notary/conformance.ts`: the ES256 signature alone, an ML-DSA leg over other terms, a leg from another key,
another tenant's leg, a v1 request, and both legs valid).

## Appendix D. How to cite

> agamemnon-coder, "PAP-1: The Purser Approval Protocol, Version 1", draft-purser-pap-01, Purser project, 4 December
> 2026. https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/spec/pap-1.md

```bibtex
@techreport{purser-pap1,
  author      = {{agamemnon-coder}},
  title       = {{PAP-1}: The {Purser} Approval Protocol, Version 1},
  institution = {The Purser project},
  type        = {Protocol specification},
  number      = {draft-purser-pap-01},
  year        = {2026},
  month       = dec,
  url         = {https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/spec/pap-1.md},
  note        = {Test vectors: docs/spec/pap-1-vectors.json; symbolic proof: formal/tamarin/pap1.spthy}
}
```
