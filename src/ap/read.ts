// Payables, part 2: reading an invoice. Claude through the existing reader (cached system prompt, audit, cost, and the
// parser as its fallback when there is no key or the call fails); a reading is used only when it passes readingCheck.
// One that does not is read once more by the stronger model (16 Dec 2026), under the same check; after that the
// document's own lines, read by the parser, are used, the invoice waits for a person, and the audit log says why.

import { audit } from "../audit/log.js";
import type { ClaudeReader, Read } from "../claude/reader.js";
import { readerName } from "../lib/readBy.js";
import { CHART } from "../config/gl.js";
import type { DB } from "../db/open.js";
import { apInstruction, ApReadingSchema, cleanText, parseApFallback, readingCheck, totalIsNegative, type ApReading } from "./reading.js";
import { createHash } from "node:crypto";
import { READER_SYSTEM } from "../claude/invoiceReading.js";
import { aiProvenanceHook } from "../provenance/aiHook.js";
import type { Finding } from "./checkerCore.js";
import type { ClosePicture, CloseUp } from "./closeUp.js";

/** What the inbox needs of a reader: ClaudeReader, or a stand-in in tests. */
export interface Asker {
  ask: ClaudeReader["ask"];
  /** Whose AI it is, in the words a person reads when it does not answer; Claude where it does not say. */
  name?: string;
  /** Reading a scan (a PDF with no text layer) as pages; a reader without it leaves scans to a person. */
  askPdf?: ClaudeReader["askPdf"];
  /** The third look at a scan, on cut-out lines (./closeUp.ts). A reader that has it holds every scan it could not look at so. */
  closeUp?: (a: { task: string; pictures: readonly ClosePicture[] }) => Promise<Read<CloseUp | null>>;
  /** Why a reader without askPdf reads no scans, in the words the invoice carries. */
  noScans?: string;
  /** It reads what comes in as an invoice, and nothing else is asked of it: the note about a held one is code's (./review.ts). */
  onlyReads?: true;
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

/**
 * 21 Dec 2026 (AI availability, src/lib/aiChain.ts): why an invoice the parser read in place of Claude is held for a
 * person. With a key, Claude was asked and gave no usable reading: it could not be reached on any configured route
 * (unavailable), declined the document (refused), or answered with no reading, the wrong shape or another model than
 * the one asked (malformed). The parser's reading is weaker than the one asked for, so it is filed for a person: nothing
 * is proposed or paid on it until someone has looked (a "review" finding: src/ap/checkerCore.ts statusOf). Without a key,
 * with the company's Claude switched off, or over a budget or cap, the parser reads and code's checks decide, as before.
 */
export type AiHold = "unavailable" | "refused" | "malformed" | "unmatched";
export const AI_HOLD_CODE = { unavailable: "ai_unavailable", refused: "ai_reading_refused", malformed: "ai_reading_refused", unmatched: "ai_reading_refused" } as const;
/**
 * 24 Dec 2026, `unmatched`: two models read the document and code refused both readings, because they do not match its own
 * lines. Either the parser or the document is odd there, so the parser's reading alone is not enough: `fields` names where
 * the second reading differs, never a value (it is a model's and the document's words).
 */
export function aiHoldFinding(why: AiHold, fields: readonly string[] = [], name = "Claude"): Finding {
  if (why === "unmatched") return { code: AI_HOLD_CODE.unmatched, level: "review", detail: `AI reading not used, held for review: Purser's AI read this invoice twice and both readings ${fields.length ? `differ from the document's own lines (${fields.join(", ")})` : "could not be checked against the document's own lines"}; Purser's parser read the invoice, and a person checks it before anything is proposed or paid` };
  return why === "unavailable"
    ? { code: AI_HOLD_CODE.unavailable, level: "review", detail: `AI unavailable, held for review: ${name} could not be reached on any configured route (down, slow or rate-limited); Purser's parser read the invoice, and a person checks it before anything is proposed or paid` }
    : { code: AI_HOLD_CODE[why], level: "review", detail: `AI reading not used, held for review: the model ${why === "refused" ? "declined to read this document" : "gave no reading that fits, or another model answered"}; Purser's parser read the invoice, and a person checks it before anything is proposed or paid` };
}

/** The fields code compares a reading on, as a person reads them. */
const FIELD_WORDS = { vendor: "supplier", invoice_no: "invoice number", issue_date: "invoice date", due_date: "due date", currency: "currency", subtotal: "amount before VAT", tax: "VAT", total: "total", iban: "IBAN", account_number: "account number", routing_value: "bank code" } as const;
const plain = (s: string) => s.replace(/\s+/g, "").toUpperCase();
/** Where a refused reading differs from the parser's, in words; a field the parser did not read is not compared. */
const fieldsOff = (r: ApReading, own: ApReading): string[] =>
  (Object.keys(FIELD_WORDS) as (keyof typeof FIELD_WORDS)[]).filter((k) => own[k] && plain(own[k]) !== plain(r[k] ?? "")).map((k) => FIELD_WORDS[k]);

export async function readDocument(db: DB, reader: Asker, text: string, docSha: string): Promise<{ reading: ApReading; readBy: string; aiHold?: AiHold; aiHoldFields?: string[] }> {
  const own = parseApFallback(text);
  if (!text.trim()) return { reading: own, readBy: "parser" };
  const instruction = apInstruction(EXPENSE_ACCOUNTS), document = text.slice(0, MODEL_TEXT_LIMIT);
  const read = await reader.ask(
    { task: `ap.read:${docSha.slice(0, 16)}`, role: "act", actor: "treasury", schema: ApReadingSchema, instruction, document, accounts: "keep" },
    () => own,
  );
  if (read.source === "fallback") {
    if (read.held) audit(db, "treasury", "ap.ai_hold", docSha, { reason: read.held, step: "read" });
    return { reading: own, readBy: "parser", ...(read.held ? { aiHold: read.held } : {}) };
  }
  const value = unsigned(tidy(read.value as ApReading), text);
  const why = readingCheck(value, text);
  const used = (v: ApReading, { source, model }: Pick<Read<unknown>, "source" | "model">) => {
    // AI provenance (docs/security/ai-provenance.md): the reading that is used, signed by the reader agent's key.
    aiProvenanceHook.record?.(db as never, {
      step: "reader", agent: "reader", docSha256: docSha, model: model ?? "", template: { id: "ap.read/v1", text: `${READER_SYSTEM}\n\n${instruction}` },
      promptSha256: createHash("sha256").update(`${instruction}\n\n${document}`).digest("hex"), output: v,
    }, new Date());
    return { reading: v, readBy: readerName(source, model) };
  };
  if (!why) return used(value, read);
  // One step up before the parser (16 Dec 2026): the stronger model (role review) reads the same document under the
  // same instruction, once. Nothing of the first reading or of why it was refused is handed to it: those are the
  // document's and a model's words, which stay data. Its reading is used only when it passes the same check; a second
  // refusal, or no answer (no budget left, the call failed), leaves the parser's reading, as before.
  audit(db, "treasury", "ap.reading_escalated", docSha, { reason: why, model: read.model });
  const again = await reader.ask(
    { task: `ap.reread:${docSha.slice(0, 16)}`, role: "review", actor: "treasury", schema: ApReadingSchema, instruction, document, accounts: "keep" },
    () => own,
  );
  if (again.source === "fallback") {
    audit(db, "treasury", "ap.reading_not_used", docSha, { reason: why, model: read.model });
    // The step up was asked and gave nothing usable (down, declined, the wrong shape): the parser stands in for a
    // stronger reading than its own, so the invoice is held, as when the first reading gave nothing (AiHold above).
    if (again.held) audit(db, "treasury", "ap.ai_hold", docSha, { reason: again.held, step: "reread" });
    return { reading: own, readBy: "parser", ...(again.held ? { aiHold: again.held } : {}) };
  }
  const second = unsigned(tidy(again.value as ApReading), text);
  const whyAgain = readingCheck(second, text);
  if (whyAgain) {
    audit(db, "treasury", "ap.reading_not_used", docSha, { reason: whyAgain, model: again.model });
    audit(db, "treasury", "ap.ai_hold", docSha, { reason: "unmatched", step: "reread" });
    return { reading: own, readBy: "parser", aiHold: "unmatched", aiHoldFields: fieldsOff(second, own) };
  }
  return used(second, again);
}
