// Purser Brain's note history (X-591-023): the vault's own git (the sync of ../live.ts kb.sync makes the vault a
// repository) read for one note: its versions, a version's text, the version that held on a day, and what changed
// between two versions line by line. The brain commits its own writes there (only the file it wrote, so the owner's
// other changes stay theirs to commit). A vault that is no repository simply has no history.
//
// git is run with an argument list, never a shell; a path is a note path inside the vault (checked, and always after
// "--"), a revision is a full or short hex commit id, a day is YYYY-MM-DD: nothing from a caller can become an option.

import { spawnSync } from "node:child_process";

export type GitRun = (args: string[]) => { status: number | null; stdout: string };
export interface Version { commit: string; at: string; subject: string }

const PATH = /^(?!-)(?!.*(?:^|\/)\.)[A-Za-z0-9 _./-]{1,200}\.md$/;
const COMMIT = /^[0-9a-f]{7,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GIT_ENV = { GIT_AUTHOR_NAME: "Purser Brain", GIT_AUTHOR_EMAIL: "brain@purser.invalid", GIT_COMMITTER_NAME: "Purser Brain", GIT_COMMITTER_EMAIL: "brain@purser.invalid", GIT_TERMINAL_PROMPT: "0" };

/** git in the vault: no shell, no pager, no hooks' interaction, a bounded output. */
export function gitRunner(vault: string): GitRun {
  return (args) => {
    const r = spawnSync("git", ["-C", vault, "-c", "core.pager=cat", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", maxBuffer: 8 << 20, timeout: 20_000, env: { ...process.env, ...GIT_ENV } });
    return { status: r.status, stdout: r.stdout ?? "" };
  };
}

function notePath(p: string): string {
  if (!PATH.test(p) || p.startsWith("/") || p.split("/").some((s) => s === ".." || s === "")) throw new Error(`not a note path inside the vault: ${p.slice(0, 80)}`);
  return p;
}

export function noteHistory(run: GitRun, path: string, limit = 50): Version[] {
  const p = notePath(path);
  const r = run(["log", "--follow", `--max-count=${Math.max(1, Math.min(500, limit))}`, "--format=%H%x09%aI%x09%s", "--", p]);
  if (r.status !== 0) return [];
  return r.stdout.split("\n").filter(Boolean).map((l) => { const [commit, at, ...s] = l.split("\t"); return { commit: commit!, at: at!, subject: s.join("\t").slice(0, 200) }; });
}

export function noteVersion(run: GitRun, path: string, commit: string): string | null {
  const p = notePath(path);
  if (!COMMIT.test(commit)) throw new Error("not a commit id");
  const r = run(["show", `${commit}:${p}`]);
  return r.status === 0 ? r.stdout : null;
}

/** The note as it stood at the end of a day (UTC), or null if it did not exist yet. */
export function noteAsOf(run: GitRun, path: string, day: string): string | null {
  const p = notePath(path);
  if (!DAY.test(day)) throw new Error("not a day (YYYY-MM-DD)");
  const r = run(["log", "--follow", "--max-count=1", `--before=${day}T23:59:59Z`, "--format=%H", "--", p]);
  const commit = r.status === 0 ? r.stdout.trim() : "";
  return commit ? noteVersion(run, p, commit) : null;
}

/** Commits one file the brain wrote, if the vault is a repository; the owner's other changes are left as they are. */
export function commitBrainWrite(run: GitRun, path: string, action: string): boolean {
  const p = notePath(path);
  if (run(["rev-parse", "--is-inside-work-tree"]).stdout.trim() !== "true") return false;
  if (run(["add", "--", p]).status !== 0) return false;
  return run(["commit", "--quiet", "--no-verify", "-m", `brain: ${action.replace(/[^a-z ]/g, "").slice(0, 20)} ${p}`, "--", p]).status === 0;
}

/** What changed between two texts, line by line (longest common subsequence; fine for notes). */
export function lineDiff(before: string, after: string): { op: "same" | "added" | "removed"; text: string }[] {
  const a = before.replace(/\n$/, "").split("\n"), b = after.replace(/\n$/, "").split("\n");
  if (a.length * b.length > 4_000_000) return [...a.map((text) => ({ op: "removed" as const, text })), ...b.map((text) => ({ op: "added" as const, text }))];
  const L = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: { op: "same" | "added" | "removed"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ op: "same", text: a[i]! }); i++; j++; }
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ op: "removed", text: a[i++]! });
    else out.push({ op: "added", text: b[j++]! });
  }
  while (i < a.length) out.push({ op: "removed", text: a[i++]! });
  while (j < b.length) out.push({ op: "added", text: b[j++]! });
  return out;
}
