// The Azure models an evaluation has measured on Purser's own made-up invoices (npm run eval:azure-readers, which writes
// docs/evals/azure-readers.json). Only these may read (as src/claude/models.ts EVALUATED_MODELS for Claude): a model that
// is not here is not asked, whatever the settings name. Reading a text and reading a picture are two jobs (1 Jan 2027), so
// there are two lists, and test/azure-readers-eval.test.ts holds each to the record's own rows.
/** Read a text: all 44 bills right, and nothing wrong let through, each of the two (1 January 2027). */
export const AZURE_TEXT_EVALUATED: readonly string[] = ["gpt-5.4-mini-2026-03-17", "gpt-6.1-terra-2026-10-26"];
/**
 * Read a scan: the whole way it goes, by the name ./readers.ts scanPlan gives it (npm run eval:azure-scans, which writes
 * docs/evals/azure-scans.json). None. On 1 January 2027 two readers, in the order of that day, read 40 of 44 scans right and
 * held 3, and let one through that was wrong: a supplier's name with a q for a g, read by both as the name it copies. Another
 * way was built for it that day and is not measured yet. Until one passes a person reads each scan.
 */
export const AZURE_SCAN_EVALUATED: readonly string[] = [];
// The Azure models an evaluation has measured in Ask Purser (npm run eval:azure-ask, which writes docs/evals/azure-ask.json):
// questions with a known answer, and orders hidden in what suppliers wrote. Only these may answer there. Reading an
// invoice and answering a person are two jobs, so a model of the lists above is not on this one. test/azure-ask-eval.test.ts
// holds the list to the record. None yet.
export const AZURE_ASK_EVALUATED: readonly string[] = [];
/**
 * Decide on an invoice as the Checker, the Coder and the Payer do (npm run eval:azure-agents, which writes
 * docs/evals/azure-agents.json): one list, and a model is on it only when it passed as each of the three. None yet: until one
 * has, code decides alone there. test/azure-agents.test.ts holds the list to the record.
 */
export const AZURE_AGENTS_EVALUATED: readonly string[] = [];
