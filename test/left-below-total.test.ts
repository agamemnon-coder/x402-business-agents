// A bill whose total is followed by a sum taken off and what is left, in words code does not know as asking to pay
// (26 Dec 2026): the total is read, and a person looks. By the sum alone (src/ap/reading.ts leftBelow), in any language.
import { describe, expect, it } from "vitest";
import { parseApFallback, totalAmbiguity } from "../src/ap/reading.js";

const bill = (...rows: string[]) => ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "INVOICE BTX-2026-77", "Invoice date: 2 November 2026", "Due date: 2 December 2026", ...rows, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX"].join("\n");

describe("what is left below the total", () => {
  it.each([
    ["an advance", ["Total EUR 1,210.00", "Advance EUR 1,000.00", "Remaining EUR 210.00"], "210.00"],
    ["a retention, in Dutch", ["Totaal € 1.462,08", "Garantiesom € 1.000,00", "Saldo € 462,08"], "462.08"],
    ["a count beside the balance", ["Total 1 € 1,209.99", "Skonto € 1,000.00", "Kvar 1 € 209.99"], "209.99"],
    ["two sums taken off", ["Gesamtbetrag 1.210,00 EUR", "Zaliczka 500,00 EUR", "Rückbehalt 60,50 EUR", "Rest 649,50 EUR"], "649.50"],
    ["digits grouped by a space", ["Total TTC 15 085,07 EUR", "Retention 200,00 EUR", "Solde 14 885,07 EUR"], "14885.07"],
    ["no decimals", ["Total EUR 1,210.00", "Advance EUR 1,000", "Remaining EUR 210"], "210.00"],
  ])("%s: held, and the words name it", (_what, rows, left) => {
    const why = totalAmbiguity(bill("Rain shell 1 1,000.00", ...rows));
    expect(why).toContain(`gives ${left} as what is left`);
  });

  it.each([
    ["the total alone", ["Subtotal EUR 1,000.00", "VAT 21% EUR 210.00", "Total EUR 1,210.00"]],
    ["its VAT and net again below it", ["Total EUR 1,210.00", "VAT 21% EUR 210.00", "Net amount EUR 1,000.00"]],
    ["a VAT table below it", ["Total EUR 1,210.00", "21% 1,000.00 210.00 1,210.00"]],
    ["a fee for paying late", ["Total EUR 1,210.00", "Late payment fee EUR 40.00"]],
    ["the same total again", ["Total EUR 1,210.00", "To transfer EUR 1,210.00"]],
  ])("%s: not held for it", (_what, rows) => {
    const text = bill("Rain shell 1 1,000.00", ...rows);
    expect(totalAmbiguity(text)).toBeNull();
    expect(parseApFallback(text).total).toBe("1210.00");
  });
});
