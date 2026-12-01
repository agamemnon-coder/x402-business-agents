# Purser TypeScript client

A small, typed client for Purser Cloud's API. It lists invoices, proposes an invoice's payment for the CFO's approval
and reads a proposal's status. It has no dependencies (the platform's `fetch`, Node 22.13 or later) and calls only the
operations of [`openapi/purser.yaml`](../../openapi/purser.yaml), under their `operationId`s
(`test/sdk-typescript.test.ts` checks every one).

**It cannot approve.** Approving a payment is the CFO's passkey over the exact terms, in Purser Cloud. The API refuses
every key there, and this client has no method for it. Test money only until a company goes live.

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

Status: tested locally against Purser Cloud in-process. Packaged as `purser-client` (ESM with type declarations):
`test/sdk-packages.test.ts` packs it with `npm pack`, installs the tarball into an empty project and imports it with
plain `node`. **On npm** as [`purser-client`](https://www.npmjs.com/package/purser-client) (this repository's client; not the Go project `go-steer/purser`) since 1 December 2026 ([docs/releasing.md](../../docs/releasing.md), "Packages"):

```sh
npm install purser-client
```

Or build it from a clone:

```sh
cd sdk/typescript && npm pack            # builds dist/ and writes purser-client-<version>.tgz (needs the repo's npm ci)
cd your-project && npm install /path/to/purser-client-<version>.tgz
```

Or use it from this repository (`sdk/typescript/src/index.ts`).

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
