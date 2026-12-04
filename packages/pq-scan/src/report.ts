// One call for the whole thing: read .pq-scan.json (if any), scan, and build the PQ-readiness report, the CBOM and the
// SARIF. The date is an argument (the CLI passes today's), so a report can be reproduced for any day.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildCbom, TOOL, type CbomOptions } from "./cbom.js";
import { EMPTY_CONFIG, parseConfig, type ScanConfig } from "./config.js";
import { findings as computeFindings, readiness, SEVERITIES, type AssetReadiness, type Finding, type Severity } from "./readiness.js";
import { POLICY_VERSION } from "./policy.js";
import { languagesRead, scanRepository, type ScanResult } from "./scan.js";
import { score, type Score } from "./score.js";
import { toSarif } from "./sarif.js";

export const CONFIG_FILE = ".pq-scan.json";

export interface ReadinessReport {
  schema: "purser-pq-scan.report/v1";
  tool: string;
  policy: string;
  /** The day the report is computed for (UTC). */
  as_of: string;
  roots: string[];
  languages: ReturnType<typeof languagesRead>;
  counts: Record<AssetReadiness["status"], number>;
  score: Score;
  assets: AssetReadiness[];
  findings: Finding[];
  severities: Record<Severity, number>;
}

export interface Analysis { scan: ScanResult; report: ReadinessReport; cbom: Record<string, unknown>; sarif: Record<string, unknown> }

/** The repository's .pq-scan.json, parsed and validated; the defaults when it has none. */
export function loadConfig(repo: string): ScanConfig {
  const p = join(repo, CONFIG_FILE);
  if (!existsSync(p)) return EMPTY_CONFIG;
  return parseConfig(JSON.parse(readFileSync(p, "utf8")));
}

export function analyse(repo: string, o: { asOf: Date; config?: ScanConfig; roots?: string[] } & CbomOptions): Analysis {
  const base = o.config ?? loadConfig(repo);
  const config = o.roots?.length ? { ...base, roots: o.roots } : base;
  const scan = scanRepository(repo, config);
  const assets = readiness(scan, o.asOf);
  const found = computeFindings(assets, scan);
  const counts = { classical: 0, hybrid: 0, "post-quantum": 0, "not-affected": 0 };
  for (const a of assets) counts[a.status]++;
  const report: ReadinessReport = {
    schema: "purser-pq-scan.report/v1", tool: `${TOOL.name} ${TOOL.version}`, policy: POLICY_VERSION, as_of: o.asOf.toISOString().slice(0, 10),
    roots: config.roots, languages: languagesRead(scan), counts, score: score(assets, found), assets, findings: found,
    severities: Object.fromEntries(SEVERITIES.map((s) => [s, found.filter((f) => f.severity === s).length])) as Record<Severity, number>,
  };
  return { scan, report, cbom: buildCbom(scan, assets, o), sarif: toSarif(scan, found) };
}

/** The report as plain text, for a terminal or a job summary. */
export function formatReport(r: ReadinessReport): string {
  const L = [
    `PQ readiness, ${r.as_of} (${r.policy})`,
    `Score ${r.score.score}/100 (grade ${r.score.grade}); ${r.assets.length} asset(s): ${r.counts["post-quantum"]} post-quantum, ${r.counts.hybrid} hybrid, ${r.counts.classical} classical, ${r.counts["not-affected"]} not affected`,
    `Languages: ${r.languages.map((l) => `${l.language} ${l.files} file(s)${l.support === "partial" ? " (partial: regex stub)" : ""}`).join(", ") || "none found"}`,
    "",
  ];
  const weak = new Set(r.findings.filter((f) => f.kind === "below-minimum").map((f) => f.ref));
  for (const a of r.assets) {
    const nist = a.nistIr8547 ? `; NIST IR 8547: ${a.nistIr8547.deprecatedFrom ? `deprecated from ${a.nistIr8547.deprecatedFrom}, ` : ""}disallowed from ${a.nistIr8547.disallowedFrom} (${a.nistIr8547.stage} now)` : "";
    L.push(`  ${a.status.padEnd(12)} ${a.name} (${a.files} file(s))${a.pqAlongside && a.status === "classical" ? ", post-quantum alongside" : ""}${weak.has(a.ref) ? ", below the policy's minimum" : ""}${nist}`);
  }
  L.push("");
  for (const f of r.findings) {
    L.push(`[${f.severity.toUpperCase()}] ${f.title}`);
    for (const e of f.evidence) L.push(`  evidence: ${e}`);
    L.push(`  proposal (${f.proposal.action}): ${f.proposal.summary}`);
  }
  L.push("", `Score rule: ${r.score.rule}`);
  return L.join("\n");
}
