// P10-005: the live Workers held to their wrangler configs (src/ops/cloudDrift.ts, npm run cloud:drift). Against a fake
// Cloudflare API: the repository's own configs read back live are no drift; a binding, a variable, a compatibility
// flag, a cron trigger or observability changed in the dashboard is named; secrets are compared by name only, and only
// with an expected list; the token goes in the Authorization header to api.cloudflare.com only and is never in a
// message. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { checkCloudDrift, deployedScriptDrift, driftOf, expectationOf, parseJsonc, type WorkerExpectation } from "../src/ops/cloudDrift.js";

const TOKEN = "test-only-token-not-a-secret";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const configs = ["cloud/wrangler.try.jsonc", "worker/wrangler.jsonc"].map((f) => parseJsonc(readFileSync(f, "utf8")) as Record<string, unknown>);

/** What Cloudflare would answer for a Worker deployed exactly from `e` (plus the deploy's stamp). */
function liveOf(e: WorkerExpectation) {
  const bindings = e.bindings.map((b) => { const [type, name] = b.split(":") as [string, string]; return { type, name, ...(type === "plain_text" ? { text: e.vars[name] ?? "stamp" } : {}) }; });
  return { settings: { bindings, compatibility_date: e.compatibility_date, compatibility_flags: e.compatibility_flags, observability: { enabled: e.observability } }, schedules: e.crons.map((cron) => ({ cron })) };
}

function fakeCloudflare(live: Map<string, ReturnType<typeof liveOf>>, seen: { url: string; auth: string | null }[]) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const m = /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[0-9a-f]{32}\/workers\/scripts\/([^/]+)\/(settings|schedules)$/.exec(url);
    const w = m ? live.get(decodeURIComponent(m[1]!)) : undefined;
    if (!m || !w) return new Response(JSON.stringify({ success: false, errors: [{ code: 10007 }] }), { status: 404 });
    return new Response(JSON.stringify({ success: true, result: m[2] === "settings" ? w.settings : { schedules: w.schedules } }));
  };
}

describe("live Worker configuration drift (P10-005)", () => {
  it("reads both wrangler configs: names, dates, bindings, crons", () => {
    const [tryW, kit] = configs.map((c) => expectationOf(c));
    expect(tryW).toMatchObject({ name: "purser-try", compatibility_flags: ["nodejs_compat"], crons: ["17 * * * *"], observability: true, secrets: null });
    expect(tryW!.bindings).toEqual(expect.arrayContaining(["durable_object_namespace:ENGINE", "assets:ASSETS", "ratelimit:EDGE_LIMIT", "plain_text:GIT_SHA"]));
    expect(kit).toMatchObject({ name: "kit11", crons: ["*/5 * * * *", "41 * * * *"] });
  });

  it("the repository's configs read back live are no drift; the token is sent as a bearer to Cloudflare only", async () => {
    const workers = configs.map((c) => expectationOf(c));
    const seen: { url: string; auth: string | null }[] = [];
    const drift = await checkCloudDrift({ token: TOKEN, account: ACCOUNT, workers, fetch: fakeCloudflare(new Map(workers.map((w) => [w.name, liveOf(w)])), seen) });
    expect(drift).toEqual([]);
    expect(seen).toHaveLength(4);
    for (const s of seen) { expect(s.url.startsWith("https://api.cloudflare.com/client/v4/accounts/")).toBe(true); expect(s.auth).toBe(`Bearer ${TOKEN}`); }
  });

  it("names each change made outside the repository", () => {
    const e = expectationOf(configs[0]!);
    const live = liveOf(e);
    const changed = {
      ...live.settings,
      compatibility_flags: ["nodejs_compat", "allow_eval_during_startup"],
      bindings: [...live.settings.bindings.filter((b) => b.name !== "EDGE_LIMIT").map((b) => (b.name === "ENGINE_MODE" ? { ...b, text: "live_money" } : b)), { type: "service", name: "BACKDOOR" }],
      observability: { enabled: false },
    };
    const d = driftOf(e, changed, [{ cron: "* * * * *" }]);
    expect(d).toEqual(expect.arrayContaining([
      expect.stringMatching(/compatibility flags are \[allow_eval_during_startup, nodejs_compat\]/),
      "purser-try: binding service:BACKDOOR is live but not in the repository",
      "purser-try: binding ratelimit:EDGE_LIMIT is in the repository but not live",
      "purser-try: cron triggers are [* * * * *], the config says [17 * * * *]",
      "purser-try: observability is off, the config says on",
    ]));
    if ("ENGINE_MODE" in e.vars) expect(d).toContain("purser-try: variable ENGINE_MODE differs from the config");
    // A variable's value is never printed.
    expect(d.join("\n")).not.toContain("live_money");
  });

  it("secrets by name only, and only with an expected list", () => {
    const plain = expectationOf(configs[1]!);
    const live = liveOf(plain);
    const withSecret = { ...live.settings, bindings: [...live.settings.bindings, { type: "secret_text", name: "RELAY_TOKEN" }, { type: "secret_text", name: "STOLEN_KEY" }] };
    expect(driftOf(plain, withSecret, live.schedules)).toEqual([]);
    const listed = expectationOf(configs[1]!, ["RELAY_TOKEN"]);
    expect(driftOf(listed, withSecret, live.schedules)).toEqual(["kit11: binding secret_text:STOLEN_KEY is live but not in the repository"]);
  });

  it("refuses a bad account id, and fails (never passes) when Cloudflare refuses, without the token in the error", async () => {
    await expect(checkCloudDrift({ token: TOKEN, account: "nope", workers: [] })).rejects.toThrow(/account id/);
    const e = expectationOf(configs[0]!);
    const err = await checkCloudDrift({ token: TOKEN, account: ACCOUNT, workers: [e], fetch: fakeCloudflare(new Map(), []) }).catch((x: Error) => x.message);
    expect(err).toMatch(/answered 404 \(code 10007\)/);
    expect(err).not.toContain(TOKEN);
    expect(err).not.toContain(ACCOUNT);
  });

  it("parses JSON with comments and trailing commas, strings with slashes kept", () => {
    expect(parseJsonc('{ // a\n "a": "http://x/*y*/", /* b */ "b": [1, 2,], }')).toEqual({ a: "http://x/*y*/", b: [1, 2] });
  });
});

describe("the live script held to the built bundle (P10-020)", () => {
  const h = (s: string) => createHash("sha384").update(s).digest("base64");
  const bundle = [{ path: "worker/entry.js", sha384: h("export default {}") }, { path: "worker/chunk-a.js", sha384: h("export const a = 1") }, { path: "assets/index.html", sha384: h("<html>") }];
  const serve = (parts: Record<string, string>) => async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries(parts)) form.append(k, new Blob([v], { type: "application/javascript+module" }), k);
    return new Response(form);
  };
  it("the modules as built: no drift", async () => {
    expect(await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "purser-try", entry: "entry.js", bundle, fetch: serve({ "entry.js": "export default {}", "chunk-a.js": "export const a = 1" }) })).toEqual([]);
  });
  it("the refusal: a changed module, an extra one, a missing one", async () => {
    const d = await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "purser-try", entry: "entry.js", bundle, fetch: serve({ "entry.js": "export default { evil: 1 }", "extra.js": "x" }) });
    expect(d).toEqual(["purser-try: module entry.js live is not the built and attested one", "purser-try: module extra.js is live but not in the built bundle", "purser-try: module chunk-a.js of the built bundle is not live"]);
  });
  it("a single-module answer is the entry; an unreadable one fails", async () => {
    const one = [{ path: "worker/index.js", sha384: h("x") }];
    expect(await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "kit11", entry: "index.js", bundle: one, fetch: async () => new Response("x") })).toEqual([]);
    await expect(deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "kit11", entry: "index.js", bundle: one, fetch: async () => new Response("no", { status: 403 }) })).rejects.toThrow(/403/);
  });
});
