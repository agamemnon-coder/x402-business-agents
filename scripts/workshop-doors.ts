// node scripts/workshop-doors.ts [--fix]: what an attacker would put in a repository to be run or read unseen
// (1 January 2027). Three rules over every file git tracks, held in CI before anything is installed (ci.yml, static)
// and in test/workshop-doors.test.ts:
//   1. A file that starts an editor or tells an AI tool what to do (CLAUDE.md, .claude/, .vscode/, .mcp.json, .npmrc ...)
//      is one of STEERS, each with its reason. Every one of them is also in the integrity manifest and in CODEOWNERS'
//      security-sensitive block.
//   2. None of them starts a program by itself: no hook, no command on the person's own machine when a folder opens, and
//      no package.json of ours runs a script when it is installed.
//   3. No text holds a character nobody can see: direction marks, zero-width characters, tags, variation selectors.
//      Code writes them as an escape (--fix does that in TypeScript and JavaScript).
// Node's own modules only, so it runs before npm ci.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

/** The files that steer an editor, an AI tool or npm, and why each is here. Any other such file fails. */
export const STEERS: Readonly<Record<string, string>> = {
  "CLAUDE.md": "what Claude goes by in this repository",
  "AGENTS.md": "the same, for other coding agents",
  ".claude/agents/money-path-reviewer.md": "a reviewer a person asks for",
  ".claude/commands/explain-payment.md": "a command a person types",
  ".claude/commands/new-rail.md": "a command a person types",
  ".claude/commands/purser-security-review.md": "a command a person types",
  ".claude/commands/verify-money-path.md": "a command a person types",
  ".claude-plugin/marketplace.json": "lists the plugin in plugins/purser",
  "plugins/purser/.claude-plugin/plugin.json": "the plugin for people who connect Claude to Purser",
  "plugins/purser/.mcp.json": "the plugin's read-only server",
  ".mcp.json": "the demo company's read-only server",
  ".devcontainer/devcontainer.json": "the development container",
  ".devcontainer/tools.sh": "the tools it installs, each pinned",
  ".npmrc": "one registry, and no install scripts",
};

const FOLDERS = new Set([".claude", ".claude-plugin", ".vscode", ".cursor", ".windsurf", ".gemini", ".codex", ".kiro", ".junie", ".amazonq", ".augment", ".continue", ".roo", ".opencode", ".zed", ".idea", ".fleet", ".devcontainer", ".husky", ".githooks"]);
// The last ones are other lockfiles than the one every check here reads; npm takes npm-shrinkwrap.json before it.
const NAMES = new Set(["claude.md", "claude.local.md", "agents.md", "agents.override.md", "gemini.md", "copilot-instructions.md", ".mcp.json", ".lsp.json", ".claude.json", "hooks.json", ".cursorrules", ".windsurfrules", ".clinerules", ".envrc", ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", "pnpm-workspace.yaml", "bunfig.toml", ".gitmodules", ".pre-commit-config.yaml", "lefthook.yml", "binding.gyp", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"]);
/** Pages about agents and about Claude, which no tool loads: the tools read these two names in capitals only. */
const PAGES = new Set(["docs/agents.md", "docs/claude.md"]);

/** Whether a tool reads this file by itself: to start something, or to be told what to do. */
export function steers(path: string): boolean {
  if (PAGES.has(path)) return false;
  const parts = path.toLowerCase().split("/"), name = parts.at(-1)!;
  return parts.slice(0, -1).some((p) => FOLDERS.has(p)) || NAMES.has(name) || name.endsWith(".code-workspace");
}

/** npm runs these by itself when our folder, or a package made of it, is installed. */
const ON_INSTALL = ["preinstall", "install", "postinstall", "preprepare", "prepare", "postprepare", "prepublish", "dependencies", "pnpm:devPreinstall"];

/** What one of these files would start by itself, or null. */
export function startsItself(path: string, text: string): string | null {
  const name = path.split("/").at(-1)!;
  if (name === "package.json") {
    let scripts: unknown;
    try { scripts = (JSON.parse(text) as { scripts?: unknown } | null)?.scripts; } catch { return "is not JSON"; }
    const found = ON_INSTALL.filter((s) => scripts !== null && typeof scripts === "object" && Object.hasOwn(scripts, s));
    return found.length ? `runs a script when it is installed (${found.join(", ")})` : null;
  }
  if (!steers(path)) return null;
  if (/"hooks"\s*:/.test(text)) return "holds a hook";
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  if (path.endsWith(".md") && /^\s*["']?hooks["']?\s*:/m.test(front)) return "holds a hook";
  // The one devcontainer command that runs on the person's own machine instead of in the container.
  if (/"initializeCommand"\s*:/.test(text)) return "runs a command outside the container";
  if (/"runOn"\s*:\s*"folderOpen"/.test(text)) return "runs a task when the folder opens";
  return null;
}

// Direction marks, zero-width and filler characters, tags, variation selectors but the two that pick an emoji's look,
// and control characters but tab, line feed, form feed and carriage return.
// eslint-disable-next-line no-control-regex, no-misleading-character-class
const UNSEEN = /[\u0000-\u0008\u000B\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0D\uFEFF\uFFA0\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]|[\uFE0E\uFE0F]{2,}/gu;
/** Inside a word of a script that is spelled with joiners (Sinhala, Persian ...) a joiner is a letter's shape. */
const SPELLED = /(?<=[\u0600-\u1AFF\uA800-\uABFF][\p{M}]?)[\u200C\u200D](?=[\u0600-\u1AFF\uA800-\uABFF])/gu;

/** Where unseen characters may stand, and why. A folder ends with "/"; a file has the most it may hold. */
export const UNSEEN_MAY: readonly { at: string | RegExp; most?: number; why: string }[] = [
  { at: /^src\/evals\/adversarialV\d+Cases\.ts$/, why: "written attacks, each file sealed by its SHA-256 before its run" },
  { at: "docs/evals/", why: "the records of those runs, with the attacks as they were sent" },
  { at: "docs/redteam/", why: "the red team's attacks, as they were sent" },
  { at: "docs/evidence/sanctions/", why: "names as the published list writes them" },
  { at: "fuzz/corpus/", why: "the fuzzer's inputs, kept to the byte" },
  { at: "fixtures/bergtex-invoice-BTX-2027-03-INJECTION.txt", most: 2, why: "the demo's invoice with a hidden instruction" },
  { at: "cloud/src/ownScreen.gen.ts", most: 11, why: "a generated bundle: a library's own character table" },
  { at: "src/rob/workerBundle.gen.ts", most: 11, why: "a generated bundle: a library's own character table" },
];

const code = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/** The unseen characters in a text that may not be there: each with its line. A mark at the very start of a file is one too. */
export function unseen(text: string): { line: number; char: string }[] {
  const found = [...text.replace(SPELLED, "_").matchAll(UNSEEN)];
  let line = 1, from = 0;
  return found.map((m) => { for (let i = from; i < m.index; i++) if (text.charCodeAt(i) === 10) line++; from = m.index; return { line, char: [...m[0]].map(code).join(" ") }; });
}

/** The same text with each unseen character as an escape: the same program, and a person can read it. */
export const written = (text: string): string => {
  const joiners = new Set([...text.matchAll(SPELLED)].map((m) => m.index));
  return text.replace(UNSEEN, (m, at: number) => (joiners.has(at) ? m : [...m].map((c) => { const n = c.codePointAt(0)!; return n > 0xFFFF ? `\\u{${n.toString(16).toUpperCase()}}` : `\\u${n.toString(16).toUpperCase().padStart(4, "0")}`; }).join("")));
};

const TEXT = /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|md|txt|sh|py|toml|html?|css|svg|xml|sql|rs|go|sol|dfy|tla|cfg|conf|ini|lock|bicep|rego|csv|tsv)$|(?:^|\/)(?:Dockerfile|Makefile|CODEOWNERS|\.[\w.-]+)$/i;

export interface Tracked { path: string; bytes: Buffer }

/** Every problem in these files, one line each. */
export function doorProblems(files: Iterable<Tracked>): string[] {
  const out: string[] = [];
  for (const { path, bytes } of files) {
    if (unseen(path).length) out.push(`${JSON.stringify(path)}: its name holds a character nobody can see`);
    if (steers(path) && !Object.hasOwn(STEERS, path)) out.push(`${path}: starts or steers an editor or an AI tool, and is not on the list (scripts/workshop-doors.ts, STEERS)`);
    if (!TEXT.test(path) && bytes.subarray(0, 8000).includes(0)) continue; // a picture, a program, an archive
    const text = bytes.toString("utf8"), starts = startsItself(path, text);
    if (starts) out.push(`${path}: ${starts}`);
    const seen = unseen(text);
    if (!seen.length) continue;
    const may = UNSEEN_MAY.find((m) => (typeof m.at === "string" ? (m.at.endsWith("/") ? path.startsWith(m.at) : path === m.at) : m.at.test(path)));
    if (may && seen.length <= (may.most ?? Infinity)) continue;
    out.push(`${path}:${seen[0]!.line}: ${seen.length} character${seen.length === 1 ? "" : "s"} nobody can see (${[...new Set(seen.map((s) => s.char))].slice(0, 5).join(", ")}); write ${seen.length === 1 ? "it" : "them"} as an escape`);
  }
  return out;
}

/** Every file git tracks here, links left out (a link's target is a file of its own). */
export function* tracked(root = "."): Generator<Tracked> {
  for (const path of execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0")) {
    if (!path) continue;
    const st = lstatSync(`${root}/${path}`, { throwIfNoEntry: false });
    if (st?.isFile()) yield { path, bytes: readFileSync(`${root}/${path}`) };
    else if (st?.isSymbolicLink() && steers(path)) yield { path, bytes: Buffer.alloc(0) };
  }
}

if (process.argv[1]?.endsWith("workshop-doors.ts")) {
  if (process.argv.includes("--fix")) for (const { path, bytes } of tracked()) {
    if (!/\.[cm]?[jt]sx?$/.test(path) || UNSEEN_MAY.some((m) => (typeof m.at === "string" ? path.startsWith(m.at) : m.at.test(path)))) continue;
    const before = bytes.toString("utf8"), after = written(before);
    if (after !== before) { writeFileSync(path, after); console.log(`written as escapes: ${path}`); }
  }
  const problems = doorProblems(tracked());
  for (const p of problems) console.log(`::error title=The workshop's doors::${p.replace(/[\r\n%]/g, " ")}`);
  if (problems.length) process.exitCode = 1;
  else console.log("The workshop's doors: every file that starts or steers a tool is known, none starts a program by itself, and no text hides a character.");
}
