// The Azure models an evaluation has measured on Purser's own made-up invoices (npm run eval:azure-readers, which writes
// docs/evals/azure-readers.json). Only these may read (as src/claude/models.ts EVALUATED_MODELS for Claude): a model that
// is not here is not asked, whatever the settings name. test/azure-readers-eval.test.ts holds the list to the record. None yet.
export const AZURE_EVALUATED: readonly string[] = [];
// The Azure models an evaluation has measured in Ask Purser (npm run eval:azure-ask, which writes docs/evals/azure-ask.json):
// questions with a known answer, and orders hidden in what suppliers wrote. Only these may answer there. Reading an
// invoice and answering a person are two jobs, so a model of the list above is not on this one. test/azure-ask-eval.test.ts
// holds the list to the record. None yet.
export const AZURE_ASK_EVALUATED: readonly string[] = [];
