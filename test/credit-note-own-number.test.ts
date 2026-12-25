// The pilot walk, 22 Dec 2026, item 17: a credit note took the number of the invoice it credits (so it was called that
// invoice's copy) and stood among the amounts owed. Its own number is its number; the invoice it credits is named beside
// it; an ordinary invoice reads as it did.
import { describe, expect, it } from "vitest";
import { creditedInvoiceNo, parseApFallback } from "../src/ap/reading.js";
import { pdfText } from "../src/ap/pdfText.js";
import { DE, EN, NL } from "./fakes/apInvoices.js";
import { render } from "./fakes/pdf.js";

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

// 24 Dec 2026 (review): a bill's number in groups is read whole, so the credit note that names it must read the same one.
describe("a number printed in groups", () => {
  const note = (...ls: string[]) => ["Kantoorvakhandel Pronk B.V.", ...ls, "Totaal € -12,10"].join("\n");
  it.each<[string[], string, string]>([
    [["Creditnota", "Creditnotanummer: CN-7", "Betreft factuur 2026 0452"], "CN-7", "2026 0452"],
    [["Creditnota", "Creditnotanummer: 2026 0031", "Betreft factuur KP 2026/3317"], "2026 0031", "KP 2026/3317"],
    [["Creditnota 2026 0031", "Betreft factuurnummer: 2026 0452 van 3 november 2026"], "2026 0031", "2026 0452"],
    [["CREDIT NOTE KP 2026/3400", "Invoice number: KP 2026/3317"], "KP 2026/3400", "KP 2026/3317"],
    [["Gutschrift", "Gutschriftsnummer: GS 2026-12", "Zu Rechnung Nr. 2026 04 118 vom 3.11.2026"], "GS 2026-12", "2026 04 118"],
  ])("%j", (ls, own, of) => {
    expect(parseApFallback(note(...ls)).invoice_no).toBe(own);
    expect(creditedInvoiceNo(note(...ls))).toBe(of);
  });
  it.each<[string[], string]>([
    [["CREDIT NOTE", "FOR INVOICE NO 4471"], "4471"], [["CREDITNOTA", "BETREFT FACTUUR VAN 03-11-2026", "FACTUURNUMMER: ZV-4471"], "ZV-4471"], [["CREDITNOTA", "BETREFT FACTUUR MEI 2026", "FACTUURNUMMER: ZV-4471"], "ZV-4471"],
    [["Creditnota", "Betreft factuur 4471 12 stuks retour"], "4471"], [["CREDIT NOTE EUR 121.00", "CREDIT NOTE", "For invoice EUR 121.00"], ""], [["CREDIT NOTE PAGE 100", "CREDIT NOTE", "For invoice 4471"], "4471"],
  ])("no word, date or amount is taken for one: %j", (ls, of) => {
    expect(creditedInvoiceNo(note(...ls))).toBe(of);
    expect(parseApFallback(note(...ls)).invoice_no).toBe("");
  });
  it.each(["Factuurnummer: 2026 0452", "Factuur 2026 0452", "Factuurnummer: 2026 0452   Factuurdatum: 3 november 2026", "Factuur 2026 0452 van 3 november 2026", "Factuurnummer: 2026 0452 Factuurdatum: 3 november 2026", "Factuurnummer 2026 0452 Klantnr. 88", "Invoice number: 2026 0452 Invoice date: 3 November 2026", "Factuurnummer: 2026 0452 | Datum: 03-11-2026"])("the bill reads the same: %s", (line) => {
    expect(parseApFallback(`Kantoorvakhandel Pronk B.V.\n${line}\nTotaal te betalen € 12,10`).invoice_no).toBe("2026 0452");
  });
  // A real PDF's two columns come out as one line with one blank between them, so the bill was "2026" and its credit note's "2026 0452".
  it("a bill whose number and date stand beside each other in a PDF", async () => {
    const pdf = await render((d) => { d.text("Kantoorvakhandel Pronk B.V.", 50, 60); d.text("Factuurnummer: 2026 0452", 50, 100, { lineBreak: false }); d.text("Factuurdatum: 3 november 2026", 300, 100, { lineBreak: false }); d.text("Totaal te betalen \u20ac 12,10", 50, 140); });
    const { text } = await pdfText(pdf);
    expect(text).toContain("Factuurnummer: 2026 0452 Factuurdatum: 3 november 2026");
    expect(parseApFallback(text).invoice_no).toBe("2026 0452");
  });
  it.each([["Factuurnummer: 4471 12 stuks retour", "4471"], ["Factuurnummer: 4471 Datum: 03-11-2026", "4471"], ["Factuurnummer DATUM 2026-11-03 Klantnummer 4410", ""]])("other words after it are no label: %s", (line, no) => {
    expect(parseApFallback(`Kantoorvakhandel Pronk B.V.\n${line}\nTotaal te betalen € 12,10`).invoice_no).toBe(no);
  });
});
