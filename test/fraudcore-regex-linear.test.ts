// The abbreviated-legal-form check on invoice text ran in exponential time (30 Nov 2026: Jazzer.js found it; a
// 154-character name took 30 s). The pattern is now linear; this test holds both the time and the answers.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { namesACompany } from "../src/policy/fraudCore.js";

/** The old pattern, kept here only to prove the new one gives the same answers. */
const OLD = /(?:^|\s)[\p{L}\p{M}]{1,4}[./](?:[\p{L}\p{M}]{1,4}[./]?)+(?=\s|$)/u;
const NEW = /(?:^|\s)[\p{L}\p{M}]{1,4}[./][\p{L}\p{M}]+(?:[./][\p{L}\p{M}]+)*[./]?(?=\s|$)/u;

describe("namesACompany's abbreviated-form check", () => {
  it("answers a long run of letters that does not end in a space quickly (no backtracking blow-up)", () => {
    const name = `Acme s.${"abcd".repeat(60)}!`;
    const t = performance.now();
    namesACompany(name);
    expect(performance.now() - t).toBeLessThan(250);
  });

  it("still recognises abbreviated legal forms", () => {
    for (const n of ["Bergtex s.r.o.", "Nord ذ.م.م", "Alpha ኃ/የተ/የግ/ማ", "Lumen ឯ.ក"]) expect(namesACompany(n), n).toBe(true);
  });

  it("the linear pattern gives the old pattern's answer on short strings", () => {
    const ch = fc.constantFrom("a", "b", "é", "ß", ".", "/", " ", "1");
    fc.assert(fc.property(fc.array(ch, { maxLength: 14 }), (cs) => {
      const s = cs.join("");
      expect(NEW.test(s)).toBe(OLD.test(s));
    }), { numRuns: 20_000 });
  });
});
