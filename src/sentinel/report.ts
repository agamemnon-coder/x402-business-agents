// Purser Sentinel's deterministic core (security/README.md): every sensor read, every finding placed in its layer, each
// layer scored by the one rule (./layers.ts), for a given day. No model, no network, no clock of its own (the day is an
// argument), no key: the same records on the same day give the same report, byte for byte. Each finding carries its
// evidence and a proposal naming the human step that approves it; the sentinel executes none of them.

import { STEWARD_MODEL } from "../crypto/steward/briefing.js";
import { gatherFacts, type IdentityKeyRow } from "../crypto/steward/facts.js";
import { buildReport as stewardReport } from "../crypto/steward/findings.js";
import { POLICY_VERSION } from "../crypto/steward/policy.js";
import { countBySeverity, LAYERS, overallOf, RULE_VERSION, scoreLayer, sortFindings, type LayerPosture, type Overall } from "./layers.js";
import { advisoriesSensor } from "./sensors/advisories.js";
import { ciSensor } from "./sensors/ci.js";
import { evalsSensor, modelsSensor } from "./sensors/evals.js";
import { guardsSensor } from "./sensors/guards.js";
import { runtimeSensor } from "./sensors/runtime.js";
import { scopeSensor } from "./sensors/scope.js";
import type { RunVerdict } from "./scope.js";
import { pqCoverage, stewardSensors, type PqCoverage } from "./sensors/steward.js";
import { killSwitchSensor, transparencySensor } from "./sensors/transparency.js";
import { zeroTrustSensor } from "./sensors/zeroTrust.js";
import { fraudSensor } from "./sensors/fraud.js";
import { osSensor } from "./sensors/os.js";
import { accessSensor, detectionSensor, integritySensor, payOnceSensor, redteamSensor, tenancySensor } from "./sensors/depth.js";
import { resolve } from "node:path";
import { SENSOR_IDS, SEVERITIES, type Fact, type Finding, type SensorId, type SensorResult, type Severity } from "./types.js";

export const REPORT_SCHEMA = "purser.sentinel/v1";
/** Claude Opus 5.5, on the evaluated list: the sentinel's briefing (./briefing.ts). Here so the models sensor counts it. */
export const SENTINEL_MODEL = "claude-opus-5-5";

export interface GatherOptions {
  root?: string;
  /** A checkpoint chain file, a saved GET /v1/audit/checkpoint-keys answer, the ledger's identity keys: key ages. */
  checkpoints?: string;
  checkpointKeys?: string;
  identityKeys?: { rows: IdentityKeyRow[]; source: string };
  /** An OSV-Scanner JSON output (osv-scanner --format json). */
  osv?: string;
  /** CISA's KEV catalogue (its JSON feed) and FIRST's EPSS scores (the API's JSON), as `npm run threat-intel` saves them. */
  kev?: string;
  epss?: string;
  /** A vitest JSON report of the guards (vitest run test/quantum-margin.test.ts test/randomness.test.ts --reporter=json). */
  guards?: string;
  /** A Purser Cloud runtime signals export (GET /v1/security/signals). */
  signals?: string;
  /** Research runs (purser.research-run/v1): a file or a directory of them, for the scope monitor. */
  runs?: string;
}

export interface SensorSummary { sensor: SensorId; measured: boolean; sources: string[]; facts: Record<string, Fact>; note: string | null; findings: number }

export interface SentinelReport {
  schema: typeof REPORT_SCHEMA;
  /** The scoring rule's version and the Crypto Steward's policy version the findings were computed under. */
  rule: string;
  policy: string;
  /** The day the report is computed for (UTC). */
  as_of: string;
  overall: Overall;
  layers: LayerPosture[];
  pq_coverage: PqCoverage;
  sensors: SensorSummary[];
  counts: Record<Severity, number>;
  findings: Finding[];
  /** The scope monitor's verdict per research run handed over (none in the committed record). */
  research_runs: RunVerdict[];
}

/** Every sensor's result for one day, from the repository (and whatever files a person handed over). */
export function readSensors(o: GatherOptions, now: Date): { results: SensorResult[]; coverage: PqCoverage; runs: RunVerdict[] } {
  const root = resolve(o.root ?? process.cwd());
  const facts = gatherFacts({
    root, ...(o.checkpoints ? { checkpoints: o.checkpoints } : {}), ...(o.checkpointKeys ? { checkpointKeys: o.checkpointKeys } : {}),
    ...(o.identityKeys ? { identityKeys: o.identityKeys } : {}), ...(o.osv ? { osv: o.osv } : {}),
  });
  const steward = stewardReport(facts, now);
  const scope = scopeSensor(root, o.runs ? resolve(o.runs) : null);
  const results = [
    ...stewardSensors(facts, steward, now),
    advisoriesSensor(root, o.osv ? resolve(o.osv) : null, resolve(root, "docs/security/vex/purser.openvex.json"), { kev: o.kev ? resolve(o.kev) : null, epss: o.epss ? resolve(o.epss) : null }, now.toISOString().slice(0, 10)),
    guardsSensor(root, o.guards ? resolve(o.guards) : null),
    zeroTrustSensor(root, now),
    evalsSensor(root, now),
    modelsSensor(root, { "crypto-steward (advisory)": STEWARD_MODEL, "purser-sentinel (advisory)": SENTINEL_MODEL }),
    scope.result,
    transparencySensor(root, now),
    killSwitchSensor(),
    ciSensor(root),
    runtimeSensor(root, o.signals ? resolve(o.signals) : null),
    accessSensor(root), tenancySensor(root), detectionSensor(root), redteamSensor(root, now), payOnceSensor(root), integritySensor(root), osSensor(root), fraudSensor(root),
  ];
  return { results: SENSOR_IDS.map((id) => results.find((r) => r.sensor === id)!), coverage: pqCoverage(facts.cbom), runs: scope.verdicts };
}

/** The report from sensor results: deterministic, no clock read here. */
export function assemble(results: readonly SensorResult[], coverage: PqCoverage, now: Date, runs: readonly RunVerdict[] = []): SentinelReport {
  const day = now.toISOString().slice(0, 10);
  const findings = sortFindings(results.flatMap((r) => r.findings));
  const ids = new Set<string>();
  for (const f of findings) { if (ids.has(f.id)) throw new Error(`purser-security: two findings share the id ${f.id}`); ids.add(f.id); }
  const layers = LAYERS.map((l) => scoreLayer(l, findings, results, day));
  return {
    schema: REPORT_SCHEMA, rule: RULE_VERSION, policy: POLICY_VERSION, as_of: day, overall: overallOf(layers), layers, pq_coverage: coverage,
    sensors: results.map((r) => ({ sensor: r.sensor, measured: r.measured, sources: r.sources, facts: r.facts, note: r.note, findings: r.findings.length })),
    counts: countBySeverity(findings), findings, research_runs: [...runs],
  };
}

export function buildSentinelReport(o: GatherOptions, now: Date): SentinelReport {
  const { results, coverage, runs } = readSensors(o, now);
  return assemble(results, coverage, now, runs);
}

/** The ids of findings at this severity in `now` that `before` did not have: what makes the scheduled run fail. */
export function newFindings(before: Pick<SentinelReport, "findings">, now: Pick<SentinelReport, "findings">, severity: Severity = "critical"): Finding[] {
  const seen = new Set(before.findings.filter((f) => f.severity === severity).map((f) => f.id));
  return now.findings.filter((f) => f.severity === severity && !seen.has(f.id));
}

const STATUS_WORD: Record<string, string> = { ok: "ok", watch: "watch", attention: "needs attention", critical: "critical", unmeasured: "not measured" };

/** The report as plain text, for the terminal. */
export function formatReport(r: SentinelReport): string {
  const L = [
    `Purser Sentinel, ${r.as_of} (${r.rule}; ${r.policy})`,
    `Overall: ${r.overall.score ?? "-"} / 100, ${STATUS_WORD[r.overall.status]}${r.overall.weakest ? ` (weakest layer: ${r.overall.weakest})` : ""}`,
    `Post-quantum coverage: ${r.pq_coverage.percent}% (${r.pq_coverage.pq} post-quantum and ${r.pq_coverage.hybrid} hybrid of ${r.pq_coverage.counted} public-key assets in the CBOM)`,
    `${r.findings.length} finding(s): ${SEVERITIES.map((s) => `${r.counts[s]} ${s}`).join(", ")}`,
    "",
    "Layers:",
    ...r.layers.map((l) => `  ${l.name.padEnd(36)} ${String(l.score ?? "-").padStart(3)}  ${STATUS_WORD[l.status]!.padEnd(16)} sensors ${l.coverage.measured}/${l.coverage.of}  evidence: ${l.evidence}`),
    "",
  ];
  for (const f of r.findings) {
    L.push(`[${f.severity.toUpperCase()}] (${f.layer}) ${f.title}`, `  id: ${f.id}`);
    for (const e of f.evidence) L.push(`  evidence: ${e}`);
    L.push(`  proposal (${f.proposal.action}): ${f.proposal.summary}`);
    for (const s of f.proposal.steps) L.push(`    - ${s}`);
    L.push(`  approved by: ${f.proposal.approvedBy}`, "");
  }
  for (const v of r.research_runs) L.push(`Research run ${v.run_id}: ${v.verdict.toUpperCase()} (${SEVERITIES.map((s) => `${v.counts[s]} ${s}`).join(", ")})${v.escalate_to ? `; to ${v.escalate_to}` : ""}`);
  if (r.research_runs.length) L.push("");
  L.push("Proposals only: the sentinel changes nothing, holds no key, approves, pays and rotates nothing. A person approves each proposal through the step it names.");
  return L.join("\n");
}
