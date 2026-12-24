<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Connections to other systems

**Every connection reads, notifies or exports; none moves money, approves a payment, changes a limit or writes to Purser's books.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Connections: 13, of which 4 live](https://img.shields.io/badge/connections-13_%C2%B7_4_live-007f78?style=flat-square&labelColor=0b1c2c)](#connections-to-other-systems)&nbsp;[![No connection moves money, approves, changes a limit or writes to the books](https://img.shields.io/badge/money_moved_by_a_connection-none-46596a?style=flat-square&labelColor=0b1c2c)](#connections-to-other-systems)&nbsp;[![Webhooks: signed with HMAC-SHA256](https://img.shields.io/badge/webhooks-HMAC--SHA256_signed-007f78?style=flat-square&labelColor=0b1c2c)](#webhooks)&nbsp;[![Slack and Teams: built, not tested live](https://img.shields.io/badge/Slack_%C2%B7_Teams-built%2C_not_tested_live-46596a?style=flat-square&labelColor=0b1c2c)](#slack-and-microsoft-teams)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[The connections](#connections-to-other-systems) · [Webhooks](#webhooks) · [Slack and Teams](#slack-and-microsoft-teams) · [Accounting exports](#accounting-exports-format-exports) · [OpenAPI](#the-read-apis-openapi) · [Connect anything](integrations/README.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/docs/hub-flow-dark.svg"><img src="assets/docs/hub-flow-light.svg" alt="Build on Purser: set the policy, call the MCP tools, receive signed events, build with SDKs; keys read and propose, only the CFO's passkey approves (animated)" width="100%"></picture>

Every connection on this page reads, notifies or exports. **None moves money, approves a payment, changes a limit or
writes to Purser's books;** an accounting system receives drafts or entries a person there checks. Every payment needs the
CFO's Face ID in Purser Cloud. `GET /v1/connections` returns these from the code (`cloud/src/connections.ts`), with the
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
  B -- "export" --> A["Exact, Xero, QuickBooks APIs<br/>built, not tested live"]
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
  "built, not tested live" : 4
  "built, run once in a sandbox" : 1
```

<sub>Record: [the table below](connections.md#connections-to-other-systems), counted by `test/docs-charts.test.ts`; `GET /v1/connections` returns the same list from `cloud/src/connections.ts`, and `test/connections.test.ts` holds each label to what is built.</sub>

| Connection | Label | Direction | Where |
|---|---|---|---|
| MCP server (Connect any AI) | live | read | `/mcp`, set up per client on `/connect-ai`; [connect-claude.md](connect-claude.md) |
| Read API (REST) and its OpenAPI | live | read | `/v1/openapi.read.json` (the read API alone), `/v1/openapi.json` (everything) |
| Webhooks: `payment.paid`, `payment.reopened`, `approval.needed`, `books.closed` | live | notify | `POST /v1/webhook` (an owner sets the address) |
| Slack, Microsoft Teams, Google Chat, Discord and Telegram messages | built, not tested live | notify | `POST /v1/chat-hooks/{product}` (Connections, Your company's channels); below and [messages.md](integrations/messages.md) |
| Xero: bills and manual journals (CSV) | format export | export | `/v1/export/csv/xero/bills`, `/v1/export/csv/xero/journals` |
| QuickBooks Online: bills (CSV) | format export | export | `/v1/export/csv/quickbooks/bills` |
| Exact Online: Inkoopboekingen and Memoriaalboekingen (CSV) | format export | export | `/v1/export/csv/exact/bills`, `/v1/export/csv/exact/journals` |
| Exact Online (REST API, from the runner) | built, not tested live | export | each company connects in Connections (`/v1/connect/exact/start`); `src/erp/exact.ts` with `ERP_EXACT_OAUTH=on` |
| Xero (API): draft bills | built, not tested live | export | each company connects in Connections (`/v1/connect/xero/start`), then `POST /v1/connect/xero/bills` |
| QuickBooks Online (API): connect only | built, not tested live | export | `/v1/connect/quickbooks/start`; bills push planned: [quickbooks-plan.md](integrations/quickbooks-plan.md) |
| Moneybird (API, from the runner) | built, run once in a sandbox | export | `src/erp/moneybird.ts`, [moneybird.md](moneybird.md) |
| ISO 20022 pacs.008 | format export | export | `npm run iso20022` (`src/finance/iso20022.ts`) |
| Full export (staged JSON) | live | export | `GET /v1/export`, `POST /v1/export/staged` |

## Webhooks

An owner sets one webhook address (`POST /v1/webhook` with `{ "url": "https://…" }`, a public https host); the answer
carries its signing secret once. Every event is a POST with `x-purser-signature: t=<unix seconds>,v1=<hex>`, where
`v1` is HMAC-SHA256 over `` `${t}.${body}` `` under that secret. Check the signature and that `t` is recent before you
trust a body: [`examples/webhook-check`](../examples/webhook-check/README.md) does it in Node and Python, ready to copy.

**When your address does not answer 2xx** (since 24 December 2026), Purser tries three times at once. Then it sends the
event again after 5 minutes, 30 minutes, 2, 6 and 24 hours, each counted from the try before. After that it gives up, and
the console shows it under Connections, Signed webhook, where an owner can send it once more.

- The event's `id` stays the same on every try; the time and the signature are new. Handle each `id` once.
- One payment, approval or closed year is one event, also when Purser hears of it twice.
- Events can arrive late and out of order: read the invoice or proposal again before you act on one.
- An event that waits is dropped when the webhook is replaced, removed or switched off: it never goes to a new address.
- At most 200 events wait per company, and at most 100 finished ones are kept, for 14 days.
- After 20 events in a row that failed their first tries the webhook turns itself off. A test that arrives turns it on again.
- Not sent again: the goodbye to a replaced webhook, a test, and an event over the hourly limit.

`POST /v1/webhook/test` (in the console: "Send a test") sends one signed `webhook.test` that holds nothing of the company.

Since 12 December 2026 an event also carries `x-purser-signature-pq: t=<unix seconds>,kid=<16 hex>,ml-dsa-65=<base64url>`
where the cloud has its signing secret: ML-DSA-65 (FIPS 204, post-quantum) over the same `` `${t}.${body}` `` under the
context `purser.cloud-webhook/v1`, by your company's own key, published at `GET /v1/pq/keys` (`webhook`). Check either
signature; `verifyWebhookPq` in `src/crypto/compositeSig.ts` is the reference check ([post-quantum.md](security/post-quantum.md#purser-clouds-own-records)).

The business events come from a runner's pushes (`POST /v1/sync`) and, since 24 December 2026, from Purser Cloud's own
engine (`cloud/src/businessEvents.ts`): Purser compares each invoice before and after its records are stored and raises an
event only for a change they made, so the same records again raise nothing. The first fill of a company's books raises no
old events.

| Event | When | `data` |
|---|---|---|
| `approval.needed` | an invoice is filed for the CFO's Face ID | `invoice_id`, `amount`, `currency`, `due_date`, `proposal_id`, `approve_in` (Purser Cloud), `note` |
| `payment.paid` | an invoice the cloud already held becomes paid (a backlog's first push is history, not news) | `invoice_id`, `amount`, `currency`, `paid_at`, `proposal_id`, `paid_count`, `link` |
| `payment.reopened` | an invoice that was paid no longer is: the bank returned the payment, or a statement line was a mistake | `invoice_id`, `amount`, `currency`, `status` (now), `reopened_at`, `proposal_id`, `paid_count`, `link`, `note` |
| `books.closed` | a year-end closing entry reaches the ledger | `year`, `entry_id`, `posting_date`, `entry_hash`, `link` |

**After `payment.reopened`, read the invoice again** (`GET /v1/invoices/{id}`) before you undo or do anything: the event
only says that something changed. `paid_count` says which time the invoice was paid. Paid, reopened and paid again gives
three events, each with an `id` of its own (`paid_count` is `2` in the last); a replayed push sends none again. Once a
payment is reopened, Purser stops sending a `payment.paid` for it that still waits. One already on its way can still
arrive late, so the invoice itself is what counts, never the order in which events arrive.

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
in Connections, Your company's channels (`POST /v1/chat-hooks/{slack,teams}`, a signed-in owner). Google Chat, Discord and
Telegram work the same way: [integrations/messages.md](integrations/messages.md). Purser then posts
`approval.needed`, `payment.paid`, `payment.reopened` and `books.closed` there (`cloud/src/chatHooks.ts`, words and formats in
`cloud/src/messageFormats.ts`), retried up
to three times, at most 30 an hour, and switched off after 20 failed events in a row; "Send a test" posts one message
and switches a hook back on. Only Slack's and Microsoft's documented hosts are accepted; Office 365 connector URLs
(`webhook.office.com`) were retired by Microsoft in May 2026 and are refused. A message carries ids, amounts, days and
Purser Cloud's own link; never an approve action, a secret or a bank detail. The URL is never shown again or exported.
A team can still relay the signed webhook into chat itself with `chatMessage(event, "slack" | "teams")` in
`cloud/src/connections.ts`. The buttons only open Purser Cloud; there is nothing to approve in chat.
Approval alerts ([cloud.md](cloud.md#approval-alerts)) post the same formats straight to a Slack or Teams incoming webhook an
owner sets in Connections, Alerts, with the payee and why the payment waits added; built and tested with stand-ins, not
yet sent live.

The formats of `chatMessage`, for a team that relays the signed webhook itself:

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

`GET /v1/export/csv/{format}/{kind}` with a read-scoped key, optionally `from` and `to` (days; issue day for bills,
posting day for journals). RFC 4180 CSV: comma, CRLF, decimal dot; a cell that would start a spreadsheet formula is
prefixed with `'`. Credit notes, and rejected or blocked invoices, are left out of the bills. Each file follows the
product's published import page as read on 13 November 2026; check the first import against your own company's
settings (tax codes, journals, supplier codes are set per company and are left for the import to map).

| Format | Kind | Columns, and what to know |
|---|---|---|
| Xero | bills | `*ContactName, *InvoiceNumber, *InvoiceDate, *DueDate, Description, *Quantity, *UnitAmount, *AccountCode, *TaxType, TaxAmount, Currency` ("Import bills and credit notes"). Dates DD/MM/YYYY; amounts tax-exclusive (choose *Tax exclusive* at import); `TaxType` holds the rate (e.g. `19%`) until mapped to your Xero tax rate. The page names the fields; the template file needs a Xero login, so compare its headers once. |
| Xero | journals | `*Narration, *Date, Description, *AccountCode, *TaxRate, *Amount` ("Add, import and post manual journals"). Narration and date on a journal's first line only; debits positive, credits negative; base currency only, 300 lines per file. |
| QuickBooks Online | bills | `Bill No, Supplier, Bill Date, Due Date, Account, Line Description, Line Amount, Line Tax Code, Line Tax Amount, Currency` ("Import bills"; QuickBooks maps the columns in its import screen). Dates DD/MM/YYYY. No journals yet: QuickBooks imports journals by account name, not by the account numbers Purser books to. |
| Exact Online | bills | The *Inkoopboekingen* template's 31 columns, verbatim (`Dagboek: Code` … `Kostendrager: Omschrijving`). Dates year-month-day (Exact's D2), decimal dot (N1). `Dagboek: Code` and the supplier `Code` are left for your administration. |
| Exact Online | journals | The *Memoriaalboekingen* template's 23 columns, verbatim. One `Bedrag` per line, debit positive, credit negative; `Boekstuknummer` is Purser's entry number, so an entry's lines stay together. |

**Moneybird** has no CSV import for purchase invoices or journal entries (its help centre: they arrive as documents, by
UBL or Peppol, or through the API), so there is no Moneybird file; the runner's Moneybird connector posts them through
Moneybird's API. **ISO 20022:** `npm run iso20022` writes a pacs.008.001.08 message for one paid invoice; it validates
against the official schema and is pacs.008-shaped, not a message a bank sent (`src/finance/iso20022.ts` says why).

## Full export

An owner downloads every record of the company in Settings, Your data. For a program: `GET /v1/export` answers it whole,
and `POST /v1/export/staged` builds it as staged JSON parts with signed links ([cloud.md](cloud.md)).

## The read API's OpenAPI

`/v1/openapi.read.json` is the read API alone: every GET a read-scoped key may call (invoices, documents, suppliers,
payments, the transactions register, the ledger, its reports and the CSV exports), built from the route table, so it
cannot disagree with the code. `/v1/openapi.json` is the whole API. An owner makes the key in Purser Cloud (Settings, API
keys, scope `read`) and the software sends it as `Authorization: Bearer <key>`.
