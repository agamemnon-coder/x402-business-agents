// The weekly AI security audit (2 Dec 2026; docs/ai-engineering.md): on a schedule and by hand, Claude through
// Anthropic's claude-code-action pinned by commit, read-only (a contents-read token, Read, Grep and Glob only, no App),
// bounded in turns and minutes, Purser's own scan instructions. Its findings are never public (v1.7.0): they go to
// GitHub code scanning as SARIF, which only people with write access read, uploaded by a second job that holds
// security-events: write and no model key; between the two jobs they travel sealed (AES-256-GCM with the repository
// secret AI_FINDINGS_KEY), so the run's artifact is unreadable to anyone who downloads it. The public run shows a count.
// scripts/ai-audit-sarif.ts turns the structured output into SARIF and holds each finding to the repository.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { AUDIT_SCHEMA, CATEGORY, auditSarif, clean, parseAudit, structuredOutput, type Repo } from "../scripts/ai-audit-sarif.js";

const path = ".github/workflows/claude-security-audit.yml";
const text = readFileSync(path, "utf8");
type Step = { name?: string; id?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { needs?: string; if?: string; "timeout-minutes": number; permissions: Record<string, string>; env?: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
const wf = parse(text) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, Job> };
const audit = wf.jobs.audit!, sarif = wf.jobs.sarif!;
const claude = audit.steps.find((s) => s.uses?.startsWith("anthropics/claude-code-action@"))!;
const args = String(claude.with?.claude_args);
const hosts = (j: Job) => String(j.steps[0]!.with?.["allowed-endpoints"] ?? "").trim().split(/\s+/);

describe("the weekly AI security audit workflow", () => {
  it("runs weekly and by hand, never on a pull request or pull_request_target", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect((wf.on.schedule as { cron: string }[]).map((s) => s.cron)).toEqual(["23 5 * * 1"]);
    expect(text).not.toMatch(/pull_request/);
  });

  it("has two jobs: the audit reads contents only; the SARIF job alone writes security events, and holds no model key", () => {
    expect(Object.keys(wf.jobs)).toEqual(["audit", "sarif"]);
    expect(wf.permissions).toEqual({});
    expect(audit.permissions).toEqual({ contents: "read" });
    expect(sarif.permissions).toEqual({ contents: "read", "security-events": "write" });
    expect(sarif.needs).toBe("audit");
    expect(sarif.if).toBe("github.ref == 'refs/heads/main' && needs.audit.outputs.ran == 'true'");
    expect(JSON.stringify(sarif)).not.toMatch(/ANTHROPIC|claude-code-action/);
  });

  it("writes no issue, no comment and no pull request: nothing it finds is public", () => {
    expect(text).not.toMatch(/issues: write|pull-requests: write|repos\/\$REPO\/issues|gh issue|gh pr/);
    expect(text).not.toMatch(/labels(\[\]=|=)ai-security-audit|name=ai-security-audit/); // the old issue label
    expect(text).not.toContain("body.md");
  });

  it("pins every action by a full commit SHA, starts each job with Harden-Runner on block, keeps no credentials", () => {
    for (const j of [audit, sarif]) {
      const uses = j.steps.map((s) => s.uses).filter(Boolean) as string[];
      for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
      expect(uses[0]).toMatch(/^step-security\/harden-runner@/);
      expect(j.steps[0]!.with?.["egress-policy"]).toBe("block");
      for (const h of hosts(j)) expect(h).toMatch(/^[a-z0-9.-]+\.[a-z]+:443$/);
      for (const s of j.steps.filter((x) => x.uses?.startsWith("actions/checkout@"))) expect(s.with?.["persist-credentials"]).toBe(false);
    }
    expect(text).not.toMatch(/allowed-endpoints: \|/);
  });

  it("the audit job reaches only GitHub, npm, the Claude Code download and the Anthropic API (the action's own hosts, read at its SHA)", () => {
    expect(hosts(audit).sort()).toEqual([
      "api.anthropic.com:443", "api.github.com:443", "claude.ai:443", "downloads.claude.ai:443", "github.com:443", "nodejs.org:443",
      "objects.githubusercontent.com:443", "pipelines.actions.githubusercontent.com:443", "raw.githubusercontent.com:443",
      "registry.npmjs.org:443", "release-assets.githubusercontent.com:443", "results-receiver.actions.githubusercontent.com:443",
    ]);
    expect(hosts(sarif).sort()).toEqual(["api.github.com:443", "github.com:443", "pipelines.actions.githubusercontent.com:443", "results-receiver.actions.githubusercontent.com:443"]);
  });

  it("gives Claude read-only tools and this job's read-only token, bounded in turns and minutes, with no report in the summary", () => {
    expect(claude.with?.github_token).toBe("${{ github.token }}");
    expect(claude.with?.display_report).toBe("false");
    expect(claude.with?.show_full_output).toBeUndefined();
    expect(args).toContain("--model claude-opus-5-5\n");
    expect(args).toContain("--allowedTools Read,Grep,Glob\n");
    // A strict list: default mode refuses a call outside it, where the action's auto mode would leave it to a review.
    expect([...args.matchAll(/--permission-mode (\S+)/g)].map((m) => m[1])).toEqual(["default"]);
    const denied = /--disallowedTools (\S+)/.exec(args)![1]!.split(",");
    for (const t of ["Bash", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "WebSearch"]) expect(denied).toContain(t);
    expect(Number(/--max-turns (\d+)/.exec(args)![1])).toBeLessThanOrEqual(50);
    expect(audit["timeout-minutes"]).toBeLessThanOrEqual(40);
    expect(sarif["timeout-minutes"]).toBeLessThanOrEqual(10);
  });

  it("asks for the structured output the SARIF script reads (the same schema)", () => {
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

  it("runs only when both secrets are set (the model key and the sealing key); a week without an audit is a red run that says why", () => {
    expect(audit.env!.HAS_KEY).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY != '' && secrets.AI_FINDINGS_KEY != '' }}");
    expect(claude.if).toBe("env.HAS_KEY == 'true'");
    expect(audit.steps.find((s) => s.if === "env.HAS_KEY != 'true'")!.run).toMatch(/^echo "::error title=No audit this week::nothing was read, nothing was spent; what this workflow needs is in docs\/ai-engineering\.md"; exit 1$/);
    const why = audit.steps.find((s) => s.run === 'node scripts/ai-refused.ts "No audit this week"')!;
    expect(why.if).toBe("failure() && steps.claude.outcome == 'failure'");
    expect(why.env).toEqual({ EXECUTION_FILE: "${{ steps.claude.outputs.execution_file }}" });
  });

  it("never puts Claude's text in a log, an env value, an output or a summary: only a file path, then a count", () => {
    const report = audit.steps.find((s) => s.id === "report")!;
    // An env value is printed in the step's log header; the structured output must never be one.
    expect(text).not.toContain("outputs.structured_output");
    expect(report.env!.EXECUTION_FILE).toBe("${{ steps.claude.outputs.execution_file }}");
    expect(report.env!.FINDINGS_KEY).toBe("${{ secrets.AI_FINDINGS_KEY }}");
    expect(report.run).toContain('node scripts/ai-audit-sarif.ts "$RUNNER_TEMP/audit"');
    expect(report.run).toContain('node scripts/sealed-findings.mjs seal "$RUNNER_TEMP/audit/audit.sarif" "$RUNNER_TEMP/sealed/audit.sarif.sealed"');
    expect(report.run).toContain('rm -f "$RUNNER_TEMP/audit/audit.sarif"');
    expect(audit.outputs).toEqual({ ran: "${{ steps.report.outputs.ran }}", count: "${{ steps.report.outputs.count }}" });
    for (const s of [...audit.steps, ...sarif.steps]) expect({ step: s.name ?? s.uses, expr: /\$\{\{/.test(s.run ?? "") }).toEqual({ step: s.name ?? s.uses, expr: false });
    for (const s of [...audit.steps, ...sarif.steps]) expect({ step: s.name ?? s.uses, tee: /tee|cat .*sarif/.test(s.run ?? "") }).toEqual({ step: s.name ?? s.uses, tee: false });
  });

  it("keeps only the sealed file as the run's artifact, for a day", () => {
    const up = audit.steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"))!;
    expect(up.with).toMatchObject({ name: "ai-security-audit-sealed", path: "${{ runner.temp }}/sealed", "retention-days": 1, "if-no-files-found": "error" });
  });

  it("the SARIF job opens the sealed file and uploads it to code scanning under its own category", () => {
    const checkout = sarif.steps.find((s) => s.uses?.startsWith("actions/checkout@"))!;
    expect(checkout.with).toMatchObject({ "sparse-checkout": "scripts/sealed-findings.mjs", "sparse-checkout-cone-mode": false, "persist-credentials": false });
    const open = sarif.steps.find((s) => s.run?.includes("sealed-findings.mjs open"))!;
    expect(open.env).toEqual({ FINDINGS_KEY: "${{ secrets.AI_FINDINGS_KEY }}" });
    const up = sarif.steps.find((s) => s.uses?.startsWith("github/codeql-action/upload-sarif@"))!;
    expect(up.with).toMatchObject({ sarif_file: "${{ runner.temp }}/audit.sarif", category: CATEGORY });
    expect(CATEGORY).toBe("claude-security-audit");
  });
});

const repo: Repo = { lines: (f) => ({ "src/policy/approvals.ts": 300, "cloud/src/auth.ts": 120 } as Record<string, number>)[f] ?? null };
const ctx = { sha: "a".repeat(40), runUrl: "https://github.com/o/r/actions/runs/1" };
const finding = (o: Record<string, unknown> = {}) => ({ severity: "high", area: "approvals", title: "A title", file: "src/policy/approvals.ts", line: 42, trigger: "a crafted body", impact: "pays twice", fix: "check the hash", ...o });
type Sarif = { version: string; $schema: string; runs: { tool: { driver: { name: string; rules: { id: string; properties: Record<string, unknown> }[] } }; results: { ruleId: string; level: string; message: { text: string }; locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[]; partialFingerprints: Record<string, string> }[] }[] };

describe("scripts/ai-audit-sarif.ts", () => {
  it("writes each finding as a SARIF result with its file:line, what triggers it, what it reaches and the fix", () => {
    const json = JSON.stringify({ summary: "Two things.", findings: [finding({ severity: "low", title: "Minor" }), finding({ severity: "critical", title: "Major", file: "cloud/src/auth.ts", line: 7, area: "tenant-isolation" })] });
    const r = auditSarif(json, ctx, repo);
    expect(r.count).toBe(2);
    expect(r.unplaced).toBe(0);
    const s = r.sarif as Sarif;
    expect(s.version).toBe("2.1.0");
    expect(s.$schema).toMatch(/sarif-2\.1\.0\.json$/);
    const [major, minor] = s.runs[0]!.results;
    expect(major!.ruleId).toBe("ai-audit/tenant-isolation/critical");
    expect(major!.level).toBe("error");
    expect(minor!.level).toBe("note");
    expect(major!.locations[0]!.physicalLocation).toEqual({ artifactLocation: { uri: "cloud/src/auth.ts", uriBaseId: "%SRCROOT%" }, region: { startLine: 7 } });
    expect(major!.message.text).toContain("What triggers it: a crafted body");
    expect(major!.message.text).toContain("What it reaches: pays twice");
    expect(major!.message.text).toContain("Proposed fix: check the hash");
    expect(major!.message.text).toContain("Advisory");
    expect(major!.partialFingerprints.primaryLocationLineHash).toMatch(/^[0-9a-f]{16}:1$/);
    const rule = s.runs[0]!.tool.driver.rules.find((x) => x.id === major!.ruleId)!;
    expect(rule.properties["security-severity"]).toBe("9.5");
    expect(s.runs[0]!.tool.driver.rules.map((x) => x.id).sort()).toEqual(["ai-audit/approvals/low", "ai-audit/tenant-isolation/critical"]);
  });

  it("marks a finding whose file is not in the repository or whose line is past its end, and points it somewhere real", () => {
    const json = JSON.stringify({ summary: "", findings: [finding({ file: "src/nowhere.ts" }), finding({ line: 999 }), finding({ file: "../etc/passwd" })] });
    const r = auditSarif(json, ctx, repo);
    expect(r.unplaced).toBe(3);
    const res = (r.sarif as Sarif).runs[0]!.results;
    expect(res[0]!.message.text).toContain("not in the repository at this commit");
    expect(res[0]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe(".github/workflows/claude-security-audit.yml");
    expect(res[1]!.message.text).toContain("the file has 300 lines");
    expect(res[1]!.locations[0]!.physicalLocation).toMatchObject({ artifactLocation: { uri: "src/policy/approvals.ts" }, region: { startLine: 1 } });
    expect(res[2]!.locations[0]!.physicalLocation.artifactLocation.uri).toBe(".github/workflows/claude-security-audit.yml");
  });

  it("no findings is an empty run, which code scanning reads as every earlier alert of this category fixed", () => {
    const r = auditSarif(JSON.stringify({ summary: "Nothing found.", findings: [] }), ctx, repo);
    expect(r.count).toBe(0);
    expect((r.sarif as Sarif).runs[0]!.results).toEqual([]);
  });

  it("bounds each field and hides nothing in an HTML comment", () => {
    expect(clean("a <!-- hidden --> b")).toBe("a  hidden  b");
    expect(clean("x".repeat(5000)).length).toBeLessThan(4100);
    // Nested and the "--!>" end: no HTML comment marker survives, however they are split (CodeQL js/incomplete-multi-character-sanitization).
    for (const s of ["<!-<!---->- x", "a <!-- b --!> c", "<<!--!--a--!-->>"]) expect({ s, left: /<!--|--!?>/.test(clean(s)) }).toEqual({ s, left: false });
  });

  it("reads the structured output from the action's execution file (the last result), never from an env value", () => {
    const exec = JSON.stringify([{ type: "system", subtype: "init" }, { type: "assistant" }, { type: "result", subtype: "success", structured_output: { summary: "s", findings: [] } }]);
    expect(JSON.parse(structuredOutput(exec))).toEqual({ summary: "s", findings: [] });
    expect(() => structuredOutput(JSON.stringify([{ type: "result", subtype: "error_max_turns" }]))).toThrow(/no structured output/);
    expect(() => structuredOutput("not json")).toThrow();
  });

  it("refuses output that does not fit the schema", () => {
    expect(() => parseAudit("not json")).toThrow();
    expect(() => parseAudit(JSON.stringify({ findings: [] }))).toThrow(/summary/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ severity: "urgent" })] }))).toThrow(/severity/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ line: 0 })] }))).toThrow(/line/);
    expect(() => parseAudit(JSON.stringify({ summary: "", findings: [finding({ fix: "" })] }))).toThrow(/fix/);
  });
});
