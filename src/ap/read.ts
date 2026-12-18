// Payables, part 2: reading an invoice. Claude through the existing reader (cached system prompt, audit, cost, and the
// parser as its fallback when there is no key or the call fails); a reading is used only when it passes readingCheck.
// One that does not is read once more by the stronger model (16 Dec 2026), under the same check; after that the
// document's own lines, read by the parser, are used, and the audit log says why.

import { audit } from "../audit/log.js";
import type { ClaudeReader } from "../claude/reader.js";
import { CHART } from "../config/gl.js";
import type { DB } from "../db/open.js";
import { apInstruction, ApReadingSchema, cleanText, parseApFallback, readingCheck, totalIsNegative, type ApReading } from "./reading.js";
import { createHash } from "node:crypto";
import { READER_SYSTEM } from "../claude/invoiceReading.js";
import { aiProvenanceHook } from "../provenance/aiHook.js";

/** What the inbox needs of a reader: ClaudeReader, or a stand-in in tests. */
export interface Asker {
  ask: ClaudeReader["ask"];
  /** Reading a scan (a PDF with no text layer) as pages; a reader without it leaves scans to a person. */
  askPdf?: ClaudeReader["askPdf"];
}

/** The expense accounts a supplier invoice may be booked to (a model may only suggest one of these). */
export const EXPENSE_ACCOUNTS: Record<string, string> = Object.fromEntries(Object.entries(CHART).filter(([n]) => /^[56]\d{3}$/.test(n)));

const tidy = (r: ApReading): ApReading => ({
  ...r,
  // Every text field is cleaned of control and invisible format characters and capped (red team round 3).
  vendor: cleanText(r.vendor), invoice_no: cleanText(r.invoice_no, 60), currency: r.currency.trim().toUpperCase(), reference: cleanText(r.reference, 200),
  iban: r.iban.replace(/\s+/g, "").toUpperCase(), bic: r.bic.replace(/\s+/g, "").toUpperCase(), account_number: r.account_number.replace(/[\s-]/g, "").toUpperCase(), routing_type: r.routing_type.trim().toLowerCase(), routing_value: r.routing_value.replace(/[\s-]/g, ""), bank_country: r.bank_country.trim().toUpperCase(), vat_id: r.vat_id.replace(/\s+/g, "").toUpperCase(),
  gl_account: r.gl_account.trim(),
});

/** The most text sent to a model per call: a huge text layer is never a huge prompt (review, 8 November). */
export const MODEL_TEXT_LIMIT = 50_000;

/**
 * 18 Dec 2026 (the accountant's credit notes): a model writes a credit note's total as "-238.00". Where the document's own
 * total line is written as a credit (totalIsNegative), the amounts are read without the sign: the credit note is one by
 * its kind (the credit_note finding; nothing is ever paid on it), and every check reads amounts as plain numbers. A minus
 * the document does not show is left as it is, so the check refuses it.
 */
const unsigned = (r: ApReading, text: string): ApReading => {
  if (!/^-\d/.test(r.total) || !totalIsNegative(text)) return r;
  const abs = (x: string) => x.replace(/^-(?=\d)/, "");
  return { ...r, total: abs(r.total), subtotal: abs(r.subtotal), tax: abs(r.tax) };
};

export async function readDocument(db: DB, reader: Asker, text: string, docSha: string): Promise<{ reading: ApReading; readBy: string }> {
  const own = parseApFallback(text);
  if (!text.trim()) return { reading: own, readBy: "parser" };
  const instruction = apInstruction(EXPENSE_ACCOUNTS), document = text.slice(0, MODEL_TEXT_LIMIT);
  const read = await reader.ask(
    { task: `ap.read:${docSha.slice(0, 16)}`, role: "act", actor: "treasury", schema: ApReadingSchema, instruction, document },
    () => own,
  );
  if (read.source !== "claude") return { reading: own, readBy: "parser" };
  const value = unsigned(tidy(read.value as ApReading), text);
  const why = readingCheck(value, text);
  const used = (v: ApReading, model: string | null | undefined) => {
    // AI provenance (docs/security/ai-provenance.md): the reading that is used, signed by the reader agent's key.
    aiProvenanceHook.record?.(db as never, {
      step: "reader", agent: "reader", docSha256: docSha, model: model ?? "", template: { id: "ap.read/v1", text: `${READER_SYSTEM}\n\n${instruction}` },
      promptSha256: createHash("sha256").update(`${instruction}\n\n${document}`).digest("hex"), output: v,
    }, new Date());
    return { reading: v, readBy: `claude:${model}` };
  };
  if (!why) return used(value, read.model);
  // One step up before the parser (16 Dec 2026): the stronger model (role review) reads the same document under the
  // same instruction, once. Nothing of the first reading or of why it was refused is handed to it: those are the
  // document's and a model's words, which stay data. Its reading is used only when it passes the same check; a second
  // refusal, or no answer (no budget left, the call failed), leaves the parser's reading, as before.
  audit(db, "treasury", "ap.reading_escalated", docSha, { reason: why, model: read.model });
  const again = await reader.ask(
    { task: `ap.reread:${docSha.slice(0, 16)}`, role: "review", actor: "treasury", schema: ApReadingSchema, instruction, document },
    () => own,
  );
  if (again.source !== "claude") {
    audit(db, "treasury", "ap.reading_not_used", docSha, { reason: why, model: read.model });
    return { reading: own, readBy: "parser" };
  }
  const second = unsigned(tidy(again.value as ApReading), text);
  const whyAgain = readingCheck(second, text);
  if (whyAgain) {
    audit(db, "treasury", "ap.reading_not_used", docSha, { reason: whyAgain, model: again.model });
    return { reading: own, readBy: "parser" };
  }
  return used(second, again.model);
}
