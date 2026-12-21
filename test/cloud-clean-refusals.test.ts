// 21 Dec 2026: purser-cloud logged about 33 internal_error events a day beside its request events. A sweep of every
// route with what scanners and bots send (no query, no key, malformed bodies and percent-encoding, odd methods) found
// the 500s: the agent-pass public routes read ?company= with a zod parse that threw (GET /v1/agents/trust, /vc,
// /status-list, /receipts with no query), and /card/%ZZ threw a URIError outside the handler's catch. Each is now a
// clean 4xx; and a transient D1 error on a plain SELECT is retried once, never on a write (cloud/src/store.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { d1Sql, isReadOnlySelect, isTransientD1Error, type D1Like } from "../cloud/src/store.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
let internal: string[];
beforeEach(() => {
  c = testCloud();
  internal = [];
  vi.spyOn(console, "error").mockImplementation((line: unknown) => { if (String(line).includes("internal_error")) internal.push(String(line)); });
});
afterEach(() => { vi.restoreAllMocks(); c.close(); });

describe("what scanners send is answered 4xx, never a 500 internal_error", () => {
  it("the agent-pass public routes without ?company=, or with one that is no company's address: 400", async () => {
    for (const path of ["/v1/agents/trust", "/v1/agents/vc", "/v1/agents/status-list", "/v1/agents/receipts"]) {
      for (const q of ["", "?company=", "?company=%3Cscript%3E", "?company=A"]) {
        const r = await c.req("GET", `${path}${q}`);
        expect({ path, q, status: r.status, json: r.json }).toMatchObject({ path, q, status: 400, json: { error: "?company= must be a company's address (its slug)", code: "company" } });
      }
    }
    // A well-formed address of no company is still the route's own answer, not a 400 or a 500.
    expect((await c.req("GET", "/v1/agents/trust?company=nobody-here")).status).toBeLessThan(500);
    expect(internal).toEqual([]);
  });

  it("a phone-card link that is not valid percent-encoding: the card's own 404, by GET and by HEAD", async () => {
    for (const method of ["GET", "HEAD"]) {
      const r = await c.fetch("https://cloud.test/card/%ZZ", { method });
      expect({ method, status: r.status }).toEqual({ method, status: 404 });
    }
    expect(internal).toEqual([]);
  });

  it("unknown routes are 404, a wrong method 405 with Allow, a body that is no JSON or does not fit 400, a path that is no percent-encoding 400", async () => {
    expect((await c.req("GET", "/v1/wp-login.php")).status).toBe(404);
    expect((await c.req("GET", "/v1/.env")).status).toBe(404);
    const wrong = await c.req("DELETE", "/v1/auth/challenge");
    expect(wrong.status).toBe(405);
    expect(wrong.res.headers.get("allow")).toBe("POST");
    expect(await c.req("POST", "/v1/auth/challenge", { raw: "{not json" })).toMatchObject({ status: 400, json: { error: "the body is not JSON" } });
    expect(await c.req("POST", "/v1/auth/challenge", { raw: "[]" })).toMatchObject({ status: 400 });
    expect((await c.req("GET", "/v1/kya/%ZZ/x")).status).toBe(400);
    expect(internal).toEqual([]);
  });
});

/** A D1 stand-in whose statements fail with `errors` in turn, then answer `rows`; it counts the calls. */
function flakyD1(errors: Error[], rows: unknown[] = [{ n: 1 }]): D1Like & { calls: string[] } {
  const calls: string[] = [];
  const next = async <T>(sql: string, v: T): Promise<T> => { calls.push(sql); const e = errors.shift(); if (e) throw e; return v; };
  const stmt = (sql: string) => ({ bind: () => stmt(sql), all: <T>() => next(sql, { results: rows as T[] }), first: <T>() => next(sql, (rows[0] ?? null) as T), run: () => next(sql, { meta: { changes: 1 } }) });
  return { calls, prepare: stmt, batch: async () => [], exec: async () => undefined };
}
const lost = () => new Error("D1_ERROR: Network connection lost.");

describe("D1: one bounded retry with jitter, for a plain SELECT after a transient error only", () => {
  const waits: number[] = [];
  const retry = { sleep: async (ms: number) => { waits.push(ms); }, random: () => 0.5 };
  beforeEach(() => { waits.length = 0; });

  it("names the transient errors and the reads", () => {
    expect(isTransientD1Error(lost())).toBe(true);
    expect(isTransientD1Error(new Error("D1_ERROR: Durable Object storage caused object to be reset"))).toBe(true);
    expect(isTransientD1Error(new Error("D1_ERROR: UNIQUE constraint failed: payouts.request_id"))).toBe(false);
    expect(isReadOnlySelect("SELECT * FROM tenants WHERE id = ?")).toBe(true);
    expect(isReadOnlySelect("  select 1;")).toBe(true);
    for (const w of ["INSERT INTO payouts (id, status) VALUES (?, 'SUBMITTING')", "UPDATE payouts SET status = 'SUBMITTED'", "INSERT INTO c (k, n) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n", "DELETE FROM x", "WITH a AS (SELECT 1) INSERT INTO b SELECT * FROM a", "SELECT 1; DELETE FROM x"]) expect({ w, read: isReadOnlySelect(w) }).toEqual({ w, read: false });
  });

  it("a SELECT that lost its connection once is asked again, after 25 to 125 ms, and answers", async () => {
    const db = flakyD1([lost()]);
    const sql = d1Sql(db, retry);
    expect(await sql.first("SELECT n FROM t WHERE k = ?", ["a"])).toEqual({ n: 1 });
    expect(db.calls).toHaveLength(2);
    expect(waits).toEqual([75]);
    const db2 = flakyD1([lost()]);
    expect(await d1Sql(db2, { ...retry, random: () => 0.999 }).all("SELECT n FROM t")).toEqual([{ n: 1 }]);
    expect(waits[1]).toBeLessThanOrEqual(125);
    expect(waits[1]).toBeGreaterThanOrEqual(25);
  });

  it("refuses a second retry: two losses in a row are thrown", async () => {
    const db = flakyD1([lost(), lost()]);
    await expect(d1Sql(db, retry).first("SELECT n FROM t")).rejects.toThrow(/Network connection lost/);
    expect(db.calls).toHaveLength(2);
  });

  it("never retries a write, even one that returns rows, nor any read after an error that is not transient", async () => {
    const insert = flakyD1([lost()]);
    await expect(d1Sql(insert, retry).run("INSERT INTO payouts (id, status) VALUES (?, 'SUBMITTING')", ["p1"])).rejects.toThrow(/Network connection lost/);
    expect(insert.calls).toHaveLength(1);
    const returning = flakyD1([lost()]);
    await expect(d1Sql(returning, retry).first("INSERT INTO c (k, n) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n", ["k"])).rejects.toThrow(/Network connection lost/);
    expect(returning.calls).toHaveLength(1);
    const batch = flakyD1([]);
    const s = d1Sql(batch, retry);
    await s.batch([{ sql: "UPDATE x SET y = 1" }]);
    const other = flakyD1([new Error("D1_ERROR: no such table: x")]);
    await expect(d1Sql(other, retry).all("SELECT * FROM x")).rejects.toThrow(/no such table/);
    expect(other.calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});
