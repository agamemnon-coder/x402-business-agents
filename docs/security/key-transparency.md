# Key transparency: the keys that can approve, in a log nobody can quietly rewrite

Purser's CFO approves a payment by signing the SHA-256 of its exact terms with a passkey. The execution guard checks
that signature against the approval key on record before any money moves. This page covers the record itself: who
decides which keys are "on record", and how a company can see that nobody added or swapped one behind its back.
Test money only. Since 4 December 2026.

## The problem

Before this change, the approval keys lived in one table in the company's database. Each key carried an enrolment seal:
a MAC keyed with a Worker secret. That stopped a person who could only write the database. It did not stop a cloud
compromise: whoever controls Purser Cloud's database and its secrets can add a key, or swap a key's public half, and
seal it again. From then on every "valid" approval could be the attacker's, and nobody outside Purser could tell.

Messaging apps faced the same problem with their key directories. They answered it with key transparency:

- [Apple's iMessage Contact Key Verification](https://security.apple.com/blog/imessage-contact-key-verification/):
  account keys sit in an append-only log. Each device checks inclusion and consistency itself, and monitors its own
  account against that log. A mismatch shows the user an error or a notification.
- [WhatsApp key transparency (AKD)](https://engineering.fb.com/2023/04/13/security/whatsapp-key-transparency/): an
  auditable key directory with append-only proofs.
- The IETF KEYTRANS architecture draft, as summarised at
  [witnesses.now](https://witnesses.now/prior-art/key-transparency/), makes one point: a client that only compares
  the log against its own past view cannot detect a fork shown to someone else. Fork detection needs a third party,
  such as a witness, or clients that compare notes.

Purser now does the same for approval keys.

## What is built

| Part | Where | What it does |
|---|---|---|
| The log | [src/keylog/log.ts](../../src/keylog/log.ts), [src/keylog/entry.ts](../../src/keylog/entry.ts) | One append-only log per company, with an entry per key event (`enrol`, `replace`, `revoke`). Each entry holds: the company's blinded log id; its place (`seq`); the credential id; the key's fingerprint (SHA-256 of its SPKI); its algorithm (ES256, RS256, ML-DSA-44/65/87); the key itself (COSE and SPKI, with its relying party); the time; and what authorised the event. Stored in the company's own SQLite (the Durable Object's). Every row and every query carries the tenant id. |
| The tree | [src/keylog/merkle.ts](../../src/keylog/merkle.ts) | RFC 9162 (CT 2.0): SHA-256, `0x00` leaf and `0x01` node prefixes, split at the largest power of two. Provides inclusion proofs and consistency proofs. Checked against RFC 6962's reference roots. |
| Signed tree heads | [src/keylog/head.ts](../../src/keylog/head.ts) | `{log, size, root, ts}`, signed with Ed25519 and ML-DSA-65 (FIPS 204, context `purser.keylog.head/v1`). A head is valid only when both signatures verify against the pinned keys. The log key belongs to the company and is derived from the Worker secret `PURSER_CLOUD_CHECKPOINT_KEY` with its own salt (`purser.keylog/v1`). No new secret, and it is not the checkpoint key. |
| Who may authorise what | [src/keylog/replay.ts](../../src/keylog/replay.ts) | `first_key` is valid only as entry 0. Any later key needs `approver_key`: a WebAuthn assertion, with the user verified, over `endorsementHash(new id, fingerprint)`. It must come from a key that the log holds active and past its cooling-off. Anyone holding the log can check it with the key the log carries. `operator` covers the existing ways that need no key signature: a second owner's co-signature, a recovery by two platform admins, a restart, or keys adopted when the log started. An operator entry is named as such, carries its cooling-off (`not_before`) inside the signed entry, and is told to every owner. A revocation is always applied, because it only takes power away. |
| The guard | [src/policy/signedApproval.ts](../../src/policy/signedApproval.ts) via `keyLogRefusal` | Before money moves, the execution guard counts a passkey's signature only if all of these hold: (1) the latest signed head covers the key's enrolment, with a verified inclusion proof; (2) that head is consistent with the last head the guard saw (in memory, and anchored in D1 outside the company's SQLite); (3) the enrolment counts; (4) the log has not revoked the key (for a payment already under way: not revoked before it signed); (5) the key is past its `not_before`; (6) the database's public key under that credential id is the one the log enrolled. |
| The enrol point | [src/engine/host.ts](../../src/engine/host.ts) `passkeyFinish` via [src/keylog/hooks.ts](../../src/keylog/hooks.ts) | The key and its log entry commit in one transaction, or neither does. An enrolment the log refuses is not made. `revokeKey` and `forgetPasskey` log the revocation in their own transaction. |
| Purser Cloud | [cloud/src/keylog/setup.ts](../../cloud/src/keylog/setup.ts) | Switched on per company with the Worker secret, and off without it, exactly like the checkpoints. After each engine action, the cloud: hands new heads to the witness; posts each new head to the company's signed webhook (`keylog.head`); moves the D1 anchor up, never down; tells every owner about each new key event (`approval_key.logged`); and records each alarm (fork, rollback, tampered entry, bad head, an approval key the database holds but the log does not, a refused key event, and `hybrid_not_on`: hybrid approvals are required but the company's only post-quantum legs belong to keys enrolled on an operator's word, which never turn them on; see [pq-passkey.md](pq-passkey.md)) as a critical `integrity.alarm`, told to every owner (`keylog.alarm`). |
| The witness hand-off | [cloud/src/keylog/witness.ts](../../cloud/src/keylog/witness.ts) | `onKeyLogHead(fn)` registers the outside witness (built on its own branch). Each new head goes to it with the log's public keys, blinded: no tenant id, no entry, no person. |
| The console | [cloud/src/keyLogView.ts](../../cloud/src/keyLogView.ts) | The page of the logs (`#/approval-log`, a button in Settings while a log is on) has a card titled **"These are all the keys that can approve for you"**, built from the log. Keys that cannot approve are listed with the reason, and keys found in the database but missing from the log are listed in red. The browser keeps the last head it saw and checks the consistency proof itself (WebCrypto), as each Apple device does for its own account. A fork shows in red whatever the server says, and key events since the last look are counted. |
| The API | `GET /v1/engine/keylog` | Returns the head, every entry, each key with `can_approve`, the unlogged keys, and the proofs asked for: `?from=<size>` for a consistency proof, `?credential=<id>` for an inclusion proof. It reads only, and only for the caller's own company. |
| The SDKs | [sdk/typescript/src/keylog.ts](../../sdk/typescript/src/keylog.ts) (`purser-client/keylog`), [sdk/python/purser_client/keylog.py](../../sdk/python/purser_client/keylog.py) | `checkKeyLog(answer, { pins, previous, mlDsa65 })` checks both signatures on the head (ML-DSA-65 through a verifier you pass in), recomputes the root, checks the consistency proof from the head you kept, checks that each entry is yours and in its place, and replays the authorisations: ES256 and RS256 endorsements are checked directly, and ML-DSA ones with a verifier you pass in. It answers with the keys that can approve. `checkInclusion` refuses another log's entry. The Python verifier checks the tree, consistency and log id with the standard library, and checks signatures with a function you pass in. |

## Threat model

**What it stops:**

- **A silent key added to the database.** A passkey row written straight into the company's SQLite, even with a
  valid enrolment seal, has no log entry under a signed head. Its approvals are refused by the execution guard
  (`... is not in the company's key log`). It is listed as unlogged, and every owner is alarmed.
- **A key swapped under an enrolled key's id.** The log holds the enrolled key's fingerprint, so the guard refuses
  the swapped key (`the database's public key for it is not the one the key log enrolled`).
- **A revoked key set active again.** The log holds the revocation. Approvals not yet begun are refused.
- **An entry added without a signed head.** A database writer cannot sign a head, so the guard refuses the whole log
  as tampered (`it holds 1 entry no signed tree head covers`) until it is put right. No key counts meanwhile.
- **A changed entry.** It no longer hashes to the signed root. The log is refused as tampered, and its inclusion proof
  fails.
- **A log cut back** (a database restored from before a key event) below the head the guard last saw. This is a
  rollback: refused and alarmed. The D1 anchor keeps the last head across restarts.
- **A forked log**, rewritten and even re-signed with the log key. It is not consistent with the head the guard, the
  CFO's device or an SDK saw before. It is refused and alarmed, and the console shows it in red.
- **A key enrolled with no approver's signature.** Beyond the first key, an enrolment needs an active key's signature,
  checkable from the log alone. An operator-word enrolment approves nothing before its cooling-off, and that limit is in
  the signed entry, not just in the engine's own table.
- **Another company's log, entry or proof.** The log id is blinded per company and sits in every entry and head.
  Another company's head is "another log's", and its entries fail `checkInclusion`. Every store query carries the
  tenant id, and rows of another tenant in the same tables are never read.

**What it does not stop:**

- **The first key.** Trust on first use: whoever enrols a company's very first key is believed. The same applies when
  the log starts for a company that already has keys (the oldest becomes `first_key`, the others `adopted`). Every owner
  is told about each of these, and the console lists them.
- **A compromised CFO device.** A phone that signs what an attacker shows it will sign an endorsement too. The log
  records that faithfully. Key transparency shows such a key to every owner. It cannot tell that the person did not
  mean to add it.
- **Operator enrolments.** A second owner's co-signature, a two-admin recovery and a restart are not key signatures.
  They are logged as `operator` with a cooling-off, and every owner is told. A strict client may refuse them, because
  the SDK reports `how`.
- **A split view with no outside party.** Whoever holds the Worker secret can sign heads. They could show the guard one
  history and a CFO device another. That is caught only by a party that kept an earlier head: the CFO's device, an SDK
  that pins heads, the company's webhook, or the outside witness once it cosigns. As the KEYTRANS architecture says,
  self-consistency alone cannot detect a fork. Until the witness cosigns and the guard checks that cosignature, the
  witness hand-off only publishes heads.
- **No witness is registered on `onKeyLogHead` yet** (checked 4 Dec, follow-up branch): nothing in the Worker calls
  it, so `publishKeyLogHead` hands each head to nobody (`handed: 0`). It is more than a registration. The witness that
  exists (`witness-server/`, C2SP tlog-witness) cosigns a C2SP checkpoint signed by a log key it pins, with a
  consistency proof from the last size it cosigned; a key-log head is a `TreeHead` signed by the log's Ed25519 and
  ML-DSA-65 keys. Wiring it needs: (1) the head as a C2SP checkpoint (origin per blinded log id, size, root), signed
  with a note key the witness pins; (2) the consistency proof from the witness's size, from the company's stored
  entries; (3) an outbound call from the Durable Object to the witness with a timeout, its 409 (size held) answered with
  a new proof; (4) the cosignature verified against the witness's pinned key and kept beside the head, so the guard
  (`keyLogRefusal`) can require it. Until then the company's webhook (`keylog.head`) and the D1 anchor are the outside
  copies.
- **Security keys** (the second factor for high-risk payments) are not in the log yet. A high-risk payment still needs
  a logged passkey, so an unlogged security key alone approves nothing. The `key_type` field already has
  `security_key`, so it can be logged by calling `logEnrolment` and checked with `keyLogRefusal` at its own verify point.
- **Post-quantum legs** (4 Dec review) are logged as `pq_approval_key`: bound on the engine's word `pq_bound` (the
  passkey and the leg both signed the binding; `logLegEnrolment`), replaced as a `replace`, and every revocation (its
  own signature, a rotation's end, the FIDO Metadata Service, its passkey stopping) as a `revoke`. The guard does not
  check a leg against the log yet (`keyLogRefusal` is asked for the passkey beside it), and a leg bound before the log
  was switched on is not adopted, so its revocation is not logged.
- **The runner** (a company's own Purser on its own machine) has no log secret and keeps the enrolment seal alone, as
  before.

## Operating it

- **Turning it on:** it is on in Purser Cloud wherever `PURSER_CLOUD_CHECKPOINT_KEY` is set. When a company's engine
  first opens with the log on, its active keys are logged and every owner is told (`approval_key.logged`).
- **Rotating the secret:** set the old value as `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS`, as for the checkpoints. When a
  company's engine opens and its latest head was signed by the old log key, the same tree (same size, same root) is
  signed again with the new key. The log id stays the one the log started with, because it is kept in D1. Every owner
  is told (`keylog.key_rotated`), and the re-signed head goes to the witness and the webhook. A client that pinned the
  old keys pins the new ones. Without the previous secret, the stored head does not verify under the new key: the log
  raises `bad_head` and no passkey approval counts until the previous secret is set.
- **Two secrets** (since 26 December, optional): with `PURSER_CLOUD_CHECKPOINT_PQ_KEY` set, the ML-DSA-65 half of the log's
  key comes from that one, so one leaked secret does not sign a head. The log is handed over once at the next start, and
  never back: once D1 saw a head of the new keys, one of the keys before counts no more. The webhook's `keylog.head` then
  carries `hand_over`, the new public keys signed with both of the old ones (`src/keylog/head.ts` `handOverHolds`), so a
  client that pinned the old keys can take the new ones from it.
- **Pinning (SDK):** fetch `GET /v1/engine/keylog` once. Keep `log_id` and `public_keys`, and after each check keep
  `{ size, root }` of the head. Pass them as `pins` and `previous` next time. Treat any reason `checkKeyLog` gives as an
  alarm.
- **An alarm:** a `keylog.alarm` (security event, webhook, e-mail) means no passkey approval counts until the log
  verifies again. Read the `kind`. A `fork` or `rollback` after a restore means the database is not the one the cloud
  last saw: compare it with a backup before doing anything else. One `rollback` is no such case: "no anchor for a key
  log of ... entries" says that D1 had no head to compare with, so the log is trusted as stored and approvals still
  count. What a person does after a restore: [runbook.md](../runbook.md#an-engine-that-came-back-with-another-key).

## Tests

- [test/keylog.test.ts](../../test/keylog.test.ts): the engine with the log on. Each refusal sits beside its success: a
  key written in, a key swapped, a revoked key set active again, an operator key before its cooling-off, an endorsement
  by an unlogged key, `first_key` after the first, a forged or self-made endorsement, a fork re-signed with the log key,
  a rollback, a tampered entry, an entry no head covers, another company's head, entry and proof. It also covers an
  ML-DSA passkey and the Python verifier.
- [test/cloud-keylog.test.ts](../../test/cloud-keylog.test.ts): Purser Cloud through its routes. Each company's log,
  anchor and blinded id are separate, and neither answer names the other's keys or tenant. The witness gets blinded
  heads only. Owners are told about key events, about a fork, and about an unlogged key.
- [test/keylog-merkle.test.ts](../../test/keylog-merkle.test.ts): RFC 6962's reference roots, every inclusion and
  consistency proof up to 24 leaves, and refusals. The SDK's copy gives the same answers.
- [test/console-keylog.test.ts](../../test/console-keylog.test.ts): the console card in both languages, and the
  device's own WebCrypto consistency check.
