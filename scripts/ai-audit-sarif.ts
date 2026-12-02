// The weekly AI security audit's findings as SARIF (.github/workflows/claude-security-audit.yml; docs/ai-engineering.md).
// Claude reads the repository with read-only tools and returns its findings as structured output that fits AUDIT_SCHEMA;
// this script reads that output from the action's execution file (never from an env value, which a run's log prints)
// and turns it into one SARIF 2.1.0 run for GitHub code scanning, which only people with write access to the repository
// read: findings are never public (v1.7.0). Each finding is held to the repository: its file must exist and its line
// must be in that file, or its message says so and it points at a place that exists. The workflow seals the file for
// the upload job (scripts/sealed-findings.mjs); the run's log and summary get a count, nothing more.
//   EXECUTION_FILE=… SHA=… RUN_URL=… node scripts/ai-audit-sarif.ts <out-dir>
// writes <out-dir>/audit.sarif and <out-dir>/count.txt.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** Code scanning's category for these results: one per workflow, so each week's audit replaces the last. */
export const CATEGORY = "claude-security-audit";
export const WORKFLOW = ".github/workflows/claude-security-audit.yml";
export const MODEL = "claude-opus-5-5";
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export const AREAS = ["money-path", "tenant-isolation", "approvals", "webhooks", "untrusted-text", "secrets", "other"] as const;

/** The structured output the workflow asks Claude for (claude_args --json-schema holds the same, test-checked). */
export const AUDIT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: [...SEVERITIES] },
          area: { type: "string", enum: [...AREAS] },
          title: { type: "string" },
          file: { type: "string" },
          line: { type: "integer" },
          trigger: { type: "string" },
          impact: { type: "string" },
          fix: { type: "string" },
        },
        required: ["severity", "area", "title", "file", "line", "impact", "fix"],
      },
    },
  },
  required: ["summary", "findings"],
} as const;

type Severity = (typeof SEVERITIES)[number];
export interface Finding { severity: Severity; area: (typeof AREAS)[number]; title: string; file: string; line: number; trigger?: string; impact: string; fix: string }
export interface AuditSarif { sarif: Record<string, unknown>; count: number; unplaced: number }
export interface Repo { lines(file: string): number | null }

/** GitHub reads a rule's security-severity (0 to 10) for its critical/high/medium/low label. */
export const SECURITY_SEVERITY: Record<Severity, string> = { critical: "9.5", high: "8.0", medium: "5.5", low: "3.0" };
const LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note" };

/** The repository on disk: a file's line count, or null when the path is not a file inside it. */
export const diskRepo = (root = "."): Repo => ({
  lines(file) {
    if (!/^[\w@.+-]+(?:\/[\w@.+-]+)*$/.test(file) || file.split("/").some((p) => p === ".." || p === ".")) return null;
    const p = join(root, file);
    if (!existsSync(p) || !statSync(p).isFile()) return null;
    return readFileSync(p, "utf8").split("\n").length;
  },
});

const MAX_FIELD = 4000;
/** Claude's text, bounded and with no HTML comment to hide text in. */
export function clean(s: unknown, max = MAX_FIELD): string {
  let t = String(s ?? "").replace(/\r/g, "");
  // Until none is left: removing one marker can join the halves of another ("<!-<!---->-" leaves "<!--").
  for (let prev = ""; prev !== t; ) { prev = t; t = t.replace(/<!--|--!?>/g, ""); }
  t = t.trim();
  return t.length > max ? `${t.slice(0, max)} …(cut)` : t;
}
const oneLine = (s: unknown, max = 200) => clean(s, max).replace(/\s+/g, " ");

/** Parses and checks Claude's structured output; throws on anything that does not fit the schema. */
export function parseAudit(json: string): { summary: string; findings: Finding[] } {
  const o = JSON.parse(json) as { summary?: unknown; findings?: unknown };
  if (typeof o !== "object" || o === null || typeof o.summary !== "string" || !Array.isArray(o.findings)) throw new Error("audit: not {summary, findings[]}");
  const findings = o.findings.map((f: Partial<Finding>, i: number) => {
    for (const k of ["title", "file", "impact", "fix"] as const) if (typeof f[k] !== "string" || !f[k]) throw new Error(`audit: finding ${i + 1} has no ${k}`);
    if (!SEVERITIES.includes(f.severity as Severity)) throw new Error(`audit: finding ${i + 1}: severity ${String(f.severity)}`);
    if (!AREAS.includes(f.area as Finding["area"])) throw new Error(`audit: finding ${i + 1}: area ${String(f.area)}`);
    if (!Number.isInteger(f.line) || (f.line as number) < 1) throw new Error(`audit: finding ${i + 1}: line ${String(f.line)}`);
    return f as Finding;
  });
  return { summary: o.summary, findings };
}

/** The structured output from claude-code-action's execution file: the last result message's, as JSON text. */
export function structuredOutput(executionFile: string): string {
  const messages = JSON.parse(executionFile) as { type?: string; structured_output?: unknown }[];
  const result = Array.isArray(messages) ? [...messages].reverse().find((m) => m?.type === "result") : undefined;
  if (!result || result.structured_output === undefined || result.structured_output === null) throw new Error("audit: no structured output in the execution file (the run failed or ran out of turns)");
  return JSON.stringify(result.structured_output);
}

const fingerprint = (...parts: string[]) => `${createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 16)}:1`;

/** One SARIF run: a rule per area and severity, a result per finding, most severe first, each placed in the repository. */
export function auditSarif(json: string, ctx: { sha: string; runUrl: string }, repo: Repo = diskRepo()): AuditSarif {
  const { summary, findings } = parseAudit(json);
  const sorted = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  let unplaced = 0;
  const rules = new Map<string, Record<string, unknown>>();
  const results = sorted.map((f) => {
    const ruleId = `ai-audit/${f.area}/${f.severity}`;
    if (!rules.has(ruleId)) {
      rules.set(ruleId, {
        id: ruleId, name: `AiAudit/${f.area}/${f.severity}`,
        shortDescription: { text: `AI security audit: ${f.area}, ${f.severity}` },
        fullDescription: { text: `A finding of the weekly AI security audit (${MODEL}, read-only tools) in the area ${f.area}. Advisory: a claim to verify.` },
        defaultConfiguration: { level: LEVEL[f.severity] },
        properties: { "security-severity": SECURITY_SEVERITY[f.severity], tags: ["security", "ai-audit", f.area] },
      });
    }
    const n = repo.lines(f.file);
    let uri = f.file, line = f.line, where = "";
    if (n === null) { uri = WORKFLOW; line = 1; where = `Claimed location ${oneLine(f.file, 300)}:${f.line} is not in the repository at this commit: check this finding first.\n\n`; }
    else if (f.line > n) { line = 1; where = `Claimed line ${f.line}, but the file has ${n} lines: check this finding first.\n\n`; }
    if (where) unplaced++;
    const text = [
      `${where}[${f.severity}] ${oneLine(f.title)}`, "",
      ...(f.trigger ? [`What triggers it: ${oneLine(f.trigger, MAX_FIELD)}`] : []),
      `What it reaches: ${oneLine(f.impact, MAX_FIELD)}`, "",
      `Proposed fix: ${clean(f.fix)}`, "",
      `Advisory: a claim to verify, as from any reviewer; nothing merges or deploys on its say-so. Commit ${ctx.sha.slice(0, 12)}, run ${ctx.runUrl}.`,
    ].join("\n");
    return {
      ruleId, level: LEVEL[f.severity], message: { text },
      locations: [{ physicalLocation: { artifactLocation: { uri, uriBaseId: "%SRCROOT%" }, region: { startLine: line } } }],
      partialFingerprints: { primaryLocationLineHash: fingerprint(f.area, f.file, oneLine(f.title)) },
    };
  });
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "Claude security audit", informationUri: "https://github.com/anthropics/claude-code-action", semanticVersion: "1.0.0", rules: [...rules.values()] } },
      results,
      properties: { model: MODEL, commit: ctx.sha, run: ctx.runUrl, summary: clean(summary) },
    }],
  };
  return { sarif, count: results.length, unplaced };
}

if (process.argv[1]?.endsWith("ai-audit-sarif.ts")) {
  const out = process.argv[2];
  if (!out) throw new Error("usage: node scripts/ai-audit-sarif.ts <out-dir> (EXECUTION_FILE, SHA, RUN_URL in the environment)");
  const file = process.env.EXECUTION_FILE ?? "";
  if (!file || !existsSync(file)) { console.error("::error::the audit left no execution file (it failed before it ran)"); process.exit(1); }
  let json: string;
  try { json = structuredOutput(readFileSync(file, "utf8")); } catch { console.error("::error::the audit returned no structured output (it failed or ran out of turns)"); process.exit(1); }
  const r = auditSarif(json, { sha: process.env.SHA ?? "", runUrl: process.env.RUN_URL ?? "" });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "audit.sarif"), `${JSON.stringify(r.sarif, null, 2)}\n`);
  writeFileSync(join(out, "count.txt"), String(r.count));
  // A count only: what the findings say stays in code scanning.
  console.log(`${r.count} finding(s), for code scanning (category ${CATEGORY})`);
}
