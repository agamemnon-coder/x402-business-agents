// The amount in a rule written in plain words (src/headless/terms.ts). Breaks if "€1500" becomes EUR 150: the CFO would
// be asked to sign another limit than the one that was written.
import { describe, expect, it } from "vitest";
import { eurAmountOf, ruleDraftOf } from "../src/headless/terms.js";

describe("an amount in EUR, as it was written", () => {
  it.each([
    ["€1500", "1500.00"], ["1500 euro", "1500.00"], ["EUR 25000", "25000.00"], ["€1500.50", "1500.50"], ["€1500,50", "1500.50"], ["€123456", "123456.00"],
    ["€500", "500.00"], ["€5", "5.00"], ["500 euro", "500.00"], ["€1,250.00", "1250.00"], ["€1.250,00", "1250.00"], ["€1.250", "1250.00"], ["€1 250", "1250.00"],
    ["€1,250,000", "1250000.00"], ["up to €500.", "500.00"], ["up to €500, then ask", "500.00"], ["€500 for 2 days", "500.00"],
  ])("%s is %s", (text, eur) => expect(eurAmountOf(text)).toBe(eur));

  it.each(["€1500.5", "€1.5000", "€15,00,00", "€12.345.67", "1500.505 euro", "€1234567890", "€1'500", "€2k", "€2 million", "€3 mln", "€1 500.5", "€1 5000", "2k euro", "up to €1500.5, not €200", "€200, never €1500.5", "no amount"])("%s is no amount it can be sure of: none, never a part of it", (text) => expect(eurAmountOf(text)).toBeNull());

  it("the draft the CFO is shown carries the whole amount", () => {
    expect(ruleDraftOf("agents may pay alone up to €1500")).toEqual({ kind: "limit", key: "ap.alone_eur", to: "1500.00" });
    expect(ruleDraftOf("agents may pay alone up to €1500.5")).toMatchObject({ kind: "unmapped" });
  });
});
