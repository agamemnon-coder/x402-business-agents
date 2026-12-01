// HTTP basics on Purser Cloud (cloud/src/app.ts handle): a 401 on /v1/* names its scheme (WWW-Authenticate: Bearer
// realm="purser"), a 405 says which methods the path takes (Allow), every answer carries X-Request-Id (Cloudflare's
// cf-ray when the edge sent one, else a random id), every JSON error body carries the same id as request_id, and the
// request's log line carries it too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => { c.close(); vi.restoreAllMocks(); });

describe("401, 405 and the request id", () => {
  it("a 401 on /v1/* says WWW-Authenticate: Bearer realm=\"purser\"", async () => {
    const r = await c.req("GET", "/v1/invoices");
    expect(r.status).toBe(401);
    expect(r.res.headers.get("www-authenticate")).toBe('Bearer realm="purser"');
    const bad = await c.req("GET", "/v1/invoices", { key: "pck_nottherightkeyatall" });
    expect(bad.status).toBe(401);
    expect(bad.res.headers.get("www-authenticate")).toBe('Bearer realm="purser"');
  });

  it("/mcp keeps its own challenge (the protected resource metadata)", async () => {
    const r = await c.req("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }, headers: { origin: "null-omit" } });
    expect(r.status).toBe(401);
    expect(r.res.headers.get("www-authenticate")).toMatch(/resource_metadata=/);
  });

  it("a 405 carries Allow with the methods the path takes", async () => {
    const r = await c.req("DELETE", "/v1/health");
    expect(r.status).toBe(405);
    expect(r.res.headers.get("allow")).toBe("GET");
    const two = await c.req("PUT", "/v1/webhook", { headers: { origin: "null-omit" } });
    expect(two.status).toBe(405);
    expect(two.res.headers.get("allow")?.split(", ").sort()).toEqual(["DELETE", "GET", "POST"]);
  });

  it("every answer carries X-Request-Id: cf-ray when the edge sent one, else a random id", async () => {
    const ok = await c.req("GET", "/v1/health");
    expect(ok.status).toBe(200);
    expect(ok.res.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    const ray = await c.req("GET", "/v1/health", { headers: { "cf-ray": "8f1e2d3c4b5a6978-FRA" } });
    expect(ray.res.headers.get("x-request-id")).toBe("8f1e2d3c4b5a6978-FRA");
    const page = await c.fetch("https://cloud.test/");
    expect(page.headers.get("x-request-id")).toBeTruthy();
    const a = (await c.req("GET", "/v1/health")).res.headers.get("x-request-id");
    expect(a).not.toBe(ok.res.headers.get("x-request-id"));
  });

  it("a cf-ray that is not an id is not echoed", async () => {
    const r = await c.req("GET", "/v1/health", { headers: { "cf-ray": "<script>alert(1)</script>" } });
    expect(r.res.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9_-]{12,}$/);
  });

  it("every error body carries request_id, the same as the header", async () => {
    for (const r of [await c.req("GET", "/v1/invoices"), await c.req("GET", "/v1/no-such-thing"), await c.req("DELETE", "/v1/health")]) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.json.request_id).toBe(r.res.headers.get("x-request-id"));
      expect(typeof r.json.error).toBe("string");
      expect(typeof r.json.code).toBe("string");
    }
  });

  it("the request's log line carries the request id", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((s: string) => { lines.push(s); });
    vi.spyOn(console, "warn").mockImplementation((s: string) => { lines.push(s); });
    const r = await c.req("GET", "/v1/invoices", { headers: { "cf-ray": "8f1e2d3c4b5a6979-FRA" } });
    const line = lines.map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return {}; } }).find((l) => l.event === "request");
    expect(line).toMatchObject({ request_id: "8f1e2d3c4b5a6979-FRA", status: 401 });
    expect(r.json.request_id).toBe("8f1e2d3c4b5a6979-FRA");
  });
});
