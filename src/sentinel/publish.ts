// What Purser Sentinel's report becomes outside the terminal:
// - SARIF 2.1.0 for GitHub code scanning (category purser-security), which only people with write access read: one rule
//   per finding kind, one result per finding, its level and security-severity from the finding's severity, a stable
//   fingerprint from the finding's id (so an alert stays one alert across runs and closes when the finding goes);
// - the public summary (security/record/public-summary.json): scores, statuses and counts only, for the public /security
//   page. No finding's title or evidence, no proposal, no company's signal: nothing a reader could act against.

import type { SentinelReport } from "./report.js";
import type { Finding, Severity } from "./types.js";

const LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note", info: "note" };
/** GitHub's security-severity: critical at 9.0 and above, high 7.0, medium 4.0, low above 0. */
const SECURITY_SEVERITY: Record<Severity, string> = { critical: "9.5", high: "8.0", medium: "5.5", low: "3.0", info: "0.0" };
const REPO_PATH = /(?:^|[\s(:])((?:docs|src|cloud|test|security|scripts|\.github)\/[\w./@-]+\.(?:json|jsonl|ts|ya?ml|md|txt))/;

/** The file a finding points at: the first repository path its evidence or subject names that exists, else the layer's record. */
export function locationOf(f: Finding, fallback: string, exists: (path: string) => boolean): string {
  for (const t of [...f.evidence, f.subject]) {
    const m = t.match(REPO_PATH);
    if (m && exists(m[1]!)) return m[1]!;
  }
  return fallback;
}

export function toSarif(r: SentinelReport, exists: (path: string) => boolean, briefing?: { model: string | null; summary: string; why: Map<string, string> } | null) {
  const kinds = [...new Set(r.findings.map((f) => f.kind))].sort();
  const evidenceOf = new Map(r.layers.map((l) => [l.id, l.evidence]));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: {
        name: "Purser Sentinel", informationUri: "https://github.com/agamemnon-coder/x402-business-agents/blob/main/security/README.md", semanticVersion: "1.0.0",
        rules: kinds.map((k) => ({ id: `purser-security/${k}`, name: k, shortDescription: { text: `Purser Sentinel: ${k}` }, helpUri: "https://github.com/agamemnon-coder/x402-business-agents/blob/main/security/layers.md" })),
      } },
      automationDetails: { id: `purser-security/${r.as_of}` },
      properties: { as_of: r.as_of, rule: r.rule, policy: r.policy, overall: r.overall, ...(briefing ? { briefing: { model: briefing.model, summary: briefing.summary } } : {}) },
      results: r.findings.map((f) => {
        const why = briefing?.why.get(f.id);
        return {
          ruleId: `purser-security/${f.kind}`, level: LEVEL[f.severity],
          message: { text: [`[${f.severity}] ${f.title}`, `Evidence: ${f.evidence.join(" | ")}`, `Proposal: ${f.proposal.summary}`, `Approved by: ${f.proposal.approvedBy}`, ...(why ? [`Analyst (advisory): ${why}`] : [])].join("\n") },
          locations: [{ physicalLocation: { artifactLocation: { uri: locationOf(f, evidenceOf.get(f.layer) ?? "security/README.md", exists) } } }],
          partialFingerprints: { "purserSecurityFinding/v1": f.id },
          properties: { "security-severity": SECURITY_SEVERITY[f.severity], severity: f.severity, layer: f.layer, sensor: f.sensor, tags: ["security", `layer:${f.layer}`] },
        };
      }),
    }],
  };
}

export const SUMMARY_SCHEMA = "purser.security-summary/v1";

export function publicSummary(r: SentinelReport) {
  return {
    schema: SUMMARY_SCHEMA,
    as_of: r.as_of,
    rule: r.rule,
    overall: { score: r.overall.score, status: r.overall.status, weakest: r.overall.weakest },
    layers: r.layers.map((l) => ({ id: l.id, name: l.name, status: l.status, score: l.score, checked: l.checked, evidence: l.evidence, sensors: `${l.coverage.measured} of ${l.coverage.of}` })),
    counts: r.counts,
    pq_coverage: { percent: r.pq_coverage.percent, pq: r.pq_coverage.pq, hybrid: r.pq_coverage.hybrid, counted: r.pq_coverage.counted, rule: r.pq_coverage.rule },
    note: "Scores, statuses and counts only, computed by code from the repository's committed records (npm run purser-security). No finding's detail and no company's runtime signal is published; the owner reads those in Purser Cloud's command centre and in code scanning.",
  };
}
