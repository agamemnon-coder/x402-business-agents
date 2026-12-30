# Your own accounts, VAT codes and "Change booking"

A company keeps its own ledger accounts, VAT codes and cost centres in Purser, and the files for its bookkeeping are
written in them. Who does the books can change how a bill is booked. Nothing here changes an amount or a supplier,
approves, or pays. Code: `cloud/src/bookCodes.ts`, `cloud/src/bookRoutes.ts`, `src/ap/changeBooking.ts`. Tests:
`test/cloud-book-codes.test.ts`, `test/change-booking.test.ts`.

## The codes

Books, **Accounts and codes** (`#/books/codes`). One table per company, `book_codes`: a code of yours, its name, and the
code of Purser's it stands for. Bring it as a CSV from your package (the first row names the columns: `code` and `name`,
or `nummer` and `omschrijving`; an optional `purser` column links a row at once) or type it. A CSV adds and renames; it
never takes a code away. One code of yours may stand for several of Purser's; each of Purser's stands for one of yours.

Without a list, files carry Purser's own accounts and VAT codes, as before. With a list, a code of Purser's that none of
yours stands for is **missing**, not filled in.

## Needs a code

A bill goes into the files from its **booked lines**, one row per line. The VAT rate is the one of the line's VAT code;
it is never worked out by dividing VAT by net. A bill is left out as a whole, and stands on the list with the reason, when

- a line has no VAT code (for example 9% and 21% on one line), or the lines are not the bill's total to the cent (`sum`);
- your list has no VAT code, or no account, for one a line uses.

The export answers with `x-purser-left-out` (how many) and `x-purser-needs-code` (which of Purser's codes). A bill that is
not in the books yet, because a check holds it, is in neither: there is nothing booked to hand over. `x-purser-not-in-file` names
both, and everything else a file leaves out ([connections.md](connections.md#accounting-exports-format-exports)).

## Change booking

On a bill's own page, for an owner, the accountant or the AP clerk (the `books` scope, [roles](security/roles.md)); never
the CFO, a viewer, an agent, a model or an API key. It takes, per booked line, an account, a cost centre and a VAT code,
and one reason. The request has no field for an amount, a payee or a status, and one that names any is refused.

- **The old booking stays.** The ledger takes the old entry back with a new one and posts the change as another
  (`ap-accrual|<bill>@v2`). `ap_booking_changes` keeps who, when, why, and the lines before and after; it takes no
  update and no delete. The audit log gets `ap.booking_changed`, and a refusal gets
  `ap.booking_change_refused` (`ap.booking_refused` is something else: a paid payout that is not what the CFO signed).
- **A closed month stays closed.** Its entries are not touched; the change is posted in the first open month, and the form
  says so before it is saved.
- **The VAT must be the bill's.** A code of 21% on a bill that charges 9% is refused. A line that holds two kinds is split
  into two lines: 9% and 21% together, or one rate and a part without VAT (a tourist tax, a deposit, a tip). The net and the
  VAT of the bill stay to the cent, or the split is refused. Beside a part without VAT, the taxed amount is the VAT divided by
  its rate, so it can differ from the bill by a few cents; the form shows both amounts first.
- **A wrong split is undone.** "Start again from the bill" goes back to Purser's own booking of the bill and changes it from
  there (`from_bill`). The wrong booking stays readable like any other. If the booking that stands is not Dutch VAT, going back
  to a Dutch code asks for the same word as any other change (below).
- **A corrected bill is booked afresh.** When a person later corrects an amount, the currency, the supplier or the kind of
  document, the changed booking no longer stands and Purser's own booking takes its place; the change stays readable. A
  corrected number or date leaves the booking as it is.
- **Nothing is released.** No payment check reads the booking, so a change cannot free or stop a payment.

## VAT of another country

VAT that another country charged is not in the Dutch return. Purser looks at the supplier's VAT id, never at the rate alone:
Belgium charges 21% too, and nearly any foreign rate can be written as a mix of 9% and 21%.

- **A VAT id from abroad**: the VAT stands on account 1515, never on 1510 or in box 5b. The line is never split into Dutch
  rates. Its code is `PF`, VAT of another country, at whatever rate the bill has; German 19% has its own, `PF_DE19`.
- **Dutch VAT from a supplier abroad** exists. 21% or 9% is accepted then, but only when the person ticks that this bill
  charges Dutch VAT (`dutch_vat`). The audit log keeps that.
- **No VAT id read**: the form asks the same before it takes a Dutch code. What Purser books by itself on such a bill is
  not asked: without a VAT id, a bill at exactly 21% or 9% is still booked as Dutch VAT, as before. Look at those yourself.

In the files `PF` stands as the code, with no rate, and the plain file says `abroad`.

## VAT that may not be claimed back

`P21N` and `P9N` are 21% and 9% that you paid and may not deduct; the VAT is part of the cost and does not reach the VAT
to reclaim. The first case is food and drink in a restaurant: the Dutch tax office says the VAT on food and drink for
yourself, your staff or your business contacts is not deductible when it is used in a hotel, restaurant or café, or served
by a caterer in a room set up for it; charging it on to someone else with VAT is the exception. Source:
[Belastingdienst, uitgaven in de horeca](https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aftrekken/welke_btw_is_aftrekbaar/bijzondere_situaties/uitgaven_in_de_horeca)
(page dated 3 September 2026, read 22 December 2026). Purser never chooses these codes by itself; a person does.

In the files such a line keeps its code (`P21N`, or yours for it) and never becomes a bare "21%", which a package would
claim back on import. German VAT keeps `PF_DE19` for the same reason, and the plain file says `abroad`. A draft that goes
straight to Xero without your own tax type books that VAT as part of the cost.

## The packages, from their own help pages

Read on 22 December 2026. None of these files was imported in a real administration.

| Package | What its own page says | What Purser writes |
|---|---|---|
| Exact Online | The *Inkoopboekingen* template has 31 columns. In its own example row `Bedrag` is with VAT (365.33, of which 58.33 VAT at 19%). `Code` is your own supplier code. | `exact/bills`, one row per booked line, `Bedrag` with VAT. `Dagboek: Code` and `Code` are asked once in Purser and filled in ([connections.md](connections.md#accounting-exports-format-exports)). |
| Twinfield | An Excel template for purchase bookings (page updated 15 October 2026): first a row for the creditor with your supplier code, then net rows with `Btwcode`. No column may be removed. | No file of its own. Use **Booked lines · CSV** (`lines/bills`). |
| SnelStart 12 | A CSV of bookings (`FldDagboek`, `FldGrootboeknummer`, `FldRelatiecode` …) with your own supplier code required; their helpdesk does not support it, and SnelStart Web does not have it. | No file of its own, same reason. |
| Moneybird | A purchase invoice comes in as a UBL file, uploaded or mailed (page of 6 November 2025, read again 30 December 2026). | A UBL file per invoice and credit note, with the supplier's PDF ([ubl-for-bookkeeping.md](integrations/ubl-for-bookkeeping.md)). |
| Yuki | Now called Nmbrs Accounting (page of 7 December 2026): purchase invoices go in through its web service, as XML. | None yet. |

Twinfield and SnelStart need your supplier's code in their own books. Purser never invents one, which would book the bill on
another supplier; the codes you filled in stand in the plain file's `Supplier code`. The plain file has every booked line with your codes, for an import you map yourself.

**Not verified:** whether Exact always reads `Bedrag` as an amount with VAT (only its example row shows it); whether
Twinfield takes this as CSV; any file import with ledger codes for Moneybird or Yuki (no page of theirs describes one).

## Limits

- A line with 9%, 21% and a part without VAT all at once cannot be split: the net and the VAT do not say where the parts end.
  Nor is a line of a supplier with a VAT id from abroad: two Dutch rates, or one Dutch rate and a part without VAT (French VAT
  id, 110.00 with 9.00 Dutch VAT). Purser then takes only VAT of another country, and that is not what such a bill charges.
  Book these bills by hand in your package; they stay on the list "Needs a code" and out of the files.
- Foreign VAT is booked to be reclaimed from that country. There is no code yet that makes it part of the cost.
- A supplier's next bill follows the account a person chose in Purser's chart, not yet your own account beneath it, nor
  `P21N` or `P9N`: those are chosen per bill.
- A credit note a person accepted is booked and goes along in the bills files with a minus; its booking is changed here like a
  bill's. One nobody accepted is in no ledger and no file. QuickBooks' file takes none ([connections.md](connections.md#accounting-exports-format-exports)).
- The journals written by a self-hosted runner's own CSV sink get no row for a changed booking.
