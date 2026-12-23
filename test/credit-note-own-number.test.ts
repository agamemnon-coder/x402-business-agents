// The pilot walk, 22 Dec 2026, item 17: a credit note took the number of the invoice it credits (so it was called that
// invoice's copy) and stood among the amounts owed. Its own number is its number; the invoice it credits is named beside
// it; an ordinary invoice reads as it did.
import { describe, expect, it } from "vitest";
import { creditedInvoiceNo, parseApFallback } from "../src/ap/reading.js";
import { DE, EN, NL } from "./fakes/apInvoices.js";

const NOTES: Record<string, [text: string, own: string, of: string]> = {
  "English, the invoice named first": ["Bergtex Textil GmbH\nCREDIT NOTE\nInvoice number: BTX-2026-21\nCredit note number: CN-2026-004\nTotal credit EUR 121.00", "CN-2026-004", "BTX-2026-21"],
  "English, the number on the heading": ["Bergtex Textil GmbH\nCREDIT NOTE CN-2026-005\nFor invoice BTX-2026-21\nTotal credit EUR 121.00", "CN-2026-005", "BTX-2026-21"],
  "English, original invoice after it": ["Bergtex Textil GmbH\nCredit note no. CN-9\nOriginal invoice: BTX-2026-21\nTotal credit EUR 121.00", "CN-9", "BTX-2026-21"],
  "Dutch, betreft factuur": ["Zeeland Verpakkingen B.V.\nCreditnota\nBetreft factuurnummer: ZV-4471\nCreditnotanummer: CN-77\nCreditbedrag € -121,00", "CN-77", "ZV-4471"],
  "Dutch, a creditfactuur": ["Zeeland Verpakkingen B.V.\nCreditfactuur\nCreditfactuurnummer: CF-12\nCredit op factuur ZV-4471\nTotaal € -121,00", "CF-12", "ZV-4471"],
  "Dutch, its own number under Factuurnummer": ["Zeeland Verpakkingen B.V.\nCreditfactuur\nFactuurnummer: CF-13\nBetreft factuur ZV-4471\nTotaal € -121,00", "CF-13", "ZV-4471"],
  "German": ["Lagerhaus Nord GmbH\nGutschrift\nZu Rechnung Nr. LN-2026-0815\nGutschriftsnummer: GS-2026-12\nGutschriftbetrag -238,00 EUR", "GS-2026-12", "LN-2026-0815"],
  "German, Rechnungsnummer first": ["Lagerhaus Nord GmbH\nGutschrift GS-2026-13\nRechnungsnummer: LN-2026-0815\nGutschriftbetrag -238,00 EUR", "GS-2026-13", "LN-2026-0815"],
};

describe("a credit note's own number", () => {
  it.each(Object.entries(NOTES))("%s", (_what, [text, own, of]) => {
    expect(parseApFallback(text).invoice_no).toBe(own);
    expect(creditedInvoiceNo(text)).toBe(of);
  });

  it("never the credited invoice's: with no number of its own it has none, and a person looks", () => {
    const text = "Bergtex Textil GmbH\nCREDIT NOTE\nFor invoice BTX-2026-21\nTotal credit EUR 121.00";
    expect(parseApFallback(text).invoice_no).toBe("");
    expect(creditedInvoiceNo(text)).toBe("BTX-2026-21");
  });

  it("one that names no invoice credits none", () => {
    expect(creditedInvoiceNo("Bergtex Textil GmbH\nCREDIT NOTE CN-1\nTotal credit EUR 121.00")).toBe("");
  });

  it("an ordinary invoice reads as before, also when it mentions a credit note", () => {
    expect([EN, NL, DE].map((x) => parseApFallback(x).invoice_no)).toEqual(["BTX-2026-21", "ZV-4471", "LN-2026-0815"]);
    expect([EN, NL, DE].map(creditedInvoiceNo)).toEqual(["", "", ""]);
    expect(parseApFallback(`${EN}\nLess credit note CN-3 of October`).invoice_no).toBe("BTX-2026-21");
  });
});
