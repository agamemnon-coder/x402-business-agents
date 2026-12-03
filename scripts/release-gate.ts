// The release gate (.github/workflows/release.yml, job gate): a version tag is released only when its commit is on
// origin/main and every required CI check on that commit passed. The workflow checks the first with
// `git merge-base --is-ancestor` and passes the answer in ON_MAIN; this script reads the commit's check runs (the JSON
// of `gh api --paginate --slurp repos/{repo}/commits/{sha}/check-runs`, a file named by CHECK_RUNS_JSON) and says what
// is missing, failed or still running. Only GitHub Actions' own check runs count: another app with checks: write could
// name a check "test".
//
// Plain TypeScript with node: built-ins only, so Node runs it as it is (type stripping, Node 22.18 and later):
//   ON_MAIN=true TAG=v1.7.0 TAG_COMMIT=<sha> CHECK_RUNS_JSON=runs.json node scripts/release-gate.ts
// Exit 0: released; exit 1: refused; exit 75: checks still running (the workflow waits and asks again).
import { readFileSync } from "node:fs";
import process from "node:process";

/**
 * The checks the ruleset on main requires that run on a push to main (.github/workflows/ci.yml). The ruleset also
 * requires sign-off (dco.yml) and threat-model (threat-model.yml), which run on pull requests only, so a commit on main
 * has none of its own: they were required on the pull request that brought it.
 */
export const REQUIRED_ON_MAIN = ["test", "judge", "firefox", "webkit", "security", "secrets", "formal", "formal-dafny", "reuse"] as const;
/** The app whose check runs count: GitHub Actions. */
export const ACTIONS_APP = "github-actions";

/** The fields of a check run the gate reads (GitHub's REST API, "List check runs for a Git reference"). */
export interface CheckRun { id: number; name: string; status: string; conclusion: string | null; started_at?: string | null; app?: { slug?: string } | null }

/** The check runs from `gh api --paginate --slurp` (an array of pages, each { check_runs }) or from one page. */
export function parseCheckRuns(text: string): CheckRun[] {
  const v = JSON.parse(text) as unknown;
  const pages = Array.isArray(v) ? v : [v];
  return pages.flatMap((p) => ((p as { check_runs?: CheckRun[] }).check_runs ?? []));
}

/** The latest GitHub Actions run of each check name (a re-run replaces the run before it). */
export function latestByName(runs: CheckRun[]): Map<string, CheckRun> {
  const out = new Map<string, CheckRun>();
  for (const r of runs) {
    if (r.app?.slug !== ACTIONS_APP) continue;
    const prev = out.get(r.name);
    const newer = !prev || (r.started_at ?? "") > (prev.started_at ?? "") || ((r.started_at ?? "") === (prev.started_at ?? "") && r.id > prev.id);
    if (newer) out.set(r.name, r);
  }
  return out;
}

export interface GateResult { problems: string[]; pending: string[] }

/** What stops the release: the commit not on main, a required check missing or not a success, or one still running. */
export function releaseGate(o: { tag: string; commit: string; onMain: boolean; runs: CheckRun[]; required?: readonly string[] }): GateResult {
  const problems: string[] = [], pending: string[] = [];
  if (!/^[0-9a-f]{40}$/.test(o.commit)) problems.push(`no commit for ${o.tag}`);
  if (!o.onMain) problems.push(`${o.tag} (${o.commit.slice(0, 12)}) is not on origin/main: release only what was merged`);
  const latest = latestByName(o.runs);
  for (const name of o.required ?? REQUIRED_ON_MAIN) {
    const r = latest.get(name);
    // A summary job (test, judge) appears only once its shards, "test (shard 1/4)" and the like, have finished: while
    // one of them still runs, the summary is to come, not missing (v1.7.1, 3 Dec: a tag pushed during main's CI).
    const shard = r ? undefined : [...latest.values()].find((x) => x.name.startsWith(`${name} (`) && x.status !== "completed");
    if (shard) pending.push(`${name} is waiting for ${shard.name}`);
    else if (!r) problems.push(`the required check ${name} has not run on ${o.commit.slice(0, 12)}`);
    else if (r.status !== "completed") pending.push(`${name} is ${r.status}`);
    else if (r.conclusion !== "success") problems.push(`the required check ${name} is ${r.conclusion ?? "without a conclusion"} on ${o.commit.slice(0, 12)}`);
  }
  return { problems, pending };
}

if (process.argv[1]?.endsWith("release-gate.ts")) {
  const tag = process.env.TAG ?? "", commit = process.env.TAG_COMMIT ?? "";
  const runs = parseCheckRuns(readFileSync(process.env.CHECK_RUNS_JSON ?? "/dev/null", "utf8") || "[]");
  const { problems, pending } = releaseGate({ tag, commit, onMain: process.env.ON_MAIN === "true", runs });
  for (const p of problems) console.log(`::error title=Release gate::${p}`);
  if (problems.length) process.exit(1);
  if (pending.length) { console.log(`waiting: ${pending.join(", ")}`); process.exit(75); }
  console.log(`release gate: ${tag} (${commit.slice(0, 12)}) is on main and ${REQUIRED_ON_MAIN.join(", ")} passed on it`);
}
