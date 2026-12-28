// The person's verification of a bank-detail change or a new supplier, hardened (round 7, docs/security/fraud-defense.md,
// "7. The verification step and a supplier's denial"). Step 2 of a payee change (src/policy/payeeChange.ts
// recordVerification) and of a new supplier (src/ap/vendors.ts recordPayeeAddVerification) is a person's sentence: who
// they called, on which number from the company's own records. What it did not catch:
//
//   - the number in the sentence is the one the fraudulent invoice printed "for questions about our new bank details":
//     the person called the fraudster, who confirmed. A phone number or address written in the sentence that appears in
//     the text Purser holds of the document the change came with (its reading, findings, extraction: textOfSource) is
//     refused, as the call-back refuses such a contact (src/policy/callbackVerify.ts contactRefusal). Real IBANs (by
//     country length and checksum) are taken out of both texts first, so writing the account that was confirmed is no
//     false refusal, and nothing after them is;
//   - the supplier already said, on its own known contact, that the change is not its (a call-back recorded
//     DENIED_BY_SUPPLIER or DETAILS_DIFFER for the new account): the payments to it were held, the change itself was not.
//     Such a denial now refuses the change at its proposal and at its execution, whatever payee.callback_verify says.
//
//   - (22 Dec 2026) the sentence says the supplier confirmed it by e-mail. Whoever took over the mailbox did.
//
// Each only refuses; none verifies anything, and the CFO's passkey over the change's terms is still what applies it.
// The sentence is data from a person, parsed here as text, never an instruction.

import { openColumn } from "../db/sealedColumns.js";
import type { DB } from "../db/open.js";
import { deniedByAnother, recordedDenial, textOfSource, type ContactRow } from "./callbackVerify.js";
import { addressesIn, documentDigits, withoutAddresses, withoutIbans } from "./printedContacts.js";

/** The shortest digit window compared: 8 digits, the shortest phone number with its area code that this check reads. */
export const PHONE_WINDOW = 8;

/**
 * The digit runs of a sentence: everything between two words. Any character that is not a letter or a digit (a space, a
 * dash of any kind, a bar, a slash, a comma, a line break) joins the digit groups around it into one run. `before` is
 * the word just before the run (a label such as "invoice" or "VAT").
 */
export function sentenceRuns(text: string): { text: string; before: string }[] {
  const out: { text: string; before: string }[] = [];
  let before = "";
  for (const m of text.normalize("NFKC").matchAll(/(\p{L}+)|([^\p{L}]+)/gu)) {
    if (m[1]) { before = m[1]; continue; }
    if (/\d/.test(m[2]!)) out.push({ text: m[2]!, before });
  }
  return out;
}

interface Group { digits: string; start: number; end: number }
const groupsOf = (run: string): Group[] => [...run.matchAll(/\d+/g)].map((m) => ({ digits: m[0], start: m.index, end: m.index + m[0].length }));

/** The groups of a run that a date (2026-12-04, 04.12.2026, 4/12/26) or a time (10:15) covers, by plausible values. */
function dateGroups(run: string, groups: Group[]): Set<number> {
  const day = (d: string, m: string) => Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12;
  const spans: [number, number][] = [];
  for (const m of run.matchAll(/(?<!\d)(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g)) if (day(m[3]!, m[2]!)) spans.push([m.index, m.index + m[0].length]);
  for (const m of run.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g)) if (day(m[1]!, m[2]!) || day(m[2]!, m[1]!)) spans.push([m.index, m.index + m[0].length]);
  for (const m of run.matchAll(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g)) spans.push([m.index, m.index + m[0].length]);
  const out = new Set<number>();
  groups.forEach((g, i) => { if (spans.some(([a, b]) => g.start >= a && g.end <= b)) out.add(i); });
  return out;
}

/** The groups of a run that a known number covers (its last nine digits), with a "+49"-style country code before it. */
function knownGroups(run: string, groups: Group[], known: string[]): Set<number> {
  const out = new Set<number>();
  const all = groups.map((g) => g.digits).join("");
  const at: number[] = [];
  groups.forEach((g, i) => { for (let k = 0; k < g.digits.length; k++) at.push(i); });
  for (const norm of known) {
    for (let idx = all.indexOf(norm); idx >= 0; idx = all.indexOf(norm, idx + 1)) {
      const first = at[idx]!;
      for (let k = idx; k < idx + norm.length; k++) out.add(at[k]!);
      const prev = groups[first - 1];
      if (prev && prev.digits.length <= 4 && (run[prev.start - 1] === "+" || prev.digits.startsWith("00") || /^0+$/.test(prev.digits))) out.add(first - 1);
    }
  }
  return out;
}

/** A label before a number that says it is the invoice's own (its number, VAT number, account or reference). */
const LABEL = /^(?:invoice|inv|factuur|factuurnummer|rechnung|rechnungsnummer|facture|fattura|number|nummer|no|nr|vat|btw|ust|ustidnr|tva|iva|account|acct|konto|kontonummer|rekening|rekeningnummer|ref|reference|kenmerk|betalingskenmerk)$/i;

/** The digits of the invoice's own number, VAT number and account number, as Purser read them from the document. */
function ownIdentifiers(db: DB, source: string): { digits: string; written: string }[] {
  const out: { digits: string; written: string }[] = [];
  const add = (v: unknown) => { if (typeof v === "string" && v.replace(/\D/g, "").length >= 4) out.push({ digits: v.replace(/\D/g, ""), written: v.replace(/[^0-9A-Za-z]/g, "").toUpperCase() }); };
  const q = (sql: string) => { try { return db.prepare(sql).all(source, source) as Record<string, string | null>[]; } catch { return []; } };
  // Opened outside the catch: one that does not open refuses the verification, never "this number is not the bill's own".
  for (const r of q("SELECT id, invoice_no, reading_json AS j FROM ap_invoices WHERE id = ? OR invoice_no = ?")) {
    add(r.invoice_no);
    if (r.j) r.j = openColumn(db, "ap_invoices.reading_json", r.id!, r.j);
    try { const j = JSON.parse(r.j ?? "{}") as Record<string, unknown>; add(j.invoice_no); add(j.vat_id); add(j.account_number); } catch { /* no reading */ }
  }
  for (const r of q("SELECT invoice_no, extracted_json AS j FROM invoices WHERE invoice_no = ? OR doc_sha256 = ?")) {
    add(r.invoice_no);
    if (r.j) r.j = openColumn(db, "invoices.extracted_json", r.invoice_no!, r.j);
    try { const j = JSON.parse(r.j ?? "{}") as Record<string, unknown>; add(j.invoice_no); add(j.vat_id); add(j.account_number); } catch { /* no extraction */ }
  }
  return out;
}

/** A sentence that names a written message, and words for a call or a meeting (accents off, lower case; EN, NL, DE, FR). */
const WRITTEN = /\b(?:e-?mail\w*|mail(?:s|ed|ing|tje|box|bericht)?|gee?-?maild|gemaild|gemailt|angemailt|courriels?|mel|whats-?app\w*|sms|chat|chatted|texted|wrote|written|schriftlich|schriftelijk|geschrieben|ecrit)\b|@/;
const SPOKEN = String.raw`(?:call|called|calls|calling|call-?back|phone|phoned|telephone\w*|rang|ring|rung|spoke|spoken|talked|in person|visit|visited|met|gebeld|opgebeld|teruggebeld|bel|bellen|belde|belden|telefoon\w*|telefonisch\w*|gesproken|sprak|bezocht|langsgegaan|persoonlijk|angerufen|zuruckgerufen|anruf\w*|telefon\w*|gesprochen|besucht|personlich|appele\w*|appel|rappele\w*|parle|rencontre\w*|sur place)`;
const CALLED = new RegExp(String.raw`\b${SPOKEN}\b`);
const NOT_CALLED = new RegExp(String.raw`\b(?:not|never|didn't|did not|without|couldn't|niet|nooit|zonder|nicht|nie|ohne|pas|sans|jamais)\s+(?:\w+\s+){0,2}${SPOKEN}\b`);

const A_NUMBER = /\b(?:(?:tele)?phone\s*(?:number|nr|no\b)s?|telefoon-?\s?(?:nummer|nr)s?|telefon-?\s?(?:nummer|nr)n?|(?:numero|n)\s+(?:de\s+)?(?:telephone|tel)|call-?back number)/g;

/**
 * Whether a person's sentence rests on a written message alone (22 Dec 2026). Whoever has the supplier's mailbox answers
 * its mail, so a reply is no confirmation; a sentence that also names a call or a meeting stands.
 */
function byMailOnly(how: string): boolean {
  // "The phone number in it matches" says which number, not that anyone called.
  const s = how.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(A_NUMBER, " number ");
  return WRITTEN.test(s) && (!CALLED.test(s) || NOT_CALLED.test(s));
}

/** The change a verification is for: the document it came with, whose supplier, and when it was requested. */
export interface VerifiedChange { source: string | null; vendor: string; requestedAt: string; /** The digits the bills with this account print (./printedContacts.ts), for a supplier already on file. */ printed?: string }

/**
 * The supplier's contacts that the master data held before the change was requested and that the change did not bring
 * (not taken from its document): a number the genuine invoice also prints is the supplier's own when it is one of these.
 */
function knownBefore(db: DB, change: VerifiedChange): ContactRow[] {
  let rows: ContactRow[];
  try { rows = db.prepare("SELECT * FROM supplier_contacts WHERE vendor = ? AND status = 'ACTIVE'").all(change.vendor) as ContactRow[]; } catch { return []; }
  return rows.filter((c) => Date.parse(c.added_at) < Date.parse(change.requestedAt) && !(change.source && c.source_ref && c.source_ref.trim().toLowerCase() === change.source.trim().toLowerCase()));
}

/** Why a person's sentence cannot stand as the verification of a change, or null: it names a contact of the document the change came with, or rests on a written message alone. */
export function verificationRefusal(db: DB, how: string, change: VerifiedChange): string | null {
  return copiedFrom(db, how, change) ?? (byMailOnly(how) ? BY_MAIL : null);
}

const BY_MAIL = "an e-mail does not confirm a bank account: call the supplier on a phone number you had before the change, then record that. An e-mail can come from the fraudster";

/**
 * The number or address a person's sentence took from the document the change came with, as a refusal, or null: it
 * appears there, and is not one of the supplier's contacts from before the change.
 *
 * Read on the whole sentence and the whole document, NFKC, real IBANs out of both. The document is read as its digits
 * alone, so no separator it prints hides a number. The sentence is cut into runs at its words only: any other character
 * joins the digit groups around it. A run is passed over only when nothing is left in it once the supplier's known
 * numbers, and dates and times that stand alone, are taken out; otherwise every 8-digit window of the run (with its
 * dates left in, a known number taken out) is looked for in the document. A run that is exactly the invoice's own
 * number, VAT number or account number, written after its label or as the document writes it, is passed over too.
 * The refusal names the number by its last four digits only.
 */
function copiedFrom(db: DB, how: string, change: VerifiedChange): string | null {
  if (!change.source) return null;
  const arrivedText = textOfSource(db, change.source).normalize("NFKC");
  if (!arrivedText.trim() && !change.printed) return null;
  const known = knownBefore(db, change);
  const say = (shown: string) => `${shown} in your verification appears in the document the change came with (${change.source}): a number or address from the same invoice or email may be the fraudster's. Call the supplier on a contact from your own records (a contract, the onboarding call), then record that`;
  const sentence = how.normalize("NFKC");
  const lower = arrivedText.toLowerCase();
  for (const a of addressesIn(sentence)) {
    if (lower.includes(a) && !known.some((k) => k.kind === "email" && k.value_norm === a)) return say("the address");
  }
  const doc = `${documentDigits(arrivedText)} ${change.printed ?? ""}`;
  const knownDigits = known.filter((k) => k.kind === "phone" && k.value_norm.length >= PHONE_WINDOW).map((k) => k.value_norm);
  const ids = ownIdentifiers(db, change.source);
  const plain = withoutAddresses(sentence).normalize("NFKC");
  const flat = withoutIbans(plain).replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  for (const run of sentenceRuns(withoutIbans(plain))) {
    const groups = groupsOf(run.text);
    const digits = groups.map((g) => g.digits).join("");
    // The invoice's own number, VAT number or account number, named as such: no phone number.
    if (ids.some((x) => x.digits === digits && (LABEL.test(run.before) || (x.written !== x.digits && flat.includes(x.written))))) continue;
    const knownSet = knownGroups(run.text, groups, knownDigits);
    const dates = dateGroups(run.text, groups);
    if (groups.every((_, i) => knownSet.has(i) || dates.has(i))) continue;
    // Pieces of the run with the known numbers taken out; dates are left in.
    const pieces: string[] = [];
    let cur = "";
    groups.forEach((g, i) => { if (knownSet.has(i)) { if (cur) pieces.push(cur); cur = ""; } else cur += g.digits; });
    if (cur) pieces.push(cur);
    for (const piece of pieces) {
      for (let i = 0; i + PHONE_WINDOW <= piece.length; i++) {
        if (!doc.includes(piece.slice(i, i + PHONE_WINDOW))) continue;
        // The longest stretch from here that the document carries: its last four digits name the number.
        let j = i + PHONE_WINDOW;
        while (j < piece.length && doc.includes(piece.slice(i, j + 1))) j++;
        return say(`the number ending ${piece.slice(j - 4, j)}`);
      }
    }
  }
  return null;
}

/** Why a change to this account is refused because the supplier, or another one, denied it on a known contact, or null. */
export function deniedChangeRefusal(db: DB, vendor: string, accountSha256: string, accountLast4: string): string | null {
  const denied = recordedDenial(db, vendor, accountSha256);
  if (denied) return `${vendor} answered ${denied.outcome} on its known contact (${denied.task_id}) for the account …${accountLast4}: the change is not the supplier's; nothing is proposed or changed`;
  const other = deniedByAnother(db, vendor, accountSha256);
  return other ? `this account was denied by ${other.vendor} in call-back ${other.task_id} (…${accountLast4}): it is not put on file under another name; nothing is proposed or changed` : null;
}
