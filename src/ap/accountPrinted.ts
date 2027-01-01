// The account to pay, as a bill's own lines print it, read without a model (27 Dec 2026, before the first pilot).
// Only "IBAN …" was read; a Dutch bill as often says "Rekeningnummer: NL91 …", "Graag overmaken op NL91 …" or just the
// bank's name before it. Behind the word IBAN it is taken as printed, also with a wrong check digit, so the checks hold
// the bill. Without that word only an account that is whole and right (country, length, check digits) counts, and only when
// the page has one: two different ones, or the customer's own in a direct debit, are left to a person. Pure text.
import { asWritten, IBAN_LENGTHS, ibanValid, isAccount, plainSigns, runsIn, ungrouped } from "../lib/iban.js";
import { directDebitClaim } from "../policy/directDebit.js";

/** Between the characters of an account: one blank, or one dot, dash or middle dot. " - " ends it: words follow. */
const GAP = "[ \\t.\\u00b7-]?";
/** The word, what may follow it ("IBAN-nummer", "IBAN nr.", "IBAN (EUR)"), and at most one line break before the account. */
const LABELLED = new RegExp(`IBAN(?:[ \\t-]*(?:nummer|number|nr\\.?|no\\.?)(?![A-Za-z]))?(?:[ \\t]*\\([^()\\n]{1,20}\\))?[ \\t]*[:=]?[ \\t]*(?:\\r?\\n[ \\t]*)?([A-Z]{2}\\d{2}(?:${GAP}[A-Z0-9]){10,30})`, "i");
/** "Betaald van uw rekening NL20 …": the customer's own account, as in a direct debit (directDebitClaim). */
const THEIR_OWN = /(?:van|from|von) (?:uw|your|ihrem|je) (?:bank)?(?:rekening|account|konto)/i;

/** A page or an account as one run in capitals, without blanks or the marks an account is grouped with. */
export const bare = (s: string): string => ungrouped(s).toUpperCase();
const cut = (run: string): string => { const len = IBAN_LENGTHS[run.slice(0, 2)]; return len && run.length >= len ? run.slice(0, len) : run; };

/** With at most one blank behind its country, and up to three blanks, dots or dashes between two signs after its check figures: so an account was first read, by its length and check number alone, and that still counts. */
const AS_FIRST = /^[A-Za-z]{2}[ \t]?\d\d([ \t.\u00b7-]{0,3}[A-Za-z\d])+$/;
/** Every whole and right account on the page, once each, with or without a label, in every form the one scanner knows (src/lib/iban.ts). One that runs on into more letters or digits is another number. */
export const accountsPrinted = (text: string): string[] => [...new Set(runsIn(text)
  .filter((r) => !/[A-Za-z\d]/.test((text[r.start - 1] ?? "") + (text[r.end] ?? "")) && ((isAccount(r) && asWritten(text, r)) || (ibanValid(r.flat) && AS_FIRST.test(text.slice(r.start, r.end))))).map((r) => r.flat))];

/** The account to pay: the one behind the word IBAN, else the only one the page prints, else "". */
export function accountToPay(text: string): string {
  // The first behind that word, with any sign between its groups read as a dash.
  const m = LABELLED.exec(plainSigns(text));
  if (m) return cut(bare(m[1]!));
  const all = accountsPrinted(text);
  return all.length === 1 && !THEIR_OWN.test(text) && !directDebitClaim(text) ? all[0]! : "";
}
