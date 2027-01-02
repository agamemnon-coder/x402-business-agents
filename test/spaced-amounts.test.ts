// An amount whose digits are grouped only by a space (24 Dec 2026). "Total 1 190,00 EUR" is a normal amount in France,
// Poland, Sweden and Czechia; a totals row with a count column ("Total | 1 | 450.00") leaves a PDF as "Total 1 450.00
// EUR". The larger figure is used only with proof that a count cannot give (src/ap/reading.ts settled); else a person
// checks which amount it is, both figures are named, and nothing is paid alone or proposed. No network, test money.
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { codeFindings, statusOf, type InvoiceCase } from "../src/ap/checkerCore.js";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons } from "../src/ap/inbox.js";
import { lineTotals } from "../src/ap/lineTotals.js";
import { payApInvoice } from "../src/ap/pay.js";
import { amountsIn, decimalAmount, parseApFallback, readingCheck, totalAmbiguity } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { checkInvoiceReading, parseInvoiceFallback } from "../src/claude/invoiceReading.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { DATA_NL, I18N_JS, MESSAGES, spacedWords } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

/** A bill of a supplier on file with these lines between its dates and its bank details. */
const bill = (...lines: string[]) => ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", "INVOICE BTX-2026-21", "Invoice date: 2 November 2026", "Due date: 16 November 2026",
  ...lines, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", "Payment reference: BTX-2026-21"].join("\n");
const read = (...lines: string[]) => { const r = parseApFallback(bill(...lines)); return { subtotal: r.subtotal, tax: r.tax, total: r.total }; };
const why = (...lines: string[]) => totalAmbiguity(bill(...lines));
const caseOf = (text: string): InvoiceCase => ({
  invoice: { id: null, reading: parseApFallback(text), text, receivedAt: null, accountSha256: null }, company: { name: "Northwind Outdoor (test)" },
  policy: { aloneLimit: { currency: "EUR", amount: "10000.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: [], blocked: [] }, currencies: ["EUR"] },
  suppliers: [], history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-08",
});
const holds = (text: string) => codeFindings(caseOf(text)).filter((f) => ["ambiguous_total", "totals_mismatch", "sum_mismatch"].includes(f.code)).map((f) => f.code);

describe("an amount a space may have joined to a count is held, with both figures", () => {
  const HELD: [string, string[], string, string][] = [
    ["a count of one before the total", ["Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["the item's row says the same twice", ["Rain shell 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["a count before the total, Dutch", ["Totaal 2 450,00"], "2450.00", "450.00"],
    ["a count of two digits", ["Total 12 450.00 EUR"], "12450.00", "450.00"],
    ["a count of three digits", ["Total 120 450.00 EUR"], "120450.00", "450.00"],
    ["a no-break space", ["Total 1\u00a0450.00 EUR"], "1450.00", "450.00"],
    ["a narrow no-break space", ["Total 1\u202f450,00 EUR"], "1450.00", "450.00"],
    ["a thin space", ["Total 1\u2009450,00 EUR"], "1450.00", "450.00"],
    ["a figure space", ["Total 1\u2007450,00 EUR"], "1450.00", "450.00"],
    ["the VAT rate before the tax", ["Subtotal EUR 2 142,86", "BTW 21 450,00", "Total due EUR 2 592,86"], "21450.00", "450.00"],
    ["a position before the total", ["Total Pos 3 120.00 EUR"], "3120.00", "120.00"],
    ["a count and the amount in groups", ["Total 3 1 450,00 EUR"], "1450.00", "450.00"],
    ["the sums give the smaller figure only", ["Subtotal 1 450.00 EUR", "VAT 21% 1 94.50 EUR", "Total 1 544.50 EUR"], "1544.50", "544.50"],
    ["both sums can be: no rate is printed", ["Subtotal 1 450.00 EUR", "VAT 94.50 EUR", "Total 1 544.50 EUR"], "1544.50", "544.50"],
    ["the only proof is itself unproven", ["Rain shell 1 450.00 EUR", "Boots 100.00 EUR", "Total 1 550.00 EUR"], "1550.00", "550.00"],
    ["the count, the price and the amount", ["Rain shell 450.00 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    // A word of three capitals is not the invoice's currency because some country's currency has that code.
    ["TOP, one item", ["TANK TOP 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["TOP and CUP, two items", ["TANK TOP 1 450.00 EUR", "TEA CUP 1 100.00 EUR", "Total 2 550.00 EUR"], "2550.00", "550.00"],
    ["PEN, one item", ["GEL PEN 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["PEN and GEL, two items", ["BALL PEN 1 450.00 EUR", "SHOWER GEL 1 100.00 EUR", "Total 2 550.00 EUR"], "2550.00", "550.00"],
    ["ALL, one item", ["CLEANER FOR ALL 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["ALL and MOP, two items", ["CLEANER FOR ALL 1 450.00 EUR", "FLOOR MOP 1 100.00 EUR", "Total 2 550.00 EUR"], "2550.00", "550.00"],
    ["a code Purser pays, not this bill's", ["DESIGN IN CAD 1 450.00", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["a unit that is another currency's mark", ["ROPE Ft 1 450.00", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    ["the bill's own code on both sides", ["Rain shell EUR 1 450.00 EUR", "Total 1 450.00 EUR"], "1450.00", "450.00"],
    // The price before a deposit is not what is left to pay.
    ["a deposit taken off, the price above it", ["Rain shell EUR 1,450.00", "Less deposit EUR 1,000.00", "Balance due 1 450.00 EUR"], "1450.00", "450.00"],
    ["a deposit after the net and its VAT", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Less deposit EUR 1,000.00", "Balance due 1 450.00 EUR"], "1450.00", "450.00"],
    ["a deposit in Polish", ["Netto 1 178,86 PLN", "VAT 23% 271,14 PLN", "Zaliczka 1 000,00 PLN", "Do zapłaty 1 450,00 PLN"], "1450.00", "450.00"],
    ["a sum taken off in words code does not know", ["Rain shell EUR 1,208.33", "VAT 20% EUR 241.67", "Retainer EUR 1,000.00", "Balance due 1 450.00 EUR"], "1450.00", "450.00"],
    ["a deposit named below the balance", ["Rain shell EUR 1,450.00", "Balance due 1 450.00 EUR", "Deposit of EUR 1,000.00 is taken off"], "1450.00", "450.00"],
    ["a total, a deposit, then the balance", ["Rain shell EUR 1,450.00", "Total due EUR 1,450.00", "Less deposit EUR 1,000.00", "Balance due 1 450.00 EUR"], "1450.00", "450.00"],
    ["a payment named below the balance", ["Rain shell EUR 1,450.00", "Balance due 1 450.00 EUR", "Received by card on 3 November EUR 1,000.00"], "1450.00", "450.00"],
    ["the same, after a net and its VAT, in two parts", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR", "Paid EUR 600.00 and EUR 400.00"], "1450.00", "450.00"],
    ["the price agreed is said again, a payment was made", ["Rain shell EUR 1,450.00", "Voucher EUR 1,000.00", "Balance due 1 450.00 EUR", "Payment of EUR 1,450.00 was agreed"], "1450.00", "450.00"],
    ["the same, in words code does not know", ["Rain shell EUR 1,450.00", "Total due EUR 1,450.00", "Retainer EUR 1,000.00", "Balance due 1 450.00 EUR"], "1450.00", "450.00"],
    ["the currency closes the amount before it", ["Rain shell 90.00 EUR 5 450.00 EUR", "Total 5 450.00 EUR"], "5450.00", "450.00"],
  ];
  it.each(HELD)("%s", (_what, lines, larger, smaller) => {
    const detail = why(...lines);
    expect(detail).toContain(`${larger} or as ${smaller}`);
    expect(detail).toMatch(/a person checks/);
    const f = codeFindings(caseOf(bill(...lines)));
    expect(f.filter((x) => x.code === "ambiguous_total")).toHaveLength(1);
    expect(statusOf(f.filter((x) => x.code === "ambiguous_total"))).toBe("needs_review");
  });

  it("a model's reading of either figure is kept, for the person to see; another figure is not", () => {
    const text = bill("Rain shell 1 450.00 EUR", "Total 1 450.00 EUR"), own = parseApFallback(text);
    expect(readingCheck({ ...own, total: "450.00" }, text)).toBeNull();
    expect(readingCheck({ ...own, total: "1450.00" }, text)).toBeNull();
    expect(readingCheck({ ...own, total: "145.00" }, text)).toMatch(/not in the document/);
    expect([...amountsIn(text)].sort()).toEqual(["1450.00", "450.00"]);
  });

  it.each(["TANK TOP", "TEA CUP", "GEL PEN", "SHOWER GEL", "CLEANER FOR ALL"])("%s before a count: a model's 450.00 is kept", (item) => {
    const text = bill(`${item} 1 450.00 EUR`, "Total 1 450.00 EUR");
    expect(readingCheck({ ...parseApFallback(text), total: "450.00" }, text)).toBeNull();
  });

  it("where the larger figure is proven, a model's smaller one is refused as before", () => {
    const text = bill("Subtotal 1 000,00 EUR", "VAT 19% 190,00 EUR", "Total 1 190,00 EUR"), own = parseApFallback(text);
    expect(readingCheck({ ...own, total: "190.00" }, text)).toMatch(/differs from the document's own lines: total/);
  });
});

describe("a normal amount grouped by a space is read whole", () => {
  const READY: [string, string[], [string, string, string]][] = [
    ["French", ["Prestation de conseil 1 371,90 €", "Subtotal 1 371,90 €", "VAT 20 % 274,38 €", "Total TTC 1 646,28 €"], ["1371.90", "274.38", "1646.28"]],
    ["French, a count, a price and an amount a line", ["Veste de pluie 2 725,00 € 1 450,00 €", "Net à payer 1 450,00 €"], ["", "", "1450.00"]],
    ["Polish", ["Netto 1 000,00 zł", "VAT 23% 230,00 zł", "Razem do zapłaty 1 230,00 zł"], ["1000.00", "230.00", "1230.00"]],
    ["Polish, net and VAT that also read smaller", ["Netto 1 450,00 zł", "VAT 23% 333,50 zł", "Razem do zapłaty 1 783,50 zł"], ["1450.00", "333.50", "1783.50"]],
    ["Polish, VAT above a thousand", ["Netto 12 345,00 zł", "VAT 23% 2 839,35 zł", "Razem do zapłaty 15 184,35 zł"], ["12345.00", "2839.35", "15184.35"]],
    ["Swedish", ["Netto 1 200,00 kr", "Tax 25% 300,00 kr", "Att betala 1 500,00 kr"], ["1200.00", "300.00", "1500.00"]],
    ["Czech, items and VAT", ["Bunda do deště 4 200,00 Kč", "Boty 1 350,00 Kč", "Subtotal 5 550,00 Kč", "VAT 21% 1 165,50 Kč", "Celkem k úhradě 6 715,50 Kč"], ["5550.00", "1165.50", "6715.50"]],
    ["Swedish, with its own word for VAT", ["Regnjacka 1 450,00 SEK", "Netto 1 450,00 SEK", "Moms 25% 362,50 SEK", "Att betala 1 812,50 SEK"], ["1450.00", "", "1812.50"]],
    ["Czech, with its own word for VAT", ["Subtotal 5 550,00 CZK", "DPH 21% 1 165,50 CZK", "Celkem k úhradě 6 715,50 CZK"], ["5550.00", "", "6715.50"]],
    ["Polish, two rates of VAT", ["Netto 1 450,00 PLN", "VAT 23% 310,50 PLN", "VAT 8% 8,00 PLN", "Razem do zapłaty 1 768,50 PLN"], ["1450.00", "318.50", "1768.50"]],
    ["one row with the net, the VAT and the total", ["Razem 1 000,00 230,00 1 230,00"], ["", "", "1230.00"]],
    ["the currency before the digits", ["Total EUR 1 450,00"], ["", "", "1450.00"]],
    ["a currency sign before the digits", ["Total € 1 450,00"], ["", "", "1450.00"]],
    ["a tail nobody writes", ["Total 1 000,00 EUR"], ["", "", "1000.00"]],
    ["another tail nobody writes", ["Total 12 050,00 EUR"], ["", "", "12050.00"]],
    ["the same figure elsewhere, written in one way", ["Total 1 450,00 EUR", "Please pay EUR 1.450,00 within 14 days"], ["", "", "1450.00"]],
    ["nothing was paid on account", ["Netto 1 000,00 PLN", "VAT 23% 230,00 PLN", "Zapłacono 0,00 PLN", "Do zapłaty 1 230,00 PLN"], ["1000.00", "230.00", "1230.00"]],
    ["the net and its VAT once more below the total", ["Montant HT 1 000,00 €", "TVA 20 % 200,00 €", "Net à payer 1 200,00 €", "TVA 20 % sur 1 000,00 € : 200,00 €"], ["1000.00", "200.00", "1200.00"]],
    ["shipping after the VAT", ["Regnjacka SEK 1 450,00", "Moms 25% 362,50 SEK", "Frakt 100,00 SEK", "Att betala 1 912,50 SEK"], ["", "", "1912.50"]],
    ["the item's line has the currency first", ["Rain shell EUR 1 450,00", "Total 1 450,00 EUR"], ["", "", "1450.00"]],
    ["no space at all", ["Total 1.450,00 EUR"], ["", "", "1450.00"]],
    ["an apostrophe", ["Total 1'450.00 CHF"], ["", "", "1450.00"]],
    ["a count before an amount with its own separator", ["Total 1 1,450.00 EUR"], ["", "", "1450.00"]],
    ["a million", ["Netto 1 234 567,00", "VAT 5% 61 728,35", "Total 1 296 295,35 EUR"], ["1234567.00", "61728.35", "1296295.35"]],
  ];
  it.each(READY)("%s", (_what, lines, [subtotal, tax, total]) => {
    expect(read(...lines)).toEqual({ subtotal, tax, total });
    expect(why(...lines)).toBeNull();
    expect(holds(bill(...lines))).toEqual([]);
  });

  it("a figure space groups digits like the other spaces", () => expect(decimalAmount("1\u2007450,00")).toBe("1450.00"));
});

describe("a sum taken off is seen however it is written, and wherever", () => {
  // The balance is one count beside 450.00: 1,450.00 less 1,000.00. Named words, then words no list knows.
  const WORDS = ["Less deposit", "Aanbetaling", "Acompte versé", "Zaliczka", "Anzahlung", "Prepaid", "Already paid", "Payment received", "Förskott", "Záloha", "Betaald", "Wpłacono"];
  const UNKNOWN = ["Retainer", "Gift voucher", "Already invoiced", "Previous invoice", "Teilzahlung", "Instalment 1", "Total retainer", "Retainer incl. VAT"];
  const FORMS = ["EUR 1,000", "€ 1.000", "1 000 €", "1000 EUR", "1.000,- EUR", "EUR 1,000.00", "- EUR 1,000", "1,000", "1000", "1 000", "1 000,00"];
  const PLACES: [string, (d: string) => string[]][] = [
    ["after the VAT", (d) => ["Rain shell EUR 1,208.33", "Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", d, "Balance due 1 450.00 EUR"]],
    ["before the VAT", (d) => ["Rain shell EUR 1,208.33", "Subtotal EUR 1,208.33", d, "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR"]],
    ["after a clear total", (d) => ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Total due EUR 1,450.00", d, "Balance due 1 450.00 EUR"]],
    ["on a bill with lines only", (d) => ["Rain shell EUR 1,450.00", d, "Balance due 1 450.00 EUR"]],
    ["beside a line that says the old price again", (d) => ["Rain shell EUR 1,450.00", d, "Balance due 1 450.00 EUR", "Payment of EUR 1,450.00 was agreed"]],
    ["below the balance", (d) => ["Rain shell EUR 1,208.33", "Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR", d]],
  ];
  const ready = (words: string[], forms: string[], at: (d: string) => string[]) =>
    words.flatMap((w) => forms.flatMap((f) => [`${w} ${f}`, `${w}: ${f}`])).filter((d) => why(...at(d)) === null);
  it.each(PLACES)("%s, in words code knows", (_what, at) => expect(ready(WORDS, FORMS, at)).toEqual([]));
  it.each(PLACES)("%s, in words it does not", (what, at) =>
    // Below the balance a bare number ("1000") may be a postcode: there a mark of money or of thousands is needed.
    expect(ready(UNKNOWN, what === "below the balance" ? FORMS.filter((f) => !["1000", "1 000"].includes(f)) : FORMS, at)).toEqual([]));

  const MORE: [string, string[], string][] = [
    ["two parts above the VAT", ["Subtotal EUR 1,208.33", "Voucher EUR 600.00", "Retainer EUR 400.00", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR"], "1450.00"],
    ["two parts below the balance", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR", "Voucher EUR 600.00", "Retainer EUR 400"], "1450.00"],
    ["a count of two", ["Subtotal EUR 2,041.67", "Retainer EUR 2,000.00", "VAT 20% EUR 408.33", "Balance due 2 450.00 EUR"], "2450.00"],
    ["a count of two, added by mistake", ["Rain shell EUR 1,208.33", "Subtotal EUR 1,208.33", "Retainer EUR 1,000.00", "VAT 20% EUR 241.67", "Balance due 2 450.00 EUR"], "2450.00"],
    ["the same, on lines only", ["Rain shell EUR 1,450.00", "Retainer EUR 1,000.00", "Balance due 2 450.00 EUR"], "2450.00"],
    ["a sum among the items, in words code does not know", ["Rain shell 1 543,80 €", "Kompensata 1 000,00 €", "VAT 20% 308,76 €", "Net à payer 1 852,56 €"], "1852.56"],
    ["three parts after a clear total, said again", ["Rain shell EUR 613,75", "Boots EUR 920,63", "Montant HT EUR 1.534,38", "TVA 20 % EUR 306,88", "Total due EUR 1.841,26", "Set-off EUR 300,00", "Bonus EUR 200,00", "Goodwill EUR 500", "Net à payer 1 841,26 EUR"], "1841.26"],
    ["as much as the net", ["Subtotal EUR 1,000.00", "Retainer EUR 1,000.00", "VAT 20% EUR 200.00", "Balance due 1 200.00 EUR"], "1200.00"],
    ["no amount on the line", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR", "Your deposit has been taken off"], "1450.00"],
    ["the amount on the next line, above the VAT", ["Subtotal EUR 1,208.33", "Less deposit", "EUR 1,000.00", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR"], "1450.00"],
    ["the amount on the next line, below", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR", "Already paid", "1,000"], "1450.00"],
    ["on the subtotal's own line", ["Subtotal EUR 1,208.33 Retainer EUR 1,000.00", "VAT 20% EUR 241.67", "Balance due 1 450.00 EUR"], "1450.00"],
    ["one part with cents and one without", ["Subtotal EUR 1,541.67", "VAT 20% EUR 308.33", "Less deposit EUR 1,000 and EUR 400.00", "Balance due 1 450.00 EUR"], "1450.00"],
    ["the balance's own label says it", ["Subtotal EUR 1,208.33", "VAT 20% EUR 241.67", "Balance due after deposit 1 450.00 EUR"], "1450.00"],
  ];
  it.each(MORE)("%s", (_what, lines, larger) => expect(why(...lines)).toContain(`${larger} or as `));

  it("a model's 450.00 is kept beside a deposit without cents", () => {
    for (const [, at] of PLACES) {
      const text = bill(...at("Less deposit EUR 1,000"));
      expect(readingCheck({ ...parseApFallback(text), total: "450.00" }, text)).toBeNull();
    }
  });

  const PROVEN: [string, string[], string][] = [
    ["French", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Acompte versé 522,00 €", "Net à payer 1 218,00 €"], "1218.00"],
    ["with its share of the total", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Acompte 30 % sur 1 740,00 € : 522,00 €", "Net à payer 1 218,00 €"], "1218.00"],
    ["with its date", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Acompte versé le 12/10/2026 : - 522,00 €", "Net à payer 1 218,00 €"], "1218.00"],
    ["Polish, without cents", ["Netto 2 000,00 PLN", "VAT 23% 460,00 PLN", "Zaliczka 1 230 PLN", "Do zapłaty 1 230,00 PLN"], "1230.00"],
    ["two deposits", ["Montant HT 2 450,00 €", "TVA 20 % 490,00 €", "Acompte 1 : 500,00 €", "Acompte 2 : 640,00 €", "Net à payer 1 800,00 €"], "1800.00"],
    ["none was paid", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Acompte versé 0 €", "Net à payer 1 740,00 €"], "1740.00"],
    ["the late-payment sentence of a French bill", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Net à payer 1 740,00 €", "Toute facture non payée à l'échéance : pénalités et indemnité de 40 €"], "1740.00"],
    ["one item at a round price", ["Conseil 1 000,00 €", "Montant HT 1 000,00 €", "TVA 20 % 200,00 €", "Net à payer 1 200,00 €"], "1200.00"],
    ["the seller's share capital", ["Montant HT 1 450,00 €", "TVA 20 % 290,00 €", "Net à payer 1 740,00 €", "SAS au capital de 1 000 €"], "1740.00"],
  ];
  it.each(PROVEN)("a true bill is read: %s", (_what, lines, total) => {
    expect(why(...lines)).toBeNull();
    expect(read(...lines).total).toBe(total);
  });
});

describe("how many true bills with spaces wait for a person", () => {
  // Made-up bills, the same every run: 200 a kind, each with a true total from 1 000,00 to 9 999,99 and no count column.
  // Where one item says the same as the total and nothing else is printed, nothing on the bill can prove it: 176 of 200
  // wait (the other 24 have a tail nobody writes, "1 034,00"), but for a French bill (1 Jan 2027): "Net à payer" has no count before its sum. A net with its VAT, or several items, mostly do prove it.
  const spaced = (c: number) => `${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+$)/g, " ")},${String(c % 100).padStart(2, "0")}`;
  const amounts = (() => { let x = 20261224; return Array.from({ length: 200 }, () => { x = (x * 48271) % 2147483647; return 100_000 + (x % 900_000); }); })();
  const parts = (c: number) => { const a = Math.floor(c * 0.37), b = Math.floor(c * 0.25); return [a, b, c - a - b]; };
  const held = (of: (c: number) => string[]) => amounts.filter((c) => why(...of(c)) !== null).length;
  const KINDS: [string, (c: number) => string[], number][] = [
    ["French, no VAT, one item", (c) => [`Prestation ${spaced(c)} €`, `Net à payer ${spaced(c)} €`], 0],
    ["French, no VAT, three items", (c) => [...parts(c).map((x, i) => `Prestation ${"abc"[i]} ${spaced(x)} €`), `Net à payer ${spaced(c)} €`], 0],
    ["Polish, no VAT, one item", (c) => [`Usługa ${spaced(c)} PLN`, `Razem do zapłaty ${spaced(c)} PLN`], 176],
    ["French, a net and VAT at 20 %", (c) => { const vat = Math.round(c / 6); return [`Prestation ${spaced(c - vat)} €`, `Montant HT ${spaced(c - vat)} €`, `TVA 20 % ${spaced(vat)} €`, `Net à payer ${spaced(c)} €`]; }, 0],
    ["Polish, a net and VAT at 23%", (c) => { const vat = Math.round((c * 23) / 123); return [`Usługa ${spaced(c - vat)} PLN`, `Netto ${spaced(c - vat)} PLN`, `VAT 23% ${spaced(vat)} PLN`, `Razem do zapłaty ${spaced(c)} PLN`]; }, 0],
    ["French, a net, VAT and a deposit of 30 %", (c) => { const vat = Math.round(c / 6), paid = Math.round(c * 0.3); return [`Prestation ${spaced(c - vat)} €`, `Montant HT ${spaced(c - vat)} €`, `TVA 20 % ${spaced(vat)} €`, `Acompte versé ${spaced(paid)} €`, `Net à payer ${spaced(c - paid)} €`]; }, 4],
    ["French, no VAT, the currency first", (c) => [`Prestation € ${spaced(c)}`, `Net à payer € ${spaced(c)}`], 0],
  ];
  it.each(KINDS)("%s", (_what, of, n) => expect(held(of)).toBe(n));
});

describe("the lines against the total", () => {
  it("a count before an item's amount does not make the lines disagree with a total that is written one way", () => {
    const text = bill("Rain shell 1 450.00 EUR", "Total due EUR 450.00");
    expect(lineTotals(text, "450.00", "EUR")).toMatchObject({ agree: true });
    expect(holds(text)).toEqual([]);
  });

  it("lines that agree in no reading are held as before", () => {
    expect(holds(bill("Rain shell 1 450.00 EUR", "Total due EUR 800.00"))).toEqual(["totals_mismatch"]);
  });
});

describe("the words a person reads, in Dutch", () => {
  /** The page's own script, as the browser runs it, and the server's half. */
  const page = (f: { code: string; detail: string }) => {
    const ctx: Record<string, unknown> = { f };
    new Script(`const L=${JSON.stringify({ lang: "nl", m: MESSAGES.nl, data: DATA_NL })};${I18N_JS};out=finding(f)`).runInNewContext(ctx);
    return ctx.out as string;
  };
  it("names both amounts of a total that can be read two ways, and three where there are three", () => {
    const detail = why("Total 1 450.00 EUR")!;
    for (const said of [page({ code: "ambiguous_total", detail }), spacedWords("nl", detail)!]) {
      expect(said).toMatch(/kan 1\.450,00 of 450,00 zijn/);
      expect(said).toMatch(/een mens controleert/);
    }
    expect(page({ code: "ambiguous_total", detail: why("Total 1 234 567,00 EUR")! })).toMatch(/1\.234\.567,00 of 234\.567,00 of 567,00/);
    expect(spacedWords("en", detail)).toMatch(/can be read as 1,450\.00 or as 450\.00/);
  });

  it("another unclear total keeps its own sentence, and a supplier's line never gives the figures", () => {
    const two = why("Total due EUR 100.00", "Total due EUR 200.00")!;
    expect(page({ code: "ambiguous_total", detail: two })).toBe(MESSAGES.nl["finding.ambiguous_total"]);
    const planted = 'the line "Total " can be read as 1.00 or as 2.00: the digits before the space EUR 5" carries more than one amount';
    expect(page({ code: "ambiguous_total", detail: planted })).toBe(MESSAGES.nl["finding.ambiguous_total"]);
    expect(spacedWords("nl", planted)).toBeNull();
  });

  it.each(["ksef_settlement", "peppol_prepaid"] as const)("%s has a Dutch sentence of its own", (code) => {
    expect(page({ code, detail: "English" })).toBe(MESSAGES.nl[`finding.${code}`]);
    expect(MESSAGES.nl[`finding.${code}`]).toMatch(/leverancier/);
  });
});

describe("the older reader of the first kit and of /try", () => {
  const kit = (total: string) => EN.replace("Total due EUR 1,850.00", `Total due ${total}`);
  it("reads no total from digits a count may have joined, so no model's figure is checked against a guess", () => {
    expect(() => parseInvoiceFallback(kit("1 450.00 EUR"))).toThrow(/no total it can read whole/);
    const good = parseInvoiceFallback(kit("EUR 450.00"));
    expect(good.amount).toBe("450.00");
    expect(checkInvoiceReading(good, kit("1 450.00 EUR"))).toMatch(/cannot be read/);
  });
  it("still reads the currency before the digits, and a tail nobody writes", () => {
    expect(parseInvoiceFallback(kit("EUR 1 450,00")).amount).toBe("1450.00");
    expect(parseInvoiceFallback(kit("1 000,00 EUR")).amount).toBe("1000.00");
  });
});

describe("through the engine: taken in, held, corrected, released", { timeout: 90_000 }, () => {
  const PERSON = "u_owner1";
  async function engine(answer?: Record<string, string>) {
    const db = openDb(":memory:"), docs = new Map<string, Buffer>();
    useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
    const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
    const reader = { ask: async (a: { task: string }, fallback: () => unknown) => (answer && a.task.startsWith("ap.read:") ? { value: { ...(fallback() as object), ...answer }, source: "claude", model: "claude-sonnet-5-5" } : { value: fallback(), source: "fallback", model: null, note: "no key" }) };
    const host = new EngineHost({
      db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
      rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Spaced Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "2000.00" },
    } as never);
    await host.seed();
    const row = (id: string) => apInvoice(db, id)!;
    return {
      db, host, bank, row, sent: () => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n,
      upload: async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!.id,
      clear: (id: string) => clearReasons(db, {}, id, { by: PERSON, actor: "human", note: "asked the supplier", hold_sha256: holdAsked(row(id)).hold_sha256 }),
    };
  }
  const JOINED = bill("Rain shell 1 450.00 EUR", "Total 1 450.00 EUR");

  it("a total that may be a count and an amount waits for a person: not paid alone within the limit, not proposed", async () => {
    const e = await engine(), id = await e.upload(JOINED);
    expect(e.row(id)).toMatchObject({ status: "needs_review", total: "1450.00" });
    expect(e.row(id).findings.filter((f) => f.level !== "warn").map((f) => f.code)).toEqual(["ambiguous_total"]);
    expect(await e.host.propose(id)).toMatchObject({ ok: false });
    await expect(payApInvoice(e.db, e.bank, id)).rejects.toThrow(/not ready to pay/);
    expect(e.sent()).toBe(0);
  });

  it("a model that read the smaller figure is not replaced by the parser's guess, and is held all the same", async () => {
    const e = await engine({ total: "450.00" }), id = await e.upload(JOINED);
    expect(e.row(id)).toMatchObject({ status: "needs_review", total: "450.00", read_by: "claude:claude-sonnet-5-5" });
    expect(e.row(id).findings.find((f) => f.code === "ambiguous_total")!.detail).toMatch(/1450\.00 or as 450\.00/);
    await expect(payApInvoice(e.db, e.bank, id)).rejects.toThrow(/not ready to pay/);
  });

  it.each([["below the VAT", ["VAT 20% EUR 241.67", "Less deposit EUR 1,000"]], ["above it, in a word code does not know", ["Retainer EUR 1,000.00", "VAT 20% EUR 241.67"]]])("a deposit %s: the figure before it is not paid", async (_what, lines) => {
    const text = bill("Rain shell EUR 1,208.33", "Subtotal EUR 1,208.33", ...lines, "Balance due 1 450.00 EUR");
    for (const answer of [undefined, { total: "450.00" }]) {
      const e = await engine(answer), id = await e.upload(text);
      expect(["needs_review", "blocked"]).toContain(e.row(id).status); // blocked where the net and VAT do not make the model's 450.00
      if (answer) expect(e.row(id)).toMatchObject({ total: "450.00", read_by: "claude:claude-sonnet-5-5" });
      expect(e.row(id).findings.map((f) => f.code)).toContain("ambiguous_total");
      expect(await e.host.propose(id)).toMatchObject({ ok: false });
      expect(e.sent()).toBe(0);
    }
  });

  it("a person corrects the total and releases it: then the CFO signs the corrected figure, never the agent alone", async () => {
    const e = await engine(), id = await e.upload(JOINED);
    const r = await e.host.correctInvoice({ person: PERSON, invoice_id: id, fields: { total: "450.00" } });
    if (!r.ok) throw new Error(r.reason);
    expect(e.row(id)).toMatchObject({ status: "needs_review", total: "450.00" });
    await expect(payApInvoice(e.db, e.bank, id)).rejects.toThrow(/not ready to pay/);
    expect((await e.clear(id)).invoice.status).toBe("ready");
    const p = await e.host.propose(id);
    expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    const terms = JSON.parse((e.db.prepare("SELECT terms_json FROM proposals ORDER BY rowid DESC LIMIT 1").get() as { terms_json: string }).terms_json);
    expect(terms.amount).toBe("450.00");
    expect(e.sent()).toBe(0);
  });

  it("released as it was read, it takes the CFO's signature too", async () => {
    const e = await engine(), id = await e.upload(JOINED);
    expect((await e.clear(id)).invoice.status).toBe("ready");
    expect(await e.host.propose(id)).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect(e.sent()).toBe(0);
  });

  it("a bill with spaces that adds up is ready, as it was", async () => {
    const e = await engine(), id = await e.upload(bill("Rain shell 1 000,00 EUR", "Netto 1 000,00 EUR", "VAT 19% 190,00 EUR", "Total 1 190,00 EUR"));
    expect(e.row(id)).toMatchObject({ status: "ready", total: "1190.00" });
  });
});
