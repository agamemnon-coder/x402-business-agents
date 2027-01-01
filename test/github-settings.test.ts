// P16-033: GitHub's settings as evidence, read from GitHub's API (npm run github:settings), not inferred from the
// workflow files: secret scanning and push protection, Dependabot's security updates, the rulesets on main (a pull
// request, no force-push, no deletion, the required checks, nobody to bypass) and on release tags, and the Actions
// permissions where the token may read them. githubSettingsProblems() names every setting that is off; a setting the
// token could not read is a gap, named, never counted as on.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENVIRONMENTS, environmentProblems, githubSettingsProblems, REQUIRED_CHECKS, staleProblems, summary, whatIsNew, type GithubSettings } from "../scripts/github-settings.js";

/** Every environment as it has to be. */
const GUARDED = Object.entries(ENVIRONMENTS).map(([name, need]) => ({ name, reviewers: need === "person" ? 1 : 0, branches_limited: true }));
const rec = JSON.parse(readFileSync("docs/evidence/github-settings.json", "utf8")) as GithubSettings;

describe("GitHub's settings as evidence (P16-033)", () => {
  it("the committed record shows every setting that matters on, and names what it could not read", () => {
    expect(rec.repo).toBe("agamemnon-coder/x402-business-agents");
    expect(rec.taken_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const { problems, gaps } = githubSettingsProblems(rec);
    expect(problems).toEqual([]);
    // Every gap is one this record names itself: it was unreadable then, or the record is from before that part was read.
    for (const g of gaps) expect(g).toMatch(/could not be read with this token: |: not in this record yet$/);
  });

  it("names a setting that is off: push protection, a bypass actor, force-push allowed, a required check dropped", () => {
    const off = structuredClone(rec);
    off.security_and_analysis.secret_scanning_push_protection = "disabled";
    off.main.bypass_actors = 1;
    off.main.rules = off.main.rules.filter((r) => r !== "non_fast_forward");
    off.main.required_checks = off.main.required_checks.filter((c) => c !== "test");
    expect(githubSettingsProblems(off).problems).toEqual([
      "secret scanning push protection is disabled",
      "main's ruleset lets 1 actor(s) bypass it",
      "main's ruleset does not refuse force-pushes (non_fast_forward)",
      "main's ruleset does not require the check test",
    ]);
    expect(REQUIRED_CHECKS).toContain("formal");
  });

  it("an Actions setting that lets workflows approve pull requests, or write by default, is a problem", () => {
    const loose = structuredClone(rec);
    loose.actions = { default_workflow_permissions: "write", can_approve_pull_request_reviews: true };
    expect(githubSettingsProblems(loose).problems).toEqual([
      "Actions: workflows write by default (default_workflow_permissions: write)",
      "Actions: workflows may approve pull requests",
    ]);
  });

  it("a write key, an open webhook, an open environment and any action by any tag are problems; what cannot be read is a gap, never on", () => {
    const x: GithubSettings = { ...structuredClone(rec), actions: { unreadable: "HTTP 403" }, allowed_actions: { allowed: "all", pinned_required: false }, environments: [...GUARDED, { name: "open", reviewers: 0, branches_limited: false }],
      deploy_keys: { read_only: 1, may_write: 1 }, webhooks: { active: 2, without_tls_check: 1, without_secret: 1 }, apps: { unreadable: "HTTP 403" } };
    const { problems, gaps } = githubSettingsProblems(x);
    expect(problems).toEqual([
      "Actions: any action may run, by any tag (no allow-list, and no pin to a commit required)", "the environment open is open to every branch and nobody has to approve", "1 deploy key(s) may write to the repository",
      "1 webhook(s) do not check the receiver's certificate", "1 webhook(s) are sent without a secret",
    ]);
    expect(gaps).toEqual(["Actions permissions could not be read with this token: HTTP 403", "The apps that report on commits could not be read with this token: HTTP 403"]);
  });

  it("an environment that holds a secret: missing, open to every branch, or without the person who approves is a problem", () => {
    expect(environmentProblems(GUARDED)).toEqual([]);
    const but = (name: string, over: object) => environmentProblems(GUARDED.map((e) => (e.name === name ? { ...e, ...over } : e)));
    expect(environmentProblems(GUARDED.filter((e) => e.name !== "backup"))).toEqual(["the environment backup does not exist"]);
    expect(but("backup", { branches_limited: false })).toEqual(["the environment backup is open to every branch"]);
    expect(but("kit11", { reviewers: 0 })).toEqual(["nobody has to approve a run in the environment kit11"]);
    expect(but("kit11", { branches_limited: false })).toEqual(["the environment kit11 is open to every branch"]);
  });

  it("the weekly check is red when the record does not say what guards the environments, or says that one is open", () => {
    const at = new Date(Date.parse(rec.taken_at) + 1000), live = { main: rec.main, tags: rec.tags };
    for (const environments of [undefined, { unreadable: "HTTP 403" }]) expect(staleProblems({ ...rec, environments }, live, at)).toEqual([expect.stringMatching(/^the record does not say what guards the environments that hold the secrets: the owner runs npm run github:settings /)]);
    expect(staleProblems({ ...rec, environments: GUARDED.slice(1) }, live, at)).toEqual([`the environment ${GUARDED[0]!.name} does not exist`]);
    expect(staleProblems({ ...rec, environments: GUARDED }, live, at)).toEqual([]);
  });

  // 1 Jan 2027: the record of 11 December could not read them, and GitHub shows them to anyone.
  it("the environments of today go before the record's; an answer that could not be read never does", () => {
    const at = new Date(Date.parse(rec.taken_at) + 1000), live = (environments: GithubSettings["environments"]) => ({ main: rec.main, tags: rec.tags, environments });
    expect(staleProblems({ ...rec, environments: GUARDED }, live(GUARDED.slice(1)), at)).toEqual([`the environment ${GUARDED[0]!.name} does not exist`]);
    expect(staleProblems({ ...rec, environments: GUARDED.slice(1) }, live({ unreadable: "HTTP 403" }), at)).toEqual([`the environment ${GUARDED[0]!.name} does not exist`]);
    expect(staleProblems({ ...rec, environments: undefined }, live({ unreadable: "HTTP 403" }), at)).toEqual([expect.stringMatching(/^the record does not say/)]);
    expect(staleProblems({ ...rec, environments: undefined }, live(GUARDED), at)).toEqual([]);
  });

  it("the record is counts: no address of a webhook, no title of a key, no name of another's app, no value", () => {
    const text = JSON.stringify([
      summary.hooks([{ active: true, config: { url: "https://hooks.example/T0/secret-path", insecure_ssl: "0", secret: "********" } }, { active: true, config: { url: "http://plain.example" } }, { active: false, config: {} }]),
      summary.keys([{ read_only: true, title: "laptop", key: "ssh-ed25519 AAAA" } as { read_only: boolean }]),
      summary.apps({ check_suites: [{ app: { slug: "github-actions", owner: { login: "github" } } }, { app: { slug: "stranger-app", owner: { login: "stranger" } } }, { app: null }] }),
    ]);
    expect(text).toBe('[{"active":2,"without_tls_check":1,"without_secret":1},{"read_only":1,"may_write":0},{"githubs_own":1,"others":1}]');
    expect(JSON.stringify(rec)).not.toMatch(/https?:\/\/|ssh-/);
    expect(summary.environments({ environments: [{ name: "b", protection_rules: [{ type: "required_reviewers", reviewers: [{}] }] }, { name: "a", deployment_branch_policy: {} }] })).toEqual([{ name: "a", reviewers: 0, branches_limited: true }, { name: "b", reviewers: 1, branches_limited: false }]);
  });

  it("says what came since the last record: a key, a webhook, an app, an environment", () => {
    const base = { ...structuredClone(rec), deploy_keys: { read_only: 0, may_write: 0 }, webhooks: { active: 0, without_tls_check: 0, without_secret: 0 }, apps: { githubs_own: 2, others: 1 }, environments: [{ name: "a", reviewers: 1, branches_limited: true }] };
    expect(whatIsNew(base, base)).toEqual([]);
    expect(whatIsNew(base, { ...base, deploy_keys: { read_only: 1, may_write: 0 }, webhooks: { active: 1, without_tls_check: 0, without_secret: 0 }, apps: { githubs_own: 3, others: 2 }, environments: [...base.environments, { name: "b", reviewers: 1, branches_limited: true }] }))
      .toEqual(["1 more deploy key(s)", "1 more webhook(s)", "1 more app(s) that are not GitHub's own", "the environment b"]);
  });

  it("the weekly check is red when the record is older than 45 days, or a ruleset is not the recorded one", () => {
    const whole = { ...rec, environments: GUARDED }, live = { main: { ...rec.main, bypass_actors: 0 }, tags: rec.tags }, day = (n: number) => new Date(Date.parse(rec.taken_at) + n * 86_400_000);
    expect(staleProblems(whole, live, day(44))).toEqual([]);
    expect(staleProblems(whole, live, day(46))[0]).toMatch(/46 days old, more than 45/);
    expect(staleProblems(whole, { main: { ...live.main, required_checks: live.main.required_checks.slice(1) }, tags: null }, day(1))).toEqual(["main's ruleset is not the recorded one any more", "the tags' ruleset is not the recorded one any more"]);
    expect(staleProblems({ ...whole, taken_at: "soon" }, live, day(1))).toEqual(["the record has no readable date"]);
    const wf = readFileSync(".github/workflows/github-settings.yml", "utf8");
    for (const x of ["permissions: {}", "contents: read", "egress-policy: block", "npm run --silent github:settings -- --check"]) expect(wf).toContain(x);
    expect(wf).not.toMatch(/secrets\.|: write/);
  });
});
