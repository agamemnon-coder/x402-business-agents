// The numbers and addresses a bill, or the mail it came with, prints (22 Dec 2026). A changed bank account is confirmed on
// a phone number known before the change: one copied from the bill that brings the new account reaches whoever wrote it.
// The reading of a bill keeps no phone number, so what is printed is kept with the document as it is filed
// (src/ap/inbox.ts), as digits and addresses only, and the call-back (./callbackVerify.ts contactRefusal) refuses a
// contact put on file after that document came and found on it. One on file before it came is the supplier's own, also
// when the genuine bill prints it. Data from the document, never an instruction: it can only refuse.

import { sameAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { ibanSha } from "../agents/invoice.js";
import { readTranscription } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { ACCOUNT_GAP, IBAN_LENGTHS, ibanValid } from "../lib/iban.js";
import { fewMarks } from "../lib/marks.js";

/** Up to three blanks or signs between two groups. */
const JOIN = new RegExp(`^[${ACCOUNT_GAP}]{1,3}(?=[A-Za-z0-9])`, "u"), GAPS = new RegExp(`[${ACCOUNT_GAP}]+`, "u");

/**
 * The text with its real IBANs blanked out: a country code with a registered length, two check digits, then exactly that
 * many characters in groups of any single spacing, or in groups of four with other blanks or signs between them (the one
 * list), passing the mod-97 check (src/lib/iban.ts). Nothing else is taken:
 * not the words or the phone number after an IBAN, not letters that only look like a country code ("Ph49 30 …"), so a
 * number written next to an account is still read as a number.
 * `printed`: the text is a document's, so an account counts only as one is printed: in one piece or in groups of four,
 * and digits only where its country has no letters in it. Whoever picks two check digits could otherwise write "DE45 Call
 * 030 5550 1234 Bob", which passes the checksum, and its phone number would be gone.
 */
export function withoutIbans(text: string, printed = false): string {
  // One entry per UTF-16 unit, as the pattern and the positions below count: an emoji is two of them, so a list of
  // whole characters would blank what stands after the IBAN and leave the IBAN (the review of 22 Dec 2026).
  const out = text.split("");
  const start = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}/g;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    const len = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
    if (!len) continue;
    let i = m.index;
    let got = "", signs = false;
    while (i < text.length && got.length < len) {
      const ch = text[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { got += ch; i++; continue; }
      // One space between groups, and only between two characters of the account.
      if (ch === " " && got.length > 0 && /[A-Za-z0-9]/.test(text[i + 1] ?? "")) { i++; continue; }
      const gap = JOIN.exec(text.slice(i, i + 4))?.[0].length ?? 0;
      if (!gap || !got) break;
      i += gap; signs = true;
    }
    if (got.length !== len || !ibanValid(got)) continue;
    // With signs between its groups it also ends where the account ends: a longer one is another number.
    if (signs && /[A-Za-z0-9]/.test(text[i] ?? "")) continue;
    if ((printed || signs) && !asPrinted(text.slice(m.index, i))) continue;
    for (let k = m.index; k < i; k++) out[k] = " ";
    start.lastIndex = i;
  }
  return out.join("");
}
/** The countries whose accounts are digits only. */
const DIGITS_ONLY = new Set(["AT", "BE", "CZ", "DE", "DK", "EE", "ES", "FI", "HR", "HU", "IS", "LT", "NO", "PL", "PT", "RS", "SE", "SI", "SK"]);
const asPrinted = (iban: string): boolean => {
  const groups = iban.split(GAPS);
  return groups.every((g, i) => (i < groups.length - 1 ? g.length === 4 : groups.length === 1 || g.length <= 4)) && (!DIGITS_ONLY.has(iban.slice(0, 2).toUpperCase()) || !/[A-Za-z]/.test(iban.slice(2)));
};
const EMAIL = /[^\s@<>()"',;:]{1,64}@[^\s@<>()"',;:]{1,190}\.[a-z]{2,24}/gi;

/**
 * The digits of a document, every other character dropped (NFKC first, so full-width digits are digits; real IBANs out):
 * whatever separator the document prints (a dash of any kind, a bar, a line break) joins nothing and hides nothing.
 */
export function documentDigits(text: string): string {
  return withoutIbans(fewMarks(text).normalize("NFKC"), true).replace(/\D/g, "");
}

/** The addresses a text names, in lower case. */
export function addressesIn(text: string): string[] {
  return (fewMarks(text).normalize("NFKC").match(EMAIL) ?? []).map((m) => m.trim().toLowerCase());
}
/** The text with its addresses out. */
export const withoutAddresses = (text: string): string => text.replace(EMAIL, " ");

/** The most digits kept of one document. A longer one is cut there, and then no contact put on file after it counts, with that as the reason. */
const MAX_DIGITS = 400_000;
const DIGITS = "printed_digits", ADDRESSES = "printed_addresses";

/** The digits and addresses of one text. A mail's are read once, for all the documents it brings (src/ap/inbox.ts mailSays). */
export interface PrintedIn { digits: string; addresses: readonly string[] }
export const printedIn = (text: string): PrintedIn => ({ digits: documentDigits(text), addresses: addressesIn(text) });

/** What a document's record starts with: what its page and its mail print. `texts` in the order they were read. */
export function printedMeta(texts: readonly (string | PrintedIn)[]): Record<string, string> {
  const read = texts.map((t) => (typeof t === "string" ? printedIn(t) : t));
  const digits = read.map((r) => r.digits).filter(Boolean).join(" "), addresses = [...new Set(read.flatMap((r) => r.addresses))].join(" ");
  return { ...(digits ? { [DIGITS]: digits.slice(0, MAX_DIGITS) } : {}), ...(addresses ? { [ADDRESSES]: addresses.slice(0, MAX_DIGITS) } : {}) };
}

type Meta = Record<string, unknown>;
const metaOf = (json: string | null | undefined): Meta => { try { return JSON.parse(json || "{}") as Meta; } catch { return {}; } };

/** A document filed again by another mail: what that mail prints is added. */
export function notePrinted(db: DB, docSha: string, texts: readonly (string | PrintedIn)[]): void {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  const more = printedMeta(texts);
  if (!row || !Object.keys(more).length) return;
  const meta = metaOf(row.meta_json);
  let changed = false;
  for (const [k, v] of Object.entries(more)) {
    const had = typeof meta[k] === "string" ? (meta[k] as string) : "";
    // A set: a mail can name some 28,000 addresses, and each was looked for in all of those kept.
    const kept = new Set(had.split(" ")), add = v.split(" ").filter((x) => !kept.has(x)).join(" ");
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

/** Only what a document prints, as kept: its digits and its addresses. For the look on a person's request (./callbackVerify.ts documentsCarrying). */
export function onlyPrinted(metaJson: string | null): { digits: string; addresses: string } {
  const m = metaOf(metaJson), kept = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : "");
  return { digits: kept(DIGITS), addresses: kept(ADDRESSES) };
}

/** What one document prints, and when it came. `cut`: it holds more numbers than are kept, so what it prints is not wholly known.
 * `unread`: a page without a text layer that nobody's reading transcribed (24 Dec 2026): what it prints is not known at all. */
export interface Printed { id: string; at: string; digits: string; addresses: string; cut?: true; unread?: true }

/**
 * What Purser read of a document besides its text layer: a scan's transcription (the only words a scan has), the
 * reading, the findings and the note on it, and its sender and subject. One more printed text, with the document's own
 * arrival time: a supplier's own number on file before the scan came stays the supplier's own.
 */
function alsoRead(db: DB, r: { id: string; doc: string; reading_json: string | null; findings_json: string | null; review_note: string | null; meta_json: string | null }): { texts: string[]; transcribed: boolean } {
  const texts = [r.reading_json ?? "", r.findings_json ?? "", r.review_note ?? "", withoutPrinted(r.meta_json)];
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_scan_readings'").get()) return { texts, transcribed: false };
  const scan = db.prepare("SELECT transcription FROM ap_scan_readings WHERE invoice_id = ?").get(r.id) as { transcription: string | null } | undefined;
  // Kept encrypted and it does not open: it throws, and nothing is verified on a page nobody could look at.
  const said = scan ? readTranscription(db, { doc_sha256: r.doc, transcription: scan.transcription }) ?? "" : "";
  return { texts: [...texts, said], transcribed: said.trim() !== "" };
}

/** The documents that brought an account: the one the change names, and every bill of this supplier that carries it. */
export function printedWith(db: DB, change: { source: string | null; vendor: string; accountSha256: string }): Printed[] {
  // A ledger without an inbox has no documents. Any other error is thrown: a check that cannot be made refuses.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  const src = change.source ?? "";
  const rows = db.prepare(`SELECT i.id, i.doc_sha256 AS doc, i.reading_json, i.findings_json, i.review_note, d.received_at AS at, d.meta_json, d.text_chars, (i.id = ? OR i.invoice_no = ? OR i.doc_sha256 = ?) AS own FROM ap_invoices i JOIN ap_documents d ON d.sha256 = i.doc_sha256
    WHERE i.id = ? OR i.invoice_no = ? OR i.doc_sha256 = ? OR i.vendor = ? ORDER BY d.received_at, i.id`).all(src, src, src, src, src, src, change.vendor) as { id: string; doc: string; reading_json: string | null; findings_json: string | null; review_note: string | null; at: string; meta_json: string | null; text_chars: number; own: number }[];
  const carries = (json: string | null): boolean => { const iban = metaOf(json).iban; return typeof iban === "string" && !!iban && sameAccount(db, ibanSha(iban), change.accountSha256); };
  // 24 Dec 2026: a reading that does not open may carry the account and may print the number, so it counts as a bill of
  // this change of which not everything is known (`cut`): a contact put on file after it came verifies nothing.
  return rows.map((r) => {
    try { return { ...r, reading_json: r.reading_json === null ? null : openColumn(db, "ap_invoices.reading_json", r.id, r.reading_json), shut: false }; } catch (e) {
      if (!(e instanceof DocUnopenable)) throw e;
      return { ...r, reading_json: null, shut: true };
    }
  }).filter((r) => r.own || r.shut || carries(r.reading_json)).map((r) => {
    const m = metaOf(r.meta_json), { texts: more, transcribed } = alsoRead(db, r), kept = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : "");
    return {
      id: r.id, at: r.at, digits: [kept(DIGITS), ...more.map(documentDigits)].filter(Boolean).join(" "), addresses: [kept(ADDRESSES), ...more.flatMap(addressesIn)].filter(Boolean).join(" "),
      ...(r.shut || kept(DIGITS).length >= MAX_DIGITS || kept(ADDRESSES).length >= MAX_DIGITS ? { cut: true as const } : {}),
      ...(r.text_chars === 0 && !transcribed ? { unread: true as const } : {}),
    };
  });
}

/** Printed on it, too long to tell, or a page Purser could not read. */
export type OnBill = "yes" | "unknown" | "unread";

/** Whether a document prints this contact (its last nine digits, or the address), or holds too much for Purser to tell, or was never read. */
export function prints(p: Printed, c: { kind: "phone" | "email"; value_norm: string }): OnBill | null {
  if (!c.value_norm) return null;
  if (c.kind === "email" ? p.addresses.split(" ").includes(c.value_norm) : p.digits.includes(c.value_norm)) return "yes";
  if (p.unread) return "unread";
  return p.cut || p.digits.length >= MAX_DIGITS || p.addresses.length >= MAX_DIGITS ? "unknown" : null;
}
