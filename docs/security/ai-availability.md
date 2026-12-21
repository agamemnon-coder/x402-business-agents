# AI availability and fallback: when Claude is down, slow, rate-limited or refuses

**Status, 21 Dec 2026.** Built and tested offline (`test/ai-fallback.test.ts`, 33 tests on an injected fetch: no network).
Code: `src/lib/aiChain.ts` (the chain, its retries, breakers and status), `cloud/src/ask/fallback.ts` (Ask Purser's
fallback model), `src/claude/reader.ts` (why a reading gave nothing usable), `src/ap/read.ts` and `src/ap/inbox.ts` (the
hold). Every hop after the first is **optional and off unless the owner configures it**; with nothing configured,
Purser behaves as before, with bounded retries added. Test money only.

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
asked (`ai_reading_refused`). The parser's reading is filed with a `review` finding, **"AI unavailable, held for
review"**: the invoice is `needs_review`, so nothing is proposed or paid on it until a person has looked
(`src/ap/checkerCore.ts statusOf`; `payApInvoice` refuses it). The hold stays on every re-check (like an unverified
sender), so a second look never makes the parser's reading payable on its own; a person decides. The audit log says so (`ap.ai_hold`, and `held` in the
`claude.fallback` row). Without a key, with a company's own Claude switch off, or over a budget or cap, the parser reads
and code's checks decide, as before: that is the configured mode, not a fallback from a stronger reader.

The negotiation demo, the site Worker's live pages and Sentinel Guard's triage get hops (a) and (b) only; each keeps its
own deterministic fallback (the recorded negotiation, the recorded output, the detectors alone), labelled as before.

## Bounded, and fail closed

- **Retries:** on 408, 429, 500, 502, 503, 504 and 529 (overloaded), at most 2 more tries a hop, full jitter from 200 ms,
  each wait at most 2 s (a `Retry-After` within that is honoured). Such answers are not billed.
- **Timeouts:** a timed-out or broken call may have been billed, so where an action has a budget (Purser Cloud's engine,
  Ask Purser, the negotiation) it is not retried and does not fall through; the action counts its worst case once, as
  before. The runner's reader, which has no action budget, lets a hop that took over 60 s fall through.
- **Refusals** are answers: returned as they are, never retried and never sent to another hop. Any other 4xx is
  returned as it is too.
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
