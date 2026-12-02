// The weekly AI security audit's issue (.github/workflows/claude-security-audit.yml; docs/ai-engineering.md). Claude
// reads the repository with read-only tools and returns its findings as structured output that fits AUDIT_SCHEMA; this
// script turns that into the issue's title and Markdown, and holds each finding to the repository: its file must exist
// and its line must be in that file, or the issue says so next to it. Claude's text is data: no @mention in it pings
// anyone, no field runs to more than a few thousand characters, and the title is ours (a count and a date), never its.
// The workflow does the GitHub calls.
//   AUDIT_JSON='{"summary":"…","findings":[…]}' SHA=… REPO_URL=… RUN_URL=… node scripts/ai-audit-issue.ts <out-dir>
// writes <out-dir>/title.txt, body.md and count.txt.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

export const LABEL = "ai-security-audit";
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

export interface Finding { severity: (typeof SEVERITIES)[number]; area: (typeof AREAS)[number]; title: string; file: string; line: number; trigger?: string; impact: string; fix: string }
export interface AuditIssue { title: string; body: string; count: number; unplaced: number }
export interface Repo { lines(file: string): number | null }

/** The repository on disk: a file's line count, or null when the path is not a file inside it. */
export const diskRepo = (root = "."): Repo => ({
  lines(file) {
    if (!/^[\w@.+-]+(?:\/[\w@.+-]+)*$/.test(file) || file.split("/").some((p) => p === ".." || p === ".")) return null;
    const p = join(root, file);
    if (!existsSync(p) || !statSync(p).isFile()) return null;
    return readFileSync(p, "utf8").split("\n").length;
  },
});

/** A zero-width space: put after an @, it stops GitHub reading a mention. */
export const ZW = String.fromCharCode(0x200b);
const MAX_FIELD = 4000, MAX_BODY = 60_000;
/** Claude's text, made safe to post: no @mention pings anyone, no HTML comment hides text, and each field is bounded. */
export function clean(s: unknown, max = MAX_FIELD): string {
  const t = String(s ?? "").replace(/\r/g, "").replace(/<!--|-->/g, "").replace(/@(?=[A-Za-z0-9])/g, `@${ZW}`).trim();
  return t.length > max ? `${t.slice(0, max)} …(cut)` : t;
}
const oneLine = (s: unknown, max = 200) => clean(s, max).replace(/\s+/g, " ");

/** Parses and checks Claude's structured output; throws on anything that does not fit the schema. */
export function parseAudit(json: string): { summary: string; findings: Finding[] } {
  const o = JSON.parse(json) as { summary?: unknown; findings?: unknown };
  if (typeof o !== "object" || o === null || typeof o.summary !== "string" || !Array.isArray(o.findings)) throw new Error("audit: not {summary, findings[]}");
  const findings = o.findings.map((f: Partial<Finding>, i: number) => {
    for (const k of ["title", "file", "impact", "fix"] as const) if (typeof f[k] !== "string" || !f[k]) throw new Error(`audit: finding ${i + 1} has no ${k}`);
    if (!SEVERITIES.includes(f.severity as Finding["severity"])) throw new Error(`audit: finding ${i + 1}: severity ${String(f.severity)}`);
    if (!AREAS.includes(f.area as Finding["area"])) throw new Error(`audit: finding ${i + 1}: area ${String(f.area)}`);
    if (!Number.isInteger(f.line) || (f.line as number) < 1) throw new Error(`audit: finding ${i + 1}: line ${String(f.line)}`);
    return f as Finding;
  });
  return { summary: o.summary, findings };
}

/** The issue: its title (a count and a date), and the findings, most severe first, each with where it is and the fix. */
export function auditIssue(json: string, ctx: { sha: string; repoUrl: string; runUrl: string; date: string }, repo: Repo = diskRepo()): AuditIssue {
  const { summary, findings } = parseAudit(json);
  const sorted = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  let unplaced = 0;
  const parts = sorted.map((f, i) => {
    const n = repo.lines(f.file);
    const where = n === null ? `\`${oneLine(f.file, 300)}\`:${f.line} (no such file in the repository at this commit: check this finding first)`
      : f.line > n ? `\`${f.file}:${f.line}\` (the file has ${n} lines: check this finding first)` : `\`${f.file}:${f.line}\``;
    if (n === null || f.line > n) unplaced++;
    return [
      `### ${i + 1}. [${f.severity}] ${oneLine(f.title)}`, "",
      `- **Where:** ${where}`,
      `- **Area:** ${f.area}`,
      ...(f.trigger ? [`- **What triggers it:** ${oneLine(f.trigger, MAX_FIELD)}`] : []),
      `- **What it reaches:** ${oneLine(f.impact, MAX_FIELD)}`, "",
      "**Proposed fix:**", "", clean(f.fix), "",
    ].join("\n");
  });
  const count = sorted.length;
  const bySeverity = SEVERITIES.map((s) => [s, sorted.filter((f) => f.severity === s).length] as const).filter(([, k]) => k).map(([s, k]) => `${k} ${s}`).join(", ");
  const head = [
    `The weekly AI security audit: Claude (\`${MODEL}\`, read-only tools) read the money path, tenant isolation, the approvals and the webhook handling at commit \`${ctx.sha.slice(0, 12)}\`, against [.github/claude-security/scan-instructions.txt](${ctx.repoUrl}/blob/${ctx.sha}/.github/claude-security/scan-instructions.txt). Run: ${ctx.runUrl}`,
    "",
    "> Advisory. Each finding is a claim to verify, as from any reviewer: nothing here is a confirmed vulnerability until a person reproduces it, and nothing merges or deploys on its say-so. Test money only. A finding whose file or line is not in the repository is marked; check those first.",
    "",
    `**${count === 0 ? "No findings" : `${count} finding${count === 1 ? "" : "s"}`}**${bySeverity ? ` (${bySeverity})` : ""}, ${ctx.date}.`,
    "",
    clean(summary),
    "",
  ].join("\n");
  let body = `${head}\n${parts.join("\n")}`.trimEnd() + "\n";
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n\n…(cut: the run's log has the rest)\n`;
  const title = `AI security audit: ${count === 0 ? "no findings" : `${count} finding${count === 1 ? "" : "s"}`} (${ctx.date})`;
  return { title, body, count, unplaced };
}

if (process.argv[1]?.endsWith("ai-audit-issue.ts")) {
  const out = process.argv[2];
  if (!out) throw new Error("usage: node scripts/ai-audit-issue.ts <out-dir> (AUDIT_JSON, SHA, REPO_URL, RUN_URL in the environment)");
  const json = process.env.AUDIT_JSON ?? "";
  if (!json.trim()) { console.error("::error::the audit returned no structured output (it failed or ran out of turns)"); process.exit(1); }
  const issue = auditIssue(json, { sha: process.env.SHA ?? "", repoUrl: process.env.REPO_URL ?? "", runUrl: process.env.RUN_URL ?? "", date: new Date().toISOString().slice(0, 10) });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "title.txt"), issue.title);
  writeFileSync(join(out, "body.md"), issue.body);
  writeFileSync(join(out, "count.txt"), String(issue.count));
  console.log(`${issue.count} finding(s), ${issue.unplaced} not placed in the repository`);
}
