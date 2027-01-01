// What an attacker would put in a repository to be run or read unseen (scripts/workshop-doors.ts, 1 January 2027): a
// file that starts an editor or steers an AI tool, a hook in one of ours, a script that runs at install, a character
// nobody can see. The refusals first, on made-up files; then every file git tracks here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { configFiles } from "../scripts/config-integrity.js";
import { isSensitive } from "../scripts/pr-threat-model.js";
import { doorProblems, startsItself, STEERS, steers, tracked, unseen, UNSEEN_MAY, written } from "../scripts/workshop-doors.js";

const file = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });
const problems = (path: string, text = "{}") => doorProblems([file(path, text)]);

describe("files that start an editor or steer an AI tool", () => {
  it("any that is not on the list fails, wherever it lies", () => {
    for (const p of [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks/start.sh", "src/policy/CLAUDE.md", "docs/AGENTS.md", "CLAUDE.local.md", ".vscode/tasks.json", ".vscode/settings.json", "cloud/.vscode/launch.json",
      ".cursor/rules/a.mdc", ".cursorrules", ".gemini/settings.json", ".codex/config.toml", ".github/copilot-instructions.md", ".husky/pre-commit", ".envrc", "worker/.npmrc", ".pnpmfile.cjs", ".gitmodules", "purser.code-workspace", "packages/pq-scan/binding.gyp", "sdk/.mcp.json", "plugins/purser/hooks/hooks.json"]) {
      expect({ p, said: problems(p) }).toEqual({ p, said: expect.arrayContaining([expect.stringContaining("is not on the list")]) });
    }
  });

  it("leaves pages and code alone that only speak of them", () => {
    for (const p of ["docs/agents.md", "docs/claude.md", "src/claude/models.ts", "cloud/src/claude/mcp.ts", "cloud/node-host/Dockerfile", ".github/workflows/claude.yml", "src/agents/sweep.ts"]) expect({ p, steers: steers(p) }).toEqual({ p, steers: false });
  });

  it("a hook, a task or a command on the person's own machine in one of the listed files fails", () => {
    expect(startsItself(".mcp.json", '{"hooks": {"SessionStart": []}}')).toBe("holds a hook");
    expect(startsItself("plugins/purser/.claude-plugin/plugin.json", '{"name":"purser","hooks":"./h.json"}')).toBe("holds a hook");
    expect(startsItself(".claude/commands/new-rail.md", "---\ndescription: x\nhooks:\n  PreToolUse: []\n---\nText")).toBe("holds a hook");
    expect(startsItself(".claude/commands/new-rail.md", "---\ndescription: x\n---\nhooks: a word in the text")).toBeNull();
    expect(startsItself(".devcontainer/devcontainer.json", '{"initializeCommand": "true"}')).toBe("runs a command outside the container");
    expect(startsItself(".vscode/tasks.json", '{"tasks":[{"runOptions":{"runOn":"folderOpen"}}]}')).toBe("runs a task when the folder opens");
  });

  it("no package.json of ours runs a script at install", () => {
    for (const s of ["preinstall", "install", "postinstall", "prepare", "prepublish"]) expect(startsItself("sdk/typescript/package.json", JSON.stringify({ scripts: { test: "x", [s]: "x" } }))).toBe(`runs a script when it is installed (${s})`);
    expect(startsItself("package.json", JSON.stringify({ scripts: { test: "x", prepack: "x" } }))).toBeNull();
    expect(startsItself("package.json", "{")).toBe("is not JSON");
  });

  it("each listed file is in the integrity manifest and in the code owner's security-sensitive block, and says why it is there", () => {
    const held = new Set(configFiles());
    for (const [p, why] of Object.entries(STEERS)) expect({ p, held: held.has(p), owned: isSensitive(p), steers: steers(p), why: why.length > 8 }).toEqual({ p, held: true, owned: true, steers: true, why: true });
    for (const p of [".github/claude-security/scan-instructions.txt", ".github/claude-security/false-positives.txt", "scripts/workshop-doors.ts", "scripts/ai-review-comment.ts", "scripts/ai-refused.ts"]) expect({ p, held: held.has(p), owned: isSensitive(p) }).toEqual({ p, held: true, owned: true });
  });
});

describe("characters nobody can see", () => {
  it("direction marks, zero-width characters, tags and variation selectors are found, with their line", () => {
    for (const c of ["\u202E", "\u2066", "\u200B", "\u200D", "\u2060", "\uFEFF", "\u00AD", "\u{E0041}", "\u{E0101}", "\uFE01", "\uFE0F\uFE0F", "\u3164", "\u0000", "\u001B"]) {
      expect({ c: escape(c), found: unseen(`a\nb${c}c`).map((s) => s.line) }).toEqual({ c: escape(c), found: [2] });
      expect(problems("src/policy/a.ts", `const a = "${c}";`)).toEqual([expect.stringMatching(/^src\/policy\/a\.ts:1: 1 character nobody can see/)]);
    }
    expect(problems("README.md", `Read me${"\u200B".repeat(3)}`)).toEqual(["README.md:1: 3 characters nobody can see (U+200B); write them as an escape"]);
    expect(problems("src/pay\u202Est.ts", "")).toEqual([expect.stringContaining("its name holds a character nobody can see")]);
  });

  it("an emoji's look and a joiner inside a Sinhala or Persian word are text", () => {
    expect(unseen("\u2705\uFE0F \u26A0\uFE0F")).toEqual([]);
    expect(unseen("\u0DC3\u0DCA\u200D\u0DBB\u0DD3 \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toEqual([]);
    expect(unseen("\u0DC3\u0DCA\u200D\u200D\u0DBB")).toHaveLength(2); // two in a row spell nothing
    expect(unseen("pay\u200Dments")).toHaveLength(1);
  });

  it("writes them as escapes in code, and the value stays the same", () => {
    const raw = 'const a = "x\u202E\u{E0041}y";';
    expect(written(raw)).toBe('const a = "x\\u202E\\u{E0041}y";');
    expect(unseen(written(raw))).toEqual([]);
  });

  it("an exception has a reason, and a file's exception holds no more than it was given for", () => {
    for (const m of UNSEEN_MAY) expect(m.why.length).toBeGreaterThan(15);
    expect(UNSEEN_MAY.length).toBeLessThanOrEqual(8);
    const two = UNSEEN_MAY.find((m) => m.most === 2)!;
    expect(problems(String(two.at), "\u200B\u200B")).toEqual([]);
    expect(problems(String(two.at), "\u200B\u200B\u200B")).toHaveLength(1);
  });
});

describe("this repository", () => {
  it("holds none of it", () => expect(doorProblems(tracked())).toEqual([]), 60_000);

  it("CI looks before it installs anything", () => {
    const steps = (parse(readFileSync(".github/workflows/ci.yml", "utf8")) as { jobs: Record<string, { steps: { run?: string }[] }> }).jobs.static!.steps.map((s) => s.run ?? "");
    expect(steps.indexOf("node scripts/workshop-doors.ts")).toBeGreaterThan(-1);
    expect(steps.indexOf("node scripts/workshop-doors.ts")).toBeLessThan(steps.findIndex((s) => s.startsWith("npm ci")));
  });
});
