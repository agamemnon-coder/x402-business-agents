// 24 Dec 2026, a pilot firm's own invoices: two VAT rates, shipping, a discount and statiegeld are ordinary on Dutch
// invoices, and "subtotal plus VAT is not the total" blocked every one of them. Code adds up every labelled line the
// document prints between its subtotal and its total, to the cent. Refusals first: a cent off, a line nobody can name, or
// a figure the document does not print leaves the invoice blocked, as before.
import { describe, expect, it } from "vitest";
import { invoiceCase } from "../src/ap/checks.js";
import { answerTool, codeFindings, type InvoiceCase } from "../src/ap/checkerCore.js";
import { parseApFallback, printedTotals, readingCheck, type ApReading } from "../src/ap/reading.js";
import { openDb } from "../src/db/open.js";
import { bookedLines } from "../src/ap/changeBooking.js";
import { apVat } from "../src/erp/source.js";
import type { ApInvoiceRow } from "../src/ap/store.js";

const bill = (block: string) => `Zeeland Verpakkingen B.V.
Factuur
Factuurnummer: ZV-4471
Factuurdatum: 03-11-2026
${block}
IBAN: NL91 ABNA 0417 1643 00
Betalingskenmerk: ZV-4471`;
const db = openDb(":memory:");
const caseOf = (text: string, over: Partial<ApReading> = {}): InvoiceCase => invoiceCase(db, { ...parseApFallback(text), ...over }, text, { docSha: "d".repeat(64), now: new Date("2026-11-04T10:00:00Z") });
const codes = (text: string, over: Partial<ApReading> = {}) => codeFindings(caseOf(text, over)).map((f) => f.code);

/** Every one of these adds up to the cent, on lines that say what they are. */
const RIGHT: [string, string, { tax: string; total: string }][] = [
  ["two VAT rates", "Subtotaal € 220,00\nBTW 9% over € 120,00 € 10,80\nBTW 21% over € 100,00 € 21,00\nTotaal te betalen € 251,80", { tax: "31.80", total: "251.80" }],
  ["two VAT rates, written before the word", "Totaal excl. btw € 220,00\n9% btw € 10,80\n21% btw € 21,00\nTotaal incl. btw € 251,80", { tax: "31.80", total: "251.80" }],
  ["two rates and their total", "Subtotaal € 100,00\nBTW 9% € 5,00\nBTW 21% € 10,00\nTotaal BTW € 15,00\nTotaal € 115,00", { tax: "15.00", total: "115.00" }],
  ["a subtotal for each rate", "Subtotaal 9% € 120,00\nSubtotaal 21% € 100,00\nBTW 9% € 10,80\nBTW 21% € 21,00\nTotaal € 251,80", { tax: "31.80", total: "251.80" }],
  ["shipping", "Subtotaal € 100,00\nVerzendkosten € 6,95\nBTW 21% € 22,46\nTotaal € 129,41", { tax: "22.46", total: "129.41" }],
  ["shipping after the VAT", "Subtotal EUR 100.00\nVAT 21% EUR 21.00\nShipping EUR 6.95\nTotal due EUR 127.95", { tax: "21.00", total: "127.95" }],
  ["a discount with a minus", "Subtotaal € 100,00\nKorting € -10,00\nBTW 21% € 18,90\nTotaal € 108,90", { tax: "18.90", total: "108.90" }],
  ["a discount without one", "Subtotaal € 100,00\nKorting 10% € 10,00\nBTW 21% € 18,90\nTotaal € 108,90", { tax: "18.90", total: "108.90" }],
  ["a discount and the subtotal after it", "Subtotaal € 100,00\nKorting € 10,00\nTotaal excl. btw € 90,00\nBTW 21% € 18,90\nTotaal incl. btw € 108,90", { tax: "18.90", total: "108.90" }],
  ["statiegeld", "Subtotaal € 100,00\nBTW 21% € 21,00\nStatiegeld € 4,50\nTotaal te betalen € 125,50", { tax: "21.00", total: "125.50" }],
  ["statiegeld given back", "Subtotaal € 100,00\nBTW 21% € 21,00\nRetour statiegeld € -4,50\nTotaal te betalen € 116,50", { tax: "21.00", total: "116.50" }],
  ["a down payment", "Subtotaal € 100,00\nBTW 21% € 21,00\nAanbetaling € 50,00\nTe betalen € 71,00", { tax: "21.00", total: "71.00" }],
  ["everything at once", "Subtotaal € 220,00\nKorting € 20,00\nVerzendkosten € 6,95\nBTW 9% € 9,82\nBTW 21% € 20,46\nStatiegeld € 1,00\nTotaal te betalen € 238,23", { tax: "30.28", total: "238.23" }],
  ["German", "Zwischensumme 100,00 EUR\nVersandkosten 6,95 EUR\nMwSt. 19% 20,32 EUR\nGesamtbetrag 127,27 EUR", { tax: "20.32", total: "127.27" }],
];

/** None of these may pass. */
const WRONG: [string, string][] = [
  ["one cent off", "Subtotaal € 100,00\nVerzendkosten € 6,95\nBTW 21% € 22,46\nTotaal € 129,42"],
  ["one cent off, two rates", "Subtotaal € 220,00\nBTW 9% € 10,80\nBTW 21% € 21,00\nTotaal € 251,81"],
  ["a wrong total", "Subtotaal € 100,00\nBTW 21% € 21,00\nTotaal te betalen € 1.210,00"],
  ["a VAT line that does not fit", "Subtotaal € 220,00\nBTW 9% € 10,80\nBTW 21% € 21,00\nTotaal € 230,79"],
  ["a line that does not say what it is, which makes it fit", "Subtotaal € 100,00\nDiversen € 6,95\nBTW 21% € 22,46\nTotaal € 129,41"],
  ["a figure with no label at all, which makes it fit", "Subtotaal € 100,00\n€ 6,95\nBTW 21% € 22,46\nTotaal € 129,41"],
  ["a line that only mentions shipping", "Subtotaal € 100,00\nZie onze verzendkosten € 6,95\nBTW 21% € 22,46\nTotaal € 129,41"],
  ["rates that are not their printed total", "Subtotaal € 100,00\nBTW 9% € 5,00\nBTW 21% € 10,00\nTotaal BTW € 16,00\nTotaal € 116,00"],
  ["a second subtotal that is not the sum so far", "Subtotaal € 100,00\nKorting € 10,00\nTotaal excl. btw € 95,00\nBTW 21% € 18,90\nTotaal € 108,90"],
  ["a line in another currency", "Subtotaal € 100,00\nVerzendkosten $ 6,95\nBTW 21% € 22,46\nTotaal € 129,41"],
  ["shipping whose amount cannot be read", "Subtotaal € 100,00\nVerzendkosten € 7\nBTW 21% € 22,46\nKorting € 0,00\nTotaal € 129,46"],
  ["shipping with two amounts", "Subtotaal € 100,00\nVerzendkosten € 13,90 nu € 6,95\nBTW 21% € 22,46\nTotaal € 129,41"],
  ["a deposit that may be paid or still owed", "Subtotal EUR 100.00\nVAT 21% EUR 21.00\nDeposit EUR 50.00\nTotal due EUR 71.00"],
  ["shipping printed under the total", "Subtotaal € 100,00\nBTW 21% € 22,46\nTotaal € 129,41\nVerzendkosten € 6,95"],
  ["a rounding of more than five cents", "Subtotaal € 100,00\nBTW 21% € 21,00\nAfronding € 0,40\nTotaal € 121,40"],
];

describe("an invoice whose printed parts do not add up stays blocked", () => {
  it.each(WRONG)("%s", (_name, block) => {
    expect(codes(bill(block))).toContain("sum_mismatch");
    expect(printedTotals(bill(block), parseApFallback(bill(block)).total, "EUR")).toBeNull();
  });

  it("a figure the document does not print is never taken, whoever read it", () => {
    const text = bill(RIGHT[0]![1]), own = parseApFallback(text);
    // One rate only, the wrong sum, or a subtotal made up so that it fits.
    expect(readingCheck({ ...own, tax: "10.80" }, text)).toMatch(/differs.*tax/);
    expect(readingCheck({ ...own, tax: "31.81" }, text)).toMatch(/differs.*tax/);
    expect(readingCheck({ ...own, subtotal: "241.00", tax: "10.80" }, text)).toMatch(/differs.*subtotal, tax/);
    // And where no such check ran (a scan, an invoice read before today): the figures read are not the printed ones.
    expect(codes(text, { tax: "10.80" })).toContain("sum_mismatch");
    expect(codes(text, { subtotal: "120.00", tax: "31.80" })).toContain("sum_mismatch");
    expect(codes(text, { total: "251.81" })).toContain("sum_mismatch");
  });

  it("no lines to add up: only the subtotal and the tax decide", () => {
    expect(codes("", { subtotal: "100.00", tax: "21.00", total: "122.00", vendor: "X", invoice_no: "1", currency: "EUR" })).toContain("sum_mismatch");
  });
});

describe("an invoice whose printed parts add up to the cent is not blocked for its sums", () => {
  it.each(RIGHT)("%s", (_name, block, { tax, total }) => {
    const text = bill(block), own = parseApFallback(text);
    expect(own).toMatchObject({ tax, total });
    expect(codes(text)).not.toContain("sum_mismatch");
    expect(codes(text)).not.toContain("totals_mismatch");
    // A model that reads the right VAT is used.
    expect(readingCheck({ ...own }, text)).toBeNull();
  });
  it("with its items above them too", () => {
    const text = bill(`Dozen 60 stuks € 120,00\nKratten 10 stuks € 100,00\n${RIGHT[0]![1]}`);
    expect(codes(text)).not.toContain("sum_mismatch");
    expect(codes(text)).not.toContain("totals_mismatch");
  });
  it("items that are not the subtotal are still held for a person", () => {
    expect(codes(bill(`Dozen 60 stuks € 12,00\nKratten 10 stuks € 10,00\n${RIGHT[0]![1]}`))).toContain("totals_mismatch");
  });
});

describe("what is said and booked about it", () => {
  const text = bill(RIGHT[4]![1]);
  it("the Checker agent is told every part, never that 100.00 plus 22.46 is 129.41", () => {
    const said = answerTool(caseOf(text), { name: "verify_totals", input: {} }).text;
    expect(said).toContain("The lines the document prints from its subtotal to its total, EUR 100.00, plus EUR 6.95, plus EUR 22.46, add up to EUR 129.41: the total adds up.");
    expect(said).not.toMatch(/plus tax/);
  });
  it("what goes to the books is the whole amount: the total less its VAT", () => {
    const inv = { vendor: "Zeeland Verpakkingen B.V.", invoice_no: "ZV-4471", id: "AP-1", due_date: "2026-11-17", currency: "EUR", total: "129.41", subtotal: "100.00", tax: "22.46", gl_account: "6900", reading: { vat_id: "NL123456789B01" } };
    // The files and the Xero draft are made from these booked lines (cloud/src/bookCodes.ts).
    expect(bookedLines(inv as unknown as ApInvoiceRow)[0]).toMatchObject({ net_cents: 10695, vat_cents: 2246 });
    expect(apVat(inv as unknown as ApInvoiceRow)).toEqual({ code: "NL21", netCents: 10695, vatCents: 2246 });
  });
});
