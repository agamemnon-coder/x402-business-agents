<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/brand/purser-mark-dark.svg"><img src="../../docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser TypeScript client

**List invoices, propose a payment and read its status from TypeScript; no dependencies, and no method approves.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![purser-client on npm, read from npm](https://img.shields.io/npm/v/purser-client?style=flat-square&labelColor=0b1c2c&color=007f78&label=npm%20purser-client)](https://www.npmjs.com/package/purser-client)&nbsp;[![Dependencies: none](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/dependencies-none-007f78.svg)](package.json)&nbsp;[![16 operations of openapi/purser.yaml](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/operations-16_of_openapi~2Fpurser.yaml-007f78.svg)](../../openapi/purser.yaml)&nbsp;[![Approve: no method; only the CFO's passkey](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/approve-no_method-46596a.svg)](#it-cannot-approve)&nbsp;[![Money: test only](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/money-test_only-46596a.svg)](#it-cannot-approve)

[Install](#install) · [Quickstart](#quickstart) · [Agent frameworks](#use-with-agent-frameworks) · [It cannot approve](#it-cannot-approve) · [Notes](#notes)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/pages/sdk-typescript-dark.svg"><img src="../../docs/assets/pages/sdk-typescript-light.svg" alt="Purser's TypeScript client in four steps: listInvoices, proposePayment to PENDING_APPROVAL with terms_sha256, the CFO signs the SHA-256 of the exact terms in Purser Cloud, getProposal to APPROVED and EXECUTED; no method approves (animated)" width="100%"></picture>

A small, typed client for Purser Cloud's API. It lists invoices, proposes an invoice's payment for the CFO's approval
and reads a proposal's status. It has no dependencies (the platform's `fetch`, Node 22.20 or later, or 24.5 or later) and calls only the
operations of [`openapi/purser.yaml`](../../openapi/purser.yaml), under their `operationId`s
(`test/sdk-typescript.test.ts` checks every one).

## Install

**On npm** as [`purser-client`](https://www.npmjs.com/package/purser-client) (this repository's client; not the Go
project `go-steer/purser`) since 1 December 2026 ([docs/releasing.md](../../docs/releasing.md), "Packages"):

```sh
npm install purser-client
```

Or build it from a clone, or use it from this repository (`sdk/typescript/src/index.ts`):

```sh
cd sdk/typescript && npm pack            # builds dist/ and writes purser-client-<version>.tgz (needs the repo's npm ci)
cd your-project && npm install /path/to/purser-client-<version>.tgz
```

Status: tested locally against Purser Cloud in-process. Packaged as `purser-client` (ESM with type declarations):
`test/sdk-packages.test.ts` packs it with `npm pack`, installs the tarball into an empty project and imports it with
plain `node`.

## Quickstart

```sh
export PURSER_BASE_URL=https://purser.example.com     # your Purser Cloud (PURSER_URL works too)
export PURSER_API_KEY=pck_...                    # an owner makes it: scopes read and propose; never in code
```

```ts
import { Purser, PurserError } from "purser-client";   // or "./sdk/typescript/src/index.js" in a clone

const purser = Purser.fromEnv();

// 1. List invoices (one page; purser.invoices() walks every page)
const page = await purser.listInvoices({ status: "ready", limit: 20 });
for (const inv of page.items) console.log(inv.id, inv.vendor, inv.currency, inv.total);

// 2. Propose a payment for the CFO's approval (a key with the propose scope)
const payable = (await purser.listPayableInvoices()).find((i) => i.payable && !i.proposal);
if (payable) {
  try {
    const { proposal } = await purser.proposePayment(payable.id);
    console.log(`${proposal.id} waits for the CFO's passkey`);        // nothing is paid yet
  } catch (e) {
    if (e instanceof PurserError && e.status === 409) console.log("Purser did not file it:", e.message);
    else throw e;
  }
}

// 3. Read a proposal's status
const p = await purser.getProposal("P-0009");
console.log(p.status);   // PENDING_APPROVAL, then APPROVED and EXECUTED, or REJECTED or EXPIRED
```

Since 1.7.1 the client also reads a payment's authorisation dossier and back-tests past invoices (a read key):

```ts
const dossier = await purser.getPaymentDossier("P-0009");     // or the invoice's id; who signed which exact terms, when
const report = await purser.runShadowMode(csvText, { aloneLimit: "2000.00" });   // shadow mode: nothing is written
console.log(report.summary);
// purser.getBankFile("P-0009"): the SEPA file an approved payment was executed as; the CFO's own sign-in only (403 to every key)
```

**A key that is no use on its own (DPoP).** Give the client a key pair, and let an owner bind the API key to it: every request
then carries a proof signed with the pair (RFC 9449), and a copy of the API key from a log or a disk opens nothing.

```ts
import { newDpopKey, Purser } from "purser-client";

const { key, dpop_jkt } = await newDpopKey();        // once; keep `key`, tell an owner `dpop_jkt`
// The owner: POST /v1/keys { "name": "my program", "scopes": ["read"], "dpop_jkt": "..." }
const purser = new Purser({ baseUrl, apiKey, dpop: key });
```

## Use with agent frameworks

`withPurserGuard` turns an agent's payment tool call into a Purser **proposal**: the call is parsed (an invoice id,
an amount with exactly two decimals, a currency), checked against the invoice Purser holds, and filed for the CFO's
approval. It never pays and never approves; the CFO's passkey (Face ID) in Purser Cloud is the only approval. The tool
answers `{ outcome, proposal_id, status, terms_sha256, message, ... }`: `pending`, `approved`, `paid`, `refused` (by
the guard before filing, by Purser, or by the CFO) or `failed`. With `wait`, it polls the proposal with backoff until
Purser answers or `timeoutMs` passes (then `timed_out: true`; the proposal stays filed). Its key needs the read and
propose scopes; it refuses a person's sign-in. No framework is a dependency: each adapter is typed by the framework's
shape, and you pass its `tool()` where the framework needs its own.

**Vercel AI SDK** (`purser-client/ai-sdk`):

```ts
import { generateText } from "ai";
import { Purser } from "purser-client";
import { withPurserGuard } from "purser-client/ai-sdk";

const tools = { propose_invoice_payment: withPurserGuard({ purser: Purser.fromEnv(), wait: { timeoutMs: 60_000 } }) };
const { text } = await generateText({ model, tools, prompt: "Pay Bergtex's invoice AP-0004 if it is due." });
```

**OpenAI Agents SDK** (`purser-client/openai-agents`):

```ts
import { Agent, run, tool } from "@openai/agents";
import { Purser } from "purser-client";
import { withPurserGuard } from "purser-client/openai-agents";

const agent = new Agent({ name: "Payables", instructions: "Propose due invoices.", tools: [withPurserGuard({ purser: Purser.fromEnv(), tool })] });
await run(agent, "Pay Bergtex's invoice AP-0004 if it is due.");
```

**LangChain and LangGraph** (`purser-client/langchain`):

```ts
import { tool } from "@langchain/core/tools";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { Purser } from "purser-client";
import { withPurserGuard } from "purser-client/langchain";

const agent = createReactAgent({ llm, tools: [withPurserGuard({ purser: Purser.fromEnv(), tool })] });
// To call it yourself in TypeScript, name the tool's type: withPurserGuard<DynamicStructuredTool>({ ... }).invoke(...)
```

To keep your own payment tool's name and schema, wrap it: `withPurserGuard(myPayTool, { purser, toPayment })`, where
`toPayment` maps its input to `{ invoice_id, amount }` (or `amount_cents`) and `currency`. Its own `execute` is never
called. `purser-client/guard` has the framework-free `createPaymentGuard` the three are built on. Tested offline
against a stand-in API and against Purser Cloud in-process (`test/sdk-adapters.test.ts`), not against the frameworks'
own packages.

## Ask and talk (Headless Purser)

An AI asks; the CFO decides with Face ID. A propose key can ask; nothing here approves.

```ts
const ask = await purser.ask("payment", { invoice_id: "AP-0004" }); // waiting, executed: false, signing_link for the CFO
await purser.getAsk(ask.id);                                        // status_words, and payment once a person filed it
const done = await purser.waitForAsk(ask.id, { timeoutMs: 600_000 }); // done.payment.paid, or rejected, expired, cancelled, failed
await purser.talk("would €1,250 to a new supplier pass?");          // a dry run: who must act, and why
await purser.talk("wat staat er klaar");                            // Dutch too
await purser.brief();                                               // the day in a few sentences
```

People decide in between: a person files the ask, then the CFO signs. `waitForAsk` only reads; past its time it throws
a `PurserError` with code `wait_timeout` and the ask goes on waiting. Give `ask` your own `idempotencyKey` (an order id):
the same request sent again within 24 hours answers with the same ask, never a second one.

## Check a webhook

```ts
import { verifyWebhook } from "purser-client";
const ok = await verifyWebhook(rawBody, request.headers.get("x-purser-signature"), secret); // the raw body, before JSON.parse
```

False for a changed byte, a missing header, another secret, or a time more than five minutes off. A webhook only tells:
read the ask or the proposal before you act, and ignore an event you had before.

## It cannot approve

Approving a payment is the CFO's passkey over the exact terms, in Purser Cloud. The API refuses every key there, and
this client has no method for it. Test money only until a company goes live. The picture at the top shows this flow;
the same as a sequence diagram:

```mermaid
sequenceDiagram
  participant Y as Your code (this client)
  participant P as Purser Cloud API
  participant C as CFO (passkey, in Purser Cloud)
  Y->>P: listInvoices / listPayableInvoices (read scope)
  P-->>Y: invoices
  Y->>P: proposePayment(id) (propose scope)
  P-->>Y: proposal PENDING_APPROVAL, with terms_sha256
  Note over Y,P: no method approves, and the API refuses every key there
  C->>P: signs the SHA-256 of the exact terms
  Y->>P: getProposal(id)
  P-->>Y: APPROVED, then EXECUTED (or REJECTED, EXPIRED)
```

## Check which keys can approve (key transparency)

Purser Cloud keeps every approval key ever added, replaced or removed in a signed, append-only key log: an RFC 9162
Merkle tree whose heads are signed with Ed25519 and ML-DSA-65. Do not take the server's word for which keys can
approve. Check it yourself, against keys you pinned once and the head you kept last time:

```ts
import { checkKeyLog } from "purser-client/keylog";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"; // or any ML-DSA-65 verifier

const answer = await purser.getKeyLog({ from: seen?.size });
const r = checkKeyLog(answer, { pins, previous: seen, mlDsa65: (pub, msg, sig, ctx) => ml_dsa65.verify(sig, msg, pub, { context: ctx }) });
if (!r.ok) alarm(r.reason);                      // a fork, a rollback, a changed entry, another company's log
else { seen = { size: r.head.size, root: r.head.root }; console.log(r.keys.filter((k) => k.can_approve)); }
```

`pins` is `{ logId, ed25519, mlDsa65 }`, taken from `log_id` and `public_keys` the first time. `checkInclusion` checks
one entry with its proof. See [docs/security/key-transparency.md](../../docs/security/key-transparency.md).

## Check that every approval in your name is yours (the approval log)

Purser Cloud also logs each decision on a payment the same way. Read the whole log, open its leaves, and compare it with
your key log and with your own list of the terms you signed:

```ts
import { checkApprovalLog } from "purser-client/approval-log";

const pages = []; let after = 0;
for (;;) { const p = await purser.getApprovalLog({ after, proofs: true }); pages.push(p); if (p.next === null) break; after = p.next; }
const r = checkApprovalLog(pages, { pins, previous: seen, mlDsa65, keys: keyLogAnswer.entries, signed: myOwnTermsHashes });
if (!r.ok) alarm(r.reason);                      // a fork, a cut, a changed or missing leaf
else console.log(r.problems);                    // an approval with no right signature, or one of yours that is missing
```

These `pins` are the approval log's own (`log_id` and `public_keys` of its answer). `checkPublicLog` checks what an outsider
gets from `GET /v1/approval-logs/{log}`: the signed head and leaves that say nothing about you. See
[docs/security/approval-log.md](../../docs/security/approval-log.md).

## Notes

- `baseUrl` must be https (http only for localhost). The key is sent as `Authorization: Bearer` and never logged.
- Errors are `PurserError` with `status` and `code`: `forbidden` for a scope the key lacks, `conflict` when Purser
  will not file (held, waiting or paid; the message says why), and `not_found`.
- `invoices()` follows `next_cursor` page by page. If the server sends a cursor it already gave, or the same page
  again, it throws `PurserError` (`repeated_cursor`, `repeated_page`) before yielding that page, instead of reading
  the same invoices for ever.
- If the CFO set a pay-alone limit (off unless set), a proposal within it is paid under the CFO's own policy, and the
  answer says so in `alone`.
- Pass `fetch` to use your own (a proxy, a test).
- Each request is given up after `timeoutMs` (30,000 by default; 0 for none), and `signal` (an `AbortSignal`) stops
  every request of the client, and any wait before a retry, when it fires.
- Every POST carries an `Idempotency-Key`: a new UUID, or yours (`proposePayment(id, { idempotencyKey })`). Purser
  Cloud answers the same key and request within 24 hours with the first answer, so the payment is filed once.
- A read (GET), or a POST with its `Idempotency-Key`, answered 429 or 5xx is tried again up to `retries` times (2 by
  default; every try the same key), waiting as the answer's `Retry-After` says (at most a minute), else 0.5 s, 1 s, 2 s
  with jitter. With `idempotencyKeys: false` a POST carries no key and is never tried again.
- Requests carry `User-Agent: purser-client/<version>`. A proposal's `status` is a `ProposalStatus`
  (`PENDING_APPROVAL`, `APPROVED`, `EXECUTED`, `FAILED`, `REJECTED` or `EXPIRED`). `Purser.fromEnv()` reads
  `PURSER_BASE_URL` (or `PURSER_URL`) and `PURSER_API_KEY` where the platform has `process.env`; elsewhere pass the values.
