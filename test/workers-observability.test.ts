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
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testCloud } from "./support/cloud.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

const CONFIGS = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc", "worker/wrangler.jsonc"];
/** Purser Cloud's Workers: no invocation logs (full URLs). The relay (worker/) is unchanged. */
const NO_URL_LOGS = new Set(["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]);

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

describe("the site Worker keeps invocation logs, so its URLs carry no secret (P15-021)", () => {
  it("reads only the harmless query parameters v, view and ref, and no link token in a path", () => {
    const src = readdirSync("worker/src").filter((f) => f.endsWith(".ts")).map((f) => readFileSync(`worker/src/${f}`, "utf8")).join("\n");
    const params = new Set([...src.matchAll(/searchParams\.get\("([^"]+)"\)/g)].map((m) => m[1]));
    // 15 Dec 2026: ref, a pilot request's reference (PR-…) on the owner's invoice download; not a secret: the download
    // needs the inbox key in the Authorization header (worker/src/pilotDesk.ts invoice).
    expect([...params].sort()).toEqual(["ref", "v", "view"]);
    // The one id in a path is a proposal id (/approve/<id>): naming it signs nothing, the passkey does.
    expect(src).not.toMatch(/searchParams\.get\("(code|state|token|sig|t|k|key|secret)"\)/);
  });
});
