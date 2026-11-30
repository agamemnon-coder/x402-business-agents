// 30 Nov: Jazzer.js (approval-terms) found the phone page's payout-reason words read a code through the object's
// prototype: a reason "constructor" or "toString" got a function, and the approval screen threw on terms checkOption
// had accepted. A code is now looked up among the table's own keys only.
import { describe, expect, it } from "vitest";
import { reasonWords } from "../src/approve/client.js";

describe("reasonWords", () => {
  it("words the known codes", () => {
    expect(reasonWords("goods_purchased")).toBe("Goods purchased");
  });
  it("never reads a code through the prototype", () => {
    for (const code of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) expect(typeof reasonWords(code), code).toBe("string");
    expect(reasonWords("to_string")).toBe("To string");
  });
});
