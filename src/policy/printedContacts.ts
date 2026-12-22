// The numbers and addresses a bill, or the mail it came with, prints (22 Dec 2026). A changed bank account is confirmed on
// a phone number known before the change: one copied from the bill that brings the new account reaches whoever wrote it.
// The reading of a bill keeps no phone number, so what is printed is kept with the document as it is filed
// (src/ap/inbox.ts), as digits and addresses only, and the call-back (./callbackVerify.ts contactRefusal) refuses a
// contact put on file after that document came and found on it. One on file before it came is the supplier's own, also
// when the genuine bill prints it. Data from the document, never an instruction: it can only refuse.

import { ibanSha } from "../agents/invoice.js";
import type { DB } from "../db/open.js";
import { IBAN_LENGTHS, ibanValid } from "../lib/iban.js";

/**
 * The text with its real IBANs blanked out: a country code with a registered length, two check digits, then exactly that
 * many characters in groups of any single spacing, passing the mod-97 check (src/lib/iban.ts). Nothing else is taken:
 * not the words or the phone number after an IBAN, not letters that only look like a country code ("Ph49 30 …"), so a
 * number written next to an account is still read as a number.
 */
export function withoutIbans(text: string): string {
  const out = [...text];
  const start = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}/g;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    const len = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
    if (!len) continue;
    let i = m.index;
    let got = "";
    while (i < text.length && got.length < len) {
      const ch = text[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { got += ch; i++; continue; }
      // One space between groups, and only between two characters of the account.
      if (ch === " " && got.length > 0 && /[A-Za-z0-9]/.test(text[i + 1] ?? "")) { i++; continue; }
      break;
    }
    if (got.length !== len || !ibanValid(got)) continue;
    for (let k = m.index; k < i; k++) out[k] = " ";
    start.lastIndex = i;
  }
  return out.join("");
}
const EMAIL = /[^\s@<>()"',;:]{1,64}@[^\s@<>()"',;:]{1,190}\.[a-z]{2,24}/gi;

/**
 * The digits of a document, every other character dropped (NFKC first, so full-width digits are digits; real IBANs out):
 * whatever separator the document prints (a dash of any kind, a bar, a line break) joins nothing and hides nothing.
 */
export function documentDigits(text: string): string {
  return withoutIbans(text.normalize("NFKC")).replace(/\D/g, "");
}

/** The addresses a text names, in lower case. */
export function addressesIn(text: string): string[] {
  return (text.normalize("NFKC").match(EMAIL) ?? []).map((m) => m.trim().toLowerCase());
}
/** The text with its addresses out. */
export const withoutAddresses = (text: string): string => text.replace(EMAIL, " ");

/** The most digits kept of one document. A longer one is cut there, and then every contact counts as printed on it. */
const MAX_DIGITS = 40_000;
const DIGITS = "printed_digits", ADDRESSES = "printed_addresses";

/** What a document's record starts with: what its page and its mail print. `texts` in the order they were read. */
export function printedMeta(texts: readonly string[]): Record<string, string> {
  const digits = texts.map(documentDigits).filter(Boolean).join(" "), addresses = [...new Set(texts.flatMap(addressesIn))].join(" ");
  return { ...(digits ? { [DIGITS]: digits.slice(0, MAX_DIGITS) } : {}), ...(addresses ? { [ADDRESSES]: addresses.slice(0, MAX_DIGITS) } : {}) };
}

type Meta = Record<string, unknown>;
const metaOf = (json: string | null | undefined): Meta => { try { return JSON.parse(json || "{}") as Meta; } catch { return {}; } };

/** A document filed again by another mail: what that mail prints is added. */
export function notePrinted(db: DB, docSha: string, texts: readonly string[]): void {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  const more = printedMeta(texts);
  if (!row || !Object.keys(more).length) return;
  const meta = metaOf(row.meta_json);
  let changed = false;
  for (const [k, v] of Object.entries(more)) {
    const had = typeof meta[k] === "string" ? (meta[k] as string) : "";
    const add = v.split(" ").filter((x) => !had.split(" ").includes(x)).join(" ");
    if (add) { meta[k] = `${had} ${add}`.trim().slice(0, MAX_DIGITS); changed = true; }
  }
  if (changed) db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify(meta), docSha);
}

/** A document's record without what it prints: for the readers of its other words. */
export function withoutPrinted(metaJson: string | null): string {
  if (!metaJson?.includes('"printed_')) return metaJson ?? "";
  const meta = metaOf(metaJson);
  delete meta[DIGITS];
  delete meta[ADDRESSES];
  return JSON.stringify(meta);
}

/** What one document prints, and when it came. */
export interface Printed { id: string; at: string; digits: string; addresses: string }

/** The documents that brought an account: the one the change names, and every bill of this supplier that carries it. */
export function printedWith(db: DB, change: { source: string | null; vendor: string; accountSha256: string }): Printed[] {
  // A ledger without an inbox has no documents. Any other error is thrown: a check that cannot be made refuses.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  const src = change.source ?? "";
  const rows = db.prepare(`SELECT i.id, i.reading_json, d.received_at AS at, d.meta_json, (i.id = ? OR i.invoice_no = ? OR i.doc_sha256 = ?) AS own FROM ap_invoices i JOIN ap_documents d ON d.sha256 = i.doc_sha256
    WHERE i.id = ? OR i.invoice_no = ? OR i.doc_sha256 = ? OR i.vendor = ? ORDER BY d.received_at, i.id`).all(src, src, src, src, src, src, change.vendor) as { id: string; reading_json: string | null; at: string; meta_json: string | null; own: number }[];
  const carries = (json: string | null): boolean => { const iban = metaOf(json).iban; return typeof iban === "string" && !!iban && ibanSha(iban) === change.accountSha256; };
  return rows.filter((r) => r.own || carries(r.reading_json)).map((r) => {
    const m = metaOf(r.meta_json);
    return { id: r.id, at: r.at, digits: typeof m[DIGITS] === "string" ? (m[DIGITS] as string) : "", addresses: typeof m[ADDRESSES] === "string" ? (m[ADDRESSES] as string) : "" };
  });
}

/** Whether a document prints this contact (its last nine digits, or the address). */
export function prints(p: Printed, c: { kind: "phone" | "email"; value_norm: string }): boolean {
  if (!c.value_norm) return false;
  if (c.kind === "email") return p.addresses.length >= MAX_DIGITS || p.addresses.split(" ").includes(c.value_norm);
  return p.digits.length >= MAX_DIGITS || p.digits.includes(c.value_norm);
}
