// Which release of Purser's code ran a check (24 Dec 2026, docs/agent-was-wrong.md): written in the audit row of the check
// itself, so "which version of the checks looked at this" has an answer later. The commit the deploy stamped in (GIT_SHA,
// scripts/deploy.ts), PURSER_COMMIT, or the runner's own checkout; nothing at all when none is known, and the record then
// says "not recorded" rather than a guess.
import { runningCommit } from "./fingerprint.js";

const COMMIT = /^[0-9a-f]{7,40}$/;

/** The commit the running code was deployed from, or null. */
export function runningRelease(): string | null {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const at = env?.GIT_SHA ?? runningCommit();
  return at && COMMIT.test(at) ? at : null;
}

/** The field for an audit row: { checks_release } when it is known, nothing otherwise. */
export function checksRelease(): { checks_release?: string } {
  const r = runningRelease();
  return r ? { checks_release: r } : {};
}
