// One account, one IBAN (29 Dec 2026). In a sandbox company a supplier has one published test IBAN (src/config/testIbans.ts),
// and the IBAN alone says which account that is. What stands beside it on an invoice or a request must be that same
// account written another way: the account number or the bank's code that the IBAN itself holds, or its own bank's BIC.
// Anything else is a second account, and it is refused as it is filed (src/engine/host.ts). Pure: no imports.

/** The account as a reading or a request gives it. */
export interface GivenAccount { iban?: string | null | undefined; accountNumber?: string | null | undefined; routingType?: string | null | undefined; routingValue?: string | null | undefined; bic?: string | null | undefined }

/** The finding on the invoice, and the code a typed one is refused with. */
export const SECOND_ACCOUNT_FINDING = "sandbox_second_account" as const;

const plain = (s: string | null | undefined) => (s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const noZeros = (s: string) => s.replace(/^0+/, "");
/** Where the account number starts and ends in the IBAN after its country and check digits, by country (the IBAN registry); the check digits after it are not part of it. */
const NUMBER_AT: Record<string, readonly [from: number, to: number]> = {
  AT: [5, 16], BE: [3, 10], CH: [5, 17], DE: [8, 18], DK: [4, 13], ES: [10, 20], FI: [3, 13], FR: [10, 21], GB: [10, 18], IE: [10, 18],
  IT: [11, 23], LU: [3, 16], NL: [4, 14], PL: [8, 24], PT: [8, 19], SE: [3, 19],
};
/** Countries whose IBAN names the bank by the four letters its BIC starts with. */
const BANK_LETTERS = /^(GB|IE|NL)/;

/** Whether an account number is the one inside the IBAN: the number itself, with its check digits, or all that follows the IBAN's own four. */
function sameNumber(iban: string, number: string): boolean {
  const all = iban.slice(4), at = NUMBER_AT[iban.slice(0, 2)];
  return number === all || number === iban || (!!at && [all.slice(at[0], at[1]), all.slice(at[0])].some((x) => noZeros(x) === noZeros(number)));
}
/** Whether a bank's code is the one inside the IBAN: a British or Irish sort code at its own place, elsewhere what stands before the account number. */
function sameBank(iban: string, type: string, code: string): boolean {
  const all = iban.slice(4), land = iban.slice(0, 2), at = NUMBER_AT[land];
  if (type && !(type === "sort_code" && /^(GB|IE)$/.test(land))) return false;
  if (/^(GB|IE)$/.test(land)) return code === all.slice(4, 10);
  // Italy puts one check letter before the bank's code.
  const before = at ? all.slice(land === "IT" ? 1 : 0, at[0]) : "";
  return code.length >= 3 && before.startsWith(code);
}

/** What stands beside the IBAN and is not that same account, in words; null when there is no IBAN or nothing else. */
export function besideIban(a: GivenAccount): string | null {
  const iban = plain(a.iban), number = plain(a.accountNumber), code = plain(a.routingValue), bic = plain(a.bic);
  if (!iban) return null;
  if (number && !sameNumber(iban, number)) return "another account number";
  if (code && !sameBank(iban, a.routingType ?? "", code)) return "the code of another bank";
  // "not given" is what Purser prints on a typed invoice without one: eight letters, and no bank's.
  if (bic !== "NOTGIVEN" && /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic) && (bic.slice(4, 6) !== iban.slice(0, 2) || (BANK_LETTERS.test(iban) && bic.slice(0, 4) !== iban.slice(4, 8)))) return "the BIC of another bank";
  return null;
}

/** The refusal in words. `then`: what it means for this invoice or supplier. */
export const secondAccountWords = (beside: string, then: string): string =>
  `beside the test IBAN stands ${beside}: in a sandbox company a supplier has one account, its IBAN alone, so ${then}`;
