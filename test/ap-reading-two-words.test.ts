// 24 Dec 2026, a pilot firm's own invoices: "Factuur nummer" in two words, a two-digit year and "Bedrag excl. BTW" are
// ordinary, and left the number, the date and the subtotal empty. Refusals first: a word is never a number, and a date
// that can be read two ways is left for a person.
import { describe, expect, it } from "vitest";
import { parseApFallback, readDate, readingCheck } from "../src/ap/reading.js";

const doc = (number: string, date: string) => `Zeeland Verpakkingen B.V.
${number}
Factuurdatum: ${date}
Bedrag excl. BTW € 100,00
BTW-bedrag € 21,00
Totaalbedrag € 121,00
IBAN: NL91 ABNA 0417 1643 00`;
const TODAY = new Date("2026-12-24T10:00:00Z");

describe("a two-digit year", () => {
  it.each(["26-12-03", "03-12-19", "03-12-28", "99-12-03", "26-11-27", "31-02-26", "12-26-03", "103-12-26", "03-12-2", "1.03-12-261"])("%s is left for a person", (d) => {
    expect(readDate(d, TODAY)).toBe("");
  });
  it.each([["03-12-26", "2026-12-03"], ["3.12.26", "2026-12-03"], ["03/12/26", "2026-12-03"], ["15-01-27", "2027-01-15"], ["30-12-25", "2025-12-30"], ["26.12.25", "2025-12-26"]])("%s is %s", (d, want) => {
    expect(readDate(d, TODAY)).toBe(want);
  });
  it.each([["2026-12-03", "2026-12-03"], ["12.03.2026", "2026-03-12"], ["3 december 2026", "2026-12-03"], ["03-12-2019", "2019-12-03"]])("four digits read as before: %s", (d, want) => {
    expect(readDate(d, TODAY)).toBe(want);
  });
});

describe("the invoice number in two words", () => {
  it.each(["Factuur november-2026", "Rechnung Nrw-2026"])("never cut out of a word: %s", (line) => {
    expect(parseApFallback(doc(line, "3 december 2026")).invoice_no).not.toMatch(/^(vember|w)-/);
  });
  it.each(["Factuur nummer: 2026-88", "Factuur nr. 2026-88", "Factuur-nr: 2026-88", "Factuur no. 2026-88", "Factuurnummer: 2026-88", "Factuurnr 2026-88", "Rechnung Nr. 2026-88", "Rechnungs Nummer: 2026-88", "Rechnungsnummer 2026-88"])("%s", (line) => {
    const text = doc(line, "3 december 2026"), own = parseApFallback(text);
    expect(own).toMatchObject({ invoice_no: "2026-88", issue_date: "2026-12-03", subtotal: "100.00", tax: "21.00", total: "121.00" });
    expect(readingCheck(own, text)).toBeNull();
    expect(readingCheck({ ...own, invoice_no: "121" }, text)).toMatch(/differs.*invoice no/);
  });
});

// 24 Dec 2026 (the pilot set): "KP 2026/3317" was read as no number, and "2026 0452" as "2026", the same number as the supplier's next bill.
describe("an invoice number printed in groups", () => {
  const of = (line: string) => parseApFallback(["Kantoorvakhandel Pronk B.V.", "Factuur", line, "Factuurdatum: 03-11-2026", "Totaal te betalen € 12,10"].join("\n")).invoice_no;
  it.each([["Factuurnummer: KP 2026/3317", "KP 2026/3317"], ["Factuurnummer: 2026 0452", "2026 0452"], ["Invoice no. INV 2026-12", "INV 2026-12"], ["Rechnungsnummer: 2026 04 118", "2026 04 118"]])("%s", (line, no) => {
    expect(of(line)).toBe(no);
  });
  it.each([["Factuurnummer: 2026-88 Klantnummer 4410", "2026-88"], ["Factuurnummer DATUM 03-11-2026", ""], ["Factuurnummer: 2026118 03-11-2026", "2026118"], ["Factuurnummer: ZV-4471", "ZV-4471"]])("as before: %s", (line, no) => {
    expect(of(line)).toBe(no);
  });
});
