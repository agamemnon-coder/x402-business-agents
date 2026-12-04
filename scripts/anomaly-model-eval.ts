// Evaluates the anomaly model (src/fraudmodel/) on a labelled SYNTHETIC set and writes the figures to
// docs/security/anomaly-model-eval.json. Every payment in it is made up (src/fraudmodel/synthetic.ts): the figures say how
// the model separates this generator's planted frauds from this generator's normal payments, nothing about a real
// company's payments. Deterministic: the same seeds give the same file.
//
//   npx tsx scripts/anomaly-model-eval.ts            write the file
//   npx tsx scripts/anomaly-model-eval.ts --check    fail if the committed file is not what the code gives now

import { readFileSync, writeFileSync } from "node:fs";
import { fitModel, scorePayment, type PaymentEvent } from "../src/fraudmodel/model.js";
import { ANOMALY_KINDS, plantAnomaly, syntheticHistory, type AnomalyKind } from "../src/fraudmodel/synthetic.js";

const OUT = "docs/security/anomaly-model-eval.json";
const SEEDS = [11, 23, 37, 41, 59];
const CUTOFF = "2026-11-01T00:00:00.000Z";
const PER_KIND = 8;
const DAY = 86_400_000;

interface Case { label: "normal" | AnomalyKind; held: boolean; bits: number }

function evaluate(seed: number): { cases: Case[]; threshold: number; trained: number } {
  const { suppliers, events } = syntheticHistory(seed, { end: "2026-12-01T00:00:00Z" });
  const train = events.filter((e) => e.at < CUTOFF);
  const after = events.filter((e) => e.at >= CUTOFF);
  const model = fitModel(train, { tenant: seed.toString(16).padStart(32, "0"), version: 1, seed, fittedAt: CUTOFF });
  const recent = (at: string, extra: PaymentEvent[] = []) => [...events, ...extra].filter((e) => e.at < at && Date.parse(e.at) > Date.parse(at) - 7 * DAY);
  const cases: Case[] = after.map((e) => {
    const s = scorePayment(model, e, recent(e.at));
    return { label: "normal", held: s.above, bits: s.bits };
  });
  ANOMALY_KINDS.forEach((kind, k) => {
    for (let i = 0; i < PER_KIND; i++) {
      const s = suppliers[(i * 5 + k) % suppliers.length]!;
      const at = after[(i * 7 + k * 3) % after.length]!.at;
      const a = plantAnomaly(kind, s, at, i);
      const sc = scorePayment(model, a.event, recent(a.event.at, a.prior));
      cases.push({ label: kind, held: sc.above, bits: sc.bits });
    }
  });
  return { cases, threshold: model.threshold_bits, trained: train.length };
}

const runs = SEEDS.map((seed) => ({ seed, ...evaluate(seed) }));
const all = runs.flatMap((r) => r.cases);
const tp = all.filter((c) => c.label !== "normal" && c.held).length;
const fp = all.filter((c) => c.label === "normal" && c.held).length;
const fn = all.filter((c) => c.label !== "normal" && !c.held).length;
const tn = all.filter((c) => c.label === "normal" && !c.held).length;
const r4 = (x: number) => Math.round(x * 10_000) / 10_000;
const out = {
  synthetic: true,
  warning: "SYNTHETIC: every payment is generated from a seed by src/fraudmodel/synthetic.ts. These figures describe the model on this generator only, not on any company's real payments.",
  generated_by: "scripts/anomaly-model-eval.ts",
  seeds: SEEDS,
  cutoff: CUTOFF,
  anomalies_per_kind_per_company: PER_KIND,
  totals: { normal: tn + fp, planted: tp + fn, true_positives: tp, false_positives: fp, false_negatives: fn, true_negatives: tn },
  precision: r4(tp / Math.max(1, tp + fp)),
  recall: r4(tp / Math.max(1, tp + fn)),
  false_positive_rate: r4(fp / Math.max(1, fp + tn)),
  recall_by_kind: Object.fromEntries(ANOMALY_KINDS.map((k) => {
    const of = all.filter((c) => c.label === k);
    return [k, r4(of.filter((c) => c.held).length / Math.max(1, of.length))];
  })),
  companies: runs.map((r) => ({ seed: r.seed, trained_on: r.trained, threshold_bits: r.threshold, normal: r.cases.filter((c) => c.label === "normal").length, normal_held: r.cases.filter((c) => c.label === "normal" && c.held).length, planted: r.cases.filter((c) => c.label !== "normal").length, planted_held: r.cases.filter((c) => c.label !== "normal" && c.held).length })),
};
const text = `${JSON.stringify(out, null, 2)}\n`;
if (process.argv.includes("--check")) {
  let committed = "";
  try { committed = readFileSync(OUT, "utf8"); } catch { /* missing */ }
  if (committed !== text) { console.error(`${OUT} is not what scripts/anomaly-model-eval.ts gives now: run it and commit the result`); process.exit(1); }
  console.log(`${OUT} is current`);
} else {
  writeFileSync(OUT, text);
  console.log(`SYNTHETIC evaluation: precision ${out.precision}, recall ${out.recall}, false positive rate ${out.false_positive_rate} (${out.totals.planted} planted, ${out.totals.normal} normal) -> ${OUT}`);
}
