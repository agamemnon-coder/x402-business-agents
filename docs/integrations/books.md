# Bookkeeping packages: what each connection does today

Read from the code on 24 December 2026. "Stand-in" means a program in `test/fakes/` that answers in the shapes the
vendor documents: no company, no sandbox and no real books were reached. Only Moneybird has ever run against the
vendor's own system, once, with test data.

| Package | Reads suppliers | Reads open bills | Writes | Reads back what it wrote | Tested against |
|---|---|---|---|---|---|
| Moneybird | yes | yes | supplier, bill with PDF, credit note, payment, journal entry | yes | its sandbox, [once, 12 Nov](../runs/2026-11-12-moneybird-sandbox.md); open bills: stand-in only |
| [e-Boekhouden.nl](e-boekhouden.md) | yes | yes | supplier, bill, payment, journal entry (counts at once) | bill and payment | stand-in |
| [Visma eAccounting](visma-eaccounting.md) | yes | yes | supplier, bill and journal entry as drafts; payment on a booked bill | bill and payment | stand-in |
| [QuickBooks Online](quickbooks.md) | yes | yes, without a bank account | supplier, bill, payment, journal entry (counts at once) | the bill's total | stand-in |
| [AFAS Profit](afas.md) | yes, never makes one | yes, without a BIC | bill blocked for payment, payment, journal entry (counts at once) | bill and payment | stand-in |
| Exact Online | yes | no | supplier, purchase entry, credit note, bank entry, journal entry | payment status only | stand-in |
| Business Central | yes | no | supplier, invoice, credit note, journal entry; the payment waits in a journal for a person | the total | stand-in |
| Odoo 17, 18 | yes | no | supplier, bill, credit note, payment, journal entry; a person matches payment and bill | the total | stand-in |
| Xero, in Purser Cloud | no | no | draft bills | no | stand-in |
| Xero, on your own computer | no | no | contacts, manual journals as drafts | no | stand-in |
| QuickBooks Online, in Purser Cloud | no | no | nothing yet: it only signs in | not applicable | stand-in |
| [SnelStart](snelstart.md), [Twinfield](twinfield.md), [Yuki](yuki.md) | no | no | a file of journal entries; a person imports it | no | the file's columns and amounts; never imported |

"Reads open bills" is a function of the connector. **No command uses it yet**: the mode in which the package holds the
bills and Purser pays them ([erp.md](../erp.md#erp-is-the-master)) is built and tested, for Moneybird too, but nothing
in the runner starts it. Turning the mode on only stores the setting.

## What holds for every package

- **It never makes someone a payee.** A name or an account number read from a package is data. Purser proposes a payment
  only when name, IBAN and BIC are already on Purser's own allowlist; anything else goes to a person
  (`test/erp-packages-payee.test.ts`).
- **It approves nothing.** Above the limit the CFO signs the exact terms with Face ID. A payment written to a package is
  a booking and moves no money.
- **Once.** Purser records what it sent, writes its own mark into the booking, and looks for the mark before it writes.
  Where an answer was lost and the mark cannot settle it, a person looks (`needs_review`).
- **One run at a time per package.** A second run sends nothing. After a run that was stopped halfway, wait 30 minutes.
- **A changed bill or journal entry is not corrected** in e-Boekhouden.nl, Visma, QuickBooks or AFAS: a person does that
  there. Purser says so and sends nothing.
- **Live calls need a go**: `ERP_LIVE_GO=yes`, a call budget and a call log ([erp.md](../erp.md#a-go-and-a-call-budget)).

## Why three packages get a file

SnelStart reviews every application (at least five named customers, a certification of about twelve days, EUR 250 a key);
Twinfield asks a paid API subscription and a certification every two years. Yuki's interface is open to its customers,
but gives an open bill no currency and no account number, and books a journal entry at once with no link to the bill.
A connector for Yuki is left to build.

No UBL invoice file is made: Purser keeps no supplier address or VAT number in Purser Cloud, so the file would be
incomplete. Forward the supplier's own UBL file instead: SnelStart and Yuki read those, and Twinfield does through
Basecone. No Auditfile Financieel (XAF) either: Yuki takes it only for the years before you started, and the pages of
SnelStart and Twinfield name no import of it.
