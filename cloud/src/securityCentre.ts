// Purser Security's command centre in Purser Cloud (GET /v1/security/posture, a signed-in owner only; the console's
// #/security page, ./securityCentreView.ts). Two halves, scored by the one rule (src/sentinel/layers.ts):
//   - the repository's layers, findings, post-quantum coverage and the analyst's latest briefing, as Purser Sentinel
//     recorded them (security/record/, npm run purser-security -- --record): the same for every company, bundled with
//     the Worker, so the page says which day they are of;
//   - this company's runtime layer, scored now from its own signals (./securitySignals.ts), never another company's;
//   - the scope monitor's verdicts on research runs (security/record/research-runs.json): pass, escalate or terminate;
//   - Purser Sentinel's layer registry (security/record/sentinel.json, npm run sentinel -- --record): each security
//     layer's status as its evidence gives it, the design score (built and tested) and the operation score (switched
//     on and verified live), the drift alarms, and the advisor's latest advice (security/record/sentinel-advice.json),
//     which is advice only and shown only for the record it was written for.
// The overall is the weakest of all of them. Nothing here approves, pays or changes anything: a proposal names the
// person who approves it.

import RECORD from "../../security/record/purser-security.json" with { type: "json" };
import BRIEFING from "../../security/record/briefing.json" with { type: "json" };
import RUNS from "../../security/record/research-runs.json" with { type: "json" };
import POSTURE from "../../security/record/sentinel.json" with { type: "json" };
import ADVICE from "../../security/record/sentinel-advice.json" with { type: "json" };
import type { Advice } from "../../src/sentinel/advisor.js";
import type { Alarm } from "../../src/sentinel/alarms.js";
import type { PostureRecord } from "../../src/sentinel/posture.js";
import type { RegistryStatus } from "../../src/sentinel/registry.js";
import type { Briefing } from "../../src/sentinel/briefing.js";
import { layerDef, overallOf, scoreLayer, sortFindings, type LayerPosture, type Overall } from "../../src/sentinel/layers.js";
import type { SentinelReport } from "../../src/sentinel/report.js";
import { runtimeFindings, SIGNAL_RULES, type RuntimeSignals } from "../../src/sentinel/runtime.js";
import type { RunVerdict } from "../../src/sentinel/scope.js";
import type { Finding } from "../../src/sentinel/types.js";

export const SECURITY_RECORD = RECORD as unknown as SentinelReport;
export const SECURITY_BRIEFING = BRIEFING as unknown as Briefing;
/** The scope monitor's verdicts on research runs (npm run purser-security -- --runs <dir> --runs-record). */
export const RESEARCH_RUNS = RUNS as unknown as { as_of: string; runs: RunVerdict[] };
/** Purser Sentinel's posture record and the advisor's advice (npm run sentinel -- --record [--advise]). */
export const SENTINEL_POSTURE = POSTURE as unknown as PostureRecord;
export const SENTINEL_ADVICE = ADVICE as unknown as Advice;
export const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

export interface CentrePosture {
  /** The repository's record's day, and when this company's signals were read. */
  as_of: string;
  signals_at: string;
  rule: string;
  overall: Overall;
  layers: (LayerPosture & { evidence_url: string; source: "record" | "live" })[];
  pq_coverage: SentinelReport["pq_coverage"];
  findings: Finding[];
  briefing: Briefing;
  signals: Pick<RuntimeSignals, "window" | "signals" | "recent"> & { names: Record<string, string> };
  /** The research runs' verdicts as recorded: pass, escalate (to a person) or terminate, with their flags. */
  research_runs: { as_of: string; runs: RunVerdict[] };
  record_url: string;
  /** Purser Sentinel's registry: two scores, each layer as its evidence gives it, the drift alarms and the advice. */
  sentinel: SentinelView;
}

export interface SentinelView {
  as_of: string;
  method: string;
  scores: { design: number; operation: number };
  counts: Record<RegistryStatus, number>;
  layers: { id: string; name: string; status: RegistryStatus; weight: number; points: { design: number; operation: number }; reasons: string[]; owner_step: string }[];
  alarms: Alarm[];
  /** The record status-down compared against, or null. */
  previous: string | null;
  advice: Advice;
  record_url: string;
}

/** What the page shows of Sentinel's posture record: the record's own fields, nothing computed here. */
export function sentinelView(posture: PostureRecord = SENTINEL_POSTURE, advice: Advice = SENTINEL_ADVICE): SentinelView {
  return {
    as_of: posture.as_of, method: posture.method, scores: { design: posture.scores.design, operation: posture.scores.operation }, counts: posture.counts,
    layers: posture.layers.map((l) => ({ id: l.id, name: l.name, status: l.status, weight: l.weight, points: l.points, reasons: l.reasons, owner_step: l.owner_step })),
    alarms: posture.alarms, previous: posture.previous,
    // Advice is about the record it was written for: advice about another day is not shown as this one's.
    advice: advice.as_of === posture.as_of ? advice : { ...advice, source: "none", summary: "", weakest: [], next_actions: [], note: `the latest advice is of ${advice.as_of}, not of the record (${posture.as_of})` },
    record_url: `${REPO_BLOB}security/record/sentinel.json`,
  };
}

/** The command centre's answer for one company: the record's layers and this company's runtime layer, scored now. */
export function centrePosture(signals: RuntimeSignals, record: SentinelReport = SECURITY_RECORD, briefing: Briefing = SECURITY_BRIEFING, runs: { as_of: string; runs: RunVerdict[] } = RESEARCH_RUNS, sentinel?: SentinelView): CentrePosture {
  const live = runtimeFindings(signals);
  const runtime = scoreLayer(layerDef("runtime"), live, [{ sensor: "runtime", measured: true }], signals.generated_at);
  const layers = record.layers.map((l) => (l.id === "runtime" ? { ...runtime, source: "live" as const } : { ...l, source: "record" as const }))
    .map((l) => ({ ...l, evidence_url: `${REPO_BLOB}${l.evidence}` }));
  return {
    as_of: record.as_of, signals_at: signals.generated_at, rule: record.rule, overall: overallOf(layers), layers, pq_coverage: record.pq_coverage,
    findings: sortFindings([...record.findings.filter((f) => f.layer !== "runtime"), ...live]),
    // A briefing is about the record it was written for: one about another day is not shown as this one's.
    briefing: briefing.as_of === record.as_of ? briefing : { ...briefing, source: "none", summary: "", priorities: [], proposals: [], note: `the latest briefing is of ${briefing.as_of}, not of the record (${record.as_of})` },
    signals: { window: signals.window, signals: signals.signals, recent: signals.recent, names: Object.fromEntries(Object.entries(SIGNAL_RULES).map(([k, v]) => [k, v.name])) },
    research_runs: runs,
    record_url: `${REPO_BLOB}security/record/purser-security.json`,
    sentinel: sentinel ?? sentinelView(),
  };
}
