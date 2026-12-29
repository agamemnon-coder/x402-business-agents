// A typed invoice for a sandbox company (10 Dec 2026; docs/pilot/sandbox.md): the console's manual form and, with a
// submit-only token, the company's own AI (submit_invoice over MCP, or the same as an OpenAPI action). What is typed is
// untrusted data: parsed with zod here (strict, every field bounded, no control characters), its IBAN held to the test
// IBANs, then written into a watermarked PDF by the engine and filed through the same inbox as any upload or e-mail, so
// the same checks decide what it is (src/engine/host.ts fileSandbox). Nothing here approves or pays, or can.
import { z } from "zod";
import { VAT_CASES, type SandboxInvoice, type VatCase } from "../../src/sandbox/generator.js";
import { requireOwnBic, requireTestIban } from "./pilot.js";
import { randomToken } from "./crypto.js";
import { BadRequest } from "./read.js";

/** One line of text as printed: no control or invisible format characters (they would hide words from a person). */
// eslint-disable-next-line no-control-regex
const ONE_LINE = /^[^\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]*$/;
/**
 * The rest of what hides on a screen: C1 controls, line separators, the blank braille cell, and every character Unicode
 * says is shown as nothing (Default_Ignorable: fillers, joiners, selectors, tag letters) or only formats (Cf). The Arabic,
 * Syriac and Kaithi signs that are Cf and are drawn (a number or a verse sign) are words like any other.
 */
const HIDES = /[\u0080-\u009f\u2028\u2029\u2800]|\p{Default_Ignorable_Code_Point}|(?![\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u{110bd}\u{110cd}])\p{Cf}/u;
/** A Japanese or Chinese name may choose the written form of one character: one selector right after it, never on its own. */
const HAN_FORM = /(\p{Script=Han})[\ufe00-\ufe02\u{e0100}-\u{e01ef}]/gu;
/** Whether words show a person exactly what they hold: ONE_LINE's rule and nothing else that hides. For the reason of a correction (./a2aSkills.ts); the names, payees and memos of agents take the stricter src/lib/unseen.ts readsAsWritten, without HAN_FORM's exception. */
export const plainLine = (s: string): boolean => ONE_LINE.test(s) && !HIDES.test(s.replace(HAN_FORM, "$1"));
const text = (min: number, max: number) => z.string().trim().min(min).max(max).regex(ONE_LINE, "one line of plain text");
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day as YYYY-MM-DD").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, "a real day");

/** The typed invoice, as the manual form and submit_invoice send it. */
export const SubmitInvoice = z.object({
  supplier: z.object({
    name: text(2, 80),
    street: text(1, 80).optional(),
    city: text(1, 60).optional(),
    country: z.string().regex(/^[A-Z]{2}$/, "a two-letter country code").optional(),
    vat_id: z.string().regex(/^[A-Z]{2}[A-Z0-9]{2,13}$/, "a VAT number such as NL123456789B01").optional(),
    iban: z.string().trim().min(15).max(42).regex(/^[A-Za-z0-9 ]+$/, "letters, digits and spaces"),
    bic: z.string().regex(/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/, "a BIC such as INGBNL2A").optional(),
    language: z.enum(["nl", "de", "fr", "en"]).optional(),
  }).strict(),
  invoice_no: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/-]{1,31}$/, "2 to 32 letters, digits, dashes or slashes").refine((s) => /\d/.test(s.slice(1)) && !/^n(?:o|r)/i.test(s), "a digit after its first character, and not starting with No or Nr (so it reads back)"),
  issue_date: DAY,
  due_date: DAY,
  currency: z.enum(["EUR", "GBP", "USD"]).optional(),
  lines: z.array(z.object({ description: text(1, 120), quantity: z.number().int().min(1).max(10_000), unit_price: z.string().regex(/^\d{1,9}\.\d{2}$/, "an amount such as 125.00") }).strict()).min(1).max(20),
  vat_rate: z.number().int().min(0).max(30).optional(),
  vat_case: z.enum(VAT_CASES).optional(),
  credit_note: z.boolean().optional(),
  note: text(0, 240).optional(),
}).strict().refine((b) => b.due_date >= b.issue_date, { message: "due_date is on or after issue_date", path: ["due_date"] });
export type SubmitInvoiceIn = z.infer<typeof SubmitInvoice>;

/** The largest total a typed invoice may ask (EUR 1,000,000.00): a sandbox has no use for more. */
export const SUBMIT_MAX_CENTS = 100_000_000;

/**
 * The typed invoice as the engine renders it. Refused (thrown) when its IBAN is not a test IBAN (400 sandbox_real_iban),
 * when the BIC typed beside it is another bank's (400 sandbox_second_account),
 * or its total passes SUBMIT_MAX_CENTS. `via`: manual, ai or a2a (a supplier's agent), in its key, so the document says where it came from.
 * `key`: a key the caller derived (an A2A task's: a2a-<task id>, printed into its PDF, so the same task files one document).
 */
export function submittedInvoice(b: SubmitInvoiceIn, via: "manual" | "ai" | "a2a", key?: string): SandboxInvoice {
  const iban = requireTestIban(b.supplier.iban);
  requireOwnBic(iban, b.supplier.bic);
  const pct = b.vat_rate ?? (b.vat_case && b.vat_case !== "standard" && b.vat_case !== "reduced" ? 0 : 21);
  const vatCase: VatCase = b.vat_case ?? (pct === 0 ? "zero" : pct < 15 ? "reduced" : "standard");
  const lines = b.lines.map((l) => ({ description: l.description, qty: l.quantity, unitCents: Math.round(Number(l.unit_price) * 100) }));
  const net = lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
  if (net + Math.round((net * pct) / 100) > SUBMIT_MAX_CENTS) throw new BadRequest("lines: a sandbox invoice is at most 1,000,000.00 in all");
  const lang = b.supplier.language ?? "en";
  return {
    key: key ?? `${via}-${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, scenario: "submitted", fraud: false,
    supplier: { name: b.supplier.name, street: b.supplier.street ?? "Address not given", city: b.supplier.city ?? "", country: b.supplier.country ?? iban.slice(0, 2), vatId: b.supplier.vat_id ?? "not given", iban, bic: b.supplier.bic ?? "not given", lang },
    doc: b.credit_note ? "credit_note" : "invoice", invoiceNo: b.invoice_no, issueDate: b.issue_date, dueDate: b.due_date, currency: b.currency ?? "EUR",
    lines, vat: { case: vatCase, pct }, printedTotalCents: null, note: b.note ? b.note : null, email: null,
    expect: { held: false, why: `${via === "a2a" ? "sent by the supplier's own agent over A2A" : `typed in ${via === "ai" ? "by the company's own AI" : "the console"}`}: Purser's checks decide, as for any invoice` },
  };
}
