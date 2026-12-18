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

describe("credit notes (18 Dec): their total is read, the minus only where the document shows one", () => {
  const DE = "Lagerhaus Nord GmbH\nGutschrift\nGutschriftnummer: GS-2026-12\nDatum: 08.11.2026\nGutschriftbetrag -238,00 EUR (inkl. 19% MwSt.)\nWird mit der nächsten Rechnung verrechnet.\nIBAN: DE75 5121 0800 1245 1261 99";
  const NL = "Zeeland Verpakkingen B.V.\nCreditnota\nCreditnotanummer: CN-77\nCreditbedrag € -121,00\nIBAN: NL91 ABNA 0417 1643 00";
  it("the parser reads a German and a Dutch credit note's amount and currency", () => {
    expect([parseApFallback(DE).total, parseApFallback(DE).currency]).toEqual(["238.00", "EUR"]);
    expect([parseApFallback(NL).total, parseApFallback(NL).currency]).toEqual(["121.00", "EUR"]);
  });
  it("a model's '-238.00' passes once unsigned; a minus on an ordinary invoice is refused", async () => {
    const { readDocument } = await import("../src/ap/read.js");
    const { openDb } = await import("../src/db/open.js");
    const reading = (total: string, vendor = "Lagerhaus Nord GmbH", no = "GS-2026-12"): ApReading => ({ ...CLAUDE, vendor, invoice_no: no, total, subtotal: "", tax: "", currency: "EUR", iban: "DE75512108001245126199", reference: "", vat_id: "" });
    const asker = (r: ApReading) => ({ ask: async () => ({ value: r, source: "claude", model: "claude-test" }) }) as never;
    const db = openDb(":memory:");
    expect((await readDocument(db, asker(reading("-238.00")), DE, "a".repeat(64))).readBy).toBe("claude:claude-test");
    const plain = "Lagerhaus Nord GmbH\nRechnungsnummer: LN-1\nGesamtbetrag 238,00 EUR\nIBAN: DE75 5121 0800 1245 1261 99";
    expect((await readDocument(db, asker(reading("-238.00", "Lagerhaus Nord GmbH", "LN-1")), plain, "b".repeat(64))).readBy).toBe("parser");
  });
});
