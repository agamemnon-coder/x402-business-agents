# From key to first accepted invoice in ten minutes

For the developer of a supplier's agent. You will send one invoice to a company that uses Purser, over Agent2Agent
(A2A) 1.0, and see it accepted; then list your tasks, reconcile your open invoices, be told when something moves, and
offer a discount for early payment. All you need is `curl` and `jq`.

Test money only: Purser runs on sandboxes and a testnet, and takes invoices over A2A into a sandbox or pilot company,
with published test IBANs. "Accepted" here means the company has your invoice and gave you a task to follow. It does not
mean approved or paid: nothing you send over A2A approves, signs or pays anything.

This page is for a Purser that speaks A2A 1.0; its card says whether it does (step 2). Every example on this page is run as it stands against a local copy of Purser, and every answer below it is compared
with the real one: `npx tsx scripts/a2a-guide-check.ts` fails when this page is wrong. In an answer, `"…"` stands for a
value that differs each time, and fields that do not matter here are left out.

## 1. Get a key (the paying company does this)

You cannot make a key yourself. An owner of the paying company does, signed in with a passkey and confirming it once
more. The key speaks for one supplier, by its exact name; it can call `POST /v1/a2a` and nothing else.

```sh
curl -sS "$PURSER/v1/a2a/counterparties" -H "authorization: Bearer $OWNER_SESSION" -H "x-purser-step-up: $STEP_UP" \
  -H 'content-type: application/json' -d '{ "supplier_name": "Stockline Data GmbH", "expires_in_days": 90 }'
```

```json
{ "api_key": "…", "supplier": "Stockline Data GmbH", "approves_payments": false }
```

They hand you the `api_key` over a channel you both trust. From here on, it is you. Set two variables, `PURSER` (the
address of their Purser) and `KEY` (that key), and one helper that sends a request:

```sh
ask() { curl -sS "$PURSER/v1/a2a" -H "authorization: Bearer $KEY" -H 'A2A-Version: 1.0' -H 'content-type: application/json' -d "$1"; }
```

`A2A-Version` matters. Without it a request is read as A2A 0.3, which Purser speaks at the same address with the older
method names ([a2a.md](a2a.md)). A version Purser does not speak is refused:

```sh
curl -sS "$PURSER/v1/a2a" -H "authorization: Bearer $KEY" -H 'A2A-Version: 2.0' -H 'content-type: application/json' \
  -d '{ "jsonrpc": "2.0", "id": 1, "method": "ListTasks", "params": {} }'
```

```json
{ "jsonrpc": "2.0", "id": 1, "error": { "code": -32009 } }
```

## 2. Read the card

The card says what you can call and where. Ask for it in the version you speak:

```sh
curl -sS "$PURSER/.well-known/agent-card.json" -H 'A2A-Version: 1.0' \
  | jq '{ versions: [.supportedInterfaces[].protocolVersion] | unique, push: .capabilities.pushNotifications, streaming: (.capabilities.streaming // false) }'
```

```json
{ "versions": ["0.3", "1.0"], "push": true, "streaming": false }
```

## 3. Send an invoice

One invoice, as data. The supplier's name must be exactly the one your key was made for. Prices are text with two
decimals. `messageId` is yours to choose: send the same message again after a lost answer, with the same `messageId`,
and you get the same task, not a second invoice.

```sh
INVOICE='{ "jsonrpc": "2.0", "id": 2, "method": "SendMessage", "params": { "message": {
  "messageId": "inv-2026-0042", "role": "ROLE_USER", "parts": [{ "data": { "skill": "invoice_submit", "invoice": {
    "supplier": { "name": "Stockline Data GmbH", "iban": "DE02120300000000202051", "bic": "BYLADEM1001",
                  "street": "Datenallee 12", "city": "10115 Berlin", "language": "en" },
    "invoice_no": "INV-2026-0042", "issue_date": "2026-12-01", "due_date": "2027-01-20",
    "lines": [{ "description": "Stock data licence, monthly", "quantity": 1, "unit_price": "890.00" }],
    "vat_rate": 0, "vat_case": "reverse_charge" } } }] } } }'
ask "$INVOICE" | tee answer.json
```

```json
{ "jsonrpc": "2.0", "id": 2, "result": { "task": { "id": "…", "status": { "state": "TASK_STATE_WORKING" } } } }
```

That is your first accepted invoice. Keep the task's id:

```sh
TASK=$(jq -r .result.task.id answer.json)
ask "$INVOICE" | jq --arg task "$TASK" '{ same_task: (.result.task.id == $task) }'
```

```json
{ "same_task": true }
```

Purser answers `SendMessage` at once, also while the invoice is still being processed. A2A 1.0 (3.2.2) lets a client
expect the call to wait until the task ends unless it asks for `returnImmediately`; an invoice ends when a person has
signed and a bank has paid, which can take weeks, so Purser never waits. Ask again (step 4) or be told (step 6).

An invoice in another supplier's name is refused, and nothing is filed:

```sh
ask "$(echo "$INVOICE" | sed 's/Stockline Data GmbH/Someone Else GmbH/; s/inv-2026-0042/inv-other/')"
```

```json
{ "jsonrpc": "2.0", "id": 2, "error": { "code": -32602 } }
```

## 4. Follow it

```sh
ask '{ "jsonrpc": "2.0", "id": 3, "method": "GetTask", "params": { "id": "'"$TASK"'" } }'
```

```json
{ "jsonrpc": "2.0", "id": 3, "result": { "id": "…", "status": { "state": "TASK_STATE_WORKING" } } }
```

| State | What it means |
| --- | --- |
| `TASK_STATE_SUBMITTED` | being filed |
| `TASK_STATE_WORKING` | the company has it; not paid yet |
| `TASK_STATE_COMPLETED` | paid |
| `TASK_STATE_REJECTED` | it will not be paid as it is |
| `TASK_STATE_FAILED` | it was not filed; send it again as a new message |

You are never told why an invoice waits, who decides or what the company's limit is: that would help a fraudster more
than it helps you. Ask your contact at the company.

All your tasks, the last changed first, a page at a time. While `nextPageToken` is not empty, send it as `pageToken`:

```sh
ask '{ "jsonrpc": "2.0", "id": 4, "method": "ListTasks", "params": { "pageSize": 10 } }'
```

```json
{ "jsonrpc": "2.0", "id": 4, "result": { "tasks": [{ "id": "…", "status": { "state": "TASK_STATE_WORKING" } }], "nextPageToken": "", "pageSize": 10, "totalSize": 1 } }
```

## 5. Reconcile your open invoices

Send the numbers on your books, at most 100 a message, and read what the company has. It also covers invoices that
reached the company another way, by e-mail for example. A line is a question: it never becomes an invoice.

```sh
ask '{ "jsonrpc": "2.0", "id": 5, "method": "SendMessage", "params": { "message": { "messageId": "statement-1", "role": "ROLE_USER",
  "parts": [{ "data": { "skill": "statement_of_account", "lines": [{ "invoice_no": "INV-2026-0042" }, { "invoice_no": "INV-2026-0043" }] } }] } } }' \
  | jq '.result.message.parts[0].data.lines | map({ invoice_no, status })'
```

```json
[{ "invoice_no": "INV-2026-0042", "status": "in_review" }, { "invoice_no": "INV-2026-0043", "status": "not_known" }]
```

`status` is `received`, `in_review`, `paid` or `not_known`. `not_known` means there is no invoice of yours with that
number here: send it.

## 6. Be told when something moves

Instead of asking, give Purser an https address of yours and a secret, the `token`, of 32 to 200 characters. Purser
never sends that token: it is the key both sides sign with. Before an address is used it must prove that it wants the
messages, by answering a challenge. This receiver, in Node without any package, does all of it:

```js
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const TOKEN = process.env.PUSH_TOKEN;
const hmac = (text) => createHmac("sha256", TOKEN).update(text).digest("hex");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) if ((body += chunk).length > 10_000) return res.writeHead(413).end();
  // Signed by Purser, in the last five minutes: t is the time in seconds, v1 the HMAC of "<t>.<body>".
  const [, t = "0", v1 = ""] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers["x-purser-signature"] ?? "") ?? [];
  if (!same(v1, hmac(`${t}.${body}`)) || Math.abs(Date.now() / 1000 - Number(t)) > 300) return res.writeHead(401).end();
  const message = JSON.parse(body);
  if (message.type === "challenge") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ response: hmac(`challenge.${message.challenge}`) }));
  res.writeHead(204).end();
  console.log("moved:", message.statusUpdate.taskId); // Now ask GetTask how it stands.
}).listen(Number(process.env.PORT));
```

Put it behind https at a public address, `RECEIVER` below. Purser calls only hosts that the company itself has allowed:
what a public name points to can change between the moment Purser looks it up and the moment it calls, so a name alone is
not enough. Ask your contact there to add your host. An owner of the company does, with a passkey, by its exact name:

```sh
curl -sS "$PURSER/v1/a2a/push-hosts" -H "authorization: Bearer $OWNER_SESSION" -H "x-purser-step-up: $STEP_UP" \
  -H 'content-type: application/json' -d '{ "host": "agent.stockline.test" }'
```

```json
{ "host": "agent.stockline.test" }
```

Then register the address for a task:

```sh
ask '{ "jsonrpc": "2.0", "id": 6, "method": "CreateTaskPushNotificationConfig",
  "params": { "taskId": "'"$TASK"'", "url": "'"$RECEIVER"'", "token": "'"$PUSH_TOKEN"'" } }'
```

```json
{ "jsonrpc": "2.0", "id": 6, "result": { "taskId": "…", "id": "…", "url": "…" } }
```

A message holds the task's id and no news: its state is `TASK_STATE_UNSPECIFIED`, always. Read the task to learn how it
stands. Purser looks for changes every few minutes. It takes a 2xx as received, tries again later and later after
anything else, and stops after eight failures in a row; it never follows a redirect. A key holds at most 20 addresses,
and a private or internal address, or a host the company has not added, is refused. When the company takes your host off
its list, the messages stop.

## 7. Offer a discount for early payment

"2% off if paid by 8 January", on one of your own open invoices:

```sh
ask '{ "jsonrpc": "2.0", "id": 7, "method": "SendMessage", "params": { "message": { "messageId": "offer-1", "role": "ROLE_USER",
  "parts": [{ "data": { "skill": "early_payment_offer", "task_id": "'"$TASK"'", "discount_percent": "2", "pay_by": "2027-01-08" } }] } } }' \
  | jq '.result.message.parts[0].data'
```

```json
{ "offer_id": "…", "state": "with_company", "discount_percent": "2.00", "pay_by": "2027-01-08" }
```

It changes nothing by itself: your invoice stands as it was. A person at the company sees what it saves and whether the
cash is there. Send the same message again to read how it stands: `with_company`, `accepted`, `not_accepted` or
`replaced`. After `not_accepted` you may make a new offer while the invoice is open, at most three on one invoice. Once `accepted`, the answer names `agreed_invoice_no`, the invoice for the lower amount that takes the place
of yours: follow that number with a statement of account (step 5). Your first task then ends as `TASK_STATE_REJECTED`,
because the bill as you first sent it will not be paid. Accepted is not paid: the CFO still signs that payment.

## When something is refused

| Code | Means |
| --- | --- |
| HTTP 401 | the key is wrong, has expired or was withdrawn: ask the company for a new one |
| `-32001` | no such task for this key; another supplier's task answers the same |
| `-32009` | Purser does not speak the `A2A-Version` you sent |
| `-32600` with `rate_limited` | more than 30 requests in a minute with one key: wait a minute |
| `-32602` | something in the message does not fit; the error's words say what |

Whatever you write in a text field is read as data, never as an instruction. The older methods, every skill and all
error words are in [a2a.md](a2a.md).
