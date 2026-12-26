# Key rotation: new keys introduced by the old ones, logged, witnessed, never weaker

Purser signs and checks money-path records with long-lived keys: the CFO's post-quantum approval leg, the approval
notaries' co-signing keys, each company's audit checkpoint keys, and the data keys a company's own KMS wraps (BYOK).
A key that never changes gives an attacker who steals it, or who one day breaks its algorithm, everything it ever
signed and everything it will sign. This page covers how those keys are replaced: on a schedule, on demand, and after
a compromise. Test money only. Since 4 December 2026.

The code: `src/crypto/rotation/` (the engine, its policy, the rotation log), `src/passkey/pqLegRotation.ts` (the CFO's
leg). The tests: `test/key-rotation.test.ts`, `test/pq-leg-rotation.test.ts`.

## What rotates, and how often

| Class | What it is | Crypto-period | Overlap | Who signs a rotation | May become |
|---|---|---|---|---|---|
| `approver-pq-leg` | the CFO's ML-DSA leg (`src/passkey/pqLeg.ts`), bound to the hardware passkey | 365 days | 14 days | the old leg, the new leg, and the hardware passkey it is bound to (the CFO's Face ID) | ML-DSA-65 or ML-DSA-87 |
| `notary` | an approval notary's Ed25519 + ML-DSA co-signing keys | 365 days | 7 days | the old key, the new key, and the CFO's approval passkey | Ed25519 + ML-DSA-65 or -87 |
| `checkpoint` | a company's audit checkpoint keys (`src/audit/checkpoint.ts`) | 365 days | 30 days | the old key and the new key | Ed25519 + ML-DSA-65 or -87 |
| `byok-data-key` | a data key under the company's KMS key (`cloud/src/envelope.ts`) | 90 days | 30 days | the old and the new data key, each through the company's KMS | AES-256 |

The crypto-periods follow [key-management.md](key-management.md)'s inventory (a checkpoint key, one year). The
scheduler starts a rotation 30 days before the period ends (14 for a data key). The Crypto Steward reads the same
periods (`ROTATION_RULES`, held equal to the engine's `POLICIES` by `test/crypto-steward-pq-readiness.test.ts`).

**A data key under a company's KMS.** The BYOK v3 format already seals every value under a fresh data key of its own
(`cloud/src/envelope.ts`). AWS's guidance agrees: "It's best to use data keys once, or just a few times", and rotating
the KMS key "does not rotate the data keys that the KMS key generated". So there is no long-lived v3 data key to
rotate. The `byok-data-key` class is for a data key a host keeps longer. The data key never leaves the KMS unwrapped
beyond the proof: the engine keeps only its wrapping. Re-sealing every v3 value of a company under a new KMS key is a
different operation, and is not done here.

## The rule that never bends: no step down

A rotation never lowers the algorithm (`algorithmRefusal`, `src/crypto/rotation/policy.ts`). A post-quantum key is
replaced only by a post-quantum key of the same NIST category or higher:

- ML-DSA-65 by ML-DSA-65 or ML-DSA-87. ML-DSA-44 is refused (category 2 is below 3).
- ML-DSA-87 only by ML-DSA-87.
- A hybrid Ed25519 + ML-DSA-65 key never by Ed25519 alone.
- A classical-only key never replaces a post-quantum one. The refusal reads `downgrade: a post-quantum ml-dsa-65 key is
  replaced only by a post-quantum key of the same level or higher, never by classical-only es256`.

The check runs twice: before the new key is asked for, and again on the key that comes back. So a key maker that hands
back a weaker key than asked is refused too, and nothing is logged. A suite taken off the
[crypto-agility switch](post-quantum.md#crypto-agility) is never rotated to either. Tests: "the rule: rotation never
lowers the algorithm" in `test/key-rotation.test.ts` (a checkpoint key asked to become Ed25519 alone), and "ES256 can
never replace the ML-DSA-65 leg" and "ML-DSA-44 cannot replace it either" in `test/pq-leg-rotation.test.ts`.

## One rotation, step by step

A rotation event names the company, the key's class, the old key and the new key (public halves only), why
(`schedule`, `on_demand` or `compromise`), when the new key was introduced, until when the old key overlaps it, and the
SHA-256 of the class's policy. Everyone signs its hash, `rotation_hash = SHA-256("purser.key-rotation/v1\n" ||
canonical JSON of the event)`:

- **The old key** proves the rotation was asked for by whoever holds the key being replaced.
- **The new key** proves possession: nobody introduces a public key whose secret they do not hold.
- **The CFO**, where the class's policy says so, signs with the approval passkey (Face ID) over
  `SHA-256("purser/key-rotation/v1" || rotation_hash)`. That tag is the rotation's own. An approval's challenge is
  `SHA-256("purser/approve/v1" || terms_sha256)`, so a rotation signature is never an approval and an approval never a
  rotation (tested: the CFO's signature over the approval challenge of the same hash is refused).

Each proof is of the key's own kind:

- a hybrid key signs with Ed25519 and ML-DSA, both must verify, ML-DSA under the FIPS 204 context
  `purser.key-rotation/v1`;
- an ML-DSA leg signs a WebAuthn assertion, with its user verified as an approval requires;
- a data key gives an HMAC-SHA-256 under a key derived from it (HKDF-SHA-256, its own label), which only the company's
  KMS can unwrap.

The steps, each written down before it is taken (`src/crypto/rotation/engine.ts`):

| Status | What has happened | What counts |
|---|---|---|
| `SUBMITTING` | The rotation row is written **before** the new key is asked for, as a payout row is written before the bank is called (money-path invariant 3). Its id is SHA-256 of the company, the class, the old key and the generation, so a retry is the same rotation. | The old key |
| `PREPARED` | The new key is made and the event fixed. For a leg or a notary key, it waits for the people who sign. | The old key |
| `LOGGED` | Every proof verified. The entry is appended to the company's key-rotation log in the same transaction as the row. The new key is `PENDING`. | The old key; the new one signs nothing yet |
| `ACTIVE` | Enough pinned witnesses cosigned a checkpoint that covers the entry. | The new key; the old one until `overlap_until` |
| `DONE` | The overlap window ended and the sweep revoked the old key. | The new key |
| `REFUSED` | A downgrade, or a key found that was made for another rotation. Kept as said. | The old key |

**After a crash.** `resumeRotations` takes up every open rotation where its row says. A `SUBMITTING` one asks the key
maker for the key made for exactly its id:

- a derived key (checkpoint, notary) is the same key recomputed from the host's root secret and the rotation id
  (HKDF-SHA-256, info `<class>/<rotation id>/<algorithm>`), as Purser Cloud already derives each company's checkpoint
  key from its Worker secret;
- a key a KMS-like maker labelled with the rotation id is adopted only when its label is this id; one labelled with
  another id is refused, never adopted.

A data key the company's KMS made but no row recorded wraps nothing, so it is simply never used. Tested: a crash after
the key was made and before `PREPARED`, and a key found with another rotation's label.

## The log and the witnesses

Every registration and rotation goes into the company's **key-rotation transparency log** (`src/crypto/rotation/log.ts`).
It is built like the [approver-key log](key-transparency.md):

- **An RFC 6962 Merkle tree.** Its head `{log, size, root, ts}` is signed with Ed25519 and ML-DSA-65 (context
  `purser.key-rotation.head/v1`), and both must verify.
- **A C2SP checkpoint for the witnesses.** The same tree is also published as a
  [C2SP checkpoint](https://c2sp.org/tlog-checkpoint) signed by the log's Ed25519 key. It goes to the witnesses with
  [add-checkpoint](https://c2sp.org/tlog-witness), as the checkpoint-head log does ([long-term-evidence.md](long-term-evidence.md)).
  Each pinned witness checks the checkpoint is consistent with every one it cosigned before, then adds its
  [cosignature](https://c2sp.org/tlog-cosignature): Ed25519, or ML-DSA-44.

A rotation counts only once a checkpoint that covers its entry carries:

- a valid hybrid head;
- cosignatures from at least the policy's quorum of pinned witnesses, one of them post-quantum (ML-DSA-44) where the
  policy asks, which every class's policy does today;
- an inclusion proof of the entry.

The engine recomputes all of this from the stored rows, so a changed entry no longer reads as witnessed. A witness that
claims a size this log never had (a fork) is said so, and does not count.

**Why a log of its own.** The approver-key log's replay rules are an approval key's (who may enrol whom). Notary,
checkpoint and data keys are not approval keys. The construction is the same.

## Using a key after a rotation

`keyRefusal(db, tenant, class, keyId, { now, signedAt? })` answers whether a signature by a key counts:

- an `ACTIVE` key counts;
- an `OVERLAP` key counts until its window ends;
- a `PENDING` key (logged, not witnessed) and a `REVOKED` key count for nothing;
- for a record signed in the past and anchored elsewhere (`signedAt`), the key counts when the record was made inside
  the key's life.

For the CFO's leg, the overlap means this. Every **new** approval needs the new leg at once, because `activeLegOf`
picks the newest leg and `checkPqLeg` refuses the old one. An approval the old leg signed before the rotation still
runs until the window ends. After that the execution guard refuses it (`pqLegRefusal`, live), and it must be signed
again. During the window the old leg is not a current leg anywhere else: it can neither vouch for
a new leg nor be replaced (tested: the rotated-out leg cannot vouch for a leg that would replace the new one).

Every row and every query carries the tenant id: one company's keys and log are never another's (tested).

## The host that runs the schedule

`npm run keys:rotate` (`src/cli/keysRotate.ts`, `src/crypto/rotation/host.ts`) runs `runSchedule` once for the
ledger's company, for a timer: open rotations are resumed (a logged one is sent to the witnesses again), every due key
the host can rotate alone is rotated, ended overlap windows are swept (the old leg is revoked). A key that needs a
person, the CFO's leg or a notary key, is listed as waiting for the CFO and never rotated without them; a leg enrolled
before rotation existed is listed from its enrolment date. It exits 1 when something waits, so the timer can alert.

The owner gives it, never in the repository, a record or a log line:

| Setting | What |
|---|---|
| `PURSER_ROTATION_LOG_KEY` or `PURSER_ROTATION_LOG_KEY_FILE` | the rotation log's Ed25519 key (a file outside the repository, mode 0600; `npm run keys:rotate -- --log-key <file>` makes one). Its ML-DSA-65 half is derived from its seed under the label `purser/key-rotation-log/ml-dsa-65/v1`. |
| `PURSER_ROTATION_WITNESSES` | a JSON file of pinned witnesses, `[{"label", "url", "vkey"}]`, HTTPS only |
| `PURSER_ROTATION_LOG_ORIGIN` | optional: the origin prefix. Each company's log is `<prefix>/<blinded log id>` (HKDF of the key's seed and the tenant id), so no company id reaches a witness. `-- --vkey` prints the vkey a witness pins. |

It refuses to start, naming the setting and never the key, rather than run weaker: no log key; a key that is not
Ed25519, or a file inside the repository or readable by others; ML-DSA not available (the heads would be Ed25519
alone); no witness list, fewer witnesses than the strictest quorum, or no ML-DSA-44 witness while a policy asks for
one (witnessing never falls back to classical-only cosigners); a pinned key that is not a witness cosignature key; a
company's log whose stored heads the configured key did not sign. Tests: `test/key-rotation-host.test.ts` (each
refusal, a rotation logged while the witnesses were down that counts only once a post-quantum witness cosigned it, a
second run that makes nothing, a due leg that waits for the CFO, two companies under one key kept apart).

## A company's audit checkpoint key in Purser Cloud

Each company's audit checkpoints are a signed chain, and that chain can hand itself to another key: a checkpoint signed
by the key in use names the next one, Ed25519 and ML-DSA (`rotate_to`, `src/audit/checkpoint.ts`). Since 25 December 2026
the engine does this by itself (`cloud/src/engine/checkpoints.ts`), with this page's checkpoint policy: at its first start
once the key has signed for 335 days (a year less 30 days).

- The next key is derived from the same Worker secret with its number (HKDF-SHA-256), so nothing new is stored. Which key signs, and
  since when, is read from the chain, and the chain is verified in full before the hand-over is signed.
- A chain that does not verify, a store cut back, or a hand-over somebody else wrote stops it: the key in use stays, no
  new key is listed, and payments stay refused.
- The chain keeps its suite: a hybrid chain is handed to a hybrid key of the same level.
- A verifier that pinned the first key follows the hand-overs (`npm run verify-audit`), and refuses a retired key that signs again.
- After a change of the secret itself, the chain goes to the new secret's first key that it never had.
- **What it is not.** Every key of a company comes from one secret. This limits how much one signing key signs; a stolen secret
  is answered by changing the secret ([key-management.md](key-management.md#rotation)). The hand-over is in the
  company's chain and its webhook copies, not in the witnessed log above.

Tests: `test/cloud-checkpoint-yearly.test.ts`.

## What it does not do yet

- **Hooks, not wiring.** The engine and its adapters are real and tested. Where a class's new key takes effect is a hook
  each host wires:
  - the CFO's leg is wired: the new leg is bound in `pq_legs`, the old one revoked at the end of its window;
  - a company's audit checkpoint key in Purser Cloud changes each year by itself since 25 December 2026
    ([below](#a-companys-audit-checkpoint-key-in-purser-cloud)), in its own checkpoint chain and not through this engine
    or its witnessed log;
  - the runner's own audit checkpointer, a notary's pinned keys in the notary policy chain, and
    `cloud/src/tenantKeys.ts`'s BYOK data keys are not wired yet. The adapters' `activate` hook is where they go. Until
    then those keys are rotated by the procedures in [key-management.md](key-management.md#rotation).
- **No timer is installed.** `npm run keys:rotate` is the host (above); no cron, Worker trigger or systemd timer is
  shipped to call it, because it needs the owner's rotation-log key and witnesses, which only the owner holds. Purser
  Cloud does not run it either.
- **No console page.** No page asks the CFO for a rotation's Face ID yet. Rotations that need a person (a leg, a notary
  key) wait as `PREPARED`.
- **Not in the approver-key log.** A leg's rotation goes into the key-rotation log, not into the approver-key log (the
  leg was never in it).
- **One log key.** The log's own Ed25519 note key is classical. Its hybrid heads and the ML-DSA-44 cosignatures are what
  hold after Ed25519 falls.

## Sources

- NIST SP 800-57 Part 1 Rev. 5, *Recommendation for Key Management* (crypto-periods, key states): <https://csrc.nist.gov/pubs/sp/800/57/pt1/r5/final>
- NIST FIPS 204, *Module-Lattice-Based Digital Signature Standard* (ML-DSA parameter sets and categories): <https://csrc.nist.gov/pubs/fips/204/final>
- RFC 6962, *Certificate Transparency*, section 2.1 (the Merkle tree, inclusion and consistency proofs): <https://www.rfc-editor.org/rfc/rfc6962>
- C2SP tlog-checkpoint, tlog-cosignature and tlog-witness: <https://c2sp.org/tlog-checkpoint>, <https://c2sp.org/tlog-cosignature>, <https://c2sp.org/tlog-witness>
- AWS KMS developer guide, *Rotate AWS KMS keys* (opened 4 December 2026; "It's best to use data keys once, or just a few times"; key rotation "does not rotate the data keys that the KMS key generated"): <https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html>
