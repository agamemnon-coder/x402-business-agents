import { describe, expect, it } from "vitest";
import { totalAmbiguity } from "../src/ap/reading.js";

/** Net, tax and total on one line, and the total to pay on another: the two must be the same amount (24 Dec 2026). */
const doc = (line: string, due: string) => `INVOICE FA-1\n${line}\n${due}`;
const FR = "Total HT 840,00 € – TVA 20 % 168,00 € – Total TTC 1 008,00 €";
const NL = "Totaal excl. € 840,00 - btw 20% € 168,00 - Totaal incl. € 1.008,00";
const EN = "Total excl. VAT EUR 840.00, VAT 20% EUR 168.00, total incl. VAT EUR 1,008.00";

describe("net, tax and total on one line", () => {
  it("is no doubt when it agrees with the total to pay", () => {
    for (const [l, due] of [[FR, "Net à payer EUR 1 008,00"], [NL, "Te betalen EUR 1.008,00"], [EN, "Amount due EUR 1,008.00"]] as const) expect(totalAmbiguity(doc(l, due)), l).toBeNull();
    expect(totalAmbiguity(doc("Subtotaal € 87,50 · btw 9% € 7,88", "Totaal € 95,38"))).toBeNull();
  });
  it("goes to a person when the document asks for another amount than its own line adds up to", () => {
    for (const [l, due] of [[FR, "Net à payer EUR 9 008,00"], [NL, "Te betalen EUR 9.008,00"], [EN, "Amount due EUR 9,008.00"]] as const) expect(totalAmbiguity(doc(l, due)), l).toMatch(/1008\.00.*9008\.00.*a person checks which one is due/);
  });
});
