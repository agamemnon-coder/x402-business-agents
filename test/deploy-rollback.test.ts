// A deploy that fails its post-deploy check rolls back (P10-021): the site and the relay (kit11), when its live health does
// not report the new commit, goes back to the version that served before (wrangler rollback <id>, non-interactive, with the
// reason); a --check-only run, or --no-rollback, rolls back nothing. purser-try and purser-cloud never go back:
// test/deploy-safe.test.ts. docs/runbook.md has the rollback by hand.
import { describe, expect, it } from "vitest";
import { rollbackSteps, rollbackTargets, TARGETS } from "../scripts/deploy.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("rollback after a failed post-deploy check", () => {
  it("rolls back only the Workers this run deployed whose live check failed", () => {
    const failed = { "purser-try": [], kit11: ["the live health reports fedcba987654, not 0123456789ab"] };
    expect(rollbackTargets({ deployed: TARGETS, failed, argv: [] }).map((t) => t.name)).toEqual(["kit11"]);
    expect(rollbackTargets({ deployed: TARGETS.filter((t) => t.name !== "kit11"), failed, argv: [] })).toEqual([]);
    expect(rollbackTargets({ deployed: TARGETS, failed: { "purser-try": [], kit11: [] }, argv: [] })).toEqual([]);
  });

  it("rolls back nothing on --check-only (nothing was deployed) or with --no-rollback", () => {
    const failed = { "purser-try": ["not reached"], kit11: ["not reached"] };
    expect(rollbackTargets({ deployed: [], failed, argv: ["--check-only"] })).toEqual([]);
    expect(rollbackTargets({ deployed: TARGETS, failed, argv: ["--no-rollback"] })).toEqual([]);
  });

  it("runs wrangler rollback to a named version, for the Worker's own config, without a prompt, with the reason", () => {
    const t = TARGETS.find((x) => x.name === "kit11")!;
    const [step] = rollbackSteps(t, SHA, "11111111-2222-4333-8444-555555555555", "/usr/bin/node");
    expect(step!.cmd).toBe("/usr/bin/node");
    expect(step!.args.slice(1)).toEqual(["rollback", "11111111-2222-4333-8444-555555555555", "-c", t.config, "-m", "post-deploy check failed for 0123456789ab", "-y"]);
  });
});
