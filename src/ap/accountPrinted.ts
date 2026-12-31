// The account to pay, as a bill's own lines print it, read without a model (27 Dec 2026, before the first pilot).
// Only "IBAN …" was read; a Dutch bill as often says "Rekeningnummer: NL91 …", "Graag overmaken op NL91 …" or just the
// bank's name before it. Behind the word IBAN it is taken as printed, also with a wrong check digit, so the checks hold
// the bill. Without that word only an account that is whole and right (country, length, check digits) counts, and only when
// the page has one: two different ones, or the customer's own in a direct debit, are left to a person. Pure text.
import { hyphens, IBAN_LENGTHS, ibanValid, NOT_AN_ID } from "../lib/iban.js";
import { directDebitClaim } from "../policy/directDebit.js";

/** Between the characters of an account: one blank, or one dot, dash (any, read as the hyphen) or middle dot. " - " ends it: words follow. */
const GAP = "[ \\t.\\u00b7-]?";
/** The word, what may follow it ("IBAN-nummer", "IBAN nr.", "IBAN (EUR)"), and at most one line break before the account. */
const LABELLED = new RegExp(`IBAN(?:[ \\t-]*(?:nummer|number|nr\\.?|no\\.?)(?![A-Za-z]))?(?:[ \\t]*\\([^()\\n]{1,20}\\))?[ \\t]*[:=]?[ \\t]*(?:\\r?\\n[ \\t]*)?([A-Z]{2}\\d{2}(?:${GAP}[A-Z0-9]){10,30})`, "i");
/** A country's two letters and two digits where a word begins; what follows is measured by the country's own length. */
const START = new RegExp(`(?<![A-Za-z0-9])${NOT_AN_ID}[A-Z]{2}[ \\t]?\\d{2}(?=[ \\t.\u00b7-]*[A-Z0-9])`, "gi");
/** "Betaald van uw rekening NL20 …": the customer's own account, as in a direct debit (directDebitClaim). */
const THEIR_OWN = /(?:van|from|von) (?:uw|your|ihrem|je) (?:bank)?(?:rekening|account|konto)/i;

/** A page or an account as one run in capitals, without blanks or the marks an account is grouped with. */
export const bare = (s: string): string => hyphens(s).replace(/[\s.\u00b7-]+/g, "").toUpperCase();
const cut = (run: string): string => { const len = IBAN_LENGTHS[run.slice(0, 2)]; return len && run.length >= len ? run.slice(0, len) : run; };

/** Every whole and right account on the page, once each, with or without a label. */
export function accountsPrinted(printed: string): string[] {
  const text = hyphens(printed);
  const found = new Set<string>();
  for (const m of text.matchAll(START)) {
    const len = IBAN_LENGTHS[bare(m[0]).slice(0, 2)];
    if (!len) continue;
    let run = "", i = m.index, gap = 0;
    for (; i < text.length && run.length < len; i++) {
      const ch = text[i]!;
      if (/[A-Za-z0-9]/.test(ch)) { run += ch.toUpperCase(); gap = 0; } else if (/[ \t.\u00b7-]/.test(ch) && ++gap <= 3) continue; else break;
    }
    // It ends where the account ends: a longer run of letters and digits is another number.
    if (run.length === len && !/[A-Za-z0-9]/.test(text[i] ?? "") && ibanValid(run)) found.add(run);
  }
  return [...found];
}

/** The account to pay: the one behind the word IBAN, else the only one the page prints, else "". */
export function accountToPay(printed: string): string {
  const text = hyphens(printed);
  const m = LABELLED.exec(text);
  if (m) return cut(bare(m[1]!));
  const all = accountsPrinted(text);
  return all.length === 1 && !THEIR_OWN.test(text) && !directDebitClaim(text) ? all[0]! : "";
}
