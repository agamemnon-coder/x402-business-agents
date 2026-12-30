// ASVS 4.0.3 V1.7.2 (docs/security/asvs-l2.md): the Workers' logs leave the isolate for a remote store. Workers Logs
// (`observability`) keeps every log line of each Worker, the request lines and the security.* events among them, at
// Cloudflare for querying, with every request sampled (head_sampling_rate 1: nothing dropped). The security log in D1 or
// the relay's Durable Object and its alarms on /v1/health and /health are the alerting side.
//
// 30 Nov (GDPR layer): Purser Cloud's two Workers no longer keep Cloudflare's invocation logs. Each of those records the
// request's full URL, query string included, and some of Purser Cloud's URLs carry a secret there that Purser cannot
// move: an OAuth or OpenID provider sends its one-time `code` and `state` to the callback in the query (the protocol's
// redirect), and a staged export's signed link carries its signature in the query for a browser. The cloud's own request
// line (cloud/src/app.ts) names the route's pattern, never the URL, so every request is still logged.
//
// 21 Dec 2026 (GDPR: data minimisation): the site Worker (worker/wrangler.jsonc) keeps no invocation logs either. Each
// recorded the full URL (the pilot sign-in callback's code), the headers and Cloudflare's location fields for the visitor
// (request.cf: city, postal code, latitude and longitude). Its own request line (worker/src/requestLine.ts) names the
// method, the path, the status and the time, and nothing of the visitor.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testCloud } from "./support/cloud.js";
import { stripJsonComments } from "./support/wranglerConfig.js";
import { PATH_MAX, REQUEST_LINE_FIELDS, requestLine, withRequestLine, type RequestLine } from "../worker/src/requestLine.js";

const CONFIGS = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc", "worker/wrangler.jsonc", "worker/wrangler.gateway.jsonc"];
/** Every deployed Worker: no invocation logs (full URLs, headers, the visitor's location). */
const NO_URL_LOGS = new Set(CONFIGS);

describe("each deployed Worker ships its logs (V1.7.2)", () => {
  for (const f of CONFIGS) {
    it(`${f}: Workers Logs on, every request kept${NO_URL_LOGS.has(f) ? ", no invocation logs (full URLs)" : ""}`, () => {
      const c = JSON.parse(stripJsonComments(readFileSync(f, "utf8"))) as { observability?: { enabled?: boolean; head_sampling_rate?: number; logs?: { enabled?: boolean; invocation_logs?: boolean } } };
      expect(c.observability?.enabled).toBe(true);
      expect(c.observability?.head_sampling_rate).toBe(1);
      expect(c.observability?.logs?.enabled).toBe(true);
      expect(c.observability?.logs?.invocation_logs).toBe(!NO_URL_LOGS.has(f));
    });
  }
});

describe("Purser Cloud's own request line", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("logs every request by its route, never the query string that can carry a code, a state or a signature", async () => {
    const lines: string[] = [];
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((l: unknown) => { lines.push(String(l)); });
    const c = testCloud();
    try {
      await c.req("GET", "/v1/connect/airwallex/callback?code=CODE-NOT-A-SECRET-123&state=STATE-NOT-A-SECRET-456");
      await c.req("GET", "/v1/auth/oidc/google/callback?code=CODE-NOT-A-SECRET-789&state=STATE-NOT-A-SECRET-012");
      await c.req("GET", "/v1/export/download/x_1/manifest?t=t_abcdef01&exp=1&n=0123456789abcdef&sig=SIG-NOT-A-SECRET-345");
    } finally { c.close(); }
    const requests = lines.filter((l) => l.includes('"event":"request"'));
    expect(requests.length).toBe(3);
    expect(lines.join("\n")).not.toMatch(/NOT-A-SECRET|code=|state=|sig=/);
  });
});

describe("the site Worker's own request line: no query, no header, no location (21 Dec 2026)", () => {
  // A request as Cloudflare hands it over: a query with a one-time code, an address, a user agent and the cf location.
  const req = (url: string, method = "GET") => Object.assign(new Request(url, { method, headers: { "cf-connecting-ip": "203.0.113.77", "user-agent": "UA-NOT-LOGGED/1.0", cookie: "__Host-pilot_oauth=COOKIE-NOT-LOGGED" } }), {
    cf: { city: "CITY-NOT-LOGGED", postalCode: "POSTAL-NOT-LOGGED", latitude: "52.1", longitude: "4.3", country: "NL", asn: 64500 },
  });

  it("carries the method, the path without its query, the status and the time, and nothing else", async () => {
    const lines: RequestLine[] = [];
    let t = 1_000;
    const res = await withRequestLine(req("https://purseragent.com/auth/pilot/google/callback?code=CODE-NOT-LOGGED&state=STATE-NOT-LOGGED#frag"), async () => { t += 42; return new Response(null, { status: 302 }); }, (l) => lines.push(l), () => t);
    expect(res.status).toBe(302);
    expect(lines).toEqual([{ level: "info", event: "request", method: "GET", path: "/auth/pilot/google/callback", status: 302, ms: 42 }]);
    expect(Object.keys(lines[0]!).sort()).toEqual([...REQUEST_LINE_FIELDS].sort());
    expect(JSON.stringify(lines)).not.toMatch(/NOT-LOGGED|203\.0\.113|52\.1|4\.3|code=|state=|frag/);
  });

  it("logs a refusal as a warning, a fault as an error (and still throws it), and cuts a long path", async () => {
    expect(requestLine(req("https://purseragent.com/api/pilot-requests", "POST"), 401, 3).level).toBe("warn");
    expect(requestLine(req("https://purseragent.com/x"), 429, 3).level).toBe("warn");
    expect(requestLine(req("https://purseragent.com/x"), 503, 3).level).toBe("error");
    expect(requestLine(req(`https://purseragent.com/${"a".repeat(500)}`), 404, 1).path).toHaveLength(PATH_MAX);
    const lines: RequestLine[] = [];
    await expect(withRequestLine(req("https://purseragent.com/boom?x=1"), async () => { throw new Error("boom"); }, (l) => lines.push(l))).rejects.toThrow("boom");
    expect(lines.map((l) => [l.status, l.level, l.path])).toEqual([[500, "error", "/boom"]]);
  });

  it("wraps every request the Worker answers, and is the Worker's only request line", () => {
    const index = readFileSync("worker/src/index.ts", "utf8");
    expect(index).toMatch(/fetch\(req, env, ctx\): Promise<Response> \{\s*return withRequestLine\(req, async \(\) => pageAsMade\(req, withSiteBaseline\(await siteFetch\(req, env, ctx\)\)\)\);/);
    // The line reads the URL's path only: never request.cf, a header or the query.
    const src = readFileSync("worker/src/requestLine.ts", "utf8").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\.cf\b|headers|searchParams|\.search\b|\.hash\b/);
  });
});

describe("the site Worker's URLs carry no secret, even with invocation logs off (P15-021)", () => {
  it("reads only the harmless query parameters v, view, ref, to, lang and id, and no link token in a path", () => {
    const src = readdirSync("worker/src").filter((f) => f.endsWith(".ts")).map((f) => readFileSync(`worker/src/${f}`, "utf8")).join("\n");
    const params = new Set([...src.matchAll(/searchParams\.get\("([^"]+)"\)/g)].map((m) => m[1]));
    // 15 Dec 2026: ref, a pilot request's reference (PR-…) on the owner's invoice download; not a secret: the download
    // needs the inbox key in the Authorization header (worker/src/pilotDesk.ts invoice).
    // 20 Dec 2026: the pilot form's sign-in callback (worker/src/pilotSignin.ts) is the one reader of an OAuth `code`, its
    // `state` and the provider's `error`, where the protocol puts them. The code is single-use and spent on arrival, and
    // worthless without its PKCE verifier, which lives only in the HttpOnly signed cookie (never in a URL, RFC 9700 2.1.1);
    // the state is a CSRF value, not a secret. test/pilot-signin.test.ts: no code, token or secret in a log line.
    // 21 Dec 2026: `to`, where the sign-in was started from: only ever compared with the word "pilot" (the pilot in 5
    // minutes) and never echoed, stored or redirected to; anything else means the pilot form.
    // 22 Dec 2026: `lang`, only ever compared with "nl"; and `id`, a file's random id on the owner's customer list: like
    // `ref` it opens nothing by itself, the desk checks the owner's key or session first (worker/src/pilotDesk.ts).
    expect([...params].sort()).toEqual(["code", "error", "id", "lang", "ref", "state", "to", "v", "view"]);
    expect(src.match(/searchParams\.get\("lang"\)[^?]*/g)).toEqual(['searchParams.get("lang") === "nl" ']);
    expect(src.match(/searchParams\.get\("id"\)/g)).toHaveLength(1);
    expect(src).toMatch(/pathname === CRM_FILE_PATH\) return this\.crm \? \(await this\.refuseUnlessKeyed\(req\)\) \?\? this\.crm\.fetch\(req\)/);
    expect(src.match(/searchParams\.get\("to"\)[^;]*/g)).toEqual([expect.stringMatching(/^searchParams\.get\("to"\) === "pilot" \? \{ r: "pilot" as const, /)]);
    const oauthReaders = readdirSync("worker/src").filter((f) => f.endsWith(".ts") && /searchParams\.get\("(code|state|error)"\)/.test(readFileSync(`worker/src/${f}`, "utf8")));
    expect(oauthReaders).toEqual(["pilotSignin.ts"]);
    expect(readFileSync("worker/src/pilotSignin.ts", "utf8")).toMatch(/code_challenge_method: "S256"/);
    // The one id in a path is a proposal id (/approve/<id>): naming it signs nothing, the passkey does.
    expect(src).not.toMatch(/searchParams\.get\("(token|sig|t|k|key|secret)"\)/);
  });
});
