// Cloudflare's Agent Readiness scan, Level 1 and 2 (src/lib/agentReadiness.ts; the owner, 21 Dec 2026): Content Signals
// in /robots.txt, the API catalog (RFC 9727) at /.well-known/api-catalog, the Link header on every public page
// (RFC 8288) and /auth.md. Each answer's type, that it parses, that it names only what exists, and what stays out.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { AI_CRAWLERS, CONTENT_SIGNAL, ROBOTS_TXT } from "../src/lib/siteIndex.js";
import { AGENT_LINKS, API_CATALOG_PATH, API_CATALOG_TYPE, AUTH_MD, AUTH_MD_PATH, CLOUD, apiCatalog } from "../src/lib/agentReadiness.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { DEMO_CONNECTOR_TOKEN, PURSER_CLOUD_URL } from "../src/ui/more.js";
import { X402_PATH } from "../worker/src/x402.js";

const pages = buildPages();
const req = (path: string, method = "GET") => pageResponse(new Request(`https://relay.example.test${path}`, { method }), pages);
const get = (path: string) => req(path)!;
const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
const SECRET = /sk-ant-|sk_live|sk_test|pck_[A-Za-z0-9]{8,}|pcs\.[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{20,}|-----BEGIN|AKIA[0-9A-Z]{16}|"(?:api_?key|secret|password|private_?key)"\s*:/i;

/** Purser Cloud's public API: each path in openapi/purser.public.yaml, with the x-purser-needs of each method. */
function cloudPaths(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current = "";
  for (const line of readFileSync("openapi/purser.public.yaml", "utf8").split("\n")) {
    const path = /^ {2}"(\/[^"]*)":$/.exec(line)?.[1];
    if (path) { current = path; out.set(path, []); continue; }
    const need = /^ {6}x-purser-needs: (\S+)$/.exec(line)?.[1];
    if (need && current) out.get(current)!.push(need);
  }
  return out;
}
const CLOUD_PATHS = cloudPaths();

/** One RFC 8288 Link header value, split into its targets and parameters (enough for the values we send). */
function parseLink(value: string): { href: string; params: Record<string, string> }[] {
  return value.split(/,\s*(?=<)/).map((part) => {
    const m = /^<([^>]*)>\s*((?:;\s*[a-z-]+="[^"]*"\s*)*)$/.exec(part.trim());
    if (!m) throw new Error(`not a link-value: ${part}`);
    const params = Object.fromEntries([...m[2]!.matchAll(/;\s*([a-z-]+)="([^"]*)"/g)].map((p) => [p[1]!, p[2]!]));
    return { href: m[1]!, params };
  });
}

/** Where a URL points: a site path we serve, a Purser Cloud path in its public API, or a file in this repository. */
function exists(href: string): boolean {
  // A page or file answers 200; a GET check asked with no query answers 400 with its reasons (it is there all the same).
  const served = (path: string) => { const r = req(path.split(/[?#]/)[0]!); return !!r && (r.status === 200 || (r.status === 400 && path.startsWith("/for-agents/"))); };
  // Served by the Worker's entry, not pageResponse: x402's paid path (its own instance) and the site's /openapi.json
  // (worker/src/agentCommerce.ts, the commerce builder's, which describes x402's test operations).
  if ([`${SITE_URL}${X402_PATH}`, `${SITE_URL}/openapi.json`].includes(href)) return true;
  if (href.startsWith("/")) return served(href);
  if (href.startsWith(SITE_URL + "/")) return served(href.slice(SITE_URL.length));
  if (href.startsWith(CLOUD + "/")) {
    const path = href.slice(CLOUD.length);
    // A route, a route's template filled in, or a base the routes sit under (the REST API's anchor, /v1).
    return CLOUD_PATHS.has(path) || [...CLOUD_PATHS.keys()].some((p) => (p.includes("{") && path.startsWith(p.replace(/\{[^}]+\}.*$/, ""))) || p.startsWith(path + "/"));
  }
  if (href.startsWith(REPO_BLOB)) return existsSync(href.slice(REPO_BLOB.length).split("#")[0]!);
  return false;
}

describe("Content Signals in /robots.txt", () => {
  const groups = ROBOTS_TXT.split("\n\n").filter((g) => /^User-agent: /m.test(g));

  it("gives every user-agent group one Content-Signal line, right after its User-agent lines: search, ai-input and ai-train all yes", () => {
    expect(CONTENT_SIGNAL).toBe("Content-Signal: search=yes, ai-input=yes, ai-train=yes");
    expect(groups.length).toBe(2);
    for (const g of groups) {
      const lines = g.split("\n").filter((l) => !l.startsWith("#"));
      expect(lines.filter((l) => l.startsWith("Content-Signal:")), g).toEqual([CONTENT_SIGNAL]);
      const firstOther = lines.findIndex((l) => !l.startsWith("User-agent: "));
      expect(lines[firstOther], g).toBe(CONTENT_SIGNAL);
      const signals = Object.fromEntries(CONTENT_SIGNAL.slice("Content-Signal:".length).split(",").map((kv) => kv.trim().split("=") as [string, string]));
      expect(signals).toEqual({ search: "yes", "ai-input": "yes", "ai-train": "yes" });
    }
  });

  it("keeps the welcome to the AI crawlers, and says ai-train=yes is the owner's choice", () => {
    const ai = groups.find((g) => g.includes("User-agent: GPTBot"))!;
    for (const ua of AI_CRAWLERS) expect(ai).toContain(`User-agent: ${ua}\n`);
    expect(ROBOTS_TXT).toMatch(/^# .*ai-train=yes is the site owner's choice/m);
    expect(ROBOTS_TXT).toContain("https://contentsignals.org/");
    expect(get("/robots.txt").headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });
});

const Target = z.object({ href: z.string().url(), type: z.string().optional(), title: z.string().optional() }).strict();
const Context = z.object({ anchor: z.string().url(), title: z.string().optional() }).catchall(z.array(Target).min(1));
const Linkset = z.object({ linkset: z.array(Context).min(1) }).strict();

describe("/.well-known/api-catalog (RFC 9727)", () => {
  it("is an RFC 9264 linkset with the API catalog profile, anyone may read it, and it names itself in a Link header", async () => {
    const res = get(API_CATALOG_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe('application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"');
    expect(res.headers.get("content-type")).toBe(API_CATALOG_TYPE);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(parseLink(res.headers.get("link")!)).toEqual([{ href: API_CATALOG_PATH, params: { rel: "api-catalog" } }]);
    const doc = Linkset.parse(JSON.parse(await res.text()));
    expect(doc).toEqual(apiCatalog());
  });

  it("answers HEAD with the api-catalog Link header (RFC 9727 section 2)", () => {
    const res = req(API_CATALOG_PATH, "HEAD")!;
    expect(res.status).toBe(200);
    expect(res.headers.get("link")).toContain('rel="api-catalog"');
  });

  it("lists Purser Cloud's API, its MCP server and its A2A endpoint, the site's two checks and its x402 test API: nothing else", () => {
    const { linkset } = apiCatalog();
    const apis = linkset.filter((c) => !c.anchor.endsWith(API_CATALOG_PATH)).map((c) => c.anchor);
    expect(apis).toEqual([`${CLOUD}/v1`, `${CLOUD}/mcp`, `${CLOUD}/v1/agents/a2a`, `${SITE_URL}/for-agents/fit`, `${SITE_URL}/for-agents/simulate`, `${SITE_URL}${X402_PATH}`]);
    expect(X402_PATH).toBe("/x402/proof");
    // The catalog's own context lists each of them as an item (RFC 9727 section 3.1).
    expect((linkset[0]!.item as { href: string }[]).map((t) => t.href)).toEqual(apis);
    expect(`${CLOUD}/`).toBe(PURSER_CLOUD_URL);
    // The Cloud API's machine description and health are Purser Cloud's own public routes.
    const v1 = linkset.find((c) => c.anchor === `${CLOUD}/v1`)!;
    expect((v1["service-desc"] as { href: string }[])[0]!.href).toBe(`${CLOUD}/v1/openapi.json`);
    // x402's test operations are described by the site's own /openapi.json.
    const x402 = linkset.find((c) => c.anchor === `${SITE_URL}${X402_PATH}`)!;
    expect((x402["service-desc"] as { href: string }[])[0]!.href).toBe(`${SITE_URL}/openapi.json`);
    expect((v1.status as { href: string }[])[0]!.href).toBe(`${CLOUD}/v1/health`);
    for (const p of ["/openapi.json", "/v1/openapi.json", "/api", "/v1/health", "/mcp", "/v1/agents/a2a", "/.well-known/agent-card.json", "/.well-known/oauth-protected-resource", "/connect-ai"]) expect(CLOUD_PATHS.has(p), p).toBe(true);
    for (const p of ["/openapi.json", "/v1/openapi.json", "/api", "/v1/health", "/v1/agents/a2a", "/.well-known/agent-card.json", "/.well-known/oauth-protected-resource"]) expect(CLOUD_PATHS.get(p), p).toContain("public");
  });

  it("points only at what exists: a site path served here, a public Purser Cloud route, a file in this repository", () => {
    const hrefs = apiCatalog().linkset.flatMap((c) => [c.anchor, ...Object.values(c).flatMap((v) => (Array.isArray(v) ? v.map((t) => t.href) : []))]);
    for (const h of hrefs) {
      if (h === `${SITE_URL}${API_CATALOG_PATH}`) continue;
      expect(exists(h), h).toBe(true);
    }
    expect(exists(`${CLOUD}/v1/no-such-route`)).toBe(false);
    expect(exists(`${SITE_URL}/no-such-page`)).toBe(false);
    expect(exists("https://example.com/openapi.json")).toBe(false);
    expect(JSON.stringify(apiCatalog())).not.toMatch(SECRET);
  });
});

describe("the Link header on public pages (RFC 8288)", () => {
  it("Home sends its canonical address, the API catalog, the AI Catalog, llms.txt, and Purser Cloud's OpenAPI and API reference", () => {
    const links = parseLink(get("/").headers.get("link")!);
    expect(links.map((l) => l.params.rel)).toEqual(["canonical", "alternate", "api-catalog", "ai-catalog", "describedby", "service-desc", "service-doc"]);
    expect(links.find((l) => l.params.rel === "ai-catalog")!.href).toBe("/.well-known/ai-catalog.json");
    expect(links.find((l) => l.params.rel === "api-catalog")!.href).toBe("/.well-known/api-catalog");
    expect(links.find((l) => l.params.rel === "describedby")).toEqual({ href: "/llms.txt", params: { rel: "describedby", type: "text/plain" } });
    expect(links.find((l) => l.params.rel === "service-desc")).toEqual({ href: `${CLOUD}/v1/openapi.json`, params: { rel: "service-desc", type: "application/json" } });
    expect(links.find((l) => l.params.rel === "service-doc")!.href).toBe(`${CLOUD}/api`);
  });

  it("every target exists, and it claims no author, license or Markdown alternate it does not have", () => {
    for (const l of parseLink(AGENT_LINKS)) expect(exists(l.href), l.href).toBe(true);
    expect(AGENT_LINKS).not.toMatch(/rel="(?:author|license|alternate)"/);
    // Short: five targets (the AI Catalog, src/lib/aiCatalog.ts, since 21 Dec 2026).
    expect(AGENT_LINKS.length).toBeLessThan(340);
  });

  it("is on every public page and on no private one: the dashboard, the approval page, the APIs keep none", () => {
    for (const p of ["/home", "/proof", "/for-agents", "/docs", "/trust"]) expect(get(p).headers.get("link"), p).toContain('rel="api-catalog"');
    for (const p of ["/?dashboard", "/approve/P-0001", "/enrol", "/facts.json", "/llms.txt", AUTH_MD_PATH]) expect(get(p).headers.get("link"), p).toBeNull();
  });
});

describe("/auth.md", () => {
  it("is Markdown anyone may read, with an H1 naming auth.md", async () => {
    const res = get(AUTH_MD_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    expect(text).toBe(AUTH_MD);
    expect(text.split("\n")[0]).toMatch(/^# .*auth\.md$/);
    expect(text.split("\n").filter((l) => /^# /.test(l))).toHaveLength(1);
  });

  it("says no agent registers itself, no agent approves or pays, and test money only", () => {
    expect(AUTH_MD).toContain("**No agent registers itself.**");
    expect(AUTH_MD).toContain("no credential an agent can hold approves or pays");
    expect(AUTH_MD).toContain("**never approve**");
    expect(AUTH_MD).toContain("POST /v1/engine/proposals/{id}/approve refuses every key");
    expect(AUTH_MD).toContain("**Test money only**");
    expect(AUTH_MD).toContain("It is for people, not agents");
  });

  it("names only Purser Cloud routes that exist, each public one public, and its OAuth metadata", () => {
    const named = [...AUTH_MD.matchAll(/(?:GET|POST)\s+(\/[^\s,;)`]+)/g)].map((m) => m[1]!.replace(/\.$/, ""));
    expect(named.length).toBeGreaterThan(8);
    for (const p of named) expect(CLOUD_PATHS.has(p), p).toBe(true);
    for (const p of ["/v1/agents/a2a", "/v1/agents/spend-check", "/v1/kya/{company}/{sha256}", "/v1/agents/trust"]) expect(CLOUD_PATHS.get(p), p).toContain("public");
    for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/authorize", "/oauth/token"]) {
      expect(AUTH_MD).toContain(`${CLOUD}${p}`);
      expect(CLOUD_PATHS.has(p), p).toBe(true);
    }
    for (const l of [...AUTH_MD.matchAll(/https:\/\/[^\s),]+/g)].map((m) => m[0].replace(/[.:]$/, ""))) {
      if (l === CLOUD || l === SITE_URL || l.includes("{")) continue;
      expect(exists(l), l).toBe(true);
    }
  });

  it("holds no key, token or secret: the demo token is only named where it is published", () => {
    expect(AUTH_MD).not.toMatch(SECRET);
    expect(AUTH_MD).not.toContain(DEMO_CONNECTOR_TOKEN);
    expect(AUTH_MD).toContain(`${SITE_URL}/.well-known/mcp.json`);
  });

  it("llms.txt links /auth.md and the API catalog", () => {
    const llms = readFileSync("llms.txt", "utf8");
    expect(llms).toContain(`${SITE_URL}/auth.md`);
    expect(llms).toContain(`${SITE_URL}/.well-known/api-catalog`);
    expect(llms.indexOf(`${SITE_URL}/auth.md`)).toBeLessThan(llms.indexOf("## In one minute"));
  });
});
