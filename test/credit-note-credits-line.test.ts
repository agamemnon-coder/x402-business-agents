// A credit note with "Invoice number: …" for its own number and "Credits invoice: …" for the one it credits (27 Dec 2026,
// the pilot walk of a web shop): it kept neither number apart, so it stood in the list without one. Refusals first.
import { describe, expect, it } from "vitest";
import { creditNumbers } from "../src/ap/creditNo.js";
import { parseApFallback } from "../src/ap/reading.js";

const note = (...lines: string[]) => ["Search Ads Example Ltd", ...lines, "Invoice date: 2027-01-18", "Total due EUR -220.00"].join("\n");

describe("a credit note that says which invoice it credits", () => {
  it("has no number of its own when the only one is the credited invoice's", () => {
    expect(creditNumbers(note("CREDIT NOTE", "Credits invoice: ADS-12"))).toEqual({ own: "", credits: "ADS-12" });
    expect(creditNumbers(note("CREDIT NOTE", "Invoice number: ADS-12", "Credits invoice: ADS-12"))).toEqual({ own: "", credits: "ADS-12" });
    expect(creditNumbers(note("CREDIT NOTE", "Invoice number: ADS-12"))).toEqual({ own: "", credits: "ADS-12" });
  });
  it.each([
    ["CREDIT NOTE", "Invoice number: ADS-77", "Credits invoice: ADS-12"],
    ["CREDIT NOTE", "Invoice number: ADS-77", "This note credits our invoice ADS-12"],
    ["CREDIT NOTE", "Invoice number: ADS-77", "Corrects invoice no. ADS-12"],
    ["Creditnota", "Factuurnummer: ADS-77", "Crediteert factuur ADS-12"],
    ["Gutschrift", "Rechnungsnummer: ADS-77", "Storniert Rechnung ADS-12"],
  ])("%s, %s, %s: its own number, and the other as credited", (...lines) => {
    expect(creditNumbers(note(...lines))).toEqual({ own: "ADS-77", credits: "ADS-12" });
    expect(parseApFallback(note(...lines)).invoice_no).toBe("ADS-77");
  });
  it("is not read at all on an invoice", () => {
    expect(creditNumbers(note("INVOICE", "Invoice number: ADS-77", "Credits invoice: ADS-12"))).toBeNull();
  });
});
