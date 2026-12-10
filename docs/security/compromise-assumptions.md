# Compromise assumptions: who we assume can be broken, and what still holds (P01-012)

Each row: an actor we assume compromised, what they then can do, and the control that still stops money moving
wrongly. "Holds" means a test or record shows it.

| Assumed compromised | They can | What still holds |
|---|---|---|
| The browser or the page | Show the CFO false terms | The passkey signs SHA-256 of the exact terms; the execution guard re-checks the hash before any transfer |
| An AI agent (Reader, Checker, Payer) | Propose anything | A proposal is only a proposal: limits, policy, call-back and the CFO's signature decide |
| A supplier (or someone posing as one) | Send a changed IBAN, a fake invoice | Call-back on a known contact before a new account is paid; duplicate and lookalike checks |
| Purser Cloud's database (D1 write) | Plant rows | Signed policy values, audit chain with anchors, terms hash re-checked; a planted row lifts nothing |
| A Cloudflare account admin | Change code, read secrets | Checkpoints anchored outside (witness, KMS-pinned ML-DSA key); approvals still need the CFO's device; runbook [cloudflare-takeover](runbooks/cloudflare-takeover.md) |
| A GitHub admin or maintainer account | Merge malicious code | Branch ruleset (PR + checks), signed commits, the code-transparency gate at deploy, the malicious-code scan baseline; a person reviews money-path changes; recovery: revoke the account, rotate deploy tokens, rebuild from the last signed release |
| An approver's phone | Approve within that person's limits | Four eyes above EUR 10,000; cooling-off for new keys; the PQ leg on a second factor; revoke via [lost-passkey](runbooks/lost-passkey.md) |
| The bank or rail (Airwallex, Alta) | Mis-report a status, lose a transfer | Status is read back, never taken from a webhook body; reconciliation flags mismatches; SUBMITTING before the call and the derived request id stop a resend; a recall is the bank's ([irrevocable-transfers](../irrevocable-transfers.md)) |
| A notary or witness | Refuse or delay | Quorum: one bad notary cannot sign alone; a missing witness delays, never approves |

Not assumed safe from: the CFO themself acting against the company within their own limits (separation of duties and
four eyes reduce it), and a compromise of both approvers' devices at once.
