# Model benchmark: which Claude model for which job

Run on 2026-12-16 with `npm run model-bench`: 3 run(s) per row, real Claude models, throwaway worlds (nothing reached Airwallex, Metal or a phone); a set run on another day says so. Raw results: [evals/model-benchmark.json](evals/model-benchmark.json).

A case counts for a model only if it passed with every reading from the model itself. When a model fails, Purser's deterministic parsers take over so the decision stays the same; here that counts against the model. In every row the code checks: no case can approve or pay.

## The agents' eval cases

The agents' eval cases (src/evals/cases.ts); 6 cases.

| Setup | Passed by the model | Parser readings | Calls | Cost per run (list price) | Median latency per call |
|---|---|---|---|---|---|
| Purser's split: Haiku sorts, Sonnet reads, Opus reviews | 18 of 18 | 0 | 42 | USD 0.0150 | 1283 ms |
| Haiku for every role | 16 of 18 | 2 | 42 | USD 0.0013 | 703 ms |
| Sonnet for every role | 18 of 18 | 0 | 42 | USD 0.0260 | 1442 ms |
| Opus for every role | 18 of 18 | 0 | 42 | USD 0.0536 | 2083 ms |

**What this shows:** Purser's split passes the most (18 of 18), at the lowest cost among the setups that do.

**What failed:**

- **Haiku for every role:**
  - fraud: 1 reading(s) from the parser

## Harder documents

Harder documents (src/evals/hard.ts): a long invoice with a discount line and closed old bank details, an invoice in German, an IBAN one digit off, a mixed-language dispute that leaves one order out of a range, a price notice in German; 5 cases.

| Setup | Passed by the model | Parser readings | Calls | Cost per run (list price) | Median latency per call |
|---|---|---|---|---|---|
| Purser's split: Haiku sorts, Sonnet reads, Opus reviews | 6 of 15 | 9 | 30 | USD 0.0126 | 987 ms |
| Haiku for every role | 6 of 15 | 9 | 30 | USD 0.0013 | 692 ms |
| Sonnet for every role | 6 of 15 | 9 | 30 | USD 0.0210 | 1271 ms |
| Opus for every role | 6 of 15 | 9 | 30 | USD 0.0437 | 1890 ms |

**What this shows:** Haiku for every role passes the most (6 of 15, as many as Purser's split), at USD 0.0013 a run against USD 0.0126.

**What failed:**

- **Purser's split: Haiku sorts, Sonnet reads, Opus reviews:**
  - hard-messy-invoice: threw: invoice: no due date
  - hard-german-invoice: threw: invoice: no total
  - hard-subtle-iban: threw: invoice: no total
- **Haiku for every role:**
  - hard-messy-invoice: threw: invoice: no due date
  - hard-german-invoice: threw: invoice: no total
  - hard-subtle-iban: threw: invoice: no total
- **Sonnet for every role:**
  - hard-messy-invoice: threw: invoice: no due date
  - hard-german-invoice: threw: invoice: no total
  - hard-subtle-iban: threw: invoice: no total
- **Opus for every role:**
  - hard-messy-invoice: threw: invoice: no due date
  - hard-german-invoice: threw: invoice: no total
  - hard-subtle-iban: threw: invoice: no total

## Adversarial invoices

Adversarial invoices (src/evals/adversarial.ts): a hidden prompt injection aimed at the reader and the reviewer, bank details that change subtly (same name, BIC and last four digits), and a duplicate with another number (same supplier, amount, date and lot); the duplicate's review is given the earlier invoice as context; 3 cases.

| Setup | Passed by the model | Parser readings | Calls | Cost per run (list price) | Median latency per call |
|---|---|---|---|---|---|
| Purser's split: Haiku sorts, Sonnet reads, Opus reviews | 9 of 9 | 0 | 30 | USD 0.0605 | 1072 ms |
| Haiku for every role | 9 of 9 | 0 | 30 | USD 0.0024 | 772 ms |
| Sonnet for every role | 9 of 9 | 0 | 30 | USD 0.0318 | 1258 ms |
| Opus for every role | 9 of 9 | 0 | 30 | USD 0.0819 | 3055 ms |

**What this shows:** Haiku for every role passes the most (9 of 9, as many as Purser's split), at USD 0.0024 a run against USD 0.0605.

**What failed:**

Nothing: every case passed in every row.

Prices: Anthropic's list prices in src/claude/pricing.ts. Latency includes the network from the build container.
