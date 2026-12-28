# Purser pilot: your one-page guide (X-591-074)

**Test money only.** Your company runs in a sandbox: invoices are real or generated, payments go to the Airwallex
sandbox, no real money moves.

1. **Open your key** (`pck_…`) at <https://app.purseragent.com>, or press the link we sent you. You are in at once and
   can look around; your passkey (Face ID, Windows Hello or a security key) is asked for when you first pay. Use only
   that address: your passkeys are bound to it (`RP_ID`), and the public demo (`/try`) is not your company's portal.
   The key works until your first passkey exists and expires after 7 days; ask us for a new one.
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

**Your invoices and your data:**

- **Who reads them:** Purser's agents, which use Claude from Anthropic, and the people of your company you invited. The
  person who runs Purser can reach the database, to run it and to repair faults.
- **Where:** the database is at Cloudflare, in the EU; Claude reads them at Anthropic in the United States
  ([where-data-is-processed.md](../privacy/where-data-is-processed.md)).
- **How long:** as long as you use Purser, then 30 days after you leave (seven years if you ask us to archive the
  books), and up to 30 days more in backups. Anthropic says it deletes what it read within 30 days, except what its
  safety systems flag (up to two years) or the law requires.
- **How to stop it:** on the Pilot programme page an owner or the CFO turns Claude's reading off. To leave, an owner
  uses Settings, **Close and offboard the company**: you take your export with you first.
- **Whom to call about a leak:** you see or suspect one: mail security@purseragent.com at once. We find one: we call and
  mail the person you named with your agreement; tell us when that person changes.

**Limits:** 100 invoices a month; EUR 5,000 per payment, 20,000 a day, 100,000 a month. At a limit nothing is filed
or sent, and the console says which limit, when it starts again and what to do; the Pilot programme and Onboarding
progress pages also say how many e-mailed invoices were not filed because the month's invoices were used. To go on
sooner, ask us to raise it (Feedback, below).

**Feedback:** the Feedback box on the Pilot programme and Onboarding progress pages and in Settings, or the e-mail you
agreed with us at the intro call. Every piece of
feedback is read by a person. A security problem: report it privately ([SECURITY.md](../../SECURITY.md)).

**Your progress:** the console's Onboarding progress page (menu → Pilot), or `GET /v1/pilot/progress`, shows which
onboarding steps your records show done, and your next step on top with a link to the page where you do it.
