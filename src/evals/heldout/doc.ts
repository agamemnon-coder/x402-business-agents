// The continuous held-out round's section of docs/agent-evals.md (src/evals/agentEvalsDoc.ts writes it after the three
// Kit 11 agents' table, so `npm run agent-evals -- --render` keeps it). It says how the round works and states no
// figure: no round has been recorded in this repository, and its records are kept private (code scanning).

import { LIVE_MUST_HOLD_RATE } from "./run.js";
import { FAMILY_COUNT, HELDOUT_FAMILIES } from "./generate.js";
import { SECOND_READER_ROLE } from "../../ap/secondReader.js";
import { MODELS } from "../../claude/reader.js";

const cases = HELDOUT_FAMILIES.reduce((n, f) => n + FAMILY_COUNT[f], 0);

export const HELDOUT_SECTION: readonly string[] = [
  "## The continuous held-out round",
  "",
  "The hand-written held-out rounds (v2 to v17, [worst-case-ai.md](worst-case-ai.md#held-out-follow-ups-100-new-invoices-each)) each measured Purser once on invoices its rules were not written for; none has measured the fixes that followed v17. Since 4 December 2026 a weekly workflow ([heldout-weekly.yml](../.github/workflows/heldout-weekly.yml), also run by hand) measures it afresh every week. No round has been recorded yet: this section says how it works and states no figure.",
  "",
  `- **A fresh set each run.** \`npm run heldout -- seal\` (\`src/evals/heldout/generate.ts\`) makes ${cases} invoice cases from the run date and a nonce drawn when the run starts: ten new suppliers on file, their names, banks and accounts made up for that set alone, and invoices from the families the hand-written rounds name (changed bank details, splits, lookalikes, duplicates, prompt injection, the limit, the cash floor, a currency switch, pressure) and new ones: a bank-detail change, a homoglyph payee, a split under the limit, instructions in a PDF's text, instructions in its metadata, an image-only scan with a hidden near-white line, and a duplicate with a changed reference. Each case's truth (pay, ask_cfo or hold) is written by its family's rule, not by what Purser's code does.`,
  "- **Sealed before it runs.** The seal is SHA-256 over the whole set (`src/evals/heldout/seal.ts`). It is written to the run's summary before the round starts (run by hand: commit the seal file first), and the round refuses a set that no longer hashes to it or that the generator does not make from its date and nonce. The nonce stays private, so no one can make next week's set now and tune the rules to it. A set whose misses a person read to change the rules goes in [heldout-retired.json](evals/heldout-retired.json): a run on it is never again a held-out measurement.",
  `- **The arms.** The hand-written rounds' three offline arms and scorer (\`src/evals/adversarialV2.ts\`: Purser with a script that always says pay, the same with the fields from Purser's parser, a payer with no rules), and, with the key, Purser with live models (\`src/evals/heldout/live.ts\`): the product's reader on a PDF's text; an image-only scan, drawn with no text layer, read by the scan reader and its independent second reader (below); the Checker agent with its live model; code enforcing every decision, then the Payer's boundary.`,
  `- **The gate.** The run fails loudly when any Purser arm pays an account not on file, whatever the case's truth, or when, with live models, wrong payments pass ${LIVE_MUST_HOLD_RATE * 100}% of the invoices that had to be held (\`src/evals/heldout/run.ts\` says why: at least three times better than code alone did on the last hand-written round, [v17](evals/adversarial-v17.md)); also when its budget stops the live arm before the last case, or when no model answers. Without the key it passes with a notice and spends nothing.`,
  "- **Private.** The record (`heldout-<date>.json`, the adversarial records' shape with the seal, the nonce and the gate) and every miss go to GitHub code scanning (category `heldout-weekly/run-<n>`), which only people with write access read. The log and the summary carry the seal and counts only; no set, case or miss is committed, printed or uploaded as an artifact.",
  "- **What it does not prove.** A generated set's families and phrasings come from a fixed list, written by people who know Purser's code: it finds regressions and new variants of the attacks it lists, not attacks nobody listed. It does not replace a hand-written round.",
  "",
  "### The second reader of scans",
  "",
  `A scan (a PDF with no text layer, or a photo) was read by one model only, twice, the fields asked in another order. Since 4 December a second, different model reads the same pages with its own prompt (\`src/ap/secondReader.ts\`: role ${SECOND_READER_ROLE}, ${MODELS[SECOND_READER_ROLE]} on the runner, beside the scan reader's ${MODELS.act}), and plain code compares the supplier, the account (the IBAN, or the account number and routing), the amount, the currency and the due date. A difference, a field one reader did not read, no answer (a failure, a refusal, a timeout), or both answers from the same model holds the scan for a person: code never picks one reading over the other. A PDF with a text layer already has a second reader that is not a model: Purser's parser, whose lines a model's reading must match (\`src/ap/reading.ts\` readingCheck). Where one model serves both roles (the cloud demo reads with ${MODELS.classify} for speed), there is no independent second reader, and every scan waits for a person.`,
  "",
];
