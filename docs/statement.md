# The statement of account beside the books

Once a month a bookkeeper lays each supplier's statement of account ("rekeningoverzicht") beside the books. This does the
laying side by side in Purser Cloud. A person reads the answer, decides, and writes to the supplier.

**No real statement was tried.** Everything below was built and measured on made-up suppliers and made-up papers.

## What a person sees

One page, behind the document itself (`#/invoices/AP-…/statement`) and on that supplier's page. There is no menu item. First
what makes the rest less sure: lines that do not add up to the statement's own total, another bank account than the one on
file, a newer statement. Then four lists:

1. **Never came in**: on the statement, and not in the company's invoices.
2. **Paid, but still open there.** Paid after the day of the statement is told, and not asked.
3. **Different from your books**: in the books and not on the statement, or on it with another amount.
4. **Credit notes not used yet.**

Below them the questions code does not answer: a number that only looks like one in the books, one that was refused here,
one the supplier calls paid and the books do not. And a draft mail in Dutch or English, by the language of the statement,
without an address. Purser sends nothing.

## How it works

Code reads, matches and writes the sentences. **No model reads it**: a statement is a table, a wrong
digit in it is a wrong question to a supplier, and code can prove what it read where a model cannot.

- `src/statement/read.ts` tells a statement by its heading and its list, and reads each line: number, day, amount, open or
  paid. With a running balance, the balance before and after a line must prove its amount. A line that can be read in two
  ways is left out and counted. `proven` keeps only a line whose number and amount stand on that very line of the text.
- `src/statement/compare.ts` matches by the number (`invoiceKey`). The same number written another way (`sameInvoiceNo`), or
  another number for the same amount on nearly the same day, is a question and never a match. Of invoices of one same amount it holds
  the 40 nearest in days beside a number; past those it asks nothing.
- `src/statement/draft.ts` writes the question. It holds numbers, days and amounts, and no other word of the statement.
- `src/statement/ledger.ts` runs it in the company's own engine, each time it is asked, and writes nothing at all.
- `cloud/src/statement.ts` is the route (`GET /v1/statements/{id}`), `cloud/src/consoleStatement.ts` the page.

## What it may not do

It makes no invoice, payment, supplier or booking, and ends no hold. As a statement comes in (`src/ap/inbox.ts`), code
files it as "other", so it cannot be paid, corrected into an invoice or accepted as a credit note. Before, the word
"creditnota" or "factuur" in its list could file it as one.

**Where there is any doubt a person is asked.** A bill can have a list with a statement's name on it, and a bill that is put away is not
paid. So when a model calls the paper an invoice, or when it prints a number or a last day of payment of its own beside the
list, it is filed as an invoice and held (`maybe_a_bill`): never paid by itself, and never put away. Some statements and some
bills wait for that one answer. No amount and no bank
account of it is kept with it in the ledger then; the document itself is kept as every document is. That it names another
account is said; the account itself is not shown.

## When it says that it cannot

Nothing is compared, and the page says why, when the supplier is not on file by its full name, when there is more than one
currency, when none is printed and that supplier's invoices do not all have the same one, and when the paper is a scan
without text. An older statement than the last one is compared, says so, and gets no draft.

## What it misses

- A statement whose heading uses words it does not know, German and French ones among them, stays an unknown paper.
- A scan that a model read well is still not compared.
- Statements filed before 30 December 2026 keep the kind they had.
- A payment on the statement that names no invoice: which invoices it settled is not known, so none of them is called open.
- Accounts that are no IBAN are not compared with the one on file.
- A supplier that writes under another name than the one on file is not recognised.

## Measured

`test/statement.test.ts` makes 24 statements (two layouts, Dutch and English, with other ways to write numbers, days and money)
and reads them back from their PDFs: 199 of 199 lines right, none that was not there. The reader was written with those
layouts in view, so this says that it does what it was built for, not how it does on a supplier's own paper. Two
statements someone else had made up for the [Finder's lab](../fixtures/finder-lab/README.md) say more: at first sight it read
one whole, and none of the two lines of the other, and said so. It now reads both.
