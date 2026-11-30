// The pull request threat-model gate (ASVS 4.0.3 V1.1.2; .github/workflows/threat-model.yml): every pull request's
// description has a "## Threat model" section that is filled in, and one that touches the security-sensitive code
// cannot answer "None". It reads the description from PR_BODY and the changed files from the file CHANGED_FILES names
// (one path per line), both untrusted text, never run. Run: PR_BODY=... CHANGED_FILES=files.txt npx tsx scripts/pr-threat-model.ts
import { readFileSync } from "node:fs";
import process from "node:process";

const BEGIN = "# BEGIN security-sensitive", END = "# END security-sensitive";

/**
 * The security-sensitive paths, read from .github/CODEOWNERS (its one list, between "# BEGIN security-sensitive" and
 * "# END security-sensitive"): where a change can alter who may do what, what is trusted, what moves money or what
 * leaves the system, so its threat model is never "None". Each is relative to the root; a directory ends with "/".
 * A line the gate cannot read exactly (no leading "/", a wildcard, no owner) is an error, never skipped.
 */
export function codeownersSensitivePaths(codeowners: string): string[] {
  const lines = codeowners.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  const from = lines.indexOf(BEGIN), to = lines.indexOf(END);
  if (from < 0 || to < from) throw new Error(`CODEOWNERS has no "${BEGIN}" ... "${END}" block`);
  const paths: string[] = [];
  for (const line of lines.slice(from + 1, to)) {
    if (!line || line.startsWith("#")) continue;
    const m = /^\/([^\s*?[\]!\\]+)\s+@\S+/.exec(line);
    if (!m) throw new Error(`CODEOWNERS, security-sensitive block: cannot read "${line}" (a path from the root, no wildcards, then its owner)`);
    paths.push(m[1]!);
  }
  if (!paths.length) throw new Error("CODEOWNERS: the security-sensitive block lists no path");
  return paths;
}

/** The gate's list: every security-sensitive path CODEOWNERS names. */
export const SENSITIVE_PATHS: string[] = codeownersSensitivePaths(readFileSync(new URL("../.github/CODEOWNERS", import.meta.url), "utf8"));

/** Whether a changed file is one of the paths (a directory covers everything under it). */
export const isSensitive = (f: string, paths: string[] = SENSITIVE_PATHS) => paths.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
const sensitive = (f: string) => isSensitive(f);

/** What is wrong with a pull request's threat model; empty when it passes. */
export function threatModelProblems(body: string, files: string[]): string[] {
  const text = body.replace(/\r\n/g, "\n");
  const m = /^## Threat model[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  if (!m) return ['the description has no "## Threat model" section (.github/pull_request_template.md)'];
  let said = m[1]!;
  for (let prev = ""; prev !== said; ) { prev = said; said = said.replace(/<!--[\s\S]*?-->/g, ""); }
  said = said.replace(/<!--[\s\S]*$/, "").trim(); // an unclosed comment hides the rest, as it does on GitHub
  if (said.length < 4) return ['the "## Threat model" section is empty: say what this change could let someone do, and what stops it, or "None: <why>"'];
  const touched = files.filter(sensitive);
  if (/^none\b/i.test(said) && touched.length) return [`this change touches security-sensitive code (${touched.slice(0, 5).join(", ")}), so its threat model cannot be "None"`];
  return [];
}

/** One changed file as GitHub's "list pull request files" API gives it (the fields the gate reads). */
export interface ChangedFile { filename: string; status?: string; patch?: string }

/** The one bot whose pull requests may come without a threat model, and only for the changes below. */
export const DEPENDENCY_BOT = "dependabot[bot]";

const LOCKFILE_NAMES = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]);
const baseName = (f: string) => f.slice(f.lastIndexOf("/") + 1);
/** A pip requirements file, as Dependabot's pip ecosystem writes them (requirements.txt, tap-ref-requirements.in, ...). */
const isRequirements = (f: string) => /(^|[-_.])requirements[^/]*\.(txt|in)$/.test(baseName(f));
const isWorkflow = (f: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f);

/** The changed lines of a unified diff: removed ("-") and added ("+"), without "---"/"+++" headers. */
function changedLines(patch: string): { removed: string[]; added: string[] } {
  const removed: string[] = [], added: string[] = [];
  for (const l of patch.replace(/\r\n/g, "\n").split("\n")) {
    if (l.startsWith("+++") || l.startsWith("---")) continue;
    if (l.startsWith("+")) added.push(l.slice(1));
    else if (l.startsWith("-")) removed.push(l.slice(1));
  }
  return { removed, added };
}
const sameMultiset = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

/** A workflow line pinning an action by commit, `uses: owner/repo[/path]@<40 hex> # <version>`; group 1 (its key) is the line without SHA and comment. */
export const PINNED_USES = /^(\s*(?:-\s+)?uses:\s+[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+)@[0-9a-f]{40}(?:\s+#\s*v?[0-9A-Za-z._-]+)?\s*$/;
/** A dependency line of package.json, `"name": "<exact version or simple range>"`; group 1 (its key) is the name. */
export const VERSION_LINE = /^(\s*"(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+"):\s*"(?:[\^~]|[<>]=?\s*)?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\s*\|\|\s*(?:[\^~]|>=?\s*)?\d+(?:\.\d+){0,2})*",?\s*$/;

/** Why one file of a bot's pull request is not a dependency bump the gate can pass by itself; null when it is. */
function notABump(f: ChangedFile): string | null {
  const name = f.filename;
  if (f.status !== "modified") return `${name} is ${f.status ?? "of unknown status"}, not modified`;
  if (LOCKFILE_NAMES.has(baseName(name)) || isRequirements(name)) return null;
  const onlyLines = (re: RegExp, what: string): string | null => {
    if (typeof f.patch !== "string") return `${name}: GitHub gave no diff to check`;
    const { removed, added } = changedLines(f.patch);
    const bad = [...removed, ...added].find((l) => !re.test(l));
    if (bad !== undefined) return `${name} changes a line that is not ${what}: ${JSON.stringify(bad.trim().slice(0, 120))}`;
    const keys = (ls: string[]) => ls.map((l) => re.exec(l)![1]!.trim());
    if (!removed.length || !sameMultiset(keys(removed), keys(added))) return `${name} adds or removes lines instead of only changing ${what}`;
    return null;
  };
  if (baseName(name) === "package.json") return onlyLines(VERSION_LINE, "a dependency's version");
  if (isWorkflow(name)) return onlyLines(PINNED_USES, "an action's pinned commit and its version comment");
  return `${name} is not a manifest, lockfile, requirements file or workflow`;
}

/**
 * Whether a pull request is Dependabot's and only bumps dependencies, so it needs no threat model of its own: every
 * changed file is modified (none added, removed or renamed) and is a lockfile, a pip requirements file, a package.json
 * whose every changed line is a dependency's version (none added or removed, no script touched), or a workflow whose
 * every changed line is a pinned `uses:` (only the commit SHA and the version comment change). Read from the diff
 * lines themselves, never from the names alone. The reasons it is not; empty when it is.
 */
export function dependencyBumpProblems(author: string, files: ChangedFile[]): string[] {
  if (author !== DEPENDENCY_BOT) return [`the author is ${author || "unknown"}, not ${DEPENDENCY_BOT}`];
  if (!files.length) return ["no changed files"];
  return files.map(notABump).filter((p): p is string => p !== null);
}

/** The changed files from `gh api --paginate --slurp .../pulls/N/files` (an array of pages), one page, or JSON lines. */
export function parseChangedFiles(text: string): ChangedFile[] {
  const t = text.trim();
  if (!t) return [];
  const flat = (v: unknown): ChangedFile[] => (Array.isArray(v) ? v.flatMap(flat) : [v as ChangedFile]);
  try { return flat(JSON.parse(t)); } catch { return t.split("\n").filter(Boolean).flatMap((l) => flat(JSON.parse(l))); }
}

/**
 * The gate's decision: a Dependabot pull request that only bumps dependencies passes without a threat model (the file
 * list it was given must be the detail's, file for file); every other one needs a filled threat model. Errors to print;
 * empty when it passes, with the line to print in `ok`.
 */
export function gate(input: { body: string; files: string[]; author?: string; detail?: ChangedFile[] }): { problems: string[]; notes: string[]; ok: string } {
  const notes: string[] = [];
  if (input.author === DEPENDENCY_BOT && input.detail) {
    const why = dependencyBumpProblems(input.author, input.detail);
    if (!sameMultiset(input.detail.map((f) => f.filename), input.files)) why.push("the detailed file list is not the pull request's file list");
    if (!why.length) return { problems: [], notes, ok: `threat model: not needed, ${DEPENDENCY_BOT} only bumps dependencies (${input.files.length} files)` };
    for (const w of why) notes.push(`not a plain dependency bump: ${w}`);
  }
  return { problems: threatModelProblems(input.body, input.files), notes, ok: "threat model: present" };
}

if (process.argv[1]?.endsWith("pr-threat-model.ts")) {
  const files = readFileSync(process.env.CHANGED_FILES ?? "/dev/null", "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const detail = process.env.CHANGED_FILES_JSON ? parseChangedFiles(readFileSync(process.env.CHANGED_FILES_JSON, "utf8")) : undefined;
  const { problems, notes, ok } = gate({ body: process.env.PR_BODY ?? "", files, author: process.env.PR_AUTHOR, detail });
  for (const n of notes) console.log(`::notice title=Threat model::${n}`);
  for (const p of problems) console.log(`::error title=Threat model::${p}`);
  if (problems.length) process.exit(1);
  console.log(ok);
}
