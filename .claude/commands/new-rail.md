---
description: The checklist for adding a payment rail without weakening Purser's money-path invariants
argument-hint: "<rail name>"
---

You are adding the rail `$ARGUMENTS`. Read `src/executors/invoicePayment.ts` (the model to follow),
`src/policy/approvals.ts`, `src/payouts/requestId.ts`, `src/payouts/webhookAdopt.ts` and
`docs/security/approval-resilience.md` first. Sandbox or testnet only: no live key, no production endpoint. Then build
it so that every item below holds, and show the user where each one is, file and line:

1. **Exact terms, hashed.** The payment is built only from the approved terms (`src/lib/terms.ts`, money as strings,
   no JSON numbers). The executor calls the hash-first check (`src/policy/hashFirst.ts`) before anything outside
   Purser, then `beginExecution` and `finishExecution` (`src/policy/approvals.ts`), which re-check the hash, the
   passkey signature (`src/policy/signedApproval.ts`) and the window. Carry the approval hash to the rail (metadata or
   reference) where the rail allows it.
2. **SUBMITTING before the call.** Write the payout row `SUBMITTING` in the ledger before the rail is called, never
   after.
3. **Request-id idempotency.** Send the rail an idempotency key derived like `src/payouts/requestId.ts` (the company's
   key and the bill), never a random one, so a retry, a resume or a restored backup sends the same key.
4. **Adopt, never resend.** After a timeout or an ambiguous answer, look the request id up at the rail (strictly: a
   failed or unfiltered look-up is not "nothing") and adopt the transfer only if it is exactly this payout (amount,
   currency, payee); otherwise leave the row `SUBMITTING` for a person. Never resend under a new id.
5. **Webhooks only ask.** Verify the signature, then read the rail's own object; status and amounts never come from
   the body (`src/policy/airwallexEvents.ts`).
6. **Register it** in `src/executors/index.ts`, and add the rail's refusals to the zero-trust model if it has its own.
7. **Tests, refusals first**, with a fake in `test/fakes/` and no network: a changed cent refused
   (as `test/executor-hash-first.test.ts`), no signature refused (as `test/executors-dispatch-guards.test.ts`), a lost
   answer adopted once and never paid twice (as `test/approval-resilience.test.ts`), a resume after a crash
   (as `test/resume-approved.test.ts`); then the success.

Finish with `/verify-money-path`, and ask the `money-path-reviewer` agent to review the diff.
