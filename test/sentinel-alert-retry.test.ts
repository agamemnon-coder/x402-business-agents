// A guard message that reached nobody is not told: it is tried again, once an hour, until one channel takes it. Breaks if
// the record of the message, written before it is sent, keeps the finding quiet for a day though the sending failed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { cloudPort, guardCron } from "../cloud/src/guard.js";
import { openDb } from "../src/db/open.js";
import { runnerGuardPass } from "../src/guard/runner.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const START = new Date("2026-12-04T09:01:00.000Z"), at = (min: number) => new Date(START.getTime() + min * 60_000);

describe("on the runner", () => {
  const world = () => { const db = openDb(":memory:"); audit(db, "awx-executor", "payee.changed", "c-1", { vendor: "Molen BV" }, at(-10)); audit(db, "treasury", "proposal.created", "P-1", { vendor: "Molen BV", proposal_id: "P-1", agent: "treasury" }, at(-5)); return db; };
  const told = async (db: ReturnType<typeof world>, min: number, up: boolean) => { let n = 0; await runnerGuardPass(db, { now: at(min), run: null, alert: async () => { n++; if (!up) throw new Error("no route to the channel"); } }); return n; };
  it("a message whose channel failed is sent again after an hour, not every pass; one that arrived is not", async () => {
    const db = world();
    expect([await told(db, 0, false), await told(db, 5, false), await told(db, 55, false)]).toEqual([1, 0, 0]);
    expect([await told(db, 61, false), await told(db, 66, true), await told(db, 122, true), await told(db, 127, true), await told(db, 200, true)]).toEqual([1, 0, 1, 0, 0]);
  });
  it("a ledger made before this keeps its records, and what was told in it stays told", async () => {
    const db = openDb(":memory:"); db.prepare("CREATE TABLE guard_actions (id TEXT PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, finding TEXT NOT NULL, setting TEXT, why TEXT NOT NULL, origin TEXT NOT NULL)").run();
    for (const x of ["awx-executor payee.changed c-1", "treasury proposal.created P-1"]) { const [who, event, id] = x.split(" ") as [string, string, string]; audit(db, who as never, event, id, { vendor: "Molen BV", proposal_id: "P-1" }, at(-5)); }
    expect(await told(db, 0, true)).toBe(1); expect(await told(db, 70, true)).toBe(0);
  });
  it("no channel set: recorded as before, nothing tried again and again", async () => {
    const db = world(); for (const min of [0, 61, 122]) await runnerGuardPass(db, { now: at(min), run: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM guard_actions WHERE action = 'alert_owners'").get()).toEqual({ n: 1 });
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, up = false, seq = 910_000;
  const mails: string[] = [];
  const event = (t: TestTenant, kind: string, min: number, payload: object) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', ?, NULL, ?, ?, ?)", [t.id, ++seq, at(min).toISOString(), kind, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
  const pass = async (min: number) => { const n = mails.length; c.clock.now = at(min); await guardCron({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now); return mails.length - n; };
  const rows = async (t: TestTenant) => (await cloudPort({ sql: c.env.sql }, () => c.clock.now).recent(t.id, "2026-12-04")).filter((r) => r.action === "alert_owners").map((r) => r.status);
  const target = async (t: TestTenant) => expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: "owner@example.com" } })).status).toBe(201);
  beforeAll(async () => {
    c = testCloud({ engine: true, tryIt: {} }); c.clock.now = at(-60); c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
    c.env.alerts = { email: { name: "stand-in", async send(m: { subject: string }) { if (!up) return { ok: false, status: 503, retryable: false }; mails.push(m.subject); return { ok: true, status: 200, retryable: false, providerRef: `em_${mails.length}` }; } }, testMoney: true };
    A = await c.tenant("retryco"); await target(A); mails.length = 0;
    await event(A, "payee.changed", -10, { vendor: "Molen BV" }); await event(A, "proposal.created", -5, { vendor: "Molen BV", proposal_id: "P-1" });
  });
  afterAll(() => c.close());
  it("nobody reached: recorded as failed, tried again in an hour, then told once", async () => {
    up = false; expect(await pass(0)).toBe(0); expect(await rows(A)).toEqual(["failed"]);
    up = true; expect(await pass(5)).toBe(0); expect(await pass(61)).toBe(1); expect(await rows(A)).toEqual(["failed", "done"]);
    for (const min of [66, 125, 190]) expect(await pass(min), `minute ${min}`).toBe(0);
  });
  it("over the hour's cap: not told, so tried again when the next hour has room", async () => {
    const B = await c.tenant("cappedco"); await target(B); const n = at(200);
    await event(B, "payee.changed", 190, { vendor: "Kade BV" }); await event(B, "proposal.created", 195, { vendor: "Kade BV", proposal_id: "P-9" });
    const { withinRate } = await import("../cloud/src/auth.js"), { ALERTS_PER_HOUR } = await import("../cloud/src/alerts.js");
    for (let i = 0; i < ALERTS_PER_HOUR; i++) await withinRate(c.env.sql, `guard:${B.id}`, n, { windowSec: 3600, max: ALERTS_PER_HOUR });
    expect(await pass(200)).toBe(0); expect(await rows(B)).toEqual(["failed"]); expect(await pass(261)).toBe(1); expect(await rows(B)).toEqual(["failed", "done"]);
  });
  it("a message about a finding that turned critical in the same hour is delivered, and its failure is its own", async () => {
    const E = await c.tenant("growco"); await target(E); up = true;
    const port = cloudPort({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now), f = { id: "anomaly-score:x:proposal:P-5", kind: "anomaly-score" as const, tenant: E.id, severity: "high" as "high" | "critical", at: at(280).toISOString(), subject: {}, count: 1, evidence: [], summary: "s", synthetic: false };
    const tell = async (min: number, severity: "high" | "critical") => { c.clock.now = at(min); const n = mails.length; await port.alertOwners(E.id, { action: "alert_owners", tenant: E.id, target: E.id, finding: f.id, why: "w", from: "detector" }, { ...f, severity }); return mails.length - n; };
    expect(await tell(280, "high")).toBe(1); up = false; expect(await tell(290, "critical")).toBe(0); expect(await rows(E)).toEqual(["done", "failed"]);
    up = true; expect(await tell(355, "critical")).toBe(1); expect(await rows(E)).toEqual(["done", "failed", "done"]);
  });
  it("tried again within the hour, or broken off half way: not taken for told", async () => {
    const F = await c.tenant("brokenco"); await target(F); const n0 = mails.length, f = { id: "tamper:x:1", kind: "signed-terms-tamper" as const, tenant: F.id, severity: "critical" as const, at: at(500).toISOString(), subject: {}, count: 1, evidence: [], summary: "s", synthetic: false };
    const tell = async (min: number, sql = c.env.sql) => { c.clock.now = at(min); await cloudPort({ sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now).alertOwners(F.id, { action: "alert_owners", tenant: F.id, target: F.id, finding: f.id, why: "w", from: "detector" }, f); };
    const breaks = (what: RegExp) => new Proxy(c.env.sql, { get: (s, k) => { const v = (s as unknown as Record<string | symbol, unknown>)[k]; return typeof v === "function" ? (q: unknown, ...p: unknown[]) => (typeof q === "string" && what.test(q) ? Promise.reject(new Error("timeout")) : (v as (...x: unknown[]) => unknown).call(s, q, ...p)) : v; } }) as typeof c.env.sql;
    up = false; await tell(500); await tell(510); expect(await rows(F)).toEqual(["failed", "failed"]);
    up = true; await tell(520, breaks(/INTO rate_hits/i)); expect(await rows(F)).toEqual(["failed", "failed", "failed"]); // claimed, then the counter broke
    await tell(530, breaks(/FROM alert_targets/i)); expect(await rows(F)).toHaveLength(3); // never begun: no record, so the next pass tries
    expect(mails).toHaveLength(n0); await tell(535); expect(mails).toHaveLength(n0 + 1); expect((await rows(F)).at(-1)).toBe("done");
  });
  it("a flood of other messages never uses up a critical one's place", async () => {
    const G = await c.tenant("floodco"); await target(G); up = true; const n = at(700), n0 = mails.length; c.clock.now = n;
    const { withinRate } = await import("../cloud/src/auth.js"), { ALERTS_PER_HOUR } = await import("../cloud/src/alerts.js");
    for (let i = 0; i < ALERTS_PER_HOUR; i++) await withinRate(c.env.sql, `guard:${G.id}`, n, { windowSec: 3600, max: ALERTS_PER_HOUR });
    await cloudPort({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now).alertOwners(G.id, { action: "alert_owners", tenant: G.id, target: G.id, finding: "x:1", why: "w", from: "detector" }, { id: "x:1", kind: "signed-terms-tamper", tenant: G.id, severity: "critical", at: n.toISOString(), subject: {}, count: 1, evidence: [], summary: "s", synthetic: false });
    expect(mails).toHaveLength(n0 + 1);
  });
  it("high and critical in the same five minutes: both delivered", async () => {
    const H = await c.tenant("quickco"); await target(H); up = true; const n0 = mails.length, f = { id: "anomaly-score:x:proposal:P-6", kind: "anomaly-score" as const, tenant: H.id, at: at(800).toISOString(), subject: {}, count: 1, evidence: [], summary: "s", synthetic: false };
    for (const [sec, severity] of [[3, "high"], [290, "critical"]] as const) { c.clock.now = new Date(Date.parse("2026-12-04T22:20:00.000Z") + sec * 1000); await cloudPort({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now).alertOwners(H.id, { action: "alert_owners", tenant: H.id, target: H.id, finding: f.id, why: "w", from: "detector" }, { ...f, severity }); }
    expect(mails).toHaveLength(n0 + 2); expect(await rows(H)).toEqual(["done", "done"]);
  });
  it("a full cap, pass after pass: its message goes once, not every five minutes", async () => {
    const K = await c.tenant("fullco"); await target(K); up = true; mails.length = 0;
    for (let i = 0; i < 14; i++) await event(K, "anomaly.scored", 899, { proposal_id: `P-${30 + i}`, agent: "payer", score: 0.8 });
    for (let min = 900; min < 1020; min += 5) await pass(min);
    const said = (await c.env.sql.all<{ finding: string }>("SELECT finding FROM guard_actions WHERE tenant_id = ? AND action = 'alert_owners'", [K.id])).map((r) => r.finding);
    expect(said.filter((x) => x.includes(":capped:"))).toHaveLength(1); expect(new Set(said).size).toBe(said.length); expect(mails.length).toBe(said.length); expect(said.length).toBeGreaterThan(5);
  });
  it("a company with no alert target: recorded once, not tried every hour", async () => {
    const D = await c.tenant("quietco");
    await event(D, "payee.changed", 290, { vendor: "Dok BV" }); await event(D, "proposal.created", 295, { vendor: "Dok BV", proposal_id: "P-8" });
    for (const min of [300, 361, 422]) await pass(min); expect(await rows(D)).toEqual(["done"]);
  });
});
