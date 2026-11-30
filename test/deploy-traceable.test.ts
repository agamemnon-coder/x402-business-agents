// ASVS 4.0.3 V1.14.4, V14.1.1 (docs/security/asvs-l2.md): a repeatable deploy (scripts/deploy.ts, npm run deploy) that
// refuses a dirty tree or a commit that is not on origin/main, stamps the commit and the build time into each Worker,
// and after deploying checks the live /health reports that commit and the baseline security headers are served.
// Both Workers' health answers carry the stamp: kit11's /health and purser-try's /v1/health. After the live checks pass,
// with GITHUB_TOKEN or GH_TOKEN set, each target is recorded as a GitHub Deployment with a success status.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Relay, type Sql } from "../worker/src/core.js";
import { testCloud } from "./support/cloud.js";
import { deployRefusal, liveProblems, recordDeployments, selectTargets, stampArgs, TARGETS } from "../scripts/deploy.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("each Worker's health says which commit it runs", () => {
  it("purser-try's /v1/health: build.sha and build.built_at from the deploy's vars, version the short sha", async () => {
    const c = testCloud();
    try {
      c.env.version = SHA.slice(0, 12);
      c.env.build = { sha: SHA.slice(0, 12), built_at: "2026-11-20T10:00:00.000Z" };
      const h = await c.req("GET", "/v1/health");
      expect(h.json).toMatchObject({ version: SHA.slice(0, 12), build: { sha: SHA.slice(0, 12), built_at: "2026-11-20T10:00:00.000Z" } });
      c.env.build = undefined;
      expect((await c.req("GET", "/v1/health")).json.build).toEqual({ sha: null, built_at: null });
    } finally { c.close(); }
  });

  it("kit11's /health: the same build block", async () => {
    const db = new Database(":memory:");
    const sql: Sql = { exec(q, ...b) { const st = db.prepare(q); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } };
    const r = new Relay(sql, { relayToken: "t".repeat(64), now: () => new Date("2026-11-20T10:00:00Z"), build: { sha: SHA.slice(0, 12), built_at: "2026-11-20T09:59:00.000Z" } });
    const body = await (await r.fetch(new Request("https://kit11.test/health"))).json() as Record<string, unknown>;
    expect(body.build).toEqual({ sha: SHA.slice(0, 12), built_at: "2026-11-20T09:59:00.000Z" });
    const bare = new Relay(sql, { relayToken: "t".repeat(64) });
    expect(((await (await bare.fetch(new Request("https://kit11.test/health"))).json()) as Record<string, unknown>).build).toEqual({ sha: null, built_at: null });
  });
});

describe("the deploy's rules (scripts/deploy.ts)", () => {
  it("refuses a dirty tree, a commit not on origin/main, and an unknown commit", () => {
    expect(deployRefusal({ dirty: [" M cloud/src/app.ts"], sha: SHA, onOriginMain: true })).toMatch(/uncommitted/);
    expect(deployRefusal({ dirty: [], sha: SHA, onOriginMain: false })).toMatch(/not on origin\/main/);
    expect(deployRefusal({ dirty: [], sha: "", onOriginMain: true })).toMatch(/commit/);
    expect(deployRefusal({ dirty: [], sha: SHA, onOriginMain: true })).toBeNull();
  });

  it("stamps the short commit and the build time as Worker vars, nothing secret", () => {
    expect(stampArgs(SHA, new Date("2026-11-20T10:00:00Z"))).toEqual(["--var", `GIT_SHA:${SHA.slice(0, 12)}`, "--var", "BUILT_AT:2026-11-20T10:00:00.000Z"]);
  });

  it("deploys purser-try and kit11, each checked at its own health path", () => {
    expect(TARGETS.map((t) => [t.name, t.health])).toEqual([["purser-try", "/v1/health"], ["kit11", "/health"]]);
  });

  it("after deploying, the live health must report the same commit and the baseline headers", () => {
    const headers = new Headers({ "strict-transport-security": "max-age=31536000; includeSubDomains", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
    expect(liveProblems({ status: 200, headers, body: { build: { sha: SHA.slice(0, 12) } } }, SHA)).toEqual([]);
    expect(liveProblems({ status: 200, headers, body: { build: { sha: "fedcba987654" } } }, SHA)).toEqual([expect.stringMatching(/reports fedcba987654, not 0123456789ab/)]);
    expect(liveProblems({ status: 200, headers, body: { version: "dev" } }, SHA)).toEqual([expect.stringMatching(/reports no commit/)]);
    expect(liveProblems({ status: 200, headers: new Headers(), body: { build: { sha: SHA.slice(0, 12) } } }, SHA)).toEqual([expect.stringMatching(/strict-transport-security/), expect.stringMatching(/x-content-type-options/)]);
  });
});

describe("the deploy on GitHub (scripts/deploy.ts recordDeployments)", () => {
  const FULL = SHA;
  const TOKEN = "ghs_not-a-real-token-0123456789";
  /** A stand-in for api.github.com: answers deployments with ids 101, 102, ... and statuses with 201. */
  const github = (answer?: (url: string) => Response | undefined) => {
    const calls: { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    let next = 101;
    const fetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body ?? "null")) as Record<string, unknown> });
      const custom = answer?.(url);
      if (custom) return custom;
      if (url.endsWith("/deployments")) return Response.json({ id: next++ }, { status: 201 });
      return Response.json({ id: 1, state: "success" }, { status: 201 });
    };
    return { fetch, calls };
  };

  it("without GITHUB_TOKEN or GH_TOKEN: calls nothing and says in one line that the deployment was not recorded", async () => {
    const { fetch, calls } = github();
    const r = await recordDeployments({ sha: FULL, targets: TARGETS, env: {}, fetch });
    expect(calls).toEqual([]);
    expect(r.recorded).toEqual([]);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/not recorded on GitHub.*GITHUB_TOKEN or GH_TOKEN/);
  });

  it("with GITHUB_TOKEN: a deployment per target at the full commit, then a success status with its address and the run's log", async () => {
    const { fetch, calls } = github();
    const env = { GITHUB_TOKEN: TOKEN, GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "agamemnon-coder/x402-business-agents", GITHUB_RUN_ID: "42" };
    const r = await recordDeployments({ sha: FULL, targets: TARGETS, env, fetch });
    const api = "https://api.github.com/repos/agamemnon-coder/x402-business-agents";
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${api}/deployments`, `POST ${api}/deployments/101/statuses`,
      `POST ${api}/deployments`, `POST ${api}/deployments/102/statuses`,
    ]);
    expect(calls[0]!.body).toMatchObject({ ref: FULL, environment: "purser-try", auto_merge: false, required_contexts: [] });
    expect(calls[2]!.body).toMatchObject({ ref: FULL, environment: "kit11", auto_merge: false, required_contexts: [] });
    expect(calls[1]!.body).toMatchObject({ state: "success", environment_url: "https://purser-try.max-31b.workers.dev", log_url: "https://github.com/agamemnon-coder/x402-business-agents/actions/runs/42" });
    expect(calls[3]!.body).toMatchObject({ state: "success", environment_url: "https://kit11.max-31b.workers.dev" });
    for (const c of calls) expect(c.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, accept: "application/vnd.github+json" });
    expect(r.recorded).toEqual([{ target: "purser-try", id: 101 }, { target: "kit11", id: 102 }]);
    expect(r.lines.join("\n")).not.toContain(TOKEN);
    expect(r.lines.join("\n")).toMatch(/recorded on GitHub: deployment 101 of purser-try/);
  });

  it("takes GH_TOKEN when GITHUB_TOKEN is not set, and leaves log_url out where there is no run", async () => {
    const { fetch, calls } = github();
    await recordDeployments({ sha: FULL, targets: TARGETS.filter((t) => t.name === "kit11"), env: { GH_TOKEN: TOKEN }, fetch });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]!.body).not.toHaveProperty("log_url");
  });

  it("a refusal from GitHub stops it with the target and GitHub's message, never the token", async () => {
    const { fetch } = github((url) => (url.endsWith("/deployments") ? Response.json({ message: "Resource not accessible by integration" }, { status: 403 }) : undefined));
    const e = (await recordDeployments({ sha: FULL, targets: TARGETS, env: { GITHUB_TOKEN: TOKEN }, fetch }).then(() => null, (x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toMatch(/purser-try.*403.*Resource not accessible by integration/);
    expect(e.message).not.toContain(TOKEN);
  });

  it("refuses to record anything but a full commit", async () => {
    const { fetch, calls } = github();
    await expect(recordDeployments({ sha: SHA.slice(0, 12), targets: TARGETS, env: { GITHUB_TOKEN: TOKEN }, fetch })).rejects.toThrow(/full commit/);
    expect(calls).toEqual([]);
  });
});

describe("the deploy's targets (--only)", () => {
  it("deploys both by default, one with --only, and refuses a name it does not know", () => {
    expect(selectTargets([]).map((t) => t.name)).toEqual(["purser-try", "kit11"]);
    expect(selectTargets(["--only", "kit11"]).map((t) => t.name)).toEqual(["kit11"]);
    expect(selectTargets(["--only=purser-try", "--check-only"]).map((t) => t.name)).toEqual(["purser-try"]);
    expect(() => selectTargets(["--only", "prod"])).toThrow(/purser-try or kit11/);
    expect(() => selectTargets(["--only"])).toThrow(/purser-try or kit11/);
    expect(TARGETS.map((t) => t.url)).toEqual(["https://purser-try.max-31b.workers.dev", "https://kit11.max-31b.workers.dev"]);
  });
});
