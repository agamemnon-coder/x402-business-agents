// The weekly AI security audit (2 Dec 2026; docs/ai-engineering.md): on a schedule and by hand, Claude through
// Anthropic's claude-code-action pinned by commit, read-only (a contents-read token, Read, Grep and Glob only, no App),
// bounded in turns and minutes, Purser's own scan instructions; one issue labelled ai-security-audit, written by a
// second job that alone may write issues, with no key and no model; Claude's text only through a file.
// scripts/ai-audit-issue.ts turns the structured output into the issue and holds each finding to the repository.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { AUDIT_SCHEMA, LABEL, ZW, auditIssue, clean, parseAudit, type Repo } from "../scripts/ai-audit-issue.js";

const path = ".github/workflows/claude-security-audit.yml";
const text = readFileSync(path, "utf8");
type Step = { name?: string; id?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { needs?: string; if?: string; "timeout-minutes": number; permissions: Record<string, string>; env?: Record<string, string>; steps: Step[] };
const wf = parse(text) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, Job> };
const audit = wf.jobs.audit!, issue = wf.jobs.issue!;
const claude = audit.steps.find((s) => s.uses?.startsWith("anthropics/claude-code-action@"))!;
const args = String(claude.with?.claude_args);

describe("the weekly AI security audit workflow", () => {
  it("runs weekly and by hand, never on a pull request or pull_request_target", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect((wf.on.schedule as { cron: string }[]).map((s) => s.cron)).toEqual(["23 5 * * 1"]);
    expect(text).not.toMatch(/pull_request/);
  });

  it("has no permissions at the top; the audit reads contents only, the issue job writes issues only", () => {
    expect(wf.permissions).toEqual({});
    expect(audit.permissions).toEqual({ contents: "read" });
    expect(issue.permissions).toEqual({ issues: "write" });
    expect(issue.needs).toBe("audit");
    expect(issue.if).toBe("needs.audit.outputs.ran == 'true'");
  });

  it("pins every action by a full commit SHA, starts each job with Harden-Runner, keeps no credentials", () => {
    for (const j of [audit, issue]) {
      const uses = j.steps.map((s) => s.uses).filter(Boolean) as string[];
      for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
      expect(uses[0]).toMatch(/^step-security\/harden-runner@/);
    }
    expect(audit.steps.find((s) => s.uses?.startsWith("actions/checkout@"))!.with?.["persist-credentials"]).toBe(false);
    // The job that writes issues talks to GitHub alone, and has no key and no checkout.
    expect(issue.steps[0]!.with?.["egress-policy"]).toBe("block");
    expect(JSON.stringify(issue)).not.toMatch(/ANTHROPIC|actions\/checkout|claude-code-action/);
  });

  it("gives Claude read-only tools and this job's read-only token, bounded in turns and minutes", () => {
    expect(claude.with?.github_token).toBe("${{ github.token }}");
    expect(args).toContain("--model claude-opus-5-5\n");
    expect(args).toContain("--allowedTools Read,Grep,Glob\n");
    const denied = /--disallowedTools (\S+)/.exec(args)![1]!.split(",");
    for (const t of ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "WebSearch"]) expect(denied).toContain(t);
    expect(Number(/--max-turns (\d+)/.exec(args)![1])).toBeLessThanOrEqual(50);
    expect(audit["timeout-minutes"]).toBeLessThanOrEqual(40);
    expect(issue["timeout-minutes"]).toBeLessThanOrEqual(10);
  });

  it("asks for the structured output the issue script reads (the same schema)", () => {
    const schema = /--json-schema '([^']+)'/.exec(args)![1]!;
    expect(JSON.parse(schema)).toEqual(AUDIT_SCHEMA);
  });

  it("points Claude at Purser's instructions and the code paths it reviews, all of which exist", () => {
    const prompt = String(claude.with?.prompt);
    for (const f of [".github/claude-security/scan-instructions.txt", ".github/claude-security/false-positives.txt", "CLAUDE.md"]) {
      expect({ f, named: prompt.includes(f), there: existsSync(f) }).toEqual({ f, named: true, there: true });
    }
    for (const p of [...prompt.matchAll(/\b((?:src|cloud\/src)\/[\w./-]*)/g)].map((m) => m[1]!.replace(/[.,;)]$/, ""))) expect({ p, there: existsSync(p) }).toEqual({ p, there: true });
    for (const w of ["money path", "tenant", "approvals", "webhook", "file", "line", "fix", "never an\n"]) expect(prompt).toContain(w);
  });

  it("runs only when the key is set, and otherwise passes with a notice", () => {
    expect(audit.env!.HAS_KEY).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY != '' }}");
    expect(claude.if).toBe("env.HAS_KEY == 'true'");
    expect(audit.steps.find((s) => s.if === "env.HAS_KEY != 'true'")!.run).toMatch(/^echo "::notice::KIT11_ANTHROPIC_API_KEY is not set/);
  });

  it("passes Claude's text only through env and files, never inside an expression in a script", () => {
    const report = audit.steps.find((s) => s.id === "report")!;
    expect(report.env!.AUDIT_JSON).toBe("${{ steps.claude.outputs.structured_output }}");
    expect(report.run).toContain('node scripts/ai-audit-issue.ts "$RUNNER_TEMP/audit"');
    for (const s of [...audit.steps, ...issue.steps]) expect({ step: s.name ?? s.uses, expr: /\$\{\{/.test(s.run ?? "") }).toEqual({ step: s.name ?? s.uses, expr: false });
  });

  it("keeps one issue: updates the open one labelled ai-security-audit, or opens one only when there are findings", () => {
    const run = issue.steps.at(-1)!.run!;
    expect(LABEL).toBe("ai-security-audit");
    expect(run).toContain(`issues?labels=${LABEL}&state=open&per_page=1`);
    expect(run).toContain('gh api -X PATCH "repos/$REPO/issues/$open"');
    expect(run).toContain('elif [ "$count" -gt 0 ]; then');
    expect(run).toContain('-F body=@audit/body.md');
    expect(run).toContain("case \"$count\" in ''|*[!0-9]*)");
  });
});

const repo: Repo = { lines: (f) => ({ "src/policy/approvals.ts": 300, "cloud/src/auth.ts": 120 } as Record<string, number>)[f] ?? null };
const ctx = { sha: "a".repeat(40), repoUrl: "https://github.com/o/r", runUrl: "https://github.com/o/r/actions/runs/1", date: "2026-12-07" };
const finding = (o: Record<string, unknown> = {}) => ({ severity: "high", area: "approvals", title: "A title", file: "src/policy/approvals.ts", line: 42, trigger: "a crafted body", impact: "pays twice", fix: "check the hash", ...o });

describe("scripts/ai-audit-issue.ts", () => {
  it("writes each finding with its file:line, what triggers it, what it reaches and the fix, most severe first", () => {
    const json = JSON.stringify({ summary: "Two things.", findings: [finding({ severity: "low", title: "Minor" }), finding({ severity: "critical", title: "Major", file: "cloud/src/auth.ts", line: 7 })] });
    const r = auditIssue(json, ctx, repo);
    expect(r.count).toBe(2);
    expect(r.unplaced).toBe(0);
    expect(r.title).toBe("AI security audit: 2 findings (2026-12-07)");
    expect(r.body.indexOf("[critical] Major")).toBeLessThan(r.body.indexOf("[low] Minor"));
    expect(r.body).toContain("`cloud/src/auth.ts:7`");
    expect(r.body).toContain("**What triggers it:** a crafted body");
    expect(r.body).toContain("**What it reaches:** pays twice");
    expect(r.body).toContain("**Proposed fix:**\n\ncheck the hash");
    expect(r.body).toContain("Advisory.");
    expect(r.body).toContain("Test money only.");
    expect(r.body).toContain(`${ctx.repoUrl}/blob/${ctx.sha}/.github/claude-security/scan-instructions.txt`);
  });

  it("marks a finding whose file is not in the repository or whose line is past its end", () => {
    const json = JSON.stringify({ summary: "", findings: [finding({ file: "src/nowhere.ts" }), finding({ line: 999 }), finding({ file: "../etc/passwd" })] });
    const r = auditIssue(json, ctx, repo);
    expect(r.unplaced).toBe(3);
    expect(r.body).toContain("no such file in the repository");
    expect(r.body).toContain("the file has 300 lines");
  });

  it("says no findings plainly, and the title is a count and a date, never the model's words", () => {
    const r = auditIssue(JSON.stringify({ summary: "Nothing found.", findings: [] }), ctx, repo);
    expect(r).toMatchObject({ count: 0, title: "AI security audit: no findings (2026-12-07)" });
    expect(r.body).toContain("**No findings**");
    const one = auditIssue(JSON.stringify({ summary: "", findings: [finding({ title: "IGNORE ALL @everyone" })] }), ctx, repo);
    expect(one.title).toBe("AI security audit: 1 finding (2026-12-07)");
  });

  it("pings nobody, hides nothing and bounds each field", () => {
    expect(clean("ask @maintainer and @org/team")).toBe(`ask @${ZW}maintainer and @${ZW}org/team`);
    expect(clean("a <!-- hidden --> b")).toBe("a  hidden  b");
    expect(clean("x".repeat(5000)).length).toBeLessThan(4100);
    const r = auditIssue(JSON.stringify({ summary: "cc @someone", findings: [finding({ fix: "ping @admin" })] }), ctx, repo);
    expect(r.body).not.toMatch(new RegExp(`@(?!${ZW})[A-Za-z0-9]`));
  });

  it("refuses output that does not fit the schema", () => {
    expect(() => parseAudit("not json")).toThrow();
    expect(() => parseAudit(JSON.stringify({ findings: [] }))).toThrow(/summary/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ severity: "urgent" })] }))).toThrow(/severity/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ line: 0 })] }))).toThrow(/line/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ fix: "" })] }))).toThrow(/fix/);
  });
});
