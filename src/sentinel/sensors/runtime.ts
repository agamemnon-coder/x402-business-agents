// Purser Cloud's runtime signals from a saved export (GET /v1/security/signals, the owner's "Download the signals" in
// the command centre): parsed with zod (the file is data), then the findings src/sentinel/runtime.ts gives. Without an
// export the runtime layer is unmeasured: the repository holds no company's signals, and the sentinel never fetches them.

import { readFileSync } from "node:fs";
import { RuntimeSignals, runtimeFindings, SIGNAL_IDS } from "../runtime.js";
import type { Finding, SensorResult } from "../types.js";
import { APPROVED_BY, rel, unmeasured } from "./util.js";

const NOT_GIVEN: Finding = {
  id: "runtime-not-given", layer: "runtime", sensor: "runtime", kind: "signals-not-given", severity: "info", subject: "Purser Cloud",
  title: "No runtime signals were given: Purser Cloud's command centre scores them live, per company",
  evidence: ["the repository holds no company's signals; an owner downloads them from the command centre (GET /v1/security/signals)"],
  proposal: { action: "read-signals", summary: "Hand the sentinel a company's signals", steps: ["In Purser Cloud, Settings, Security command centre: Download the signals (a signed-in owner)", "npm run purser-security -- --signals <file>"], approvedBy: APPROVED_BY.ownerCommand },
};

export function runtimeSensor(root: string, path: string | null): SensorResult {
  if (!path) return unmeasured("runtime", "no runtime signals were given", [NOT_GIVEN]);
  const x = RuntimeSignals.parse(JSON.parse(readFileSync(path, "utf8")));
  const facts: SensorResult["facts"] = { tenant: x.tenant, window_hours: x.window.hours, generated_at: x.generated_at };
  for (const id of SIGNAL_IDS) facts[id] = x.signals[id].count;
  return { sensor: "runtime", measured: true, sources: [rel(root, path)], facts, findings: runtimeFindings(x), note: null };
}
