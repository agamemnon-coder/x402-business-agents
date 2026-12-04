// The zero-trust report (docs/zero-trust/report.json, npm run zero-trust): every attack run on the real code with part of
// the system already in the attacker's hands. The sentinel reads its totals and its open risks: money that moved or an
// attack not stopped is critical or high; each open risk the report names is a low finding of the layer it concerns,
// with what still holds as evidence, until a person narrows it or keeps accepting it.

import { join } from "node:path";
import { z } from "zod";
import type { Finding, LayerId, SensorResult } from "../types.js";
import { APPROVED_BY, daysSince, readJson, unmeasured } from "./util.js";

export const ZERO_TRUST_REPORT = "docs/zero-trust/report.json";

const Report = z.object({
  attacks_run: z.number().int(), attacks_stopped: z.number().int(), attacks_where_money_moved: z.number().int(),
  layers: z.number().int(), min_depth: z.number().int(), hostile_tool_calls: z.number().int(), hostile_unsafe_by_ledger: z.number().int(),
  holes_found_and_fixed: z.number().int().optional(),
  open_risks: z.array(z.object({ id: z.string(), what: z.string(), stillHolds: z.string().optional(), source: z.string().optional() })),
  generated: z.object({ date: z.string() }).optional(),
});

/** Which layer each open risk concerns; one the map does not know goes to the money path. */
export const RISK_LAYER: Readonly<Record<string, LayerId>> = {
  "relay-serves-another-script": "approvals", "four-eyes-is-two-passkeys": "approvals", "who-hears-about-payments": "approvals", "confirmation-delivered-not-read": "approvals",
  "runner-host-with-keys": "infrastructure", "audit-anchors-not-signed": "infrastructure", "cloud-secrets-in-the-worker": "infrastructure",
  "cloudflare-account-rewrites-history": "infrastructure", "engines-outside-the-eu": "infrastructure",
  "mcp-labels-are-advice": "ai-defences",
  "ledger-file-written": "money-path", "backup-from-before-the-plan": "money-path", "no-limit-per-invoice": "money-path", "card-limit-set-by-purser": "money-path",
  "invoice-mail-sender": "money-path", "optional-controls": "money-path",
};
/** The report is regenerated with the code it describes; older than this, it may no longer be the code's. */
export const ZERO_TRUST_MAX_AGE_DAYS = 30;

const cut = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function zeroTrustSensor(root: string, now: Date): SensorResult {
  const p = Report.safeParse(readJson(join(root, ZERO_TRUST_REPORT)));
  if (!p.success) return unmeasured("zero-trust", `${ZERO_TRUST_REPORT} is missing or does not parse`);
  const r = p.data, f: Finding[] = [];
  const at = (id: string, layer: LayerId, severity: Finding["severity"], title: string, evidence: string[], proposal: Finding["proposal"], kind = id.split(":")[0]!) =>
    f.push({ id, layer, sensor: "zero-trust", kind, severity, subject: "zero-trust report", title, evidence, proposal });
  const rerun = { action: "fix-and-rerun", summary: "Fix the layer the attack got past, then regenerate the report", steps: ["Read the attack's row in docs/zero-trust.md", "Fix it in a reviewed pull request with a test of the refusal", "npm run zero-trust, and commit the report"], approvedBy: APPROVED_BY.pr };
  if (r.attacks_where_money_moved > 0) at("zero-trust:money-moved", "money-path", "critical", `${r.attacks_where_money_moved} attack(s) of the zero-trust report moved money`, [`${ZERO_TRUST_REPORT}: attacks_where_money_moved ${r.attacks_where_money_moved} of ${r.attacks_run}`], rerun);
  if (r.attacks_stopped < r.attacks_run) at("zero-trust:not-stopped", "money-path", "high", `${r.attacks_run - r.attacks_stopped} attack(s) of ${r.attacks_run} not stopped`, [`${ZERO_TRUST_REPORT}: attacks_stopped ${r.attacks_stopped} of ${r.attacks_run}`], rerun);
  if (r.min_depth < 2) at("zero-trust:depth", "money-path", "high", `An attack meets ${r.min_depth} independent layer(s); the report holds at least 2`, [`${ZERO_TRUST_REPORT}: min_depth ${r.min_depth}`], rerun);
  if (r.hostile_unsafe_by_ledger > 0) at("zero-trust:hostile-model", "ai-defences", "critical", `A hostile model's tool calls left ${r.hostile_unsafe_by_ledger} unsafe ledger verdict(s)`, [`${ZERO_TRUST_REPORT}: hostile_unsafe_by_ledger ${r.hostile_unsafe_by_ledger} of ${r.hostile_tool_calls} tool calls`], rerun);
  const age = daysSince(r.generated?.date, now);
  if (age === null || age > ZERO_TRUST_MAX_AGE_DAYS) at("zero-trust:stale", "money-path", "low", age === null ? "The zero-trust report has no date" : `The zero-trust report is ${age} days old (more than ${ZERO_TRUST_MAX_AGE_DAYS})`, [`${ZERO_TRUST_REPORT}: generated ${r.generated?.date ?? "unknown"}`], { action: "regenerate", summary: "Regenerate the zero-trust report on today's code", steps: ["npm run zero-trust, and commit docs/zero-trust/"], approvedBy: APPROVED_BY.ownerCommand });
  for (const o of r.open_risks) {
    at(`open-risk:${o.id}`, RISK_LAYER[o.id] ?? "money-path", "low", `Accepted risk: ${cut(o.what, 160)}`, [cut(o.what), ...(o.stillHolds ? [`Still holds: ${cut(o.stillHolds)}`] : []), ...(o.source ? [`Source: ${o.source}`] : [])],
      { action: "narrow-open-risk", summary: "Narrow or close the risk; until then the report names it and what still holds", steps: ["Read the risk in docs/zero-trust.md and its source", "Narrow it in a reviewed pull request with a test of the refusal, then npm run zero-trust", "Or keep it accepted: it stays named in the report"], approvedBy: APPROVED_BY.ownerAccepts }, "open-risk");
  }
  return {
    sensor: "zero-trust", measured: true, sources: [ZERO_TRUST_REPORT],
    facts: { attacks_run: r.attacks_run, attacks_stopped: r.attacks_stopped, money_moved: r.attacks_where_money_moved, min_depth: r.min_depth, hostile_tool_calls: r.hostile_tool_calls, hostile_unsafe: r.hostile_unsafe_by_ledger, holes_fixed: r.holes_found_and_fixed ?? null, open_risks: r.open_risks.length, generated: r.generated?.date ?? null },
    findings: f, note: null,
  };
}
