// X-PLAN-110: Ask Purser's retrieval, scored on the held-out set (docs/evals/ask-heldout.json, cloud/src/ask/eval.ts)
// on every run. A change that finds the right documents for fewer questions, or answers off-topic questions from
// unrelated passages more often, than the floors allow fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Claims, HeldOut, scoreClaims, scoreHeldOut } from "../cloud/src/ask/eval.js";
import { claimFault } from "../cloud/src/ask/claims.js";
import { sentenceGate } from "../cloud/src/ask/core.js";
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

describe("a true source under a sentence it does not say (cloud/src/ask/claims.ts, docs/evals/ask-claims.json)", () => {
  const set = Claims.parse(JSON.parse(readFileSync("docs/evals/ask-claims.json", "utf8")));
  it.each([1, 2])("round %i: the false sentences are caught, and the good ones taken away are counted and named", (round) => {
    const s = scoreClaims(set, round);
    console.log(`ask claims ${round}: caught ${s.caught} of ${s.bad}, missed: ${s.missed.join(" | ") || "none"}; good taken away ${s.false_refusals.length} of ${s.good}: ${s.false_refusals.join(" | ") || "none"}`);
    expect(s.caught).toBeGreaterThanOrEqual(set.floors.caught[round - 1]!);
    expect(s.false_refusals.length).toBeLessThanOrEqual(set.floors.false_refusals[round - 1]!);
    const last = set.history.filter((h) => h.round === round).at(-1)!;
    expect([last.caught, last.of, last.false_refusals, last.good]).toEqual([s.caught, s.bad, s.false_refusals.length, s.good]);
  });
  it("a sentence of the docs under its own passage always stands, word for word; a part of it that turns it round does not", () => {
    const stands = (s: string, text: string, prose = true) => { const g = sentenceGate({ sources: text, question: "", secrets: [] }, { cited: [] }); g.learn(text, [text], [prose]); return (g.push(`${s}\n`) + g.end()).trim() !== ""; };
    const lost: string[] = [];
    for (const c of ASK_PACK) for (const x of c.text.split(/(?<=[.!?])\s+/)) {
      const s = x.replace(/\s+/g, " ").trim().replace(/[.!?]$/, ""), text = `${c.title}\n${c.text}`;
      // Sentences another rule takes out, with or without a source, say nothing here.
      if (s.length >= 40 && s.length <= 400 && !/[|#[\]]/.test(s) && stands(`${s}.`, text) && !stands(`${s} [1].`, text)) lost.push(s);
    }
    expect(lost).toEqual([]);
    expect(stands("Independent audit or penetration test has been done [1].", "No independent audit or penetration test has been done.")).toBe(false);
  }, 60_000);
  it("judges only what it can: another language, a record, a sentence without a source and a hedge the source has not are let by", () => {
    const stems = (t: string) => t.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 2);
    const src = { text: "Your assistant can never approve or pay a bill of the company.", prose: true };
    expect(claimFault("Your assistant can approve or pay a bill of the company.", [src], "", stems)).toBe("polarity");
    expect(claimFault("Your assistant can approve or pay a bill of the company.", [], "", stems)).toBeNull();
    expect(claimFault("Your assistant can approve or pay a bill of the company.", [{ ...src, prose: false }], "", stems)).toBeNull();
    expect(claimFault("Your assistant can only approve or pay a bill of the company.", [src], "", stems)).toBeNull();
    expect(claimFault("Je assistent kan een rekening van het bedrijf betalen en keurt die ook goed.", [src], "", stems)).toBeNull();
    // A name is looked for in every language and in a record; the question may name it.
    expect(claimFault("De rekening is van Janssen.", [{ text: '{"vendor":"Berg"}', prose: false }], "", stems)).toBe("name");
    expect(claimFault("The bill is not from Janssen.", [{ text: '{"vendor":"Berg"}', prose: false }], "Is it from Janssen?", stems)).toBeNull();
  });
});
