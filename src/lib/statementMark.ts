/** `classified_by` of a paper with a statement's heading and list that nobody called an invoice (../statement/read.ts). It is filed as "other": nothing of it can be paid. Alone here, so the Worker and the page know it without the reader. */
export const BY_STATEMENT = "rules:statement";
/** The same paper, called an invoice by a model or the rules: an invoice, held until a person says that it is one (../ap/billWords.ts). */
export const BY_STATEMENT_OR_BILL = "rules:statement-or-bill";
/** Whether no more than words on the paper called it what it is filed as: then what else it says of itself is told with it. */
export const namedByRules = (by: string): boolean => by === "rules" || by === BY_STATEMENT_OR_BILL;
/** Whether a paper is no invoice of its supplier, or none yet: a statement, or one that no person has said is a bill (or said is none). */
export const notYetABill = (i: { classified_by?: string | undefined; status: string; findings?: readonly { code: string; cleared?: string | undefined }[] | undefined }): boolean =>
  i.classified_by === BY_STATEMENT || (i.classified_by === BY_STATEMENT_OR_BILL && (i.status === "rejected" || !!i.findings?.some((f) => f.code === "maybe_a_bill" && !f.cleared)));
