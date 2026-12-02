// The runner's commit, for the agent.run and claude.read rows (src/claude/fingerprint.ts): PURSER_COMMIT when set (a
// deployed build), else the checkout's HEAD, read once. Runner-only (it runs git); importing it registers it with the
// fingerprint.

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { registerCommitSource } from "../claude/fingerprint.js";

const ROOT = resolve(import.meta.dirname, "../..");
let cached: string | null | undefined;

export function codeCommit(): string | null {
  if (process.env.PURSER_COMMIT) return process.env.PURSER_COMMIT;
  if (cached === undefined) {
    try { cached = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { cached = null; }
  }
  return cached;
}

registerCommitSource(codeCommit);
