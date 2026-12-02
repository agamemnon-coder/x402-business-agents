# Shadow mode: back-test Purser on your paid invoices

**What Purser would have done with invoices you already paid: paid alone within the limit, sent to the CFO, or held
for a person, each with the reason.** Code only by default: no bank is called, no model is asked, nothing is paid,
proposed or booked. Test money only.

```bash
npm run shadow -- paid-invoices.csv --alone-limit 2000.00
```

It writes `paid-invoices.shadow.json`, `.md` and `.html` and prints the summary. The rows are replayed oldest first
through the same code the invoice inbox runs: the payables checks (`codeFindings` and `codeRequires` in
`src/ap/checkerCore.ts`) and, for an invoice the agent could pay alone, the CFO policy's checks before code approves a
payment alone (the limit, four eyes, the second key, the unusual-amount and first-payment rules in `src/policy/`). The
replay is `src/shadow/replay.ts`; the tests are `test/shadow.test.ts`.

## The example

[`sample-paid-invoices.csv`](sample-paid-invoices.csv) is **made-up data**: five months of a small company's supplier
invoices, with no real company, supplier or account in it (the IBANs are published example numbers). Its report, made
with `npm run shadow -- docs/shadow/sample-paid-invoices.csv --out docs/shadow --stem sample-report --alone-limit 2000.00`:
[Markdown](sample-report.md), [HTML](sample-report.html), [JSON](sample-report.json). `test/shadow.test.ts` makes it
again from the CSV and fails if a committed file differs, so the report is always what the code says.

In it: the same invoice paid twice (BTX-2026-02, sent again as a reminder), a supplier whose bank details changed
(Lagerhaus Nord), a lookalike name at another account ("Bergtex Textll GmbH"), an IBAN that fails its checksum, two
amounts far above the supplier's usual, and three rows the file itself gets wrong (no amount, a credit note, a date
that is not a day), refused with their line numbers.

## The CSV

One row per paid supplier invoice, with a header line. Commas, semicolons or tabs (whichever the header uses), quoted
fields as in RFC 4180, UTF-8 with or without a BOM. Lines starting with `#` before the header are comments.

| Column | Required | Names it may go by (case, spaces and punctuation do not count) | Accepted |
| --- | --- | --- | --- |
| supplier | yes | supplier, vendor, payee, beneficiary, creditor, name, leverancier, lieferant | any text |
| IBAN | yes (the cell may be empty) | iban, account, account number, bank account, rekeningnummer, kontonummer | an IBAN, with or without spaces, or a plain account number |
| amount | yes | amount, amount paid, total, invoice amount, gross, bedrag, betrag | `1850.00`, `1,850.00`, `1.850,00`, `1850`, `€ 1850`, `EUR 1850` |
| currency | yes | currency, ccy, cur, valuta, währung | a three-letter code, or `€`, `$`, `£` |
| invoice number | yes | invoice number, invoice no, invoice, invoice id, factuurnummer, rechnungsnummer | any text |
| invoice date | yes | invoice date, issue date, document date, factuurdatum, rechnungsdatum | `2026-03-02`, `02-03-2026`, `02/03/2026`, `02.03.2026` (day first; `--dates mdy` for month first) |
| paid date | yes (the cell may be empty) | paid date, payment date, paid on, value date, betaaldatum, zahlungsdatum | as the invoice date |
| BIC | no | bic, swift, swift code | a BIC |
| description | no | description, memo, details, omschrijving, period | text; a month in it ("Office rent March 2026") tells monthly invoices apart |

A row that cannot be read (no amount, a negative amount or credit, a currency that is not a code, a date that is not a
day, a payment dated before its invoice, an account that is neither an IBAN nor an account number, fewer fields than
the header) is refused on its own, with its line number and why, and listed in the report; the other rows are
replayed. A file without a required column is refused whole (exit 2), naming the columns it lacks. At most 20,000 rows
and 8 MB.

## Options

- `--alone-limit 2000.00` (or `none`): the limit to pay alone, in EUR, for this replay only. Without it, Purser's
  default holds: no limit, so the CFO signs every payment.
- `--policy <key>=<value>`: any other CFO policy value for this replay, such as `approval.anomaly_multiple=4` or
  `approval.four_eyes_eur=10000.00` (the keys are in `src/policy/rules.ts`). The report lists every value it used.
- `--new-suppliers wait`: no supplier is on file, so each supplier's first invoice waits to be added. By default each
  supplier's first account in the file is taken as on file.
- `--dates mdy`: read `03/02/2026` as 2 March (month first).
- `--with-agents [--budget-usd 1.00]`: the Checker agent decides on each row too (`KIT11_ANTHROPIC_API_KEY`), within a
  hard dollar cap for the whole replay; once it is spent, or without a key, code decides, labelled. As in the inbox, the
  agent can only make an outcome stricter. This is the only option that uses the network.

## In Purser Cloud

`POST /v1/engine/shadow` takes the same CSV as the body (`Content-Type: text/csv`, at most 2 MB) and answers the JSON
report, replayed under the company's own CFO policy in force (`?alone_limit=2000.00` or `none` for this replay only;
`?format=md` or `?format=html` for the report as a page). A read key is enough: it writes nothing, proposes nothing and
asks no model.

## What a replay cannot know

- Only the CSV's fields are checked. What an invoice's own text says (words that try to steer its reader, another
  account named in a footer, lines that do not add up) is not in the file, so those checks do not run.
- Which suppliers the company had verified: each supplier's first account in the file stands in for it.
- Anything outside the file: the history each check sees is the rows before it.
- In real use a person clears a recurring pair once (the same supplier and amount within 45 days, under another number)
  and it is not asked again; the replay counts each such row.
