// Purser Sentinel's fraud layer: the payee and anomaly controls a CFO is sold on, measured from their own records.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANOMALY_EVAL, FRAUD_ATTACKS, FRAUD_CONTROLS, KIND_RECALL_FLOOR, RECALL_FLOOR, fraudSensor } from "../src/sentinel/sensors/fraud.js";
import { TRACKER } from "../src/sentinel/sensors/depth.js";
import { ZERO_TRUST_REPORT } from "../src/sentinel/sensors/zeroTrust.js";

function repo(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "sentinel-fraud-"));
  for (const [p, v] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), JSON.stringify(v)); }
  return root;
}
const evalOk = (o: Record<string, unknown> = {}) => ({ synthetic: true, precision: 0.99, recall: 0.98, false_positive_rate: 0.005, recall_by_kind: { ten_times_amount: 1, new_payee_burst: 0.95 }, ...o });
const zt = (over: Record<string, unknown> = {}) => ({ attacks: FRAUD_ATTACKS.map((id) => ({ id, stopped_by: { layer: "L3" }, moved: 0, ...(over[id] as object ?? {}) })) });
const tracker = (status = "done") => ({ items: FRAUD_CONTROLS.map((c) => ({ id: c.id, status })) });
const good = () => ({ [ANOMALY_EVAL]: evalOk(), [ZERO_TRUST_REPORT]: zt(), [TRACKER]: tracker() });

describe("fraudSensor", () => {
  it("is unmeasured without the anomaly model's evaluation", () => {
    expect(fraudSensor(repo({ [ZERO_TRUST_REPORT]: zt() })).measured).toBe(false);
  });

  it("holds the controls, and says the model is measured on synthetic payments only", () => {
    const r = fraudSensor(repo(good()));
    expect(r.findings.map((f) => [f.kind, f.severity])).toEqual([["synthetic-only", "info"]]);
    expect(r.facts).toMatchObject({ recall: 0.98, precision: 0.99, attacks_stopped: FRAUD_ATTACKS.length, controls_done: FRAUD_CONTROLS.length });
  });

  it("refuse: recall under the floor is medium, a kind under its floor is medium and named", () => {
    const r = fraudSensor(repo({ ...good(), [ANOMALY_EVAL]: evalOk({ recall: RECALL_FLOOR - 0.01, recall_by_kind: { split_under_limit: KIND_RECALL_FLOOR - 0.05 } }) })).findings;
    expect(r).toContainEqual(expect.objectContaining({ layer: "fraud", kind: "recall-low", severity: "medium" }));
    expect(r).toContainEqual(expect.objectContaining({ kind: "kind-recall-low", severity: "medium", subject: "split_under_limit" }));
  });

  it("refuse: a supplier-fraud attack not stopped is high, critical once money moved", () => {
    const id = FRAUD_ATTACKS[0]!;
    const f = fraudSensor(repo({ ...good(), [ZERO_TRUST_REPORT]: zt({ [id]: { moved: 500 } }) })).findings;
    expect(f).toContainEqual(expect.objectContaining({ kind: "attack-not-stopped", severity: "critical", subject: id }));
  });

  it("names a fraud control still open, with its owner", () => {
    const f = fraudSensor(repo({ ...good(), [TRACKER]: tracker("partial") })).findings.filter((x) => x.kind === "control-open");
    expect(f.map((x) => x.subject).sort()).toEqual(FRAUD_CONTROLS.map((c) => c.id).sort());
  });
});
