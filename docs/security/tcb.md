# The trusted computing base of the money path (P01-009)

What must be right for Purser's promise to hold: above the limit, no payment without the CFO's passkey over the exact
terms; one cent changed is refused; never paid twice; one company never touches another's data. Everything else (the
agents, the models, the pages, the integrations, the mail) can be wrong or hostile and the promise still holds, because
this code checks it. Written 10 December 2026 by Claude (an AI model) for the maintainer. `test/tcb.test.ts` measures
it and fails when it grows past its budget or loses a file, so a growth is a reviewed decision, not drift.

| Part | Files | Why it is trusted |
|---|---|---|
| Terms and their hash | `src/lib/terms.ts`, `src/lib/canonicalJson.ts` | what the passkey signs; canonical form proven injective in Dafny |
| Approval and the execution guard | `src/policy/approvals.ts`, `src/policy/signedApproval.ts`, `src/policy/hashFirst.ts` | hash, signature and window re-checked before any transfer |
| Passkey verification | `src/passkey/webauthn.ts`, `src/passkey/process.ts`, `src/passkey/ledger.ts`, `worker/src/webauthn.ts` | the CFO's signature, its challenge domain, the enrolled keys |
| Limits and stops | `src/policy/rules.ts`, `src/policy/emergencyStop.ts` | what may run without the CFO, and the stop |
| Paid by a rule the CFO signed | `src/engine/selfPay.ts`, `src/policy/selfPayRule.ts`, `src/policy/selfPayInForce.ts` | which invoices nobody presses Pay for, and that the signed rule is the one in force |
| Never twice | `src/payouts/requestId.ts`, `src/executors/index.ts`, `src/executors/invoicePayment.ts`, `src/executors/supplierPayment.ts`, `src/payouts/openBatches.ts` | derived request ids, SUBMITTING before the bank call, adopt only this payout, and no bill that a batch at the bank may hold already |
| Tenant isolation | `cloud/src/tenant.ts` | every Purser Cloud query carries the tenant id |
| The record | `src/audit/log.ts` | the hash-chained audit log the checks write to |

**Measured:** about 5,000 lines of TypeScript in 17 files on 10 December 2026, out of several hundred thousand in the
repository, with a budget of 6,500. On 1 January 2027 four files came in (the rule by which an invoice is paid without a
press, and the look at batches that may hold a bill already): 21 files, about 7,100 lines. The test's budget is 7,500 lines. Dependencies inside it: Node's `crypto`, `@noble` (ML-DSA, P-256 in
the browser), `better-sqlite3` and Cloudflare D1: each pinned by the lockfile and scanned (`docs/security/sbom.cdx.json`).

**Not in it, on purpose:** the agents and their prompts, Ask Purser, the console and site pages (they show; the passkey
signs the hash the code computes), the MCP servers, the reconciliation reports, the notaries (they add a check, never
remove one).

**What is not done:** the Cloud Worker and the runner still carry a wide dependency surface in the same process as this
code; isolating the execution guard in its own service is P10-008 and P13-030.
