// 24 Dec 2026, a pilot firm's own invoices: two VAT rates, shipping, a discount and statiegeld are ordinary on Dutch
// invoices, and "subtotal plus VAT is not the total" blocked every one of them. Code adds up every labelled line the
// document prints between its subtotal and its total, to the cent. Refusals first: a cent off, a line nobody can name, or
// a figure the document does not print leaves the invoice blocked, as before.
import { describe, expect, it } from "vitest";
import { invoiceCase } from "../src/ap/checks.js";
import { answerTool, codeFindings, statusOf, type InvoiceCase } from "../src/ap/checkerCore.js";
import { parseApFallback, printedTotals, readingCheck, type ApReading } from "../src/ap/reading.js";
import { holdWays } from "../src/lib/holdClear.js";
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
  ["two rates and their total", "Subtotaal € 100,00\nBTW 9% € 3,60\nBTW 21% € 12,60\nTotaal BTW € 16,20\nTotaal € 116,20", { tax: "16.20", total: "116.20" }],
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
  ["a line with no VAT on it, beside the VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW verlegd € 0,00\nVerzendkosten € 6,95\nTotaal € 127,95", { tax: "21.00", total: "127.95" }],
  ["VAT high and low", "Subtotaal € 220,00\nBTW laag (9%) € 10,80\nBTW-bedrag hoog 21% € 21,00\nTotaal € 251,80", { tax: "31.80", total: "251.80" }],
  ["VAT in whole words", "Subtotaal € 100,00\nBTW 21 procent over het subtotaal € 21,00\nVerzendkosten € 6,95\nTotaal € 127,95", { tax: "21.00", total: "127.95" }],
  ["German VAT on the net amount", "Zwischensumme 100,00 EUR\nMwSt. 19 % auf den Nettobetrag 19,00 EUR\nVersandkosten 6,95 EUR\nGesamtbetrag 125,95 EUR", { tax: "19.00", total: "125.95" }],
  ["VAT by its country", "Subtotal EUR 100.00\nVAT NL 21% on EUR 100.00 EUR 21.00\nShipping EUR 6.95\nTotal due EUR 127.95", { tax: "21.00", total: "127.95" }],
  ["German", "Zwischensumme 100,00 EUR\nVersandkosten 6,95 EUR\nMwSt. 19% 20,32 EUR\nGesamtbetrag 127,27 EUR", { tax: "20.32", total: "127.27" }],
  ["two rates and an amount at none", "Subtotaal € 270,00\nBTW 0% € 50,00\nBTW 9% € 10,80\nBTW 21% € 21,00\nTotaal € 301,80", { tax: "31.80", total: "301.80" }],
  ["what the VAT is over, by itself, before it", "Subtotaal € 100,00\nVerzendkosten € 10,00\nBTW grondslag € 110,00\nBTW 21% € 23,10\nTotaal € 133,10", { tax: "23.10", total: "133.10" }],
  ["VAT rounded for each line, a few cents beside its rate", "Subtotaal € 100,00\nBTW 21% € 21,03\nVerzendkosten € 0,00\nTotaal € 121,03", { tax: "21.03", total: "121.03" }],
  ["two rates, each in words of its own", "Subtotaal € 220,00\nBTW 9% boeken € 10,80\nBTW 21% kleding € 21,00\nTotaal € 251,80", { tax: "31.80", total: "251.80" }],
  ["two rates in words of their own, with shipping", "Subtotal EUR 220.00\nShipping EUR 10.00\nVAT 9% on books EUR 10.80\nVAT 21% on clothing EUR 23.10\nTotal due EUR 263.90", { tax: "33.90", total: "263.90" }],
  ["a rate of nothing, over its own amount", "Subtotaal € 150,00\nBTW 21% over € 100,00 € 21,00\nBTW 0% over € 50,00 € 0,00\nTotaal € 171,00", { tax: "21.00", total: "171.00" }],
  ["a rate with three decimals, by its place", "Subtotal EUR 100.00\nSales Tax - New York 8.875% EUR 8.88\nShipping EUR 5.00\nTotal due EUR 113.88", { tax: "8.88", total: "113.88" }],
  ["a rate in whole words, over its amount", "Subtotaal € 100,00\nBTW 21 procent over € 100,00 € 21,00\nVerzendkosten € 6,95\nTotaal € 127,95", { tax: "21.00", total: "127.95" }],
  // What the VAT is over is a fee: the ordinary words of a solicitor's or a consultant's bill (a review, 24 Dec 2026).
  ["VAT on fees", "Subtotal EUR 200.00\nVAT @ 20% on our fees EUR 40.00\nTotal due EUR 240.00", { tax: "40.00", total: "240.00" }],
  ["VAT on advice, in Dutch", "Subtotaal € 200,00\nBTW 21% op advies € 42,00\nTotaal € 242,00", { tax: "42.00", total: "242.00" }],
  ["VAT over insurance, in Dutch", "Subtotaal € 100,00\nBTW 21% over verzekering € 21,00\nTotaal € 121,00", { tax: "21.00", total: "121.00" }],
  ["VAT on professional fees, the rate last", "Subtotal EUR 200.00\nVAT on our professional fees (20%) EUR 40.00\nTotal due EUR 240.00", { tax: "40.00", total: "240.00" }],
  ["VAT on fees, and what it comes to in all", "Subtotal EUR 200.00\nVAT 20% on legal fees EUR 40.00\nTotal VAT EUR 40.00\nTotal due EUR 240.00", { tax: "40.00", total: "240.00" }],
  ["VAT on fees with what it is over, beside costs without VAT", "Subtotal EUR 250.00\nVAT 20% on our fees of EUR 200.00 EUR 40.00\nTotal due EUR 290.00", { tax: "40.00", total: "290.00" }],
  ["two rates, over two kinds of work, that are all of it together", "Subtotaal € 220,00\nBTW 9% op boeken € 10,80\nBTW 21% op advies € 21,00\nTotaal € 251,80", { tax: "31.80", total: "251.80" }],
  // Each says VAT, prints its rate, and is that rate of the subtotal: whatever else it says.
  ...([["VAT - Ireland (23%)", 2300], ["VAT - France (20%)", 2000], ["VAT on services 20%", 2000], ["VAT payable 20%", 2000], ["Tax (GST 10%)", 1000], ["VAT (reduced rate, books) 10%", 1000], ["Tax (21% VAT, Belgium)", 2100], ["BTW 21% over goederen", 2100], ["BTW 21% binnenland", 2100], ["BTW België 21%", 2100], ["MwSt. zzgl. 19%", 1900], ["MwSt. (Regelsteuersatz) 19%", 1900], ["VAT Ireland", 2300], ["21% btw binnenland", 2100], ["BTW 21 procent binnenland", 2100]] as const)
    .map(([l, c]): [string, string, { tax: string; total: string }] => [l, `Subtotal EUR 100.00\n${l} EUR ${(c / 100).toFixed(2)}\nTotal due EUR ${((10_000 + c) / 100).toFixed(2)}`, { tax: (c / 100).toFixed(2), total: ((10_000 + c) / 100).toFixed(2) }]),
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
  // A line that begins with the tax's name and is no VAT: it made 100.00 plus 21.00 come to 171.00.
  ["services free of VAT, read as VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW-vrije diensten € 50,00\nTotaal € 171,00"],
  ["an amount free of VAT, read as VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW vrijgesteld € 50,00\nTotaal € 171,00"],
  ["a fee that begins with the word tax", "Subtotaal € 100,00\nBTW 21% € 21,00\nTax handling and insurance € 50,00\nTotaal € 171,00"],
  ["an amount exempt from VAT, in German", "Zwischensumme 100,00 EUR\nMwSt. 19% 19,00 EUR\nMwSt.-freie Leistungen 50,00 EUR\nGesamtbetrag 169,00 EUR"],
  ["a rate with something else beside it", "Subtotaal € 100,00\nBTW 21% € 21,00\n21% btw verzekering € 50,00\nTotaal € 171,00"],
  ["the only line, free of VAT", "Subtotaal € 100,00\nBTW-vrije diensten € 50,00\nTotaal € 150,00"],
  ["the only line, a fee", "Subtotal EUR 100.00\nTax advice fee EUR 50.00\nTotal due EUR 150.00"],
  ["a VAT line that is not its rate over what it says", "Subtotaal € 200,00\nBTW 9% over € 100,00 € 9,00\nBTW 21% over € 100,00 € 71,00\nTotaal € 280,00"],
  // An amount that no rate of the subtotal makes: 21.00 of VAT, and 50.00 or 71.00 taken for it.
  ["a rate of nothing with an amount", "Subtotal EUR 100.00\nVAT 21% EUR 21.00\nVAT 0% EUR 50.00\nTotal due EUR 171.00"],
  ["a rate of nothing with an amount, in Dutch", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW 0% € 50,00\nTotaal € 171,00"],
  ["what the VAT is over, read as VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW grondslag € 50,00\nTotaal € 171,00"],
  ["an amount without VAT, read as VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW excl € 50,00\nTotaal € 171,00"],
  ["a taxable amount, read as VAT", "Subtotal EUR 100.00\nVAT 21% EUR 21.00\nTax taxable amount EUR 20.00\nTotal due EUR 141.00"],
  ["the base of a rate, read as VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW 21% grondslag € 15,00\nTotaal € 136,00"],
  ["more than any rate of what it says it is over", "Subtotaal € 100,00\nBTW over € 100,00 € 71,00\nTotaal € 171,00"],
  ["a rate in whole words that does not fit", "Subtotaal € 100,00\nBTW 21 procent over € 100,00 € 71,00\nTotaal € 171,00"],
  ["a rate in English words that does not fit", "Subtotal EUR 100.00\nVAT 21 percent on EUR 100.00 EUR 71.00\nTotal due EUR 171.00"],
  ["a rate in German words that does not fit", "Zwischensumme 100,00 EUR\nMwSt. 19 Prozent auf 100,00 EUR 71,00 EUR\nGesamtbetrag 171,00 EUR"],
  ["more than its rate of the whole subtotal", "Subtotaal € 100,00\nBTW 21% € 71,00\nTotaal € 171,00"],
  ["more than its rate of the whole subtotal, beside another", "Subtotaal € 100,00\nBTW 9% € 9,00\nBTW 21% € 41,00\nTotaal € 150,00"],
  ["two rates, each over the whole subtotal", "Subtotaal € 100,00\nBTW 9% € 9,00\nBTW 21% € 21,00\nTotaal € 130,00"],
  ["the same VAT printed twice", "Subtotaal € 100,00\nBTW € 21,00\nBTW € 21,00\nTotaal € 142,00"],
  ["a cost of its own at the same rate", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW 21% reiskosten € 21,00\nTotaal € 142,00"],
  ["a rate no country has", "Subtotaal € 100,00\nBTW 71% € 71,00\nTotaal € 171,00"],
  ["VAT on fees at a rate that does not make it", "Subtotaal € 200,00\nBTW 21% op advies € 52,00\nTotaal € 252,00"],
  ["the same VAT on fees twice", "Subtotal EUR 200.00\nVAT 20% on our fees EUR 40.00\nVAT 20% on our fees EUR 40.00\nTotal due EUR 280.00"],
  ["VAT and then a fee that calls itself VAT", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW 21% op advies € 21,00\nTotaal € 142,00"],
  ["no VAT at all, with its rate", "Subtotaal € 100,00\nBTW-vrij 21% € 21,00\nTotaal € 121,00"],
  ["VAT the buyer pays, asked for", "Subtotaal € 100,00\nBTW 21% verlegd € 21,00\nTotaal € 121,00"],
  ["services at a rate that does not explain them", "Subtotaal € 100,00\nBTW 21% € 21,00\nBTW 21% diensten € 50,00\nTotaal € 171,00"],
  ["a country and a wrong total", "Subtotal EUR 100.00\nVAT - Ireland (23%) EUR 23.00\nTotal due EUR 1230.00"],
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

  it("what is no VAT is never the VAT, whoever read it", () => {
    const text = bill("Subtotaal € 100,00\nBTW-vrije diensten € 50,00\nTotaal € 150,00"), two = bill("Subtotaal € 100,00\nBTW 21% € 21,00\nBTW-vrije diensten € 50,00\nTotaal € 171,00");
    expect(parseApFallback(text).tax).toBe("");
    expect(parseApFallback(two).tax).toBe("21.00");
    // A model, or a scan's reading, that calls it VAT: the sum fits, and the document says no such thing.
    for (const tax of ["", "50.00"]) expect(codes(text, { tax })).toContain("sum_mismatch");
    for (const tax of ["71.00", "50.00"]) expect(codes(two, { tax })).toContain("sum_mismatch");
    // Put right by a person, on what the document does say.
    expect(codes(text, { subtotal: "150.00", tax: "0.00" })).not.toContain("sum_mismatch");
    // Printed as well, and already in the subtotal: nothing to explain.
    expect(codes(bill("Subtotaal € 150,00\nWaarvan\nBTW-vrije diensten € 50,00\nTotaal € 150,00"))).not.toContain("sum_mismatch");
  });

  // The rate fits to the cent, so "not VAT that its rate explains" was untrue, and the invoice could only be rejected.
  it.each([["Tax handling 21% EUR 21.00", "21.00"], ["Tax insurance 21% EUR 21.00", "21.00"], ["BTW 21% advies EUR 21,00", "21.00"], ["Tax advice fee 21% EUR 21.00", "21.00"]])("a fee whose amount is just the rate is held with the true reason, and a person can end it: %s", (line, tax) => {
    const text = bill(`Subtotal EUR 100.00\n${line}\nTotal due EUR 121.00`);
    expect(parseApFallback(text).tax).toBe("");
    for (const read of [tax, ""]) {
      const found = codeFindings(caseOf(text, { tax: read })), f = found.find((x) => x.code === "vat_unclear")!;
      expect(f).toMatchObject({ level: "review", detail: expect.stringMatching(/names a fee/) });
      expect(f.detail).not.toMatch(/rate or the subtotal explains/);
      expect(found.map((x) => x.code)).not.toContain("sum_mismatch");
      expect(holdWays(found.filter((x) => x.code === "vat_unclear"))).toMatchObject({ clear: true });
      expect(statusOf(found)).not.toBe("ready");
    }
  });

  it("a solicitor's bill whose VAT is over the fees and not over the costs beside them, with no figure for that: a person looks, and it is no block", () => {
    const text = bill("Subtotal EUR 250.00\nVAT 20% on our fees EUR 40.00\nTotal due EUR 290.00"), found = codeFindings(caseOf(text, { tax: "40.00" })).map((f) => f.code);
    expect(found).toContain("vat_unclear");
    expect(found).not.toContain("sum_mismatch");
    // Not where the total is another one, or the amount is more than the rate of all of it.
    for (const [vat, total] of [["40.00", "300.00"], ["60.00", "310.00"]]) expect(codes(bill(`Subtotal EUR 250.00\nVAT 20% on our fees EUR ${vat}\nTotal due EUR ${total}`), { tax: vat })).toContain("sum_mismatch");
  });

  it("the reason is true: a line that says it has no VAT is not told that its rate does not fit", () => {
    const why = (line: string) => codeFindings(caseOf(bill(`Subtotal EUR 100.00\n${line} EUR 21.00\nTotal due EUR 121.00`), { tax: "21.00" })).find((f) => f.code === "sum_mismatch")!.detail;
    for (const line of ["BTW-vrij 21%", "BTW 21% verlegd"]) { expect(why(line)).toMatch(/says that no VAT is charged/); expect(why(line)).not.toMatch(/explains/); }
    expect(why("VAT 9%")).toMatch(/not VAT that its rate or the subtotal explains/);
  });

  it("VAT that is not what the document prints is refused, whoever read it", () => {
    for (const [line, tax] of [["VAT 0% EUR 50.00", "71.00"], ["BTW grondslag EUR 50.00", "71.00"], ["BTW excl EUR 50.00", "50.00"]] as const) {
      const text = bill(`Subtotal EUR 100.00\nVAT 21% EUR 21.00\n${line}\nTotal due EUR 171.00`);
      expect(parseApFallback(text).tax, line).toBe("21.00");
      for (const t of [tax, "21.00", ""]) expect(codes(text, { tax: t }), `${line}, read as ${t}`).toContain("sum_mismatch");
    }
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
