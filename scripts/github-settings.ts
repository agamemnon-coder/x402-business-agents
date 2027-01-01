// npm run github:settings: GitHub's own settings for this repository, read from GitHub's REST API with `gh api` and
// written to docs/evidence/github-settings.json (P16-033: settings as evidence, never inferred from the workflow files).
// What it reads: secret scanning, push protection and Dependabot's security updates; the rulesets on the default branch
// and on tags (their rules, required checks and bypass actors); and the Actions permissions (whether workflows write by
// default, whether they may approve pull requests), where the token may read them. A setting the token cannot read is
// recorded as unreadable, with GitHub's words, and githubSettingsProblems() names it as a gap, never as on.
// Since 26 December also who and what else can reach the repository (P16-013, P16-026, P16-033): which actions may run, the
// environments and what guards them, the deploy keys, the webhooks and the apps a run came from. Only counts and yes or
// no are written: the record is public, so no key's title, no webhook's address and no app's name but GitHub's own.
// A run says what is new since the last record: a key or a webhook nobody added on purpose shows there.
//   npm run github:settings                 reads everything (the owner's token) and writes the record
//   npm run github:settings -- --check      weekly, by .github/workflows/github-settings.yml: the record's age (at most 45
//                                           days), the rulesets as anyone may read them, held to the record, and the
//                                           environments as they are today (as the record says, when GitHub does not
//                                           answer that): one that is missing, or open, is a failure
// test/github-settings.test.ts holds the committed record to githubSettingsProblems(): nothing that matters is off.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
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
  actions: { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean } | Unreadable;
  /** Each since 26 December 2026: absent in an older record, which is a gap. */
  allowed_actions?: { allowed: "all" | "local_only" | "selected"; pinned_required: boolean } | Unreadable;
  environments?: { name: string; reviewers: number; branches_limited: boolean }[] | Unreadable;
  deploy_keys?: { read_only: number; may_write: number } | Unreadable;
  webhooks?: { active: number; without_tls_check: number; without_secret: number } | Unreadable;
  apps?: { githubs_own: number; others: number } | Unreadable;
}
type Unreadable = { unreadable: string };
/** A record older than this no longer says how it is. */
export const MAX_RECORD_DAYS = 45;
/**
 * The environments that hold a secret, and what each must have: "person", somebody approves and only named branches or tags
 * may use it; "branch", only named branches or tags. test/record-jobs.test.ts holds the list to the workflows.
 */
export const ENVIRONMENTS: Readonly<Record<string, "person" | "branch">> = {
  "purser-try": "person", kit11: "person", "purser-cloud": "person", azure: "person",
  "code-transparency": "branch", backup: "branch", "live-watch": "branch", release: "branch", "workstation-signing": "branch",
};
const unread = (x: unknown): x is Unreadable => typeof x === "object" && x !== null && "unreadable" in x;

/** What is wrong with the environments as read: one that is not there, one open to every branch, one nobody approves. */
export function environmentProblems(list: { name: string; reviewers: number; branches_limited: boolean }[]): string[] {
  const out = list.filter((e) => !(e.name in ENVIRONMENTS) && !e.reviewers && !e.branches_limited).map((e) => `the environment ${e.name} is open to every branch and nobody has to approve`);
  for (const [name, need] of Object.entries(ENVIRONMENTS)) {
    const e = list.find((x) => x.name === name);
    if (!e) { out.push(`the environment ${name} does not exist`); continue; }
    if (!e.branches_limited) out.push(`the environment ${name} is open to every branch`);
    if (need === "person" && !e.reviewers) out.push(`nobody has to approve a run in the environment ${name}`);
  }
  return out;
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
  const part = <K extends "allowed_actions" | "environments" | "deploy_keys" | "webhooks" | "apps">(k: K, words: string, judge: (v: Exclude<NonNullable<GithubSettings[K]>, Unreadable>) => void): void => {
    const v = s[k];
    if (v === undefined) gaps.push(`${words}: not in this record yet`);
    else if (unread(v)) gaps.push(`${words} could not be read with this token: ${v.unreadable}`);
    else judge(v as Exclude<NonNullable<GithubSettings[K]>, Unreadable>);
  };
  part("allowed_actions", "Which actions may run", (a) => {
    if (a.allowed === "all" && !a.pinned_required) problems.push("Actions: any action may run, by any tag (no allow-list, and no pin to a commit required)");
  });
  part("environments", "The environments", (list) => {
    problems.push(...environmentProblems(list));
  });
  part("deploy_keys", "The deploy keys", (d) => { if (d.may_write) problems.push(`${d.may_write} deploy key(s) may write to the repository`); });
  part("webhooks", "The webhooks", (w) => {
    if (w.without_tls_check) problems.push(`${w.without_tls_check} webhook(s) do not check the receiver's certificate`);
    if (w.without_secret) problems.push(`${w.without_secret} webhook(s) are sent without a secret`);
  });
  part("apps", "The apps that report on commits", () => undefined);
  return { problems, gaps };
}

/** What a new record has more of than the last: said, so that a person can answer "that was me". */
export function whatIsNew(was: GithubSettings, now: GithubSettings): string[] {
  const out: string[] = [];
  const more = (words: string, a: unknown, b: unknown, n: (x: never) => number): void => {
    if (a === undefined || b === undefined || unread(a) || unread(b)) return;
    const d = n(b as never) - n(a as never);
    if (d > 0) out.push(`${d} more ${words}`);
  };
  more("deploy key(s)", was.deploy_keys, now.deploy_keys, (x: { read_only: number; may_write: number }) => x.read_only + x.may_write);
  more("webhook(s)", was.webhooks, now.webhooks, (x: { active: number }) => x.active);
  more("app(s) that are not GitHub's own", was.apps, now.apps, (x: { others: number }) => x.others);
  if (Array.isArray(was.environments) && Array.isArray(now.environments)) {
    const known = new Set(was.environments.map((e) => e.name));
    for (const e of now.environments) if (!known.has(e.name)) out.push(`the environment ${e.name}`);
  }
  return out;
}

/** Why the record may not be leaned on; [] when it is young enough, says who guards the environments, and the rulesets anyone can read still match it. */
export function staleProblems(rec: GithubSettings, live: { main: RulesetRecord | null; tags: RulesetRecord | null; environments?: GithubSettings["environments"] }, now: Date): string[] {
  const out: string[] = [];
  const days = (now.getTime() - Date.parse(rec.taken_at)) / 86_400_000;
  if (!(days >= 0)) out.push("the record has no readable date");
  else if (days > MAX_RECORD_DAYS) out.push(`the record is ${Math.floor(days)} days old, more than ${MAX_RECORD_DAYS}: run npm run github:settings with the owner's token`);
  for (const [what, was, is] of [["main's ruleset", rec.main, live.main], ["the tags' ruleset", rec.tags, live.tags]] as const) {
    // Who may bypass it is shown to an administrator only, so that field is not compared.
    const shown = (r: RulesetRecord | null) => r && JSON.stringify([r.enforcement, r.target, r.rules, r.required_checks]);
    if (shown(was) !== shown(is)) out.push(`${what} is not the recorded one any more`);
  }
  // Anyone may read who guards the environments of a public repository, so today's answer goes before the record's.
  const e = live.environments === undefined || unread(live.environments) ? rec.environments : live.environments;
  if (e === undefined || unread(e)) out.push("the record does not say what guards the environments that hold the secrets: the owner runs npm run github:settings with a token that may read them, and commits the record (docs/repo-settings.md)");
  else out.push(...environmentProblems(e));
  return out;
}

/** GitHub's own answers made into the record's counts: nothing in it names a key, an address or somebody else's app. */
export const summary = {
  allowed: (a: { allowed_actions?: string; sha_pinning_required?: boolean }) => ({ allowed: (a.allowed_actions ?? "all") as "all" | "local_only" | "selected", pinned_required: a.sha_pinning_required === true }),
  environments: (a: { environments: { name: string; protection_rules?: { type: string; reviewers?: unknown[] }[]; deployment_branch_policy?: unknown }[] }) => a.environments
    .map((e) => ({ name: e.name, reviewers: (e.protection_rules ?? []).flatMap((r) => (r.type === "required_reviewers" ? r.reviewers ?? [] : [])).length, branches_limited: e.deployment_branch_policy != null }))
    .sort((x, y) => (x.name < y.name ? -1 : 1)),
  keys: (a: { read_only: boolean }[]) => ({ read_only: a.filter((k) => k.read_only).length, may_write: a.filter((k) => !k.read_only).length }),
  hooks: (a: { active: boolean; config?: { insecure_ssl?: unknown; secret?: unknown; url?: string } }[]) => {
    const on = a.filter((h) => h.active);
    return { active: on.length, without_tls_check: on.filter((h) => String(h.config?.insecure_ssl ?? "0") !== "0" || !String(h.config?.url ?? "").startsWith("https:")).length, without_secret: on.filter((h) => !h.config?.secret).length };
  },
  apps: (a: { check_suites: { app?: { slug?: string; owner?: { login?: string } } | null }[] }) => {
    const seen = new Map(a.check_suites.flatMap((c) => (c.app?.slug ? [[c.app.slug, c.app.owner?.login === "github"] as const] : [])));
    return { githubs_own: [...seen.values()].filter(Boolean).length, others: [...seen.values()].filter((x) => !x).length };
  },
};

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

/** A part the token may not read is recorded as that, with GitHub's words. */
function maybe<T>(read: () => T): T | Unreadable {
  try { return read(); } catch (e) {
    return { unreadable: String((e as { stderr?: string }).stderr || (e as Error).message).split("\n").filter(Boolean).at(-1)?.slice(0, 160) ?? "unreadable" };
  }
}

function rulesets(): { main: RulesetRecord | null; tags: RulesetRecord | null } {
  const sets = gh(`repos/${REPO}/rulesets`) as { id: number; target: string }[];
  const of = (target: string) => { const x = sets.find((y) => y.target === target); return x ? ruleset(x.id) : null; };
  return { main: of("branch"), tags: of("tag") };
}

function readSettings(now: Date): GithubSettings {
  const repo = gh(`repos/${REPO}`) as { security_and_analysis?: Record<string, { status: string }> };
  const sa = Object.fromEntries(Object.entries(repo.security_and_analysis ?? {}).map(([k, v]) => [k, v.status]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
  const { main, tags } = rulesets();
  if (!main) throw new Error("no branch ruleset");
  const actions = maybe(() => {
    const a = gh(`repos/${REPO}/actions/permissions/workflow`) as { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean };
    return { default_workflow_permissions: a.default_workflow_permissions, can_approve_pull_request_reviews: a.can_approve_pull_request_reviews };
  });
  const at = (path: string) => gh(`repos/${REPO}/${path}`) as never;
  return {
    repo: REPO, taken_at: now.toISOString(), security_and_analysis: sa, main, tags, actions,
    allowed_actions: maybe(() => summary.allowed(at("actions/permissions"))),
    environments: maybe(() => summary.environments(at("environments?per_page=100"))),
    deploy_keys: maybe(() => summary.keys(at("keys?per_page=100"))),
    webhooks: maybe(() => summary.hooks(at("hooks?per_page=100"))),
    apps: maybe(() => summary.apps(at("commits/main/check-suites?per_page=100"))),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const was = JSON.parse(readFileSync(OUT, "utf8")) as GithubSettings;
  if (process.argv.includes("--check")) {
    const environments = maybe(() => summary.environments(gh(`repos/${REPO}/environments?per_page=100`) as never));
    const stale = staleProblems(was, { ...rulesets(), environments }, new Date());
    for (const p of stale) console.log(`::error title=GitHub's settings::${p}`);
    console.log(`${OUT}: taken ${was.taken_at.slice(0, 10)}, ${stale.length} problem(s)`);
    process.exit(stale.length ? 1 : 0);
  }
  const s = readSettings(new Date());
  writeFileSync(OUT, `${JSON.stringify(s, null, 2)}\n`);
  const { problems, gaps } = githubSettingsProblems(s);
  for (const n of whatIsNew(was, s)) console.log(`NEW  ${n}: was that you?`);
  for (const p of problems) console.log(`OFF  ${p}`);
  for (const g of gaps) console.log(`GAP  ${g}`);
  console.log(`${OUT}: ${problems.length} problem(s), ${gaps.length} gap(s)`);
  process.exit(problems.length ? 1 : 0);
}
