// npm run github:settings: GitHub's own settings for this repository, read from GitHub's REST API with `gh api` and
// written to docs/evidence/github-settings.json (P16-033: settings as evidence, never inferred from the workflow files).
// What it reads: secret scanning, push protection and Dependabot's security updates; the rulesets on the default branch
// and on tags (their rules, required checks and bypass actors); and the Actions permissions (whether workflows write by
// default, whether they may approve pull requests), where the token may read them. A setting the token cannot read is
// recorded as unreadable, with GitHub's words, and githubSettingsProblems() names it as a gap, never as on.
// test/github-settings.test.ts holds the committed record to githubSettingsProblems(): nothing that matters is off.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = "agamemnon-coder/x402-business-agents";
const OUT = "docs/evidence/github-settings.json";
/** The checks the default branch's ruleset must require (CI's jobs a merge waits for). */
export const REQUIRED_CHECKS = ["test", "judge", "firefox", "webkit", "security", "secrets", "formal", "formal-dafny", "reuse", "sign-off", "threat-model", "Dependency review", "verify-windows", "change-ticket"] as const;

interface RulesetRecord { name: string; enforcement: string; target: string; rules: string[]; required_checks: string[]; bypass_actors: number }
export interface GithubSettings {
  repo: string;
  taken_at: string;
  security_and_analysis: Record<string, string>;
  main: RulesetRecord;
  tags: RulesetRecord | null;
  actions: { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean } | { unreadable: string };
}

export function githubSettingsProblems(s: GithubSettings): { problems: string[]; gaps: string[] } {
  const problems: string[] = [], gaps: string[] = [];
  for (const k of ["secret_scanning", "secret_scanning_push_protection", "dependabot_security_updates"]) {
    if (s.security_and_analysis[k] !== "enabled") problems.push(`${k.replace(/_/g, " ")} is ${s.security_and_analysis[k] ?? "unknown"}`);
  }
  const m = s.main;
  if (m.enforcement !== "active") problems.push(`main's ruleset is ${m.enforcement}, not active`);
  if (m.bypass_actors > 0) problems.push(`main's ruleset lets ${m.bypass_actors} actor(s) bypass it`);
  if (!m.rules.includes("pull_request")) problems.push("main's ruleset does not require a pull request");
  if (!m.rules.includes("non_fast_forward")) problems.push("main's ruleset does not refuse force-pushes (non_fast_forward)");
  if (!m.rules.includes("deletion")) problems.push("main's ruleset does not refuse its deletion");
  for (const c of REQUIRED_CHECKS) if (!m.required_checks.includes(c)) problems.push(`main's ruleset does not require the check ${c}`);
  if (!s.tags || s.tags.enforcement !== "active") problems.push("no active ruleset on release tags");
  if ("unreadable" in s.actions) gaps.push(`Actions permissions could not be read with this token: ${s.actions.unreadable}`);
  else {
    if (s.actions.default_workflow_permissions !== "read") problems.push(`Actions: workflows write by default (default_workflow_permissions: ${s.actions.default_workflow_permissions})`);
    if (s.actions.can_approve_pull_request_reviews) problems.push("Actions: workflows may approve pull requests");
  }
  return { problems, gaps };
}

const gh = (path: string): unknown => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));

function ruleset(id: number): RulesetRecord {
  const r = gh(`repos/${REPO}/rulesets/${id}`) as { name: string; enforcement: string; target: string; rules: { type: string; parameters?: { required_status_checks?: { context: string }[] } | null }[]; bypass_actors?: unknown[] };
  return {
    name: r.name, enforcement: r.enforcement, target: r.target,
    rules: r.rules.map((x) => x.type).sort(),
    required_checks: r.rules.flatMap((x) => x.parameters?.required_status_checks?.map((c) => c.context) ?? []).sort(),
    bypass_actors: (r.bypass_actors ?? []).length,
  };
}

function readSettings(now: Date): GithubSettings {
  const repo = gh(`repos/${REPO}`) as { security_and_analysis?: Record<string, { status: string }> };
  const sa = Object.fromEntries(Object.entries(repo.security_and_analysis ?? {}).map(([k, v]) => [k, v.status]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
  const sets = gh(`repos/${REPO}/rulesets`) as { id: number; target: string; enforcement: string }[];
  const branch = sets.find((x) => x.target === "branch"), tag = sets.find((x) => x.target === "tag");
  if (!branch) throw new Error("no branch ruleset");
  let actions: GithubSettings["actions"];
  try {
    const a = gh(`repos/${REPO}/actions/permissions/workflow`) as { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean };
    actions = { default_workflow_permissions: a.default_workflow_permissions, can_approve_pull_request_reviews: a.can_approve_pull_request_reviews };
  } catch (e) {
    actions = { unreadable: String((e as { stderr?: string }).stderr ?? (e as Error).message).split("\n").filter(Boolean).at(-1)?.slice(0, 160) ?? "unreadable" };
  }
  return { repo: REPO, taken_at: now.toISOString(), security_and_analysis: sa, main: ruleset(branch.id), tags: tag ? ruleset(tag.id) : null, actions };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const s = readSettings(new Date());
  writeFileSync(OUT, `${JSON.stringify(s, null, 2)}\n`);
  const { problems, gaps } = githubSettingsProblems(s);
  for (const p of problems) console.log(`OFF  ${p}`);
  for (const g of gaps) console.log(`GAP  ${g}`);
  console.log(`${OUT}: ${problems.length} problem(s), ${gaps.length} gap(s)`);
  process.exit(problems.length ? 1 : 0);
}
