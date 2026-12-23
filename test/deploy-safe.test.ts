// What a deploy may put back, and what it never does (last reading, 22 Dec 2026, "upgrade"). A version from before file
// encryption reads an encrypted invoice as if it were the file, stores new ones in plain form and does not know a person's
// stop: purser-try and purser-cloud go forward only. The site and the relay (kit11) go back to the version that served
// before the deploy, by its id: with none named, wrangler takes the one before the last deployment, which is this deploy's
// own (its secret put deploys a second version). And purser-cloud, with its migrations, is deployed only when it is named.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canaryRefusal, deploySteps, forwardOnlyFailed, leftOut, manifestTargets, rollBack, rolledBackProblems, rollbackSteps, rollbackTargets, runSteps, selectTargets, TARGETS, type Served, type Step } from "../scripts/deploy.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OLD = "11111111-2222-4333-8444-555555555555";
const NEW = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const NODE = "/usr/bin/node";
const target = (name: string) => TARGETS.find((t) => t.name === name)!;
const KIT = target("kit11");
const FAILED = { "purser-try": ["not reached"], kit11: ["not reached"], "purser-cloud": ["the live health answers 503, not 200"] };
const names = (list: readonly { name: string }[]) => list.map((t) => t.name);

describe("purser-try and purser-cloud are never put back by the script", () => {
  it("leaves them out when their check failed, whatever else failed, and says why and what to do instead", () => {
    expect(names(rollbackTargets({ deployed: TARGETS, failed: FAILED, argv: [] }))).toEqual(["kit11"]);
    for (const name of ["purser-try", "purser-cloud"]) {
      expect(rollbackTargets({ deployed: [target(name)], failed: FAILED, argv: ["--only", name] })).toEqual([]);
      const said = forwardOnlyFailed({ deployed: [target(name)], failed: FAILED });
      expect(said).toHaveLength(1);
      expect(said[0]).toMatch(new RegExp(`^not rolled back: ${name} `));
      expect(said[0]).toMatch(/before file encryption/);
      expect(said[0]).toMatch(/[Gg]o forward/);
      expect(said[0]).toMatch(/docs\/security\/owner-actions\.md/);
    }
    expect(forwardOnlyFailed({ deployed: [KIT], failed: FAILED })).toEqual([]);
    expect(forwardOnlyFailed({ deployed: TARGETS, failed: {} })).toEqual([]);
    expect(forwardOnlyFailed({ deployed: [], failed: FAILED })).toEqual([]);
  });

  it("has no rollback to run for one, not even by its id", () => {
    for (const name of ["purser-try", "purser-cloud"]) expect(() => rollbackSteps(target(name), SHA, OLD, NODE)).toThrow(/not rolled back/);
  });

  it("refuses a gradual rollout of either: it serves both versions at once, and its way back is the old one", () => {
    expect(canaryRefusal(target("purser-cloud"))).toMatch(/purser-cloud cannot go out gradually/);
    expect(canaryRefusal(target("purser-try"))).toMatch(/purser-try cannot go out gradually/);
    expect(canaryRefusal(KIT)).toMatch(/RELAY_TOKEN/);
  });

  it("every Worker with a database of its own is one of them: a new one starts out safe", () => {
    expect(names(TARGETS.filter((t) => t.d1))).toEqual(names(TARGETS.filter((t) => t.forwardOnly)));
  });
});

describe("kit11 goes back to the version that served before the deploy", () => {
  const before: Served = { version: OLD, sha: "fedcba987654" };
  /** A stand-in for Cloudflare: `serving` answers what is live, `health` the public answer after the rollback. */
  const cloud = (o: { after?: string | null; sha?: string; status?: number; down?: boolean } = {}) => {
    const ran: Step[] = [];
    return {
      ran,
      deps: {
        run: (steps: Step[]) => { ran.push(...steps); }, tries: 2, wait: async () => {},
        serving: () => (o.after === undefined ? OLD : o.after),
        health: async () => { if (o.down) throw new Error("fetch failed"); return { status: o.status ?? 200, sha: o.sha ?? "fedcba987654" }; },
      },
    };
  };

  it("names that version: its deploy makes two, so wrangler's own choice is the one that just failed", () => {
    expect(deploySteps(KIT, "/b", [], "relay-token", NODE).map((s) => s.args.slice(1, 3).join(" "))).toEqual(["deploy /b/kit11/worker/index.js", "secret put"]);
    const [step] = rollbackSteps(KIT, SHA, OLD, NODE);
    expect(step!.args.slice(1)).toEqual(["rollback", OLD, "-c", KIT.config, "-m", "post-deploy check failed for 0123456789ab", "-y"]);
    // Nothing to answer at a terminal: a "no" there ends well, and nothing went back.
    expect(step!.input).toBe("");
  });

  it("says rolled back only when that version serves alone again and the site answers with its commit", async () => {
    const c = cloud();
    const r = await rollBack(KIT, SHA, before, c.deps);
    expect(r).toEqual({ done: true, line: expect.stringMatching(new RegExp(`^rolled back: kit11 to ${OLD}`)) as string });
    expect(c.ran).toHaveLength(1);
    expect(c.ran[0]!.args).toContain(OLD);
  });

  it("runs nothing and says so when it is not known which version served before", async () => {
    for (const none of [undefined, { version: null, sha: "fedcba987654" }]) {
      const c = cloud();
      const r = await rollBack(KIT, SHA, none, c.deps);
      expect(r.done).toBe(false);
      expect(r.line).toMatch(/^nothing was rolled back: /);
      expect(r.line).toMatch(/deployments list/);
      expect(c.ran).toEqual([]);
    }
  });

  it("does not say rolled back when another version still serves, or the site is still down or on the failed commit", async () => {
    for (const o of [{ after: NEW }, { after: null }, { sha: SHA.slice(0, 12) }, { status: 500 }, { down: true }]) {
      const r = await rollBack(KIT, SHA, before, cloud(o).deps);
      expect(r.done, JSON.stringify(o)).toBe(false);
      expect(r.line).toMatch(/^the rollback of kit11 to .* is not confirmed: /);
      expect(r.line).not.toMatch(/^rolled back/);
    }
  });

  it("the site's 503 is an alarm, not a broken site; a commit nobody read before is not asked for", () => {
    const now = { serving: OLD, status: 503, sha: "fedcba987654" };
    expect(rolledBackProblems(KIT, before as { version: string; sha: string }, now)).toEqual([]);
    expect(rolledBackProblems(KIT, { version: OLD, sha: null }, { serving: OLD, status: 200, sha: "abcabcabcabc" })).toEqual([]);
  });
});

describe("purser-cloud only when it is named", () => {
  it("npm run deploy leaves it out and says so; --only purser-cloud deploys it; building and checking still take all three", () => {
    expect(names(selectTargets([]))).toEqual(["purser-try", "kit11"]);
    expect(names(selectTargets(["--prebuilt", "/b"]))).toEqual(["purser-try", "kit11"]);
    expect(leftOut([])).toMatch(/^purser-cloud is left out: .*--only purser-cloud/);
    expect(names(selectTargets(["--only", "purser-cloud"]))).toEqual(["purser-cloud"]);
    for (const argv of [["--check-only"], ["--build-only", "/b"], ["--build-only=/b"]]) {
      expect(names(selectTargets(argv))).toEqual(["purser-try", "kit11", "purser-cloud"]);
      expect(leftOut(argv)).toBeNull();
    }
    for (const only of ["purser-try", "purser-cloud"]) expect(leftOut(["--only", only])).toBeNull();
  });

  // 23 Dec 2026: the workflow signs the manifests with no --only. Purser-cloud was left out of the signing as if that were a
  // deploy, and its own job was then refused: "no code manifest published".
  it("the code manifests are made for all three, or for the one named: signing puts nothing live", { timeout: 60_000 }, () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "manifests-"));
    try {
      writeFileSync(join(dir, "build-report.json"), JSON.stringify({
        schema: "purser.build-report/v1", commit: SHA, source_date_epoch: 1_796_000_000, builds: 2, inputs: {},
        toolchain: { node: "22.23.5", wrangler: "4.169.1", esbuild: "0.28.2" }, targets: TARGETS.map((t) => ({ target: t.name, removed: [], differences: [] })),
      }));
      const made = (...args: string[]) => {
        const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/code-transparency.ts", "manifest", "--bundle", dir, ...args], { encoding: "utf8" });
        expect(r.status, r.stderr).toBe(0);
        return [...r.stdout.matchAll(/^ {2}"target": "([^"]+)"/gm)].map((m) => m[1]);
      };
      expect(made()).toEqual(["purser-try", "kit11", "purser-cloud"]);
      expect(made("--only", "purser-cloud")).toEqual(["purser-cloud"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("each job of the workflow that deploys names a target whose manifest the signing step made", () => {
    const wf = readFileSync(".github/workflows/deploy.yml", "utf8");
    const deployed = [...wf.matchAll(/npm run deploy -- --only (\S+)/g)].map((m) => m[1]!);
    expect([...new Set(deployed)].sort()).toEqual(names(manifestTargets([])).sort());
    expect(wf).toMatch(/code-transparency -- publish --bundle "\$RUNNER_TEMP\/bundle" --out "\$RUNNER_TEMP\/code-manifests" --provenance/);
  });
});

describe("a bookmark of the database before its migrations", () => {
  it("is printed first, for every target with a database, and the restore it names keeps the keys", () => {
    for (const t of TARGETS.filter((x) => x.d1)) {
      const [bookmark, migrate] = deploySteps(t, "/b", [], undefined, NODE);
      expect(bookmark!.args.slice(1)).toEqual(["d1", "time-travel", "info", t.d1, "-c", t.config]);
      expect(migrate!.args.slice(1, 4)).toEqual(["d1", "migrations", "apply"]);
      expect(bookmark!.after).toMatch(new RegExp(`npm run cloud:time-travel -- restore --database ${t.d1} --bookmark .* --confirm ${t.d1} --keys-file `));
      expect(bookmark!.stopped).toMatch(new RegExp(`nothing of ${t.name} was migrated or deployed`));
    }
  });

  it("no bookmark: no migration runs", () => {
    // In a process of its own: a step that fails ends the run.
    const code = `import { runSteps } from ${JSON.stringify(new URL("../scripts/deploy.ts", import.meta.url).href)};
      runSteps([{ cmd: process.execPath, args: ["-e", "process.exit(1)"], stopped: "nothing was migrated" }, { cmd: process.execPath, args: ["-e", "console.log('MIGRATED')"] }]);`;
    const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { encoding: "utf8", cwd: process.cwd() });
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain("MIGRATED");
    expect(r.stderr).toContain("nothing was migrated");
    expect(typeof runSteps).toBe("function");
  });
});

describe("the runbook says what the script does", () => {
  const runbook = readFileSync("docs/runbook.md", "utf8");
  const deploy = runbook.slice(runbook.indexOf("### Deploy (added 20 November)"), runbook.indexOf("### Restore\n"));
  it("starts with the ordered steps for the version that encrypts files", () => {
    expect(deploy.slice(0, 900)).toContain("(security/owner-actions.md#deploying-the-version-that-encrypts-files)");
    expect(readFileSync("docs/security/owner-actions.md", "utf8")).toContain("### Deploying the version that encrypts files\n");
  });
  it("names the two that are never put back, the stop an old version does not know, and a rollback only by version id", () => {
    expect(deploy).toMatch(/never\s+rolled\s+back/);
    expect(deploy).toMatch(/person's stop/);
    expect(deploy).toContain("wrangler rollback <version id>");
    expect(deploy).not.toMatch(/wrangler rollback -c/);
    expect(deploy).not.toMatch(/deploys the hands-on deployment and the site only/);
    expect(deploy).not.toMatch(/migrations are still applied by hand/);
  });
});
