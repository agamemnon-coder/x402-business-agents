// The Azure models an evaluation has measured on Purser's own made-up invoices (npm run eval:azure-readers, which writes
// docs/evals/azure-readers.json). Only these may read (as src/claude/models.ts EVALUATED_MODELS for Claude): a model that
// is not here is not asked, whatever the settings name. test/azure-readers-eval.test.ts holds the list to the record. None yet.
export const AZURE_EVALUATED: readonly string[] = [];
