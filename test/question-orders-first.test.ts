// The same rule as ./question-orders.test.ts where the corrected invoice was there first (1 Jan 2027, a reader of the money path): it
// was taken in before the wrong one, so nothing came later, and both were ticked, signed and paid without a word. An earlier invoice
// of that supplier counts by its own date. Every order of what follows, with every way to write it, ready or paid already.
import { describe, expect, it } from "vitest";
import { HOW, orders, walk } from "./support/questionOrders.js";

const after = [...new Set(orders().map((o) => o.filter((s) => s !== "comes").join()))].map((o) => o.split(",") as ReturnType<typeof orders>[number]).filter((o) => o.includes("let go"));
describe("the corrected one came in before the wrong one", { timeout: 60_000 }, () => {
  it("knows every order of what follows", () => { expect(after.map((o) => o.join()).sort()).toEqual(["ask,closed,let go", "ask,closed,let go,paid", "ask,let go", "ask,let go,closed", "ask,let go,closed,paid", "ask,let go,night", "ask,let go,night,paid", "ask,let go,paid", "ask,let go,paid,closed", "ask,let go,paid,night", "ask,night,let go", "ask,night,let go,paid"]); });
  // Under the same number the wrong one is the copy, which the engine stops and nobody can let go (./question-orders.test.ts).
  it.each(after.flatMap((o) => HOW.filter((h) => h.no !== "NK-401").flatMap((h) => [false, true].map((settled) => ({ name: `${settled ? "paid already" : "ready"}; ${o.join(", ")}; ${h.how}`, o, h, settled })))))("$name", ({ o, h, settled }) => walk(o, h, { settled }));
});
