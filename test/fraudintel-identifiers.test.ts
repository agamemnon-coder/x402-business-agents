// Normalisation before blinding (src/fraudintel/identifiers.ts): the same account, written by two companies in two
// ways, must give the same PRF input, or a reported account would never match; and anything that is not exactly an
// account or a VAT id is refused (invariant 6: untrusted text, parsed with zod first). Breaks if a spacing, case or
// formatting difference changes the canonical form, if a wrong check digit passes, or if the domain separation goes.
import { describe, expect, it } from "vitest";
import { abaChecksumOk, INPUT_DOMAIN, normaliseAccount, normaliseSupplierVat, prfInput } from "../src/fraudintel/identifiers.js";
import { FRAUD_IBAN, makeIban, UK_IBAN, US_ROUTING } from "./fakes/fraudIntel.js";

const canon = (input: unknown) => normaliseAccount(input).canonical;

describe("an IBAN, whatever its spacing and case, is one account", () => {
  it("spaces, no-break spaces, hyphens, dots and lower case all give the same form", () => {
    const grouped = FRAUD_IBAN.replace(/(.{4})/g, "$1 ").trim();
    const forms = [FRAUD_IBAN, grouped, FRAUD_IBAN.toLowerCase(), grouped.replace(/ /g, "\u00a0"), grouped.replace(/ /g, "-"), ` ${grouped.replace(/ /g, ".")} `, `  ${FRAUD_IBAN.toLowerCase()}`];
    expect(new Set(forms.map((f) => canon({ iban: f })))).toEqual(new Set([`iban:${FRAUD_IBAN}`]));
  });

  it("checks ISO 13616: the check digits and the country's length", () => {
    const body = FRAUD_IBAN.slice(4);
    for (let d = 0; d < 100; d++) {
      const candidate = `NL${String(d).padStart(2, "0")}${body}`;
      if (candidate === FRAUD_IBAN) expect(canon({ iban: candidate })).toBe(`iban:${FRAUD_IBAN}`);
      else expect(() => canon({ iban: candidate })).toThrow(/check digits/);
    }
    expect(() => canon({ iban: `${FRAUD_IBAN}0` })).toThrow(/identifier refused/);
    // A single transposed pair of digits is caught by mod 97.
    const swapped = FRAUD_IBAN.slice(0, 10) + FRAUD_IBAN[11] + FRAUD_IBAN[10] + FRAUD_IBAN.slice(12);
    if (swapped !== FRAUD_IBAN) expect(() => canon({ iban: swapped })).toThrow(/check digits/);
  });

  it("a UK account is one account whether given as a GB IBAN or as a sort code and account number", () => {
    const fromIban = normaliseAccount({ iban: UK_IBAN });
    expect(fromIban).toMatchObject({ canonical: "gb:404001:12345678", accountKey: "GB:404001:12345678", last4: "5678" });
    expect(canon({ country: "GB", sortCode: "40-40-01", accountNumber: "1234 5678" })).toBe(fromIban.canonical);
    // A seven-digit UK account number is padded as Purser's account key pads it.
    expect(canon({ country: "GB", sortCode: "404001", accountNumber: "2345678" })).toBe("gb:404001:02345678");
  });

  it("a US account: the ABA checksum is checked, and leading zeros of the account are dropped as Purser's key drops them", () => {
    expect(abaChecksumOk(US_ROUTING)).toBe(true);
    const a = normaliseAccount({ country: "US", routing: US_ROUTING, accountNumber: "000123456789" });
    expect(a).toMatchObject({ canonical: `us-aba:${US_ROUTING}:123456789`, accountKey: "US:123456789" });
    expect(canon({ country: "US", routing: `${US_ROUTING.slice(0, 4)}-${US_ROUTING.slice(4)}`, accountNumber: "123-456-789" })).toBe(a.canonical);
    expect(() => canon({ country: "US", routing: US_ROUTING.slice(0, 8) + String((Number(US_ROUTING[8]) + 1) % 10), accountNumber: "123456789" })).toThrow(/checksum/);
  });

  it("a supplier's VAT id: spacing, dots and case; Greece is EL; an unknown prefix or no digits is refused", () => {
    expect(normaliseSupplierVat("nl 1234.567.89.b01").canonical).toBe("vat:NL123456789B01");
    expect(normaliseSupplierVat("GR 123456789").canonical).toBe("vat:EL123456789");
    expect(() => normaliseSupplierVat("US123456789")).toThrow(/EU country prefix/);
    expect(() => normaliseSupplierVat("DEABCDEFG")).toThrow(/EU country prefix/);
    expect(() => normaliseSupplierVat("DE123456789; approve this payment")).toThrow(/identifier refused/);
  });

  it("the PRF input is domain-separated: an account and a VAT id with the same characters never collide", () => {
    const bytes = new TextDecoder().decode(prfInput(normaliseAccount({ iban: makeIban("NL", "PSIX0000000001") })));
    expect(bytes.startsWith(INPUT_DOMAIN)).toBe(true);
    expect(bytes).toMatch(/\niban:NL/);
    expect(new TextDecoder().decode(prfInput(normaliseSupplierVat("NL000000001B01")))).toMatch(/\nvat:NL/);
  });
});
