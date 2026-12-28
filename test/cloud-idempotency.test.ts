// Idempotency-Key on the engine's money routes (cloud/src/idempotency.ts): POST /v1/engine/invoices/{id}/pay,
// /v1/engine/batch and /v1/engine/deposit. Per company and key, for 24 hours, in D1 with the request's fingerprint: the
// same key and body replays the first answer's status and body (the engine is not asked again); the same key with
// another body is a 422; an answer the client should try again (a 5xx, a 429) is not kept. npm run test:d1 runs it on D1.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { IDEMPOTENCY_HOURS, IDEMPOTENT_ROUTES, pruneIdempotency } from "../cloud/src/idempotency.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("idem");
}, 60_000);
afterEach(() => { c.close(); });

/** The company's engine with some methods replaced, each call counted. */
function stub(over: Partial<Record<keyof EngineApi, (...a: unknown[]) => Promise<unknown>>>): Record<string, number> {
  const calls: Record<string, number> = {};
  const wired = c.env.engine!;
  c.env.engine = (tenantId) => {
    const real = wired(tenantId);
    return new Proxy(real, { get: (t, m) => {
      const f = over[m as keyof EngineApi];
      if (!f) return t[m as keyof EngineApi];
      return async (...a: unknown[]) => { calls[m as string] = (calls[m as string] ?? 0) + 1; return f(...a); };
    } });
  };
  return calls;
}

const idem = (k: string) => ({ "idempotency-key": k });

describe("Idempotency-Key on the engine's money routes", () => {
  it("pay: the same key and body replays the first answer; without a key the second filing is refused", async () => {
    const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
    expect(up.status).toBe(200);
    expect((await c.req("POST", "/v1/engine/sync", { key: A.session })).status).toBe(200);
    const id = (up.json.invoice as { id: string }).id;
    const first = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.key, headers: idem("pay-1") });
    expect(first.status).toBe(200);
    const again = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.key, headers: idem("pay-1") });
    expect(again.status).toBe(200);
    expect(again.json.proposal).toEqual(first.json.proposal);
    expect(again.res.headers.get("idempotent-replayed")).toBe("true");
    expect(first.res.headers.get("idempotent-replayed")).toBeNull();
    // A new key is a new request: the engine says the invoice already waits.
    expect((await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.key, headers: idem("pay-2") })).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.key })).status).toBe(409);
  }, 60_000);

  it("batch: the same key with another body is a 422, and the engine is asked once", async () => {
    const calls = stub({ proposeBatch: async (ids: unknown) => ({ ok: true, proposal: { id: "P-0007", ids }, planned: ids, not_planned: [] }) });
    const one = await c.req("POST", "/v1/engine/batch", { key: A.key, body: { invoice_ids: ["AP-0001", "AP-0002"] }, headers: idem("batch-a") });
    expect(one.status).toBe(201);
    const same = await c.req("POST", "/v1/engine/batch", { key: A.key, body: { invoice_ids: ["AP-0001", "AP-0002"] }, headers: idem("batch-a") });
    expect(same.status).toBe(201);
    expect(same.json).toEqual(one.json);
    const other = await c.req("POST", "/v1/engine/batch", { key: A.key, body: { invoice_ids: ["AP-0001"] }, headers: idem("batch-a") });
    expect(other.status).toBe(422);
    expect(other.json).toMatchObject({ code: "unprocessable", error: expect.stringMatching(/Idempotency-Key/) });
    // The same key on another route is another request too.
    expect((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.key, headers: idem("batch-a") })).status).toBe(422);
    expect(calls.proposeBatch).toBe(1);
  });

  it("deposit: a refusal (4xx) is replayed as it was; another company's same key is its own", async () => {
    let n = 0;
    const calls = stub({ depositIn: async () => (++n === 1 ? { ok: true, deposit_id: "dep_1", status: "settled", amount: "25.00", currency: "USD", settled: true } : { ok: false, reason: "the day's cap is used" }) });
    const a = await c.req("POST", "/v1/engine/deposit", { key: A.session, body: { amount: "25.00" }, headers: idem("dep-1") });
    expect(a).toMatchObject({ status: 201, json: { deposit_id: "dep_1" } });
    expect(await c.req("POST", "/v1/engine/deposit", { key: A.session, body: { amount: "25.00" }, headers: idem("dep-1") })).toMatchObject({ status: 201, json: { deposit_id: "dep_1" } });
    const refused = await c.req("POST", "/v1/engine/deposit", { key: A.session, body: { amount: "25.00" }, headers: idem("dep-2") });
    expect(refused.status).toBe(409);
    const replayed = await c.req("POST", "/v1/engine/deposit", { key: A.session, body: { amount: "25.00" }, headers: idem("dep-2") });
    expect(replayed.status).toBe(409);
    expect(replayed.json.error).toBe(refused.json.error);
    expect(calls.depositIn).toBe(2);
    const B = await c.tenant("idem-other");
    expect((await c.req("POST", "/v1/engine/deposit", { key: B.session, body: { amount: "25.00" }, headers: idem("dep-1") })).status).toBe(409);
    expect(calls.depositIn).toBe(3);
  });

  it("an answer to try again (5xx) is not kept: the same key runs again", async () => {
    let fail = true;
    const calls = stub({ proposeBatch: async () => { if (fail) throw new Error("the stand-in bank fell over"); return { ok: true, proposal: { id: "P-0009" }, planned: ["AP-0001"], not_planned: [] }; } });
    const body = { invoice_ids: ["AP-0001"] };
    expect((await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("retry-me") })).status).toBe(500);
    fail = false;
    const ok = await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("retry-me") });
    expect(ok.status).toBe(201);
    expect(ok.res.headers.get("idempotent-replayed")).toBeNull();
    expect(calls.proposeBatch).toBe(2);
  });

  it("a second request with the key while the first runs is a 409", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const running = new Promise<void>((r) => { started = r; });
    stub({ proposeBatch: async () => { started(); await gate; return { ok: true, proposal: { id: "P-0010" }, planned: ["AP-0001"], not_planned: [] }; } });
    const body = { invoice_ids: ["AP-0001"] };
    const first = c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("slow") });
    await running;
    const second = await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("slow") });
    expect(second.status).toBe(409);
    expect(second.json.error).toMatch(/still running/);
    release();
    expect((await first).status).toBe(201);
  });

  it("a key is kept 24 hours, then forgotten; the daily prune removes it", async () => {
    expect(IDEMPOTENCY_HOURS).toBe(24);
    const calls = stub({ proposeBatch: async () => ({ ok: true, proposal: { id: "P-0011" }, planned: ["AP-0001"], not_planned: [] }) });
    const body = { invoice_ids: ["AP-0001"] };
    await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("day") });
    const row = await c.env.sql.first<{ fingerprint: string; status: number; expires_at: string }>("SELECT fingerprint, status, expires_at FROM idempotency_keys WHERE tenant_id = ? AND key = ?", [A.id, "day"]);
    expect(row).toMatchObject({ fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/), status: 201 });
    c.clock.now = new Date(c.clock.now.getTime() + 23 * 3_600_000);
    await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("day") });
    expect(calls.proposeBatch).toBe(1);
    c.clock.now = new Date(c.clock.now.getTime() + 2 * 3_600_000);
    const later = await c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("day") });
    expect(later.res.headers.get("idempotent-replayed")).toBeNull();
    expect(calls.proposeBatch).toBe(2);
    expect(await pruneIdempotency(c.env.sql, new Date(c.clock.now.getTime() + 25 * 3_600_000))).toBeGreaterThanOrEqual(1);
    expect(await c.env.sql.first("SELECT key FROM idempotency_keys WHERE tenant_id = ?", [A.id])).toBeNull();
  });

  it("a key that is not one (empty, too long, or not printable) is a 400 before anything runs", async () => {
    const calls = stub({ proposeBatch: async () => ({ ok: true, proposal: { id: "P-1" }, planned: [], not_planned: [] }) });
    for (const k of ["", "x".repeat(256), "spaces are not allowed", "é"]) {
      const r = await c.fetch("https://cloud.test/v1/engine/batch", { method: "POST", headers: { authorization: `Bearer ${A.key}`, "content-type": "application/json", "idempotency-key": k }, body: JSON.stringify({ invoice_ids: ["AP-0001"] }) }).catch(() => null);
      if (!r) continue; // a header value fetch itself refuses
      expect({ k, status: r.status }).toEqual({ k, status: 400 });
    }
    expect(calls.proposeBatch ?? 0).toBe(0);
  });

  it("only the money routes and the routes where an agent asks or sends an invoice take it: elsewhere the header is ignored", async () => {
    expect([...IDEMPOTENT_ROUTES].sort()).toEqual(["POST /v1/ai/invoices", "POST /v1/engine/batch", "POST /v1/engine/deposit", "POST /v1/engine/invoices/{id}/pay", "POST /v1/headless/acp/checkout-sessions", "POST /v1/headless/asks", "POST /v1/talk"]);
    const r = await c.req("POST", "/v1/engine/sync", { key: A.session, headers: idem("sync-1") });
    expect(r.status).toBe(200);
    expect(await c.env.sql.first("SELECT key FROM idempotency_keys WHERE tenant_id = ?", [A.id])).toBeNull();
  });
});
