<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Connect Purser to anything

**Every way in and out of Purser, each with its honest label and a quickstart; integrations read and propose, only the CFO's passkey approves.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![purser-client on npm](https://img.shields.io/npm/v/purser-client?style=flat-square&labelColor=0b1c2c&color=007f78&label=npm%20purser-client)](https://www.npmjs.com/package/purser-client)&nbsp;[![MCP: 17 tools, 5 prompts](https://img.shields.io/badge/MCP-17_tools_%C2%B7_5_prompts-007f78?style=flat-square&labelColor=0b1c2c)](#mcp-claude-and-other-ai-clients)&nbsp;[![Webhooks: HMAC-SHA256 signed](https://img.shields.io/badge/webhooks-HMAC--SHA256_signed-007f78?style=flat-square&labelColor=0b1c2c)](#webhooks-out)&nbsp;[![API: OpenAPI 3.1](https://img.shields.io/badge/API-OpenAPI_3.1-007f78?style=flat-square&labelColor=0b1c2c)](#rest-and-openapi)&nbsp;[![Approve: the CFO's passkey only](https://img.shields.io/badge/approve-the_CFO%27s_passkey_only-007f78?style=flat-square&labelColor=0b1c2c)](#at-a-glance)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#at-a-glance)

[Build today](#what-you-can-build-today) · [Coming](#what-is-coming) · [At a glance](#at-a-glance) · [Rails](#payment-rails) · [MCP](#ai-agents-over-mcp) · [API](#the-api-and-webhooks) · [SDKs](#typescript-sdk) · [Webhooks](#webhooks-out)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/docs/hub-flow-dark.svg"><img src="../assets/docs/hub-flow-light.svg" alt="Build on Purser: set the policy, call the MCP tools, receive signed events, build with SDKs; keys read and propose, only the CFO's passkey approves (animated)" width="100%"></picture>

Every way into Purser and out of it, on one page: the payment rails, AI agents over MCP, the API and its webhooks,
no-code tools, accounting packages, Peppol, ISO 20022, chat and the full export. Each has its honest label, a quickstart
of a line or two and a link to its guide. Purser Cloud shows the same list (its Connections page), read from
`GET /v1/connections` (`cloud/src/connections.ts`), and `test/connections-hub.test.ts` holds this page to it.

**The rule behind all of them.** An agent or an integration may **read** and **propose**. Only the CFO's **passkey**
approves money: a signed-in person in Purser Cloud signs the exact terms; one changed cent and the approval no
longer matches the terms. No key, agent, integration, webhook or chat message can approve. The approve route refuses every API key
(`POST /v1/engine/proposals/{id}/approve` needs a signed-in person's session). If the CFO set a pay-alone limit
(`ap.alone_eur`, off unless set), a proposal within it is paid under the CFO's own policy, and the answer says so in
`alone`. Test money only until a company goes live.

**The labels.** **live**: built, and running in Purser Cloud. **sandbox** or **testnet**: live calls to the service's
test environment, with test money. **format export**: Purser writes a file or message in the other product's documented
format, and a person or the team's own tooling takes it from there; there is no live connection to that product.
**built, not tested live**: the code (or the recipe) exists and is tested against stand-ins, not against the real
service. **built, run once in a sandbox**: as it says. **planned**: not built yet; the guide says what it needs. No
label here is stronger than its record.

**What each one really does today**, checked against the code on 24 December 2026: [status.md](status.md).

**Setting it up.** Each company connects its own systems in Purser Cloud, Connections (each card shows what is
connected, not connected, or not available yet). What the platform registers once (OAuth apps, redirect URIs, secrets,
costs, reviews): [owner-setup.md](owner-setup.md). Invoices by e-mail from Gmail or Outlook:
[email-forwarding.md](email-forwarding.md). QuickBooks bills, planned: [quickbooks-plan.md](quickbooks-plan.md).

## What you can build today

Six things the parts below are for. Only the second has a dated run against the real service so far; the others are built
and tested against stand-ins. Each one reads or proposes; the CFO's passkey still signs every payment.

| Build this | How | Uses |
|---|---|---|
| **Invoices by e-mail, paid after Face ID** | Forward supplier invoices to the company's own inbox address; Purser reads and checks each one and files the payment for the CFO | [the e-mail inbox](email-forwarding.md) (after the company's signed agreement; no forwarded invoice on record yet) |
| **"What needs my Face ID?" in Claude or ChatGPT** | Add `/mcp` as a remote MCP server and ask; the `needs_face_id` prompt lists what waits for you | [MCP](#mcp-claude-and-other-ai-clients) |
| **A Monday CFO brief in Slack** | An n8n schedule, the Purser node (invoices, proposals) and a Slack message | [n8n](#n8n), [Slack and Teams](#slack-and-microsoft-teams-approval-notifications) |
| **Page the CFO when an approval waits** | Point the `approval.needed` webhook at your pager or chat; check its HMAC-SHA256 signature first | [Webhooks out](#webhooks-out) |
| **Post paid payments to your ledger** | Take `payment.paid` (and `books.closed`) from the webhook and write them to your ERP | [Webhooks out](#webhooks-out), [Accounting](#accounting) |
| **Your own agent files payments** | `listPayableInvoices()`, then `proposePayment(id)`, then `getProposal(id)` until the CFO signs | [TypeScript SDK](#typescript-sdk) (`npm i purser-client`) |

```ts
import { Purser } from "purser-client";                 // a key with read and propose, from the environment
const p = new Purser({ baseUrl: process.env.PURSER_URL!, apiKey: process.env.PURSER_API_KEY! });
const ready = (await p.listPayableInvoices()).filter((i) => i.payable);
const { proposal } = await p.proposePayment(ready[0]!.id); // filed for the CFO, never paid by the key
console.log((await p.getProposal(proposal.id)).status);   // PENDING_APPROVAL until the CFO signs with Face ID
```

## What is coming

Planned, not built yet: each is in [ROADMAP.md](../../ROADMAP.md) and [roadmap-v2.md](../roadmap-v2.md) with its first step.

| Next | What it gives a builder |
|---|---|
| **Policies as code, checked before the CFO signs** | Approval matrices written as policy (Cedar) and proven free of contradictions and gaps by a solver |
| **Portable agent mandates** | An outside agent carries a short-lived mandate (SD-JWT signed by the CFO's passkey) and presents it over RFC 9421 HTTP signatures |
| **A native signer app** | The CFO signs on a phone app that shows the parsed terms itself, with hardware attestation |
| **A transparency log** | Every invoice and refusal gets an inclusion proof in a Merkle-tree log, checkable offline |
| **QuickBooks bills** | Purser's bills sent to QuickBooks Online ([quickbooks-plan.md](quickbooks-plan.md)); today it is a file | 

## At a glance

The sponsors' services are the money rails (Airwallex, Alta (formerly Metal), Visa through Airwallex's Airi) and the
model (Claude, by Anthropic). Everything else on this page connects to Purser itself: it reads, proposes, receives the
books or carries a message, and none of it moves money.

### The active stack

<img src="../assets/integrations/active-stack.png" alt="The active stack, each with a dated run on record: Airwallex (sandbox: payments, cards, webhooks), Alta, formerly Metal (testnet: mandates on chain), Claude by Anthropic (live: the models and the MCP connector), Visa via Airwallex Airi (sandbox: test card, passkey per purchase), T:0 (sandbox: the books, read back) and Moneybird (sandbox: run once)" width="100%">

Six services, each with a dated run on record (the proof is in the table below). Everything else on this page is built
or planned and **not active yet**: it joins the stack once it has run live against the real service.

Each mark is the file on record, unchanged: sources and hashes in [src/ui/logos/README.md](../../src/ui/logos/README.md)
and [docs/assets/logos/SOURCES.md](../assets/logos/SOURCES.md); permissions in
[logo-permissions.md](../evidence/logo-permissions.md). Visa and T:0 are named in text. A mark names a service Purser
connects to: never "certified", "endorsed", "approved by" or "partner of".

### Where each one stands

The labels in the tables further down are the catalogue's. This table adds one stricter question: **is there a dated
run on record?**

| Badge | Means |
|---|---|
| ![LIVE](badges/live.svg) | Ran against the real service (or its sandbox or testnet), with a dated record linked. |
| ![READY](badges/ready.svg) | Code done and tested against stand-ins; waits for credentials or a first recorded run. |
| ![PARTIAL](badges/partial.svg) | Code exists, but a named piece is missing. |
| ![LISTED](badges/listed.svg) | Named only; nothing built yet. |

| Partner | Status | Catalogue label | Proof, or what is missing |
|---|---|---|---|
| Airwallex | ![LIVE](badges/live.svg) | sandbox | [Soak, 20 Nov](../runs/2026-11-20-airwallex-soak.md): 30 supplier payments, 5 negative controls refused; [API coverage, 19 Nov](../runs/2026-11-19-airwallex-coverage.md). Check: `npm run health`. |
| Alta (testnet) | ![LIVE](badges/live.svg) | testnet | [Series, 19 Nov](../runs/2026-11-19-alta-series.md): 21 mandate-checked payments, 3 refused on chain; [refusals, 20 Nov](../runs/2026-11-20-alta-refusals.md). Check: `npm run health`. |
| Visa via Airwallex Airi | ![LIVE](badges/live.svg) | sandbox | [vic-5, 14 Nov](../runs/2026-11-14-vic-5.md): Airi's test card, terms hash read back, credential reuse refused. Check: `npm run airi:vic-5 -- --dry`. |
| Claude (MCP connector) | ![LIVE](badges/live.svg) | live | Added in the Claude iOS app on 13 Nov ([how it was verified](../connect-claude.md#which-clients-were-verified-and-how)). |
| Claude (models in Purser) | ![LIVE](badges/live.svg) | not a catalogue row | [Payables agents' evals, 20 Nov](../runs/2026-11-20-claude-ap-evals.md): Haiku, Sonnet and Opus, 62 of 62 cases each. |
| T:0 | ![LIVE](badges/live.svg) | sandbox | [Read-back, 14 Nov](../runs/2026-11-14-t0-readback.md): 95 entries, every account to the cent; [at every payment, 20 Nov](../runs/2026-11-20-partner-rails.md). Check: `npm run t0 -- accounts`. |
| Moneybird | ![LIVE](badges/live.svg) | built, run once in a sandbox | [Sandbox administration, 12 Nov](../runs/2026-11-12-moneybird-sandbox.md): read back, 0 differences. |
| Agent API (local MCP) | ![LIVE](badges/live.svg) | sandbox | [An outside agent, 29 Oct](../runs/2026-10-29-agent-api.md). |

<details><summary><b>Not active yet</b>: built or planned, each with what it still needs</summary>

| Partner | Status | Catalogue label | Proof, or what is missing |
|---|---|---|---|
| ChatGPT, Cursor, VS Code, Gemini CLI, Windsurf | ![READY](badges/ready.svg) | built, not tested live | Nothing to build: one try per client with the demo token, then a record ([setup per client](../connect-claude.md)). |
| Airwallex sandbox in Code Mode (MCP) | ![READY](badges/ready.svg) | built, not tested live | Tested against a stand-in gateway; no live read on record ([codemode.md](../codemode.md)). |
| Read API (REST), Webhooks, Full export | ![READY](badges/ready.svg) | live | Served by Purser Cloud; no dated outside run on record yet ([connections.md](../connections.md)). |
| A2A Agent Card | ![READY](badges/ready.svg) | built, not tested live | Served at `/.well-known/agent.json`; no agent has read it on record. |
| TypeScript and Python SDKs | ![READY](badges/ready.svg) | built, not tested live | Tested in-process ([TypeScript](#typescript-sdk), [Python](#python-sdk)); TypeScript on npm (`purser-client`), Python not on PyPI yet; no run against a deployed cloud on record. |
| Zapier and Make | ![READY](badges/ready.svg) | built, not tested live | Recipes on the HTTP modules ([no-code.md](no-code.md)); not run in Zapier or Make. |
| n8n | ![READY](badges/ready.svg) | built, not tested live | On npm as `n8n-nodes-purser` since 1 Dec (the tarball's node and credential load as n8n loads them); not yet tried in an n8n instance ([n8n](#n8n)). |
| Xero | ![READY](badges/ready.svg) | format export; built, not tested live | CSV export, the runner's API and the Purser Cloud connect; needs Xero's OAuth app ([owner-setup.md](owner-setup.md#16-xero)). |
| QuickBooks Online | ![PARTIAL](badges/partial.svg) | format export; built, not tested live | CSV export and the connect flow; sending bills is planned ([quickbooks-plan.md](quickbooks-plan.md)). |
| Exact Online | ![READY](badges/ready.svg) | format export; built, not tested live | CSV export, connect and the runner's connector; needs Exact's app ([erp.md](../erp.md#exact-online)). |
| Business Central and Odoo | ![READY](badges/ready.svg) | built, not tested live | The runner's connectors; need a sandbox or trial ([erp.md](../erp.md)). |
| Slack and Microsoft Teams | ![READY](badges/ready.svg) | built, not tested live | Needs a company's own webhook URL; no real channel has received a post ([setup](#slack-and-microsoft-teams-approval-notifications)). |
| E-mail alerts, and WhatsApp through the API only | ![READY](badges/ready.svg) | built, not tested live | Needs a Resend key, or Twilio's WhatsApp sandbox (the console's form does not offer WhatsApp) ([cloud.md](../cloud.md#approval-alerts)). |
| Gmail and Outlook (invoices by e-mail) | ![PARTIAL](badges/partial.svg) | built, not tested live | The mail domain is routed since 18 December 2026 ([cloud.md](../cloud.md)); no forwarded invoice is on record. The SPF, DKIM and DMARC results of incoming mail are read on arrival, tested with header fixtures only ([email-forwarding.md](email-forwarding.md)). |
| Google Workspace and Microsoft 365 | ![READY](badges/ready.svg) | built, not tested live | The runner's polling; needs the owner's OAuth apps ([workplace.md](workplace.md)). |
| Sign in with Google, Microsoft, GitHub and Apple | ![READY](badges/ready.svg) | built, not tested live | Tested against a stand-in provider; needs the platform's OAuth apps ([owner-setup.md](owner-setup.md#12-sign-in-with-google)). |
| Peppol invoices (UBL) and ISO 20022 | ![READY](badges/ready.svg) | built, not tested live; format export | Files only, nothing to connect: `npm run peppol:check -- <file.xml>`, `npm run iso20022`. |
| Peppol network | ![LISTED](badges/listed.svg) | planned | Needs a certified Access Point, the owner's choice ([peppol.md](peppol.md#receiving-over-peppol-the-owners-step)). |

</details>

### How it fits together

```mermaid
flowchart LR
  agent["AI agent<br/>Claude, any MCP client, the API"] -->|reads, proposes| purser["Purser<br/>the CFO's policy and limits"]
  purser -->|above the limit| passkey["CFO's passkey<br/>Face ID on the exact terms"]
  passkey -->|signed terms| purser
  purser --> awx["Airwallex<br/>transfers, cards, FX"]
  purser --> alta["Alta, formerly Metal<br/>mandates and x402 on testnet"]
  purser --> airi["Visa via Airwallex Airi<br/>a credential for one purchase"]
  awx --> ledger["Purser's ledger"]
  alta --> ledger
  airi --> ledger
  ledger --> t0["T:0 (sandbox)"]
  ledger --> books["Moneybird (sandbox)"]
```

No arrow from an agent, a key or an integration reaches a rail without passing Purser's policy, and above the limit only
the CFO's passkey opens it ([the rule](#connect-purser-to-anything)).

### Connect in 5 minutes

Sandbox, testnet and test cards only: no real card, no real money. Keys go into the environment (a runner's `.env`, which
git ignores) or into a Worker as a secret, from `worker/`: `npx wrangler secret put <NAME> --config <its wrangler file>`
(the prompt asks for the value). Never into git, code or a chat.

#### Airwallex

1. Open a sandbox account ([Airwallex's sandbox guide](https://www.airwallex.com/docs/developer-tools/sandbox-environment/sandbox-environment-overview)).
2. In the sandbox web app, make a scoped API key: Read or Write per resource, no more than [the scoped key](../airwallex.md#the-scoped-key) lists.
3. Set `AIRWALLEX_CLIENT_ID` and `AIRWALLEX_API_KEY` in the runner's environment.
4. `npm run health`. Working: `ok    airwallex sandbox: EUR …` (the balances). The whole story: [run-it.md](../run-it.md).

#### Alta (formerly Metal)

1. In the [Alta testnet console](https://console-testnet.metalntwx.com), make an RPC endpoint; fund test accounts from
   the faucet ([Alta's guide](https://docs.metalntwx.com/build/prepare/fund-a-test-account)).
2. Set `METAL_RPC_URL` (the URL is the credential) and `METAL_ENDPOINT_SECRET`.
3. `npm run health`. Working: `ok    metal chain id: 63825`, `ok    metal finality`, `ok    x402 facilitator: ready`.
4. Mandates and payments: [metal-award.md](../metal-award.md).

#### Visa via Airwallex Airi

1. Install Airwallex's [airi-cli](https://github.com/airwallex/airi-cli) and sign in with `airi-cli auth login`.
2. Add only Airi's test card. The Airwallex sandbox keys from above go alongside.
3. `npm run airi:vic-5 -- --dry`: the whole flow on labelled stand-ins, no network. Working: every check ok, marked STAND-IN.
4. Live preflight (3 read-only Airi calls, no purchase): `KIT11_AIRI_RAIL=on VIC5_GO=yes npm run airi:vic-5 -- preflight`.
   Details: [visa-award.md](../visa-award.md).

#### Claude

1. In Claude: Settings, Connectors, *Add custom connector*; paste `https://<your-purser-cloud>/mcp`.
2. Sign in with a connector token (Purser Cloud, Connections, Connect your AI) or the demo company's `purser-demo-read-only`.
3. Ask "What needs my attention?". Working: Purser's read tools answer with the company's books. Claude Code:
   `claude mcp add --transport http purser <address>/mcp`. Every client: [connect-claude.md](../connect-claude.md).
4. Optional, Claude inside Purser (reading invoices, the agents): `KIT11_ANTHROPIC_API_KEY` in the runner's environment;
   `npm run health` then says `ok    claude api key: set`.

## Payment rails

Money moves only on these, and only within the limits the CFO signed or after the CFO's Face ID on the exact terms. T:0
is an outside ledger in the same group: it receives the books and moves no money. The services are named as the ones
Purser calls; no endorsement implied.

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| Airwallex | sandbox | Sandbox keys in the runner's environment (`AIRWALLEX_CLIENT_ID`, `AIRWALLEX_API_KEY`); `npm run health` checks them, and [run-it.md](../run-it.md) runs the whole story. | [airwallex.md](../airwallex.md) |
| Alta (formerly Metal) | testnet | An Alta testnet RPC from the Alta console in `METAL_RPC_URL`; `npm run health` checks it. A mandate per agent on chain, x402 payments. | [metal-award.md](../metal-award.md) |
| Visa via Airwallex Airi | sandbox | `npm run airi:vic-5 -- --dry` runs the flow on labelled stand-ins with no network; `preflight` and `live` need `KIT11_AIRI_RAIL=on`, the Airwallex sandbox keys and Airi. | [visa-award.md](../visa-award.md) |
| T:0 (outside ledger) | sandbox | `T0_API_KEY` in the environment, then `npm run t0 -- push --rate USD=0.92 --dry-run`, then without `--dry-run`. | [t0.md](../t0.md) |
| Open banking payment initiation (PSD2) | planned | Nothing to connect yet: it needs an aggregator contract (a licensed payment initiation service provider). The adapter's shape runs only against an in-memory stand-in in the tests. | [below](#open-banking-payment-initiation-planned-stand-in-only) |

### Open banking payment initiation (planned, stand-in only)

**Planned: needs an aggregator contract (e.g. a licensed PIS provider); not connected.** A supplier payment initiated
from the company's own bank account through a PSD2 aggregator, instead of an Airwallex transfer. What exists is the rail
adapter's shape, `src/openBanking/pis.ts`, and an in-memory stand-in, `src/openBanking/standIn.ts`, that plays the
aggregator in the tests. There is no aggregator client, no aggregator account and no network call in the repository;
the runner's executor has no case for the kind `open_banking_payment` (it refuses one with "no executor for
open_banking_payment yet"), and the approval page does not offer it on the phone.

The shape keeps the other rails' exactly-once rules (`test/open-banking-pis.test.ts`, on the stand-in):

| Step | What the adapter does |
|---|---|
| Guard | `hashFirst`, then the execution guard (`beginExecution`): the terms hash, the CFO's stored passkey signature, the window. One changed cent is refused before any call. |
| Before the call | The payment row is written `SUBMITTING` in the guard's own transaction (`pis_payments`). |
| Idempotency | The request id (an aggregator's `X-Request-ID`) is derived from the company's key and the bill, as `src/payouts/requestId.ts` derives Airwallex's: not the amount; a refused or rejected attempt moves to the next derived id. |
| SCA | The aggregator answers with an SCA redirect: the account holder authorises at their own bank. That comes after the CFO's passkey in Purser, never instead of it. |
| Ambiguous answer | A timeout, an error or a duplicate request id: the request id is looked up; only exactly this payment (amount, currency, creditor IBAN) is adopted. Otherwise the row stays `SUBMITTING` for a person. Never resent. |
| Status | Polled (`followPisPayment`): `ACSC` is paid (`EXECUTED`); `RJCT` or `CANC` fails it; anything else waits. A webhook, once an aggregator has one, would only ask for this poll. |

To connect one: a contract with a licensed aggregator, its sandbox keys, a `PisProvider` that calls its API (payment
initiation, status, look-up by request id), the kind added to the executor, the approval page, the confirmation channel
and the cancel window, and a dated sandbox run on record before any label above "planned".

## AI agents over MCP

One remote MCP server per Purser Cloud, at `/mcp`: 15 read tools, resources and prompts; with a token made to propose,
it can file a payment for the CFO. No tool approves or pays. Each client's exact config for your cloud's address is on
its `/connect-ai` page.

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| MCP server (Connect any AI) | live | Add `https://<your-purser-cloud>/mcp` to any client that speaks MCP over HTTP; sign in with a connector token (Connections, Connect your AI) or the demo company's `purser-demo-read-only`. | [connect-any-ai.md](../connect-any-ai.md) |
| Claude | live | claude.ai or the Claude apps: Settings, Connectors, *Add custom connector*, paste the `/mcp` address. Claude Code: `claude mcp add --transport http purser <address>/mcp`. | [connect-claude.md](../connect-claude.md#claude) |
| ChatGPT | built, not tested live | Apps, **+**, *Add custom MCP server*, URL `<address>/mcp`, authentication OAuth. | [connect-claude.md](../connect-claude.md#chatgpt) |
| Cursor | built, not tested live | The *Add to Cursor* link on `/connect-ai`, or `.cursor/mcp.json`. | [connect-claude.md](../connect-claude.md#cursor) |
| VS Code | built, not tested live | The *Add to VS Code* link on `/connect-ai`, or *MCP: Add Server*, *HTTP*. | [connect-claude.md](../connect-claude.md#vs-code-github-copilot-agent-mode) |
| Gemini CLI | built, not tested live | `gemini mcp add --transport http purser <address>/mcp` | [connect-claude.md](../connect-claude.md#gemini-cli) |
| Windsurf | built, not tested live | `serverUrl` and `headers` in its `mcp_config.json`. | [connect-claude.md](../connect-claude.md#windsurf-now-devin-desktop) |
| Microsoft Copilot (Copilot Studio) | built, not tested live | An agent's *Tools*, *Model Context Protocol*, URL `<address>/mcp`, OAuth 2.0 *Dynamic discovery*; published to Microsoft 365 Copilot and Teams. | [connect-claude.md](../connect-claude.md#microsoft-copilot-copilot-studio) |
| GitHub Copilot (cloud agent and CLI) | built, not tested live | A repository's *Copilot*, *MCP servers* configuration with the Agents secret `COPILOT_MCP_PURSER_AUTH`, or `~/.copilot/mcp-config.json`. | [connect-claude.md](../connect-claude.md#github-copilot-cloud-agent-and-cli) |
| Mistral Le Chat | built, not tested live | *Connectors*, *+ Add Connector*, *Custom MCP Connector*, URL `<address>/mcp`; OAuth 2.1 sign-in. | [connect-claude.md](../connect-claude.md#mistral-le-chat) |
| Airwallex sandbox, read only (Code Mode MCP) | built, not tested live | The same connector token at `https://<your-purser-cloud>/mcp/airwallex`: two tools, `search` and `execute`, GET reads of the Airwallex sandbox only. Tested against a stand-in gateway; no live read on record yet. | [codemode.md](../codemode.md) |
| Agent API on the runner (local MCP) | sandbox | `npm run -s mcp` on stdio, with `KIT11_AGENT` naming the outside agent; it asks for a company card, and each card and each raise waits for the CFO's Face ID. | [agent-api.md](../agent-api.md) |

## The API and webhooks

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| Read API (REST) and its OpenAPI | live | `curl -H "Authorization: Bearer $PURSER_API_KEY" https://<host>/v1/invoices`; the document at `/v1/openapi.json` (the read part at `/v1/openapi.read.json`). | [REST and OpenAPI](#rest-and-openapi), [connections.md](../connections.md#the-read-apis-openapi) |
| Webhooks | live | `POST /v1/webhook { "url": "https://…" }` as an owner; check `x-purser-signature` (HMAC-SHA256 of `t.body`) on every event. | [connections.md](../connections.md#webhooks) |
| TypeScript and Python SDKs | built, not tested live | `Purser.fromEnv()` (`PURSER_URL`, `PURSER_API_KEY`), then `proposePayment("AP-0004")`; no approve method. | [TypeScript](../../sdk/typescript/README.md), [Python](../../sdk/python/README.md) |
| A2A Agent Card | built, not tested live | `curl https://<host>/.well-known/agent.json`: skills that read or propose, for discovery. | [A2A Agent Card](#a2a-agent-card) |

## No-code tools

Through the API and the signed webhook, with the plain HTTP modules every tool has. Nothing here is a published Zapier
or Make app.

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| Zapier and Make (HTTP modules) | built, not tested live | GET `https://<host>/v1/engine/invoices`, then POST `/v1/engine/invoices/{id}/pay` with a read+propose key; trigger on Purser's webhook (*Catch Hook*, *Custom webhook*). Written from the OpenAPI document; not run in Zapier or Make. | [no-code.md](no-code.md) |
| n8n node | built, not tested live | In n8n: Settings, Community Nodes, install `n8n-nodes-purser`; credential: your cloud's URL and a read+propose key. On npm since 1 Dec; not yet tried in an n8n instance. | [n8n](../../integrations/n8n/README.md) |
| Power Automate | built, not tested live | Import `openapi/purser.connector.swagger.json` as a custom connector, set the host, and type the key as `Bearer <key>`. | [no-code.md](no-code.md) |

## Accounting

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| Xero | format export | `GET /v1/export/csv/xero/bills` or `/journals` with a read key; import the file in Xero. | [connections.md](../connections.md#accounting-exports-format-exports) |
| Xero (API) | built, not tested live | With the owner's Xero OAuth app: `npx tsx src/cli/workplace.ts xero-tenants`, then `books xero --dry-run`. | [workplace.md](workplace.md) |
| QuickBooks Online | format export | `GET /v1/export/csv/quickbooks/bills`; QuickBooks maps the columns at import. No journals yet. | [connections.md](../connections.md#accounting-exports-format-exports) |
| Exact Online (CSV) | format export | `GET /v1/export/csv/exact/bills` or `/journals`: Exact's own import templates. | [connections.md](../connections.md#accounting-exports-format-exports) |
| Xero bills (connected in Purser Cloud) | built, not tested live | Each company: Connections, **Connect Xero**, pick its organisation; then **Send bills to Xero (drafts)**. Drafts only, never authorised or paid in Xero. | [owner-setup.md](owner-setup.md#16-xero) |
| QuickBooks Online (API) | built, not tested live | Each company: Connections, **Connect QuickBooks**. Connect flow only; sending bills is planned. | [quickbooks-plan.md](quickbooks-plan.md) |
| Exact Online (API) | built, not tested live | Each company: Connections, **Connect Exact Online**; its runner sets `ERP_EXACT_OAUTH=on`. `npm run erp -- sync --connector exact --dry-run` shows the requests and sends nothing. | [erp.md](../erp.md#exact-online), [owner-setup.md](owner-setup.md#18-exact-online) |
| Moneybird (API) | built, run once in a sandbox | `npm run erp -- sync --connector moneybird --dry-run`, then `--live` with the runner's Moneybird token. | [moneybird.md](../moneybird.md) |
| Business Central and Odoo (API) | built, not tested live | `npm run erp -- sync --connector bc --dry-run` (or `--connector odoo`). | [erp.md](../erp.md) |

## Peppol, ISO 20022, chat, workplace and the full export

| Connection | Label | Quickstart | Guide |
|---|---|---|---|
| Peppol invoices (UBL, BIS Billing 3.0) | built, not tested live | `npm run peppol:check -- <file.xml>` reads a file and names each rule broken; `npm run payables -- add <file.xml>` files it in the payables inbox, checked like a PDF. | [peppol.md](peppol.md) |
| Peppol network (an Access Point) | planned | Receiving over the network needs a certified Access Point, the owner's choice and registration; nothing is wired yet. | [peppol.md](peppol.md#receiving-over-peppol-the-owners-step) |
| ISO 20022 pacs.008 | format export | `npm run iso20022` writes a pacs.008.001.08 message for one paid invoice, validated against the official schema. | [connections.md](../connections.md#accounting-exports-format-exports) |
| Slack and Microsoft Teams messages | built, not tested live | Each company: Connections, **Slack and Teams**, paste its own Slack incoming webhook or Teams Workflow URL, **Send a test**. `approval.needed`, `payment.paid` and `books.closed` then post there; no real channel has received one yet. | [connections.md](../connections.md#slack-and-microsoft-teams) |
| Invoices by e-mail (forwarded from Gmail or Outlook) | built, not tested live | Forward supplier invoices to the company's Purser address (Settings, Company, Inbox); Gmail's confirmation code shows in Settings. It opens once the company's signed agreement is recorded; no real forwarded invoice is on record yet. | [email-forwarding.md](email-forwarding.md) |
| Sign in with Google, Microsoft, GitHub and Apple | built, not tested live | Each person: Settings, **Sign-in accounts**, **Link (Face ID)**; then "Sign in with …" on the sign-in page, read only. | [owner-setup.md](owner-setup.md#12-sign-in-with-google) |
| Approval alerts (e-mail, Slack, Teams) | built, not tested live | Purser Cloud: Connections, Alerts. A single runner: `PURSER_SLACK_WEBHOOK_URL` or `PURSER_TEAMS_WEBHOOK_URL`, then `npm run notify:approvals`. The relay runner itself: `PURSER_NOTIFY_SLACK_WEBHOOK` or `PURSER_NOTIFY_TEAMS_WEBHOOK` ([security.md](../security.md#approval-notifications-in-slack-or-teams-face-id-kept-26-november)). | [cloud.md](../cloud.md#approval-alerts), [below](#slack-and-microsoft-teams-approval-notifications) |
| Google Workspace and Microsoft 365 | built, not tested live | With the owner's OAuth apps: `npx tsx src/cli/workplace.ts poll gmail` (or `drive`, `outlook`, `onedrive`) files invoices through the inbox. | [workplace.md](workplace.md) |
| Full export | live | `GET /v1/export` as an owner: every record as staged JSON parts with signed links. | [connections.md](../connections.md) |
| Bank statement file | built, not tested live | Open a bill paid through your own bank, choose **Add your bank statement** and pick the CAMT.053, MT940 or CSV file. Read from made-up files only so far. | [bank-statements.md](bank-statements.md) |
| Calendar | built, not tested live | Connections, **Calendar and spreadsheet**, make a calendar link, then add it in your calendar as a calendar from a URL. | [feeds.md](feeds.md) |
| Google Sheets and Excel | built, not tested live | Connections, **Calendar and spreadsheet**, make a spreadsheet link and paste the `IMPORTDATA` line; Excel reads `/v1/invoices.csv` with a read key. | [feeds.md](feeds.md) |
| Bills from Dropbox | built, not tested live | Each company: Connections, **Bills from a folder or mailbox**, Dropbox, **Connect**. Off until the owner's app is set up. | [bills-from-folders.md](bills-from-folders.md) |
| Bills from Google Drive | built, not tested live | Each company: Connections, **Bills from a folder or mailbox**, Google Drive, **Connect**, choose the folder. Off until the owner's app is set up. | [bills-from-folders.md](bills-from-folders.md) |
| Bills from OneDrive and SharePoint | built, not tested live | Each company: Connections, **Bills from a folder or mailbox**, OneDrive or SharePoint, **Connect**, choose the folder. Off until the owner's app is set up. | [bills-from-folders.md](bills-from-folders.md) |
| Bills from Gmail and Outlook | built, not tested live | Each company: Connections, **Bills from a folder or mailbox**, Gmail or Outlook, **Connect**, choose the label or folder. Forwarding asks no right at all. Off until the owner's app is set up. | [bills-from-folders.md](bills-from-folders.md) |
| Google Chat messages | built, not tested live | Each company: Connections, **Your company's channels**, Google Chat, paste the webhook, **Send a test**. | [messages.md](messages.md) |
| Discord messages | built, not tested live | Each company: Connections, **Your company's channels**, Discord, paste the webhook, **Send a test**. | [messages.md](messages.md) |
| Telegram messages | built, not tested live | Each company: Connections, **Your company's channels**, Telegram, enter the bot's token and the chat number, **Send a test**. | [messages.md](messages.md) |
| Notices on your phone | built, not tested live | Each person: Connections, **Alerts**, This device, **Turn on**. The platform owner first sets the VAPID keys. | [messages.md](messages.md) |

**Also files only (v1.7.0, format export, built, not tested live):** `npm run bank-file -- <proposal>` writes a signed payment as one SEPA pain.001.001.09 file for the company's own bank, only through the execution guard and never twice ([bank-file.md](bank-file.md)); `npm run camt053 -- <statement.xml>` reads the bank's camt.053 statement back and matches each debit to its bank file payout on the exact EndToEndId, amount, currency and IBAN, recording and flagging only ([camt053.md](camt053.md), built and tested here; no live bank connection); `npm run datev -- 2026-11` writes a month's supplier payments as a DATEV Buchungsstapel ([datev.md](datev.md)); KSeF FA(2) invoices are read from their XML like Peppol's ([peppol.md](peppol.md#ksef-fa2-invoices-v170)). No live bank, DATEV or KSeF connection.

## Build your own connector

Four things are enough for anything not listed above.

1. **A key with the scopes read and propose.** An owner makes it in Purser Cloud (Settings, API keys, "read and
   propose"); it is shown once. Send it as `Authorization: Bearer <key>`. Use `read` alone if the connector only reads;
   never give it `admin`.
2. **The OpenAPI document.** `https://<host>/v1/openapi.json` (everything) or `/v1/openapi.read.json` (the read API
   alone); in the repository, [`openapi/purser.yaml`](../../openapi/purser.yaml). Each operation names the scope it
   needs (`x-purser-needs`). Proposing is `POST /v1/engine/invoices/{id}/pay`; no scope approves.
3. **The webhook signature.** Every event carries `x-purser-signature: t=<unix seconds>,v1=<hex>`. Compute
   HMAC-SHA256 under your webhook's secret over `` `${t}.${raw body}` ``, compare it with `v1` in constant time, and
   refuse a `t` older than a few minutes. Then read the invoice or proposal again with your key before acting: an
   event is a nudge, never the truth.
4. **The MCP endpoint.** `https://<host>/mcp` for an AI client, with a connector token (Connections, Connect your AI) or
   OAuth 2.1. A connector token works at `/mcp` only.

## Keys and scopes

**Keys.** An owner makes a key in Purser Cloud (Settings, API keys, "read and propose"), or with
`POST /v1/keys { "name": "…", "scopes": ["read", "propose"] }` from their signed-in session. The key is shown once,
expires (90 days by default) and can be revoked. Keep it in the environment (`PURSER_API_KEY`), never in code. Scopes:

| Scope | What it may do |
|---|---|
| `read` | Read invoices, documents, suppliers, payments, the transactions register, the ledger and its reports. |
| `propose` | File an invoice's payment for the CFO's approval (`POST /v1/engine/invoices/{id}/pay`). Nothing more. |
| `admin` | Manage the company (keys, people, settings). It covers `propose`. An integration should not hold it. |
| `sync` | The company's own runner pushing its records. Not for integrations. |
| `approve` | Never a key's. A signed-in CFO's (or, in a company with no CFO, an owner's): approve or reject with their own passkey. `admin` does not cover it. Roles: [security/roles.md](../security/roles.md). |

Status of the sections below: the SDKs, the A2A card, the n8n node, the no-code recipes and the approval notifications are
built and tested locally (see "Tests" at the end). None of them has been used live by an outside agent or a no-code tool
yet.

## MCP (Claude and other AI clients)

```
URL:    https://<your-purser-cloud>/mcp
Auth:   Authorization: Bearer <connector token>   (Connections, Connect your AI; "may propose" to file payments)
Try it: the demo company's public read-only token, purser-demo-read-only
```

Safety boundary: the read tools always; `propose_invoice_payment` and `payment_proposal` only with a token made to
propose. No tool approves or pays. A connector token works at `/mcp` only. Details:
[mcp.md](../mcp.md), [connect-claude.md](../connect-claude.md) and [connect-any-ai.md](../connect-any-ai.md).

## REST and OpenAPI

```
curl -H "Authorization: Bearer $PURSER_API_KEY" https://<host>/v1/invoices
curl -X POST -H "Authorization: Bearer $PURSER_API_KEY" https://<host>/v1/engine/invoices/AP-0004/pay
curl -H "Authorization: Bearer $PURSER_API_KEY" https://<host>/v1/engine/proposals/P-0009
```

The API as OpenAPI 3.1: [`openapi/purser.yaml`](../../openapi/purser.yaml), and served at `/openapi.json` (also
`/v1/openapi.json`; the read-only part at `/v1/openapi.read.json`). The reference page is `/api`: the same document as
one HTML page, with no script and no third-party asset. `npm run openapi` writes the YAML from the route table
(`cloud/src/app.ts`) and the zod schemas its routes parse bodies with, and `test/openapi-spec.test.ts` fails when a
route is in the code but not in the document, or the other way round, or when the file is out of date.

Safety boundary: each operation names the scope it needs (`x-purser-needs`). Proposing needs `propose`. Approving needs
`approve`, which no key can hold: a signed-in CFO's own passkey over the exact terms.

## SDK quickstart: which invoices wait for the CFO

The TypeScript client is on npm (`npm install purser-client`); the Python client is not on PyPI yet, so both snippets
run from a clone of the repository. As pasted they read purser-try's demo
company with its public read-only key (GET only, made-up data); yours take a key with the read scope. Both snippets run against Purser Cloud
in-process in `test/sdk-quickstart.test.ts`, and `/connect-ai` shows the same.

```sh
git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents purser && cd purser   # the history holds old films: fetch only what you check out
export PURSER_BASE_URL=https://purser-try.max-31b.workers.dev
export PURSER_API_KEY=purser-demo-api-read-only   # the demo's public read-only key; yours: pck_..., never in code
```

```ts
// quickstart.ts, in the clone: npx tsx quickstart.ts
import { Purser } from "./sdk/typescript/src/index.js";
const purser = Purser.fromEnv();
for await (const i of purser.invoices({ status: "waiting_cfo" }))
  console.log(i.id, i.vendor, i.currency, i.total, "waits for the CFO");
```

```python
# quickstart.py, in the clone: python3 quickstart.py
import sys; sys.path.insert(0, "sdk/python")
from purser_client import Purser
purser = Purser.from_env()
for i in purser.invoices(status="waiting_cfo"):
    print(i["id"], i["vendor"], i["currency"], i["total"], "waits for the CFO")
```

## TypeScript SDK

```ts
import { Purser } from "purser-client";                   // npm install purser-client; no dependencies, the platform's fetch
const purser = Purser.fromEnv();                          // PURSER_URL, PURSER_API_KEY
const { proposal } = await purser.proposePayment("AP-0004"); console.log(proposal.status); // PENDING_APPROVAL
```

See [sdk/typescript/README.md](../../sdk/typescript/README.md). Safety boundary: the client has no approve method. Its
operations are checked against the OpenAPI document by `test/sdk-typescript.test.ts`.

## Python SDK

```python
from purser_client import Purser                # sdk/python, standard library only (urllib)
purser = Purser.from_env()                      # PURSER_URL, PURSER_API_KEY
print(purser.propose_payment("AP-0004")["proposal"]["status"])   # PENDING_APPROVAL
```

See [sdk/python/README.md](../../sdk/python/README.md). Safety boundary: the same as the TypeScript client, with no
approve method. Checked against the document by `test/sdk-python.test.ts`.

## A2A Agent Card

```
curl https://<host>/.well-known/agent.json        # also /.well-known/agent-card.json
skills: read-books, pending-approvals, propose-payment, proposal-status
auth:   securitySchemes.bearer (an API key, or a connector token at /mcp)
```

An Agent Card in Google's Agent2Agent (A2A) protocol format (0.3 fields): Purser's name, description, skills, auth
scheme and URL. Purser runs A2A task messaging (`message/send`, JSON-RPC, the card's `additionalInterfaces`) at `/v1/agents/a2a` for the public skills (an agent passport's spend check, Know Your Agent, a company's agent trust and the rest), and at `/v1/a2a` for a supplier's agent with the supplier agent key a company made for it: it files its own invoices and asks how they stand (`tasks/get`); the integrator's guide is [a2a.md](a2a.md). Otherwise the card is for discovery, and points an
agent to the MCP server (`url`) and the REST API (`capabilities.extensions[0].params`). Purser Cloud's Worker serves
it. The site's own Worker (`worker/src`) does not: it passes only the hands-on demo's paths to Purser Cloud, and a card
there would name an MCP address the site does not serve.

Safety boundary: each skill reads or proposes (`x-purser.effect`). The card says `approves_payments: false`, and
`test/a2a-agent-card.test.ts` checks the required fields and that no skill approves.

Signed (v1.7.0, A2A 0.3 `signatures`): when the Worker secret `PURSER_CLOUD_CARD_KEY` is set, the card carries a JWS
(EdDSA, Ed25519) over its canonical JSON (RFC 8785) without the `signatures` field; the key is derived from the secret
as the checkpoint key is (HKDF-SHA256), and the protected header names its key id. Without the secret the card is
served unsigned, `capabilities.extensions[0].params.card_signature` says so and the `x-purser-card-signature` header
reads `unsigned` ([`cloud/src/cardSignature.ts`](../../cloud/src/cardSignature.ts), `test/a2a-card-signature.test.ts`).
Whether the deployed card is signed depends on that secret being set: the repository cannot tell.

## n8n

```
n8n: Settings, Community Nodes, install n8n-nodes-purser   # from npm
or:  cd integrations/n8n && npm ci && npm pack            # builds dist/ with tsc; install the tarball in ~/.n8n/custom
Credential "Purser API": your Purser Cloud URL and a read+propose key
```

Operations: Invoice (Get Many, Get, Get Payable) and Proposal (Propose Payment, Get Status). See
[integrations/n8n/README.md](../../integrations/n8n/README.md). The package is built with `tsc` and packed here
(`npm run check-pack` loads the tarball's node and credential as n8n does). It is on npm as `n8n-nodes-purser` (0.2.0,
published 1 December 2026; [docs/releasing.md](../releasing.md#packages)). It has not yet been tried in an n8n instance.

Safety boundary: there is no approve operation. The key is stored in n8n's credential store as a password and sent as
a bearer header. `test/n8n-node.test.ts` checks every request against the OpenAPI document.

## Zapier, Make and other no-code tools

```
HTTP module: GET  https://<host>/v1/engine/invoices          header Authorization: Bearer <read+propose key>
HTTP module: POST https://<host>/v1/engine/invoices/{{id}}/pay
Trigger:     Purser's signed webhook (POST /v1/webhook), or a schedule that polls the list
```

Step-by-step setups: [no-code.md](no-code.md). Safety boundary: the same key scopes. A scenario can file a proposal and
read its status, and the CFO still signs in Purser Cloud.

## Slack and Microsoft Teams approval notifications

```
export PURSER_SLACK_WEBHOOK_URL=…   # and/or PURSER_TEAMS_WEBHOOK_URL; from the environment only
export PURSER_URL=https://<host> PURSER_API_KEY=<read key>
npm run notify:approvals            # once per waiting proposal; run it from cron
```

The message reads "Payment P-0009 needs your signature: EUR 1,309.00, payee Bergtex Textil GmbH". It carries one
link, to the invoice's page in Purser Cloud, where the CFO signs in with their passkey and signs
(`src/integrations/approvalChat.ts`, `scripts/approval-chat.ts`).

Purser Cloud also sends the same kind of alert per company (Connections, Alerts: Slack, Teams, e-mail, WhatsApp), and posts
every business event to a company's own Slack or Teams channel (Connections, Slack and Teams; built, not tested live). There an
owner adds each target, and the API never shows a target back. Use that one on a multi-company cloud. The environment-configured notifier is for a
single company's runner or deployment.

Safety boundary: a notification only tells. It has no button that acts, no reply word, no code and no token. Its only
link opens the passkey page (Slack: a plain link; Teams: `Action.OpenUrl` only). `test/approval-chat.test.ts` checks the
words, that no secret is in the payload (no webhook URL, key, terms hash or challenge), and that there is no approve
action. The webhook URL never appears in a log line, a result or an error.

To set up Slack: create a Slack app with an incoming webhook for the channel (api.slack.com, Incoming Webhooks), and put
its URL in `PURSER_SLACK_WEBHOOK_URL`. To set up Teams: in the channel, add the "Post to a channel when a webhook
request is received" workflow, and put its URL in `PURSER_TEAMS_WEBHOOK_URL`.

## Webhooks out

```
POST /v1/webhook { "url": "https://your.host/purser" }   # an owner; the signing secret is returned once
Each event: x-purser-signature: t=<seconds>,v1=<HMAC-SHA256 hex of "t.body">
Events: approval.needed, payment.paid, books.closed, and the runner's alerts
```

Purser posts its business events to one HTTPS URL per company, signed with HMAC-SHA256 (`cloud/src/monitor.ts`). Check
the signature and the time before you act on an event. See [connections.md](../connections.md) and
[cloud.md](../cloud.md).

Safety boundary: events go out only, and an event carries no secret and no way to approve. `approval.needed` names the
approval page, and the CFO signs there.

## Tests

Built and tested locally, with no network. Each test runs in `npx vitest run`:

| What | Test |
|---|---|
| OpenAPI document and route table agree, both ways; the file is up to date; the reference page has no script | `test/openapi-spec.test.ts` |
| TypeScript client against Purser Cloud in-process (list, propose, status; a read key cannot propose; a propose key cannot approve) | `test/sdk-typescript.test.ts` |
| Python client: its own tests on a local mock, and the quickstart against Purser Cloud on 127.0.0.1 | `test/sdk-python.test.ts`, `sdk/python/tests/test_client.py` |
| A2A Agent Card: required fields, skills read or propose, no secret | `test/a2a-agent-card.test.ts` |
| n8n node: operations, requests in the OpenAPI document, credential | `test/n8n-node.test.ts` |
| Slack and Teams notifications: words, no secrets, no approve action | `test/approval-chat.test.ts` |
