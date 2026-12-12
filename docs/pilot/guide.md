# Purser pilot: your one-page guide (X-591-074)

**Test money only.** Your company runs in a sandbox: invoices are real or generated, payments go to the Airwallex
sandbox, no real money moves.

1. **Sign in** at app.purseragent.com with your starter key (`pck_…`), then your passkey (Face ID or a security key).
   The starter key works only until the first owner's passkey exists and expires after 7 days; ask us for a new one.
2. **Invoices in:** drop a PDF, type one, generate a scenario pack (Sandbox page), or let your own AI submit one
   (`submit_invoice`, Settings → Connect your AI). Your AI can submit; it can never approve or pay.
   Or start the pilot programme (Pilot programme page): 100 invoices over 30 days, at the pace you choose;
   Claude reads up to 100 of your invoices ([sandbox.md](sandbox.md#the-pilot-programme-100-invoices-over-30-days)).
3. **Agents propose:** Purser's agents read each invoice and propose a payment, or hold it with the reason.
4. **You approve:** above your limit, the CFO signs the exact terms with a passkey. One cent changed after that is
   refused. A new or changed supplier account waits for a call-back (Call-backs page).
5. **Paid on the sandbox:** a cancel window first; then the payment, with a proof bundle you can verify yourself.
6. **If anything looks wrong:** ask your CFO to pull the emergency stop (Settings; only a signed-in approver can), or
   tell us.

**Limits:** 100 invoices a month; EUR 5,000 per payment, 20,000 a day, 100,000 a month.

**Feedback:** the Feedback button in the console, or the e-mail you agreed with us at the intro call. Every piece of
feedback is read by a person. A security problem: report it privately ([SECURITY.md](../../SECURITY.md)).

**Your progress:** `GET /v1/pilot/progress` shows which onboarding steps your records show done.
