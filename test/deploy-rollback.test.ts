// A deploy that fails its post-deploy check rolls back (P10-021): each Worker this run deployed whose live health does
// not report the new commit goes back to its previous version (wrangler rollback, non-interactive, with the reason);
// a --check-only run, or --no-rollback, rolls back nothing. docs/runbook.md has the rollback by hand.
import { describe, expect, it } from "vitest";
import { rollbackSteps, rollbackTargets, TARGETS } from "../scripts/deploy.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("rollback after a failed post-deploy check", () => {
  it("rolls back only the Workers this run deployed whose live check failed", () => {
    const failed = { "purser-try": ["the live health reports fedcba987654, not 0123456789ab"], kit11: [] };
    expect(rollbackTargets({ deployed: TARGETS, failed, argv: [] }).map((t) => t.name)).toEqual(["purser-try"]);
    expect(rollbackTargets({ deployed: TARGETS, failed: { "purser-try": [], kit11: [] }, argv: [] })).toEqual([]);
  });

  it("rolls back nothing on --check-only (nothing was deployed) or with --no-rollback", () => {
    const failed = { "purser-try": ["not reached"], kit11: ["not reached"] };
    expect(rollbackTargets({ deployed: [], failed, argv: ["--check-only"] })).toEqual([]);
    expect(rollbackTargets({ deployed: TARGETS, failed, argv: ["--no-rollback"] })).toEqual([]);
  });

  it("runs wrangler rollback for the Worker's own config, without a prompt, with the reason", () => {
    const t = TARGETS.find((x) => x.name === "purser-try")!;
    const [step] = rollbackSteps(t, SHA, "/usr/bin/node");
    expect(step!.cmd).toBe("/usr/bin/node");
    expect(step!.args.slice(1)).toEqual(["rollback", "-c", t.config, "-m", "post-deploy check failed for 0123456789ab", "-y"]);
  });
});
