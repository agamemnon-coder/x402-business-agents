// SARIF 2.1.0 for GitHub code scanning: one rule per finding kind and asset, one result per file that uses the
// asset (at the line of its first use), so each shows on the line it is about. Severity maps to SARIF's level
// (critical and high: error, medium: warning, low and info: note) and to GitHub's security-severity score.

import type { Finding, Severity } from "./readiness.js";
import type { ScanResult } from "./scan.js";
import { TOOL } from "./cbom.js";

const LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note", info: "note" };
/** GitHub's security-severity: 9.0+ critical, 7.0+ high, 4.0+ medium, below low. */
const SECURITY_SEVERITY: Record<Severity, string> = { critical: "9.0", high: "7.5", medium: "5.0", low: "2.0", info: "0.0" };

export function toSarif(scan: ScanResult, findings: readonly Finding[], informationUri = "https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-scan"): Record<string, unknown> {
  const rules = findings.map((f) => ({
    id: f.id,
    name: f.kind === "classical-asset" ? "ClassicalCryptography" : "BelowMinimumCryptography",
    shortDescription: { text: f.title },
    fullDescription: { text: `${f.title}. ${f.evidence.join(". ")}.` },
    help: { text: `${f.proposal.summary}:\n${f.proposal.steps.map((s) => `- ${s}`).join("\n")}`, markdown: `**${f.proposal.summary}**\n\n${f.proposal.steps.map((s) => `- ${s}`).join("\n")}` },
    defaultConfiguration: { level: LEVEL[f.severity] },
    properties: { tags: ["security", "cryptography", "post-quantum"], "security-severity": SECURITY_SEVERITY[f.severity], precision: "medium" },
  }));
  const results = findings.flatMap((f, ruleIndex) =>
    (scan.occurrences.get(f.ref) ?? []).map((o) => ({
      ruleId: f.id,
      ruleIndex,
      level: LEVEL[f.severity],
      message: { text: `${f.title} (${f.proposal.summary})` },
      locations: [{ physicalLocation: { artifactLocation: { uri: o.location, uriBaseId: "%SRCROOT%" }, region: { startLine: o.line } } }],
      partialFingerprints: { "purserPqScan/v1": `${f.id}:${o.location}` },
    })),
  );
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{ tool: { driver: { name: TOOL.name, version: TOOL.version, informationUri, rules } }, results }],
  };
}
