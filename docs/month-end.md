# The month's end

On the third bank day of the month a bookkeeper wants to know what is missing, what is odd and what the VAT will be. The month-end clerk
puts that on one page (`#/month-end`, under Books): a few lines, each with its papers and one press, and beside them the VAT and the package
for the accountant. Test money only. It pays nothing, files no VAT return, and closes no month.

Code makes the list and works out every amount (`src/accounting/monthEnd.ts`). The Controller agent may look too, when a person asks it to.

## The lines

| Line | When | What a press does |
|---|---|---|
| VAT to pay back | Dutch VAT was claimed on a bill that is still unpaid a year after its last day to pay (no day on it: 30 days after it came in). A credit note that was accepted takes its own VAT off, per rate | Books the VAT back on the day the year was over, so box 5b is less by it. What is paid or credited after that day comes back on the day of that payment or credit note |
| A bill that did not come | The [Finder](finder.md) misses a supplier's usual bill of that month | Its last three bills within 10% of each other: books the middle one, without VAT, as still to come on the last day, and back on the first of the next month. Otherwise there is nothing to book |
| Bills that wait for their supplier | Nobody accepted the supplier yet, so they are [not in the books](#a-bill-is-in-the-books-once-its-supplier-is-accepted) | In December only: a person ticks what was delivered, and it is owed on 31 December without its VAT. The ticks are the whole answer: one taken away is taken back |
| Bills that wait for a person | Held by a check, so not in the books | Nothing: each says why on its own page |
| VAT in no box | A bill with VAT and no VAT code, mostly two rates on one line | Nothing: the code is chosen on the bill ([book-codes.md](book-codes.md)) |
| A credit note nobody accepted | It is not in the books until somebody does | Nothing: accepted on its own page |
| Money a supplier owes you | More credit than bills | Nothing |
| Paid, but open in the books | Marked as paid, and the books know of no payment | Nothing |
| VAT reverse-charged without a number that fits | Within the Netherlands a Dutch VAT number, from another EU country one of that country. Its shape is looked at; it is not asked at VIES | Nothing |
| Odd | The same supplier and amount within seven days, or the same number; an amount over three times the usual; VAT that differs over five cents from its rate | Nothing |

- At most five lines stand open on the page; the rest waits behind one.
- "Leave it" is an answer too, with who and when. When the line says something else later, it is open again.
- A press names the line as the person saw it. If it changed in between, nothing is posted. Twice the same press posts once.
- An answer can be taken back; its entry is then taken back too, and never deleted.
- A press and its entry are one: where the books do not take it (`not_booked`), nothing was pressed.
- Who: a signed-in person who does the books (an owner, the accountant, the AP clerk). A key is refused, and so is every agent.
- The month is listed once it is over. In a closed month only VAT owed can still be booked; it lands in the first open month.

## After the press

What is kept is that a person booked it, not the amount. At every sync the amount is worked out again from the bills as they are then
(`src/accounting/monthEndPosts.ts`). So a bill that is credited, corrected, booked otherwise, paid or accepted later takes its booking along.

- An entry that no longer fits is taken back **on its own day**, and posted again on the right one. Otherwise a quarter would count it twice.
  Example: EUR 210 of VAT, due on 15 December 2025. Booked, the fourth quarter of 2026 is 210 less. Taken back in January, that quarter is as it was
  and the first one of 2027 is nothing. A payment that bounces, and "it was paid on 1 December already", go the same way.
- Only a real payment or credit note counts on a later day: paid on 10 February, the first quarter gets the 210 and the fourth keeps its minus.
- A bill's own entry follows the same rule when it is corrected, held or let go. One that is turned down leaves the books on the day it was turned down.
- A line with a booking that stands stays on the list, under "Answered", with what came back since.
- In a closed month nothing is posted: what comes after lands in the first open month, and the closed one says what it said.
- A booking that rests on a bill whose signed terms or reading do not open is left as it stands, like that bill's own entry.

**Where the entries go.** Into the accountant's ZIP and the journals ([connections.md](connections.md)), under 1520 and 2110; a company with accounts
of its own links those two first, or the journals name them as left out. Never into the file of bills for a package, nor to T:0.

**The VAT on the page** is the quarter's overview up to the last day of that month, from the bills in Purser. Sales kept elsewhere are not in
it. Under it stands what it becomes once the VAT above is paid back, and how much VAT waits for suppliers nobody accepted.

**The package** is one ZIP, made from the ledger each time and kept nowhere: the month's pack as a PDF (trial balance, profit and loss, balance
sheet, VAT, what is owed and what waits), the journal as CSV and JSON, and the list with who answered what. Files for a bookkeeping package
are made on [their own page](connections.md).

## A bill is in the books once its supplier is accepted

Since 1 January 2027. Before, such a bill was booked as owed when it came in. In a made-up month of 408 invoices 13 bills stood in the
books that way, EUR 40,623.17 together, and 8 of them were forged: five look-alikes, two with wrong VAT and one with a changed account.

- Until the supplier is accepted it is said apart wherever it is said what is owed: on Books under the balance sheet, in `GET /v1/insights`
  (`not_in_books`), in the month's pack, and when a month is closed. So the payables list and the balance sheet still add up.
- Accepting the supplier books it, in the month of its own date, or in the first open month when that one is closed.
- What waited when a month was closed is kept with the lock, so that month's pack never changes.
- **For new bills only.** One that was in the books before, or went to a bookkeeping package, stays when its supplier has to be accepted again (`booked_before`).

**The year's end.** A debt from before the end of the year belongs in that year, if it is known before the accounts are drawn up:
"Verplichtingen die hun oorsprong vinden vóór het einde van het boekjaar, worden in acht genomen, indien zij vóór het opmaken van de
jaarrekening zijn bekend geworden" ([Dutch Civil Code, book 2, article 384, paragraph 2](https://wetten.overheid.nl/jci1.3:c:BWBR0003045&boek=2&titeldeel=9&afdeling=6&artikel=384)).
Code cannot know whether something was delivered, and a forged bill is no debt. So a person ticks the bills that were, and only those are
booked on account 2110. Their VAT goes to 1520 and not to box 5b: it is claimed with the bill itself, once the supplier is accepted.
From then on they count as in the books everywhere it is said what is not. The ticks do not cover a bill that comes in January for a delivery in
December, nor one that a check holds: the page says so, and a person tells the accountant.

**VAT after a year.** "Btw aftrekken bij niet-betaalde facturen"
([Belastingdienst](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aftrekken/welke_btw_is_aftrekbaar/bijzondere_situaties/niet_betaalde_facturen)):
VAT that was claimed is paid back at the latest one year after the last day to pay, and may be claimed again once the bill is paid. That page
names no box of the return. It belongs in the return over the period in which that year ended; one that was sent already has to be corrected, and Purser does not do that. That it makes 5b less is how Purser reads it: ask your accountant.

How they were read, on 1 January 2027: the tax office's page by a tool that gave its contents, and the article's words from a web search, because
the government's law site did not open for it. No accountant has checked these rules in Purser yet.

## The Controller

"Let the Controller look too" asks the [Controller agent](agents-autonomy.md) (Claude Sonnet) once. It reads the month's bills in the ledger
with reading tools only, and says which ones a person should look at. Its words stand on the line as its words. It sets no amount and there is
nothing to post on its lines. At most USD 0.40 and three minutes, on the company's own AI budget, and not again for the same bills. Without an
AI, or over the budget, code's own rules stand.

## Home

- "Last night: 9 read, 7 ready, 2 worked out for you." Read: bills that came in between six in the evening and eight in the morning. Ready: those of
  them that need nothing but a payment now. Worked out: lines of the month's end with a booking ready.
- From the third bank day on: "Before you close December: 11 things". The night's run ([cloud.md](cloud.md), "The nightly autopilot") looks by itself, with code alone.

## How well it finds

[docs/evidence/month-end.json](evidence/month-end.json): a made-up December with 35 papers, in which eleven faults were put. All eleven were found,
each with the right papers, and nothing else was listed. We made both the faults and the rules, so this shows that the rules do what they say,
not how many faults of a real company they find. Made again with `npx tsx scripts/month-end-record.ts`.

Tests: `test/month-end.test.ts`, `test/month-end-lives.test.ts` (made-up lives of a bill, in any order, against a plain recount from the bills: box 5b of each
quarter and the cost of each month), `test/month-end-cloud.test.ts`, `test/browser/month-end.check.ts`.
