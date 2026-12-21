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
import { normaliseContact, recordedDenial, textCarries, textOfSource } from "./callbackVerify.js";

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
/** A phone number as people write one: an optional + or 00, then 8 to 15 digits with spaces, dots, dashes or brackets. */
const PHONE = /(?:\+|\b00)?\(?\d[\d ()./-]{5,24}\d/g;
/** A date as people write one (2026-12-04, 04.12.2026, 4/12/26): no phone number. */
const DATE = /^\(?(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})\)?$/;

/** The phone numbers and addresses a sentence names, normalised as the master data normalises contacts. */
export function contactsIn(text: string): { kind: "phone" | "email"; value: string; value_norm: string }[] {
  const out: { kind: "phone" | "email"; value: string; value_norm: string }[] = [];
  const plain = text.normalize("NFKC").slice(0, 2000);
  for (const m of plain.match(EMAIL) ?? []) out.push({ kind: "email", value: m, value_norm: normaliseContact("email", m) });
  const rest = withoutIbans(plain.replace(EMAIL, " "));
  for (const m of rest.match(PHONE) ?? []) {
    const digits = m.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15 && !DATE.test(m.trim())) out.push({ kind: "phone", value: m.trim(), value_norm: normaliseContact("phone", m) });
  }
  return out;
}

/**
 * Why a person's sentence cannot stand as the verification of a change that came with `source`, or null: a number or
 * address it names appears in the document the change came with. The refusal names the contact by its last characters
 * only, and says what to do instead.
 */
export function verificationRefusal(db: DB, how: string, source: string | null): string | null {
  if (!source) return null;
  const arrived = withoutIbans(textOfSource(db, source));
  if (!arrived.trim()) return null;
  for (const c of contactsIn(how)) {
    if (!textCarries(arrived, c)) continue;
    const shown = c.kind === "phone" ? `the number ending ${c.value_norm.slice(-4)}` : "the address";
    return `${shown} in your verification appears in the document the change came with (${source}): a number or address from the same invoice or email may be the fraudster's. Call the supplier on a contact from your own records (a contract, the onboarding call), then record that`;
  }
  return null;
}

/** Why a change to this account is refused because the supplier denied it on a known contact, or null. */
export function deniedChangeRefusal(db: DB, vendor: string, accountSha256: string, accountLast4: string): string | null {
  const denied = recordedDenial(db, vendor, accountSha256);
  return denied ? `${vendor} answered ${denied.outcome} on its known contact (${denied.task_id}) for the account …${accountLast4}: the change is not the supplier's; nothing is proposed or changed` : null;
}
