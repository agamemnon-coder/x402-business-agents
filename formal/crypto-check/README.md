# A small model of approve, change, revoke, restore and execute

`ApproveRestore.tla` follows one approval made of two signatures (ES256 passkey and ML-DSA-87) over the same terms, while
the stored terms may change, the key may stop, the ledger may go back to an earlier copy and the process may stop after
the bank answered. The bank, the list of revocations kept outside the ledger, and the signatures already seen never go
back.

Run it: `bash formal/crypto-check/run.sh` (Java 11+; about one to three minutes; TLC v1.7.4, pinned by SHA-256).

| Property | In words |
|---|---|
| `OnlyApprovedTermsPaid` | every transfer carries terms the person approved for that very payment |
| `NeverPaidTwice` | at most one transfer per payment, also after a restore |
| `NoSendOnRevokedKey` | no create leaves on a key stopped before it, also after a restore |
| `PaidIsReal` | the ledger records no payment the bank does not hold |

| Run | Bound | Expected |
|---|---|---|
| `Holds` | 1 payment, 2 terms, 2 keys, 1 restore; the attacker can forge ES256 | no error, 1,712,498 distinct states |
| `HoldsTwoPayments` | 2 payments, 2 terms, 1 key, 1 restore; no forgery | no error, 1,187,736 distinct states |
| `Bug_*` (7) | one rule removed in each | the property named in `run.sh` is violated |
| `Reach` | as `Holds` | a payment after a restore is reachable, so the model does not hold by doing nothing |

What it does not say: it models the rules, not the TypeScript, and nothing ties it to the code. Signatures and hashes are
ideal. The ledger's own list of revoked keys is not rewritten by the attacker, batches, four eyes, expiry, conversions and
notaries are left out, and only the stated bounds are walked.
