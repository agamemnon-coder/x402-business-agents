// Configuration drift on the owner's machine (P20-008): the runner holds its own security-relevant configuration (the
// policy, the crypto-agility switch, the agents' limits, the Workers' configs, the deploy and gate scripts: the files of
// scripts/config-integrity.ts) to the committed manifest, docs/security/config-integrity.json, at start and every
// DRIFT_EVERY_MS while it runs. A file changed, added or missing since the manifest is a `config_drift` alert in
// /health (critical when it is the policy, the crypto switch or the agents' limits, which steer the money path; a
// warning otherwise), and a log line naming the files, never their content. An unreadable manifest is a finding too:
// (a top-level folder the install does not ship, .github/ outside a clone, is not drift)
// a check that cannot be made is not a pass. Purser OS has its own, per minute (appliance/shell/src/guard.ts,
// config-drift); this covers a runner on any other machine.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { integrityProblems, manifestOf, MANIFEST } from "../../scripts/config-integrity.js";
import type { Alert } from "./publicHealth.js";

export const DRIFT_EVERY_MS = 10 * 60_000;
/** The files whose drift is critical: they decide what is paid and how it is signed. */
export const MONEY_PATH_CONFIG: readonly string[] = ["src/config/policy.ts", "src/config/cryptoAgility.ts", "src/config/agents.ts"];

let last: { at: string; problems: string[] } | null = null;

/** Every difference between the committed manifest and the files under `root`. */
export function configDrift(root: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): string[] {
  let want: Record<string, string>;
  try { want = (JSON.parse(read(join(root, MANIFEST))) as { files: Record<string, string> }).files; } catch { return [`${MANIFEST}: cannot be read, so the configuration cannot be checked`]; }
  if (!want || typeof want !== "object") return [`${MANIFEST}: not a manifest`];
  // A folder this install does not ship at all (.github/ outside a clone) is not drift; a file missing inside one that is shipped is.
  return integrityProblems(want, manifestOf(root)).filter((p) => !(p.endsWith(": missing") && !existsSync(join(root, p.split("/")[0]!))));
}

/** One check, remembered for /health. Returns the problems found. */
export function checkConfigDrift(root: string, now: Date, read?: (path: string) => string): string[] {
  const problems = configDrift(root, read);
  last = { at: now.toISOString(), problems };
  return problems;
}

/** The /health alert for the last check, or null when it found nothing (or never ran). */
export function configDriftAlert(): Alert | null {
  if (!last || last.problems.length === 0) return null;
  const critical = last.problems.some((p) => MONEY_PATH_CONFIG.some((f) => p.startsWith(`${f}:`)) || p.startsWith(`${MANIFEST}:`));
  return { code: "config_drift", severity: critical ? "critical" : "warning", since: last.at,
    words: `The runner's security configuration differs from the committed manifest (${last.problems.length}): ${last.problems.slice(0, 5).join("; ")}. Check who changed it; npm run config-integrity names every file.` };
}

/** Forget the last check (tests). */
export function resetConfigDrift(): void { last = null; }

/** Checks now and every DRIFT_EVERY_MS; the timer never keeps the process alive. */
export function watchConfigDrift(root: string, log: (problems: string[]) => void, now: () => Date = () => new Date()): () => void {
  const tick = () => { const p = checkConfigDrift(root, now()); if (p.length) log(p); };
  tick();
  const t = setInterval(tick, DRIFT_EVERY_MS);
  t.unref?.();
  return () => clearInterval(t);
}
