# AI availability and fallback: when Claude is down, slow, rate-limited or refuses

**Status, 21 Dec 2026.** Built and tested offline (`test/ai-fallback.test.ts`, 33 tests on an injected fetch: no network).
Code: `src/lib/aiChain.ts` (the chain, its retries, breakers and status), `cloud/src/ask/fallback.ts` (Ask Purser's
fallback model), `src/claude/reader.ts` (why a reading gave nothing usable), `src/ap/read.ts` and `src/ap/inbox.ts` (the
hold). Every hop after the first is **optional and off unless the owner configures it**; with nothing configured,
Purser behaves as before, with bounded retries added. Test money only.

Since 24 December 2026 settings alone do not switch (b) or (c) on: while the service's row in
[third-parties.json](../compliance/third-parties.json) is incomplete (the company, its country, where data goes, the
legal basis, a link, a date), the code refuses the settings and logs `not_recorded`
(`src/compliance/recordedServices.ts`, `test/fallback-recorded.test.ts`). Both rows are incomplete today, so both are off.

**No fallback approves or pays.** Every hop's answer goes through the same code checks as Claude's (zod schema, the
refusal, the model that answered, `readingCheck`, the Checker's `enforce`), and above the CFO's limit the CFO's passkey
still signs the exact terms (invariant 1). A weaker reader never makes an invoice payable: an invoice read by the parser
because Claude gave nothing usable is held for a person.

## The chain, in order

| Hop | What answers | For which tasks | On when |
|---|---|---|---|
| (a) `anthropic` | Anthropic's API, direct or through the owner's Cloudflare AI Gateway (`ANTHROPIC_GATEWAY_URL`, `src/lib/anthropicBase.ts`) | every Claude call | a Claude key is set, as before |
| (b) `bedrock` | The same Claude models through Amazon Bedrock (InvokeModel; a Bedrock API key as a bearer token) | every Claude call whose model the owner mapped | `AI_BEDROCK_REGION`, `AI_BEDROCK_MODELS` and the secret `AWS_BEARER_TOKEN_BEDROCK` all set and well formed |
| (c) `workers_ai` | A Cloudflare Workers AI model, its answer labelled **"Fallback model, not Claude"** and named in the answer's `fallback_model` | Ask Purser's chat only (read-only, no money); never an invoice, a security triage or a payment | the Worker's `AI` binding and `AI_FALLBACK_WORKERS_AI_MODEL` both set |
| (d) `parser` | Purser's own code: the deterministic parser (`src/ap/reading.ts parseApFallback`, the one the evals use) | invoice reading | always |

What happens at (d) for an invoice: with a key, Claude was asked, and it could not be reached on any configured hop
(`ai_unavailable`), declined the document, or gave a reading that does not fit or came from another model than the one
asked (`ai_reading_refused`). Since 24 December 2026 the same hold comes when two models read the invoice and neither reading
matches the document's own lines; it then names the fields that differ. The parser's reading is filed with a `review` finding, **"AI unavailable, held for
review"**: the invoice is `needs_review`, so nothing is proposed or paid on it until a person has looked
(`src/ap/checkerCore.ts statusOf`; `payApInvoice` refuses it). The hold stays on every re-check (like an unverified
sender), so a second look never makes the parser's reading payable on its own; a person decides. The audit log says so (`ap.ai_hold`, and `held` in the
`claude.fallback` row). Without a key, with a company's own Claude switch off, or over a budget or cap, the parser reads
and code's checks decide, as before: that is the configured mode, not a fallback from a stronger reader.

The negotiation demo, the site Worker's live pages and Sentinel Guard's triage get hops (a) and (b) only; each keeps its
own deterministic fallback (the recorded negotiation, the recorded output, the detectors alone), labelled as before.

## Who decides, agent by agent

Since 22 December 2026 a model decides first wherever a model may be asked, and Purser's code checks every answer before
anything is filed or paid. Code decides alone only in the cases below, and the audit log and the page say so.

| Agent | Public demo | Pilot in 5 minutes | Pilot company | What code always does with the answer |
|---|---|---|---|---|
| **Reader** | Claude Haiku; a doubtful reading once more by Sonnet | the same, for the first 10 invoices and every test copy | the same, for 100 invoices (practice at most 40) | the zod schema, then `readingCheck` against the document's own text |
| **Checker** | Claude Haiku | the same | the same | `enforce` (`src/ap/checkerCore.ts`): it may make the outcome stricter, never looser |
| **Coder** | Claude Haiku | the same | the same | `enforceCoding`: accounts, VAT codes and totals |
| **Payer** | Claude Haiku | the same | the same | `enforceProposal`, then the CFO's passkey over the exact terms above the limit |

**When code decides instead:** no key or `ENGINE_CLAUDE` not on; the platform's switch `claude` off; the company or the
visitor chose to read without AI (`company_off`); a cap reached (`claude.capped` names it); an allowance of reads used
and a document refused for it; no answer, a refusal or an answer in the wrong shape from the Reader (the invoice is then
held for a person). A reading that fails code's check is read once more by the stronger model; one that fails twice is not
used, and the invoice is filed with the parser's reading, under the same checks as any other. When the Checker or the
Coder gives no usable answer, code's own decision for that step stands, labelled as the fallback; for a payment made
alone, see the next paragraph. A structured e-invoice (XML) is read by code by design: its fields need no reading; the Checker, Coder and
Payer still decide on it. The review note on Pay in the demo is code's, for speed.

**What may be paid alone without an agent's answer:** within the CFO's limit, code stands in for the Checker or the
Payer only when the model was unavailable: an outage (no connection, a 5xx), a timeout, a rate limit that lasts, no key,
or a spending cap over time reached, before the agent had said anything or made a call that was refused. A call refused
because of the request itself (too much text, a bad request, or too dear for one action) is no outage: the CFO decides. An answer from an earlier run on the same invoice (the Payer may run
before Pay is pressed, the Checker checks again when something changed) still counts when the model is gone later, or
when Pay runs without agents; a run that has not finished when Pay is pressed does not. Code's own plan is then recorded
as code's (`proposed_by`: `code`), and every check of a payment still runs. An agent that ran and gave no usable answer
(words only, cut off, refused by the model, unreadable) sends the payment to the CFO, who reads "The checking agent gave
no clear answer. You decide." or "The agent did not propose this payment. You decide."; the agent's own words are never
in that reason. While Sentinel Guard has the Payer or the Checker paused, nothing is paid alone: in Purser Cloud a
paused Payer files nothing, and otherwise the payment is filed and waits for the CFO, also after the pause is lifted. A
payment code had already approved when the pause came is refused at execution, and stays refused after the pause is
lifted: the invoice is paid again on a new proposal. A payment the CFO signed is touched by none of this.

**The caps in force** (the platform's switches, `cloud/src/try/switches.ts`, or the defaults in code):

| | Per action | Per company | Per address a day | Per day | All time | At once |
|---|---|---|---|---|---|---|
| Public demo (ceilings; nothing is spent until they are set) | USD 0.50 | USD 1 | USD 3 | USD 30 | USD 100 | 20 |
| Pilot in 5 minutes (defaults) | USD 0.50 | USD 5 | USD 5 | USD 20 | USD 50 | 4 |
| Pilot company (defaults) | USD 0.50 | USD 25 | none | USD 50 | USD 250 | 4 |

"At once" counts the actions of every company together. When every turn is taken, an action a person waits on waits up
to 4 seconds for its turn (`BUSY_WAIT`, `cloud/src/engine/claudeAccess.ts`) before code takes over; no cap was raised. A
company that chooses to read without AI while its action waits, or as its turn comes, is not read by the model: the choice
is asked again at every try and once more when the turn is granted. The same choice made in the middle of an action
stops the next call: it is asked before every request that leaves (`stop` in `src/lib/aiChain.ts`, the one fetch every
Claude call of a company's engine passes), so the second reading, each turn of the Checker, the Coder and the Payer, the
review note and a retry after its wait are not sent, and code goes on. A call already under way when the choice is made
was sent. The negotiation and Ask Purser over a company's own books ask the same way, Ask Purser before its fallback model too. A choice that cannot be read counts
as off. Nothing of a call that was not sent is counted as spent.

**Other fields a model reads.** A printed BIC of another bank than the one on file blocks the invoice, also when the
model writes the BIC on file or none. Every BIC printed behind a label is compared
(`src/ap/bic.ts`), and the one on file must be among them. One printed only as a correspondent bank's, or that may be a
plain word, holds the invoice for a person (`bic_unclear`); it is never passed over, and a release a person gave for other
words does not cover it. The reading itself takes a BIC only from the
supplier's own bank's label. A payment reference goes to the bank only when a line of the document has it;
otherwise the invoice number goes. An invoice that was ready before 22 December 2026 is checked once more at Pay.

**Dates.** The duplicate windows are measured from the model's issue date and from the parser's own; where the parser
read one and the model none, from the day the invoice came in too. A date that is no calendar date fails the reading's
check, and an invoice on which the parser read no date is outside no window, whatever date the model gave. So a wrong
date from a model can hold more, never less. (An invoice a model read before 22 December 2026, whose parser's date was
not kept, is measured from the model's date and the day it came in.) A date the supplier prints wrong is taken as
printed: a copy dated far enough back is outside the window. A scan has no text of its own, so its date, its billed
months and its lines are a model's word: its date counts as not read (any day), whether it is the later or the earlier
invoice of a pair, and its months rule no pair out. A task mandate for one month's invoices needs the parser's
own date in that month, and the model's too where it gave one; without the parser's, and for a scan, whose text is the
model's own transcription, the CFO signs.

## Bounded, and fail closed

- **Retries:** on 408, 429, 500, 502, 503, 504 and 529 (overloaded), at most 2 more tries a hop, full jitter from 200 ms,
  each wait at most 2 s (a `Retry-After` within that is honoured). Such answers are not billed.
- **Timeouts:** a timed-out or broken call may have been billed, so where an action has a budget (Purser Cloud's engine,
  Ask Purser, the negotiation) it is not retried and does not fall through; the action counts its worst case once, as
  before. The runner's reader, which has no action budget, lets a hop that took over 60 s fall through.
- **Refusals** are answers: returned as they are, never retried and never sent to another hop. Any other 4xx is
  returned as it is too, except the next one.
- **The key or the bill** (22 December 2026): 401 (the key) and 402 (the bill) mean this service is down for every
  call, so the next hop is asked at once and the breaker opens. A 403 counts only with Anthropic's typed
  `permission_error`, and as one failure, not as proof; a 400 or 429 only with the typed `error.details.error_code` of a
  spend limit. The error's sentence is never read: it can repeat what an invoice said. A plain
  400 stays the fault of that one request, and the invoice is held for a person. It is counted, not read: three in a
  row, about at least two different invoices or requests and with no call that worked between them, say that the account
  or its settings are at fault (`cloud/src/aiOutage.ts`).
- **Circuit breaker** per hop, per process or Worker isolate: 3 failures in a row open it for 30 s, then one trial call.
- **All hops down:** the chain answers 503 with `x-purser-ai: unavailable` and `x-should-retry: false`; the SDK does not
  retry it, and the reader marks the reading `held: "unavailable"`.
- **Budgets and caps still apply:** a call's worst case is checked against the action's budget before it is sent, on
  any hop; a call that does not fit is never sent. Ask Purser counts a fallback model's round at Haiku's prices against
  the question's reservation.
- **Logs:** one event word per retry, fall-through, opened breaker and exhausted chain (`ai_hop_retry`,
  `ai_hop_fallthrough`, `ai_hop_circuit_opened`, `ai_hop_skipped_circuit_open`, `ai_unavailable`,
  `ai_hop_config_refused`, `ai_fallback_model_answered`), with a hop name and an HTTP status or reason word. Never a
  prompt, an answer, a key, a token, a region or a model id. A setting that is present but malformed leaves its hop off
  and logs `ai_hop_config_refused` with the setting's name, never its value.

## Status

`GET /v1/health` (Purser Cloud) carries `ai`: who reads an invoice now (`invoice_reading`: `anthropic`, `bedrock` or
`parser`), who answers Ask Purser (`ask`: the same, or `workers_ai`), and each hop's `configured` and breaker `state`
(`closed`, `open`, `half_open`); `scope: "isolate"`, because breakers are per Worker isolate. A hop being down does not
turn the health 503: Purser keeps working on the next hop, or on its parser with the hold. No key, region or model id.

`ai.refuses` names a service that refuses because of the key or the bill, in fixed words ("Claude refuses: the bill",
"Claude refuses: the key", or "Claude refuses every request" after the count above) and since when. It comes from one row a service in `ai_outages` (`cloud/src/aiOutage.ts`),
shared by every isolate and company, and clears by itself when a call works again. The uptime monitor reads it every five
minutes and sends one alert, and one when Claude answers again ([runbook](../runbook.md)); it does not count against the
uptime target. A company that switched Claude off, a cap reached and an overloaded service are none of this.

## The owner's settings

All on the Worker (purser-cloud, purser-try; the site Worker kit11 for its live pages) or in the runner's environment.
Secrets with `wrangler secret put` (typed at the prompt), never in a file, a commit or a chat.

| Name | Kind | Example | Hop |
|---|---|---|---|
| `ANTHROPIC_GATEWAY_URL` | plain var | `https://gateway.ai.cloudflare.com/v1/<account id>/purser-anthropic/anthropic` | (a), optional |
| `AI_BEDROCK_REGION` | plain var | `eu-central-1` | (b) |
| `AI_BEDROCK_MODELS` | plain var (JSON) | `{"claude-haiku-5-5":"eu.anthropic.<bedrock id>","claude-sonnet-5-5":"eu.anthropic.<bedrock id>"}` | (b): a model not in the map is never sent to Bedrock |
| `AWS_BEARER_TOKEN_BEDROCK` | **secret** | a Bedrock API key, scoped to InvokeModel on those models | (b) |
| `AI` | Worker binding | `"ai": { "binding": "AI" }` in the Worker's wrangler config | (c) |
| `AI_FALLBACK_WORKERS_AI_MODEL` | plain var | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | (c) |

Before turning (b) on, the owner checks that the mapped Bedrock models are the same Claude models and accept the
features Purser asks for (structured output, adaptive thinking); a request Bedrock refuses with a 4xx is returned to the
caller as it is, and the caller's own fallback applies. Bedrock is listed as an optional sub-processor in
[docs/compliance/third-parties.json](../compliance/third-parties.json) ("optional, off unless configured").

## What is not done

- Google Vertex AI as hop (b): not built. Vertex needs an OAuth access token minted from a service account, which a
  Worker would have to sign itself; Bedrock's API key is a plain bearer token.
- Ask Purser's fallback model gets no tools (it answers from the passages and the reads already made in the question).
- No pilot-request summary calls Claude today, so it has no fallback to add.
- Breaker state is per isolate, not shared across Workers; the health says so.
