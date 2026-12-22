// An account as a SEPA file takes it: the characters of a name, the shape of a BIC, and why a typed account is not taken as
// the company's own (src/payouts/bankFile.ts, src/payouts/ownBank.ts). Pure: the cloud's route asks the same question
// before it asks anyone for a passkey (cloud/src/engine/routes.ts), and the Worker carries no engine code for it.
import { isTestIban, plainIban } from "../config/testIbans.js";
import { ibanValid } from "./iban.js";

/** A BIC as a SEPA file takes it: 8 or 11 characters. */
export const BANK_FILE_BIC = /^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/;

/**
 * The SEPA character set (EPC guidance: a-z A-Z 0-9 / - ? : ( ) . , ' + space): letters with marks lose them, ß becomes
 * ss, anything else a space; at most `max` characters. A supplier's name and reference are data, never markup.
 */
export function sepaText(s: string, max: number): string {
  const t = s.replace(/ß/g, "ss").replace(/[ÄÆ]/g, "Ae").replace(/[äæ]/g, "ae").replace(/Ö/g, "Oe").replace(/ö/g, "oe").replace(/Ü/g, "Ue").replace(/ü/g, "ue")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ").replace(/\s+/g, " ").trim();
  return t.slice(0, max).trim();
}

/** Why these three values are not taken as the company's own account, or null: read before anyone is asked for a passkey, and again when it is set. */
export function ownAccountProblem(a: { name: string; iban: string; bic: string }): string | null {
  const iban = plainIban(a.iban);
  if (!sepaText(a.name, 70)) return "the account's name is missing: letters and digits, as your bank has it";
  if (!ibanValid(iban)) return "this is not a valid IBAN: check the number";
  if (!isTestIban(iban)) return "Purser takes test IBANs only for now: use one of the published example IBANs. A real account number is never used in the pilot, and nothing was saved";
  return BANK_FILE_BIC.test(plainIban(a.bic)) ? null : "this is not a BIC: 8 or 11 letters and digits, such as ABNANL2A";
}
