/** `classified_by` of a paper with a statement's heading and list that nobody called an invoice (../statement/read.ts). It is filed as "other": nothing of it can be paid. Alone here, so the Worker and the page know it without the reader. */
export const BY_STATEMENT = "rules:statement";
/** The same paper, called an invoice by a model or the rules: an invoice, held until a person says that it is one (../ap/billWords.ts). */
export const BY_STATEMENT_OR_BILL = "rules:statement-or-bill";
/** Whether a paper is no invoice of its supplier, or none yet: a statement, or one that waits for a person to say what it is. */
export const notYetABill = (i: { classified_by?: unknown; status?: unknown }): boolean => i.classified_by === BY_STATEMENT || (i.classified_by === BY_STATEMENT_OR_BILL && (i.status === "needs_review" || i.status === "rejected"));
