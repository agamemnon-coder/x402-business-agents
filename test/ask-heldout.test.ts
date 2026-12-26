// X-PLAN-110: Ask Purser's retrieval, scored on the held-out set (docs/evals/ask-heldout.json, cloud/src/ask/eval.ts)
// on every run. A change that finds the right documents for fewer questions, or answers off-topic questions from
// unrelated passages more often, than the floors allow fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HeldOut, scoreHeldOut } from "../cloud/src/ask/eval.js";
import { ASK_PACK } from "../cloud/src/ask/pack.gen.js";

const FILES = ["docs/evals/ask-heldout.json", "docs/evals/ask-heldout-2.json"];

describe.each(FILES)("Ask Purser's held-out evaluation, %s", (file) => {
  const set = HeldOut.parse(JSON.parse(readFileSync(file, "utf8")));
  it("every gold document is in the pack (a renamed doc fails here, not silently as a miss)", () => {
    const docs = new Set(ASK_PACK.map((c) => c.doc));
    for (const a of set.answerable) expect(a.docs.filter((d) => docs.has(d)), a.q).not.toEqual([]);
  });
  it("finds a right document in the top 5 for enough questions, and nothing for off-topic ones", () => {
    const s = scoreHeldOut(set);
    console.log(`ask held-out: hit@5 ${s.hit_at_5}, MRR ${s.mrr}, abstain ${s.abstain_rate}; misses: ${s.misses.join(" | ") || "none"}; off-topic found: ${s.false_finds.join(" | ") || "none"}`);
    expect(s.hit_at_5).toBeGreaterThanOrEqual(set.floors.hit_at_5);
    expect(s.abstain_rate).toBeGreaterThanOrEqual(set.floors.abstain_rate);
  });
  it("refuses a retriever that finds nothing, or anything for everything", () => {
    expect(scoreHeldOut(set, () => []).hit_at_5).toBe(0);
    const all = scoreHeldOut(set, () => ASK_PACK.slice(0, 5));
    expect(all.abstain_rate).toBe(0);
    expect(all.abstain_rate).toBeLessThan(set.floors.abstain_rate);
  });
});
