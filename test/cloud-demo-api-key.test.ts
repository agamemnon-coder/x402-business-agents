// The demo company's public read-only API key (cloud/src/auth.ts DEMO_API_KEY): published on purpose, so the SDK
// quickstart runs as pasted against the public demo. It reads the demo company through the /v1 read API (GET only),
// under its own per-address limit; it never reaches a payment route, the engine, a write, the platform's routes or /mcp.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEMO_API_KEY, DEMO_API_PER_MINUTE } from "../cloud/src/auth.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeEach(() => { c = testCloud({ engine: true }); });
afterEach(() => { c.close(); });

const key = DEMO_API_KEY;

describe("the demo company's public read-only API key", () => {
  it("is not a secret-looking key, and is not the connector token", () => {
    expect(key).toBe("purser-demo-api-read-only");
    expect(key).not.toMatch(/^pck_/);
  });

  it("reads the demo company's invoices (seeded on first use), and the read API's other GETs", async () => {
    const r = await c.req("GET", "/v1/invoices?status=waiting_cfo", { key });
    expect(r.status).toBe(200);
    const items = r.json.items as { id: string; vendor: string; status: string }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.status === "waiting_cfo")).toBe(true);
    for (const path of ["/v1/invoices", `/v1/invoices/${items[0]!.id}`, "/v1/vendors", "/v1/payments", "/v1/transactions", "/v1/ledger/entries", "/v1/reports/pnl"]) {
      const g = await c.req("GET", path, { key });
      expect({ path, status: g.status }).toEqual({ path, status: 200 });
    }
  });

  it("never writes, pays, proposes or reaches the engine, the platform or /mcp", async () => {
    const refused: [string, string, unknown?][] = [
      ["POST", "/v1/engine/invoices/AP-0005/pay"],
      ["POST", "/v1/engine/batch", { invoice_ids: ["AP-0005"] }],
      ["POST", "/v1/engine/deposit", { amount: "10.00" }],
      ["GET", "/v1/engine/invoices"],
      ["POST", "/v1/keys", { name: "x", scopes: ["read"] }],
      ["POST", "/v1/sync", {}],
      ["GET", "/v1/keys"],
      ["GET", "/v1/admin/companies"],
      ["GET", "/v1/sync/state"],
      ["DELETE", "/v1/webhook"],
    ];
    for (const [method, path, body] of refused) {
      const r = await c.req(method, path, { key, ...(body !== undefined ? { body } : {}) });
      expect({ method, path, refused: r.status >= 400 && r.status < 500 }).toEqual({ method, path, refused: true });
    }
    const mcp = await c.req("POST", "/mcp", { key, body: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { origin: "null-omit" } });
    expect(mcp.status).toBe(403);
  });

  it("a POST to a read route is refused with the reason, before the route runs", async () => {
    const r = await c.req("POST", "/v1/engine/invoices/AP-0005/pay", { key });
    expect([403, 404]).toContain(r.status);
    const w = await c.req("POST", "/v1/keys", { key, body: { name: "x", scopes: ["read"] } });
    expect(w.status).toBe(403);
    expect(w.json.error).toMatch(/public, read-only/);
  });

  it("has its own limit per address, under the deployment's own", async () => {
    expect(DEMO_API_PER_MINUTE).toBeLessThanOrEqual(60);
    const ip = { "cf-connecting-ip": "203.0.113.9" };
    for (let i = 0; i < DEMO_API_PER_MINUTE; i++) expect((await c.req("GET", "/v1/vendors", { key, headers: ip })).status).toBe(200);
    const over = await c.req("GET", "/v1/vendors", { key, headers: ip });
    expect(over.status).toBe(429);
    expect(over.res.headers.get("retry-after")).toBe("60");
    // Another address has its own bucket.
    expect((await c.req("GET", "/v1/vendors", { key, headers: { "cf-connecting-ip": "198.51.100.7" } })).status).toBe(200);
  });
});
