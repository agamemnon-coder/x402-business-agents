<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# ERP connectors

**Purser keeps its own books and can send them to a company's ERP, and read back what the ERP holds; no CSV needed.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Moneybird: run live once, in a sandbox administration, 12 November](https://img.shields.io/badge/Moneybird-run_live_once_%C2%B7_sandbox_%C2%B7_12_Nov-007f78?style=flat-square&labelColor=0b1c2c)](moneybird.md)&nbsp;[![Exact Online, Business Central and Odoo: not tested against a live system yet](https://img.shields.io/badge/Exact_%C2%B7_Business_Central_%C2%B7_Odoo-not_tested_live_yet-46596a?style=flat-square&labelColor=0b1c2c)](#what-is-needed-to-go-live)&nbsp;[![Each object sent once, never posted twice](https://img.shields.io/badge/sent-once_%C2%B7_never_posted_twice-007f78?style=flat-square&labelColor=0b1c2c)](#how-a-sync-behaves)&nbsp;[![No CSV needed](https://img.shields.io/badge/CSV-not_needed-007f78?style=flat-square&labelColor=0b1c2c)](#erp-connectors)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[What it does](#what-it-does) · [ERP is the master](#erp-is-the-master) · [How a sync behaves](#how-a-sync-behaves) · [A go and a call budget](#a-go-and-a-call-budget) · [Commands](#commands) · [Going live](#what-is-needed-to-go-live) · [What the ledger sends](#what-the-ledger-sends-today) · [Next](#next) · [Moneybird](moneybird.md)

</div>

Purser keeps its own books and can also send them to a company's ERP: suppliers, purchase invoices (with the PDF),
payments and journal entries. It can read back the chart of accounts, the suppliers and whether an invoice is paid.
No CSV is needed. e-Boekhouden.nl, Visma eAccounting, QuickBooks Online and AFAS Profit have a page each, and one table
says what every package does today: [integrations/books.md](integrations/books.md). Design: [docs/archive/superpowers/specs/2026-11-08-erp-connectors-design.md](archive/superpowers/specs/2026-11-08-erp-connectors-design.md).

**Status: built and tested against the vendors' documented request and answer shapes. Moneybird ran live once, in a
sandbox administration with test data, on 12 November 2026: sent, corrected, read back and reconciled to the cent
(docs/moneybird.md). Exact Online, Business Central and Odoo have not been tested against a live system yet, and neither
have e-Boekhouden.nl, Visma eAccounting, QuickBooks Online and AFAS Profit.** Each
connector needs a test administration and its credentials first (below).

Moneybird, for small companies, has its own page: [docs/moneybird.md](moneybird.md).

```mermaid
flowchart LR
  L[("Purser's own books")] --> SY{"The ERP sync<br/>sent once, step by step"}
  SY --> S1["1 · Suppliers"] --> S2["2 · Purchase invoices<br/>with the PDF"] --> S3["3 · Payments"] --> S4["4 · Journal entries"]
  S4 --> MB["Moneybird<br/>run live once, sandbox"]
  S4 --> EX["Exact Online"]
  S4 --> BC["Business Central"]
  S4 --> OD["Odoo 17, 18"]
  SY -. "an object found only in part" .-> NR["needs_review<br/>a person looks"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef wait fill:#f59e0b,stroke:#b45309,color:#111827
  class L,SY purser
  class S1,S2,S3,S4 purser
  class MB ok
  class EX,BC,OD,NR wait
```

## What it does

| | Exact Online | Business Central | Odoo |
|---|---|---|---|
| Supplier | `crm/Accounts` (IsSupplier) + `crm/BankAccounts` | `vendors` (bank account: a person adds it) | `res.partner` + `res.partner.bank` |
| Purchase invoice | `purchaseentry/PurchaseEntries` (type 30) with lines | `purchaseInvoices` + `purchaseInvoiceLines`, posted only if its total matches | `account.move` `in_invoice`, posted only if its total matches |
| The PDF | `documents/Documents` + `DocumentAttachments` | `attachments` + `attachmentContent` | `ir.attachment` |
| Correction | credit note (type 31) | `purchaseCreditMemos` linked to the invoice | `account.move` `in_refund` (`reversed_entry_id`) |
| Payment | `financialtransaction/BankEntries` | `vendorPayments` (in the payment journal; a person posts it) | `account.payment` outbound |
| Journal entry | `generaljournalentry/GeneralJournalEntries` | `journals({id})/journalLines` | `account.move` `entry` |
| Paid or not | `cashflow/Payments` | `purchaseInvoices.status` | `account.move.payment_state` |

## ERP is the master

A mode per company (30 November; `src/erp/master.ts`, `test/erp-master.test.ts`). By default Purser keeps its own bills
and sends them to the ERP (above). A company whose bookkeeper already enters and approves bills in the ERP can turn it
round: the ERP holds the bills, Purser pays them. **No command starts this yet**: the switch below stores the setting, and
`pullErpBills` and `payErpBills` run only in the tests.

| | |
|---|---|
| **Switch** | `npm run erp -- master on --connector moneybird --by <who>` (or `off`): the ledger's setting `erp.master`, audited with who (`setting.changed`, `erp_master.mode`). Off: nothing is pulled, and the ERP is never called for it. |
| **Pull** | `pullErpBills`: the ERP's bills that are approved and unpaid. Moneybird: `GET documents/purchase_invoices.json?filter=state:open\|late`, then each bill's supplier (`GET contacts/{id}.json`: `sepa_iban`, `sepa_bic`, `sepa_iban_account_name`). The filter only narrows the list; each bill's own state is judged again. |
| **Never paid** | A draft (`new`, `saved`: unapproved), a bill in a payment run (`pending_payment`), paid, with any payment registered on it already (part-paid counts as paid: a person settles the rest), deleted (void), with no amount, or in a state Purser does not know. Recorded (`erp_master.skipped`), never planned. |
| **Checks** | The bill becomes an invoice for Purser's own path (`proposeInvoicePayment`): the supplier and its IBAN, BIC and account holder must be the ones on the allowlist; the fraud checks, the duplicate guard, the reserve floors and the FX checks all run. A bill that fails one is escalated (`erp_master.escalated`) and planned again only when the ERP's bill changes. |
| **Approve** | Every plan waits for the CFO's passkey over its exact terms. Only within the limit the CFO signed for paying alone (`ap.alone_eur`, in force by a signed policy change) does code approve it (`approveWithinLimit`, with its own checks); above it, the CFO signs. |
| **What is signed** | The bill as Purser read it, as fixed text (`billText`: ERP and bill id, number, supplier, amount, due date, account holder, IBAN, BIC, reference; not its state). Its SHA-256 is the plan's evidence (`type: invoice`), inside the terms the passkey signs. |
| **Pay** | `payErpBills`: only plans the CFO approved. The bill is read from the ERP again first. Not approved and unpaid any more (paid, in a payment run, back to draft, deleted): refused. Its text no longer hashing to the signed one (another amount, IBAN, supplier, due date or reference): refused. Either way the approval is cancelled (`cancelApproved`; a new plan and a new signature are needed) and `erp_master.refused` says why. Otherwise the executor pays it, with its own check of the stored terms against the signed hash. |
| **Write back** | Once the ledger holds the transfer as `PAID`: one payment on the bill, `transaction_identifier` the Airwallex transfer's id. Moneybird: `POST documents/purchase_invoices/{id}/payments.json`, after a `GET` of the bill finds no payment with that identifier, so a retry after a lost answer writes nothing twice. A write-back that fails is tried again on the next run. |
| **Idempotent** | One row per ERP bill in the ledger (`erp_master_bills`, key: connector and the ERP's bill id): a second pull plans nothing again. The payout's request id is derived from the bill (`src/payouts/requestId.ts`), so even a lost row cannot pay it twice: Airwallex refuses or adopts the repeat. |
| **States** | `proposed` → `paid` → `written_back`; or `escalated`, or `refused`. `npm run erp -- master` lists them. |
| **Other ERPs** | Any ERP behind `ErpBillSource` (list approved bills, read one, record a payment once by its transaction id). Moneybird is built (its connector ran live in a sandbox on 12 November; this mode has run only against the stand-in). Exact Online, Business Central and Odoo have clients here, but their bill reads (Exact `purchaseentry/PurchaseEntries` with the supplier's `crm/BankAccounts`, Business Central `purchaseInvoices`, Odoo `account.move` `in_invoice` with `res.partner.bank`) and what counts as approved in each are not built yet. |

What it does not do: it does not create or change a bill in the ERP, approve one there, or take a bill the ERP has not
approved; it does not pay part of a bill; it runs when the runner calls it (no ERP webhooks yet). Tested only against
the Moneybird stand-in (`test/fakes/moneybird.ts`, every request body checked against Moneybird's OpenAPI schema) and
Airwallex's stand-in; no live call.

## How a sync behaves

- Order: suppliers, then invoices, then payments, then journal entries. Something whose supplier or invoice is not in
  the ERP yet waits for the next run.
- Sent once: `erp_sync` keeps the ERP's id and the hash of what was sent. Unchanged objects are skipped.
- Step by step: a push made of several requests (a supplier and its bank account; an invoice header, its lines, the PDF
  and the post action; journal lines) records each step that succeeded in `erp_sync.progress_json`. A retry or the next
  run resumes from the first step not done, so a rate limit on a later request never makes a second header or repeats
  an earlier line.
- One run at a time per package (`erp_runs`): a second `sync --live`, `correct` or autopilot pass sends nothing while
  another is sending. A run that was stopped halfway keeps its place for 30 minutes.
- Never posted twice: whenever an earlier run left a row (pending or failed) with no step recorded, or an answer never
  came, the connector first asks the ERP whether the object is already there. A lookup that fails is retried as a
  lookup; nothing is sent blind. An object found only in part (an invoice header without all its lines, a supplier
  without its bank account, an Odoo bill not posted) is not taken as sent: it goes to a person (`needs_review`).
- Waits for a person (`needs_review`): when the ERP holds the object in a state a person must look at. Business Central
  and Odoo post an invoice only when their own computed total is the invoice's, to the cent; otherwise it stays in draft
  with the difference named. Such an object is never sent again, never looked up and never marked sent by a sync, and a
  payment against it waits. A person settles it: `npm run erp -- resolve --connector bc --object invoice:<id> --as
  synced --by <who>` once they finished it in the ERP, or `--as retry` to let the next sync try again.
- Never overwritten: something that changed after it was sent is marked `needs_correction`. An invoice is corrected with
  a credit note plus the new version (`npm run erp -- correct ...`), a journal entry with a reversal plus the new one.
  Each part is recorded as soon as it succeeds, so a correction run again after a failure goes on from there. If the
  answer to a part never came, the ERP may hold it, and a lookup cannot tell two versions of one invoice apart. So
  that part is not sent again: it goes to a person (`needs_review`), who looks in the ERP and says `--as retry` (not
  there) or `--as synced --external-id <its id>` (there, complete). The next `correct` goes on from there. A changed
  supplier or payment goes to a person.
- The PDF: an invoice from the inbox takes the PDF the inbox stored, checked against its SHA-256. If that file is not on
  this machine, or is another file now, the invoice is not sent: it fails with that reason. Whether the file is here is
  not a change to an invoice already sent: the hash holds the document's own hash, not the file.
- Retries: rate limits, server and network errors, with back-off and the ERP's Retry-After up to two minutes; an ERP
  that asks to wait longer fails the push, naming the wait. Everything else fails with the ERP's own message. Every
  result is in the audit log.
- Stops at the call budget (below): the object it was sending fails with that reason and keeps the steps already done,
  and what follows is not tried. The next run goes on from there.

## A go and a call budget

Every `--live` command needs three settings, or it refuses to run and calls nothing:

- `ERP_LIVE_GO=yes`: the owner's go for this run.
- `ERP_CALL_BUDGET`: the approved number of requests, for every command of the run together.
- `ERP_CALL_LOG`: a file outside the repository that counts them.

Each request is written to the log before it is sent, a retry and a lookup too: the time, the method and the endpoint,
never a body or a header. The request that would go over the number is not sent. Each live command ends by saying how
many are used, and `npm run erp -- calls` shows the log by endpoint.

## Commands

```sh
npm run erp -- list                                  # which settings each connector still needs (names only)
npm run erp -- sync --connector exact --dry-run      # the requests a sync would send, redacted; nothing is sent
npm run erp -- sync --connector exact --live         # send what changed
npm run erp -- pull --connector exact --live         # read the ERP's chart of accounts and suppliers
npm run erp -- status                                # what was sent, what failed, what needs a correction
npm run erp -- correct --connector exact --object invoice:<id> --live
npm run erp -- resolve --connector bc --object invoice:<id> --as synced|retry --by <who> [--external-id <id>]   # a person settles needs_review
npm run erp -- calls                                 # the run's call log by endpoint, against the approved number
```

A dry run needs no account: without settings it uses example settings and says so.

## What is needed to go live

Secrets go in the environment only (or, for Exact's rotating refresh token, `data/erp/exact.token.json`, outside git,
mode 600). Never in the repository or the chat. Two runs never refresh Exact's token at once: load, refresh and save
happen under a lock file next to it (`exact.token.json.lock`; one left by a run that died is taken over after a minute),
and the file is written to a temporary file and renamed, so a crash leaves the old token or the new one. A token file
that cannot be read says so and asks to authorise Exact Online again.

### Exact Online

**Connected in Purser Cloud** (built, not yet run against a live Exact administration): once the platform has registered
Purser Cloud's Exact app, each company's owner connects its own administration (Connections, **Connect Exact Online**;
`/v1/connect/exact/start`). The tokens are sealed per company. The company's runner sets `ERP_EXACT_OAUTH=on` and posts
purchase invoices and journals through Exact's REST API with that company's token. Without it, with your own app:

1. Register an app in the Exact App Center (a client id, a client secret, a redirect URI).
2. A person with access to the administration authorises it once; the code from the redirect is exchanged for a
   refresh token (`ERP_EXACT_REFRESH_TOKEN`). Exact rotates it on every refresh and it expires after 30 days unused.
3. Settings: `ERP_EXACT_CLIENT_ID`, `ERP_EXACT_CLIENT_SECRET`, `ERP_EXACT_DIVISION`, `ERP_EXACT_PURCHASE_JOURNAL`,
   `ERP_EXACT_GENERAL_JOURNAL`, `ERP_EXACT_BANK_JOURNALS` (`{"1200":"20"}`; a payment in a currency other than EUR, USD or GBP leaves from 1203, so map it too when FX payouts are used), `ERP_EXACT_VAT_CODES`
   (`{"NL21":"…","NL9":"…","NL0":"…","EU_RC":"…","NONEU_RC":"…","EXEMPT":"…","NONE":"…"}`, exclusive codes); optional
   `ERP_EXACT_GL_MAP`, `ERP_EXACT_DOCUMENT_TYPE` (from `documents/DocumentTypes`), `ERP_EXACT_AP_ACCOUNT`,
   `ERP_EXACT_BASE_URL` (other countries).
4. To confirm in a test division before going live: the sign of a payment on a bank entry line
   (`ERP_EXACT_PAYMENT_SIGN`, default -1), and that lines of a credit note take negative amounts.

### Business Central
1. Register an application in Microsoft Entra ID with the application permission **API.ReadWrite.All** for Dynamics 365
   Business Central, grant admin consent, and add the application in Business Central (Microsoft Entra Applications)
   with the permission sets it needs.
2. Settings: `ERP_BC_TENANT`, `ERP_BC_ENVIRONMENT`, `ERP_BC_COMPANY_ID`, `ERP_BC_CLIENT_ID`, `ERP_BC_CLIENT_SECRET`,
   `ERP_BC_GENERAL_JOURNAL_ID`, `ERP_BC_PAYMENT_JOURNAL_ID`, `ERP_BC_VAT_CODES`; optional `ERP_BC_LOCAL_CURRENCY`
   (default EUR), `ERP_BC_GL_MAP`, `ERP_BC_POST_INVOICES` (`on` posts a matching invoice; otherwise it stays in Draft).
3. Not in API v2.0's standard resources, so a person does it in Business Central: a vendor's bank account, posting the
   payment journal. Journal entries go in the company's currency only.

### Odoo (17, 18)
1. Create an API key for an integration user (Preferences, Account Security, New API Key).
2. Settings: `ERP_ODOO_URL`, `ERP_ODOO_DB`, `ERP_ODOO_LOGIN`, `ERP_ODOO_API_KEY`, `ERP_ODOO_PURCHASE_JOURNAL_ID`,
   `ERP_ODOO_GENERAL_JOURNAL_ID`, `ERP_ODOO_BANK_JOURNALS` (`{"1200":6}`; map 1203 too for FX payouts), `ERP_ODOO_TAX_IDS` (`account.tax` ids per
   VAT treatment, 0 for none); optional `ERP_ODOO_COMPANY_CURRENCY`, `ERP_ODOO_GL_MAP`, `ERP_ODOO_POST` (`on`).
3. A person reconciles a payment with its bill in Odoo (the payment register); journal entries go in the company's
   currency only.
4. Odoo 17 and 18 differ on a payment's reference: `account.payment.memo` exists from 18.0; 17.0 has no such field
   (create refuses it) and takes `ref` through its `_inherits` of `account.move` (odoo/odoo 17.0 and 18.0,
   `addons/account/models/account_payment.py`). The connector asks the server's version once (`common.version`) and
   uses the right field to create and to find a payment. A dry run asks no server and prints Odoo 18's shapes.

## What the ledger sends today

`src/erp/source.ts` maps what Purser already records: the payees on the allowlist, the invoices, the PAID payouts, and
the GL journal's other movements. The Treasury flow's own invoices carry no issue date (the due date stands in) and no VAT split;
movements in Metal's test token (USDZ) are not an ISO currency and are left out. The payables inbox (`src/ap`) feeds its
invoices through the same model, with Dutch 21% or 9% VAT when the invoice shows it; the bookkeeping core
(`src/ledger`) does not feed it yet.

## Next

A first run of each connector in a sandbox or trial; a command that starts the mode in which the ERP is the master; a
Yuki connector; webhooks from the ERP; customer (sales) invoices.
