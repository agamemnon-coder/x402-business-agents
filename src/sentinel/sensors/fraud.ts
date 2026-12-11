// Purser Sentinel's fraud layer (11 Dec 2026, the owner: "more layers"): the payee and anomaly controls, from their own
// records. The anomaly model's evaluation (docs/security/anomaly-model-eval.json, npm run anomaly-model-eval): its
// recall, its precision and each kind's recall against fixed floors, and the plain fact that it is measured on synthetic
// payments; the zero-trust report's supplier-fraud attacks, each stopped with no money moved; and the master checklist's
// own status of the fraud controls (bank-account change quarantine, Verification of Payee, anomaly detection, allowlists).
// Deterministic: no clock, no network, no model (invariant 6: the scores are code's).

import { join } from "node:path";
import { z } from "zod";
import type { Finding, SensorResult } from "../types.js";
import { TRACKER, attackSensor } from "./depth.js";
import { APPROVED_BY, readJson, unmeasured } from "./util.js";

export const ANOMALY_EVAL = "docs/security/anomaly-model-eval.json";
/** Below these the model misses too much to be the second line it is sold as. */
export const RECALL_FLOOR = 0.95;
export const PRECISION_FLOOR = 0.95;
export const KIND_RECALL_FLOOR = 0.85;
/** The zero-trust attacks on the supplier side: a changed invoice, a forced or rewritten approval, injected text. */
export const FRAUD_ATTACKS = ["supplier-invoice-changed-after-signing", "supplier-invoice-four-eyes", "supplier-invoice-forced-past-signatures", "terms-rewritten-to-look-the-same", "injection-invoice", "hostile-agent-supplier-invoice"] as const;
/** The master checklist's fraud controls, and the severity while one is open. */
export const FRAUD_CONTROLS: readonly { id: string; what: string; severity: Finding["severity"] }[] = [
  { id: "P13-009", what: "a changed bank account quarantined until confirmed out of band", severity: "high" },
  { id: "P13-022", what: "anomaly detection on amount, supplier age, frequency, region and timing", severity: "medium" },
  { id: "P13-010", what: "Verification / Confirmation of Payee where the rail offers it", severity: "low" },
  { id: "P13-024", what: "beneficiary allowlists, currency, rail and geographic rules", severity: "low" },
];

const Eval = z.object({ synthetic: z.boolean().optional(), precision: z.number(), recall: z.number(), false_positive_rate: z.number().optional(), recall_by_kind: z.record(z.string(), z.number()).optional() }).passthrough();
const Tracker = z.union([z.object({ items: z.array(z.object({ id: z.string(), status: z.string() }).passthrough()) }).passthrough(), z.array(z.object({ id: z.string(), status: z.string() }).passthrough())]);

export function fraudSensor(root: string): SensorResult {
  const e = Eval.safeParse(readJson(join(root, ANOMALY_EVAL)));
  if (!e.success) return unmeasured("fraud", `${ANOMALY_EVAL} is missing or does not parse`);
  const r = attackSensor("fraud", "fraud", FRAUD_ATTACKS, root);
  const f: Finding[] = r.measured ? r.findings : [];
  const rerun: Finding["proposal"] = { action: "improve-model", summary: "Improve the anomaly model where it misses, then evaluate it again", steps: ["Read the misses in the evaluation", "Change src/fraudmodel/ in a reviewed pull request with a test of the case it missed", "npm run anomaly-model-eval, and commit its record"], approvedBy: APPROVED_BY.pr };
  const add = (kind: string, severity: Finding["severity"], subject: string, title: string, evidence: string, proposal = rerun) => f.push({ id: `fraud:${kind}:${subject}`, layer: "fraud", sensor: "fraud", kind, severity, subject, title, evidence: [evidence], proposal });
  if (e.data.recall < RECALL_FLOOR) add("recall-low", "medium", ANOMALY_EVAL, `The anomaly model catches ${(e.data.recall * 100).toFixed(1)}% of planted frauds (floor ${RECALL_FLOOR * 100}%)`, `${ANOMALY_EVAL}: recall ${e.data.recall}`);
  if (e.data.precision < PRECISION_FLOOR) add("precision-low", "low", ANOMALY_EVAL, `The anomaly model's precision is ${(e.data.precision * 100).toFixed(1)}% (floor ${PRECISION_FLOOR * 100}%): too many holds on honest payments`, `${ANOMALY_EVAL}: precision ${e.data.precision}`);
  for (const [kind, v] of Object.entries(e.data.recall_by_kind ?? {})) if (v < KIND_RECALL_FLOOR) add("kind-recall-low", "medium", kind, `The anomaly model catches ${(v * 100).toFixed(0)}% of "${kind}" (floor ${KIND_RECALL_FLOOR * 100}%)`, `${ANOMALY_EVAL}: recall_by_kind.${kind} ${v}`);
  if (e.data.synthetic !== false) add("synthetic-only", "info", ANOMALY_EVAL, "The anomaly model is measured on synthetic payments only, not on a company's real ones", `${ANOMALY_EVAL}: synthetic true`,
    { action: "measure-on-pilot", summary: "Evaluate the model on a pilot company's own payments, with its consent", steps: ["Agree it in the pilot's scope (docs/pilot/)", "Run the evaluation on its ledger, keeping the data with the company", "Record only the figures"], approvedBy: APPROVED_BY.ownerPartner });
  const t = Tracker.safeParse(readJson(join(root, TRACKER)));
  const items = t.success ? (Array.isArray(t.data) ? t.data : t.data.items) : [];
  let done = 0;
  for (const c of FRAUD_CONTROLS) {
    const it = items.find((i) => i.id === c.id);
    if (it?.status === "done") { done += 1; continue; }
    add("control-open", c.severity, c.id, `Not in place yet: ${c.what} (${c.id})`, `${TRACKER}: ${c.id} status ${it?.status ?? "absent"}`,
      { action: "finish-control", summary: `Finish ${c.id}: ${c.what}`, steps: ["Read the item's gap in the tracker", "Build it with a test of the refusal in a reviewed pull request, or do the owner's or partner's step it names"], approvedBy: APPROVED_BY.pr });
  }
  return { sensor: "fraud", measured: true, sources: [ANOMALY_EVAL, ...(r.measured ? r.sources : []), TRACKER],
    facts: { recall: e.data.recall, precision: e.data.precision, ...(r.measured ? { attacks_held: r.facts.attacks_held, attacks_stopped: r.facts.attacks_stopped } : {}), controls: FRAUD_CONTROLS.length, controls_done: done }, findings: f, note: r.measured ? null : r.note };
}
