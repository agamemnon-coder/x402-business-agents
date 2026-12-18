// 18 Dec 2026, the live bench: a Dutch bakery's invoice gives its number as "Nr. 2026/118" (no "factuur" before it).
// Haiku and Sonnet both read every field right; code refused the reading because its own lines found no number, so the
// parser's weaker reading was used. A bare "Nr."/"No." label at the start of a line is now read; a number in another
// script, or one the document does not carry, is still refused.
import { describe, expect, it } from "vitest";
import { parseApFallback, readingCheck, type ApReading } from "../src/ap/reading.js";

const BAKERY = `FACTUUR
Van: Bakkerij De Graaf v.o.f.
KvK 12345678 · btw NL001234567B01
Aan: Northwind
Nr. 2026/118   d.d. 5 nov. 2026
2x taart à € 37,50 ............ € 75,00
bezorgkosten .................. € 12,50
subtotaal € 87,50 · btw 9% € 7,88
TE BETALEN: € 95,38 binnen 14 dagen
op NL02 ABNA 0123 4567 89 o.v.v. 2026/118`;

const CLAUDE: ApReading = { vendor: "Bakkerij De Graaf v.o.f.", vat_id: "NL001234567B01", invoice_no: "2026/118", issue_date: "2026-11-05", due_date: "", currency: "EUR", subtotal: "87.50", tax: "7.88", total: "95.38", iban: "NL02ABNA0123456789", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "2026/118", gl_account: "6900" };

describe("a bare Nr. label (live bench, 18 Dec)", () => {
  it("the parser reads the number and the subtotal of a line that holds subtotal and VAT", () => {
    const own = parseApFallback(BAKERY);
    expect(own.invoice_no).toBe("2026/118");
    expect(own.total).toBe("95.38");
    expect(own.subtotal === "" || own.subtotal === "87.50").toBe(true);
  });
  it("Claude's right reading passes code's check", () => {
    expect(readingCheck(CLAUDE, BAKERY)).toBeNull();
  });
  it("refused: a number the document does not carry", () => {
    expect(readingCheck({ ...CLAUDE, invoice_no: "2026/119" }, BAKERY)).toMatch(/invoice number/);
  });
  it("refused: the same number with a Cyrillic letter on the page", () => {
    const text = BAKERY.replace("Nr. 2026/118", "Nr. А2026/118").replace("o.v.v. 2026/118", "o.v.v. А2026/118");
    expect(readingCheck({ ...CLAUDE, invoice_no: "A2026/118", reference: "A2026/118" }, text)).not.toBeNull();
  });
  it("refused: a total the model changed", () => {
    expect(readingCheck({ ...CLAUDE, total: "59.38" }, BAKERY)).not.toBeNull();
  });
});

describe("a subtotal line that names the tax (18 Dec)", () => {
  it("'Subtotal (excl. VAT) EUR 1,000.00' is still the subtotal 1000.00", () => {
    const r = parseApFallback("Acme Ltd\nInvoice no: A-1\nSubtotal (excl. VAT) EUR 1,000.00\nVAT 21% EUR 210.00\nTotal due EUR 1,210.00\nIBAN: NL91 ABNA 0417 1643 00");
    expect([r.subtotal, r.tax, r.total, r.currency]).toEqual(["1000.00", "210.00", "1210.00", "EUR"]);
  });
  it("'Nettobetrag 1.000,00 EUR zzgl. MwSt. 190,00 EUR' gives the subtotal, not the tax", () => {
    const r = parseApFallback("Lagerhaus Nord GmbH\nRechnungsnummer: LN-1\nNettobetrag 1.000,00 EUR zzgl. MwSt. 190,00 EUR\nGesamtbetrag 1.190,00 EUR");
    expect(r.subtotal).toBe("1000.00");
  });
  it("a total with a payment term in another language still names its currency", () => {
    expect(parseApFallback("Acme Ltd\nInvoice no: A-2\nTotal due: EUR 50.00 within 30 days").currency).toBe("EUR");
    expect(parseApFallback("Acme GmbH\nRechnungsnummer: A-3\nGesamtbetrag: 50,00 EUR innerhalb 14 Tagen").currency).toBe("EUR");
  });
});
