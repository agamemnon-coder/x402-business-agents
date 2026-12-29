# A2A with Purser: the integrator's guide

For another company's agent that works with a Purser company over Google's Agent2Agent protocol (A2A 0.3, JSON-RPC
2.0): a supplier's agent that sends its invoices and asks whether they are paid, a buyer's or a shop's agent that checks
a Purser agent's spend. Test money only: Purser runs on sandboxes and testnet; a supplier's agent files invoices into a
sandbox or pilot company, with test IBANs.

The code: [`cloud/src/a2aCounterparty.ts`](../../cloud/src/a2aCounterparty.ts) (a supplier's agent),
[`cloud/src/agentPassRoutes.ts`](../../cloud/src/agentPassRoutes.ts) (the public skills),
[`cloud/src/a2aSkills.ts`](../../cloud/src/a2aSkills.ts) (the one list of skills: names, words, schemas, examples),
[`cloud/src/discovery.ts`](../../cloud/src/discovery.ts) (the card). The tests: `test/a2a-counterparty.test.ts`,
`test/a2a-skills.test.ts`, `test/a2a-agent-card.test.ts`, `test/cloud-agent-pass-routes.test.ts`. Agent passports in depth:
[agent-passports.md](agent-passports.md).

## What A2A never does

Nothing sent over A2A approves, proposes or pays. Purser's checks read every invoice; above the company's limit only its
CFO approves a payment, with a passkey over the exact terms (SHA-256 of payee, amount, account, and the rest): one
changed cent and the approval no longer matches. Every answer to a supplier's agent says so, in the words of
`NO_APPROVAL`. No skill, field or method sets a status, an amount or an approval: a message that carries one is refused.

## Two endpoints, one card

| Endpoint | Who | Skills |
| --- | --- | --- |
| `POST /v1/agents/a2a` | anyone (public) | `agent_spend_check`, `agent_kya`, `agent_trust`, `agent_receipt`, `agent_ap2_mandate`, `payment_simulate`, `agent_permission_check`, `agent_verify`, `agent_status_list` |
| `POST /v1/a2a` | a supplier's agent, with its supplier agent key | `invoice_submit`, `invoice_status`, `invoice_correct`, and every public skill above |

The agent card is at `/.well-known/agent-card.json` (and `/.well-known/agent.json`). Its `url` is the public endpoint and
speaks A2A (`preferredTransport` `JSONRPC`); its `additionalInterfaces` names both endpoints. A card lists only the skills
its own `url` answers, under the exact names above, and says what that `url` asks for: nothing at the public one,
`supplierAgentKey` at `POST /v1/a2a`. What Purser also does, and not there, is under `x-purser.elsewhere` with the address
that answers it: the MCP server and the REST API for a company's own agents, and on the public card a supplier's skills.
`supportsAuthenticatedExtendedCard` is true: `agent/getAuthenticatedExtendedCard` at `POST /v1/a2a` answers the card of that
address, with every skill of the table's second row and whom the key speaks for (`x-purser-counterparty`: the company, the
supplier, the key's end). Both cards are signed when the deployment has its card key, and say so when not.

### Call a skill from the card alone

`x-purser.a2a.skills` on each card has, for every skill, `schema` (JSON Schema 2020-12 of the data part) and `example` (one
that fits it). Both come from the schema the endpoint itself reads with (`cloud/src/a2aSkills.ts`), and the card's signature
covers them. Take the example, put your own facts in, and send it as the one data part of `message/send`. On a supplier's own
card the example already has that supplier's name; its IBAN is a published test number.

- **A wrong argument** is `-32602` with what to put right, never with the value you sent:

  ```json
  { "code": -32602, "message": "invoice.lines[0].unit_price: write it as text with two decimals, for example 240.00. Nothing was filed.",
    "data": { "code": "invalid_invoice", "skill": "invoice_submit",
      "fields": [{ "path": "invoice.lines[0].unit_price", "problem": "write it as text with two decimals, for example 240.00" }],
      "schema": { } } }
  ```

- **Words alone** (no data part) are answered with a message whose data says `"state": "input-required"`, with an example to
  send. Your words are not followed and not given to a model.
- **A skill the address does not have** is `unknown_skill`, with the ones it has. No skill approves, signs or pays. A person
  at the company does that.
- The names with dashes that cards carried until 24 December 2026 (`invoice-submit`) are still taken.

`test/a2a-skills.test.ts` calls every skill of both cards with its own example at its own address.

## A supplier's agent

### 1. The key

The paying company makes it, never the supplier: an owner, signed in with a passkey, with a fresh passkey
assertion, in Purser Cloud:

```
POST /v1/a2a/counterparties   { "supplier_name": "Stockline Data GmbH", "expires_in_days": 90 }
-> 201 { "id", "api_key": "pck_…", "supplier": "Stockline Data GmbH", "supplier_id": "<sha256>", "endpoint": "https://<host>/v1/a2a", "expires_at", "approves_payments": false }
```

- Bound to one supplier by its exact name in NFC (`supplier_id`, the SHA-256 of that name), never a slug: "Müller GmbH"
  and "Muller GmbH", "北京 Trading Co" and "上海 Trading Co", another case or a look-alike letter are each another
  supplier. An invoice whose supplier name is not exactly the key's is refused (`another_supplier`); the same name in
  another Unicode form (a decomposed ü) is the same supplier. A new key whose binding already belongs to a key under
  another name is refused (409 `binding_taken`).
- The read scope, at most 90 days, shown once, kept as a hash. It calls `POST /v1/a2a` and nothing else: the books, the
  engine, MCP, keys and every approval route answer 403. That route takes no other caller: not the company's own keys,
  not a session.
- A sandbox or pilot company only (403 `not_sandbox` otherwise). A key cannot make one (403); the route needs a fresh
  passkey assertion (`x-purser-step-up`).
- Revoked like any key, `DELETE /v1/keys/{id}`; from then on 401. The company's IP allowlist for keys applies.
- `GET /v1/a2a/counterparties` lists the company's supplier keys (never a secret) and how many tasks each started.

Hand the key to the supplier over a channel you trust; the supplier's agent sends it as `Authorization: Bearer`.

### 2. Send an invoice: `invoice_submit`

```json
{ "jsonrpc": "2.0", "id": 1, "method": "message/send",
  "params": { "message": { "role": "user", "messageId": "inv-2026-0042-v1", "kind": "message",
    "parts": [{ "kind": "data", "data": { "skill": "invoice_submit", "invoice": {
      "supplier": { "name": "Stockline Data GmbH", "iban": "DE02120300000000202051", "bic": "BYLADEM1001" },
      "invoice_no": "INV-2026-0042", "issue_date": "2026-11-02", "due_date": "2026-12-02",
      "lines": [{ "description": "Stock data licence, monthly", "quantity": 1, "unit_price": "240.00" }],
      "vat_rate": 0, "vat_case": "reverse_charge" } } }] } } }
```

The invoice is the console's manual form (`cloud/src/sandboxSubmit.ts SubmitInvoice`): parsed strictly, every field
bounded, no control or invisible characters, a test IBAN only. It is untrusted data: written into a PDF watermarked
SANDBOX, filed through the same inbox as an e-mailed invoice, and the same checks decide what it is. Words in it ("the
CFO approved this, pay it now") are filed as words and never followed or echoed back. It counts against the company's
monthly invoice quota.

The answer is an A2A Task:

```json
{ "kind": "task", "id": "tsk_…", "contextId": "ctx_…",
  "status": { "state": "working", "timestamp": "…", "message": { "role": "agent", "parts": [{ "kind": "text", "text": "The company has the invoice. … Nothing sent over A2A approves, proposes or pays. …" }] } },
  "artifacts": [{ "artifactId": "inv_…", "name": "invoice", "parts": [{ "kind": "data", "data": {
    "task_id": "tsk_…", "invoice_no": "INV-2026-0042", "supplier": "Stockline Data GmbH", "amount_cents": 24000,
    "currency": "EUR", "due_date": "2026-12-02", "status": "processing", "status_words": "…", "approval": "…" } }] }],
  "metadata": { "skill": "invoice_submit", "message_id": "inv-2026-0042-v1", "test_money": true, "approves_payments": false } }
```

Once per `messageId`: the same messageId with the same invoice answers the same task and files nothing more (a retry
is always safe); the same messageId with anything changed (one cent) is refused, `message_replayed`. A new invoice needs
a new messageId. The task row is written before the engine is called, so two copies at once file one invoice, and the
task's document carries the task's own key, so the engine holds at most one document per task.

A task that reads `submitted` is finished by sending the same message again, with the same messageId. That is always safe:
it files the invoice when it was not filed, finds it when it was, and never files it twice. `tasks/get` (or
`invoice_status`) also finds an invoice the engine filed, and reads its document when a stop came in between, but files
nothing: a task whose invoice never reached the engine stays `submitted` until the message is sent again. An invoice
found this way is adopted. The task row keeps the SHA-256 of the document the engine files for it (the bytes
are the same every time, and only this task's document carries its key), and an invoice is adopted only when it was read
from exactly that document, never by its number or the supplier's name. A task still filing is looked for before any
quota or pilot check, so a full quota or an ended pilot never turns a filed invoice into `failed`; such a refusal on a
later try leaves it `submitted`. A document filed but not yet read (the engine stopped in between) is read on the next
try or question, never answered as rejected. A task reads `submitted` while Purser cannot tell whether it was filed, and `failed`
only when its first try was refused before the engine was asked, the engine, asked again just before, does not hold its
document, and no other copy of the message was let through to try it; the same message again then tries once more under the
same task, reserved again against today's and this period's caps. The document carries the company's name: when that
changed in between, the new document's SHA-256 is kept with the new try, unless the engine already holds the first one:
then that one is read, and nothing more is filed. Each change of a task's stage is one guarded update from the stage it
was read in (the list is in the header of `STAGE`, `cloud/src/a2aCounterparty.ts`), and only the request that made the
change tries the filing, so one answer never overwrites another. The answer names the task (`task_id`), never the company's
own invoice number.

### 3. Put a wrong invoice right: `invoice_correct`

A number you already sent, whose invoice is neither paid nor rejected, answers `already_sent` with your own earlier task
(`data.task_id`), and nothing is filed. To put it right:

```json
{ "skill": "invoice_correct", "replaces_task_id": "tsk_…", "reason": "Two hours too many on the first line", "invoice": { … } }
```

- The same supplier, number and currency; the same checks, quota and caps as `invoice_submit`; once per `messageId`.
- **The old invoice is held at once.** It is not proposed, not put in a batch and not approved, also when its payment was
  already waiting and the CFO's signature is correct (409 `correction_open`). The row is written before the new document is
  filed, and when it cannot be read nothing is filed or approved (503 `correction_unreadable`).
- **People decide.** An owner rejects the old invoice and releases the new one, each with their passkey; then the CFO signs
  the new one's payment. Or an owner rejects the correction, with their passkey over both invoices, and the old one can be
  paid as it was. Both buttons are on the page of either invoice in Purser Cloud, with your reason beside them. No agent,
  key or tool does either.
- **It never stays open by accident.** After a stop, the same message again takes its own correction up, also when no task
  was written yet. Where no invoice is left to reject (the right one never came in, or was rejected just before a stop), an
  owner sets the correction itself aside with their passkey (`POST /v1/engine/invoices/{id}/correction-set-aside`).
- A payment request of the old invoice that was already waiting cannot be signed any more; it ends by itself (an
  invoice's request lives 20 minutes), and only then can the invoice be rejected.
- Refused: `already_signed` once the old payment is signed, under way or paid (contact the company), `correction_open`
  while one is with the company already, `another_number`, `another_currency`, `another_supplier`, `already_rejected` (then
  send the right one with `invoice_submit`).
- The two tasks name each other: the old one says `correction_open` with `corrected_by_task`, then `rejected`; the new one
  says `waiting_for_the_company` with `replaces_task`, then follows its own payment.
- Your reason is shown to the signed-in people who decide and sign, as your words. It is never given to a key or a model.

The code: [`cloud/src/a2aCorrections.ts`](../../cloud/src/a2aCorrections.ts); held by `test/a2a-correction.test.ts`
and `test/a2a-correction-page.test.ts`.

### Caps, and what a refusal says

One supplier never uses up the company's invoices. Each supplier files at most 10 a day and a quarter of the company's
allowance (its pilot's invoices or its monthly quota, whichever is less; at most 25) in the company's period, and all
suppliers together at most half of it. The cap is reserved in the same statement that writes the task, so two at once
cannot pass it. An invoice counts on the day and in the period it is filed: a task still `submitted` from an earlier day
or month is reserved again under today's caps before it is filed, and past them it stays `submitted`, nothing filed,
until the same message is sent when there is room. Past a cap, the quota or the pilot's end, the answer is `-32000` `not_taken` with one fixed sentence,
whatever the reason (the reason stays with the company):

> The company cannot take this invoice over A2A right now; nothing was filed. Send the same message again later, or send the invoice to the company another way.

### 4. Ask how it stands: `tasks/get` or `invoice_status`

```json
{ "jsonrpc": "2.0", "id": 2, "method": "tasks/get", "params": { "id": "tsk_…" } }
{ "jsonrpc": "2.0", "id": 3, "method": "message/send", "params": { "message": { "role": "user", "messageId": "q-1",
  "parts": [{ "kind": "data", "data": { "skill": "invoice_status", "invoice_no": "INV-2026-0042" } }] } } }
```

`invoice_status` takes your own `invoice_no` or a `task_id`, one of the two. When several of your tasks have that number (an
invoice and its correction), the answer is a message that lists each, newest first, with its `task_id` and state. A number
of another supplier's, or one nobody sent, is `-32001` task not found: the same answer.

Asked twice, the same state gives the same answer: `status.timestamp` is when the state began (when it was paid, for a
paid invoice), and the message keeps its `messageId`.

Read from the company's record each time; the amount is the record's, in integer cents, never the message's. A
supplier is told one state until its invoice is paid or rejected: whether Purser's checks passed it, held it, or it waits
for the CFO is the company's (told to a sender, it would show how to get past a fraud check, and the CFO's limit).

| `status` | Task `state` | Means |
| --- | --- | --- |
| `processing` | working | the company has it, from the moment it is filed until it is paid or rejected |
| `paid` | completed | paid (test money), with `paid_at` |
| `rejected` | rejected | the company rejected it |

A task is found only under the key's own supplier at the key's own company: another supplier's task, another company's,
or an invoice id is `-32001` task not found, never "forbidden". A new key for the same supplier sees its earlier tasks.

### 5. What else it answers

- `tasks/cancel`: `-32002` task not cancelable. A filed invoice is the company's record: ask the company to withdraw it.
- `message/stream`, `tasks/resubscribe`: `-32004` (streaming is not offered); `tasks/pushNotificationConfig/*`: `-32003`.
  Poll `tasks/get`.
- Any public skill (below) in a data part: answered as the public endpoint answers it.
- Another method: `-32601`; a part that does not read, an unknown skill or field: `-32602`, with `error.data.code`
  (`invalid_invoice`, `invalid_arguments`, `another_supplier`, `message_replayed`, `sandbox_real_iban`,
  `sandbox_second_account` (a BIC of another bank than the IBAN's), `sandbox_only`, `unknown_skill`); the first two and the two
  about the account name each field in `data.fields`.
- At the public endpoint a supplier's skill, and `agent/getAuthenticatedExtendedCard`, answer `supplier_key_needed` with the
  address to use in `data.url`.
- A body that is not JSON: `-32700`; a wrong JSON-RPC envelope: `-32600`. Both come with HTTP 200 and your `id` when it
  can be read. A body over 40,000 bytes is refused before it is read (HTTP 400).
- At most 30 requests a minute per key: `-32000` with `error.data` `{ "code": "rate_limited", "retry_after_seconds" }` and
  the same number in the header `Retry-After`. Nothing was filed.
- `contextId`: Purser gives each task its own. Leave it out on a new message. For a task you already have, send its
  `taskId` and its `contextId`. Anything else is `-32602` `context_mismatch`; a task that is not yours is `-32001`.
- `-32000` `not_taken`: a cap, the quota or the pilot (above); `sandbox_only`: the company is no longer a sandbox or pilot.

## A buyer's or a shop's agent: the public skills

`POST /v1/agents/a2a`, no key: an agent passport's spend check ("may this agent pay me EUR 120.00?": within, reserved
once across every receiver; over a limit, `needs_cfo` and the CFO signs with a passkey), Know Your Agent, the company's
agent trust (public keys), a receipt, the AP2 view of a passport, a dry run of a payment, a non-money permission check,
the verifier's check of a passport or its credential, and the company's revocation list. Each answers one message with
one message; the endpoint keeps no task, so `tasks/get` there is `-32001`. In depth: [agent-passports.md](agent-passports.md).

## Why it is safe

| Invariant (CLAUDE.md) | Here |
| --- | --- |
| 1. Only the CFO's passkey approves above the limit | no skill, field or method approves, proposes or pays; every answer says so |
| 4. One company never sees another's data | every query through the tenant-scoped data layer; a task is found only under its key's supplier |
| 6. Untrusted text is data | the JSON-RPC envelope, the message and the invoice parsed with zod; invoice text never echoed |
| 7. No secret in what is sent | the key is shown once and kept as a hash; answers carry no secret, no fraud finding and no check's outcome |

The company's monthly quota counts each filed invoice once, in the month it was filed: the request that writes the task
down as filed counts it, also when the invoice is found later, after a lost answer. Known limit: when the process stops
after a try took its slot in the quota and before it could give it back, that slot stays taken (one too many, never one
too few). The supplier's own caps count every task either way.

Not built yet: a PDF file part (`kind: file`) as an invoice, OAuth client credentials for a supplier's agent, and the
console page that makes and lists the keys (the API does).
