// The person's verification of a bank-detail change or a new supplier, hardened (round 7, docs/security/fraud-defense.md,
// "7. The verification step and a supplier's denial"). Step 2 of a payee change (src/policy/payeeChange.ts
// recordVerification) and of a new supplier (src/ap/vendors.ts recordPayeeAddVerification) is a person's sentence: who
// they called, on which number from the company's own records. Two things it did not catch:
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
// Both only refuse; neither verifies anything, and the CFO's passkey over the change's terms is still what applies it.
// The sentence is data from a person, parsed here as text, never an instruction.

import type { DB } from "../db/open.js";
import { IBAN_LENGTHS, ibanValid } from "../lib/iban.js";
import { normaliseContact, recordedDenial, textOfSource, type ContactRow } from "./callbackVerify.js";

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
/** The shortest digit window compared: 8 digits, the shortest phone number with its area code that this check reads. */
export const PHONE_WINDOW = 8;

/** A date (2026-12-04, 04.12.2026, 4/12/26) or a time (10:15, 10:15:30), checked for its values, replaced by a break. */
function withoutDatesAndTimes(text: string): string {
  const day = (d: string, m: string) => Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12;
  return text
    .replace(/(?<!\d)(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g, (all, _y: string, m: string, d: string) => (day(d, m) ? " | " : all))
    .replace(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g, (all, d: string, m: string) => (day(d, m) || day(m, d) ? " | " : all))
    .replace(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g, " | ");
}

/**
 * The digit runs of a text: digits that people write as one number or as numbers side by side (spaces, brackets, dots,
 * dashes, a plus between them); anything else (a letter, a comma, a line break) ends a run. NFKC first, so full-width
 * digits are digits.
 */
export function digitRuns(text: string): string[] {
  return text.normalize("NFKC").split(/[^0-9 ()./+\-\u00A0]+/).map((r) => r.replace(/\D/g, "")).filter((r) => r.length > 0);
}

/** The addresses a sentence names, in lower case. */
export function addressesIn(text: string): string[] {
  return (text.normalize("NFKC").match(EMAIL) ?? []).map((m) => normaliseContact("email", m));
}

/** The change a verification is for: the document it came with, whose supplier, and when it was requested. */
export interface VerifiedChange { source: string | null; vendor: string; requestedAt: string }

/**
 * The supplier's contacts that the master data held before the change was requested and that the change did not bring
 * (not taken from its document): a number the genuine invoice also prints is the supplier's own when it is one of these.
 */
function knownBefore(db: DB, change: VerifiedChange): ContactRow[] {
  let rows: ContactRow[];
  try { rows = db.prepare("SELECT * FROM supplier_contacts WHERE vendor = ? AND status = 'ACTIVE'").all(change.vendor) as ContactRow[]; } catch { return []; }
  return rows.filter((c) => Date.parse(c.added_at) < Date.parse(change.requestedAt) && !(change.source && c.source_ref && c.source_ref.trim().toLowerCase() === change.source.trim().toLowerCase()));
}

/**
 * Why a person's sentence cannot stand as the verification of a change, or null: a number or address it names appears
 * in the document the change came with, and is not one of the supplier's contacts from before the change. Read on the
 * whole sentence and the whole document, NFKC, with real IBANs, dates and times taken out of the sentence; every
 * 8-digit window of every digit run of the sentence is looked for in every digit run of the document, so a date, a time
 * or a second number beside it hides nothing. The refusal names the number by its last four digits only.
 */
export function verificationRefusal(db: DB, how: string, change: VerifiedChange): string | null {
  if (!change.source) return null;
  const arrived = withoutIbans(textOfSource(db, change.source).normalize("NFKC"));
  if (!arrived.trim()) return null;
  const known = knownBefore(db, change);
  const say = (shown: string) => `${shown} in your verification appears in the document the change came with (${change.source}): a number or address from the same invoice or email may be the fraudster's. Call the supplier on a contact from your own records (a contract, the onboarding call), then record that`;
  const sentence = how.normalize("NFKC");
  const lower = arrived.toLowerCase();
  for (const a of addressesIn(sentence)) {
    if (lower.includes(a) && !known.some((k) => k.kind === "email" && k.value_norm === a)) return say("the address");
  }
  const docRuns = digitRuns(arrived);
  const knownDigits = known.filter((k) => k.kind === "phone" && k.value_norm.length >= PHONE_WINDOW).map((k) => k.value_norm);
  for (const run of digitRuns(withoutDatesAndTimes(withoutIbans(sentence.replace(EMAIL, " | "))))) {
    // A known number of the supplier's own is taken out of the run; what is left beside it is still read.
    let pieces = [run];
    for (const k of knownDigits) pieces = pieces.flatMap((x) => x.split(k));
    for (const piece of pieces) {
      for (let i = 0; i + PHONE_WINDOW <= piece.length; i++) {
        const w = piece.slice(i, i + PHONE_WINDOW);
        if (!docRuns.some((d) => d.includes(w))) continue;
        // The longest stretch from here that the document carries: its last four digits name the number.
        let j = i + PHONE_WINDOW;
        while (j < piece.length && docRuns.some((d) => d.includes(piece.slice(i, j + 1)))) j++;
        return say(`the number ending ${piece.slice(j - 4, j)}`);
      }
    }
  }
  return null;
}

/** Why a change to this account is refused because the supplier denied it on a known contact, or null. */
export function deniedChangeRefusal(db: DB, vendor: string, accountSha256: string, accountLast4: string): string | null {
  const denied = recordedDenial(db, vendor, accountSha256);
  return denied ? `${vendor} answered ${denied.outcome} on its known contact (${denied.task_id}) for the account …${accountLast4}: the change is not the supplier's; nothing is proposed or changed` : null;
}
