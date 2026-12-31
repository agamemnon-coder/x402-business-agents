<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Connections to other systems

**Every connection reads, notifies or exports; none moves money, approves a payment, changes a limit or writes to Purser's books.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Connections: 12, of which 4 live](assets/badges/connections-12_~C2~B7_4_live-007f78.svg)](#connections-to-other-systems)&nbsp;[![No connection moves money, approves, changes a limit or writes to the books](assets/badges/money_moved_by_a_connection-none-46596a.svg)](#connections-to-other-systems)&nbsp;[![Webhooks: signed with HMAC-SHA256](assets/badges/webhooks-HMAC--SHA256_signed-007f78.svg)](#webhooks)&nbsp;[![Slack and Teams: built, not tested live](assets/badges/Slack_~C2~B7_Teams-built~2C_not_tested_live-46596a.svg)](#slack-and-microsoft-teams)&nbsp;[![Test money only](assets/badges/money-test_only-46596a.svg)](../README.md#built-with)

[The connections](#connections-to-other-systems) · [Webhooks](#webhooks) · [Slack and Teams](#slack-and-microsoft-teams) · [Accounting exports](#accounting-exports-format-exports) · [OpenAPI](#the-read-apis-openapi) · [Connect anything](integrations/README.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/docs/hub-flow-dark.svg"><img src="assets/docs/hub-flow-light.svg" alt="Build on Purser: set the policy, call the MCP tools, receive signed events, build with SDKs; keys read and propose, only the CFO's passkey approves (animated)" width="100%"></picture>

Every connection on this page reads, notifies or exports. **None moves money, approves a payment, changes a limit or
writes to Purser's books;** an accounting system receives drafts or entries a person there checks. Every payment a
connection asks for needs the CFO's Face ID in Purser Cloud. `GET /v1/connections` returns these and more from the code (`cloud/src/connections.ts`), with the
payment rails listed apart, and `test/connections.test.ts` holds each label to what is built. Each company connects its
own systems in Settings ("Your connections"); what the platform sets up once is in
[integrations/owner-setup.md](integrations/owner-setup.md). Every connection, the payment rails and each AI client
included, with a quickstart each: [Connect Purser to anything](integrations/README.md). This page holds the details of
the webhooks, the chat formats and the accounting exports.

Labels: **live** means it is built and runs in Purser Cloud; **format export** means Purser writes a file or message in
another product's documented format, and a person or the team's own tooling takes it from there (there is no live
connection to that product); **built, not tested live** means the code exists but has not run against the real service.

```mermaid
flowchart LR
  subgraph PC["Purser Cloud"]
    B[("The company's books")]
  end
  CFO["Every payment:<br/>the CFO's Face ID in Purser Cloud"]
  B -- "read" --> R["MCP server · Read API<br/>live"]
  B -- "notify" --> W["Webhooks<br/>live"]
  B -- "notify" --> S["Slack · Teams<br/>built, not tested live"]
  B -- "export" --> F["Xero, QuickBooks, Exact CSV,<br/>ISO 20022 pacs.008<br/>format export"]
  B -- "export" --> A["Exact, Xero APIs<br/>built, not tested live"]
  B -- "export" --> M["Moneybird<br/>built, run once in a sandbox"]
  B -- "export" --> X["Full export, staged JSON<br/>live"]
  PC --- CFO
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef wait fill:#f59e0b,stroke:#b45309,color:#111827
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  class B,CFO purser
  class R,W,X ok
  class S,A wait
  class F,M rails
```

```mermaid
%%{init: {"themeVariables": {"pie1": "#10b981", "pie2": "#0ea5e9", "pie3": "#f59e0b", "pie4": "#6099f4"}}}%%
pie showData
  title The connections by label
  "live" : 4
  "format export" : 4
  "built, not tested live" : 3
  "built, run once in a sandbox" : 1
```

<sub>Record: [the table below](connections.md#connections-to-other-systems), counted by `test/docs-charts.test.ts`; it holds the connections this page describes. `GET /v1/connections` has a longer list from `cloud/src/connections.ts` (35 connections, 4 payment rails and 2 planned): each AI app, tool and way in by itself.</sub>

| Connection | Label | Direction | Where |
|---|---|---|---|
| MCP server (Connect any AI) | live | read | `/mcp`, set up per client on `/connect-ai`; [connect-claude.md](connect-claude.md) |
| Read API (REST) and its OpenAPI | live | read | `/v1/openapi.read.json` (the read API alone), `/v1/openapi.json` (everything) |
| Webhooks: `payment.paid`, `approval.needed`, `books.closed` | live | notify | `POST /v1/webhook` (an owner sets the address) |
| Slack and Microsoft Teams messages | built, not tested live | notify | `POST /v1/chat-hooks/{slack,teams}` (Connections, Slack and Teams); below |
| Xero: bills and manual journals (CSV) | format export | export | `/v1/export/csv/xero/bills` beside `/v1/export/csv/xero/journals`, or `/v1/export/csv/xero/all` alone |
| QuickBooks Online: bills (CSV) | format export | export | `/v1/export/csv/quickbooks/bills` |
| Exact Online: Inkoopboekingen and Memoriaalboekingen (CSV) | format export | export | `/v1/export/csv/exact/bills` beside `/v1/export/csv/exact/journals`, or `/v1/export/csv/exact/all` alone |
| Exact Online (REST API, from the runner) | built, not tested live | export | each company connects in Settings (`/v1/connect/exact/start`); `src/erp/exact.ts` with `ERP_EXACT_OAUTH=on` |
| Xero (API): draft bills | built, not tested live | export | each company connects in Settings (`/v1/connect/xero/start`), then `POST /v1/connect/xero/bills` |
| Moneybird (API, from the runner) | built, run once in a sandbox | export | `src/erp/moneybird.ts`, [moneybird.md](moneybird.md) |
| ISO 20022 pacs.008 | format export | export | `npm run iso20022` (`src/finance/iso20022.ts`) |
| Full export (staged JSON) | live | export | `GET /v1/export`, `POST /v1/export/staged` |

## Webhooks

An owner sets one webhook address (`POST /v1/webhook` with `{ "url": "https://…" }`, a public https host); the answer
carries its signing secret once. Every event is a POST with `x-purser-signature: t=<unix seconds>,v1=<hex>`, where
`v1` is HMAC-SHA256 over `` `${t}.${body}` `` under that secret. Check the signature and that `t` is recent before you
trust a body. Up to three attempts per event; after 20 failed deliveries in a row the webhook turns itself off.

Since 12 December 2026 an event also carries `x-purser-signature-pq: t=<unix seconds>,kid=<16 hex>,ml-dsa-65=<base64url>`
where the cloud has its signing secret: ML-DSA-65 (FIPS 204, post-quantum) over the same `` `${t}.${body}` `` under the
context `purser.cloud-webhook/v1`, by your company's own key, published at `GET /v1/pq/keys` (`webhook`). Check either
signature; `verifyWebhookPq` in `src/crypto/compositeSig.ts` is the reference check ([post-quantum.md](security/post-quantum.md#purser-clouds-own-records)).

The business events come from the runner's pushes (`POST /v1/sync`): Purser compares each invoice before and after the
push and raises an event only for a change that push made, so a replayed push raises nothing. Since 24 December 2026 a
company whose engine runs in Purser Cloud raises the same events, each once (`cloud/src/engine/events.ts`).

| Event | When | `data` |
|---|---|---|
| `approval.needed` | an invoice is filed for the CFO's Face ID | `invoice_id`, `amount`, `currency`, `due_date`, `proposal_id`, `approve_in` (Purser Cloud), `note` |
| `payment.paid` | an invoice the cloud already held becomes paid (a backlog's first push is history, not news) | `invoice_id`, `amount`, `currency`, `paid_at`, `proposal_id`, `link` |
| `books.closed` | a year-end closing entry reaches the ledger | `year`, `entry_id`, `posting_date`, `entry_hash`, `link` |

The same webhook also carries the runner's alerts and the security events (an owner recovery, a staged export). Events
carry ids, amounts and days, never a supplier's or a person's name.

```json
{ "id": "evt_…", "type": "approval.needed", "created_at": "2026-11-13T09:00:00.000Z",
  "data": { "invoice_id": "AP-0005", "amount": "1309.00", "currency": "EUR", "due_date": "2026-11-23", "proposal_id": "P-0009",
            "approve_in": "https://purser-try.max-31b.workers.dev/#/invoices", "note": "Only the CFO approves, in Purser Cloud, with Face ID." } }
```

## Slack and Microsoft Teams

Each company's owner pastes its own Slack incoming webhook URL (`https://hooks.slack.com/services/…`) or Teams Workflow
URL (the Teams "Workflows" app, "Send webhook alerts to a channel":
`https://….environment.api.powerplatform.com/powerautomate/automations/direct/workflows/…/triggers/manual/paths/invoke?…`)
in Connections, Slack and Teams (`POST /v1/chat-hooks/{slack,teams}`, a signed-in owner). Purser then posts
`approval.needed`, `payment.paid` and `books.closed` there in the formats below (`cloud/src/chatHooks.ts`), retried up
to three times, at most 30 an hour, and switched off after 20 failed events in a row; "Send a test" posts one message
and switches a hook back on. Only Slack's and Microsoft's documented hosts are accepted; Office 365 connector URLs
(`webhook.office.com`) were retired by Microsoft in May 2026 and are refused. A message carries ids, amounts, days and
Purser Cloud's own link; never an approve action, a secret or a bank detail. The URL is never shown again or exported.
A team can still relay the signed webhook into chat itself with `chatMessage(event, "slack" | "teams")` in
`cloud/src/connections.ts`. The buttons only open Purser Cloud; there is nothing to approve in chat.
Approval alerts ([cloud.md](cloud.md#approval-alerts)) post the same formats straight to a Slack or Teams incoming webhook an
owner sets in Connections, Alerts, with the payee and why the payment waits added; built and tested with stand-ins, not
yet sent live. A company that pasted the same channel under Alerts and under Slack and Teams gets `approval.needed` twice.

Slack (Block Kit, for an incoming webhook):

```json
{ "text": "Waiting for the CFO's Face ID: Invoice AP-0005, EUR 1309.00, due 2026-11-23, waits for the CFO's approval. Only the CFO approves, in Purser Cloud, with Face ID.",
  "blocks": [
    { "type": "header", "text": { "type": "plain_text", "text": "Waiting for the CFO's Face ID" } },
    { "type": "section", "text": { "type": "mrkdwn", "text": "Invoice AP-0005, EUR 1309.00, due 2026-11-23, waits for the CFO's approval. Only the CFO approves, in Purser Cloud, with Face ID." } },
    { "type": "actions", "elements": [ { "type": "button", "text": { "type": "plain_text", "text": "Review in Purser Cloud" }, "url": "https://purser-try.max-31b.workers.dev/#/invoices" } ] },
    { "type": "context", "elements": [ { "type": "mrkdwn", "text": "Purser · approval.needed" } ] } ] }
```

Microsoft Teams (an Adaptive Card 1.5 in a message, for a workflow's "post card" step):

```json
{ "type": "message", "attachments": [ { "contentType": "application/vnd.microsoft.card.adaptive", "content": {
  "$schema": "http://adaptivecards.io/schemas/adaptive-card.json", "type": "AdaptiveCard", "version": "1.5",
  "body": [ { "type": "TextBlock", "text": "Waiting for the CFO's Face ID", "weight": "Bolder", "size": "Medium", "wrap": true },
            { "type": "TextBlock", "text": "Invoice AP-0005, EUR 1309.00, due 2026-11-23, waits for the CFO's approval. Only the CFO approves, in Purser Cloud, with Face ID.", "wrap": true },
            { "type": "TextBlock", "text": "Purser · approval.needed", "isSubtle": true, "size": "Small" } ],
  "actions": [ { "type": "Action.OpenUrl", "title": "Review in Purser Cloud", "url": "https://purser-try.max-31b.workers.dev/#/invoices" } ] } } ] }
```

## Accounting exports (format exports)

Books, **Files for your bookkeeping** (`#/books/files`, `cloud/src/bookFiles.ts`): choose the package, what goes in and which
ones; the page says what will be in the file and what will not, with the reason, before it is made. Who does the books (an
owner, the accountant or the AP clerk, signed in) makes a file; everyone who may read can download an earlier one.

**Nothing goes in twice.**

- **Bills** is the purchase journal: invoices and accepted credit notes, one row per booked line. **Journals** is everything
  else: the entries that book those purchases are left out, also one that took a purchase back. **All** is the whole ledger as
  journals, only for a package without a purchase journal, and never beside the bills.
- The default is what no earlier file for the same package held. A period (issue day for bills, posting day for journals)
  leaves that out too, unless a person ticks that it goes in again, for a file that was never imported. A bill that went along
  as a bill is not in a later "all" for that package, nor the other way round; what went to Xero through its link is not in
  Xero's file, not even with that tick.
- The other way round, the link does not send a bill that was in a file for Xero (`bills` or `all`). It looks at Xero for the
  bill first. Found, it counts as arrived. Not found, it is named with the day of the file, and a person chooses: import that
  file, or send exactly these bills through the link after all (`after_all`) and leave the file. Purchases that went as
  journals are no bills in Xero, so there Purser cannot see whether the file was imported, and says so. The link sends no
  credit notes: it names them, and the file takes them.
- Every file is kept as a record (`book_exports`): who, when, what was in it by id, and its SHA-256. Asked for again it is made
  from the same ledger entries and handed out only when it is the same to the byte; otherwise the answer is that it changed.
- Purser does not see what happened in the package. Two packages, or two administrations in one package, are kept apart by
  the choice of package only; the page does say when invoices of this file were in a file for another package.

**The codes of the package are asked once** (`book_export_codes`): Exact's template marks `Dagboek: Code`, the supplier's `Code`
and `Grootboekrekening` as required. The page asks for the code of the purchase journal (and of the general journal, for the
journals) and for the code of each supplier in the file that has none yet, keeps them and fills them in. No file is made
without the journal's code, and a bill whose supplier has no code waits (`supplier`), so what is made is complete. The code a
supplier has also stands in the plain file (`Supplier code`), for a package that asks for it (Twinfield, SnelStart). Xero and
QuickBooks take a supplier by its name.

**What is not in a file is named**, on the page and in the answer's `x-purser-not-in-file` header (JSON, per reason how many
and the first twenty ids): `held` (a check still stops it), `unaccepted` (a credit note nobody accepted yet), `code` (a line
without a code), `sum` (lines that are not the total to the cent), `currency` (entries not in euros in Xero's journals, which
name no currency), `format` (credit notes QuickBooks' file cannot carry), `bills` (purchases, in the journals), `before` (in an
earlier file), `sent` (went to Xero through the link), `changed` (booked otherwise since an earlier file) and `gone` (in an
earlier file, no longer in the books), `supplier` (no code of its supplier in Exact yet), `form` (no day, or a VAT rate Purser does not know, so no UBL is made of it). `changed` and `gone` are for a person to put right in the package: Purser never sends them again
by itself. `x-purser-left-out` is only the number of bills or entries that need a code, and `x-purser-needs-code` names the
codes ([book-codes.md](book-codes.md)). A receipt, a reminder, an unreadable document and a rejected or blocked invoice are no
bill, so they are not named.

**For a program:** `GET /v1/export/csv/{format}/{kind}` with a read-scoped key, optionally `from` and `to`: the same formats
and the same rule between `bills`, `journals` and `all`. It keeps no record and knows of no earlier file: the program keeps
its own.

RFC 4180 CSV: comma, CRLF, decimal dot; a cell that would start a spreadsheet formula is prefixed with `'`. A bill without a
printed subtotal goes out at its total (less the VAT, when that was read), and its line says so. The rows carry the company's own
accounts and VAT codes when it keeps a list. **A credit note** has a minus on its amounts. Xero's page asks for exactly that ("If
your item is a credit note, add the price as a negative amount"). QuickBooks' page says "Discounts and credit notes are not
supported", so there they are named and entered by hand. Exact's import page and template say nothing about one; Exact's API
takes the amounts of a purchase credit note as negative, and the file does the same: check that on the first import. Each file
follows the product's published import page as read on 13 November 2026 (Exact again on 22 December; all three again on 30
December). None was imported in a real administration here: check the first import against your own company's settings.

| Format | Kind | Columns, and what to know |
|---|---|---|
| Xero | bills | `*ContactName, *InvoiceNumber, *InvoiceDate, *DueDate, Description, *Quantity, *UnitAmount, *AccountCode, *TaxType, TaxAmount, Currency` ("Import bills and credit notes"). Dates DD/MM/YYYY; amounts tax-exclusive (choose *Tax exclusive* at import); `TaxType` holds your own VAT code, or the rate of the booked VAT code (e.g. `21%`) while you keep no list. The page names the fields; the template file needs a Xero login, so compare its headers once. Xero makes one bill of all rows with the same number, also from two suppliers, so a number that is twice in a file gets the supplier behind it (or the id), and Xero advises at most 500 items per file. |
| Xero | journals, all | `*Narration, *Date, Description, *AccountCode, *TaxRate, *Amount` ("Add, import and post manual journals"). Narration and date on a journal's first line only; debits positive, credits negative; euros only (the file has no currency column: an entry in another currency is left out and named), 300 lines per file. `journals` leaves the purchases out; `all` has them. |
| QuickBooks Online | bills | `Bill No, Supplier, Bill Date, Due Date, Account, Line Description, Line Amount, Line Tax Code, Line Tax Amount, Currency` ("Import bills"; QuickBooks maps the columns in its import screen). Dates DD/MM/YYYY. No credit notes: QuickBooks takes none in this file. No journals yet: QuickBooks imports journals by account name, not by the account numbers Purser books to. |
| Exact Online | bills | The *Inkoopboekingen* template's 31 columns, verbatim (`Dagboek: Code` … `Kostendrager: Omschrijving`). Dates year-month-day (Exact's D2), decimal dot (N1). `Dagboek: Code` and the supplier's `Code` are the ones you filled in; `Boekstuknummer` stays empty, for Exact to number. |
| Booked lines | bills | `Supplier, Invoice number, Invoice date, Due date, Currency, Line, Account, Account name, Cost centre, VAT code, VAT rate, Net, VAT, VAT may be claimed back, Document, Supplier code, Purser`: every booked line, amounts without VAT; `VAT may be claimed back` is yes, no or abroad; `Document` is invoice or credit note, whose amounts have a minus; for a package without a file of its own (Twinfield, SnelStart). |
| Exact Online | journals, all | The *Memoriaalboekingen* template's 23 columns, verbatim. One `Bedrag` per line, debit positive, credit negative; `Boekstuknummer` is Purser's entry number, so an entry's lines stay together. The day's column is `Boekdatum`, as in the template read on 30 December (Purser wrote `Boekingsdatum` before). |

**UBL files** ([integrations/ubl-for-bookkeeping.md](integrations/ubl-for-bookkeeping.md)): one per booked invoice and credit
note with the supplier's own PDF inside, one by one (`GET /v1/invoices/{id}/ubl`) or as a ZIP from the files page (format
`ubl`), for a package that takes a purchase invoice by upload or e-mail, without a link or a key. **Moneybird** has no CSV import
for purchase invoices or journal entries (its help centre: they arrive as documents, by UBL or Peppol, or through the API), so
that is its file; the runner's Moneybird connector posts through Moneybird's API. **ISO 20022:** `npm run iso20022` writes a pacs.008.001.08 message for one paid invoice; it validates
against the official schema and is pacs.008-shaped, not a message a bank sent (`src/finance/iso20022.ts` says why).

## Full export

An owner downloads every record of the company in Settings, Your data. For a program: `GET /v1/export` answers it whole,
and `POST /v1/export/staged` builds it as staged JSON parts with signed links ([cloud.md](cloud.md)).

## The read API's OpenAPI

`/v1/openapi.read.json` is the read API alone: every GET a read-scoped key may call (invoices, documents, suppliers,
payments, the transactions register, the ledger, its reports and the CSV exports), built from the route table, so it
cannot disagree with the code. `/v1/openapi.json` is the whole API. An owner makes the key in Purser Cloud (Settings, API
keys, scope `read`) and the software sends it as `Authorization: Bearer <key>`.
