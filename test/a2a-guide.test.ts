// The developer's guide (docs/integrations/a2a-quickstart.md) is run, not read: every example against a local copy, by the
// script a person runs too (scripts/a2a-guide-check.ts). And that script says so when the page is wrong.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blocksOf, checkGuide, differs, GUIDE } from "../scripts/a2a-guide-check.js";

const md = readFileSync(GUIDE, "utf8");
const wrong = async (from: string, to: string) => { expect(md).toContain(from); return checkGuide(md.replace(from, to)).then(() => "it passed", (e: Error) => e.message); };

describe("the guide from key to first accepted invoice", { timeout: 60_000 }, () => {
  it("is right: every example runs and answers what the page says", async () => {
    expect(await checkGuide(md)).toBe(blocksOf(md).filter((b) => b.lang !== "json").length);
  });
  it("fails the check when an answer, a request, the receiver or a block's language is wrong", async () => {
    expect(await wrong('"approves_payments": false', '"approves_payments": true')).toMatch(/a2a-quickstart\.md:\d+: answer\.approves_payments is false/);
    expect(await wrong('"unit_price": "890.00"', '"unit_price": 890')).toMatch(/answer\.result is undefined/);
    expect(await wrong("challenge.${message.challenge}", "${message.challenge}")).toMatch(/answer\.result is undefined/);
    expect(await wrong("moved:", "went:")).toMatch(/waited 5 seconds/);
    expect(await wrong("```js\n", "```python\n")).toMatch(/does not run/);
  });
  it("compares every field the page shows, and lists in full", () => {
    expect(differs({ a: "…" }, { a: "" })).not.toBeNull();
    expect(differs({ a: "…" }, { a: 1 })).not.toBeNull();
    expect(differs([{ a: 1 }], [{ a: 1 }, { a: 2 }])).not.toBeNull();
    expect(differs({ a: [{ b: "…" }] }, { a: [{ b: "x", c: 2 }], d: 1 })).toBeNull();
  });
});
