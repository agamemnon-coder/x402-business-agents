// Every claude-code-action step sets --permission-mode default (4 Dec 2026; docs/ai-engineering.md). The action's own
// default is auto mode, where a safety review may pass a tool call that no --allowedTools rule allows; in default
// mode such a call is refused, because a workflow has no one to approve it. The action puts its own --permission-mode
// before the workflow's claude_args and the last one wins, so each step must say default once, and nothing that
// reopens it: no other mode, no bypass, no settings input (which can set a mode or rules of its own).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; id?: string; uses?: string; with?: Record<string, unknown> };
type Doc = { jobs?: Record<string, { steps?: Step[] }>; runs?: { steps?: Step[] } };

const ACTION = /^anthropics\/claude-code(-base)?-action@/;

/** Every workflow and composite action under .github. */
function files(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.ya?ml$/.test(e.name) && (dir.startsWith(join(".github", "workflows")) || dir.startsWith(join(".github", "actions")))) out.push(p);
    }
  };
  for (const d of [join(".github", "workflows"), join(".github", "actions")]) if (existsSync(d)) walk(d);
  return out.sort();
}

function claudeSteps(): { file: string; step: string; claudeArgs: string; settings: unknown }[] {
  return files().flatMap((file) => {
    const doc = parse(readFileSync(file, "utf8")) as Doc;
    const steps = [...Object.values(doc.jobs ?? {}).flatMap((j) => j.steps ?? []), ...(doc.runs?.steps ?? [])];
    return steps.filter((s) => ACTION.test(s.uses ?? "")).map((s) => ({ file, step: s.name ?? s.id ?? String(s.uses), claudeArgs: String(s.with?.claude_args ?? ""), settings: s.with?.settings }));
  });
}

/** What is wrong with a step's claude_args and settings, from the permission mode's point of view; [] when strict. */
function permissionModeProblems(claudeArgs: string, settings?: unknown): string[] {
  const bad: string[] = [];
  const modes = [...claudeArgs.matchAll(/--permission-mode[= ](\S+)/g)].map((m) => m[1]);
  if (modes.length !== 1) bad.push(`--permission-mode given ${modes.length} times, not once`);
  else if (modes[0] !== "default") bad.push(`--permission-mode ${modes[0]}, not default`);
  if (/--dangerously-skip-permissions|bypassPermissions|--allow-dangerously-skip-permissions/.test(claudeArgs)) bad.push("permission checks turned off");
  if (settings !== undefined) bad.push("a settings input, which can set a mode or rules of its own");
  return bad;
}

describe("every claude-code-action step sets --permission-mode default", () => {
  const steps = claudeSteps();

  it("finds every step that uses the action (the three Claude workflows), parsed and as text", () => {
    expect([...new Set(steps.map((s) => s.file))]).toEqual([
      join(".github", "workflows", "claude-security-audit.yml"),
      join(".github", "workflows", "claude-security-review.yml"),
      join(".github", "workflows", "claude.yml"),
    ]);
    // A step the YAML walk missed (another shape, a matrix, a quoted key) would still show here.
    const inText = files().reduce((n, f) => n + (readFileSync(f, "utf8").match(/^\s*(?:- )?uses:\s*["']?anthropics\/claude-code(?:-base)?-action@/gm) ?? []).length, 0);
    expect(steps).toHaveLength(inText);
  });

  it("each one: default, once, and nothing that reopens it", () => {
    for (const s of steps) expect({ file: s.file, step: s.step, bad: permissionModeProblems(s.claudeArgs, s.settings) }).toEqual({ file: s.file, step: s.step, bad: [] });
  });

  it("refuses what would leave a call to auto mode's review, or skip the checks", () => {
    const base = "--model claude-opus-5-5\n--max-turns 40\n--allowedTools Read\n";
    expect(permissionModeProblems(`${base}--permission-mode default\n`)).toEqual([]);
    expect(permissionModeProblems(base)).toEqual(["--permission-mode given 0 times, not once"]); // the action's auto mode
    expect(permissionModeProblems(`${base}--permission-mode auto\n`)).toEqual(["--permission-mode auto, not default"]);
    expect(permissionModeProblems(`${base}--permission-mode acceptEdits\n`)).toEqual(["--permission-mode acceptEdits, not default"]);
    expect(permissionModeProblems(`${base}--permission-mode default\n--permission-mode auto\n`)).toEqual(["--permission-mode given 2 times, not once"]);
    expect(permissionModeProblems(`${base}--permission-mode=auto\n`)).toEqual(["--permission-mode auto, not default"]);
    expect(permissionModeProblems(`${base}--permission-mode default\n--dangerously-skip-permissions\n`)).toEqual(["permission checks turned off"]);
    expect(permissionModeProblems(`${base}--permission-mode default\n`, '{"permissions":{"defaultMode":"auto"}}')).toEqual(["a settings input, which can set a mode or rules of its own"]);
  });
});
