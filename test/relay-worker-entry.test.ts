// The relay Worker's entry point (worker/src/index.ts), with Cloudflare's runtime and the built pages stood in for: every
// outside path goes to its own Durable Object instance (the relay's queue, /try/sign's worlds, the x402 desk, the
// mandate inspector, Try Purser, the Airwallex badge) and to no other; the internal paths (the Airwallex read gateway,
// the try-sign spend) are not reachable from outside; /status shows the hourly checks or says they could not be read;
// the named entrypoints reach only their own instance; and inside one instance, each desk is made from that
// instance's own key, or none.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tryRedirect } from "../src/lib/tryRedirect.js";
import { sqlOver } from "../src/relay/local.js";
import { viewKey } from "../src/relay/config.js";
// The Worker's last step adds it to a page whose policy does not say it (src/ui/trustedTypes.ts).
import { TT_NONE_CSP } from "../src/ui/trustedTypes.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));

// worker/src/index.ts is type-checked with the Worker's own types (worker/tsconfig.json, Cloudflare's workers types),
// which the root program does not carry; so it is loaded by a path the root type check does not follow, typed here
// with what the tests call.
type Ctor<T> = new (ctx: unknown, env: unknown) => T;
interface Entry {
  default: { fetch(req: Request, env: never): Promise<Response>; scheduled(controller: never, env: never, ctx: never): Promise<void> };
  RelayObject: Ctor<{ fetch(req: Request): Promise<Response>; awxFxQuote(a: unknown): Promise<unknown>; awxPayoutCreate(a: unknown): Promise<unknown>; awxPayoutSimulate(a: unknown): Promise<unknown> }>;
  AwxRead: Ctor<{ read(view: string): Promise<unknown>; events(): Promise<unknown> }>;
  AwxFx: Ctor<{ quote(a: unknown): Promise<unknown>; payout(a: unknown): Promise<unknown>; payoutSimulate(a: unknown): Promise<unknown> }>;
  AwxGateway: Ctor<{ call(r: unknown): Promise<unknown> }>;
  AwxCards: Ctor<{ ask(a: unknown): Promise<unknown> }>;
  LIVE_AGENTS_PATH: string;
}
const ENTRY = "../worker/src/index.js";
const { default: worker, RelayObject, AwxRead, AwxFx, AwxGateway, AwxCards, LIVE_AGENTS_PATH } = (await import(/* @vite-ignore */ ENTRY)) as Entry;
// The pages the build bakes in (npm run relay:pages; without a build, an empty set: vitest.config.ts). Each test sets
// only what the routes it checks read.
const PAGES_GEN = "../worker/src/pages.gen.js";
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };
const { AWX_READ_PATH } = await import("../worker/src/awxRead.js");
const { AGENT_CARDS_PATH } = await import("../worker/src/agentCardsLive.js");
const { AWX_EVENTS_PATH } = await import("../worker/src/awxEvents.js");
const { X402_PATH } = await import("../worker/src/x402.js");
const { METAL_INSPECTOR_PATH } = await import("../worker/src/metalInspector.js");
const { AWX_BOOKS_JSON_PATH, AWX_BOOKS_SVG_PATH } = await import("../worker/src/awxBooks.js");

// The site's public host: on a workers.dev host the public pages and the pilot form's steps answer elsewhere
// (worker/src/canonicalHost.ts, test/canonical-host.test.ts).
const BASE = "https://purseragent.com";
type Call = { instance: string; path: string; method?: string };

/** The RELAY namespace: an instance per name; each records what reaches it and answers with its own name. */
function namespace(over: { statusSummary?: () => Promise<unknown>; fetch?: (instance: string, req: Request | string) => Promise<Response> } = {}) {
  const calls: Call[] = [];
  const rpc: { instance: string; method: string; arg?: unknown }[] = [];
  const stub = (instance: string) => ({
    fetch: async (req: Request | string) => {
      const url = typeof req === "string" ? req : req.url;
      calls.push({ instance, path: new URL(url).pathname + new URL(url).search, ...(typeof req === "string" ? {} : { method: req.method }) });
      return over.fetch ? over.fetch(instance, req) : Response.json({ instance });
    },
    statusSummary: over.statusSummary ?? (async () => { rpc.push({ instance, method: "statusSummary" }); return { checks: [], at: "2026-11-19T10:00:00.000Z" }; }),
    statusRun: async () => { rpc.push({ instance, method: "statusRun" }); return { checks: 3, passed: 3 }; },
    pilotPrune: async () => { rpc.push({ instance, method: "pilotPrune" }); return { requests: 0 }; },
    awxFxQuote: async (a: unknown) => { rpc.push({ instance, method: "awxFxQuote", arg: a }); return { status: "unavailable", reason: "test" }; },
    awxPayoutCreate: async (a: unknown) => { rpc.push({ instance, method: "awxPayoutCreate", arg: a }); return { status: "off" }; },
    awxPayoutSimulate: async (a: unknown) => { rpc.push({ instance, method: "awxPayoutSimulate", arg: a }); return { status: "off" }; },
  });
  return { calls, rpc, RELAY: { idFromName: (n: string) => n, get: (id: string) => stub(id) } };
}

const env = (ns = namespace(), over: Record<string, unknown> = {}) => ({ RELAY: ns.RELAY, RELAY_TOKEN: "t".repeat(64), ...over }) as never;
const go = (path: string, init: RequestInit = {}) => new Request(`${BASE}${path}`, init);

beforeEach(() => {
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, { dashboard: "<p>dashboard</p>", notFound: "<p>no such page</p>", csp: { dashboard: "default-src 'none'", notFound: "default-src 'none'" } });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("the Worker routes each outside path to its own instance", () => {
  it("sends the relay's paths to the relay instance, and nothing else there", async () => {
    const ns = namespace();
    for (const p of ["/api/state", "/api/approve", "/hooks/airwallex", AWX_EVENTS_PATH, "/health", "/health/live"]) {
      const res = await worker.fetch(go(p, { method: p === "/api/approve" || p === "/hooks/airwallex" ? "POST" : "GET" }), env(ns));
      // /health's build is the Worker's own (worker/src/healthBuild.ts); this env has none, so both are null.
      expect(await res.json()).toEqual(p.startsWith("/health") ? { instance: "relay", build: { sha: null, built_at: null } } : { instance: "relay" });
    }
    expect(ns.calls.map((c) => c.instance)).toEqual(Array(6).fill("relay"));
    expect(ns.calls.map((c) => c.path)).toEqual(["/api/state", "/api/approve", "/hooks/airwallex", AWX_EVENTS_PATH, "/health", "/health/live"]);
  });

  it("keeps x402, the mandate inspector, Try Purser and the Airwallex badge each in its own instance", async () => {
    const ns = namespace();
    const where = async (p: string) => ((await (await worker.fetch(go(p), env(ns))).json()) as { instance: string }).instance;
    expect(await where(X402_PATH)).toBe("x402");
    // /api is the same x402 desk (worker/src/x402.ts), where an agent-readiness scan looks; /api/... stays the relay's.
    expect(await where("/api")).toBe("x402");
    expect(await where(METAL_INSPECTOR_PATH)).toBe("metal-inspector");
    expect(await where("/api/try")).toBe("try");
    expect(await where(AWX_BOOKS_JSON_PATH)).toBe("awx-books");
    expect(await where(AWX_BOOKS_SVG_PATH)).toBe("awx-books");
  });

  it("answers /openapi.json and /.well-known/x402 itself, with no instance called (worker/src/agentCommerce.ts)", async () => {
    const ns = namespace();
    for (const p of ["/openapi.json", "/.well-known/x402"]) {
      const res = await worker.fetch(go(p), env(ns));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    }
    expect(ns.calls).toEqual([]);
  });

  it("sends /try/sign's paths to its own instance only when the feature is built in; otherwise each is a 404 the relay never sees", async () => {
    const off = namespace();
    const res = await worker.fetch(go("/api/try-sign/world", { method: "POST" }), env(off));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
    expect(off.calls).toEqual([]);

    PAGES.trySign = "<p>sign</p>";
    const on = namespace();
    expect(await (await worker.fetch(go("/api/try-sign/world", { method: "POST" }), env(on))).json()).toEqual({ instance: "try-sign" });
    expect(on.calls).toEqual([{ instance: "try-sign", path: "/api/try-sign/world", method: "POST" }]);
  });

  it("does not let an outside request reach the Airwallex read gateway or the try-sign spend: a 404, no instance", async () => {
    const ns = namespace();
    for (const p of [AWX_READ_PATH, `${AWX_READ_PATH}?view=financial`, LIVE_AGENTS_PATH, "/nowhere"]) {
      const res = await worker.fetch(go(p), env(ns));
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("<p>no such page</p>");
    }
    expect(ns.calls).toEqual([]);
  });

  it("sends plain http to https first, before any instance is reached (v1.7.0); never a local host", async () => {
    const ns = namespace();
    for (const [p, method, code] of [["/", "GET", 301], ["/api/approve", "POST", 308], ["/health", "HEAD", 301]] as const) {
      const res = await worker.fetch(new Request(`http://purseragent.com${p}?q=1`, { method, headers: { "x-forwarded-proto": "http" } }), env(ns));
      expect({ p, status: res.status, location: res.headers.get("location") }).toEqual({ p, status: code, location: `${BASE}${p}?q=1` });
    }
    expect(ns.calls).toEqual([]);
    expect((await worker.fetch(new Request("http://localhost:8787/api/try"), env(ns))).status).not.toBe(301);
  });

  it("answers a plain 404 when the bundle has no not-found page", async () => {
    delete PAGES.notFound;
    const res = await worker.fetch(go("/nowhere"), env());
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("redirects /go without touching any instance, and serves the pages from the bundle", async () => {
    const ns = namespace();
    const res = await worker.fetch(go("/go"), env(ns, { TRY_GO_URL: "https://try.example.com/start" }));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://try.example.com/start");
    const page = await worker.fetch(go("/?dashboard"), env(ns));
    expect(await page.text()).toBe("<p>dashboard</p>");
    expect(page.headers.get("content-security-policy")).toBe(`default-src 'none'; ${TT_NONE_CSP}`);
    expect(ns.calls).toEqual([]);
  });

  it("hands the full demo and its API to purser-try when the binding is there, as the request came; /try itself goes to the demo on Home", async () => {
    const seen: string[] = [];
    const TRY_ENGINE = { fetch: async (r: Request) => { seen.push(`${r.method} ${new URL(r.url).pathname}`); return new Response("engine"); } };
    const ns = namespace();
    // 21 Dec 2026: the live demo is Home's first screen; /try goes there and never reaches the engine.
    const old = await worker.fetch(go("/try?tour=1"), env(ns, { TRY_ENGINE }));
    expect([old.status, old.headers.get("location")]).toEqual([302, tryRedirect("?tour=1")]);
    expect(await (await worker.fetch(go("/try/full"), env(ns, { TRY_ENGINE }))).text()).toBe("engine");
    expect(await (await worker.fetch(go("/v1/try/start", { method: "POST" }), env(ns, { TRY_ENGINE }))).text()).toBe("engine");
    expect(seen).toEqual(["GET /try/full", "POST /v1/try/start"]);
    // Without the binding there is no engine: not found.
    expect((await worker.fetch(go("/v1/try/start", { method: "POST" }), env(ns))).status).toBe(404);
    expect(ns.calls).toEqual([]);
  });
});

describe("the agents' cards at the Airwallex sandbox", () => {
  it("are read in the Worker itself, never through an instance; without a key, no call to Airwallex, and the answer is not cached", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ns = namespace();
    const res = await worker.fetch(go(AGENT_CARDS_PATH), env(ns));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = JSON.stringify(await res.json());
    expect(body).not.toMatch(/"card_number"|"cvc"/);
    expect(ns.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    // A POST to the same path is not the read: it goes to the relay like any other /api/ path.
    expect(await (await worker.fetch(go(AGENT_CARDS_PATH, { method: "POST" }), env(ns))).json()).toEqual({ instance: "relay" });
  });

  it("AwxCards refuses an ask off the card allow-list without a call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const cards = new AwxCards({}, env());
    const answer = (await cards.ask({ op: "steal" } as never)) as { ok?: boolean };
    expect(answer.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("/status and /status.json", () => {
  it("serve the hourly checks from the status instance", async () => {
    const ns = namespace();
    const res = await worker.fetch(go("/status.json"), env(ns));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await res.json()).toEqual({ checks: [], at: "2026-11-19T10:00:00.000Z" });
    expect(ns.rpc).toEqual([{ instance: "status", method: "statusSummary" }]);
  });

  it("say the checks could not be read, with a 503, when the status instance fails", async () => {
    const ns = namespace({ statusSummary: async () => { throw new Error("object gone"); } });
    const res = await worker.fetch(go("/status.json"), env(ns));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "the hourly checks could not be read just now" });
  });

  it("only answer GET and HEAD, and /status needs its page in the bundle", async () => {
    const ns = namespace();
    // A POST to /status.json is no status request: it falls through to the pages and is not found.
    expect((await worker.fetch(go("/status.json", { method: "POST" }), env(ns))).status).toBe(404);
    // No status page built in: /status is not found, after the instance was asked.
    expect((await worker.fetch(go("/status"), env(ns))).status).toBe(404);
    expect(ns.rpc.map((r) => r.method)).toEqual(["statusSummary"]);
  });

  // 30 Nov (the owner): the same hour also deletes pilot requests past their 12 months, in the "pilot" instance.
  it("the hourly cron runs one round of the checks in the status instance, and the pilot requests' deletion, and waits for both", async () => {
    const ns = namespace();
    const waited: Promise<unknown>[] = [];
    await worker.scheduled({} as never, env(ns), { waitUntil: (p: Promise<unknown>) => waited.push(p), passThroughOnException: () => {} } as never);
    expect(waited).toHaveLength(2);
    expect(await Promise.all(waited)).toEqual([undefined, undefined]);
    expect(ns.rpc).toEqual([{ instance: "status", method: "statusRun" }, { instance: "pilot", method: "pilotPrune" }]);
  });

  // 30 Nov (the owner): /business's pilot requests go to their own instance, never the relay's; the owner's read too.
  it("routes the pilot request and the owner's read of them to the pilot instance", async () => {
    const ns = namespace();
    for (const [path, method] of [["/api/pilot-request", "POST"], ["/api/pilot-requests", "GET"]] as const) {
      const r = await worker.fetch(go(path, { method, ...(method === "POST" ? { body: "{}" } : {}) }), env(ns));
      expect(await r.json()).toEqual({ instance: "pilot" });
    }
    expect(ns.calls.map((c) => [c.instance, c.path])).toEqual([["pilot", "/api/pilot-request"], ["pilot", "/api/pilot-requests"]]);
  });

  // 30 Nov (the owner): the footer's slot shows the commit this Worker runs (GIT_SHA), and nothing without it.
  it("fills each page's commit slot from GIT_SHA, and leaves it empty without one", async () => {
    Object.assign(PAGES, { home: "<footer><!--purser:commit--></footer>", csp: { ...(PAGES.csp as object), home: "default-src 'none'" } });
    const stamped = await (await worker.fetch(go("/home"), env(namespace(), { GIT_SHA: "0123456789ab" }))).text();
    expect(stamped).toBe('<footer><a class="fcommit" href="https://github.com/agamemnon-coder/x402-business-agents/commit/0123456789ab" target="_blank" rel="noopener">Running commit <code>0123456789ab</code></a></footer>');
    expect(await (await worker.fetch(go("/home"), env(namespace()))).text()).toBe("<footer><!--purser:commit--></footer>");
    expect(await (await worker.fetch(go("/home"), env(namespace(), { GIT_SHA: "<b>x</b>" }))).text()).toBe("<footer><!--purser:commit--></footer>");
  });

  // 20 Dec 2026 (the owner): Cloudflare Web Analytics from WEB_ANALYTICS_TOKEN (worker/src/webAnalytics.ts, test/web-analytics.test.ts).
  it("adds the Web Analytics beacon to a public page only with a well-formed WEB_ANALYTICS_TOKEN, /status included, and never to Home, where a person signs", async () => {
    const token = "ab".repeat(16); // a fake, low-entropy token built at run time, so no secret scanner reads it as a key
    Object.assign(PAGES, { home: "<body><p>home</p></body>", docs: "<body><p>docs</p></body>", status: "<body><p>status</p></body>", csp: { ...(PAGES.csp as object), home: "default-src 'none'; connect-src 'none'", docs: "default-src 'none'; connect-src 'none'", status: "default-src 'none'; connect-src 'self'" } });
    const on = await worker.fetch(go("/docs"), env(namespace(), { WEB_ANALYTICS_TOKEN: token }));
    expect(await on.text()).toBe(`<body><p>docs</p><script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${token}"}'></script></body>`);
    expect(on.headers.get("content-security-policy")).toBe(`default-src 'none'; script-src https://static.cloudflareinsights.com; connect-src https://cloudflareinsights.com; ${TT_NONE_CSP}`);
    const status = await worker.fetch(go("/status"), env(namespace(), { WEB_ANALYTICS_TOKEN: token }));
    expect(await status.text()).toContain("beacon.min.js");
    expect(status.headers.get("content-security-policy")).toBe(`default-src 'none'; script-src https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com; ${TT_NONE_CSP}`);
    for (const over of [{}, { WEB_ANALYTICS_TOKEN: "" }, { WEB_ANALYTICS_TOKEN: `${token.slice(0, 30)}'>` }]) {
      const off = await worker.fetch(go("/docs"), env(namespace(), over));
      expect(await off.text()).toBe("<body><p>docs</p></body>");
      expect(off.headers.get("content-security-policy")).toBe(`default-src 'none'; connect-src 'none'; ${TT_NONE_CSP}`);
    }
    // 21 Dec 2026: Home holds the signing demo, so no script of another host, token or not.
    for (const p of ["/", "/home"]) {
      const h = await worker.fetch(go(p), env(namespace(), { WEB_ANALYTICS_TOKEN: token }));
      expect(await h.text(), p).toBe("<body><p>home</p></body>");
      expect(h.headers.get("content-security-policy"), p).toBe(`default-src 'none'; connect-src 'none'; ${TT_NONE_CSP}`);
    }
    // The CFO's dashboard (/ with a query) and the 404 are never counted.
    for (const p of ["/?dashboard", "/no-such-page"]) expect(await (await worker.fetch(go(p), env(namespace(), { WEB_ANALYTICS_TOKEN: token }))).text(), p).not.toContain("cloudflareinsights");
  });
});

describe("the named entrypoints reach their own instance only", () => {
  it("AwxRead refuses a view it does not know before any call, and reads a known one from the awx-read instance", async () => {
    const ns = namespace({ fetch: async (instance) => Response.json(instance === "awx-read" ? { view: "balances", rows: [] } : { error: "no answer" }, { status: instance === "relay" ? 500 : 200 }) });
    const read = new AwxRead({}, env(ns));
    expect(await read.read("everything")).toEqual({ error: "no such view" });
    expect(ns.calls).toEqual([]);
    expect(await read.read("balances")).toEqual({ view: "balances", rows: [] });
    expect(ns.calls).toEqual([{ instance: "awx-read", path: `${AWX_READ_PATH}?view=balances` }]);
    // The events feed is the relay's; a failed answer is "no answer", not the body.
    expect(await read.events()).toEqual({ error: "no answer" });
    expect(ns.calls[1]).toEqual({ instance: "relay", path: AWX_EVENTS_PATH });
  });

  it("AwxFx asks the awx-fx instance for a quote and the awx-payout instance for a payout or its simulation", async () => {
    const ns = namespace();
    const fx = new AwxFx({}, env(ns));
    await fx.quote({ company: "c1" } as never);
    await fx.payout({ company: "c1" } as never);
    await fx.payoutSimulate({ company: "c1", terms_sha256: "a".repeat(64) });
    expect(ns.rpc.map((r) => `${r.instance}.${r.method}`)).toEqual(["awx-fx.awxFxQuote", "awx-payout.awxPayoutCreate", "awx-payout.awxPayoutSimulate"]);
  });

  it("AwxGateway refuses a call off its allow-list before any request", async () => {
    const gw = new AwxGateway({}, env());
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await gw.call({ method: "DELETE", path: "/api/v1/everything" } as never)).toEqual({ ok: false, status: 400, code: "gateway_refused", trace_id: null, refused: "not a call" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("inside one instance, the desk for the path", () => {
  const object = (over: Record<string, unknown> = {}, ns = namespace()) => {
    const ctx = { storage: { sql: sqlOver(new Database(":memory:")) } };
    return { ns, obj: new RelayObject(ctx, env(ns, over)) };
  };

  it("the relay instance answers the relay's own paths, and its /health asks the try-sign instance for the live agents' spend", async () => {
    const ns = namespace({ fetch: async (instance) => (instance === "try-sign" ? Response.json({ usd: 0.12, budget_usd: 5 }) : new Response("", { status: 500 })) });
    const { obj } = object({}, ns);
    const health = (await (await obj.fetch(go("/health"))).json()) as { status: string; runner: string; live_agents_today: unknown };
    // RUNNER_EXPECTED unset (the default since the demo runner retired, 14 Nov 2026): the runner is retired, no alarm.
    expect(health.status).toBe("ok");
    expect(health.runner).toBe("retired");
    expect(health.live_agents_today).toEqual({ usd: 0.12, budget_usd: 5 });
    expect(ns.calls).toEqual([{ instance: "try-sign", path: LIVE_AGENTS_PATH }]);
    expect((await obj.fetch(go("/health/live"))).status).toBe(200);
    // A runner sync without the token is refused by the relay's own desk.
    const sync = await obj.fetch(go("/api/runner/sync", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(sync.status).toBe(401);
  });

  it("RUNNER_EXPECTED=on (or LIVE_RUN=on) expects a runner again: /health between runs, /health/live the runner's alarm", async () => {
    const live = (over: Record<string, unknown>) => object(over, namespace({ fetch: async () => new Response("", { status: 500 }) })).obj;
    const expected = live({ RUNNER_EXPECTED: "on" });
    expect(await (await expected.fetch(go("/health"))).json()).toMatchObject({ status: "recorded_demo", runner: "off" });
    expect(await (await expected.fetch(go("/health/live"))).json()).toMatchObject({ status: "alert", runner: "unknown" });
    expect((await expected.fetch(go("/health/live"))).status).toBe(503);
    const declared = live({ LIVE_RUN: "on" });
    expect((await declared.fetch(go("/health"))).status).toBe(503);
    // Any other value is off.
    expect((await live({ RUNNER_EXPECTED: "yes" }).fetch(go("/health/live"))).status).toBe(200);
  });

  it("/health shows no live agents' spend when the try-sign instance does not answer", async () => {
    const { obj } = object({}, namespace({ fetch: async () => new Response("", { status: 500 }) }));
    const health = (await (await obj.fetch(go("/health"))).json()) as { live_agents_today?: unknown };
    expect(health.live_agents_today ?? null).toBeNull();
  });

  it("the try-sign instance answers its spend today, and Try Purser's desk answers /api/try", async () => {
    const { obj } = object();
    expect(await (await obj.fetch(go(LIVE_AGENTS_PATH))).json()).toEqual({ usd: 0, budget_usd: 5, month_usd: 0, month_budget_usd: 40 });
    const tried = await obj.fetch(go("/api/try", { method: "POST", body: "not json", headers: { "content-type": "application/json" } }));
    expect(tried.status).toBe(400);
    expect(await tried.json()).toEqual({ error: 'send {"text": "..."}' });
  });

  it("without a key, the Airwallex read desk, the FX quote and the payout make no call and say why", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { obj } = object();
    const read = (await (await obj.fetch(go(`${AWX_READ_PATH}?view=balances`))).json()) as Record<string, unknown>;
    expect(read).toMatchObject({ view: "balances", source: "unavailable", code: "no_key", reason: "this deployment holds no Airwallex sandbox key" });
    const ask = { company: "c1", buyCurrency: "EUR", sellCurrency: "USD", buyAmount: "100.00" };
    expect(await obj.awxFxQuote(ask)).toEqual({ ok: false, reason: "no_key" });
    expect(await obj.awxFxQuote({ ...ask, buyAmount: "lots" })).toEqual({ ok: false, reason: "bad_request" });
    const pay = { company: "c1", terms_sha256: "a".repeat(64), amount: "10.00", currency: "EUR", reference: "INV-1" };
    expect(await obj.awxPayoutCreate(pay)).toEqual({ ok: false, reason: "no_key" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the FX quote's and the payout's switches stop them before the key is looked at", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const keys = { AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "key" };
    const ask = { company: "c1", buyCurrency: "EUR", sellCurrency: "USD", buyAmount: "100.00" };
    expect(await object({ ...keys, AWX_FX: " OFF " }).obj.awxFxQuote(ask)).toEqual({ ok: false, reason: "switched_off" });
    const pay = { company: "c1", terms_sha256: "a".repeat(64), amount: "10.00", currency: "EUR", reference: "INV-1" };
    // The payout's own key wins over the Worker's sandbox key; the switch stops either.
    expect(await object({ ...keys, AIRWALLEX_PAYOUT_CLIENT_ID: "pid", AIRWALLEX_PAYOUT_API_KEY: "pkey", AWX_PAYOUT: "Off" }).obj.awxPayoutCreate(pay)).toEqual({ ok: false, reason: "switched_off" });
    expect(await object({ ...keys, AWX_PAYOUT: "off" }).obj.awxPayoutSimulate({ company: "c1", terms_sha256: "a".repeat(64) })).toMatchObject({ ok: false, reason: "switched_off" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the x402 desk and the mandate inspector each answer their own path; without a recorded read the inspector is a 503", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { obj } = object({ METAL_INSPECTOR: "off", METAL_RPC_URL: "https://rpc.example/key" });
    const x402 = await obj.fetch(go(X402_PATH));
    expect(x402.status).toBe(402);
    const insp = await obj.fetch(go(METAL_INSPECTOR_PATH));
    expect(insp.status).toBe(503);
    expect(await insp.json()).toEqual({ error: "this bundle carries no recorded read" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("inside one instance, the desks made with keys and switches on", () => {
  type Obj = InstanceType<Entry["RelayObject"]> & { statusRun(): Promise<{ checks: number; passed: number }>; statusSummary(): Promise<unknown> };
  const object = (over: Record<string, unknown> = {}, ns = namespace()) => {
    const ctx = { storage: { sql: sqlOver(new Database(":memory:")) } };
    return { ns, obj: new RelayObject(ctx, env(ns, over)) as Obj };
  };

  it("the status instance runs one round of the hourly checks over the Worker's own fetch, then summarises them", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } }));
    const { obj } = object();
    const run = await obj.statusRun();
    expect(run.checks).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(run.checks);
    expect(JSON.stringify(await obj.statusSummary())).toContain("kit11");
  });

  it("with a sandbox key, the FX quote and the payout ask Airwallex (no network here: unavailable), each through its own client", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const { obj } = object({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "key" });
    expect(await obj.awxFxQuote({ company: "c1", buyCurrency: "EUR", sellCurrency: "USD", buyAmount: "100.00" })).toMatchObject({ ok: false, reason: "unavailable" });
    // The payout without its own key falls back to the Worker's sandbox key: the balance read is tried, and fails.
    expect(await obj.awxPayoutCreate({ company: "c1", terms_sha256: "a".repeat(64), amount: "10.00", currency: "EUR", reference: "INV-1" })).toEqual({ ok: false, reason: "unavailable" });
    expect(await obj.awxPayoutSimulate({ company: "c1", terms_sha256: "a".repeat(64) })).toEqual({ ok: false, reason: "no_transfer" });
    const hosts = fetchSpy.mock.calls.map(([u]) => new URL(String(u)).host);
    expect(new Set(hosts)).toEqual(new Set(["api.sandbox.airwallex.com"]));
  });

  it("the try-sign instance with a sandbox key and the talk switch on still answers its paths", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const { obj } = object({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "key", TRY_TALK: "on" });
    const res = await obj.fetch(go("/api/try-sign/no-such-step", { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: BASE } }));
    expect(res.status).toBe(404);
    expect(await (await obj.fetch(go(LIVE_AGENTS_PATH))).json()).toEqual({ usd: 0, budget_usd: 5, month_usd: 0, month_budget_usd: 40 });
  });

  it("the relay instance with push keys and its own alarm rules serves the push key, behind the viewer link", async () => {
    const { obj } = object({ VAPID_PUBLIC_KEY: " BPublicKey ", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:ops@example.test", SECURITY_ALARMS: "auth.failure:3" });
    expect((await obj.fetch(go("/api/push/key"))).status).toBe(401);
    const key = await obj.fetch(go("/api/push/key", { headers: { "x-kit11-view": viewKey("t".repeat(64)) } }));
    expect(await key.json()).toEqual({ public_key: "BPublicKey" });
  });

  it("AwxRead's events say 'no answer' when the relay instance does not answer", async () => {
    const ns = namespace({ fetch: async () => new Response("", { status: 503 }) });
    expect(await new AwxRead({}, env(ns)).events()).toEqual({ error: "no answer" });
  });
});
