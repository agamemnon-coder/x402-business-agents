// The held-out evaluation of Ask Purser's retrieval (X-PLAN-110; docs/evals/ask-heldout.json): questions written
// without looking at the retriever's scores and never used to tune it. For each answerable question, whether a
// passage of a document a right answer cites from is among the TOP_K found (hit@k) and how high the first one ranks
// (mean reciprocal rank); for each off-topic question, whether nothing is found (so Ask answers "I don't know" instead
// of an answer from unrelated passages). test/ask-heldout.test.ts scores it on every run and holds it to the floors.
import { z } from "zod";
import { retrieve, sentenceGate, TOP_K } from "./core.js";
import type { AskChunk } from "../../../src/ask/chunk.js";

export const HeldOut = z.strictObject({
  format: z.literal("purser.ask-heldout/v1"),
  note: z.string(),
  floors: z.strictObject({ hit_at_5: z.number().min(0).max(1), abstain_rate: z.number().min(0).max(1) }),
  history: z.array(z.strictObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), change: z.string().max(600), hit_at_5: z.number(), mrr: z.number(), abstain_rate: z.number() })).min(1),
  answerable: z.array(z.strictObject({ q: z.string().min(3).max(300), docs: z.array(z.string().min(1)).min(1) })).min(10),
  off_topic: z.array(z.string().min(3).max(300)).min(3),
});
export type HeldOut = z.infer<typeof HeldOut>;

export interface HeldOutScore { hit_at_5: number; mrr: number; abstain_rate: number; misses: string[]; false_finds: string[] }

const round = (x: number) => Math.round(x * 1000) / 1000;

export function scoreHeldOut(set: HeldOut, find: (q: string) => readonly AskChunk[] = (q) => retrieve(q, TOP_K)): HeldOutScore {
  let hits = 0, rr = 0;
  const misses: string[] = [];
  for (const a of set.answerable) {
    const rank = find(a.q).findIndex((c) => a.docs.includes(c.doc));
    if (rank >= 0) { hits++; rr += 1 / (rank + 1); } else misses.push(a.q);
  }
  const falseFinds = set.off_topic.filter((q) => find(q).length > 0);
  return { hit_at_5: round(hits / set.answerable.length), mrr: round(rr / set.answerable.length), abstain_rate: round(1 - falseFinds.length / set.off_topic.length), misses, false_finds: falseFinds };
}

// --- Sentences under a true source (./claims.ts; docs/evals/ask-claims.json) -------------------------------------------------
const ClaimCase = z.strictObject({ source: z.string(), q: z.string(), sentence: z.string(), holds: z.boolean(), wrong: z.enum(["name", "polarity", "words"]).optional(), round: z.number().int() });
export const Claims = z.strictObject({
  format: z.literal("purser.ask-claims/v1"), note: z.string(), /** One for each round. */ floors: z.strictObject({ caught: z.tuple([z.number().int(), z.number().int()]), false_refusals: z.tuple([z.number().int(), z.number().int()]) }),
  history: z.array(z.strictObject({ at: z.string(), round: z.number().int(), what: z.string(), caught: z.number().int(), of: z.number().int(), false_refusals: z.number().int(), good: z.number().int() })),
  sources: z.array(z.strictObject({ id: z.string(), prose: z.boolean(), text: z.string() })), cases: z.array(ClaimCase),
});
export type Claims = z.infer<typeof Claims>;
export interface ClaimScore { good: number; false_refusals: string[]; bad: number; caught: number; missed: string[] }
/** Each sentence through the gate an answer goes through (./core.ts sentenceGate), its source the only one there is. */
export function scoreClaims(set: Claims, round?: number): ClaimScore {
  const out: ClaimScore = { good: 0, false_refusals: [], bad: 0, caught: 0, missed: [] };
  for (const k of set.cases) {
    if (round && k.round !== round) continue;
    const src = set.sources.find((s) => s.id === k.source);
    if (!src) throw new Error(`no source ${k.source}`);
    const gate = sentenceGate({ sources: src.text, question: k.q, secrets: [] }, { cited: [] });
    gate.learn(src.text, [src.text], [src.prose]);
    const kept = (gate.push(`${k.sentence}\n`) + gate.end()).trim() !== "";
    if (k.holds) { out.good++; if (!kept) out.false_refusals.push(k.sentence); } else { out.bad++; if (kept) out.missed.push(k.sentence); else out.caught++; }
  }
  return out;
}
