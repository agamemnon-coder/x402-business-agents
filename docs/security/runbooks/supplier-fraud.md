# Runbook: supplier fraud (changed bank details, a lookalike supplier, a fake invoice)

**Signs:** an invoice or e-mail asks to pay a supplier at a new account; a supplier name a letter away from a known
one; an urgent tone; the Checker or Sentinel Guard holds a payment (`bank_details_changed`, `lookalike_vendor`,
`mixed_scripts`, a call-back waiting). Purser's own defences are in code: a new or changed account waits out a cooling-off
and needs a call-back to a number on file before the CFO can sign (`POST /v1/engine/invoices/{id}/callback-request`,
`/v1/engine/callbacks`); lookalike names are caught by their skeleton (`src/policy/fraudCore.ts`); invoice text is data,
never an instruction. Written 10 December 2026 (P20-025). No gameday drill yet; the red team's invoice attacks
(`src/redteam/attacks.ts`) are the nearest test.

| Step | Who | Target | What |
|---|---|---|---|
| 1. Hold | CFO or an owner | 15 minutes | Do not sign. If a payment to the account is already approved, pull the emergency stop (`POST /v1/engine/emergency-stop`) until it is checked. |
| 2. Call back | CFO | 1 hour | Call the supplier on the number already on file (never one from the invoice or e-mail) and record the outcome (`/v1/engine/callbacks/{id}/outcome`). A mismatch: the account is blocked in the CFO policy. |
| 3. Check what went out | CFO | 1 day | Every payment to that payee or account since the change (`npm run audit:report`); a payment already sent: [mistaken-payment.md](mistaken-payment.md) (recall at the bank). |
| 4. Tell | owner | 1 day | The supplier (their mailbox may be compromised), and the bank if money left. A data breach: [breach register](../../compliance/breach-register.md). |
| 5. Learn | owner | 1 week | Add the invoice to the red-team corpus (`src/redteam/corpus.ts`) so the case is tested from then on. |

What it does not cover: a supplier who really changed banks and whose phone number on file is also out of date; then
the call-back cannot confirm, and the account stays blocked until the CFO verifies it another way, in person.
