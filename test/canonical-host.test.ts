// One public address for the site (worker/src/canonicalHost.ts; Cloudflare audit, 21 Dec 2026): on kit11's workers.dev
// address, where the purseragent.com zone's WAF, rate limit and Page Shield do not run, a public page answers 301 to the
// same path and query on https://purseragent.com and every step of the pilot form answers 421; the machine endpoints,
// the CFO's dashboard and the passkey pages are served as before; /inbox keeps its own 302. On purseragent.com and on
// local hosts nothing changes. Through the Worker's entry point, with Cloudflare's runtime stood in for. No network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalHostResponse, isPilotZonePath, isWorkersDevHost } from "../worker/src/canonicalHost.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));

// Loaded by a path the root type check does not follow (worker/src/index.ts carries the Workers types; as in
// test/relay-worker-entry.test.ts).
const ENTRY = "../worker/src/index.js";
const { default: worker } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never): Promise<Response> } };
const PAGES_GEN = "../worker/src/pages.gen.js";
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };

const OLD = "https://kit11.max-31b.workers.dev";
const SITE = "https://purseragent.com";
const PILOT_STEPS: readonly [string, string][] = [
  ["/api/pilot-request", "POST"], ["/api/pilot-funnel", "POST"], ["/api/pilot-challenge", "GET"], ["/api/pilot-signin", "GET"],
  ["/auth/pilot/github/start", "GET"], ["/auth/pilot/google/callback", "GET"], ["/auth/pilot/microsoft/start", "GET"],
];

/** The RELAY namespace: each instance records what reaches it and answers with its own name. */
function namespace() {
  const calls: string[] = [];
  const stub = (instance: string) => ({ fetch: async (req: Request | string) => { calls.push(`${instance} ${new URL(typeof req === "string" ? req : req.url).pathname}`); return Response.json({ instance }); } });
  return { calls, RELAY: { idFromName: (n: string) => n, get: (id: string) => stub(id) } };
}
const env = (ns = namespace()) => ({ RELAY: ns.RELAY, RELAY_TOKEN: "t".repeat(64) }) as never;
const req = (url: string, method = "GET") => new Request(url, { method, ...(method === "POST" ? { body: "{}", headers: { "content-type": "application/json", origin: new URL(url).origin } } : {}) });

beforeEach(() => {
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, {
    dashboard: "<p>dashboard</p>", home: "<p>home</p>", business: "<p>business</p>", inbox: "<p>inbox</p>", notFound: "<p>no such page</p>",
    csp: { dashboard: "default-src 'none'", home: "default-src 'none'", business: "default-src 'none'", inbox: "default-src 'none'", notFound: "default-src 'none'" },
  });
});

describe("the workers.dev host", () => {
  it("is any name under workers.dev, never purseragent.com, a local host or a test's own name", () => {
    for (const h of ["kit11.max-31b.workers.dev", "KIT11.max-31b.workers.dev", "kit11.max-31b.workers.dev.", "abc123-kit11.max-31b.workers.dev"]) expect(isWorkersDevHost(h), h).toBe(true);
    for (const h of ["purseragent.com", "www.purseragent.com", "mta-sts.purseragent.com", "localhost", "127.0.0.1", "relay.internal", "kit11.example", "workers.dev.evil.com", "notworkers.dev"]) expect(isWorkersDevHost(h), h).toBe(false);
  });
});

describe("a public page on workers.dev", () => {
  it("answers 301 to the same path and query on https://purseragent.com, for GET and HEAD, every public page", () => {
    for (const path of INDEXABLE_PATHS.filter((p) => p !== "/")) {
      for (const method of ["GET", "HEAD"]) {
        const r = canonicalHostResponse(req(`${OLD}${path}?utm_source=x&a=1`, method))!;
        expect({ path, method, status: r.status, location: r.headers.get("location") }).toEqual({ path, method, status: 301, location: `${SITE}${path}?utm_source=x&a=1` });
      }
    }
    const home = canonicalHostResponse(req(`${OLD}/`))!;
    expect([home.status, home.headers.get("location")]).toEqual([301, `${SITE}/`]);
    // The redirect is an answer of the site's own, with its headers: never cached by a shared cache, never framed.
    expect(home.headers.get("cache-control")).toBe("no-store");
    expect(home.headers.get("strict-transport-security")).toMatch(/max-age=/);
  });

  it("through the Worker: Home goes to the domain before any page or instance is reached; on the domain it is served", async () => {
    const ns = namespace();
    const r = await worker.fetch(req(`${OLD}/home?ref=hn`), env(ns));
    expect([r.status, r.headers.get("location")]).toEqual([301, `${SITE}/home?ref=hn`]);
    const b = await worker.fetch(req(`${OLD}/business`), env(ns));
    expect([b.status, b.headers.get("location")]).toEqual([301, `${SITE}/business`]);
    expect(ns.calls).toEqual([]);
    const here = await worker.fetch(req(`${SITE}/home?ref=hn`), env(ns));
    expect(here.status).toBe(200);
    expect(await here.text()).toBe("<p>home</p>");
    expect(here.headers.get("link")?.split(", ")[0]).toBe(`<${SITE}/home>; rel="canonical"`);
  });

  it("is only for GET and HEAD: another method on a page's path is not redirected", () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) expect(canonicalHostResponse(new Request(`${OLD}/business`, { method })), method).toBeNull();
  });
});

describe("the pilot form's steps on workers.dev", () => {
  it("each answers 421 with JSON naming the domain, for every method, so the zone's rate limit and WAF cannot be stepped around", async () => {
    for (const [path] of PILOT_STEPS) expect(isPilotZonePath(path), path).toBe(true);
    for (const [path, method] of PILOT_STEPS) {
      for (const m of new Set([method, "GET", "POST"])) {
        const r = canonicalHostResponse(req(`${OLD}${path}`, m))!;
        expect({ path, m, status: r.status }).toEqual({ path, m, status: 421 });
        expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
        expect(await r.json()).toEqual({ error: "use https://purseragent.com" });
      }
    }
  });

  it("through the Worker: the request, the counter, the challenge and the sign-in reach no instance and call no provider", async () => {
    const ns = namespace();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const [path, method] of PILOT_STEPS) {
      const r = await worker.fetch(req(`${OLD}${path}`, method), env(ns));
      expect({ path, status: r.status }).toEqual({ path, status: 421 });
      expect(await r.json()).toEqual({ error: "use https://purseragent.com" });
    }
    expect(ns.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("on purseragent.com the same requests go to the pilot instance and the sign-in as before", async () => {
    const ns = namespace();
    for (const path of ["/api/pilot-request", "/api/pilot-funnel", "/api/pilot-challenge"]) {
      const r = await worker.fetch(req(`${SITE}${path}`, path === "/api/pilot-challenge" ? "GET" : "POST"), env(ns));
      expect(await r.json(), path).toEqual({ instance: "pilot" });
    }
    expect(ns.calls).toEqual(["pilot /api/pilot-request", "pilot /api/pilot-funnel", "pilot /api/pilot-challenge"]);
    // The sign-in answers itself (no Durable Object): which providers are set, here none, and no one signed in.
    const signin = await worker.fetch(req(`${SITE}/api/pilot-signin`), env(ns));
    expect(signin.status).toBe(200);
    expect(await signin.json()).toEqual({ providers: [], profile: null });
    // A provider that is not set is not found, on the domain: never the 421.
    expect((await worker.fetch(req(`${SITE}/auth/pilot/github/start`), env(ns))).status).toBe(404);
  });
});

describe("what stays on workers.dev", () => {
  it("the machine endpoints the deploy's smoke check and the monitors read, and the owner's read of the requests", async () => {
    const ns = namespace();
    for (const path of ["/health", "/health/live", "/api/state", "/hooks/airwallex", "/api/pilot-requests"]) {
      const r = await worker.fetch(req(`${OLD}${path}`, path === "/hooks/airwallex" ? "POST" : "GET"), env(ns));
      expect({ path, status: r.status }).toEqual({ path, status: 200 });
    }
    expect(ns.calls).toEqual(["relay /health", "relay /health/live", "relay /api/state", "relay /hooks/airwallex", "pilot /api/pilot-requests"]);
    for (const path of ["/.well-known/security.txt", "/robots.txt", "/sitemap.xml", "/v1/try/stage/stats", "/status.json", "/status/uptime.json"]) {
      expect(canonicalHostResponse(req(`${OLD}${path}`)), path).toBeNull();
    }
  });

  it("the CFO's dashboard (/ with a query), the approval, enrolment and policy pages, the app and /try/sign: their passkeys are bound to this host", async () => {
    for (const path of ["/?dashboard", "/?signin", "/approve/P-0001", "/enrol", "/policy", "/app", "/offline", "/try/sign", "/try/verify", "/lab", "/month"]) {
      expect(canonicalHostResponse(req(`${OLD}${path}`)), path).toBeNull();
    }
    const r = await worker.fetch(req(`${OLD}/?dashboard`), env());
    expect([r.status, await r.text()]).toEqual([200, "<p>dashboard</p>"]);
  });

  it("/inbox and the admin-key tool keep their own 302 to the same page on the domain, behind Access", async () => {
    for (const path of ["/inbox", "/tools/admin-key"]) {
      expect(canonicalHostResponse(req(`${OLD}${path}`)), path).toBeNull();
      const r = await worker.fetch(req(`${OLD}${path}`), env());
      expect({ path, status: r.status, location: r.headers.get("location") }).toEqual({ path, status: 302, location: `${SITE}${path}` });
    }
    const here = await worker.fetch(req(`${SITE}/inbox`), env());
    expect(here.status).toBe(200);
    expect(here.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

describe("purseragent.com on another port", () => {
  it("answers 301 to the same public page on the normal address, and leaves everything else and every other name alone", async () => {
    for (const port of ["8443", "2053", "2096"]) for (const [path, method] of [["/", "GET"], ["/home?utm_source=x", "GET"], ["/business", "HEAD"]] as const) {
      const r = canonicalHostResponse(req(`${SITE}:${port}${path}`, method))!;
      expect({ port, path, status: r?.status, location: r?.headers.get("location") }).toEqual({ port, path, status: 301, location: `${SITE}${path}` });
    }
    const through = await worker.fetch(req(`${SITE}:8443/home`), env());
    expect([through.status, through.headers.get("location")]).toEqual([301, `${SITE}/home`]);
    for (const [path, method] of [["/health", "GET"], ["/approve/P-0001", "GET"], ["/?dashboard", "GET"], ["/home", "POST"], ["/api/pilot-request", "POST"]] as const) expect(canonicalHostResponse(req(`${SITE}:8443${path}`, method)), path).toBeNull();
    for (const url of [`${SITE}:443/home`, "http://localhost:8443/home", "https://purseragent.com.evil.example:8443/home"]) expect(canonicalHostResponse(req(url)), url).toBeNull();
  });
});

describe("other hosts", () => {
  it("purseragent.com, local hosts and a test's own name are never redirected or refused", () => {
    for (const origin of [SITE, "http://localhost:8787", "http://127.0.0.1:8787", "https://kit11.example", "https://relay.internal"]) {
      for (const [path, method] of [["/home", "GET"], ["/", "GET"], ["/business", "HEAD"], ...PILOT_STEPS] as const) {
        expect(canonicalHostResponse(req(`${origin}${path}`, method)), `${origin}${path}`).toBeNull();
      }
    }
  });
});
