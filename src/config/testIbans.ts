// The test IBANs a sandbox company of Purser Cloud may use, and the only ones (the pilot sandbox, 10 Dec 2026;
// docs/pilot/sandbox.md). Data only, no import of the engine: the cloud Worker checks a typed IBAN against this list
// before anything is filed, and the engine blocks an invoice whose IBAN is not on it (src/engine/host.ts, sandbox).
//
// Every entry is a published example IBAN: the IBAN registry's and the banks' own documentation examples, and the ones
// the /try demo already uses (its suppliers on file, src/config/payees.ts; its new suppliers and the attacker's account,
// src/try/scenarios/blocks.ts). None is anyone's account that Purser knows of; all pass the mod-97 check
// (test/pilot-sandbox.test.ts holds that). A real company's IBAN is never added here.
import { ALLOWLISTED_PAYEES } from "./payees.js";

/** A published example IBAN, with where it comes from (for the console's list and the docs). */
export interface TestIban { iban: string; country: string; source: string }

export const TEST_IBANS: readonly TestIban[] = [
  ...ALLOWLISTED_PAYEES.map((p) => ({ iban: p.iban, country: p.countryCode, source: `the /try demo's supplier on file (${p.name})` })),
  { iban: "GB33BUKB20201555555555", country: "GB", source: "the /try demo's new English supplier (an example IBAN)" },
  { iban: "NL91ABNA0417164300", country: "NL", source: "the /try demo's new Dutch supplier (the IBAN registry's example)" },
  { iban: "DE75512108001245126199", country: "DE", source: "the /try demo's new German supplier (an example IBAN)" },
  { iban: "DE44500105175407324931", country: "DE", source: "the /try demo's attacker account (an example IBAN)" },
  { iban: "AT611904300234573201", country: "AT", source: "the IBAN registry's example for Austria" },
  { iban: "BE68539007547034", country: "BE", source: "the IBAN registry's example for Belgium" },
  { iban: "BE71096123456769", country: "BE", source: "the EPC's example for Belgium" },
  { iban: "DE12500105170648489890", country: "DE", source: "a bank's documentation example for Germany" },
  { iban: "DK5000400440116243", country: "DK", source: "the IBAN registry's example for Denmark" },
  { iban: "ES9121000418450200051332", country: "ES", source: "the IBAN registry's example for Spain" },
  { iban: "FI2112345600000785", country: "FI", source: "the IBAN registry's example for Finland" },
  { iban: "FR1420041010050500013M02606", country: "FR", source: "the IBAN registry's example for France" },
  { iban: "GB29NWBK60161331926819", country: "GB", source: "the IBAN registry's example for the United Kingdom" },
  { iban: "IE29AIBK93115212345678", country: "IE", source: "the IBAN registry's example for Ireland" },
  { iban: "IT60X0542811101000000123456", country: "IT", source: "the IBAN registry's example for Italy" },
  { iban: "LU280019400644750000", country: "LU", source: "the IBAN registry's example for Luxembourg" },
  { iban: "NL20INGB0001234567", country: "NL", source: "a bank's documentation example for the Netherlands" },
  { iban: "NL39RABO0300065264", country: "NL", source: "a bank's documentation example for the Netherlands" },
  { iban: "PL61109010140000071219812874", country: "PL", source: "the IBAN registry's example for Poland" },
  { iban: "PT50000201231234567890154", country: "PT", source: "the IBAN registry's example for Portugal" },
  { iban: "SE4550000000058398257466", country: "SE", source: "the IBAN registry's example for Sweden" },
];

const SET = new Set(TEST_IBANS.map((t) => t.iban));

/** An IBAN as compared: no white space, upper case. */
export const plainIban = (iban: string): string => iban.replace(/\s+/g, "").toUpperCase();

/** Whether an IBAN is one of the published test IBANs above (white space and case do not matter). */
export function isTestIban(iban: string): boolean {
  return SET.has(plainIban(iban));
}

/** What a sandbox company is told when it gives another IBAN. */
export const REAL_IBAN_REFUSED = "a sandbox company takes test IBANs only (the published example IBANs on GET /v1/sandbox); a real account number is never used in a sandbox, and nothing was filed";
