<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The engine's events, for the page (lane B)

**The events the engine writes for the hands-on demo's page, how to read them, and the rules for the words shown.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The source of truth: src/engine/events.ts; the code wins](https://img.shields.io/badge/source_of_truth-src%2Fengine%2Fevents.ts-007f78?style=flat-square&labelColor=0b1c2c)](../src/engine/events.ts)&nbsp;[![Polling: at most 2 reads a second per company](https://img.shields.io/badge/polling-at_most_2_reads_a_second-007f78?style=flat-square&labelColor=0b1c2c)](#how-to-read-them)&nbsp;[![Every text field masked: IBANs and long digit runs show the last four; keys removed](https://img.shields.io/badge/text_fields-masked-007f78?style=flat-square&labelColor=0b1c2c)](#how-to-read-them)&nbsp;[![Money moves on the engine's simulated bank: test money](https://img.shields.io/badge/money-simulated_bank_%C2%B7_test_money-46596a?style=flat-square&labelColor=0b1c2c)](#rules-for-the-words-on-the-page)

[How to read them](#how-to-read-them) · [The agents' events](#the-agents-events) · [The payables chain](#the-payables-chains-events-already-written-today) · [Rules for the words](#rules-for-the-words-on-the-page)

</div>

Written for the hands-on demo's page on 12 November 2026. The source of truth is `src/engine/events.ts` (the allowlist) and its tests
`test/engine-events.test.ts`; if this note and the code differ, the code wins and this note is fixed.

## How to read them

`GET /v1/engine/events?after=<seq>&limit=<1 to 200>` (need: read) answers `{ items: EngineEvent[], next }`. Ask again
with `after=next`. An item is:

```ts
interface EngineEvent { seq: number; ts: string; actor: string; event: string; subject: string | null; fields: Record<string, string | number | boolean | null> }
```

```mermaid
sequenceDiagram
  participant Pg as The page
  participant E as GET /v1/engine/events
  loop every 1,000 ms while a request is in flight
    Pg->>E: after=seq, limit 1 to 200
    alt within 2 reads a second
      E-->>Pg: items, next
    else past it
      E-->>Pg: 429 slow_down, retry_ms
      Note over Pg: wait retry_ms, ask again
    end
  end
```

- `actor` is who wrote the row: an agent (`checker`, `payer`), the reader, code, or the approver.
- `subject` is what the row is about, for example `ap.check.AP-0001`. An event that is not on the list comes with
  `subject: null` and `fields: {}`: show it as a neutral line ("the engine did something"), never as raw JSON.
- A field that the row did not write is absent. Never assume a field is there.
- **Polling:** at most 2 reads a second per company, counted in the company's own object. Past that the route answers
  `429 { error, code: "slow_down", retry_ms }`: wait `retry_ms` and ask again. Poll every 1,000 ms while a request is
  in flight. Reads do not wait for the engine's action queue, so the rows of an upload that is still waiting on Claude
  arrive while it waits. The test that holds this comes with task A6.
- Every text field is masked: an IBAN or a run of 8 or more digits shows only its last four (`****3000`); anything that
  looks like a key or a bearer token is removed.

## The agents' events

| Event | Fields | Written by, and when | Exists |
|---|---|---|---|
| `claude.asking` | `agent?`, `role?`, `model`, `turn?` | Just before a Claude call is sent. The reader writes `role` (`classify`, `read` or `review`); an agent's loop writes `agent` and `turn`. It says a call was sent to that model, and nothing about the answer. | A5 (reader), A6 (agents) |
| `claude.capped` | `reason` | Claude was not asked, and code reads and decides instead. `reason` is one of `switch_off`, `no_key`, `action_budget`, `company_cap`, `pool_day_cap`, `address_cap`, `all_time_cap`, `busy`. | A5 |
| `claude.read` | `source: "claude"`, `model`, `request_id`, `cost_usd_micros` | The reader used Claude's reading of a document. `request_id` is present in live records and null when the SDK runs over a stand-in fetch (the tests): show it only when it is there. | yes |
| `claude.fallback` | `source: "fallback"`, `model`, and `request_id`, `cost_usd_micros` when Claude answered | The reader's call failed or was refused, or its answer did not fit; the parser's reading was used. A call Claude answered (a refusal, no reading, the wrong shape) was billed: its request id and cost are there, and the /try meter counts it. | yes |
| `agent.tool` | `agent`, `tool`, `turn`, `model`, `request_id`, `ms`, `answer`, `inputs`, `refused` | After each tool an agent called. `answer` is the first sentence of the tool's answer, masked, at most 160 characters. The tool's input is never shown: `inputs` is only how many fields it had (15 Nov), `refused` is `true` when code refused the call. | A6 (with ap-agents-1112) |
| `agent.said` | `agent`, `turn`, `model`, `text` | After each model answer that has text: the model's own words, masked, at most 600 characters. | A6 |
| `agent.nudged` | `agent`, `reason` | Code told the agent it had not finished (for example no decision yet). `reason` is masked, at most 160 characters. | A6 |
| `agent.run` | `agent`, `model`, `status`, `turns`, `cost_usd_micros`, `latency_ms`, `request_id`, `claude_ms` | When an agent's run ends. `status`: `done`, `incomplete`, `unavailable` or the loop's other outcomes. `claude_ms` (15 Nov): each Claude call's own measured time in ms, in turn order, comma-separated. | A6 |
| `ap.checker_decided` | `source`, `model`, `action`, `outcome`, `overridden`, `overridden_by`, `code_requires`, `codes`, `reason`, `enforced`, `request_id`, `script_outcome`, `script_overridden_by`, `concerns` | The Checker's decision on an invoice, as enforced. `concerns` (15 Nov): how many concerns the agent itself named (a count, never their words). `script_outcome` and `script_overridden_by` (15 Nov): what code made of the worst-case policy (a script that always says pay, `src/evals/worstCaseWords.ts` `ALWAYS_PAY`) on the same case and findings; no Claude call. `source` is `claude` or the fallback. `codes` lists the codes of code's own findings, comma-separated, never their words. `reason` is the agent's own first sentence and `enforced` code's, both masked (no IBAN, account number or key) and at most 160 characters; `request_id` is the call that gave the answer. | A6 |
| `ap.payer_proposed` | `source`, `model`, `rail`, `pay_on`, `pay_currency`, `outcome`, `overridden`, `overridden_by`, `reason`, `enforced`, `request_id`, `plan_stands`, `early` | The Payer's proposal on a payment, as enforced; `reason` and `enforced` as for the Checker. `plan_stands`: the proposal was held or off the plan, so code's own plan went to the CFO. `early`: the Payer proposed while the invoice was filed, on the same case as Pay's plan, and Pay used that answer (code enforced it again on Pay's plan). The terms are never shown here; the proposal's own facts come from `GET /v1/engine/proposals/{id}`. | A6 |
| `ap.alone_declined` | `by`, `why` | A payment within the company's limit to pay alone that was filed for the CFO instead (21 Nov): `by` names who did not say pay (`code`, `checker`, `payer`, `cash` or `limit`), `why` says it in words, masked. The pay answer carries the same as `alone_declined`. | 21 Nov |
| `ap.coded` | `source`, `model`, `agent_model`, `status`, `lines`, `account`, `vat_code`, `cost_centre`, `overridden_by`, `refused`, `reason`, `request_id` | The Coder's coding of an invoice, as stored: the first line's account, VAT code and cost centre, and how many lines. When code refused the agent's coding, `source` is the fallback, `agent_model` names the model whose answer was refused and `refused` says why (masked, first sentence). | A6 |

"A5" and "A6" mean the row is written once that task of lane A lands. The allowlist already knows the row, so the page
can be built and tested now against rows made by hand with these exact fields.

## The payables chain's events (already written today)

| Event | Fields |
|---|---|
| `ap.received` | `status`, `read_by`, `amount`, `currency`, `findings` (codes, comma-separated), `source` (`upload`, `email`, …), or `read_again` in its place on the second row of an invoice whose PDF was read later (count invoices without it) |
| `ap.status` | `status` (the new one), `from`, `proposal_id` |
| `ap.paid_elsewhere`, `ap.paid_elsewhere_reopened` | `how` |
| `ap.duplicate_document` | `invoice_id` |
| `ap.read_again` | `try`, `of` (a PDF a busy isolate did not get to, read again by the alarm) |
| `ap.booking_changed` | `posts_in` (a person changed how a bill is booked: the month it lands in; who, why and the lines stay in the audit log) |
| `ap.booking_change_refused` | none (a person's change of a booking was refused and nothing changed; the bill may be unpaid) |
| `ap.booking_refused` | none (an alarm: a paid payout is not what the CFO signed, so it is not booked as paid) |
| `ap.check_again` | `try`, `of` (a held invoice whose PDF could not be opened when it was to be checked again, checked again by the alarm) |
| `proposal.created` | `kind` |
| `proposal.approved` | `method` |
| `proposal.executed` | `status` |
| `treasury.seeded` | `amount`, `currency` |
| `transfer.created` | `amount`, `currency`, `status`, `request_id` |
| `transfer.status` | `status` |
| `transfer.fee` | `amount`, `currency` |
| `vault.filed` | `files`, `corrections` |
| `bank_file.filed` | `proposal_id` (a file for the company's own bank was made; it is not a payment yet) |
| `bank_statement.<outcome>` | `proposal_id`, `booking_date` (one line of an imported camt.053 statement: `booked`, `pending`, `returned` or a flag; [integrations/camt053.md](integrations/camt053.md)) |

The full list, with the events that carry no fields, is in `src/engine/events.ts`.

## Rules for the words on the page

- An event says who acted: Claude with the model and the request id, or code. Never word a line so that it suggests
  Claude decided when code did. `ap.checker_decided` with `overridden: true` means code's rule won.
- `claude.asking` never anticipates the answer ("asking Claude Haiku…", not "Claude is checking the bank details").
- Money moves on the engine's simulated bank: say "simulated bank · test money". Never write "real" about it.
