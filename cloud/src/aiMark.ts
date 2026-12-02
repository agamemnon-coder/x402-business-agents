// Marking AI-generated text for machines (30 Nov, compliance review item 8). The EU AI Act's Art. 50(2) asks the
// provider of a system that generates synthetic text to mark its output, in a machine-readable format, as artificially
// generated. Purser's generated text: Ask Purser's answers (./ask/routes.ts, ./ask/page.ts) and the model's review
// notes on irregular invoices (src/ap/review.ts, `review_by` the model's name, "code" when the code wrote it). Three
// marks, one per surface: a response header, a JSON field, an HTML attribute. People are told by the visible labels
// ("Answered by Claude ..."); these marks are for programs that read the output.
//
// v1.7.0: the marks live in src/lib/aiMark.ts, which the approval page and the payables page use too; re-exported here.

export { AI_GENERATED_ATTR, AI_GENERATED_FIELD, AI_GENERATED_HEADER, reviewIsAi } from "../../src/lib/aiMark.js";
