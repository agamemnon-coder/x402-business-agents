# The Finder: money and missing paper

The Finder ("Vinder" in Dutch) reads the invoices a company already has in Purser Cloud and says where money leaks and
which paper is missing. It finds and it says; a person decides. This page is what was there before it, what was missing,
and how it is built.

## What was already there (and is used, not built again)

| Question | Already in Purser | Where |
|---|---|---|
| Is this invoice a copy of another? | Yes: same number, same total close by, the same printed lines, split invoices. It is held before it is paid. | `src/ap/checkerCore.ts` |
| Is this amount odd for this supplier? | Yes, for the whole invoice against the supplier's median. | `src/ap/checkerCore.ts`, `src/agents/controllerCore.ts` |
| Did a supplier's price go up? | Only the last invoice's total against the median of the earlier ones. More seats or a bigger order look the same as a higher price. Shown on the runner's own page, not in Purser Cloud. | `src/ap/insights.ts` |
| Which months does an invoice bill for? Which lines does it print? | Yes, as text; no prices per line. | `src/ap/period.ts` |
| Do the lines add up to the total? | Yes. | `src/ap/lineTotals.ts` |
| Credit notes | A person accepts one; it is then set against what is open. Nobody is told that one was never used. | `src/ap/credits.ts`, `creditNo.ts` |
| Is this what we ordered? | Yes, against a purchase order. | `src/ap/purchaseOrders.ts` |
| When to pay | Advice per planned payment; it knows a discount only when it is told. | `src/agents/timingCore.ts`, `scheduleCore.ts` |
| Card subscriptions | The same amount again a month later. | `src/agents/spendReview.ts` |
| Hours saved | Yes: time, not money. | `cloud/src/savings.ts` |

## What was really missing

1. The price of one line, followed over a year (`price_up`), and what it costs per year.
2. The same period, job or subscription paid twice on two *different* invoices that each look fine (`twice`).
3. A discount for early payment read from the invoice, with its last day and the euros (`early_discount`).
4. A credit that was never used, or was promised and never came (`credit`).
5. The invoice that is not there (`missing`). Everything in Purser started from a document that did arrive.
6. The renewal or notice day an invoice mentions (`renewal`).
7. One place that shows them, takes "Right" or "Not this one", and remembers it per company.

## How it works

Code finds and calculates, in integer cents. No model is asked at all: the sentences are written by code in English and
Dutch, so there is no amount a model could make up and nothing changes when Claude is off.

- `src/finder/facts.ts` reads one document's text into facts: lines with quantity and price, period, discount, renewal,
  promised or deducted credit, and the supplier's name from the letterhead where the reading took the customer for it.
  Amounts count only where they prove each other: quantity times price is the line, the lines or the VAT are the total.
  What proves nothing stays out. Pure.
- `src/finder/find.ts` compares the facts of all invoices and gives findings, each with its invoices as evidence, why it
  is not certain ("looks like"), and how many invoices it rests on. Pure. `src/finder/totals.ts` counts each euro once.
- `src/finder/ledger.ts` runs both inside the company's own engine and keeps the facts there (`ap_finder_facts`), beside the
  invoices, at most forty documents a time; the page asks again until all are read.
  Every loop over pairs pays from one budget of steps: too much for one supplier, and that part is left out while the
  others are still compared, until the budget of the whole run is spent. The page says so. A text, a line and the numbers
  on it have an upper bound too: a sender decides none of the work. A document that breaks the reading three times is left out, and the page says how many are.
- `cloud/src/finder.ts` has the routes and keeps the answers (`finder_answers`, tenant id on every query).
- `cloud/src/consoleFinder.ts` is the line on Home and the page (`#/finder`): one finding at a time, with one question. The
  others wait behind a closed line.

## What it says, and how careful it is

- A price rise and an overlapping subscription are per year, without VAT; what was billed twice or is owed back is once,
  with VAT. The two are never added up, and currencies stand apart.
- "Looks like" goes with its reason, and its amount is not in the sum on top. A figure from fewer than three invoices
  says so.
- "Money found" counts only what a person called right. An answer can be taken back; an answered finding does not come
  back. After two times "Not this one" for the same kind and supplier it stops asking, and says how many it leaves out.
- It says "pay by" only for an invoice that is ready or waits for the CFO, with nothing that holds it: no open question,
  no direct debit, no frozen supplier, no stop.
- A copy that Purser's own check already asks about is not asked about twice.
- Home has one line, and only while there is something this browser has not shown yet. The search (Ctrl K) always opens the
  page.
- What is found, its euros and its currency come only from papers the inbox filed as an invoice or a credit note. Any other
  paper from that supplier can only turn a finding into "looks like", and the page names that paper.
- That doubt is raised for a missing month (a paper printed or received around it), a bill paid twice (a paper from the
  first one on: it may be the credit), an unused credit, a renewal, a price rise and an overlap. So one paper mailed in
  a supplier's name can make those maybes; rejecting it undoes that for a rise and an overlap.
- A quote, an order, a delivery note, a proforma, a statement or a price letter is not compared, whatever it was filed as.

## What it misses

- A smaller box at the same price, a price of less than a cent a piece, and a standing discount that quietly ends.
- Two suppliers for the same thing when their invoices use different words or languages.
- The same house, room or job billed twice when only its number in the text says so.
- Bills the inbox files as something else, such as a huurnota or a declaratie: they are not compared with the others, so a
  rise that shows only on them is not found.
- A doubt needs a name: a paper with no readable supplier name, or with another name than on the invoices (the legal form
  aside), makes no finding a maybe. Nor does a cancellation that came before the invoice that names the renewal.
- An invoice Purser's checks stopped is left out. A false paper can cause such a stop (another bank account for the same
  supplier), and the finding then goes with it: that a paper filed as something else hides nothing is true of the
  finder's own comparison only.
- Any paper that does not name itself an invoice in words it knows, and any layout its lines cannot be read from: it then
  stays silent.

How it is measured, and the figures: [fixtures/finder-lab](../fixtures/finder-lab/README.md). They come from made-up
firms and say nothing about a real company's invoices; they are not for the website.

## What it may not do

It does not approve, pay, hold, change a proposal or write to a supplier. It prepares a mail a person can send, without
an address: an address printed on an invoice is the supplier's text and may be a fraudster's. It never compares or keeps
a bank account: account numbers, mail addresses, links and phone numbers are taken out of the text before it is read, and no check looks at its findings. Invoices that Purser's checks stopped are not evidence.
