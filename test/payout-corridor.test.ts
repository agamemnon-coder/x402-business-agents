// P13-024: the CFO limits where supplier payouts may go: the bank countries, the currencies and the rails (LOCAL or
// SWIFT). Empty is no limit (as before). Narrowing tightens (no passkey needed beyond the change itself); widening,
// clearing or anything unreadable loosens and needs the CFO's passkey. A stored value that cannot be read refuses
// every payout (fails closed). The plan and the execution both check it (test/payouts-plan-refusals.test.ts,
// test/supplier-payment-holds.test.ts).
import { describe, expect, it } from "vitest";
import { bankCountries, corridorListProblem, corridorLoosens, corridorRefusal, PAYOUT_COUNTRIES_KEY, PAYOUT_CURRENCIES_KEY, PAYOUT_METHODS_KEY } from "../src/policy/corridorRule.js";
import { loosens } from "../src/policy/loosens.js";

const NONE = { countries: "", currencies: "", methods: "" };
const US_ACH = { country: "US", currency: "USD", method: "LOCAL" as const };

describe("payout corridors (P13-024)", () => {
  it("no limit set: every corridor is allowed, as before", () => {
    expect(corridorRefusal(NONE, US_ACH)).toBeNull();
  });

  it("refuses a bank country, a currency or a rail the CFO did not allow, naming it and what is allowed", () => {
    expect(corridorRefusal({ ...NONE, countries: "DE,NL" }, US_ACH)).toBe("the CFO policy pays suppliers' banks only in DE, NL, not in US");
    expect(corridorRefusal({ ...NONE, currencies: "EUR" }, US_ACH)).toBe("the CFO policy pays suppliers only in EUR, not in USD");
    expect(corridorRefusal({ ...NONE, methods: "SWIFT" }, US_ACH)).toBe("the CFO policy pays suppliers only by SWIFT, not by LOCAL");
    expect(corridorRefusal({ countries: "US,DE", currencies: "USD,EUR", methods: "LOCAL" }, US_ACH)).toBeNull();
  });

  it("a stored value it cannot read refuses every payout (fails closed)", () => {
    expect(corridorRefusal({ ...NONE, countries: "usa" }, US_ACH)).toMatch(/^the CFO policy's payout countries cannot be read/);
    expect(corridorRefusal({ ...NONE, methods: "WIRE" }, US_ACH)).toMatch(/^the CFO policy's payout rails cannot be read/);
  });

  it("checks what the CFO sets: codes of the right shape, each once; empty is no limit", () => {
    expect(corridorListProblem(PAYOUT_COUNTRIES_KEY, "DE,NL")).toBeNull();
    expect(corridorListProblem(PAYOUT_COUNTRIES_KEY, "")).toBeNull();
    expect(corridorListProblem(PAYOUT_COUNTRIES_KEY, "DEU")).toMatch(/is no bank country/);
    expect(corridorListProblem(PAYOUT_CURRENCIES_KEY, "EUR,EUR")).toMatch(/named twice/);
    expect(corridorListProblem(PAYOUT_METHODS_KEY, "LOCAL,SEPA")).toMatch(/is no rail/);
    expect(corridorListProblem("payout.other", "DE")).toBeNull();
  });

  it("an account's countries: the IBAN's (where the money lands) and the BIC's, each checked; none known refuses a limit", () => {
    expect(bankCountries("DE89 3704 0044 0532 0130 00", "COBADEFFXXX")).toEqual(["DE"]);
    expect(bankCountries("NL91ABNA0417164300", "COBADEFF")).toEqual(["NL", "DE"]);
    expect(bankCountries(null, "COBADEFFXXX")).toEqual(["DE"]);
    expect(bankCountries("", "")).toEqual([""]);
    expect(bankCountries("not an iban", "no bic")).toEqual([""]);
    expect(corridorRefusal({ ...NONE, countries: "DE" }, { country: "", currency: "EUR", method: "LOCAL" })).toBe("the CFO policy pays suppliers' banks only in DE, not in (none)");
  });

  it("narrowing tightens; widening, clearing or anything unreadable loosens (the CFO's passkey)", () => {
    const l = (from: string, to: string, key = PAYOUT_COUNTRIES_KEY) => corridorLoosens(key, from, to);
    expect(l("", "DE,NL")).toBe(false);
    expect(l("DE,NL", "DE")).toBe(false);
    expect(l("DE", "DE,NL")).toBe(true);
    expect(l("DE", "")).toBe(true);
    expect(l("DE", "xx")).toBe(true);
    expect(l("LOCAL,SWIFT", "LOCAL", PAYOUT_METHODS_KEY)).toBe(false);
    expect(l("LOCAL", "LOCAL,SWIFT", PAYOUT_METHODS_KEY)).toBe(true);
    expect(corridorLoosens("payout.other", "", "DE")).toBeNull();
    // Leaving a value that cannot be read (it refused every payout) needs the passkey, whatever it is set to.
    expect(l("usa", "DE")).toBe(true);
    expect(l("usa", "")).toBe(true);
    // The CFO policy's own loosens() decides the same, so the phone can only tighten.
    expect(loosens({ key: PAYOUT_CURRENCIES_KEY, from: "EUR", to: "EUR,USD" })).toBe(true);
    expect(loosens({ key: PAYOUT_CURRENCIES_KEY, from: "EUR,USD", to: "EUR" })).toBe(false);
  });
});
