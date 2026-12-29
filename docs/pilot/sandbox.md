# The pilot sandbox

Part 1 of the pilot programme (10 Dec 2026). A pilot company runs Purser Cloud on **test money**, with realistic
invoices Purser generates for it, so it can try everything before a single real invoice goes in. The full reference is
in [cloud.md, Sandbox mode](../cloud.md#sandbox-mode-the-pilot-sandbox); this page is the short version.

## What a pilot company is

- **A sandbox, set when the platform makes it, never left.** The platform owner makes it with `pilot: true`
  (`POST /v1/admin/tenants`). The company itself cannot switch it off. Moving to real money is a new company.
- **Visible everywhere.** Every page of the console says "Test money only. Nothing real is paid."; a SANDBOX · TEST
  MONEY stamp is on every generated PDF; `GET /v1/me` and `GET /v1/sandbox` say so.
- **Test IBANs only.** Only the published example IBANs on `GET /v1/sandbox` are taken (`src/config/testIbans.ts`).
  A typed real IBAN is refused before anything is filed; an uploaded or mailed invoice with one is blocked and never paid.
- **Never a live account or key.** Connecting an Airwallex or Moneybird account, opening an Airwallex account through
  Purser, a runner's binding or token, and a runner's push are refused (403 `sandbox_live_refused`).
- **Test money, under its own caps.** Payments run on Purser's test-money engine: the stand-in bank, or Purser's shared
  Airwallex sandbox through kit11's gateway (never with keys of the pilot's own). Each pilot has caps the platform owner
  sets: EUR 5,000 a payment, EUR 20,000 a day, EUR 100,000 a month and EUR 250,000 in all (its balance), so no pilot
  drains the sandbox's shared test balance. Over a cap the payment is refused with the reason and nothing is sent.
- **Fair use.** 100 invoices of its own a month, whatever way they come in (typed, uploaded, mailed or sent by the
  company's own AI). The practice invoices Purser generates don't count. The 101st is refused; `GET /v1/usage` gives the numbers for the meter.

## Invoices to try it with

- **Scenario packs.** `POST /v1/sandbox/generate { pack, n, trap?, one?, seed? }` puts realistic test invoices in the company's
  inbox: `mixed` (a normal week with some fraud), `fraud_week` (every fraud scenario) or `month_end` (many lines,
  credit notes, foreign currency). The same seed gives the same invoices, so a run can be repeated exactly.
- **Seen while they are made (28 Dec 2026).** `plan: true` files nothing and asks Claude nothing: it answers what each
  paper will say, in order, and never which one holds a trap. `at: k`, with the seed the plan answered, files only that
  one; asked again it is the same invoice, never a second. A plan counts as one pack asked for; `at` has its own hourly
  count (750). A plan's seed keeps its day, so its papers do not change at midnight; after two days it is over.
  The page shows each invoice's own PDF while Purser works on it: `GET /v1/sandbox/document` answers the same bytes that are
  filed, before they are. It is drawn in the page's sandboxed frame; a value is marked on it only when Claude's answer held
  it, and the stamp comes only with the engine's answer.
- **What they are.** Fictitious suppliers (SaaS, freight, cleaning, hardware, consultants, utilities) from the
  Netherlands, Germany, Austria, Belgium, France, Ireland and the UK, each in its own language and layout, with real VAT
  cases (21%, 9%, 0%, reverse charge, intra-EU, outside the EU), credit notes, several lines, GBP and USD. Each arrives
  as a PDF stamped SANDBOX · TEST MONEY, mostly in the supplier's e-mail.
- **They look like real ones (29 Dec 2026).** Each supplier has its own house style and keeps it
  ([sandboxLayouts.ts](../../src/engine/sandboxLayouts.ts)): a German letter with article numbers and a foot in columns, a
  carrier's form with a plate and a consignment note, a cleaning firm's Word page, a water or power bill with meter
  readings, a software firm's receipt, a French and a British consultant's. Company numbers are none a register gave out,
  telephone numbers none a network connects. A small stamp SANDBOX · TEST MONEY and a line at the foot, "Purser pilot
  sandbox. Not a real invoice.", are on every page. Every field is read back from every layout exactly
  ([sandbox-layouts.test.ts](../../test/sandbox-layouts.test.ts)).
- **The fraud in them.** A changed IBAN, a lookalike supplier, a duplicate under a new number, an inflated total, and
  an "urgent, pay today" e-mail from a spoofed sender. Purser's own checks hold each one; none of them can be paid.
- **One trap at a time.** **Fool Purser** (`#/fool`, from the first page and **Your pilot**) has five traps, and the Sandbox
  page has them too. Pick one: Purser makes one invoice with that trap in it, and the page says what its checks answered,
  also when it got through. A sixth, hidden text, goes by way of a PDF (`#/own`).
- **An invoice of your own.** Choose a PDF, or drop it on the page (`#/own`, the first thing to do on the first page). It is drawn
  and read on your device: each field is marked where it stands, and so is text you do not see but a computer would. Then
  you choose. With the tick that Purser and Claude may read it, the file itself goes in, as below. Without it
  one button tests it. Purser gets the total, the VAT rate and the two dates, with a made-up supplier and an account
  from the test list. The file, the supplier, the number and the account stay on your device. If there was hidden text,
  only how it was hidden goes along, and that holds the invoice for a person. The supplier is new to Purser, so the
  invoice says **New supplier**: one button checks the supplier and signs for it, and then you sign the payment. Two rules
  of Purser Cloud stay as they are: two people sign for a new supplier (for a test account, alone, one: see the end of this page), and a signed
  payment waits so that you can still cancel it.
- **Make your own.** The same page has two ways to make an invoice: type it, or let your own AI write a list. You tick
  that the invoice is made up. It gets an IBAN from the test list, goes into the same inbox and through the same checks,
  and counts as a practice invoice.
- **Your real invoices.** An owner can hand one in with
  [a tick](agreement-gate.md#the-second-door-a-tick-at-the-upload): the page shows you what is on it first, in the same way, and
  then hands in the file itself. They can be mailed, or sent by your own systems, once your agreement is recorded
  ([agreement-gate.md](agreement-gate.md)).
- **A practice copy of your own.** Your own invoice carries a real bank account, so it is checked but never paid here.
  Its page says **Checked** or **Stopped**, and why. When it is checked, you pay it at your own bank and can say so there.
  The page offers a practice copy: the same supplier name and amount where the sandbox's range allows it, its own number (`Practice-copy-…`), a test account, and "Practice copy" on the page, in
  the terms you sign and in the note. The original stays blocked. An invoice that Purser would have held (a duplicate, a
  changed account, a sender it cannot verify) gives no copy.
- **Reset.** By API only (`POST /v1/sandbox/reset`, an owner with Face ID): it archives the invoices not yet paid, so the
  inbox is empty again. The page has no button for it: new packs are read by Claude again, which costs money. It is refused while any payment is still moving, and it never deletes a payment, an approval
  key or the audit trail. The month's invoice count and the test money already moved are kept.

## The start

With a pilot key a person is in at once, with no passkey: the key opens a look around (`POST /v1/auth/starter`,
[roles.md](../security/roles.md)). A welcome then stands over the whole screen (`cloud/src/consoleOpening.ts`): two screens
and one button. First a thank-you from who builds Purser, and nothing else. Then what there is to do here, in a short film of
three parts: turn on Face ID, test an invoice, try to fool Purser. The invoice in it is a picture of a practice invoice as the
Sandbox makes it (`scripts/opening-invoices.ts`), with a made-up supplier: nothing is made, read by Claude or paid for it. The
button works from the first moment, and Escape closes it. It opens by itself once, and is under Help and **Your pilot** to see
again; with less motion the last picture stands still.

Under it is the first page (`#/welcome`, `cloud/src/consoleWelcome.ts`). There is no list of steps, and nothing comes in before
a press:

- **Face ID first.** One button makes one passkey, with one Face ID. It signs the person in and it is the company's approval
  key ([cloud/src/firstKey.ts](../../cloud/src/firstKey.ts)): the page makes it for a challenge the company's own engine drew,
  and the registration is checked twice, by Purser Cloud and by the engine. Only for the first owner of a sandbox company;
  any other passkey is made and proven as before. "Later, let me look first" is as good an answer: the page then keeps one
  line that Face ID is off, and the first thing that needs it asks for it, such as a payment.
- **Then three things to do, in any order.** Test an invoice (`#/own`), fool Purser (`#/fool`, `cloud/src/consoleFool.ts`), or
  look around. What was done gets a tick, from the company's own records: an invoice of one's own, a trap that Purser found.
- **Enough?** Once something was tried, "I have seen enough" opens the end report.

For whoever looks further:

- **A small one goes alone.** A row on the Sandbox page. Whoever approves switches the practice limit on with a passkey:
  Purser then pays a practice invoice it made itself, up to EUR 500.00, at the made-up bank, at most 60 in all
  (`POST /v1/sandbox/practice-limit`, [assurance.md](../assurance.md)). The same row switches it off again. Every
  other invoice asks for the signature.
- **What Claude used.** Counted from the company's own audit log (`GET /v1/sandbox/claude`), on the Sandbox page.
- **Follow the money.** A paid invoice shows its whole way: the document, the checks, who signed, the bank's own
  reference and the entry in the books.
- **What invoices cost you today.** Two questions: how many invoices, and how many hours (`POST /v1/sandbox/time`).
  Asked in the end report and at the end of a pilot, for whoever wants to know.
- **What it saved.** The hours saved on the invoices Purser finished, against the company's own answer, as a statement
  to download (`GET /v1/sandbox/time.pdf`). An invoice a person still had to decide on counts for less, and one that
  waits counts for nothing (`cloud/src/savings.ts`).
- **What stays on the desk.** At the end, two papers for people who never opened the portal: the report of the month,
  for whoever decides (`GET /v1/sandbox/report.pdf`), and one page for the accountant (`GET /v1/sandbox/accountant.pdf`).
  Every figure in them comes from the company's own records; one that is not on record is left out.

## Bring your own AI

An owner makes a submit-only token (Connect your AI, "Submit test invoices only"). With it, ChatGPT (as an MCP
connector, or a custom GPT's OpenAPI action from `/v1/ai/openapi.json`), Claude or any MCP client sends the company
test invoices with `submit_invoice`, and reads how one stands with `get_invoice`. It goes through the same inbox and
checks as everything else, counts against the month's invoices, is limited to 20 a minute, and can never propose,
approve or pay. How to connect each client: [mcp.md](../mcp.md#a-sandbox-companys-own-ai-submit_invoice).

Everything else is Purser as it is for any company: the agents read and propose, code checks every proposal, and above
the CFO's limit only the CFO's passkey (Face ID) over the exact terms pays.

## The pilot programme: 100 invoices over 30 days

Part 2, started 12 Dec 2026 (`cloud/src/pilotProgram.ts`, `cloud/src/pilotReads.ts`; the full reference:
[cloud.md, Sandbox mode](../cloud.md#sandbox-mode-the-pilot-sandbox)).

- **Start it.** The owner or the CFO, signed in, opens **Your pilot** in the menu (`#/pilot`), then **Practice
  invoices**, and starts it. 100 generated invoices are scheduled over 30 days; the first arrives at once. Each goes into
  the same inbox and through the same checks as any invoice, and does not count against the company's own 100.
- **The pace.** Real time (30 days), 10x (3 days) or now (the rest at once). The clock never goes back.
- **Claude reads 100.** Claude reads up to 100 of the company's invoices, the programme's and its own; 60 are kept for
  its own, so practice never uses them all up (`OWN_RESERVED`, `cloud/src/pilotReads.ts`). After that,
  Purser's parser and checks read the rest, each one marked, and the programme stops releasing.
- **Time saved, on practice invoices.** By the company's own two answers when it gave them, as on the statement. Before
  that: the minutes by hand are an assumption (12 by default, changed on the page), less the time Purser measured. On the
  company's own invoices it is not measured yet, and the pages say so.
- **What the page shows.** The reads used, the 30 days released against scheduled, the fraud and duplicate cases
  stopped, the path each invoice took (read, checks, the CFO's passkey, paid, books), and links to the invoices, the
  books, the transactions and cash.
- **Cash & FX.** A pilot company has no runner, so its Cash & FX page is built from its own test-money balances and
  unpaid invoices. Invoices held by Purser's checks are listed as excluded, never as an outflow.

Nothing in the programme approves or pays: above the limit, every payment still waits for the CFO's passkey over the
exact terms.

## When it ends

The pilot runs 30 days, for up to 100 invoices of the company's own. At the hundredth no new invoice of its own is taken
in; practice invoices and payments go on until the 30 days end. Only the platform extends it. The owners are told on day 25
and at the end (e-mail where the deployment can send it, the company's own Slack, Teams or ntfy channel, and always the
portal). Nobody extended it 14 days later: Purser closes the company, the books go after 30 days more, and the owners'
receipt page says the day they went ([retention.md](../privacy/retention.md)).

A company that asked to go on or to talk is not closed while nobody answered it: it stays open to read, nothing is
deleted, and the platform's owner is told every 3 days. Once answered it has at least 7 days more. The upper limit is 60
days after the day it would have closed, however often it asks; its pages and the notice of the end say that day. A
request still open at the limit stays on Purser's own page, under **Pilot keys**, until the company's data is deleted
([pilotEnd.ts](../../cloud/src/pilotEnd.ts)). If the person who asked is erased, their address and words go and the request
itself waits on.

A note sent from **Your pilot** (`POST /v1/feedback`) counts as such a request when it is a question, or when the pilot is in its
last week, over, or out of invoices. It stands in the same list and waits until the owner of Purser answers under it or ticks it as answered.

On any day, a person can press "I have seen enough" on the first page, on Your pilot or in the Sandbox. It opens the end
report (`#/report`, `GET /v1/sandbox/end`): what happened to every invoice, how long one took, what Claude used and what that
costs in US dollars at list price, and what it saves by the company's own two answers; also as a PDF. Nothing stops by it. A
company made with a pilot key has no end date, so `#/closing` and `#/exit` lead there too. The operator sees the word at that
company once.

From seven days before the end, Home leads to the closing page (`#/closing`): what Purser did for this company, its own
invoices and the practice ones apart, the statement as a PDF, and three choices.

- **Go on, or talk to Max.** A short form for a signed-in owner or CFO (`POST /v1/pilot/next`): what they want next, mail
  or phone, a time that suits, one question. The owner of Purser is told that somebody asked, and answers in person. Nothing is
  mailed to the company, bought or switched on by it.
- **Stop.** The ways that existed already: Settings, Your data, or doing nothing.
- **Three questions**, each optional. A quote is no unless they say yes, and is published only on a separate written yes.

The owner of Purser reads the requests on Purser's own page, under **Pilot keys** (`GET /v1/admin/pilot/ends`), with what to do
next and a text to send by hand. The notes are there under **Notes**.

## Not built yet

The 25/50/75/100 pop-ups. The usage milestones are in `GET /v1/usage`. Alta testnet and the Visa sandbox as pilot rails
are follow-ups.

## Signed once, and done

An own test invoice of a new supplier takes one Face ID, over the payment's exact terms: the supplier's name, the account and
the amount. The same press puts the supplier on file; it needs no signature of its own, because nothing is paid by that. Once
signed, the payment goes out at once, to Purser's own made-up bank. All of it has to hold: a sandbox company, a published test
account and nothing beside it, new suppliers added at the made-up bank, and nobody else in the company with an approval key.
There is nobody to call behind a test account, so the call-back is not asked for that supplier. A window the CFO chose
themselves is kept, and a payment in a batch waits as before, like one in dollars and an invoice that was held or corrected. With real money each of these steps is its own: two people for a
new supplier, a call-back, and ten minutes in which a payment can be cancelled (`src/policy/testSupplier.ts`,
`src/policy/practiceNow.ts`, `test/one-signature.test.ts`, `test/first-key.test.ts`).

## Who signs a new supplier in a test

Where one of those does not hold, the supplier is a proposal of its own.

A new supplier needs two people at any amount. One exception, for a test alone: one of the published test accounts, in a
sandbox company, paid by Purser's own made-up bank, while nobody else in the company holds an approval key. Then one passkey
over the exact terms is enough. The engine writes that down before the signature and looks again when it comes; with a second
person, another bank, an account number beside the test IBAN, or one other letter in the terms, two people sign as everywhere
(`src/policy/testSupplier.ts`).
