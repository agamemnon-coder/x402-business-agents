// What a person may type when they correct an invoice (src/ap/correct.ts). Apart from the engine's code, so Purser Cloud's
// route reads the body with the same schema and the Worker's bundle holds no engine (test/cloud-engine.test.ts).
import { z } from "zod";

/** A field left out stays as it was read. Anything else is refused. */
export const CorrectionSchema = z.object({
  vendor: z.string().max(200), invoice_no: z.string().max(80), issue_date: z.string().max(10), due_date: z.string().max(10), currency: z.string().max(8),
  subtotal: z.string().max(40), tax: z.string().max(40), total: z.string().max(40), iban: z.string().max(60), bic: z.string().max(20), reference: z.string().max(140),
  /** Only that it is a credit note: a credit note never becomes an invoice by a correction. */
  credit_note: z.literal(true), credits_invoice_no: z.string().max(80),
}).partial().strict();
export type CorrectionFields = z.infer<typeof CorrectionSchema>;

/**
 * Why code never approves this payment by itself, read from its terms: a person corrected the invoice it pays
 * (document_corrected). Null: nobody did. Asked where code approves without a person, whichever agent, mandate or batch
 * brought the payment there, and again before it is paid (src/policy/approvals.ts, src/policy/signedApproval.ts).
 */
export const correctedStop = (terms: unknown): string | null =>
  (terms as { document_corrected?: unknown } | null)?.document_corrected === undefined ? null : "a person corrected this invoice, so the CFO signs it";
