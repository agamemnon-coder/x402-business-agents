// @claude in issues and pull requests (2 Dec 2026; docs/ai-engineering.md): Anthropic's claude-code-action pinned by
// commit, started only by the trigger phrase from an author the repository trusts (never a stranger: prompt injection),
// never on a fork's pull request or pull_request_target, least privilege (its own token only reads; pushes go through
// the Claude GitHub App's short-lived token), Harden-Runner first, no kept credentials, bounded, and a job that passes
// with a notice when the key is not set. CLAUDE.md gives it the repository's rules.
import { existsSync, readFileSync } from "node:fs";
const read = (p: string) => readFileSync(p, "utf8");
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
    // A comment under a stranger's issue or pull request starts nothing: its title and body would reach the model.
    const thread: Record<string, string> = {
      issue_comment: "github.event.issue.author_association",
      pull_request_review_comment: "github.event.pull_request.author_association",
    };
    for (const [event, who] of Object.entries(thread)) {
      const b = branches.find((x) => x.includes(`github.event_name == '${event}'`))!;
      expect({ event, threadTrusted: b.includes(`${TRUSTED}${who})`) }).toEqual({ event, threadTrusted: true });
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
    expect(notice.run).toMatch(/^echo "::notice::@claude does not answer now; what this workflow needs is in docs\/ai-engineering\.md/);
  });

  it("is bounded: claude-opus-5-5, at most 40 turns, 30 minutes", () => {
    const args = String(action.with?.claude_args);
    expect(args).toContain("--model claude-opus-5-5\n");
    expect(Number(/--max-turns (\d+)/.exec(args)![1])).toBeLessThanOrEqual(40);
    expect(job["timeout-minutes"]).toBeLessThanOrEqual(30);
    expect(wf.concurrency["cancel-in-progress"]).toBe(false);
  });

  it("allows a strict list (--permission-mode default, not the action's auto mode): reads, edits in the checkout, read-only git and two fixed commands", () => {
    const args = String(action.with?.claude_args);
    // The last --permission-mode wins and the action puts its own (auto) before these args: one here, and default.
    expect([...args.matchAll(/--permission-mode (\S+)/g)].map((m) => m[1])).toEqual(["default"]);
    expect(args).not.toMatch(/acceptEdits|bypassPermissions|dangerously|--permission-mode auto/);
    expect(action.with?.settings).toBeUndefined(); // no settings input that could set another mode or rules
    const allowed = /--allowedTools "([^"]+)"/.exec(args)![1]!.split(",");
    expect(allowed).toEqual([
      "Read", "Glob", "Grep",
      // Edits pre-approved in the checkout only: Edit(*) is the working directory, a bare Edit the whole runner.
      "Edit(*)", "MultiEdit(*)", "Write(*)",
      // Fixed commands, none of which runs code from the checkout: no lifecycle scripts (npm ci --ignore-scripts), no
      // package.json script or test file Claude could have edited itself (npm run lint, vitest); the tests and the
      // lint run in CI on the pull request, which holds no secret.
      "Bash(npm ci --ignore-scripts)", "Bash(node node_modules/typescript/bin/tsc --noEmit -p .)",
    ]);
    for (const t of ["Edit", "MultiEdit", "Write", "NotebookEdit", "Bash", "Bash(*)", "WebFetch", "WebSearch"]) expect({ t, allowed: allowed.includes(t) }).toEqual({ t, allowed: false });
    // A Bash rule is a fixed command, never a prefix, and never git: `git diff` and `git log` take --output=<file>,
    // which writes any file (the AI security review on #553 found it), and the action brings its own git tools.
    for (const a of allowed.filter((x) => x.startsWith("Bash("))) expect({ a, ok: !a.includes("*") && !/^Bash\(git\b/.test(a) }).toEqual({ a, ok: true });
    expect(args).not.toMatch(/vitest|npm run/);
    // The compiler by its own file: npx looks a command up in package.json's "bin" before node_modules/.bin.
    expect(args).not.toMatch(/\bnpx\b/);
    // No web, and no edit of the packages, of what names them, or of the npm settings they are installed under.
    const denied = /--disallowedTools "([^"]+)"/.exec(args)![1]!.split(",");
    // Each file-editing tool is denied the same paths by name (an Edit rule covers them all in Claude Code; said twice).
    // 21 Dec 2026 (security audit): nor a workflow, which could read the repository's secrets when it runs.
    expect(denied).toEqual(["WebFetch", "WebSearch", ...["Edit", "MultiEdit", "Write"].map((t) => `${t}(.github/**)`), ...["Edit", "MultiEdit", "Write"].flatMap((t) => ["node_modules/**", "package-lock.json", ".npmrc"].map((p) => `${t}(${p})`)), ...["Edit", "MultiEdit", "Write"].flatMap((t) => ["package.json", "npm-shrinkwrap.json"].map((p) => `${t}(${p})`))]);
    // The header says the same, and says the action adds its own tools.
    for (const w of ["--permission-mode default", "auto mode", "mcp__github_comment__update_claude_comment", "WebFetch and WebSearch are denied"]) expect({ w, in: text.replace(/\n# /g, " ").includes(w) }).toEqual({ w, in: true });
    expect(text).not.toContain("nothing else is pre-approved");
  });

  it("blocks egress but for the hosts the action needs, read in its source at the pinned SHA", () => {
    const h = job.steps[0]!;
    expect(h.with?.["egress-policy"]).toBe("block");
    const hosts = String(h.with?.["allowed-endpoints"]).trim().split(/\s+/).sort();
    expect(hosts).toEqual([
      "api.anthropic.com:443", "api.github.com:443", "claude.ai:443", "downloads.claude.ai:443", "github.com:443", "nodejs.org:443",
      "objects.githubusercontent.com:443", "pipelines.actions.githubusercontent.com:443", "raw.githubusercontent.com:443",
      "registry.npmjs.org:443", "release-assets.githubusercontent.com:443", "token.actions.githubusercontent.com:443",
    ]);
    for (const x of ["api.anthropic.com:443", "github.com:443", "api.github.com:443", "registry.npmjs.org:443", "objects.githubusercontent.com:443"]) expect(hosts).toContain(x);
    expect(text).not.toMatch(/allowed-endpoints: \|/);
  });

  it("reads earlier comments in the thread only from the maintainer and Claude's own App; the thread's author must be trusted", () => {
    expect(action.with?.include_comments_by_actor).toBe("agamemnon-coder,claude[bot]");
    expect(read("GOVERNANCE.md")).toContain("**[@agamemnon-coder](https://github.com/agamemnon-coder)**");
    expect(text).toContain("are read whoever wrote them, so the thread's author must be trusted too");
    expect(read("docs/ai-engineering.md")).toContain("The thread's author must be trusted too");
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
    // Said as it is: Dependabot's and forks' pull requests get no AI review, and without the key the review passes.
    expect(md.replace(/\s+/g, " ")).toContain("Every pull request goes through CI; those from this repository's own branches, except Dependabot's, also through the AI security review, which fails, and says so, when the service refuses or the key is not set (forks never reach it)");
    expect(md).not.toContain("Every\npull request goes through CI and the AI security review");
    for (const f of ["src/policy/approvals.ts", "src/policy/signedApproval.ts", "src/payouts/requestId.ts", "docs/assurance.md", "docs/ai-engineering.md"]) expect({ f, there: existsSync(f) }).toEqual({ f, there: true });
  });
});
