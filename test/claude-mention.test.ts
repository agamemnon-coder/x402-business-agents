// @claude in issues and pull requests (2 Dec 2026; docs/ai-engineering.md): Anthropic's claude-code-action pinned by
// commit, started only by the trigger phrase from an author the repository trusts (never a stranger: prompt injection),
// never on a fork's pull request or pull_request_target, least privilege (its own token only reads; pushes go through
// the Claude GitHub App's short-lived token), Harden-Runner first, no kept credentials, bounded, and a job that passes
// with a notice when the key is not set. CLAUDE.md gives it the repository's rules.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const path = ".github/workflows/claude.yml";
const text = readFileSync(path, "utf8");
type Step = { name?: string; uses?: string; if?: string; run?: string; with?: Record<string, unknown> };
const wf = parse(text) as { on: Record<string, { types: string[] }>; permissions: unknown; concurrency: { "cancel-in-progress": boolean }; jobs: Record<string, { if: string; "timeout-minutes": number; permissions: Record<string, string>; env: Record<string, string>; steps: Step[] }> };
const job = wf.jobs.claude!;
const action = job.steps.find((s) => s.uses?.startsWith("anthropics/claude-code-action@"))!;
const TRUSTED = `contains(fromJSON('["OWNER","MEMBER","COLLABORATOR"]'), `;

describe("@claude in issues and pull requests", () => {
  it("starts only on issue comments, review comments and new issues; never pull_request_target or a push", () => {
    expect(wf.on).toEqual({ issue_comment: { types: ["created"] }, pull_request_review_comment: { types: ["created"] }, issues: { types: ["opened"] } });
    expect(text).not.toContain("pull_request_target");
    expect(Object.keys(wf.jobs)).toEqual(["claude"]);
  });

  it("needs the trigger phrase AND an OWNER, MEMBER or COLLABORATOR author on every event it starts on", () => {
    const branches = job.if.split(/\)\s*\|\|\s*\(/);
    expect(branches).toHaveLength(3);
    const byEvent: Record<string, string> = {
      issue_comment: "github.event.comment.author_association",
      pull_request_review_comment: "github.event.comment.author_association",
      issues: "github.event.issue.author_association",
    };
    for (const [event, who] of Object.entries(byEvent)) {
      const b = branches.find((x) => x.includes(`github.event_name == '${event}'`))!;
      expect({ event, phrase: b.includes("'@claude')"), trusted: b.includes(`${TRUSTED}${who})`) }).toEqual({ event, phrase: true, trusted: true });
    }
    // A stranger, a first-timer or a past contributor is never let in, and no association is named but the three.
    for (const a of ["NONE", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR", "CONTRIBUTOR", "MANNEQUIN"]) expect(job.if).not.toContain(`"${a}"`);
    expect(action.with?.allowed_non_write_users).toBeUndefined();
    expect(action.with?.allowed_bots).toBeUndefined();
  });

  it("skips a fork's pull request and keeps the trigger phrase and the branch prefix explicit", () => {
    expect(action.with?.allow_fork_prs).toBe("false");
    expect(action.with?.trigger_phrase).toBe("@claude");
    expect(action.with?.branch_prefix).toBe("claude/");
    expect(action.with?.base_branch).toBeUndefined(); // the default branch, never a value from the event
  });

  it("has no permissions at the top; its own token only reads, and id-token lets the action get the Claude App's token", () => {
    expect(wf.permissions).toEqual({});
    expect(job.permissions).toEqual({ contents: "read", actions: "read", "id-token": "write" });
    expect(action.with?.github_token).toBeUndefined(); // so the action uses the Claude GitHub App, not this job's token
    expect(text).toContain("https://github.com/apps/claude");
  });

  it("pins every action by a full commit SHA with its version, starts with Harden-Runner, keeps no credentials", () => {
    const uses = job.steps.map((s) => s.uses).filter(Boolean) as string[];
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    expect(uses[0]).toMatch(/^step-security\/harden-runner@/);
    expect(text).toMatch(/anthropics\/claude-code-action@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
    expect(job.steps.find((s) => s.uses?.startsWith("actions/checkout@"))!.with?.["persist-credentials"]).toBe(false);
  });

  it("runs Claude only when the key is set, and otherwise passes with a notice", () => {
    expect(job.env.HAS_KEY).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY != '' }}");
    expect(action.if).toBe("env.HAS_KEY == 'true'");
    expect(action.with?.anthropic_api_key).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY }}");
    const notice = job.steps.find((s) => s.if === "env.HAS_KEY != 'true'")!;
    expect(notice.run).toMatch(/^echo "::notice::KIT11_ANTHROPIC_API_KEY is not set/);
  });

  it("is bounded: claude-opus-5-5, at most 40 turns, 30 minutes; only the repository's checks pre-approved", () => {
    const args = String(action.with?.claude_args);
    expect(args).toContain("--model claude-opus-5-5\n");
    expect(Number(/--max-turns (\d+)/.exec(args)![1])).toBeLessThanOrEqual(40);
    expect(job["timeout-minutes"]).toBeLessThanOrEqual(30);
    expect(wf.concurrency["cancel-in-progress"]).toBe(false);
    const allowed = /--allowedTools "([^"]+)"/.exec(args)![1]!.split(",");
    expect(allowed).toEqual(["Bash(npm ci)", "Bash(npx tsc --noEmit -p .)", "Bash(npm run lint)", "Bash(npx vitest run:*)"]);
    expect(args).not.toMatch(/bypassPermissions|dangerously/);
  });

  it("puts no event text inside a script: no run step reads the comment, the issue or the pull request", () => {
    for (const s of job.steps) expect({ step: s.name ?? s.uses, run: /github\.event\./.test(s.run ?? "") }).toEqual({ step: s.name ?? s.uses, run: false });
  });

  it("has CLAUDE.md at the root with the money-path rules, test money only and the checks", () => {
    expect(existsSync("CLAUDE.md")).toBe(true);
    const md = readFileSync("CLAUDE.md", "utf8");
    for (const w of ["terms_sha256", "Test money only", "never push to `main`", "npm ci", "npx tsc --noEmit -p .", "npm run lint", "npx vitest run", "npm run proof:index", "npm run cloud:ask-pack", "HMAC", "tenant id"]) {
      expect({ w, in: md.includes(w) }).toEqual({ w, in: true });
    }
    for (const f of ["src/policy/approvals.ts", "src/policy/signedApproval.ts", "src/payouts/requestId.ts", "docs/assurance.md", "docs/ai-engineering.md"]) expect({ f, there: existsSync(f) }).toEqual({ f, there: true });
  });
});
