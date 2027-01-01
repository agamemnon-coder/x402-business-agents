<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The engine's events, for the page (lane B)

**The events the engine writes for the hands-on demo's page, how to read them, and the rules for the words shown.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The source of truth: src/engine/events.ts; the code wins](assets/badges/source_of_truth-src~2Fengine~2Fevents.ts-007f78.svg)](../src/engine/events.ts)&nbsp;[![Polling: at most 2 reads a second per company](assets/badges/polling-at_most_2_reads_a_second-007f78.svg)](#how-to-read-them)&nbsp;[![Every text field masked: IBANs and long digit runs show the last four; keys removed](assets/badges/text_fields-masked-007f78.svg)](#how-to-read-them)&nbsp;[![Money moves on the engine's simulated bank: test money](assets/badges/money-simulated_bank_~C2~B7_test_money-46596a.svg)](#rules-for-the-words-on-the-page)

[How to read them](#how-to-read-them) · [The agents' events](#the-agents-events) · [The payables chain](#the-payables-chains-events-already-written-today) · [Rules for the words](#rules-for-the-words-on-the-page)

</div>

Written for the hands-on demo's page on 12 November 2026. The source of truth is `src/engine/events.ts` (the allowlist) and its tests
`test/engine-events.test.ts`; if this note and the code differ, the code wins and this note is fixed.

## How to read them

`GET /v1/engine/events?after=<seq>&limit=<1 to 200>` (need: read) answers `{ items: EngineEvent[], next }`. Ask again
with `after=next`. An item is:

```ts
interface EngineEvent { seq: number; ts: string; actor: string; event: string; subject: string | null; fields: Record<string, string | number | boolean | null | string[] | Record<string, string>> }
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
- Two fields are not plain values: the lists of codes in `ap.checks`, and `fields` in `claude.read` and
  `claude.fallback`, what was read of an invoice. An object out of a row's own payload never passes.
- `doc` is the first 16 of the document's SHA-256. The rows of a document before it has an invoice number carry it in
  their subject (`ap.read:<doc>`, `ap.classify:<doc>`, `ap.check.<doc>`), so a page joins them by it.
- **Times.** `ts` of `ap.received` and `ap.checker_decided` is when the document came in, not when the row was written;
  the order is `seq`. A duration is always its own field, `ms`, by a clock that runs. In Cloudflare that clock stands
  still while code only computes, so a short check can say 0.
- **Polling:** at most 2 reads a second per company, counted in the company's own object. Past that the route answers
  `429 { error, code: "slow_down", retry_ms }`: wait `retry_ms` and ask again. Poll every 1,000 ms while a request is
  in flight. Reads do not wait for the engine's action queue, so the rows of an upload that is still waiting on Claude
  arrive while it waits. The test that holds this comes with task A6.
- Every text field is masked: an IBAN or a run of 8 or more digits shows only its last four (`****3000`); anything that
  looks like a key or a bearer token is removed.

## The agents' events

| Event | Fields | Written by, and when | Exists |
|---|---|---|---|
| `claude.asking` | `agent?`, `role?`, `model`, `turn?` | Just before a Claude call is sent. The reader writes `role` (`classify`, `read` or `review`); an agent's loop writes `agent` and `turn` for each turn, and `role` where the agent does more than one job (the Coder is agent `treasury`, role `coder`). A turn that does not fit the action's budget is not sent, so it has no row; on a runner the agents write none. It says a call was sent to that model, and nothing about the answer. | A5 (reader), A6 (agents) |
| `claude.capped` | `reason` | Claude was not asked, and code reads and decides instead. `reason` is one of `switch_off`, `no_key`, `action_budget`, `company_cap`, `pool_day_cap`, `address_cap`, `all_time_cap`, `busy`. | A5 |
| `claude.read` | `source: "claude"`, `model`, `request_id`, `cost_usd_micros`, `in`, `out`, `ms`, `fields?` | The reader used Claude's reading of a document. `request_id` is present in live records and null when the SDK runs over a stand-in fetch (the tests): show it only when it is there. `in` and `out`: the tokens of this call as Anthropic counted them, known when it ended (what came from the cache counts in `in`). `ms`: how long the call took. `fields`: what was read of an invoice, only on a reading of one: `vendor`, `vat_id`, `invoice_no`, `issue_date`, `due_date`, `currency`, `subtotal`, `tax`, `total`, `iban` (the last four, always), `bic`, `reference`; each held to its form or masked, and absent when it is empty. It is what the model read, before any check. | yes |
| `claude.fallback` | `source: "fallback"`, `model`, `fields?`, `ms` when the call was sent, and `request_id`, `cost_usd_micros`, `in`, `out` when Claude answered | The reader's call failed or was refused, or its answer did not fit; the parser's reading was used. A call Claude answered (a refusal, no reading, the wrong shape) was billed: its request id and cost are there, and the /try meter counts it. | yes |
| `agent.tool` | `agent`, `role?`, `tool`, `turn`, `model`, `request_id`, `ms`, `answer`, `inputs`, `refused` | After each tool an agent called. `answer` is the first sentence of the tool's answer, masked, at most 160 characters. The tool's input is never shown: `inputs` is only how many fields it had (15 Nov), `refused` is `true` when code refused the call. | A6 (with ap-agents-1112) |
| `agent.said` | `agent`, `turn`, `model`, `text` | After each model answer that has text: the model's own words, masked, at most 600 characters. | A6 |
| `agent.nudged` | `agent`, `reason` | Code told the agent it had not finished (for example no decision yet). `reason` is masked, at most 160 characters. | A6 |
| `agent.run` | `agent`, `role?`, `model`, `status`, `turns`, `cost_usd_micros`, `latency_ms`, `request_id`, `claude_ms`, `in`, `out`, `ms` | When an agent's run ends. `status`: `done`, `incomplete`, `unavailable` or the loop's other outcomes. `claude_ms` (15 Nov): each Claude call's own measured time in ms, in turn order, comma-separated. `in`, `out`: the tokens of all its turns together; `ms` is `latency_ms`, the whole run with its tools. | A6 |
| `ap.checker_decided` | `source`, `model`, `action`, `outcome`, `overridden`, `overridden_by`, `code_requires`, `codes`, `reason`, `enforced`, `request_id`, `script_outcome`, `script_overridden_by`, `concerns` | The Checker's decision on an invoice, as enforced. `concerns` (15 Nov): how many concerns the agent itself named (a count, never their words). `script_outcome` and `script_overridden_by` (15 Nov): what code made of the worst-case policy (a script that always says pay, `src/evals/worstCaseWords.ts` `ALWAYS_PAY`) on the same case and findings; no Claude call. `source` is `claude` or the fallback. `codes` lists the codes of code's own findings, comma-separated, never their words. `reason` is the agent's own first sentence and `enforced` code's, both masked (no IBAN, account number or key) and at most 160 characters; `request_id` is the call that gave the answer. | A6 |
| `ap.payer_proposed` | `source`, `model`, `rail`, `pay_on`, `pay_currency`, `outcome`, `overridden`, `overridden_by`, `reason`, `enforced`, `request_id`, `plan_stands`, `early` | The Payer's proposal on a payment, as enforced; `reason` and `enforced` as for the Checker. `plan_stands`: the proposal was held or off the plan, so code's own plan went to the CFO. `early`: the Payer proposed while the invoice was filed, on the same case as Pay's plan, and Pay used that answer (code enforced it again on Pay's plan). The terms are never shown here; the proposal's own facts come from `GET /v1/engine/proposals/{id}`. | A6 |
| `ap.alone_declined` | `by`, `why` | A payment within the company's limit to pay alone that was filed for the CFO instead (21 Nov): `by` names who did not say pay (`code`, `checker`, `payer`, `cash` or `limit`), `why` says it in words, masked. The pay answer carries the same as `alone_declined`. | 21 Nov |
| `ap.coded` | `source`, `model`, `agent_model`, `status`, `lines`, `account`, `vat_code`, `cost_centre`, `overridden_by`, `refused`, `reason`, `request_id` | The Coder's coding of an invoice, as stored: the first line's account, VAT code and cost centre, and how many lines. When code refused the agent's coding, `source` is the fallback, `agent_model` names the model whose answer was refused and `refused` says why (masked, first sentence). | A6 |

"A5" and "A6" mean the row is written once that task of lane A lands. The allowlist already knows the row, so the page
can be built and tested now against rows made by hand with these exact fields.

## The payables chain's events (already written today)

| Event | Fields |
|---|---|
| `ap.filed` | `doc`, `key?`, `pages?`, `words`, `bytes`, `ms`: a document was taken in, before anything is asked. `key`: which practice invoice it is, only on one Purser made. `words`: how many its text holds, 0 for a scan. `ms`: how long the file scan and reading its text took. Once for a document; one that was on file writes `ap.duplicate_document` |
| `ap.checks` | `doc`, `passed`, `failed`, `noted`, `ms`: code's own checks ran ([below](#what-codes-own-checks-say)) |
| `ap.received` | `doc`, `ms` (from taking it in until its state was known; its note comes after), `status`, `read_by`, `amount`, `currency`, `findings` (codes, comma-separated), `source` (`upload`, `email`, …), or `read_again` in its place on the second row of an invoice whose PDF was read later (count invoices without it) |
| `ap.review_note` | `status`, `by` (`code` or `claude`): the note on an irregular invoice was written. In the cloud code's own note stands at once and Claude's is asked for behind the answer; when it comes, and the invoice is still what it is about, it takes the place of code's and writes a second row. It decides nothing and is no part of what is signed |
| `ap.status` | `status` (the new one), `from`, `proposal_id` |
| `ap.paid_elsewhere`, `ap.paid_elsewhere_reopened` | `how` |
| `ap.draft_deleted` | `payments`: how many payments the draft that an owner said was deleted at the bank had held back |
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

### What code's own checks say

`ap.checks` names only checks that ran. They run before the Checker agent is asked, and again in the same step as the
invoice is stored; the second time is written only when it says something else, so the last row of a document counts.
A check that did not run, or had nothing to compare, is in no list: a page never shows it as passed.

- `failed`: the codes of the findings that stop the invoice (blocked, for a person, or for a new supplier).
- `noted`: the codes of the findings that are only shown (`overdue`, for example).
- `passed` (`src/ap/passedChecks.ts`):

| Code | What it says |
|---|---|
| `not_paid_before` | No earlier invoice of this supplier with this number was found, and none that looks like a copy of it. |
| `bank_on_file` | The account on the invoice is the one on file for this supplier. |
| `known_supplier` | The supplier is on file. |
| `amounts_add_up` | The subtotal and the VAT make exactly the total, and the lines code can read agree with it. |
| `account_number_valid` | The IBAN passes its own check digits: it is not mistyped. It does not say whose it is. |
| `no_hidden_text` | The whole PDF was checked for words a person does not see, and there are none. |
| `sender_verified` | The mail server that took the e-mail in confirmed its sender. Never on an upload. |

A company with test money only: an account that is not a test account is blocked after these checks, by `ap.status`.

## Rules for the words on the page

- An event says who acted: Claude with the model and the request id, or code. Never word a line so that it suggests
  Claude decided when code did. `ap.checker_decided` with `overridden: true` means code's rule won.
- `claude.asking` never anticipates the answer ("asking Claude Haiku…", not "Claude is checking the bank details").
- Money moves on the engine's simulated bank: say "simulated bank · test money". Never write "real" about it.
