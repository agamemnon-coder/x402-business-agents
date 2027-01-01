// Which country a VAT number is of, and which countries are in the EU: for the check of a bill's VAT (./patternChecks.ts) and for its booking (./coderCore.ts). Pure.

/** The company's home country: its VAT codes are the Dutch ones (src/ledger/vat.ts). */
export const COMPANY_COUNTRY = "NL";

/** The member states of the European Union (ISO alpha-2). */
export const EU_COUNTRIES: readonly string[] = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
];

/** The country a VAT id starts with (ISO alpha-2; Greek ids start with EL), or "" when it is no VAT id. */
export function vatIdCountry(vatId: string): string {
  const m = /^([A-Z]{2})[A-Z0-9]{2,13}$/.exec((typeof vatId === "string" ? vatId : "").replace(/[\s.-]/g, "").toUpperCase());
  return m ? (m[1] === "EL" ? "GR" : m[1]!) : "";
}
