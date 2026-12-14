// /try's approve step: a payment the engine will not plan because a currency would drop below its cash floor is shown as a
// hold with its figures and the way on (another invoice), never the engine's raw sentence and "File it again" (14 Dec 2026).
import { describe, expect, it } from "vitest";
import { FLOOR_HOLD } from "../cloud/src/tryCopy.js";
import { tryPage } from "../cloud/src/tryPage.js";

describe("the cash floor hold on /try's approve step", () => {
  const html = tryPage("test-nonce", { origin: "https://try.test", rpId: "try.test" });
  it("reads the engine's reason into a hold: the currency, the balance after, the floor; the engine's words folded", () => {
    expect(html).toContain("function floorHoldOf(why){");
    expect(html).toContain(String.raw`would (?:now )?drop to (-?[\d,]+\.\d{2}), under its floor of ([\d,]+\.\d{2})`);
    expect(html).toContain("const flw=floorHoldOf(why);if(flw){top.replaceChildren(whyNode(flw,[el('p','',C.floorHold.rule),el('p','',why)]));main.set(C.work.another,()=>show('invoice'));return}");
  });
  it("says nothing was sent, why, and what would make it payable", () => {
    expect(FLOOR_HOLD.head).toBe("Held: this would take {currency} below its cash floor");
    expect(FLOOR_HOLD.said).toBe("Nothing was sent; the invoice stays open.");
    expect(FLOOR_HOLD.rule).toMatch(/not the agent: no payment, even a signed one, goes below the floor/);
  });
});
