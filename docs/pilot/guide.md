# Purser pilot: your one-page guide (X-591-074)

**Test money only. Purser pays none of your real invoices in this pilot.** Pay your bills yourself, as you always do.
Practice invoices are paid at a made-up bank or in the Airwallex sandbox. An invoice with a real bank account is checked
and never paid here.

## Day 1 (a quarter of an hour)

1. **Open the link we sent you**, or paste your key (`pck_…`) at <https://app.purseragent.com>. You are in at once. Keep
   the link: until you have a passkey it is the only way back in. It works for 7 days; ask us for a new one after that.
   Use only that address: your passkeys are bound to it (`RP_ID`), and the public demo (`/try`) is not your company's
   portal.
2. **Two short screens:** a thank-you, and what you can do here. Then turn on Face ID (or Windows Hello, or a security key):
   one Face ID makes your passkey, for signing in and for signing payments. You can also do it later; the first payment asks for it. Nothing comes in before you press.
3. **Three things to do, in any order.** Test an invoice: choose a PDF of your own, and see what Purser finds on it. Fool
   Purser: pick a trap, and see whether it is found. Or look around. What you did gets a tick.
4. **Your first own invoice:** under **Money**, **Invoices**, **Hand in an invoice**. Tick that Purser and Claude may read it.
   Only an owner can tick it, and take it back. Mail and your own systems open once Purser has recorded the agreement you
   signed ([agreement-gate.md](agreement-gate.md)). A PDF reads best.

## What you see then

- **Your own invoice says "Checked" or "Stopped".** When it is checked, you pay it at your own bank and say so on the
  invoice. When it is stopped, it says why. Import your supplier list first, under **Money**, **Suppliers**: without it
  Purser cannot tell whether the account is the supplier's.
- **Agents propose:** Purser's agents read each invoice and propose a payment, or hold it with the reason.
- **You approve:** above your limit, the CFO signs the exact terms with a passkey. One cent changed after that is
  refused. To try it with an invoice of your own, open it and make a practice copy: it goes to a made-up supplier.
- **Paid with test money:** you sign once with Face ID, and the payment goes out at once, also to a supplier that is new.
  With real money a new supplier is checked first, and a payment waits 10 minutes in which you can cancel it. Each has a proof bundle you can verify yourself.

## Week 1

- **Give Purser every invoice** as it comes in: up to 20 at a time, 100 in the month. Your own AI can send one too
  (`submit_invoice`, Settings → Connect your AI). It can submit; it can never approve or pay.
- **Compare** supplier, amount, date and account number with the paper. Wrong? Press **Correct what was read**.
- **A new or changed supplier account** waits until you called the supplier on a phone number you already had (Call-backs
  page); an e-mail does not count. A bill your supplier collects itself is held: do not pay it.
- **More practice:** the Sandbox page makes invoices, also with a trap in them. **Your pilot**, **Practice invoices**
  starts 100 invoices over 30 days, at the pace you choose; Claude reads up to 100 of your invoices
  ([sandbox.md](sandbox.md#the-pilot-programme-100-invoices-over-30-days)).
- **If anything looks wrong:** press **Stop all payments**. An owner, or whoever may sign, stops everything at once;
  starting again takes Face ID. Then tell us.
- **Feedback:** in the menu, press **Your pilot**, then **Report a problem**, **Share an idea** or **Ask a question**.
  **What I sent** shows your notes. There is also a box in Settings. Every note is read by a person. An answer stands under
  your note there; Home and **Your pilot** say so until you open it, and you get an e-mail when Purser has your address. A
  security problem: report it privately ([SECURITY.md](../../SECURITY.md)).
- **Your progress:** **Your pilot**, **Onboarding progress**, or `GET /v1/pilot/progress`, shows which onboarding steps
  your records show done, and your next step on top with a link to the page where you do it.

**Limits:** 100 invoices a month; EUR 5,000 per payment, 20,000 a day, 100,000 a month. At a limit nothing is filed
or sent, and the console says which limit, when it starts again and what to do; the pages Your pilot and Onboarding
progress also say how many e-mailed invoices were not filed because the month's invoices were used. To go on
sooner, ask us to raise it (**Your pilot**, **Ask a question**).

## The end (after 30 days)

- **Home says how many days you have left.** In the last week, look at **Your pilot**, **Pilot report**.
- **Go on or stop?** Press **See and choose** on Home. **Go on with Purser** tells us what you want next.
- **Stop:** you need not do anything. Everything stays readable, and the page says on which day Purser closes your company.
  Your data is deleted 30 days later. Want to keep something? Take your export first.

## Your invoices and your data

- **Who reads them:** Purser's agents, which use Claude from Anthropic, and the people of your company you invited. The
  person who runs Purser can reach the database, to run it and to repair faults.
- **Where:** the database is at Cloudflare, in the EU; Claude reads them at Anthropic in the United States
  ([where-data-is-processed.md](../privacy/where-data-is-processed.md)).
- **How long:** as long as you use Purser, then 30 days after you leave (seven years if you ask us to archive the
  books), and up to 30 days more in backups. Anthropic says it deletes what it read within 30 days, except what its
  safety systems flag (up to two years) or the law requires.
- **How to stop it:** under **Your pilot**, **Claude's reads**, an owner or the CFO turns Claude's reading off. To leave,
  an owner uses Settings, **Close and offboard the company**: you take your export with you first.
- **Whom to call about a leak:** you see or suspect one: mail security@purseragent.com at once. We find one: we call and
  mail the person you named with your agreement; tell us when that person changes.

[Nederlandse gids](gids-proefmaand.md)
