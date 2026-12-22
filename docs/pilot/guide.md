# Purser pilot: your one-page guide (X-591-074)

**Test money only.** Your company runs in a sandbox: invoices are real or generated, payments go to the Airwallex
sandbox, no real money moves.

1. **Sign in** at the Purser Cloud address we send you with your starter key (`pck_…`), then enrol your passkey (Face ID
   or a security key) and sign in with it. Purser Cloud has no production deployment yet ([cloud.md, "Not done
   yet"](../cloud.md#not-done-yet)): the platform operator makes your company on the deployment it runs the pilot on
   (`POST /v1/admin/tenants` with `pilot: true`) and sends that deployment's address, its configured `ORIGIN`
   ([cloud.md, "Going live"](../cloud.md#going-live-what-max-does), step 3), with the starter key. Use only that
   address: your passkeys are bound to it (`RP_ID`), so they do not work on another host, and the public test preview
   (`/try`) is not your company's console. The starter key works only until the first owner's passkey exists and
   expires after 7 days; ask us for a new one.
2. **Invoices in:** your own invoices are taken in once Purser has recorded the agreement you signed
   ([agreement-gate.md](agreement-gate.md)); practice invoices work from the first minute. Drop a PDF, type one, generate a scenario pack (Sandbox page), or let your own AI submit one
   (`submit_invoice`, Settings → Connect your AI). Your AI can submit; it can never approve or pay.
   Or start the pilot programme (Pilot programme page): 100 invoices over 30 days, at the pace you choose;
   Claude reads up to 100 of your invoices ([sandbox.md](sandbox.md#the-pilot-programme-100-invoices-over-30-days)).
3. **Agents propose:** Purser's agents read each invoice and propose a payment, or hold it with the reason.
4. **You approve:** above your limit, the CFO signs the exact terms with a passkey. One cent changed after that is
   refused. A new or changed supplier account waits until you called the supplier on a phone number
   you already had (Call-backs page); an e-mail does not count. A bill your supplier collects itself is held: do not pay it.
5. **Paid on the sandbox:** a cancel window first; then the payment, with a proof bundle you can verify yourself.
6. **If anything looks wrong:** press **Stop all payments**. An owner, or whoever may sign, stops everything at once;
   starting again takes Face ID. Then tell us.

**Limits:** 100 invoices a month; EUR 5,000 per payment, 20,000 a day, 100,000 a month. At a limit nothing is filed
or sent, and the console says which limit, when it starts again and what to do; the Pilot programme and Onboarding
progress pages also say how many e-mailed invoices were not filed because the month's invoices were used. To go on
sooner, ask us to raise it (Feedback, below).

**Feedback:** the Feedback box on the Pilot programme and Onboarding progress pages and in Settings, or the e-mail you
agreed with us at the intro call. Every piece of
feedback is read by a person. A security problem: report it privately ([SECURITY.md](../../SECURITY.md)).

**Your progress:** the console's Onboarding progress page (menu → Pilot), or `GET /v1/pilot/progress`, shows which
onboarding steps your records show done, and your next step on top with a link to the page where you do it.
