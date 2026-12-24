// A deploy that would put an older version in place of a newer one (24 Dec 2026). purser-try and purser-cloud only go
// forward (scripts/deploy.ts FORWARD_ONLY), and until now the script held that only after a failed check: checking out an
// older commit of main, or running an old workflow run again, deployed it. Now the live version is read first: older or
// aside is refused, the same and newer go on, and a live version that cannot be read is refused unless a person names it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { FREEZE_SCHEMA, freezeState } from "../cloud/src/platformFreeze.js";
import { kitFrozen } from "../src/lib/platformFreeze.js";
import { commitIn, liveCommitFlag, olderThanLive, TARGETS } from "../scripts/deploy.js";

const target = (name: string) => TARGETS.find((t) => t.name === name)!;
let dir = "", old = "", mid = "", head = "", aside = "";
const g = (...a: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-older-"));
  g("init", "-q", "-b", "main");
  const commit = (m: string) => { g("commit", "-q", "--allow-empty", "-m", m); return g("rev-parse", "HEAD"); };
  old = commit("one"); mid = commit("two");
  g("checkout", "-q", "-b", "aside"); aside = commit("aside");
  g("checkout", "-q", "main"); head = commit("three");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const refusal = (sha: string, live: string | null, named?: string, name = "purser-cloud") => olderThanLive({ target: target(name), sha, live, named, git: commitIn(dir) });

describe("a deploy never puts an older version of purser-try or purser-cloud live", () => {
  it("refuses an older commit than the live one, and one beside it, also when a person names another", () => {
    for (const name of ["purser-try", "purser-cloud"]) {
      expect(refusal(old, mid.slice(0, 12), undefined, name)).toMatch(new RegExp(`^${name} serves ${mid.slice(0, 12)}, and ${old.slice(0, 12)} does not hold it`));
      expect(refusal(old, mid.slice(0, 12), undefined, name)).toMatch(/go forward/i);
      expect(refusal(head, aside.slice(0, 12), undefined, name)).toMatch(/does not hold it/);
      // What was read stands: a name given beside it changes nothing.
      expect(refusal(old, mid.slice(0, 12), old, name)).toMatch(/does not hold it/);
    }
  });

  it("the same commit and a newer one go on", () => {
    expect(refusal(mid, mid.slice(0, 12))).toBeNull();
    expect(refusal(head, mid.slice(0, 12))).toBeNull();
    expect(refusal(head, old)).toBeNull();
  });

  it("a live version that cannot be read, or that git does not know, is refused; and nothing odd reaches git", () => {
    for (const live of [null, "", "dev", "deadbeefdead", "--all", "HEAD", "main", `${old.slice(0, 12)} `]) expect(refusal(head, live), String(live)).toMatch(/--live-commit/);
  });

  it("then a person names the commit that is live, and the same rule holds for it", () => {
    expect(refusal(head, null, mid)).toBeNull();
    expect(refusal(head, "dev", mid)).toBeNull();
    expect(refusal(old, null, mid)).toMatch(/does not hold it/);
    expect(refusal(head, null, "f".repeat(40))).toMatch(/not a commit/);
    expect(refusal(head, null, "HEAD")).toMatch(/not a commit/);
  });

  it("kit11 may go back, so it is not asked", () => expect(refusal(old, mid.slice(0, 12), undefined, "kit11")).toBeNull());

  it("--live-commit takes a commit and nothing else", () => {
    expect(liveCommitFlag(["--only", "purser-cloud"])).toBeUndefined();
    expect(liveCommitFlag(["--live-commit", mid])).toBe(mid);
    expect(liveCommitFlag([`--live-commit=${mid.slice(0, 12)}`])).toBe(mid.slice(0, 12));
    for (const bad of [["--live-commit"], ["--live-commit", "--only"], ["--live-commit", "none"], ["--live-commit="]]) expect(() => liveCommitFlag(bad)).toThrow(/--live-commit takes/);
  });

  it("is asked before anything is built, and again right before the migrations and the upload", () => {
    const main = readFileSync("scripts/deploy.ts", "utf8").split('if (process.argv[1]?.endsWith("deploy.ts"))')[1]!;
    const asked = [...main.matchAll(/await stopIfOlder\(\);/g)].map((m) => m.index!);
    expect(asked).toHaveLength(2);
    expect(asked[0]!).toBeLessThan(main.indexOf("doubleBuild(chosen"));
    expect(asked[1]!).toBeGreaterThan(main.indexOf("codeGateRefusals(facts"));
    expect(asked[1]!).toBeLessThan(main.indexOf("canaryDeploy(t, dir"));
    expect(asked[1]!).toBeLessThan(main.indexOf("runSteps(chosen.flatMap"));
  });
});

describe("the runbook on a bad day", () => {
  const runbook = readFileSync("docs/runbook.md", "utf8"), freeze = runbook.slice(runbook.indexOf("### Everything at once"), runbook.indexOf("## Incidents"));
  const commands = [...freeze.matchAll(/--command "([^"]+)"/g)].map((m) => m[1]!);

  it("its last-resort commands freeze and lift the platform, exactly as written", async () => {
    const sql = sqliteSql(":memory:");
    await sql.run(FREEZE_SCHEMA);
    expect(commands).toHaveLength(3);
    expect((await freezeState(sql)).on).toBe(false);
    for (let twice = 0; twice < 2; twice++) await sql.run(commands[0]!);
    expect(await freezeState(sql)).toEqual({ on: true, since: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/), by: "owner, by hand", reason: "last resort" });
    expect(await sql.first(commands[1]!)).toMatchObject({ reason: "last resort" });
    await sql.run(commands[2]!);
    expect((await freezeState(sql)).on).toBe(false);
    sql.close();
    // The names are the ones the configurations use, and the value the one kit11 reads.
    expect(readFileSync("cloud/wrangler.jsonc", "utf8")).toContain('"database_name": "purser-cloud"');
    expect(readFileSync("cloud/wrangler.try.jsonc", "utf8")).toContain('"database_name": "purser-try"');
    expect(freeze).toContain("secret put PLATFORM_FREEZE -c worker/wrangler.jsonc");
    expect(kitFrozen("on")).toBe(true);
  });

  it("names no rollback for the portal and the demo, and says that a restore revives what was revoked after its point", () => {
    expect(runbook).not.toMatch(/roll it back/);
    expect(runbook).not.toMatch(/Neither revives a revoked credential/);
    expect(runbook.replace(/\s+/g, " ")).toMatch(/After a restore of the database they work again\*\* when they were revoked after the restore point: revoke each one again/);
  });
});
