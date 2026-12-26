# The approval log: every approval in your name, in a log nobody can quietly change

When a CFO approves or refuses a payment, Purser writes that decision into an append-only log. The CFO can check, on their
own device or with a few lines of code, that every approval they gave is in it, that none is in it they did not give, and
that nothing was taken out later. What leaves Purser says nothing about the company, the supplier or the amount.
Test money only. Since 25 December 2026.

The key log ([key-transparency.md](key-transparency.md)) answers which keys can approve. This log answers what they
approved.

## What is in it

One entry per decision that the audit log records on a proposal: approved, refused, the first of two people's or two keys'
signatures, signed too late, and paid by code within the limit the CFO signed. An entry holds the number and the hash of
the audit row, the hash of the exact terms, and whose signature it carries (the credential id and the hash of the stored
signature). Decisions made before the log was switched on are taken in from the audit log when it starts.

| Part | Where | What it does |
|---|---|---|
| The log | [src/approvallog/log.ts](../../src/approvallog/log.ts) | Entries and their keys, in the company's own SQLite, every row and query by tenant id |
| The leaf | `blindedLeaf` | HMAC-SHA256 of the entry under 32 random bytes of its own. Without that key nobody can tell or test what it stands for; the key opens this leaf and no other |
| The tree and the head | [src/keylog/merkle.ts](../../src/keylog/merkle.ts), [src/keylog/head.ts](../../src/keylog/head.ts) `treeHeads` | The key log's tree (RFC 9162). The head `{log, size, root, ts}` is signed with Ed25519 and ML-DSA-65 under this log's own keys, salt and context (`purser.approval-log.head/v1`), so no head of one log passes for the other's |
| Purser Cloud | [cloud/src/approvallog/setup.ts](../../cloud/src/approvallog/setup.ts) | After each engine action: logs what is new, puts the blinded leaves and the head in D1, outside the company's engine, and sends the head to the company's webhook (`approval_log.head`). On wherever the key log is on; no new secret |
| For the company | `GET /v1/engine/approval-log` | The entries with their keys, each signature checked again, the head and the proofs asked for |
| For anybody with the log's id | `GET /v1/approval-logs/{log}` | The signed head and the blinded leaves, no sign-in. The id is blinded too; the company decides who gets it (its accountant, its bank) |
| The console | [cloud/src/approvalLogView.ts](../../cloud/src/approvalLogView.ts) | Behind Approvals (`#/approval-log`), shown while a log is on: what was signed with your own key, with payee and amount, beside the keys that can approve. The browser keeps the last head it saw and checks that the new one extends it. What is wrong is said in plain words, by its state; the reason in full is in the API and the security log |
| The SDK | [sdk/typescript/src/approval-log.ts](../../sdk/typescript/src/approval-log.ts) (`purser-client/approval-log`) | `checkApprovalLog` for the company, `checkPublicLog` for an outsider |

## It never decides a payment

No code that approves, guards or executes a payment reads this log; a test holds that. It is written after the action, from
the audit log. An answer waits for it two seconds at most. If it is off, behind, broken or its database does not answer,
payments go on exactly as they would, and what was missed is logged after the next action. What stops a payment is what
always did: the signature, the key log and the audit chain.

## Check it yourself

```ts
import { checkApprovalLog } from "purser-client/approval-log";

const pages = []; let after = 0;
for (;;) { const p = await purser.getApprovalLog({ after, proofs: true }); pages.push(p); if (p.next === null) break; after = p.next; }
const r = checkApprovalLog(pages, { pins, previous: seen, mlDsa65, keys: keyLog.entries, signed: myOwnTermsHashes });
if (!r.ok) alarm(r.reason);       // a fork, a cut, a changed or missing leaf, a wrong signature on the head
else console.log(r.problems);     // an approval without a right signature, or one of yours that is missing
```

`keys` are the entries of your key log, checked first with `checkKeyLog`. `signed` are the terms hashes you know you signed,
from your own notes or the dossiers you kept: that list must be yours, not Purser's, for the check to say anything about a
decision that was left out. When you signed a list of payments, `proofs` also brings that list (`batches`), and a line counts
only when the list you signed names it. `pins` is `{ logId, ed25519, mlDsa65 }`, kept from the first time.

## What it catches

- **An approval written into the database in the CFO's name.** Its entry has no signature that fits the terms. It is shown
  in red, every owner and CFO is told (`approval_log.alarm`), and the CFO's own check names it. A true signature
  borrowed from another payment is alarmed the same way. One borrowed from a signed list that does not name the payment is
  found by the CFO's own check too.
- **A leaf dropped, changed or slipped in.** The leaves no longer hash to the signed root.
- **A log cut back or rewritten, also when it is signed again.** It does not extend the head kept in D1, on the CFO's
  device, at the webhook or with whoever read it before. And the entries must be exactly the audit log's decisions.
- **A signed decision the log does not hold.** Named to the company (`not_logged`).

## What it does not do

- **A split view, with nobody comparing.** Whoever holds the Worker's secret can sign heads. That shows only to someone who
  kept an earlier head. No outside witness cosigns these heads yet, as none does the key log's.
- **A signature the CFO was tricked into.** It is a true signature, and it is logged as one. The list with payee and amount
  is there so that the person can see it.
- **Decisions that are not on a proposal**, such as a bill set aside before a payment was planned, or a line taken out of a
  batch: they are in the audit log only.
- **A security key's signature** is checked by Purser. The SDK cannot check it, because security keys are not in the key
  log; such an entry stands when a passkey signed the same terms. A signature made through the browser's own payment
  window is checked over the terms' hash; the SDK does not compare the payee and amount the browser showed.
- **Whether code stayed within the limit.** A payment paid by code is listed as that, with no signature to check. The limit
  is checked when it is paid, not here. Read those entries as payments you did not sign.
- **How many decisions, and when.** The size and the time of a head are readable by whoever has the log's id.
- **A company's own runner** has no log: it holds no cloud secret.
- **Python.** The check exists in the TypeScript SDK only.

## Operating it

- **An alarm** (`approval_log.alarm`, a critical security event `approval_log_<kind>`): nothing stops by itself. `unsigned`:
  read the audit row it names, and pull the emergency stop if a person cannot explain it. `fork`, `rollback`, `tampered`,
  `left_out`, `bad_head`: the log takes no new entries until a person has looked, and payments go on.
- **After a restore of a company's engine** to an earlier copy the log is behind D1 and says `rollback`. When a person has
  settled the restore ([runbook.md](../runbook.md#an-engine-that-came-back-with-another-key)), the company's rows in
  `approval_log_anchors` and `approval_log_leaves` are deleted, and the log goes on from the restored copy. Whoever kept an
  older head sees that it was cut back, and must be told why.
- **A new Worker secret**: with the old one set as `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` the same tree is signed again
  under the same id. Whoever pinned the old keys pins the new ones.

## Tests

- [test/approval-log.test.ts](../../test/approval-log.test.ts): the log, each kind of tampering, the CFO's and the
  outsider's check, and that a payment runs the same with the log off, behind or broken.
- [test/cloud-approval-log.test.ts](../../test/cloud-approval-log.test.ts): through the routes: two companies apart, what
  is public, the alarms, a database that refuses, a rotated secret.
- [test/console-approval-log.test.ts](../../test/console-approval-log.test.ts): the page, in both languages.
