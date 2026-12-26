// P16-033: GitHub's settings as evidence, read from GitHub's API (npm run github:settings), not inferred from the
// workflow files: secret scanning and push protection, Dependabot's security updates, the rulesets on main (a pull
// request, no force-push, no deletion, the required checks, nobody to bypass) and on release tags, and the Actions
// permissions where the token may read them. githubSettingsProblems() names every setting that is off; a setting the
// token could not read is a gap, named, never counted as on.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { githubSettingsProblems, REQUIRED_CHECKS, staleProblems, summary, whatIsNew, type GithubSettings } from "../scripts/github-settings.js";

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
    const x: GithubSettings = { ...structuredClone(rec), actions: { unreadable: "HTTP 403" }, allowed_actions: { allowed: "all", pinned_required: false }, environments: [{ name: "kit11", reviewers: 1, branches_limited: false }, { name: "open", reviewers: 0, branches_limited: false }],
      deploy_keys: { read_only: 1, may_write: 1 }, webhooks: { active: 2, without_tls_check: 1, without_secret: 1 }, apps: { unreadable: "HTTP 403" } };
    const { problems, gaps } = githubSettingsProblems(x);
    expect(problems).toEqual([
      "Actions: any action may run, by any tag (no allow-list, and no pin to a commit required)", "the environment open is open to every branch and nobody has to approve", "1 deploy key(s) may write to the repository",
      "1 webhook(s) do not check the receiver's certificate", "1 webhook(s) are sent without a secret",
    ]);
    expect(gaps).toEqual(["Actions permissions could not be read with this token: HTTP 403", "The apps that report on commits could not be read with this token: HTTP 403"]);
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
    const live = { main: { ...rec.main, bypass_actors: 0 }, tags: rec.tags }, day = (n: number) => new Date(Date.parse(rec.taken_at) + n * 86_400_000);
    expect(staleProblems(rec, live, day(44))).toEqual([]);
    expect(staleProblems(rec, live, day(46))[0]).toMatch(/46 days old, more than 45/);
    expect(staleProblems(rec, { main: { ...live.main, required_checks: live.main.required_checks.slice(1) }, tags: null }, day(1))).toEqual(["main's ruleset is not the recorded one any more", "the tags' ruleset is not the recorded one any more"]);
    expect(staleProblems({ ...rec, taken_at: "soon" }, live, day(1))).toEqual(["the record has no readable date"]);
    const wf = readFileSync(".github/workflows/github-settings.yml", "utf8");
    for (const x of ["permissions: {}", "contents: read", "egress-policy: block", "npm run --silent github:settings -- --check"]) expect(wf).toContain(x);
    expect(wf).not.toMatch(/secrets\.|: write/);
  });
});
