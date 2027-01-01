// The orders in which a wrong invoice and its corrected one can come, be asked about, be let go and be paid (31 Dec 2026, after a
// reader of the money path found three that paid both). One rule holds after every one of them: whenever two invoices of one supplier
// can be paid or were paid, and Purser was told that a corrected one was asked for of the earlier, a person reads that before they
// sign the later one: in the list and on its own page, on the payment day, where it has no tick, and where the CFO signs. The real
// engine, the stand-in bank, a real passkey signature, on down to `payments`.
import { describe, expect, it } from "vitest";
import { HOW, orders, walk, type Step } from "./support/questionOrders.js";

describe("whenever both can be paid, a person reads that before they sign the later one", { timeout: 60_000 }, () => {
  const all = orders();
  it("knows every order", () => {
    expect(all.length).toBeGreaterThan(40); const has = (...s: Step[]) => all.some((o) => o.join() === s.join());
    expect([has("ask", "comes", "let go"), has("comes", "ask", "let go"), has("ask", "let go", "paid", "comes"), has("ask", "closed", "let go", "comes"), has("ask", "let go", "night", "paid", "comes")]).toEqual([true, true, true, true, true]);
  });
  // Every order with one way to write the corrected one, and the orders the reader found with every way.
  const found = ["comes,ask,let go", "ask,let go,comes", "ask,let go,paid,comes"], cases = all.flatMap((o, i) => HOW.filter((_h, n) => found.includes(o.join()) || n === i % HOW.length).map((h) => ({ name: `${o.join(", ")}; ${h.how}`, o, h })));
  it.each(cases)("$name", ({ o, h }) => walk(o, h));
});
