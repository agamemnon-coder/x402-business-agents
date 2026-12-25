// The guard's pass in Purser Cloud keeps going, takes turns and says that it lives (cloud/src/guard.ts, monitor.ts, 24
// Dec): one company's error does not end it for the others, more companies than one pass holds are all looked at within
// two, /v1/health says when no pass finished for twenty minutes, and an incident opens again when it happens again.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GUARD_TENANTS_MAX, guardCron, guardTables, nextTurn } from "../cloud/src/guard.js";
import { cloudHealth } from "../cloud/src/monitor.js";
import type { Sql } from "../cloud/src/store.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud, seq = 0;
const later = (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * 60_000); };
const row = (tenant: string, event: string, subject: string, payload: Record<string, unknown>, ago = 5) => {
  seq++;
  return c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?)",
    [tenant, seq, new Date(c.clock.now.getTime() - ago * 60_000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
};
const incidents = (tenant: string) => c.env.sql.all<{ id: string; severity: string; finding: string }>("SELECT id, severity, finding FROM guard_incidents WHERE tenant_id = ? ORDER BY at", [tenant]);
const health = async () => (await cloudHealth(c.env.sql, c.env.blobs, "v", c.clock.now)).body.guard_ok;
const failedNow = async () => (await cloudHealth(c.env.sql, c.env.blobs, "v", c.clock.now)).body.guard_failed;
/** The database, failing every read of these companies' guard rows (null: of every company's). */
const failingFor = (tenant: string | null, ...more: string[]): Sql => new Proxy(c.env.sql, { get: (s, k) => (k === "all" ? (q: string, p?: unknown[]) => (/FROM guard_actions/.test(q) && (tenant === null || [tenant, ...more].includes(String(p?.[0]))) ? Promise.reject(new Error("disk I/O error")) : s.all(q, p as never)) : (s as unknown as Record<string | symbol, unknown>)[k]) }) as Sql;

beforeEach(async () => { c = testCloud(); seq = 0; await c.tenant("alpha"); });
afterEach(() => c.close());

describe("one company's error does not end the pass for the others", () => {
  it("the first company throws, the second is still looked at; the pass says which one failed", async () => {
    await row("t_aaaaaa1", "payee.changed", "c1", { vendor: "Bakker BV" });
    await row("t_bbbbbb1", "payee.changed", "c1", { vendor: "Bakker BV" });
    const r = await guardCron({ sql: failingFor("t_aaaaaa1") }, c.clock.now);
    expect(r.failed).toEqual(["t_aaaaaa1"]);
    expect(await incidents("t_bbbbbb1")).toHaveLength(1);
    expect(await incidents("t_aaaaaa1")).toHaveLength(0);
    // The next pass, with the database well again, looks at it.
    later(5);
    expect((await guardCron({ sql: c.env.sql }, c.clock.now)).failed).toEqual([]);
    expect(await incidents("t_aaaaaa1")).toHaveLength(1);
  });
});

describe("more companies than one pass holds take turns", () => {
  it("201 companies are all looked at within two passes", async () => {
    const ids = Array.from({ length: GUARD_TENANTS_MAX + 1 }, (_, i) => `t_many${String(i).padStart(4, "0")}`);
    for (const id of ids) await row(id, "payee.changed", "c1", { vendor: "Bakker BV" });
    const seen = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(DISTINCT tenant_id) AS n FROM guard_incidents"))!.n;
    await guardCron({ sql: c.env.sql }, c.clock.now);
    // The company the test made itself has a turn too.
    expect(await seen()).toBeLessThanOrEqual(GUARD_TENANTS_MAX);
    later(5);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    expect(await seen()).toBe(GUARD_TENANTS_MAX + 1);
  }, 100_000);
});

describe("where a pass starts", () => {
  it("after the last company looked at, then from the start; a company that left does not stop it", () => {
    const all = ["t_a", "t_b", "t_c", "t_d"];
    expect(nextTurn(all, null, 2)).toEqual(["t_a", "t_b"]);
    expect(nextTurn(all, "t_b", 3)).toEqual(["t_c", "t_d", "t_a"]);
    expect(nextTurn(all, "t_bb", 2)).toEqual(["t_c", "t_d"]);
    expect(nextTurn(all, "t_z", 9)).toEqual(all);
    expect(nextTurn([], "t_b", 2)).toEqual([]);
  });
});

describe("the heartbeat, one true or false in /v1/health", () => {
  it("false before the first pass, true after one, false when none finished for twenty minutes; the site itself stays up", async () => {
    expect(await health()).toBe(false);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    expect(await health()).toBe(true);
    later(19);
    expect(await health()).toBe(true);
    later(2);
    expect(await health()).toBe(false);
    const h = await cloudHealth(c.env.sql, c.env.blobs, "v", c.clock.now);
    expect(h.status).toBe(200);
    expect(h.body.ok).toBe(true);
  });
  it("a pass that failed for every company with something to read is no heartbeat", async () => {
    await row("t_aaaaaa1", "payee.changed", "c1", { vendor: "Bakker BV" });
    const r = await guardCron({ sql: failingFor(null) }, c.clock.now);
    expect(r.failed).toEqual(["t_aaaaaa1"]);
    expect(await health()).toBe(false);
  });
  // A calm company (an ordinary sign-in, no finding) and one with a finding.
  const calm = (id: string) => row(id, "proposal.approved", "P-1", { method: "passkey" });
  const alarmed = (id: string) => row(id, "payee.changed", "c1", { vendor: "Bakker BV" });
  it("half or more of the companies fail, and the one that finished has a finding: no heartbeat", async () => {
    for (const id of ["t_aaaaaa1", "t_aaaaaa2", "t_aaaaaa3", "t_bbbbbb1"]) await alarmed(id);
    const r = await guardCron({ sql: failingFor("t_aaaaaa1", "t_aaaaaa2", "t_aaaaaa3") }, c.clock.now);
    expect(r.failed).toHaveLength(3);
    expect(r.report.tenants).toHaveLength(1);
    expect(await health()).toBe(false);
    expect(await failedNow()).toBe(3);
  });
  it("one company fails and the others are calm: a heartbeat, and the count of one says that somebody is not guarded", async () => {
    await alarmed("t_aaaaaa1");
    for (const id of ["t_bbbbbb1", "t_bbbbbb2"]) await calm(id);
    const r = await guardCron({ sql: failingFor("t_aaaaaa1") }, c.clock.now);
    expect(r.failed).toEqual(["t_aaaaaa1"]);
    expect(r.report.tenants).toEqual([]);
    expect(await health()).toBe(true);
    expect(await failedNow()).toBe(1);
    later(5);
    await guardCron({ sql: c.env.sql }, c.clock.now);
    expect(await failedNow()).toBe(0);
  });
  it("the route says it, and names no company", async () => {
    c.clock.now = new Date();
    await guardCron({ sql: c.env.sql }, c.clock.now);
    const r = await c.req("GET", "/v1/health", { key: null });
    expect(r.json.guard_ok).toBe(true);
    expect(r.json.guard_failed).toBe(0);
    expect(JSON.stringify(r.json)).not.toMatch(/"t_/);
  });
});

describe("an incident opens again when it happens again, and says how bad it became", () => {
  const T = "t_aaaaaa1";
  const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);
  it("medium becomes high: the same incident, now high", async () => {
    await row(T, "payee.changed", "c1", { vendor: "Bakker BV" });
    await pass();
    expect((await incidents(T)).map((i) => i.severity)).toEqual(["medium"]);
    later(5);
    await row(T, "proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }, 1);
    await pass();
    expect((await incidents(T)).filter((i) => i.finding.startsWith("bank-details")).map((i) => i.severity)).toEqual(["high"]);
  });
  it("still going on the next day: one incident, not a new one each day", async () => {
    for (let h = 0; h < 40; h += 8) { await row(T, "notary.unavailable", "n", {}, 1); await pass(); later(8 * 60); }
    expect(await incidents(T)).toHaveLength(1);
  });
  it("quiet for more than a day, then again: a second incident", async () => {
    await row(T, "payee.changed", "c1", { vendor: "Bakker BV" });
    await pass();
    later(3 * 24 * 60);
    await row(T, "payee.changed", "c2", { vendor: "Bakker BV" });
    await pass();
    expect(await incidents(T)).toHaveLength(2);
  });
});

describe("a database from before 24 December", () => {
  it("gets the new columns, once, and keeps its rows", async () => {
    await c.env.sql.run("DROP TABLE IF EXISTS guard_actions");
    await c.env.sql.run("DROP TABLE IF EXISTS guard_incidents");
    await c.env.sql.run("CREATE TABLE guard_actions (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, finding TEXT NOT NULL, why TEXT NOT NULL, origin TEXT NOT NULL, status TEXT NOT NULL, undone_by TEXT, undone_at TEXT, PRIMARY KEY (tenant_id, id))");
    await c.env.sql.run("CREATE TABLE guard_incidents (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, finding TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY (tenant_id, id))");
    await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES ('t_aaaaaa1', 'ga_old', ?, 'freeze_payee', 'bakker-bv', 'f', 'w', 'detector', 'active')", [c.clock.now.toISOString()]);
    await guardTables(c.env.sql);
    await guardTables(c.env.sql);
    expect(await c.env.sql.first("SELECT id, severity, since, told FROM guard_actions")).toEqual({ id: "ga_old", severity: null, since: null, told: null });
    await row("t_aaaaaa1", "payee.changed", "c1", { vendor: "Bakker BV" });
    await guardCron({ sql: c.env.sql }, c.clock.now);
    expect(await incidents("t_aaaaaa1")).toHaveLength(1);
  });
});
