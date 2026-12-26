# Headless Purser

Purser without a dashboard: people and their AI talk to Purser, Purser proposes, and the CFO only signs with Face ID.
**Test money only** (Airwallex sandbox, Alta testnet). Nothing in this document approves or pays.

## The rule

Every way in **only records an ask**: the exact terms, parsed strictly (`src/headless/terms.ts`), and their SHA-256.
Nothing executes until a person files the ask in Purser and the CFO signs the engine's proposal with the passkey over
`terms_sha256` (the money path, `CLAUDE.md`). No model, chat, e-mail or API key approves.

## Ways in

| Way in | Where | What it can do |
|---|---|---|
| MCP tools | `POST /mcp/headless`, and the agent API with `{ headless: true }` (`src/platform/headlessTools.ts`) | `propose_payment`, `add_supplier`, `propose_limit_change`, `propose_rule`, `pause_agent_request`: each records an ask. `POST /mcp/headless` also has `ask_status`, which reads where one stands |
| API | `POST /v1/headless/asks` | the same asks, with a company key |
| Chat | `POST /v1/talk`, `POST /v1/headless/slack` (signing secret, 5-minute window), `POST /v1/headless/teams/{company}` (HMAC) | "what is waiting", "pay invoice X" (an ask), "stop all agents" (an ask), "would €1,250 to a new supplier pass?" (a dry run on the default rules: nothing asked or paid), "brief" (the day, read only); the same in Dutch ("wat staat er klaar", "betaal factuur AP-0004", "stop alle agents", "hoe staan we ervoor"); a linked account only |
| E-mail | the company's ask address (`cloud/src/headless/channels.ts` `receiveAskMail`) | a forwarded PDF invoice becomes an ask; senders on the allow-list only, with SPF/DKIM/DMARC passed; anyone else is a quarantined note |
| ACP checkout | `POST /v1/headless/acp/checkout-sessions` | a checkout session becomes a payment ask |

In Purser Cloud an ask with an invoice's own terms, a checkout or a new supplier is a way in for the company's own
invoices. Until its signed agreement is recorded it is refused (`agreement_missing`) and nothing is stored
([agreement-gate.md](pilot/agreement-gate.md)).

An ask's terms and their SHA-256 are kept encrypted. While the key to them is away (the company's own KMS key refuses
Purser, or this cloud's sealing key is unset) nothing is asked or filed: every way in says so in words, and an ask by e-mail
leaves a note that the invoice is in. The stop of the agents is the exception: it is asked as one fixed sentence that names
nobody (`cloud/src/headless/stopAsk.ts`), and one that waited already is filed as the stop of all agents. The CFO signs it as ever.

Untrusted text (memos, invoice text, chat words, model output) is data: control and direction-changing characters are
refused, every field is bounded, and unknown fields are refused.

## Delegation

The owner's decision (13 Dec 2026): **only the CFO approves.** The CFO signs, with the passkey, a time-boxed delegation
to one deputy (at most an amount per ask, one currency, 1 to 30 days; challenge SHA-256("purser/delegate/v1" ||
terms_sha256), never a payment approval's). Within it the deputy may only **prepare**: file a payment ask so the engine
makes its proposal. Approving that proposal, and every agent ask, stays the CFO's own passkey over the exact terms. A
delegation stands only while the deputy is still in the company and not a viewer, and the CFO who signed is still the
CFO; it is revocable at once (`test/headless.test.ts`).

## Auditor links

An owner or the CFO makes a read-only link for an auditor (1 to 30 days): the asks with their canonical terms and
SHA-256, the delegations with their terms, challenge, the passkey's signature and its public key, payments and refusals.
`how_to_verify` says how to check a signature with nothing of Purser's; the CFO's key fingerprint comes from the CFO,
not from this page. A delegation signed before migration 0059 was checked when it was made; its signature was not
kept, and the view says so. The token is
`<company>.<link>.<HMAC>`; an altered, ended, revoked or another company's token is 404. Revoked at once by an owner or
the CFO, whoever made it; `GET /v1/headless/auditor-links` lists them all. Since 24 December 2026 making one asks for the
passkey, every owner is told, and the link ends when its maker is deactivated, erased or given another role: the link also looks at its maker each time it
is opened, so one made before that date ends too. Making one takes a fresh passkey check and is told to every owner, as an auditor key is; `GET
/v1/headless/auditor-links` lists the live ones (never their address). A link ends when the person who made it leaves the
company or changes role: an auditor still at work then needs a new one.

## The CFO's phone

`GET /v1/headless/stats` (cash, paid today, waiting, refused), `GET /v1/headless/brief` (the day in words), Web Push
(`/v1/headless/push/subscriptions`: the payload says only that something waits, never an amount). Approving stays on the
existing approval routes and the phone sheet (`?ask=`).

## Standards and accounting

- AP2: `GET /v1/headless/asks/{id}/ap2` shows an ask as an AP2-shaped mandate view, **not AP2's wire format**.
- ACP: a checkout session is an ask source; Purser never completes a checkout by itself.
- Exact Online, Xero, NetSuite (`src/accounting/syncAdapters.ts`): interfaces and fake-backed exports; **not connected**
  until a company adds its own credentials.

## Voice

- **In Purser Cloud:** the microphone button beside Ask Purser. Say "what is waiting", "brief", "would €1,250 to a new
  supplier pass?" or "wat staat er klaar"; the answer shows and is spoken (the browser's speechSynthesis; a switch
  turns it off). The browser turns speech into text (on the device where it can, otherwise its own speech service, as
  the panel says); Purser receives the text only, never audio, through `POST /v1/talk` with the person's session
  (`cloud/src/consoleVoice.ts`). The console page allows the microphone for its own origin only; the browser asks first.
- **Who may say what:** `POST /v1/talk` needs the read scope; a sentence that makes an ask (pay, stop all agents, a rule)
  needs the propose scope (403 `propose_scope` otherwise). The CFO's own session therefore hears what waits and the
  brief, and approves on the approval screen with Face ID. Voice never approves.
- **In Claude or ChatGPT:** their voice modes call the tools of a connector: add Purser's MCP server (`/mcp`, read) or
  `/mcp/headless` (asks). Built, not tested live by voice.

## From ask to paid, once

1. **Ask.** `POST /v1/headless/asks` with an `Idempotency-Key`: the same key and body within 24 hours gives the first
   answer again, so a lost answer never makes a second ask. The same key with another body is a 422; nothing is made.
2. **A person files it.** Someone at the company with the approve scope turns the ask into a proposal.
3. **The CFO signs** the exact terms with Face ID.
4. **Read it.** `GET /v1/headless/asks/{id}` (or `ask_status` on `/mcp/headless`) carries `payment`: null before step 2,
   then `status`, `status_words` and `paid`, read from the company's engine at that moment. `paid: null` means "not known
   now, ask again", never "not paid". A payment that was signed and then cancelled ends as `cancelled`, once the engine has
   given its invoice back; ask again for that invoice with a new ask. `executed` stays false: the ask itself never pays.

Both SDKs do the waiting (`waitForAsk`, `wait_for_ask`) and check a webhook's signature (`verifyWebhook`,
`verify_webhook`). A 429 says in `Retry-After` when to come back. Held by `test/headless-to-paid.test.ts`.

## Dry run and agent files

- **Would this payment pass?** `GET /for-agents/simulate` on the site, the A2A skill `payment_simulate` on
  `/v1/agents/a2a`, and the talk sentence above: who must act before a payment is paid under Purser Cloud's default rules
  (the CFO's Face ID, two people above EUR 10,000.00, a call-back on a changed bank account, the emergency stop), and why.
  It reads no company's data; nothing is stored, proposed or paid (`src/lib/policySimulator.ts`; its thresholds are held
  equal to the code's by `test/policy-simulator.test.ts`).
- **Agent files**, each built from a committed record: `/agents/index.json` lists the quickstart (read, dry run, propose, follow, talk; the CFO decides), capabilities, integrations, security,
  limitations, status and changelog (`src/redesign/agentFiles.ts`). No pricing file: the pilot is free and the pilot
  prices are not on sale.
- **Not yet in the read-only MCP server:** a new tool there changes the tools' snapshot, which needs a new major version
  (v2.0.0, the owner's release).

## Not done

- A Slack workspace or Teams team is linked by an owner typing its id; Purser does not yet prove the company owns it
  (an OAuth install would). A linked chat can only make asks and read counts; it never approves.

- The CFO app's own screens (approve, stats, kill switch, rules, brief) on top of these routes: next.
- Native iOS/Android shells and store submission: see [go-live](go-live.md).
- Real money: needs an EMI or bank partner, KYB/KYC and licences: see [go-live](go-live.md). The KYB flow here is
  sandbox only.
