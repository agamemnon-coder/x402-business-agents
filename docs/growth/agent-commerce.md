<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Agent commerce on purseragent.com

**What Purser publishes for paying agents (x402 on the Alta testnet), what it does not (MPP, UCP, ACP, an AP2 card extension), and why. Test money only.**

[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#x402-met)&nbsp;[![x402: testnet endpoint](https://img.shields.io/badge/x402-Alta_testnet-007f78?style=flat-square&labelColor=0b1c2c)](#x402-met)&nbsp;[![MPP, UCP, ACP, AP2: not claimed](https://img.shields.io/badge/MPP_%C2%B7_UCP_%C2%B7_ACP_%C2%B7_AP2-not_claimed-46596a?style=flat-square&labelColor=0b1c2c)](#not-published-and-why)

[The scanner](#what-the-scanner-checks) · [x402](#x402-met) · [Not published](#not-published-and-why) · [AP2 and terms_sha256](#ap2-mandates-and-pursers-signed-exact-terms) · [Tests](#tests)

</div>

Since 21 December 2026. Code: [`worker/src/x402.ts`](../../worker/src/x402.ts) (the paid endpoint) and
[`worker/src/agentCommerce.ts`](../../worker/src/agentCommerce.ts) (the discovery documents). Tests, refusals first:
[`test/agent-commerce.test.ts`](../../test/agent-commerce.test.ts), [`test/x402-endpoint.test.ts`](../../test/x402-endpoint.test.ts),
[`test/x402-endpoint-edges.test.ts`](../../test/x402-endpoint-edges.test.ts).

Purser sells nothing to agents. It is a payer-side product: Claude agents propose a company's payments, Purser's code
checks them, and above the CFO's limit the CFO signs SHA-256 of the exact terms with a passkey. The commerce protocols
below are mostly for sellers. Purser publishes only what is true of the site today.

## What the scanner checks

Cloudflare's Agent Readiness scan (isitagentready.com, and URL Scanner's Agent Readiness tab) has an optional Commerce
section, scored only for sites it detects as shops. Its criteria, as its own documentation stated them on 21 December 2026
(`https://isitagentready.com/llms-full.txt`):

| Check | Passes when | purseragent.com |
|---|---|---|
| x402 | the scanned route, `/`, `/api` or `/api/v1` answers HTTP 402 with valid x402 requirements (v2 `PAYMENT-REQUIRED` header), or the site is in the Bazaar catalog | **met**: `GET /api` (and `/x402/proof`) |
| MPP | `/openapi.json` has an operation whose `x-payment-info` holds an MPP offer (`intent` charge or session, a `method`, an amount) | not claimed: [why](#mpp) |
| UCP | `/.well-known/ucp` has a `ucp` object with a dated `version` | not published: [why](#ucp) |
| ACP | `/.well-known/acp.json` has protocol metadata, `api_base_url`, transports and `capabilities.services` | not published: [why](#acp) |
| AP2 | the A2A agent card declares an AP2 extension in `capabilities.extensions` | not declared: [why](#ap2) |

## x402: met

`GET https://purseragent.com/api` and `GET https://purseragent.com/x402/proof` are one x402 desk with one nonce table.

| | |
|---|---|
| Without a payment | HTTP 402; x402 v2 requirements in the `PAYMENT-REQUIRED` header and the JSON body |
| Requirements | scheme `exact`, network `eip155:63825` (the Alta testnet), asset test \*USDZ `0x000000000000000000000000000000000000B5d5`, amount `10000000000000000` base units (0.01 test \*USDZ), payee Northwind Outdoor's testnet business account |
| The resource | the signed receipt of the Airwallex sandbox run awx-1 ([`docs/runs/2026-11-07-awx-1/receipt-P-0002.json`](../runs/2026-11-07-awx-1/receipt-P-0002.json)) |
| Refused | a payment that does not accept exactly these requirements (another amount, asset, payee or network): 402. A reused nonce, on either path: 409 |
| Settlement | **off by default**. A signed payment is refused (503) before anything is sent. A labelled local stand-in payment shows the flow and moves nothing. With the owner's switch on (`X402_TESTNET_SETTLE`), Alta's testnet facilitator verifies and settles, within a cap per request and per UTC day |
| Discovery | [`/openapi.json`](https://purseragent.com/openapi.json): OpenAPI 3.1, each paid operation with `x-payment-info` in x402scan's shape (`price`, `protocols: [{ "x402": {} }]`) and its 402 response. [`/.well-known/x402`](https://purseragent.com/.well-known/x402): x402scan's `{ "version": 1, "resources": [...] }` |

`/api` exists because the scanner probes `/`, `/api` and `/api/v1`: it answers the same 402 for the same receipt, its
`resource.url` being `/api` itself. `/api/...` (the relay's paths) is unchanged. Nothing is registered in a public x402
catalog (the Bazaar, x402scan): a listing invites agents to pay, and that is the owner's decision, not this change's.

## Not published, and why

### MPP

The Machine Payments Protocol (mpp.dev; `draft-payment-discovery-01`, paymentauth.org) discovers services that accept
the HTTP **`Payment` authentication scheme**: a 402 with a `WWW-Authenticate: Payment` challenge, answered with a
`Payment` credential. An `x-payment-info` offer (`intent`, `method`, `amount`) stands for such a runtime challenge.
Purser's endpoints speak x402 (`PAYMENT-REQUIRED` and `PAYMENT-SIGNATURE`), not the `Payment` scheme, and no MPP method
(`tempo`, `stripe` and the others) is wired. MPP clients are said to read x402 services as they are, so an MPP agent
can still pay `/api`; but declaring an MPP offer would claim a challenge the server never sends. `/openapi.json`
therefore carries x402scan's `x-payment-info` (price and protocols), which the scanner's MPP check does not count.
To meet it honestly: implement the `Payment` scheme's challenge and verification for one method on a testnet, with a
test of the refusal, then add the offer.

### UCP

The Universal Commerce Protocol's business profile at `/.well-known/ucp` (ucp.dev, specification overview) advertises
the services and capabilities a platform can call: `dev.ucp.shopping` with a REST or MCP endpoint, checkout, cart,
orders, payment handlers. Purser has no checkout and no goods: its offer is a free 30-day pilot, requested through a
form on [`/business`](https://purseragent.com/business), with test money only. The spec allows a profile whose
`services` and `payment_handlers` are empty, and that would pass the scanner; it would also tell an agent that Purser is
a UCP business while offering it nothing to buy. Not published.

### ACP

The Agentic Commerce Protocol's discovery document (`/.well-known/acp.json`, agenticcommerce.dev) points at an ACP
checkout API (`api_base_url`, transports, `capabilities.services`): sessions an agent creates, updates and completes with
a delegated payment token. Purser runs no such API, and its product feed format is uploaded to a platform by a merchant,
not discovered on the merchant's site. A document whose `api_base_url` answers nothing would be false. Not published.

### AP2

The scanner's AP2 check reads the A2A agent card (`/.well-known/agent-card.json`) for an AP2 extension in
`capabilities.extensions`. Declaring it says the agent exchanges AP2 mandates over A2A in a role (shopping agent,
merchant, credentials provider, payment processor). Purser's A2A agent does not: its skill `agent_ap2_mandate` returns an
agent passport **in AP2's shape, not AP2's wire format** (no SD-JWT verifiable credential, no ES256, no merchant
signature; [agent-attestation.md, Limits](../security/agent-attestation.md#limits)). No test shows an AP2 verifier
accepting Purser's mandates, so the extension is not declared. The mapping below is what is true.

## AP2 mandates and Purser's signed exact terms

AP2 v0.2 (google-agentic-commerce/AP2, tag `v0.2.0`, as read on 4 December 2026 for
[agent-attestation.md](../security/agent-attestation.md#sources)) has two mandate types, Checkout and Payment, each open
(constraints and the agent's key) or closed (one transaction), authorized by the user with a trusted key such as a
passkey. Purser's chain (`src/ap2/mandates.ts`) follows its names and fields; the hash at its centre is `terms_sha256`.

```mermaid
flowchart LR
  A["Agent's intent<br/>purser.mandate.intent.1<br/>signed by the agent's key<br/>authorizes nothing"] --> C["Closed Checkout Mandate<br/>checkout_terms (RFC 8785)<br/>checkout_hash = terms_sha256"]
  C --> P["Closed Payment Mandate<br/>transaction_id = checkout_hash<br/>payee, amount in cents"]
  C --> U["User authorization<br/>CFO's passkey over<br/>SHA-256('purser/approve/v1' ‖ terms_sha256)"]
  U --> G["Execution guard<br/>re-checks hash, signature, window<br/>before any transfer"]
  P --> G
```

| AP2 v0.2 | Purser | Enforced by |
|---|---|---|
| Closed Checkout Mandate, `checkout_hash` | `checkout_terms` = the canonical terms; `checkout_hash` = base64url(SHA-256(terms)) = the 32 bytes of `terms_sha256` | `src/ap2/mandates.ts`, `src/policy/approvals.ts` |
| Closed Payment Mandate, `transaction_id` | `transaction_id` = `checkout_hash`; payee and `payment_amount` (integer cents) are functions of the terms | `src/ap2/mandates.ts` |
| User authorization (Human Present), "a directly trusted user key such as a passkey" | the CFO's passkey assertion over SHA-256("purser/approve/v1" ‖ `terms_sha256`); no model, agent, tool or API takes its place | `src/policy/signedApproval.ts`, `src/lib/challengeDomain.ts` |
| Trusted Surface (non-agentic) | the approval page and the passkey ceremony: deterministic code, no model | `worker/src/webauthn.ts` |
| Mandate verified before payment | one cent changed after the signature is refused: the guard re-checks the hash, the signature and the window | `src/policy/approvals.ts`, `cloud/src/engine/` |
| Open mandate and constraints (Human Not Present) | the agent passport: the CFO's limits as constraints, the agent's key as `cnf` | `src/agentpass/ap2View.ts` |
| SD-JWT VC, ES256 | **not this**: Purser's hybrid signature (Ed25519 + ML-DSA) | [agent-attestation.md](../security/agent-attestation.md#the-ap2-mapping) |

The full field-by-field table, the checks and the limits: [agent-attestation.md](../security/agent-attestation.md#the-ap2-mapping).
Roles Purser plays today, in AP2's words: the user's trusted surface and the user authorization (the CFO's passkey),
and the shopping agent's side (the payables agent proposes). It is not a merchant, a credentials provider or a payment
processor on the AP2 wire, and claims no AP2 conformance.

## Tests

| What | Test |
|---|---|
| `/openapi.json` and `/.well-known/x402`: status, content type, shape; x402 `x-payment-info` and a 402 response on each paid operation; no MPP offer | `test/agent-commerce.test.ts` |
| Both documents and the 402 carry the Alta testnet only: no mainnet chain id, no live payment host | `test/agent-commerce.test.ts` |
| `/api` answers 402 with testnet requirements; no payment, garbage, a wrong amount, another network or payee is refused; a signed payment is refused while settlement is off; a payment spent on `/api` is a replay on `/x402/proof` | `test/agent-commerce.test.ts` |
| The Worker routes `/api` to the x402 instance and answers the discovery documents itself | `test/relay-worker-entry.test.ts` |
| The 402, replays, the caps per request and per day, the facilitator's refusals | `test/x402-endpoint.test.ts`, `test/x402-endpoint-edges.test.ts` |
