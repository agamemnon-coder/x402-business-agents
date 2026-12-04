# Physical recovery: the recovery-key programme

**Which of Purser's roots are Shamir-split, where the shares live (by category, never by name), and the yearly drill
that proves they still recover the key without exposing it.** How to split and combine is in
[key-management.md, "Splitting the root keys"](key-management.md#splitting-the-root-keys) (`npm run key-split`); this
page is the programme around it. Status, 4 December 2026: the tools exist and are tested with made-up keys
([test/shamir.test.ts](../../test/shamir.test.ts), [test/key-split-cli.test.ts](../../test/key-split-cli.test.ts),
[test/security-program-recovery.test.ts](../../test/security-program-recovery.test.ts)); **no real root has been split
and no drill with real custodians has run**. The first drill record will be the evidence.

## The roots that are split

| Root | What it is the root of | Kind (drill fingerprint) | Default split |
|---|---|---|---|
| `runner-checkpoint-key` | the runner's audit checkpoints, the audit pack's and compliance evidence's signed manifests; its ML-DSA-65 key is derived from it ([src/audit/pq.ts](../../src/audit/pq.ts)) | `ed25519-pkcs8-pem`: the checkpoint `key_id` | 2 of 3 |
| `cloud-checkpoint-master` | `PURSER_CLOUD_CHECKPOINT_KEY`: every company's checkpoint keys in Purser Cloud | `secret-sha256` | 2 of 3 |
| `oauth-token-key` | `OAUTH_TOKEN_KEY`: Purser Cloud's sealed tokens and fields | `secret-sha256` | 2 of 3 |
| `seal-ed25519-seed`, `seal-ml-dsa-65-seed`, `seal-slh-dsa-seed` | the anchor seal's three independent legs ([src/anchor/rootSeal.ts](../../src/anchor/rootSeal.ts)); split separately, so no one set holds two families | `secret-sha256` | 2 of 3 each |

Not split, on purpose: **the CFO's passkeys and security keys.** Their private keys never leave the authenticator, so
there is nothing to split; losing one is handled by a second enrolled key and re-enrolment
([approver-continuity.md](approver-continuity.md), and the game day `lost-passkey` below). Not split either: the
Airwallex and Alta keys (test money; rotated at the provider, never recovered).

## Where the shares live

Three categories, one share in each; the repository names the category only. Who and where is the owner's offline
custody register (paper, kept with the owner's own share), never in this repository, an issue, a chat or a model's
input.

| Category (`custody`) | What it means |
|---|---|
| `owner-safe` | the owner's own safe at home or office, on paper in a sealed, signed envelope |
| `bank-vault` | a safe-deposit box at a bank, in the company's name |
| `second-person` | a trusted second person (a director or the company's lawyer), sealed envelope, not living with the owner |
| `offline-safe` | another offline safe (used when a root is split wider than 3) |
| `other` | anything else, said in the register; avoid |

Rules: never two shares of one set in one place or with one person; never a share beside the key it recovers; a share is
paper (or a hardware-encrypted USB key) in a tamper-evident envelope signed across the seal; the envelope says what it
is (`Share x of n of <root>, set <first 8 hex of set_id>`) and nothing else. When a custodian leaves or a share is
lost or seen opened, rotate the root itself and split the new one: re-splitting does not revoke old shares.

## The yearly drill

Once a year (and after any change of custodian), k custodians bring their shares to one offline computer, for each
root:

```sh
npm run recovery-drill -- drill --root runner-checkpoint-key --kind ed25519-pkcs8-pem --expect <key_id on record> \
  --share <share file>=owner-safe --share <share file>=bank-vault --out docs/evidence
```

[src/recovery/drill.ts](../../src/recovery/drill.ts) combines the shares in memory, checks the set's commitment, computes
the fingerprint of what they recover and compares it with the one on record, then overwrites the recovered bytes. The
secret is never written, printed or kept, and the record carries no share value and no label. The fingerprint on record
is a checkpoint key's `key_id` (public: every checkpoint carries it) or, for a symmetric root, the value
`npm run recovery-drill -- fingerprint --kind secret-sha256 --in <file>` printed at split time
(SHA-256 under the domain `purser/recovery-fingerprint/v1`; a hash of a 256-bit secret, as the share set's commitment
already is). A drill that fails (too few shares, mixed sets, an altered or damaged share, another key) exits 1 and says
why; then rotate the root.

What the drill does not prove: that the root is still the one in use (compare the `key_id` with the latest checkpoint's,
and for a Worker secret, rotate if in doubt), or that the paper will last (inspect the envelopes during the drill).

### The record

`docs/evidence/recovery-drill-<root>-<date>.json`, `purser.recovery-drill/v1`, written once (never overwritten):

| Field | Meaning |
|---|---|
| `root`, `kind` | which root, and how it is fingerprinted |
| `drilled_at`, `duration_ms` | when, and how long the combine and check took |
| `set_id`, `k`, `n` | the share set |
| `shares_presented` | each share brought: its `x` and its custody category (never the custodian's name or the share's label) |
| `commitment_held` | the shares reconstruct the secret the set was made from |
| `fingerprint` | `expected`, `recovered` and `match` |
| `secret_written` | always `false` |
| `problem` | why it failed, naming shares by `x` |
| `verdict` | `pass` or `fail` |

## Owner steps

1. Split each root above as [key-management.md](key-management.md#splitting-the-root-keys) says, with neutral labels
   (`share-1`, `share-2`, `share-3`), and write down its fingerprint (`npm run recovery-drill -- fingerprint`).
2. Place the shares by category; fill in the offline custody register.
3. Run the drill straight away (the first record), then every year; commit each record.
4. After a drill that fails, or a custodian change: rotate the root ([key-management.md, Rotation](key-management.md#rotation)),
   split again, drill again.
