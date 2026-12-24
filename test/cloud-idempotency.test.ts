// Idempotency-Key on the engine's money routes (cloud/src/idempotency.ts): POST /v1/engine/invoices/{id}/pay,
// /v1/engine/batch and /v1/engine/deposit. Per company and key, for 24 hours, in D1 with the request's fingerprint: the
// same key and body replays the first answer's status and body (the engine is not asked again); the same key with
// another body is a 422; an answer the client should try again (a 5xx, a 429) is not kept. npm run test:d1 runs it on D1.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { fieldKeyring, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import { rotateTenantDek } from "../cloud/src/tenantDek.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { fingerprintOf, IDEMPOTENCY_HOURS, pruneIdempotency } from "../cloud/src/idempotency.js";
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
    stub({ proposeBatch: async () => { await gate; return { ok: true, proposal: { id: "P-0010" }, planned: ["AP-0001"], not_planned: [] }; } });
    const body = { invoice_ids: ["AP-0001"] };
    const first = c.req("POST", "/v1/engine/batch", { key: A.key, body, headers: idem("slow") });
    await new Promise((r) => setTimeout(r, 50));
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
    expect(row).toMatchObject({ fingerprint: expect.stringMatching(/^h1:[A-Za-z0-9_-]{43}$/), status: 201 });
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

  describe("the kept answer", () => {
    const body = { invoice_ids: ["AP-0001"] };
    const answer = { ok: true, proposal: { id: "P-0012", payee: "Bergtex GmbH", amount: "1412.07" }, planned: ["AP-0001"], not_planned: [] };
    const batch = (k: string, t = A, b: unknown = body) => c.req("POST", "/v1/engine/batch", { key: t.key, body: b, headers: idem(k) });
    const row = (k: string, t = A) => c.env.sql.first<{ fingerprint: string; status: number | null; body: string | null; created_at: string }>("SELECT * FROM idempotency_keys WHERE tenant_id = ? AND key = ?", [t.id, k]);
    const set = (k: string, col: "body" | "status" | "created_at" | "fingerprint", v: unknown, t = A) => c.env.sql.run(`UPDATE idempotency_keys SET ${col} = ? WHERE tenant_id = ? AND key = ?`, [v as string, t.id, k]);
    /** The same key again: handled, not shown, and the engine not asked. */
    const refused = async (k: string, calls: Record<string, number>, t = A) => {
      const before = calls.proposeBatch;
      const r = await batch(k, t);
      expect([r.status, r.json.error]).toEqual([409, expect.stringContaining("already handled")]);
      expect(JSON.stringify(r.json)).not.toMatch(/Bergtex|1412/);
      expect(calls.proposeBatch).toBe(before);
    };

    it("stands sealed, its fingerprint is no plain SHA-256, and it is replayed byte for byte", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      const first = await batch("s-1"), r = (await row("s-1"))!;
      expect(r.body).toMatch(/^sealed1:v4\./);
      expect(JSON.stringify(r)).not.toMatch(/Bergtex|1412|P-0012/);
      expect(r.fingerprint).not.toContain(createHash("sha256").update(`POST /v1/engine/batch\n${JSON.stringify(body)}`).digest("hex"));
      const again = await batch("s-1");
      expect([again.status, again.json]).toEqual([first.status, first.json]);
      // Another company's same request has another fingerprint.
      const B = await c.tenant("idem-b");
      await batch("s-1", B);
      expect((await row("s-1", B))!.fingerprint).not.toBe(r.fingerprint);
      expect(calls.proposeBatch).toBe(2);
    });

    it("another row's, another company's, a changed or a plain one is refused, and nothing runs again", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      const B = await c.tenant("idem-b");
      for (const [k, t] of [["r-1", A], ["r-2", A], ["r-1", B]] as const) expect((await batch(k, t)).status).toBe(201);
      const own = (await row("r-1"))!.body!;
      const last = own.slice(0, -4) + (own.at(-4) === "A" ? "B" : "A") + own.slice(-3);
      for (const bad of [(await row("r-2"))!.body, (await row("r-1", B))!.body, last, own.slice(0, -10), "sealed1:", own.slice("sealed1:".length), JSON.stringify({ ok: true, proposal: { id: "P-FORGED" } }), "", null]) {
        await set("r-1", "body", bad);
        await refused("r-1", calls);
      }
      // Its own again, but under another status: the status is bound too.
      await set("r-1", "body", own);
      await set("r-1", "status", 200);
      await refused("r-1", calls);
      await set("r-1", "status", 201);
      expect((await batch("r-1")).res.headers.get("idempotent-replayed")).toBe("true");
      expect(calls.proposeBatch).toBe(3);
    });

    it("when it cannot be sealed the first answer still goes out, and the key is never let go: not after a minute, not after an hour", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      useFieldKey(null);
      try {
        const first = await batch("n-1");
        expect([first.status, first.json]).toMatchObject([201, { proposal: { id: "P-0012" } }]);
        expect(await row("n-1")).toMatchObject({ status: 201, body: null });
        await refused("n-1", calls);
        c.clock.now = new Date(c.clock.now.getTime() + 20 * 60_000);
        await refused("n-1", calls);
      } finally { useFieldKey(undefined); }
      await refused("n-1", calls);
      expect(calls.proposeBatch).toBe(1);
    });

    it("the company's data key lost: handled, not shown, not run again", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      await batch("k-1");
      await c.env.sql.run("DELETE FROM tenant_deks WHERE tenant_id = ?", [A.id]);
      await refused("k-1", calls);
    });

    it("that it was handled is written before the sealing, which may never end", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      const sql = c.env.sql, seen: string[] = [];
      c.env.sql = new Proxy(sql, { get: (t, m) => {
        const f = Reflect.get(t, m) as unknown;
        if (m !== "run") return typeof f === "function" ? (f as (...a: unknown[]) => unknown).bind(t) : f;
        return async (q: string, p?: unknown[]) => {
          if (q.startsWith("UPDATE idempotency_keys")) seen.push(q.includes("SET status") ? "handled" : "answer");
          if (q.startsWith("UPDATE idempotency_keys SET body")) throw new Error("the database went away");
          return (t.run as (q: string, p?: unknown[]) => unknown)(q, p);
        };
      } });
      try { expect((await batch("o-1")).status).toBe(201); } finally { c.env.sql = sql; }
      expect(seen).toEqual(["handled", "answer"]);
      c.clock.now = new Date(c.clock.now.getTime() + 20 * 60_000);
      await refused("o-1", calls);
    });

    describe("a request that takes longer than the five minutes a key is held", () => {
      const wait = () => { let go!: (v: unknown) => void, fail!: (e: Error) => void; const p = new Promise((a, b) => { go = a; fail = b; }); return { p, go, fail }; };
      const minutes = (n: number) => { c.clock.now = new Date(c.clock.now.getTime() + n * 60_000); };
      const asked = async (calls: Record<string, number>, n: number) => { for (let i = 0; i < 500 && (calls.proposeBatch ?? 0) < n; i++) await new Promise((r) => setTimeout(r, 2)); expect(calls.proposeBatch).toBe(n); };

      it("answers while another is about to take its key over: that one gets the answer, and nothing runs again", async () => {
        const slow = wait(), calls = stub({ proposeBatch: () => slow.p }), sql = c.env.sql;
        const first = batch("l-1");
        await asked(calls, 1);
        minutes(6);
        // Between the second request's reading of the row and its DELETE, the first one answers.
        c.env.sql = new Proxy(sql, { get: (t, m) => {
          const f = Reflect.get(t, m) as unknown;
          if (m !== "run") return typeof f === "function" ? (f as (...a: unknown[]) => unknown).bind(t) : f;
          return async (q: string, p?: unknown[]) => {
            if (q.startsWith("DELETE FROM idempotency_keys")) { slow.go(answer); await first; }
            return (t.run as (q: string, p?: unknown[]) => unknown)(q, p);
          };
        } });
        let second;
        try { second = await batch("l-1"); } finally { c.env.sql = sql; }
        expect([second.status, second.res.headers.get("idempotent-replayed"), second.json]).toEqual([201, "true", (await first).json]);
        expect(calls.proposeBatch).toBe(1);
      });

      it("fails after another took its key over: the other keeps the key while it runs", async () => {
        const one = wait(), two = wait(), turns = [one, two];
        const calls = stub({ proposeBatch: () => turns.shift()!.p });
        const first = batch("l-2");
        await asked(calls, 1);
        minutes(6);
        const second = batch("l-2");
        await asked(calls, 2);
        one.fail(new Error("the engine went away"));
        expect((await first).status).toBeGreaterThanOrEqual(500);
        const third = await batch("l-2");
        expect([third.status, third.json.error]).toEqual([409, expect.stringContaining("still running")]);
        two.go(answer);
        expect((await second).status).toBe(201);
        expect((await batch("l-2")).res.headers.get("idempotent-replayed")).toBe("true");
        expect(calls.proposeBatch).toBe(2);
      });
    });

    it("a row from before is read until it expires; after the session secret changed the same request is still the same", async () => {
      const calls = stub({ proposeBatch: async () => answer });
      const plain = createHash("sha256").update(`POST /v1/engine/batch\n${JSON.stringify(body)}`).digest("hex");
      const at = c.clock.now.toISOString(), end = new Date(c.clock.now.getTime() + 3_600_000).toISOString();
      await c.env.sql.run("INSERT INTO idempotency_keys (tenant_id, key, route, fingerprint, status, content_type, body, created_at, expires_at) VALUES (?, 'old', 'POST /v1/engine/batch', ?, 201, 'application/json', '{\"ok\":true,\"proposal\":{\"id\":\"P-OLD\"}}', ?, ?)", [A.id, plain, at, end]);
      expect((await batch("old")).json).toEqual({ ok: true, proposal: { id: "P-OLD" } });
      expect((await batch("old", A, { invoice_ids: ["AP-0002"] })).status).toBe(422);
      expect(calls.proposeBatch ?? 0).toBe(0);
      const who = { tenantId: "t_x", secret: "a".repeat(40) }, turned = { tenantId: "t_x", secret: "b".repeat(40), previous: "a".repeat(40) };
      expect((await fingerprintOf(turned, "POST", "/x", "{}")).before).toContain((await fingerprintOf(who, "POST", "/x", "{}")).now);
    });

    it("the daily job keeps the retired data key a kept answer still needs, and lets it go after", async () => {
      stub({ proposeBatch: async () => answer });
      await batch("d-1");
      const ring = (await fieldKeyring())!, id = (await row("d-1"))!.body!.split(".")[1]!;
      await rotateTenantDek(c.env.sql, ring, A.id, "fields", new Date(c.clock.now.getTime() - 3 * 86_400_000));
      const there = async () => (await c.env.sql.first("SELECT id FROM tenant_deks WHERE tenant_id = ? AND id = ?", [A.id, id])) !== null;
      await resealAll(c.env.sql, c.clock.now);
      expect(await there()).toBe(true);
      expect((await batch("d-1")).res.headers.get("idempotent-replayed")).toBe("true");
      await pruneIdempotency(c.env.sql, new Date(c.clock.now.getTime() + 25 * 3_600_000));
      await resealAll(c.env.sql, c.clock.now);
      expect(await there()).toBe(false);
    });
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

  it("only the money routes take it: elsewhere the header is ignored", async () => {
    const r = await c.req("POST", "/v1/engine/sync", { key: A.session, headers: idem("sync-1") });
    expect(r.status).toBe(200);
    expect(await c.env.sql.first("SELECT key FROM idempotency_keys WHERE tenant_id = ?", [A.id])).toBeNull();
  });
});
