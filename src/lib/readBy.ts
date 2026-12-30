// Who read an invoice, from what its row says (ap_invoices.read_by), in one place (29 Dec 2026). Several checks are made
// only on a model's reading: its payment reference goes to the bank only where the document prints it (src/ap/pay.ts), its
// date is not taken for the document's own (src/ap/checks.ts), the approval screens say that AI read it (./aiMark.ts).
// Each asked whether the name starts with "claude", so a reading by another model would have passed for code's own and
// skipped them. Asked the other way round here: the readers that are no model are a closed list, and every other name,
// also one nobody has seen before, an old one or an empty one, is a model's. Pure, no import: the pages carry it too.

/**
 * The readers that are no model: Purser's parser, a structured e-invoice (src/ap/structured.ts StructuredFormat, held to
 * this list by test/read-by-model.test.ts), a person who typed it (src/ap/correct.ts), nobody, and Purser's own code for
 * the test payable of a recorded run (src/e2e/moneyLoopLive.ts).
 */
export const NOT_A_MODEL: readonly string[] = ["parser", "peppol-ubl", "ksef-fa2", "person", "none", "code"];

/** Whether a model read it. Fail closed: a reader that is not known to be none is one. */
export const readByModel = (readBy: string): boolean => !NOT_A_MODEL.includes(readBy);

/** Whether a model read it from a scan's pages ("<maker>-scan:<model>"), not from a document's own text. */
export const readFromScan = (readBy: string): boolean => /^[^:]*-scan(?::|$)/.test(readBy);
/** The same in SQL, on the column of that name. */
export const READ_FROM_SCAN_SQL = "read_by LIKE '%-scan:%'";
/** The name a model's reading is filed under: whose it is, whether from a scan's pages, and the model. */
export const readerName = (source: string, model: string | null | undefined, scan = false): string => `${source}${scan ? "-scan" : ""}:${model}`;
/** The model in such a name, or in a note's author (ap_invoices.review_by): what stands after the first colon. */
export const modelIn = (by: string): string => by.slice(by.indexOf(":") + 1);
/** Whose AI it is, in words for a person. "own": a model on their own computer (scripts/local/ai/), whose name stands beside it. */
export const aiName = (by: string): string => (by.startsWith("claude") ? "Claude" : by.startsWith("azure") ? "Azure OpenAI" : by.startsWith("own") ? "AI" : "an AI model");
