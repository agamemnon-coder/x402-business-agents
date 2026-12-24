# Purser in Zapier, Make, n8n and Power Automate

A recipe for four no-code tools: they read Purser, propose a payment for the CFO's approval, follow the proposal's
status, and hear Purser's events. They can never approve. The CFO signs the exact terms with their passkey in Purser
Cloud, and the API refuses every key at the approve route. Test money only until a company goes live.

Status: **built, not tested live**. The requests are tested against Purser Cloud in-process
(`test/sdk-typescript.test.ts`, `test/connector-swagger.test.ts`), and the n8n workflow's signature check runs against
events Purser really signs (`test/n8n-workflows.test.ts`). The recipes have not been run in Zapier, Make, n8n or Power
Automate yet. Purser has no published app in their directories. What this page says about each tool was read in
that tool's own documentation on 24 December 2026.

## What you need

- **Your Purser Cloud's address**, for example `https://purser.example.com` (below: `https://<host>`).
- **A key with the scopes read and propose.** An owner makes it in Purser Cloud (Settings, API keys, "read and
  propose"). It is shown once. Keep it where the tool keeps credentials, as each recipe below says. Use
  a `read`-only key for a scenario that only reads. Never give a no-code tool an `admin` key.
- Every request sends the header `Authorization: Bearer <key>`. Answers are JSON. An error is
  `{ "error": "<a sentence>", "code": "<stable code>" }`, with 403 for a scope the key lacks and 409 when Purser will
  not file a payment (held, waiting or paid; the sentence says why).

## Test the connection first

`GET https://<host>/v1/me` with the key is the auth test: 200 with `{ tenant: { slug, name }, kind: "key", scopes }`
when the key works, 401 when it does not (expired, revoked, mistyped). Use it as Zapier's and Make's connection test
and n8n's credential test. There is no separate `/v1/whoami`: `/v1/me` is that endpoint.

## The requests

| Step | Method and URL | Answer |
|---|---|---|
| List supplier invoices | `GET https://<host>/v1/invoices?status=ready&limit=50` | `{ items: [...], next_cursor }`. Send `cursor=<next_cursor>` for the next page. |
| One invoice | `GET https://<host>/v1/invoices/AP-0004` | the invoice, with its earlier versions |
| What can be proposed | `GET https://<host>/v1/engine/invoices` | `{ items: [{ id, vendor, total, currency, payable, proposal }] }` |
| Propose a payment | `POST https://<host>/v1/engine/invoices/AP-0004/pay` (no body) | `{ proposal: { id, status: "PENDING_APPROVAL", terms_sha256, facts } }` |
| A proposal's status | `GET https://<host>/v1/engine/proposals/P-0009` | `{ proposal: { status } }`: PENDING_APPROVAL, then APPROVED and EXECUTED, or REJECTED or EXPIRED |

## Zapier

Webhooks by Zapier needs a Professional, Team or Enterprise plan
([Zapier](https://help.zapier.com/hc/en-us/articles/8496326446989)).

**Propose the invoices that are ready**, in three steps:

1. Trigger **Schedule by Zapier**, every day; then **Webhooks by Zapier, GET**, URL `https://<host>/v1/engine/invoices`,
   header `Authorization` with the value `Bearer <key>`.
2. **Looping by Zapier** over `items`, then **Filter by Zapier**: `payable` is true and `proposal id` does not exist.
3. **Webhooks by Zapier, Custom Request**: POST `https://<host>/v1/engine/invoices/{{id}}/pay`, the same header, no data.

The key then stands in the steps' settings, where everyone who can edit the Zap can read it: we found no documented
secret field for these steps. Use a key for this Zap alone, and stop it in Purser Cloud when the Zap goes.

To follow a proposal: **Webhooks by Zapier, GET** `https://<host>/v1/engine/proposals/{{proposal_id}}`, then **Paths by
Zapier** on `proposal status`.

## Make

**Propose the invoices that are ready**, in three steps:

1. **HTTP, Make a request**: GET `https://<host>/v1/engine/invoices`, authentication **API key**. In the new keychain
   entry: Key `Bearer <key>` (the word Bearer, a space, the key), placement **In the header**, parameter name
   `Authorization` ([Make](https://apps.make.com/api-key-authentication-type)). Parse response: yes.
2. **Iterator** over `data.items`, then a filter: `payable` equals true and `proposal` does not exist.
3. **HTTP, Make a request**: POST `https://<host>/v1/engine/invoices/{{id}}/pay`, the same keychain entry, no body. Set
   its error handler to **Ignore**: a 409 is Purser saying why it will not file that one.

## n8n

Two workflows to import, with n8n's own nodes only. They come in switched off and hold no key.

1. In n8n, import [`purser-propose-ready.json`](../../integrations/n8n/workflows/purser-propose-ready.json) (each weekday:
   propose what is ready) or [`purser-check-event.json`](../../integrations/n8n/workflows/purser-check-event.json) (check
   an event, then read the invoice again).
2. Make the credentials it names: **Bearer Auth** with your key as the Bearer Token; for the events also **Crypto**, with
   the webhook's secret as Hmac Secret. Pick them in the nodes.
3. In the HTTP Request nodes, replace `https://cloud.example.invalid` with your Purser Cloud's address, run it once by
   hand and publish it.

They need an n8n that has version 2 of its Crypto node, with the secret in a credential. n8n also has a Purser node
([integrations/n8n](../../integrations/n8n/README.md)).

## Power Automate

The same file works for Power Apps and Logic Apps:
[`openapi/purser.connector.swagger.json`](../../openapi/purser.connector.swagger.json), OpenAPI 2.0, which is the only
format Microsoft imports ([Microsoft](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition)).
It holds six operations: test the connection, list and read invoices, list what can be proposed, propose, and read a
proposal.

1. In Power Automate, open a solution, choose **New, Automation, Custom connector, Import an OpenAPI file**, and pick it.
2. On the General page, replace the host `cloud.example.invalid` with your Purser Cloud's host (without `https://`), and
   create the connector.
3. Make a connection. Where it asks for the API key, type `Bearer`, one space, and your key.

The word Bearer is needed: the connector sends what you type as the whole `Authorization` header
([Microsoft says the same](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-blank)). A key without it
is answered 401. Power Automate can take a few minutes before a new connector answers a test.

## Which OpenAPI file for which tool

| Tool | File |
|---|---|
| Power Automate, Power Apps, Logic Apps | `openapi/purser.connector.swagger.json` (OpenAPI 2.0) |
| A tool that takes OpenAPI 3.1 | `openapi/purser.public.yaml`, or `https://<host>/openapi.json` |
| Zapier, Make, n8n | none: the recipes above use plain requests |

`npm run openapi` writes all of them from the same route table.

## Hearing Purser's events (webhook in)

Purser Cloud posts its events to one https address per company: `approval.needed`, `payment.paid`, `payment.reopened`, `books.closed`, the
runner's alerts and security events ([connections.md](../connections.md#webhooks)).

1. Make the address in your tool. **Zapier**: trigger **Webhooks by Zapier, Catch Raw Hook** (raw, so the body can be
   checked byte for byte). **Make**: **Webhooks, Custom webhook**, with **JSON pass-through** and **Get request headers**
   on. **n8n**: import `purser-check-event.json`.
2. An owner pastes it in Purser Cloud, Connections, Signed webhook, and keeps the secret it shows once.
3. Press **Send a test** there. Purser's own events start 24 hours after the address was set, or at once when a second
   owner confirms it.

**Check the signature before you use an event.** Each one carries `x-purser-signature: t=<seconds>,v1=<hex>`, where `v1`
is HMAC-SHA256, under the secret, of `<t>.<the raw body>`. Refuse a `t` more than five minutes old, and an event `id` you
already handled.

- **Your own server**: copy [`examples/webhook-check`](../../examples/webhook-check/README.md) (Node or Python).
- **Zapier**: a **Code by Zapier** step in JavaScript; it runs Node.js with its standard library, so `node:crypto` is there
  ([Zapier](https://help.zapier.com/hc/en-us/articles/8496310939021)). Copy `checkPurserEvent` from the Node file.
- **Make**: `sha256(<t>.<the payload>; hex; <the secret>)` gives the same value as `v1`; compare them in a filter
  ([Make](https://help.make.com/text-and-binary-functions)).
- **n8n**: the imported workflow does it, without a module that self-hosted n8n would have to allow.

Purser sends an event again when your address does not answer 2xx. Zapier and Make answer 200 as soon as they receive one,
so for Purser it has arrived, also when your scenario fails after that.

Treat an event as a nudge, never as the truth: read the proposal or invoice again with your key before you act on it. An
event can approve nothing. For Slack or Teams no relay is needed: an owner pastes the channel's webhook URL in
Connections, Slack and Teams.

## Safety boundary

- A no-code tool reads (`read`) and files payments for the CFO (`propose`). It cannot approve, change a limit, make a
  key or add a person: those routes refuse a read+propose key.
- What a key files always waits for the CFO's passkey, also when the CFO set a limit for paying alone (`ap.alone_eur`).
  Do not put an "approve" button in a chat message: there is nothing a chat could approve with.
- Revoke the key in Purser Cloud (Settings, API keys) to cut a scenario off at once.

For a calendar or a spreadsheet there is no tool needed: [feeds.md](feeds.md).

See also: [all the ways to connect](README.md).
