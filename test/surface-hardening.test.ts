// The site Worker's public surface (surface review, 21 Dec 2026): every route the Worker answers itself, walked through
// its entry point with the real built pages (src/relay/assets.ts buildPages), held to one baseline: HSTS, nosniff, a
// referrer policy, no framing (X-Frame-Options and CSP frame-ancestors), a CSP on every answer with nothing 'unsafe-*',
// no version in a Server or X-Powered-By header, no cache of anything personal, CORS only on the public read-only files
// and never with credentials, a cookie only from the sign-in. Then the edges of the routes added on 21 December: the
// method allow-lists, the Markdown twin's lookups (own keys only) and its Accept parsing (bounded, no backtracking), the
// SKILL.md lookup, Vary for caches, the workers.dev redirect (path and query only, to the one canonical host) and the
// OAuth start (exact redirect URI, __Host- cookie). Cloudflare's runtime is stood in for; no network.
import { pageAsMade } from "../src/lib/pageAsMade.js";
import Database from "better-sqlite3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { API_CATALOG_PATH, AUTH_MD_PATH } from "../src/lib/agentReadiness.js";
import { ACCEPT_MAX_LENGTH, acceptRanges, prefersMarkdown } from "../src/lib/acceptMarkdown.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { signinCallbackPath } from "../src/business/pilotRequest.js";
import { CF_ERROR_PAGES } from "../worker/src/cfErrors.js";
import { DIRECTORY_PATH } from "../worker/src/webBotAuth.js";
import { OPENAPI_PATH, X402_DISCOVERY_PATH } from "../worker/src/agentCommerce.js";
import { AGENT_CARDS_PATH } from "../worker/src/agentCardsLive.js";
import { X402Desk } from "../worker/src/x402.js";
import { FLOW_COOKIE } from "../worker/src/pilotSignin.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { CHECK_TARGETS, STATUS_PAGES } from "../src/ops/syntheticChecks.js";
import { UPTIME_TARGETS } from "../src/ops/uptime.js";
import { SITE_CHECK_ORIGIN, SITE_CHECK_PAGES } from "../scripts/site-check.js";
import { sqlOver } from "./support/trySign.js";
import { pageFaults, rawSinks, scriptsOf } from "./support/domSinks.js";
import { withSiteBaseline } from "../worker/src/core.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));

// Loaded by a path the root type check does not follow (worker/src/index.ts carries the Workers types).
const ENTRY = "../worker/src/index.js";
const { default: worker } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never): Promise<Response> } };
const PAGES_GEN = "../worker/src/pages.gen.js";
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };

const SITE = SITE_URL;
const WORKERS_DEV = "https://kit11.max-31b.workers.dev";

/** The Durable Object namespace: the x402 instance is the real desk (one nonce table); any other answers 404 with the baseline. */
function namespace() {
  const x402 = new X402Desk(sqlOver(new Database(":memory:")));
  const calls: string[] = [];
  const stub = (instance: string) => ({
    fetch: async (req: Request | string) => {
      const r = typeof req === "string" ? new Request(req) : req;
      calls.push(`${instance} ${new URL(r.url).pathname}`);
      if (instance === "x402") return x402.fetch(r);
      const { COMMON_HEADERS } = await import("../worker/src/core.js");
      return new Response('{"error":"not found"}', { status: 404, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
    },
  });
  return { calls, RELAY: { idFromName: (n: string) => n, get: (id: string) => stub(id) } };
}

let botKey = "";
const env = (ns = namespace()) => ({
  RELAY: ns.RELAY, RELAY_TOKEN: "t".repeat(64),
  OAUTH_GITHUB_CLIENT_ID: "Ov23liTESTCLIENT", OAUTH_GITHUB_CLIENT_SECRET: "gh-client-secret-for-tests",
  WEB_BOT_AUTH_KEY: botKey,
}) as never;
const get = (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, init), env());

let pages: Record<string, unknown>;
beforeAll(async () => {
  pages = buildPages() as unknown as Record<string, unknown>;
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, pages);
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  botKey = JSON.stringify(await crypto.subtle.exportKey("jwk", kp.privateKey));
}, 120_000);

type Kind = "page" | "file" | "redirect" | "not-found" | "error";
interface Route { path: string; kind: Kind; status: number }

/** Every route the Worker answers itself, from the built pages (each id the bundle carries) and the fixed paths. */
function routes(): Route[] {
  const ag = pages.agentGuide as { skills: { files: Record<string, string> }; files: Record<string, string> };
  const md = pages.markdown as Record<string, string>;
  const r: Route[] = [];
  const page = (path: string) => r.push({ path, kind: "page", status: 200 });
  const file = (path: string, status = 200) => r.push({ path, kind: "file", status });
  const redirect = (path: string, status: number) => r.push({ path, kind: "redirect", status });
  for (const p of INDEXABLE_PATHS) page(p);
  for (const p of ["/?dashboard", "/month", "/film", "/lab", "/alta", "/metal/report", "/visa", "/replay", "/watch", "/books", "/status",
    "/approve/P-0001", "/enrol", "/policy", "/inbox", "/tools/admin-key", "/offline", "/app"]) page(p);
  for (const p of Object.keys(CF_ERROR_PAGES)) page(`/cf-errors/${p}`);
  for (const p of ["/.well-known/security.txt", "/robots.txt", "/sitemap.xml", API_CATALOG_PATH, AUTH_MD_PATH, "/.well-known/agent-card.json", "/.well-known/agent.json",
    "/.well-known/mcp.json", "/.well-known/mcp/server-card.json", "/.well-known/agent-skills/index.json", "/pilot.json", "/facts.json", "/llms.txt", "/llms-full.txt",
    "/for-agents/fit", "/for-agents/simulate", "/proof.json", "/receipt-sample.json", "/t0-readback.json", "/verify/samples/try-paid.json", "/assets/approve.js",
    "/assets/approve.css", "/assets/inter.woff2", "/assets/logo-metal.svg", "/favicon.ico", "/favicon.svg", "/manifest.webmanifest", "/sw.js", "/assets/app.js",
    `/${String(pages.indexNowKey)}.txt`, OPENAPI_PATH, X402_DISCOVERY_PATH, DIRECTORY_PATH, AGENT_CARDS_PATH]) file(p, p === "/for-agents/simulate" ? 400 : 200);
  for (const s of Object.keys(ag.skills.files)) file(`/.well-known/agent-skills/${s}/SKILL.md`);
  for (const f of Object.keys(ag.files)) file(`/agents/${f}.json`);
  for (const k of Object.keys(md)) file(`${k}.md`);
  // The x402 desk (its own Durable Object, the real desk here): 402 without a payment.
  file("/x402/proof", 402);
  file("/api", 402);
  file("/api/pilot-signin");
  file("/status.json", 503);
  file("/status/uptime.json", 503);
  redirect("/auth/pilot/github/start", 302);
  redirect("/auth/pilot/github/callback", 302);
  for (const p of Object.keys(pages.redirects as object)) redirect(p, 302);
  for (const p of Object.keys(pages.moved as object)) redirect(p, 301);
  redirect("/mcp", 302);
  redirect("/home.", 302);
  redirect("/try", 302);
  redirect("/try.md", 302);
  r.push({ path: "/no/such/page", kind: "not-found", status: 404 });
  // The binding legal pages answer only while PURSER_LEGAL_ENTITY parses (unset here): the 404 page.
  for (const p of ["/terms", "/dpa"]) r.push({ path: p, kind: "not-found", status: 404 });
  return r;
}

/** Answers that may be cached by a shared cache: the same for everyone, nothing personal. */
const PUBLIC_CACHE: ReadonlySet<string> = new Set([OPENAPI_PATH, X402_DISCOVERY_PATH, DIRECTORY_PATH, "/assets/inter.woff2", "/assets/logo-metal.svg", "/favicon.ico", "/favicon.svg"]);
/** The public read-only files any origin may read (no credentials), and the x402 desk (no credentials, no cookie). */
const ANY_ORIGIN = (path: string) => /^\/(\.well-known\/(agent-card\.json|agent\.json|mcp\.json|mcp\/server-card\.json|agent-skills\/.+|api-catalog|x402)|auth\.md|pilot\.json|facts\.json|openapi\.json|agents\/[a-z]+\.json|for-agents\/(fit|simulate)|x402\/proof|api)$/.test(path);

function baselineFaults(path: string, kind: Kind, h: Headers): string[] {
  const f: string[] = [];
  const hsts = /^max-age=(\d+)/.exec(h.get("strict-transport-security") ?? "");
  if (!hsts || Number(hsts[1]) < 31536000) f.push(`HSTS: ${h.get("strict-transport-security")}`);
  if (h.get("x-content-type-options") !== "nosniff") f.push("nosniff");
  if (!["no-referrer", "same-origin", "strict-origin-when-cross-origin", "strict-origin"].includes(h.get("referrer-policy") ?? "")) f.push(`referrer-policy: ${h.get("referrer-policy")}`);
  if (h.get("x-frame-options") !== "DENY") f.push(`x-frame-options: ${h.get("x-frame-options")}`);
  if (!/camera=\(\)/.test(h.get("permissions-policy") ?? "")) f.push(`permissions-policy: ${h.get("permissions-policy")}`);
  // Only our pictures, the files any origin may read and a redirect are loadable from another site (src/lib/resourcePolicy.ts).
  const anywhere = h.has("location") || h.get("access-control-allow-origin") === "*" || (h.get("content-type") ?? "").startsWith("image/");
  if (h.get("cross-origin-resource-policy") !== (anywhere ? "cross-origin" : "same-origin")) f.push(`cross-origin-resource-policy: ${h.get("cross-origin-resource-policy")}`);
  const csp = h.get("content-security-policy") ?? "";
  if (!/frame-ancestors 'none'/.test(csp)) f.push(`CSP frame-ancestors: ${csp}`);
  if (/'unsafe-(inline|eval|hashes)'|'wasm-unsafe-eval'|(^|\s)\*(\s|;|$)/.test(csp)) f.push(`CSP unsafe: ${csp}`);
  if (kind === "page" || kind === "not-found") {
    if (!/^text\/html; charset=utf-8$/.test(h.get("content-type") ?? "")) f.push(`content-type: ${h.get("content-type")}`);
    if (!/(^|; )default-src 'none'/.test(csp) || !/base-uri 'none'/.test(csp)) f.push(`page CSP: ${csp}`);
    if (h.get("cross-origin-opener-policy") !== "same-origin") f.push("COOP");
  }
  for (const n of ["server", "x-powered-by", "x-aspnet-version"]) if (h.get(n) !== null && /\d/.test(h.get(n)!)) f.push(`${n}: ${h.get(n)}`);
  const cache = h.get("cache-control") ?? "";
  // 27 Dec 2026: a page is never kept, and nothing on its way may change it (src/lib/pageAsMade.ts); any other answer is never kept.
  const kept = (h.get("content-type") ?? "").startsWith("text/html") ? "no-store, no-transform" : "no-store";
  if (!PUBLIC_CACHE.has(path) && cache !== kept) f.push(`cache-control: ${cache}`);
  if (PUBLIC_CACHE.has(path) && !/^(no-store|public, max-age=\d+(, immutable)?)$/.test(cache)) f.push(`public cache: ${cache}`);
  if (h.get("access-control-allow-credentials") !== null) f.push("ACAC");
  const acao = h.get("access-control-allow-origin");
  if (acao !== null && (acao !== "*" || !ANY_ORIGIN(path))) f.push(`ACAO on ${path}: ${acao}`);
  if (h.getSetCookie().length && !path.startsWith("/auth/pilot/") && path !== "/api/pilot-signin") f.push(`set-cookie on ${path}`);
  return f;
}

describe("every public route: the baseline headers", () => {
  it("walks every route the Worker answers and finds each with its status and every baseline header", async () => {
    const faults: string[] = [];
    for (const { path, kind, status } of routes()) {
      const res = await get(`${SITE}${path}`);
      if (res.status !== status) faults.push(`${path}: status ${res.status}, expected ${status}`);
      for (const x of baselineFaults(new URL(`${SITE}${path}`).pathname, kind, res.headers)) faults.push(`${path}: ${x}`);
    }
    expect(faults).toEqual([]);
  }, 60_000);

  // P11-007, X-PLAN-042: read from the bytes a browser gets, so a page added later is held to it too.
  it("every page requires Trusted Types with its own policy list, and neither it nor a script it loads writes a raw DOM sink", async () => {
    const faults: string[] = [], files = new Set<string>();
    let pagesSeen = 0;
    for (const { path } of routes().filter((r) => r.kind === "page" || r.kind === "not-found")) {
      const res = await get(`${SITE}${path}`);
      pagesSeen++;
      const html = await res.text();
      for (const x of pageFaults(html, res.headers.get("content-security-policy") ?? "")) faults.push(`${path}: ${x}`);
      for (const src of scriptsOf(html).src) files.add(new URL(src, SITE).pathname);
    }
    expect(pagesSeen).toBeGreaterThan(40);
    for (const f of [...files, "/sw.js", "/assets/app.js", "/assets/approve.js"]) {
      const res = await get(`${SITE}${f}`);
      expect({ f, status: res.status }).toEqual({ f, status: 200 });
      for (const x of rawSinks(await res.text())) faults.push(`${f}: ${x}`);
    }
    expect(faults).toEqual([]);
  }, 60_000);

  it("the answers before the router carry the baseline too: http to https, MTA-STS, workers.dev, a script the engine sends", async () => {
    const http = await worker.fetch(new Request("http://purseragent.com/home", { headers: { "x-forwarded-proto": "http" } }), env());
    expect([http.status, http.headers.get("location")]).toEqual([301, "https://purseragent.com/home"]);
    const answers: [string, Response][] = [["http", http]];
    for (const u of ["https://mta-sts.purseragent.com/.well-known/mta-sts.txt", "https://mta-sts.purseragent.com/", `${WORKERS_DEV}/home`]) answers.push([u, await get(u)]);
    for (const [u, r] of answers) expect({ u, faults: baselineFaults(new URL(u, SITE).pathname, "file", r.headers).filter((f) => !f.startsWith("cache-control")) }).toEqual({ u, faults: [] });
  });

  it("the last step adds only what an answer lacks", async () => {
    const own = withSiteBaseline(new Response("<p>x</p>", { headers: { "content-type": "text/html", "content-security-policy": "default-src 'none'; trusted-types purser; require-trusted-types-for 'script'", "x-frame-options": "SAMEORIGIN", "cross-origin-resource-policy": "same-site" } }));
    expect([own.headers.get("content-security-policy"), own.headers.get("x-frame-options"), own.headers.get("cross-origin-resource-policy")]).toEqual(["default-src 'none'; trusted-types purser; require-trusted-types-for 'script'", "SAMEORIGIN", "same-site"]);
    const bare = withSiteBaseline(new Response("<p>x</p>", { status: 500, headers: { "content-type": "text/html" } }));
    expect(pageFaults("<p>x</p>", bare.headers.get("content-security-policy")!)).toEqual([]);
    expect(baselineFaults("/x", "not-found", pageAsMade(new Request(`${SITE}/x`), bare).headers).filter((f) => !f.startsWith("content-type"))).toEqual([]);
    const js = withSiteBaseline(new Response("1", { headers: { "content-type": "text/javascript", "cache-control": "public, max-age=60" } }));
    expect([js.headers.get("content-security-policy"), js.headers.get("cache-control"), js.headers.get("x-robots-tag")]).toEqual([null, "public, max-age=60", null]);
    const cookies = withSiteBaseline(new Response(null, { status: 302, headers: new Headers([["set-cookie", "a=1"], ["set-cookie", "b=2"], ["location", "/"]]) }));
    expect(cookies.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  it("misses no route: every fixed path in the Worker's router is walked", () => {
    const walked = new Set(routes().map((r) => new URL(`${SITE}${r.path}`).pathname));
    // The router's part of core.ts (routePage and pageResponse; the Relay class below is the relay instance's own desk).
    const core = readFileSync("worker/src/core.ts", "utf8");
    const router = core.slice(core.indexOf("export function pageResponse("), core.indexOf("const ANY_ORIGIN"));
    expect(router.length).toBeGreaterThan(5000);
    const src = [router, ...["worker/src/pwa.ts", "worker/src/index.ts", "worker/src/cfErrors.ts"].map((f) => readFileSync(f, "utf8"))].join("\n");
    // The paths the router compares with a literal (path === "/x"), but those answered by a Durable Object's desk, each
    // held to the baseline in its own suite, and the internal paths no request from outside reaches.
    const desk = new Set(["/health", "/health/live", "/api/try", "/hooks/airwallex", "/internal/try-sign/live-agents", "/try/sign", "/try/verify", "/.well-known/assetlinks.json", "/t0", "/home"]);
    const literals = [...src.matchAll(/path === "(\/[^"]*)"/g)].map((m) => m[1]!).filter((p) => !desk.has(p));
    expect(literals.filter((p) => !walked.has(p))).toEqual([]);
  });

  it("refuses every other method on every route: never a 2xx, never a body that echoes the request", async () => {
    const faults: string[] = [];
    for (const { path } of routes()) {
      for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
        const res = await get(`${SITE}${path}`, { method, body: "<script>echo</script>", headers: { "content-type": "text/plain", origin: SITE } });
        if (res.status < 300 && !(path === "/x402/proof" || path === "/api")) faults.push(`${method} ${path}: ${res.status}`);
        if ((await res.text()).includes("<script>echo</script>")) faults.push(`${method} ${path}: echoes the body`);
        if (res.headers.get("access-control-allow-credentials") !== null) faults.push(`${method} ${path}: ACAC`);
      }
    }
    expect(faults).toEqual([]);
  }, 60_000);
});

describe("the checks that ask the site's pages from outside", () => {
  // 22 Dec 2026: the hourly check and npm run site:check asked /try, which had become a redirect to Home, and would have
  // called it down for ever; the site check asked the workers.dev address, where every public page is a redirect.
  it("ask only addresses that answer 200 themselves: the hourly checks, the five-minute probe and the site check", async () => {
    const asked = [
      ...[...CHECK_TARGETS, ...UPTIME_TARGETS].map((t) => t.url).filter((u) => u.startsWith(`${STATUS_PAGES}/`)),
      ...SITE_CHECK_PAGES.map((p) => `${SITE_CHECK_ORIGIN}${p.path}`),
    ];
    expect(asked.length).toBeGreaterThan(15);
    const wrong: string[] = [];
    for (const u of new Set(asked)) {
      // The full demo is served by purser-try through the binding; test/relay-try-engine.test.ts has that road.
      if (isTryEngineRequest("GET", new URL(u).pathname)) continue;
      const r = await get(u);
      if (r.status !== 200) wrong.push(`${u}: ${r.status} ${r.headers.get("location") ?? ""}`);
    }
    // /health is the relay's own state (its Durable Object, stood in for here): 404 from the stand-in.
    expect(wrong.filter((w) => !/\/health: /.test(w))).toEqual([]);
  });
});

describe("the Markdown twin: its own keys only, a bounded Accept parse, Vary for caches", () => {
  it("serves <page>.md only for a public page's own key; never a private page, a file, an API or a prototype name", async () => {
    for (const path of ["/inbox.md", "/approve/P-0001.md", "/tools/admin-key.md", "/api.md", "/x402/proof.md", "/.well-known/agent-card.json.md", "/constructor.md", "/__proto__.md",
      "/toString.md", "/hasOwnProperty.md", "/home/../inbox.md", "/%2e%2e/inbox.md", "/HOME.md", "/home.MD", "/home.md/", "/.md", "/terms.md", "/dpa.md", "/?dashboard.md"]) {
      const r = await get(`${SITE}${path}`);
      expect([path, (r.headers.get("content-type") ?? "").startsWith("text/markdown")]).toEqual([path, false]);
    }
    const ok = await get(`${SITE}/home.md`);
    expect([ok.status, ok.headers.get("content-type"), ok.headers.get("vary"), ok.headers.get("content-security-policy")]).toEqual([200, "text/markdown; charset=utf-8", "Accept", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"]);
  });

  it("negotiates only a public page by Accept; the dashboard, a page with a query and the private pages stay HTML", async () => {
    const md = { accept: "text/markdown" };
    expect((await get(`${SITE}/proof`, { headers: md })).headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    for (const path of ["/?dashboard", "/inbox", "/approve/P-0001", "/enrol", "/policy", "/home?x=1", "/tools/admin-key"]) {
      const r = await get(`${SITE}${path}`, { headers: md });
      expect([path, r.headers.get("content-type")]).toEqual([path, "text/html; charset=utf-8"]);
    }
  });

  it("says Vary: Accept wherever the same address answers HTML or Markdown, so a cache never mixes them", async () => {
    // Each page from an address of its own: the Markdown twin has a limit per address (worker/src/edgeLimit.ts).
    for (const [i, key] of Object.keys(pages.markdown as object).entries()) {
      for (const accept of ["text/html", "text/markdown"]) {
        const r = await get(`${SITE}${key}`, { headers: { accept, "cf-connecting-ip": `203.0.113.${i + 1}` } });
        expect([key, accept, r.headers.get("vary")]).toEqual([key, accept, "Accept"]);
      }
    }
  });

  it("parses Accept in bounded time: a header past its limits, or built to backtrack, is read as HTML at once", () => {
    const hostile = [
      "text/markdown;" + "q=0.9;".repeat(5000), "text/markdown," + "a/b,".repeat(5000), `text/markdown;q=${"9".repeat(100_000)}`,
      "text/" + "m".repeat(200_000), ";".repeat(200_000), "text/markdown" + " ".repeat(ACCEPT_MAX_LENGTH),
    ];
    for (const h of hostile) {
      const t = performance.now();
      expect(prefersMarkdown(h)).toBe(false);
      expect(performance.now() - t).toBeLessThan(50);
    }
    expect(acceptRanges("text/markdown, text/html;q=0.5")).toHaveLength(2);
    expect(prefersMarkdown("text/markdown, text/html;q=0.5")).toBe(true);
    expect(prefersMarkdown("x/y,".repeat(40) + "text/markdown")).toBe(false);
  });
});

describe("the Agent Skills files: their own names only", () => {
  it("answers a SKILL.md only for a skill the bundle carries, by its exact path", async () => {
    const skills = Object.keys((pages.agentGuide as { skills: { files: object } }).skills.files);
    for (const path of ["constructor", "__proto__", "hasOwnProperty", "..", "%2e%2e", `${skills[0]}/../index.json#`, skills[0]!.toUpperCase()].map((s) => `/.well-known/agent-skills/${s}/SKILL.md`)
      .concat([`/.well-known/agent-skills/${skills[0]}/skill.md`, `/.well-known/agent-skills/${skills[0]}/SKILL.md/`, `/.well-known/agent-skills/${skills[0]}//SKILL.md`])) {
      const r = await get(`${SITE}${path}`);
      expect([path, r.status === 200 && (r.headers.get("content-type") ?? "").startsWith("text/markdown")]).toEqual([path, false]);
    }
  });
});

describe("the workers.dev address: a redirect keeps the path and query only, to the one canonical host", () => {
  it("never leaves purseragent.com and never carries a header break, whatever the query", async () => {
    const queries = ["", "?next=https://evil.example/", "?%0d%0aSet-Cookie:%20x=1", "?a=1&b=%0a", "?//evil.example", "?@evil.example", "?\\evil.example"];
    for (const path of INDEXABLE_PATHS) {
      // "/" with a query is the CFO's dashboard, not a public page: it stays (its passkeys are bound to the host).
      for (const q of path === "/" ? [""] : queries) {
        const r = await get(`${WORKERS_DEV}${path}${q}`);
        const loc = r.headers.get("location") ?? "";
        const u = new URL(loc);
        expect([path, q, r.status, u.origin, u.pathname, /[\r\n]/.test(loc)]).toEqual([path, q, 301, SITE, path, false]);
      }
    }
  });

  it("does not redirect a path that is not a public page (a double slash, a backslash, an encoded host)", async () => {
    for (const path of ["//evil.example/home", "/%2f%2fevil.example", "/\\evil.example", "/home/..%2f..%2fevil.example"]) {
      const r = await get(`${WORKERS_DEV}${path}`);
      const loc = r.headers.get("location");
      expect(loc, path).toBeNull();
    }
  });
});

describe("the pilot sign-in's start: exact redirect URI, a __Host- cookie, the provider's fixed host", () => {
  it("sends the provider the callback on purseragent.com exactly, with S256, and sets only a host-only, HttpOnly, Secure, Lax cookie", async () => {
    const r = await get(`${SITE}/auth/pilot/github/start`, { headers: { "sec-fetch-site": "same-origin" } });
    const to = new URL(r.headers.get("location")!);
    expect(to.origin).toBe("https://github.com");
    expect(to.searchParams.get("redirect_uri")).toBe(`${SITE}${signinCallbackPath("github")}`);
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    expect(to.searchParams.get("client_secret")).toBeNull();
    const [cookie] = r.headers.getSetCookie();
    expect(cookie).toMatch(new RegExp(`^${FLOW_COOKIE}=[A-Za-z0-9_.-]+; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$`));
    expect(cookie).not.toMatch(/Domain=/i);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("refuses a start another site opens", async () => {
    const r = await get(`${SITE}/auth/pilot/github/start`, { headers: { "sec-fetch-site": "cross-site" } });
    expect(r.headers.get("location")).toBe("/business?signin=failed#pilot");
    expect(r.headers.getSetCookie()).toEqual([]);
  });
});

describe("the Web Bot Auth directory: public keys only", () => {
  it("lists the public key, never the private part, and is signed for the host it was asked on", async () => {
    const r = await get(`${SITE}${DIRECTORY_PATH}`);
    const body = await r.text();
    const jwks = JSON.parse(body) as { keys: Record<string, unknown>[] };
    expect(jwks.keys).toHaveLength(1);
    expect(Object.keys(jwks.keys[0]!).sort()).toEqual(["crv", "kid", "kty", "use", "x"]);
    expect(body).not.toContain(String((JSON.parse(botKey) as { d: string }).d));
    expect(r.headers.get("signature-input")).toMatch(/tag="http-message-signatures-directory"/);
  });
});
