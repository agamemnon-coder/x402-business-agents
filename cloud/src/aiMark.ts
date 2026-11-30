// Marking AI-generated text for machines (30 Nov, compliance review item 8). The EU AI Act's Art. 50(2) asks the
// provider of a system that generates synthetic text to mark its output, in a machine-readable format, as artificially
// generated. Purser's generated text: Ask Purser's answers (./ask/routes.ts, ./ask/page.ts) and the model's review
// notes on irregular invoices (src/ap/review.ts, `review_by` the model's name, "code" when the code wrote it). Three
// marks, one per surface: a response header, a JSON field, an HTML attribute. People are told by the visible labels
// ("Answered by Claude ..."); these marks are for programs that read the output.

/** The response header on Ask Purser's answer: "true" when a model writes the text of the answer. */
export const AI_GENERATED_HEADER = "x-ai-generated";
/** The JSON field on Ask Purser's meta and done events, and on a review note in a card. */
export const AI_GENERATED_FIELD = "ai_generated";
/** The HTML attribute on the element that holds AI-generated text on a page. */
export const AI_GENERATED_ATTR = "data-ai-generated";

/** Whether a review note was written by a model: its author is a model's name, not Purser's code (src/ap/review.ts). */
export const reviewIsAi = (reviewBy: unknown): boolean => typeof reviewBy === "string" && reviewBy !== "" && reviewBy !== "code";
