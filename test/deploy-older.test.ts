// A deploy that would put an older version in place of a newer one (24 Dec 2026). purser-try and purser-cloud only go
// forward (scripts/deploy.ts FORWARD_ONLY), and until now the script held that only after a failed check: checking out an
// older commit of main, or running an old workflow run again, deployed it. Now the live version is read first: older or
// aside is refused, the same and newer go on, and a live version that cannot be read is refused unless a person names it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { FREEZE_SCHEMA, freezeState } from "../cloud/src/platformFreeze.js";
import { kitFrozen } from "../src/lib/platformFreeze.js";
import { commitIn, liveCommit, liveCommitFlag, olderThanLive, stampArgs, stayedLive, TARGETS, versionCommit, WRANGLER } from "../scripts/deploy.js";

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
});

// A deploy that went live and failed its check exits before it is recorded on GitHub. The live health of a broken version
// may name no commit, so the newest one recorded is older than the one that is live. Cloudflare knows: the GIT_SHA variable of the
// version it serves.
describe("a deploy that went live and failed its check is what is live", () => {
  const asDeployed = (sha: string) => JSON.stringify({ id: "v", resources: { bindings: [{ type: "secret_text", name: "GIT_SHA2" }, { type: "plain_text", name: "GIT_SHA", text: stampArgs(sha, new Date(0))[1]!.split(":")[1] }] } });
  const cloud = target("purser-cloud");

  it("reads the commit Cloudflare serves, and nothing that is no commit", () => {
    expect(versionCommit(asDeployed(mid))).toBe(mid.slice(0, 12));
    for (const odd of ["", "{}", "null", "[]", JSON.stringify({ resources: { bindings: "x" } }), JSON.stringify({ resources: { bindings: [null, { type: "plain_text", name: "GIT_SHA", text: "--all" }] } }), JSON.stringify({ resources: { bindings: [{ type: "secret_text", name: "GIT_SHA", text: mid }] } })]) expect(versionCommit(odd), odd).toBeNull();
  });

  it("health silent, or naming what git does not know: Cloudflare is asked; health that answers stands; neither: null", async () => {
    const ask = (health: string | null | Error, served: string | null) => {
      let asked = 0;
      return liveCommit(cloud, { health: () => (health instanceof Error ? Promise.reject(health) : Promise.resolve(health)), served: () => { asked++; return served; }, git: commitIn(dir), tries: 3 }).then((live) => ({ live, asked }));
    };
    for (const silent of [null, new Error("no answer"), "dev", "deadbeefdead"]) expect(await ask(silent, mid.slice(0, 12)), String(silent)).toEqual({ live: mid.slice(0, 12), asked: 1 });
    expect(await ask(mid.slice(0, 12), old)).toEqual({ live: mid.slice(0, 12), asked: 0 });
    expect(await ask(null, null)).toEqual({ live: null, asked: 1 });
    expect(await ask("dev", null)).toEqual({ live: "dev", asked: 1 });
  });

  it("the failed newer version, its health silent: the older one that GitHub shows is refused, also when a person names it", async () => {
    const live = await liveCommit(cloud, { health: () => Promise.resolve(null), served: () => versionCommit(asDeployed(head)), git: commitIn(dir), tries: 1 });
    expect(refusal(mid, live, mid)).toMatch(new RegExp(`serves ${head.slice(0, 12)}, and ${mid.slice(0, 12)} does not hold it`));
    expect(refusal(head, live, mid)).toBeNull();
  });

  it("the refusal and the runbook name a source that holds failed deploys too, never GitHub's list; and a failed one is said to be live", () => {
    const said = refusal(head, null)!;
    expect(said).toContain("deployments status -c cloud/wrangler.jsonc");
    expect(said).toContain("GIT_SHA");
    const step = readFileSync("docs/runbook.md", "utf8").split("\n1. It refuses a tree with uncommitted changes")[1]!.split("\n2. ")[0]!.replace(/\s+/g, " ");
    expect(step).not.toMatch(/newest deployment of that name on the repository's GitHub page/);
    for (const words of ["deployments status -c cloud/wrangler.jsonc", "versions view <version id> -c cloud/wrangler.jsonc", "GIT_SHA", "Not GitHub's list"]) expect(step).toContain(words);
    expect(stayedLive([cloud], { "purser-cloud": ["the live health answers 503, not 200"] }, head)).toEqual([expect.stringContaining(`purser-cloud is live at ${head.slice(0, 12)} although its check failed; GitHub's list of deployments does not show it`)]);
    expect(stayedLive([target("kit11")], { kit11: ["x"] }, head)).toEqual([]);
    expect(stayedLive([cloud], {}, head)).toEqual([]);
  });
});

// The script itself, run as the owner runs it, in a small repository of its own with a stand-in wrangler that writes down
// what it is asked, and a stand-in for the network: no Cloudflare, no GitHub.
describe("npm run deploy, whole", { timeout: 60_000 }, () => {
  let box = "", repo = "", bundle = "";
  const commits: string[] = [];
  const at = (...a: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd: repo, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
  beforeAll(() => {
    box = mkdtempSync(join(tmpdir(), "deploy-run-")); repo = join(box, "repo"); bundle = join(box, "bundle");
    put(join(repo, ".nvmrc"), `${process.version.slice(1)}\n`);
    put(join(repo, "cloud/wrangler.jsonc"), '{ "vars": { "ORIGIN": "https://cloud.example.invalid" } }\n');
    put(join(repo, "worker/node_modules/wrangler/package.json"), '{"version":"0.0.0"}');
    put(join(repo, "worker/node_modules/esbuild/package.json"), '{"version":"0.0.0"}');
    put(join(repo, WRANGLER), `const fs = require("node:fs"), a = process.argv.slice(2);
fs.appendFileSync(process.env.SAID, a.join(" ") + "\\n");
if (a[0] === "deployments") console.log(JSON.stringify({ versions: [{ version_id: "11111111-2222-4333-8444-555555555555", percentage: 100 }] }));
if (a[0] === "versions") console.log(JSON.stringify({ resources: { bindings: [{ type: "plain_text", name: "GIT_SHA", text: process.env.SERVED }] } }));
`);
    put(join(box, "net.mjs"), `let n = 0; const lives = JSON.parse(process.env.LIVE);
globalThis.fetch = async (u) => {
  if (String(u).startsWith("https://api.github.com/")) return Response.json({ commit: { verification: { verified: true, reason: "valid" } } });
  if (!String(u).startsWith("https://cloud.example.invalid/v1/health")) throw new Error("no network in this test: " + u);
  const sha = lives[Math.min(n++, lives.length - 1)];
  return Response.json(sha ? { build: { sha } } : { error: "broken" }, { status: sha ? 200 : 500, headers: { "strict-transport-security": "x", "x-content-type-options": "nosniff" } });
};
`);
    at("init", "-q", "-b", "main");
    at("add", "-A", "-f");
    for (const m of ["one", "two", "three"]) { at("commit", "-q", "--allow-empty", "-m", m); commits.push(at("rev-parse", "HEAD")); }
    spawnSync("git", ["clone", "-q", "--bare", repo, join(box, "origin.git")]);
    at("remote", "add", "origin", join(box, "origin.git"));
  });
  afterAll(() => rmSync(box, { recursive: true, force: true }));
  /** One run at a commit. live: what the health names, answer by answer (null: broken, no commit); served: Cloudflare's version. */
  const run = (o: { at: string; live: (string | null)[]; served?: string; more?: string[]; prebuilt?: boolean }) => {
    at("checkout", "-q", o.at);
    const said = join(box, "said.txt");
    rmSync(said, { force: true });
    if (o.prebuilt) {
      put(join(bundle, "purser-cloud/worker/entry.js"), "export default {}\n");
      put(join(bundle, "purser-cloud/assets/x.txt"), "x\n");
      put(join(bundle, "build-report.json"), JSON.stringify({ schema: "purser.build-report/v1", commit: o.at, builds: 2, toolchain: { node: process.version.slice(1), wrangler: "0.0.0", esbuild: "0.0.0" }, targets: [{ target: "purser-cloud", differences: [] }] }));
    }
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: box, SAID: said, LIVE: JSON.stringify(o.live), SERVED: o.served ?? "", PURSER_GUARD_EVENTS: join(box, "guard.jsonl") };
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href, "--import", pathToFileURL(join(box, "net.mjs")).href, resolve("scripts/deploy.ts"), "--only", "purser-cloud", ...(o.prebuilt ? ["--prebuilt", bundle] : []), ...(o.more ?? [])], { cwd: repo, env, encoding: "utf8" });
    return { code: r.status, err: r.stderr, wrangler: existsSync(said) ? readFileSync(said, "utf8").trim().split("\n") : [] };
  };

  it("an older commit than the live one: exit 2, and wrangler is not started at all", () => {
    const r = run({ at: commits[0]!, live: [commits[1]!.slice(0, 12)] });
    expect(r.code, r.err).toBe(2);
    expect(r.err).toContain(`deploy refused: purser-cloud serves ${commits[1]!.slice(0, 12)}`);
    expect(r.wrangler).toEqual([]);
  });

  it("the newer one is live, broken and on no list; an older one named as live: exit 2, and wrangler was only asked what it serves", () => {
    const r = run({ at: commits[1]!, live: [null], served: commits[2]!.slice(0, 12), more: ["--live-commit", commits[1]!] });
    expect(r.code, r.err).toBe(2);
    expect(r.err).toContain(`deploy refused: purser-cloud serves ${commits[2]!.slice(0, 12)}`);
    expect(r.wrangler.map((l) => l.split(" ").slice(0, 2).join(" "))).toEqual(["deployments status", "versions view"]);
  });

  it("somebody deploys a newer one while this one is built: exit 2 before the migrations and the upload; else both run", () => {
    const [a, b, c] = commits.map((x) => x.slice(0, 12));
    const late = run({ at: commits[1]!, live: [a!, c!], prebuilt: true });
    expect(late.code, late.err).toBe(2);
    expect(late.err).toContain(`purser-cloud serves ${c}`);
    expect(late.wrangler).toEqual([]);
    const good = run({ at: commits[1]!, live: [a!, a!, b!], prebuilt: true });
    expect(good.wrangler.map((l) => l.split(" ").slice(0, 2).join(" ")), good.err).toEqual(["d1 time-travel", "d1 migrations", expect.stringMatching(/^deploy /)]);
    expect(good.code, good.err).toBe(0);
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
