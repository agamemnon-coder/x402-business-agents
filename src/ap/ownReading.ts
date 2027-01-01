// What Purser's own rules read of a bill, held to what is filed of it (2 January 2027). A model's reading is filed when it fits the
// document (./reading.ts readingCheck), and that asks less than paying a bill with nobody looking does: a name that stands somewhere
// on a page, and a label "invoice" that only the model gave. So a bill is paid by itself (../engine/selfPay.ts), or by the runner
// that nobody watches (./autopilot.ts), or by any other caller that does not say a person pressed Pay (./pay.ts `pressed`), only where each
// thing the payment rests on stands in the reading of plain code too: that it is an invoice, whose, its number, its days, its
// currency, its amounts and its account, and what else the checks looked at. Said when it is filed, where the text is; kept with the document as a seal over what was
// filed, so that it speaks for no other reading. Nothing kept is no yes.
import { createHash } from "node:crypto";
import { accountMark, AccountsHeld } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { classifyFallback } from "./classify.js";
import { parseApFallback, type ApReading } from "./reading.js";
import { sameName } from "./secondReader.js";

/** Every field of a reading but the name, compared as people write it, and the expense account, which is a suggestion for the books and pays nothing. The checks a payment passed rest on all of these. */
const EXACT = ["vat_id", "invoice_no", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "iban", "bic", "account_number", "routing_type", "routing_value", "bank_country", "reference"] as const;
const bare = (k: string, s: string | undefined): string => (s ?? "").replace(k === "vat_id" ? /[^\p{L}\p{N}]+/gu : /\s+/g, "").toUpperCase();

/** What of this reading code's own rules do not read the same in this text; also what they read and it leaves out. Pure. */
export function notByCode(r: ApReading, kind: string, text: string): string[] {
  const own = parseApFallback(text), off: string[] = EXACT.filter((k) => bare(k, r[k]) !== bare(k, own[k]));
  if (!own.vendor || !r.vendor || !sameName(own.vendor, r.vendor)) off.unshift("vendor");
  if (kind !== "invoice" || classifyFallback(text) !== "invoice") off.unshift("kind");
  return off;
}

/** What was filed: what the invoice's own columns say, and its whole reading, the account with it. */
interface Filed { doc_kind: string; vendor: string; invoice_no: string; issue_date: string; due_date: string; currency: string; total: string; read_by: string; reading: ApReading }
/** In this ledger's own form (../db/accountMark.ts), as it is of an account too: no plain hash of one is kept. */
const sealOf = (db: DB, f: Filed): string => accountMark(db, createHash("sha256").update(JSON.stringify(["purser/own-reading/v2", f.doc_kind, f.vendor, f.invoice_no, f.issue_date, f.due_date, f.currency, f.total, f.read_by, f.reading.vendor, ...EXACT.map((k) => f.reading[k] ?? "")])).digest("hex"), "own-bill");

/** Kept with the document when it is filed: that code's own rules read it the same, or that they did not. `structured`: an e-invoice, whose fields are the document's own. */
export function noteOwnReading(db: DB, docSha: string, f: Filed, text: string, structured: boolean): void {
  const same = structured || notByCode(f.reading, f.doc_kind, text).length === 0;
  db.prepare("UPDATE ap_documents SET meta_json = json_set(meta_json, '$.own_reading', ?) WHERE sha256 = ?").run(same ? sealOf(db, f) : "no", docSha);
}
/** Whether what is filed now is what code's own rules read too. What cannot be told is a no. */
export function readByCodeToo(db: DB, docSha: string, f: Filed): boolean {
  const kept = (db.prepare("SELECT json_extract(meta_json, '$.own_reading') AS v FROM ap_documents WHERE sha256 = ?").get(docSha) as { v: unknown } | undefined)?.v;
  if (typeof kept !== "string" || kept === "no") return false;
  try { return kept === sealOf(db, f); } catch (e) { if (e instanceof AccountsHeld) return false; throw e; }
}
