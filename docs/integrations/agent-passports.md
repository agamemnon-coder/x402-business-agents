# Agent passports, Know Your Agent and A2A: the developer guide

For whoever an AI agent of a Purser company pays: a shop, a supplier's system, another company's agent. And for
the AI agent itself. Test money only: Purser runs on sandboxes and testnet; there are no customers yet.

How it works and why it is safe: [security/agent-passport.md](../security/agent-passport.md). The routes:
[cloud.md](../cloud.md) (Agent passports). The code: `src/agentpass/`, `cloud/src/agentPassRoutes.ts`.

## In one minute

- **The passport.** The CFO signs an agent's limits once with Face ID: per payment, per day and per month, in one
  currency, until a date, optionally only to listed payees. The company signs it too, with a post-quantum composite key
  (Ed25519 + ML-DSA-65). The agent carries it.
- **A spend.** The agent signs a request with its own key: the passport's hash, the payee, the amount in integer cents,
  the currency, a fresh nonce and the time.
- **The check.** You ask the company's Purser with exactly what you are about to charge.
  - Within the limits: the spend is reserved once, one count across every receiver.
  - Over a limit: `needs_cfo`. The CFO is pinged on the phone and signs the exact request with Face ID, and a second
    person signs it too. The agent then sends the same request again, and it goes once.
- **Know Your Agent.** A card the company signs: who owns the agent, its key, the passport's status, limits and record.

Nothing here approves a payment on its own: within the passport the CFO already signed, above it the CFO signs again.

## Where to ask

A company's Purser Cloud answers at `/v1/agents/a2a`. The hands-on demo is at
`https://purser-try.max-31b.workers.dev/v1/agents/a2a`, and a company's own Purser has the same path. The A2A agent card
is at `/.well-known/agent-card.json`; its `additionalInterfaces` names the address. A company that never gave an agent a
passport answers 404, as one that does not exist.

## A2A: one message, one answer

JSON-RPC 2.0, A2A protocol 0.3, method `message/send`, one `data` part naming a skill.

**Know Your Agent:**

```bash
curl -s https://purser-try.max-31b.workers.dev/v1/agents/a2a -H 'content-type: application/json' -d '{
  "jsonrpc": "2.0", "id": 1, "method": "message/send",
  "params": { "message": { "role": "user", "messageId": "m1", "parts": [
    { "kind": "data", "data": { "skill": "agent_kya", "company": "<the company address>", "passport_sha256": "<the hash the agent showed>" } }
  ] } }
}'
```

The answer is Purser's message with one data part: `{ body, key, signature }`. The body holds the agent, the owner, the
passport (status `active`, `revoked` or `expired`, currency, per-payment limit, end) and the record.

**The company's keys** (to check the card and the passport):

```json
{ "kind": "data", "data": { "skill": "agent_trust", "company": "<the company address>" } }
```

**A spend:**

```json
{ "kind": "data", "data": {
  "skill": "agent_spend_check",
  "company": "<the company address>",
  "passport_sha256": "<64 hex>",
  "request": { "schema": "purser.agent-spend/v1", "passport_sha256": "<64 hex>", "nonce": "<16-64 url-safe chars>", "payee": "acct_you", "amount_cents": 12000, "currency": "EUR", "at": "2026-12-12T12:00:00.000Z" },
  "signature": { "ed25519": "<base64url>", "ml_dsa_65": "<base64url>" },
  "charge": { "payee": "acct_you", "amount_cents": 12000, "currency": "EUR" }
} }
```

The answers:

| `ok` | `decision` or `code` | What it means |
|---|---|---|
| true | `within` | Within the passport; reserved once, with what is left today and this month. Charge. |
| true | `cfo_approved` | Over the passport, and the CFO and a second person approved exactly this request. Charge. |
| false | `needs_cfo` | Over a limit: the CFO is asked (`ask_id`, `ask_status`). Send the same request again after the approval, within a day. |
| false | `replayed` | This request was used before. |
| false | `not_this_charge` | The request is not for what you charge (payee, amount, currency or checkout session). |
| false | `revoked`, `expired`, `stale` | The passport was revoked or has ended, or the request's time is out of the window. |
| false | `emergency_stop` | The company's CFO pulled the emergency stop, here or on the company's own Purser: nothing is spent. |

`stop_unknown` beside an answer: the company's own Purser has not reported for an hour, or synced and never reported (the words say which), so an
emergency stop pulled there since is not known here. The decision is the same as without it; ask again before you charge
for something you cannot take back.

**A receipt** after a spend (the paying company's signature; check it against `agent_trust`):

```json
{ "kind": "data", "data": { "skill": "agent_receipt", "company": "<the company address>", "passport_sha256": "<64 hex>", "request_sha256": "<the charge's request_sha256>" } }
```

**The passport as Google AP2's open mandate** (constraints, `cnf`, the CFO's passkey as the user's authorization), in
Purser's view, not AP2's wire format: `{ "skill": "agent_ap2_mandate", "company": …, "passport_sha256": … }`.

Other JSON-RPC errors: `-32601` (only `message/send`), `-32602` (no data part with a skill Purser knows).

The same answers are on plain REST: `POST /v1/agents/spend-check`, `GET /v1/kya/{company}/{sha256}` and
`GET /v1/agents/trust?company=`. See [openapi/purser.public.yaml](../../openapi/purser.public.yaml).

## OpenAI and Stripe's Agentic Commerce Protocol

`acpSpend` (`src/agentpass/interop.ts`) checks and reserves one spend for one checkout session. From what it checked, it
builds the Delegate Payment allowance: `one_time`, `max_amount`, lowercase currency, the session and merchant, and when
it expires (the passport's end or 15 minutes, whichever is first). The agent signs the session into its request, so one
reservation gives one allowance. Purser works with the protocol; it is not a partner of OpenAI or Stripe.

## Verifying a passport yourself

`src/agentpass/passport.ts` `verifyPassport(passport, { now, trust })`, with `trust` from `agent_trust`, checks:

- the company's two signatures;
- the CFO's passkey assertion over `SHA-256("purser/agent-passport/v1" ‖ hash)`;
- the passport's window;
- revocation, if you pass it.

It never takes a key from inside the passport.
