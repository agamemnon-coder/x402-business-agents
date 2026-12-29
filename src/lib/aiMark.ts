// Marking AI-generated text for machines (EU AI Act Art. 50(2)): the provider of a system that generates synthetic text
// marks its output, in a machine-readable format, as artificially generated. Three marks, one per surface: a response
// header, a JSON field, an HTML attribute ("true" when a model wrote the text, "false" when Purser's code did). Used by
// Ask Purser (cloud/src/aiMark.ts re-exports these, 30 Nov), and since v1.7.0 by the approval page (src/approve/
// client.ts, the review and the agent's advice; the relay's /api/approvals header) and the payables page (src/servers/
// payables.ts and payablesPage.ts, the review note). People are told by the visible labels; these marks are for
// programs that read the output. Browser-safe: the approval page's bundle imports it.

import { readByModel } from "./readBy.js";

/** The response header: "true" when a model wrote text in the answer, "false" when none did. */
export const AI_GENERATED_HEADER = "x-ai-generated";
/** The JSON field beside AI-written text (Ask Purser's events, a review note, an approval's review). */
export const AI_GENERATED_FIELD = "ai_generated";
/** The HTML attribute on the element that holds AI-generated text on a page. */
export const AI_GENERATED_ATTR = "data-ai-generated";

/** Whether an invoice's details were read by a model (./readBy.ts), not by Purser's parser, a structured e-invoice or a person. No reader on record: nothing to mark. */
export const readIsAi = (readBy: unknown): boolean => typeof readBy === "string" && readBy !== "" && readByModel(readBy);

/** Whether a review note was written by a model: its author is a model's name, not Purser's code (src/ap/review.ts). */
export const reviewIsAi = (reviewBy: unknown): boolean => typeof reviewBy === "string" && reviewBy !== "" && reviewBy !== "code";
