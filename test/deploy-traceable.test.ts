// ASVS 4.0.3 V1.14.4, V14.1.1 (docs/security/asvs-l2.md): a repeatable deploy (scripts/deploy.ts, npm run deploy) that
// refuses a dirty tree or a commit that is not on origin/main, stamps the commit and the build time into each Worker,
// and after deploying checks the live /health reports that commit and the baseline security headers are served.
// Both Workers' health answers carry the stamp: kit11's /health and purser-try's /v1/health. After the live checks pass,
// with GITHUB_TOKEN or GH_TOKEN set, each target is recorded as a GitHub Deployment with a success status.
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { Relay, type Sql } from "../worker/src/core.js";
import { testCloud } from "./support/cloud.js";
import {
  bundleProblems, buildSteps, deployRefusal, deploySteps, flagValue, liveProblems, recordDeployments, selectTargets, stampArgs, type Target, TARGETS, WRANGLER,
} from "../scripts/deploy.js";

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

  it("deploys purser-try, kit11 and purser-cloud, each checked at its own health path", () => {
    expect(TARGETS.map((t) => [t.name, t.health])).toEqual([["purser-try", "/v1/health"], ["kit11", "/health"], ["purser-cloud", "/v1/health"]]);
  });

  it("after deploying, the live health must report the same commit and the baseline headers", () => {
    const headers = new Headers({ "strict-transport-security": "max-age=31536000; includeSubDomains", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
    expect(liveProblems({ status: 200, headers, body: { build: { sha: SHA.slice(0, 12) } } }, SHA, "purser-cloud")).toEqual([]);
    expect(liveProblems({ status: 200, headers, body: { build: { sha: "fedcba987654" } } }, SHA, "purser-cloud")).toEqual([expect.stringMatching(/reports fedcba987654, not 0123456789ab/)]);
    expect(liveProblems({ status: 200, headers, body: { version: "dev" } }, SHA, "purser-cloud")).toEqual([expect.stringMatching(/reports no commit/)]);
    expect(liveProblems({ status: 200, headers: new Headers(), body: { build: { sha: SHA.slice(0, 12) } } }, SHA, "purser-cloud")).toEqual([expect.stringMatching(/strict-transport-security/), expect.stringMatching(/x-content-type-options/)]);
    // The right commit in a wrong answer is still a wrong answer; only the site's 503 means an alarm, not a broken deploy.
    const at = (status: number, name: Target["name"]) => liveProblems({ status, headers, body: { build: { sha: SHA.slice(0, 12) } } }, SHA, name);
    for (const name of ["purser-cloud", "purser-try"] as const) for (const status of [500, 503, 302, 404]) expect(at(status, name)).toEqual([`the live health answers ${status}, not 200`]);
    expect([at(503, "kit11"), at(200, "kit11")]).toEqual([[], []]);
    expect(at(500, "kit11")).toEqual(["the live health answers 500, not 200"]);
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
    const r = await recordDeployments({ sha: FULL, targets: TARGETS.filter((t) => t.name !== "purser-cloud"), env, fetch });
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
  it("purser-cloud: its D1 migrations are applied before the deploy; kit11, which has no D1, gets none (test/deploy-migrations.test.ts)", () => {
    const cloud = TARGETS.find((t) => t.name === "purser-cloud")!;
    const steps = deploySteps(cloud, "/b", ["--var", "GIT_SHA:0123456789ab"], undefined, "node");
    expect(steps.map((x) => x.args.slice(1, 4).join(" "))).toEqual(["d1 time-travel info", "d1 migrations apply", "deploy /b/purser-cloud/worker/entry.js --no-bundle"]);
    expect(steps[1]!.args).toEqual(expect.arrayContaining(["purser-cloud", "--remote", "-c", "cloud/wrangler.jsonc"]));
    expect(steps[2]!.args).toEqual(expect.arrayContaining(["--assets", "/b/purser-cloud/assets", "-c", "cloud/wrangler.jsonc"]));
    const kit = TARGETS.find((t) => t.name === "kit11")!;
    expect(deploySteps(kit, "/b", [], "relay-token", "node").some((x) => x.args.includes("migrations"))).toBe(false);
  });
  it("deploys purser-try and kit11 by default, one with --only, and refuses a name it does not know", () => {
    expect(selectTargets([]).map((t) => t.name)).toEqual(["purser-try", "kit11"]);
    expect(selectTargets(["--only", "purser-cloud"]).map((t) => t.name)).toEqual(["purser-cloud"]);
    expect(selectTargets(["--only", "kit11"]).map((t) => t.name)).toEqual(["kit11"]);
    expect(selectTargets(["--only=purser-try", "--check-only"]).map((t) => t.name)).toEqual(["purser-try"]);
    expect(() => selectTargets(["--only", "prod"])).toThrow(/purser-try, kit11, purser-cloud/);
    expect(() => selectTargets(["--only"])).toThrow(/purser-try, kit11, purser-cloud/);
    expect(TARGETS.map((t) => t.url)).toEqual(["https://purser-try.max-31b.workers.dev", "https://kit11.max-31b.workers.dev", "https://app.purseragent.com"]);
  });
});

// 30 Nov: the bundle that is attested is the bundle that is deployed. The build (no secrets) bundles each Worker once
// with wrangler deploy --dry-run --outdir; the deploy uploads exactly those files with --no-bundle (checked locally that
// day with wrangler 4.169.1: for both Workers a --no-bundle dry run of the bundle sends the same script, byte for byte,
// with the same modules and the same total upload as the build).
describe("build once, deploy that bundle (scripts/deploy.ts --build-only, --prebuilt)", () => {
  const node = "/usr/bin/node";
  const [tryT, kit11] = TARGETS as [Target, Target];

  it("builds each Worker's bundle with wrangler's dry run into <dir>/<target>/worker, purser-try's assets beside it", () => {
    expect(buildSteps(tryT, "/b", node)).toEqual([
      { cmd: "npm", args: ["run", "cloud:pdfjs"] },
      { cmd: node, args: [WRANGLER, "deploy", "--dry-run", "--outdir", "/b/purser-try/worker", "-c", "cloud/wrangler.try.jsonc"] },
      { cmd: "copy", args: [], copy: { from: "cloud/public", to: "/b/purser-try/assets" } },
    ]);
    expect(buildSteps(kit11, "/b", node)).toEqual([
      { cmd: "npm", args: ["run", "relay:pages"] },
      { cmd: node, args: [WRANGLER, "deploy", "--dry-run", "--outdir", "/b/kit11/worker", "-c", "worker/wrangler.jsonc"] },
    ]);
  });

  it("deploys the bundle's script with --no-bundle and the commit stamp; kit11's relay token goes on stdin only", () => {
    const stamp = stampArgs(SHA, new Date("2026-11-30T10:00:00Z"));
    expect(deploySteps(tryT, "/b", stamp, undefined, node).slice(1)).toEqual([
      { cmd: node, args: [WRANGLER, "deploy", "/b/purser-try/worker/entry.js", "--no-bundle", "--assets", "/b/purser-try/assets", "-c", "cloud/wrangler.try.jsonc", ...stamp] },
    ]);
    const token = "r".repeat(64);
    const k = deploySteps(kit11, "/b", stamp, token, node);
    expect(k).toEqual([
      { cmd: node, args: [WRANGLER, "deploy", "/b/kit11/worker/index.js", "--no-bundle", "-c", "worker/wrangler.jsonc", ...stamp] },
      { cmd: node, args: [WRANGLER, "secret", "put", "RELAY_TOKEN", "-c", "worker/wrangler.jsonc"], input: token },
    ]);
    expect(JSON.stringify(k.map((s) => s.args))).not.toContain(token);
    expect(() => deploySteps(kit11, "/b", stamp, undefined, node)).toThrow(/relay token/);
    // Nothing in a deploy step builds: no dry run, no npm script.
    for (const s of [...deploySteps(tryT, "/b", stamp), ...deploySteps(kit11, "/b", stamp, token)]) {
      expect(s.args).not.toContain("--dry-run");
      expect(s.cmd).not.toBe("npm");
    }
  });

  it("refuses a bundle folder that lacks a target's script or assets, and reads its flags", () => {
    const have = new Set(["/b/purser-try/worker/entry.js", "/b/purser-try/assets", "/b/kit11/worker/index.js"]);
    expect(bundleProblems([tryT, kit11], "/b", (p) => have.has(p))).toEqual([]);
    expect(bundleProblems([tryT, kit11], "/b", () => false)).toEqual([
      "purser-try: no /b/purser-try/worker/entry.js", "purser-try: no assets folder /b/purser-try/assets", "kit11: no /b/kit11/worker/index.js",
    ]);
    expect(flagValue(["--only", "kit11", "--prebuilt", "/tmp/b"], "--prebuilt")).toBe("/tmp/b");
    expect(flagValue(["--build-only=/tmp/b"], "--build-only")).toBe("/tmp/b");
    expect(flagValue(["--only", "kit11"], "--prebuilt")).toBeUndefined();
    expect(() => flagValue(["--prebuilt", "--only"], "--prebuilt")).toThrow(/takes a folder/);
    expect(() => flagValue(["--prebuilt"], "--prebuilt")).toThrow(/takes a folder/);
  });

  it("deploy.yml: a build job without secrets, and deploy jobs that verify the attestation before deploying the bundle", () => {
    type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> };
    const wf = parseYaml(readFileSync(".github/workflows/deploy.yml", "utf8")) as {
      jobs: Record<string, { needs?: string | string[]; if?: string; environment?: { name: string }; permissions: Record<string, string>; steps: (Step & { if?: string })[] }>;
    };
    expect(Object.keys(wf.jobs)).toEqual(["build", "code-manifest", "purser-try", "kit11", "purser-cloud"]);
    // The build: no environment, no secret, no install scripts; it builds, attests every file and keeps the bundles.
    const build = wf.jobs.build!;
    expect(build.environment).toBeUndefined();
    expect(JSON.stringify(build)).not.toContain("secrets.");
    expect(build.permissions).toEqual({ contents: "read", "id-token": "write", attestations: "write" });
    const runs = build.steps.map((s) => s.run ?? "").join("\n");
    expect(runs).toContain('npm run deploy -- --build-only "$RUNNER_TEMP/bundle"');
    expect([...runs.matchAll(/npm ci[^\n]*/g)].map((m) => m[0])).toEqual(["npm ci --ignore-scripts --no-audit --no-fund", "npm ci --ignore-scripts --no-audit --no-fund"]);
    expect(build.steps.find((s) => s.uses?.startsWith("actions/attest@"))?.with?.["subject-checksums"]).toBe("${{ runner.temp }}/bundle.sha256");
    // 4 Dec (docs/security/code-transparency.md): the code manifests are signed and published by their own job, the only
    // one with the code transparency key and Purser's Rekor key; it builds nothing, and verifies the bundle first.
    const cm = wf.jobs["code-manifest"]!;
    expect(cm.needs).toBe("build");
    expect(cm.environment?.name).toBe("code-transparency");
    expect(cm.permissions).toEqual({ contents: "read", attestations: "read" });
    const cmNames = cm.steps.map((s) => s.name ?? s.uses ?? s.run ?? "");
    const cmVerify = cmNames.findIndex((n) => n.startsWith("Verify every file of the bundles"));
    const cmSign = cmNames.findIndex((n) => n.startsWith("Sign the code manifests"));
    expect(cmVerify).toBeGreaterThan(-1);
    expect(cmVerify).toBeLessThan(cmSign);
    expect(cm.steps[cmSign]!.run).toContain('npm run code-transparency -- publish --bundle "$RUNNER_TEMP/bundle" --out "$RUNNER_TEMP/code-manifests" --provenance "$PROVENANCE"');
    for (const [name, j] of Object.entries(wf.jobs)) {
      const keyed = j.steps.filter((s) => /secrets\.PURSER_(CODE_)?TRANSPARENCY_KEY/.test(JSON.stringify(s))).map((s) => s.name);
      expect({ name, keyed }).toEqual({ name, keyed: name === "code-manifest" ? [cmNames[cmSign]] : [] });
    }
    expect(runs).not.toContain("--prebuilt");
    expect((wf.jobs.build as unknown as { outputs: Record<string, string> }).outputs).toEqual({ provenance: "${{ steps.provenance.outputs.digest }}", code_transparency: "${{ steps.code-transparency.outputs.mode }}" });
    // Staged rollout (4 Dec, docs/security/code-transparency.md): the mode is read from the repository (the committed
    // public key file), never from a secret or an input; code-manifest runs only when enforced; a deploy job runs after
    // it succeeded, or, staged only, when it was skipped; the manifests are downloaded only when enforced.
    const mode = build.steps.find((s) => s.name === "Code transparency, enforced or staged")!;
    expect(mode.run).toContain("if [ -f docs/transparency/code/purser-code-transparency.pub.json ]; then");
    expect(mode.run).toContain("::warning title=Code transparency staged::");
    expect(cm.if).toBe("github.ref == 'refs/heads/main' && needs.build.outputs.code_transparency == 'enforced'");
    const ran = "needs.code-manifest.result == 'success' || (needs.code-manifest.result == 'skipped' && needs.build.outputs.code_transparency == 'staged')";
    expect(wf.jobs["purser-try"]!.if).toContain(ran);
    expect(wf.jobs.kit11!.if).toContain(ran);
    expect(wf.jobs.kit11!.if).toContain("needs.purser-try.result == 'success'");
    expect(wf.jobs["purser-cloud"]!.if).toContain(ran);
    expect(wf.jobs["purser-cloud"]!.if).toContain("needs.kit11.result == 'success'");
    for (const job of ["purser-try", "kit11", "purser-cloud"]) {
      expect(wf.jobs[job]!.if).toMatch(/^\$\{\{ !cancelled\(\) && github\.ref == 'refs\/heads\/main' && needs\.build\.result == 'success' && /);
      expect(wf.jobs[job]!.steps.find((s) => s.with?.name === "code-manifests")?.if).toBe("needs.build.outputs.code_transparency == 'enforced'");
    }
    for (const [job, deps] of [["purser-try", ["build", "code-manifest"]], ["kit11", ["build", "code-manifest", "purser-try"]], ["purser-cloud", ["build", "code-manifest", "kit11"]]] as const) {
      const j = wf.jobs[job]!;
      expect(j.needs).toEqual(deps);
      expect(j.environment?.name).toBe(job);
      expect(j.permissions).toEqual({ contents: "read", deployments: "write", attestations: "read" });
      const names = j.steps.map((s) => s.name ?? s.uses ?? s.run ?? "");
      const verify = names.findIndex((n) => n.startsWith("Verify every file of the bundle"));
      const deploy = names.findIndex((n) => n.startsWith(`Deploy ${job}`));
      expect(verify).toBeGreaterThan(-1);
      expect(deploy).toBe(names.length - 1);
      expect(verify).toBeLessThan(deploy);
      expect(j.steps[verify]!.run).toContain('gh attestation verify "$f" -R "$REPO" --signer-workflow "$REPO/.github/workflows/deploy.yml" --source-digest "$SHA" --source-ref refs/heads/main --deny-self-hosted-runners');
      expect(j.steps[verify]!.run).toContain(`find "$RUNNER_TEMP/bundle/${job}" -type f -print0`);
      expect(j.steps[deploy]!.run).toBe(`npm run deploy -- --only ${job} --prebuilt "$RUNNER_TEMP/bundle" --manifests "$RUNNER_TEMP/code-manifests"`);
      expect(j.steps[verify]!.run).toContain('gh attestation verify "$RUNNER_TEMP/bundle/build-report.json"');
      // The Cloudflare token reaches the deploy step only; every install runs without install scripts.
      expect(j.steps.filter((s) => JSON.stringify(s).includes("secrets.CLOUDFLARE_API_TOKEN")).map((s) => s.name)).toEqual([names[deploy]]);
      for (const s of j.steps) if (s.run?.includes("npm ci")) expect(s.run).toBe("npm ci --ignore-scripts --no-audit --no-fund");
    }
  });
});
