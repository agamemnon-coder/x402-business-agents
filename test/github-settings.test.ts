// P16-033: GitHub's settings as evidence, read from GitHub's API (npm run github:settings), not inferred from the
// workflow files: secret scanning and push protection, Dependabot's security updates, the rulesets on main (a pull
// request, no force-push, no deletion, the required checks, nobody to bypass) and on release tags, and the Actions
// permissions where the token may read them. githubSettingsProblems() names every setting that is off; a setting the
// token could not read is a gap, named, never counted as on.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { githubSettingsProblems, REQUIRED_CHECKS, type GithubSettings } from "../scripts/github-settings.js";

const rec = JSON.parse(readFileSync("docs/evidence/github-settings.json", "utf8")) as GithubSettings;

describe("GitHub's settings as evidence (P16-033)", () => {
  it("the committed record shows every setting that matters on, and names what it could not read", () => {
    expect(rec.repo).toBe("agamemnon-coder/x402-business-agents");
    expect(rec.taken_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const { problems, gaps } = githubSettingsProblems(rec);
    expect(problems).toEqual([]);
    for (const g of gaps) expect(g).toMatch(/^Actions /);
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
});
