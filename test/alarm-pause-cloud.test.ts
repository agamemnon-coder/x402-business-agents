// The alarm pause in Purser Cloud (X-PLAN-053; src/policy/alarmPause.ts, cloud/src/guard.ts, src/engine/host.ts
// alarmPause): the Worker's guard arms it in the company's engine on a critical alarm and tells the owners; the card desk
// refuses while it stands; only an owner's undo with a fresh passkey assertion lifts it early, and the engine checks that
// proof again (this company's, an owner's, fresh, naming the standing pause). Refusals first. The cloud's routes and the
// engine in this process, a software passkey, stand-in alert targets; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudPort, guardCron, undoGuard } from "../cloud/src/guard.js";
import type { GuardFinding } from "../src/guard/types.js";
import type { PasskeyProof } from "../src/guard/undo.js";
import type { Sql } from "../cloud/src/store.js";
import { signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { stepUpIssuedAt } from "../cloud/src/stepUp.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const mails: string[] = [];
const engineOf = (t: TestTenant) => c.env.engine!(t.id);
const pauseRow = async (t: TestTenant) => c.env.sql.first<{ id: string; target: string; status: string }>("SELECT id, target, status FROM guard_actions WHERE tenant_id = ? AND action = 'alarm_pause' ORDER BY at DESC LIMIT 1", [t.id]);
const proof = (o: Partial<PasskeyProof> = {}): PasskeyProof => ({ kind: "passkey", tenant: A.id, person: A.owner, verified_at: c.clock.now.toISOString(), role: "owner", ...o });
const critical = async (t: TestTenant, seq: number, kind = "pq.verify_disagreement") =>
  c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', ?, NULL, ?, ?, ?)",
    [t.id, seq, new Date(c.clock.now.getTime() - 60_000).toISOString(), kind, JSON.stringify({ code: kind, alg: "ML-DSA-65", where: "approval" }), "0".repeat(64), String(seq).padStart(64, "0")]);

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {} });
  // The engine in this process reads the wall clock (as in production, where the Worker and the engine share it): the
  // cloud's test clock is set to it, so the owner's proof is as fresh to the engine as to the route.
  c.clock.now = new Date();
  c.env.retryDelayMs = 0;
  c.env.outbound = async () => new Response("{}", { status: 200 });
  c.env.alerts = { email: { name: "stand-in", async send(m: { subject: string }) { mails.push(m.subject); return { ok: true, status: 200, retryable: false, providerRef: `em_${mails.length}` }; } }, testMoney: true };
  A = await c.tenant("pauseco");
  B = await c.tenant("otherco");
  // The guard's messages are in the company's language (Dutch unless it says otherwise).
  await c.env.sql.run("UPDATE tenants SET language = 'en'");
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "owner@example.com" } })).status).toBe(201);
});
afterAll(() => c.close());

describe("armed by the guard in the company's engine, the owners told", () => {
  it("a critical alarm pauses the engine's payments, leaves the CFO's stop alone, and alerts once", async () => {
    await critical(A, 900001);
    const g = await guardCron({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now);
    expect(g.report.tenants.find((t) => t.tenant === A.id)!.pause).toBe("armed");
    const st = await engineOf(A).status();
    expect(st.alarm_pause).toMatchObject({ trigger: "pq-verify-disagreement" });
    expect(st.emergency_stop?.on).toBe(false);
    expect((await pauseRow(A))).toMatchObject({ status: "active", target: st.alarm_pause!.id });
    expect(mails.filter((m) => /paused by a critical alarm/.test(m))).toHaveLength(1);
    // The finding behind it is in that message: not told a second time in one of its own.
    expect(mails.filter((m) => /^Purser/.test(m))).toHaveLength(1);
    // Another company's engine is untouched (invariant 4).
    expect((await engineOf(B).status()).alarm_pause).toBeUndefined();
    // The next pass: the same alarm, handled already; no second alert.
    const again = await guardCron({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now);
    expect(again.report.tenants.find((t) => t.tenant === A.id)!.pause).toBe("seen");
    expect(mails.filter((m) => /paused by a critical alarm/.test(m))).toHaveLength(1);
  });

  it("refused by the engine: an alarm that is not one of the pause's triggers", async () => {
    expect(await engineOf(B).alarmPause({ op: "arm", trigger: "signature-burst", alarm_at: c.clock.now.toISOString(), finding: null, reason: "x" })).toEqual({ ok: false, reason: "not an alarm that pauses payments" });
    expect((await engineOf(B).status()).alarm_pause).toBeUndefined();
  });
});

describe("the card desk refuses while it stands (POST /v1/cards/actions and its /sign)", () => {
  it("409 on asking for a card action that can spend, and on signing one asked for before the pause; a freeze still goes", async () => {
    const asked = await c.req("POST", "/v1/cards/actions", { key: A.session, body: { kind: "issue", agent: "sourcing" } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(409);
    expect(asked.json.error).toMatch(/critical alarm paused every payment/);
    for (const kind of ["unfreeze", "limits", "test"]) expect((await c.req("POST", "/v1/cards/actions", { key: A.session, body: { kind, agent: "sourcing" } })).json.error ?? "", kind).toMatch(/critical alarm paused/);
    expect((await c.req("POST", "/v1/cards/actions", { key: A.session, body: { kind: "freeze", agent: "sourcing" } })).json.error ?? "").not.toMatch(/critical alarm/);
    // An action asked for before the pause: its signature is refused at the stop, before anything reaches Airwallex.
    await c.env.sql.run("INSERT INTO card_actions (tenant_id, id, sha256, kind, agent, action_json, challenge, by_user, created_at, expires_at, status, day) VALUES (?, 'ca_before', 'h', 'issue', 'sourcing', '{}', 'x', 'u', 'x', 'x', 'pending', ?)", [A.id, c.clock.now.toISOString().slice(0, 10)]);
    const signed = await c.req("POST", "/v1/cards/actions/ca_before/sign", { key: A.session, body: { credential_id: A.ownerPasskey.credential_id, assertion: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" } } });
    expect(signed.status, JSON.stringify(signed.json)).toBe(409);
    expect(signed.json.error).toMatch(/critical alarm paused/);
  });
});

describe("lifting it early: an owner's fresh passkey assertion, checked again in the engine", () => {
  it("refused in the engine: no proof, a stale one, another company's, a non-owner's, a wrong or ended pause id", async () => {
    const id = (await pauseRow(A))!.target;
    const lift = (p: PasskeyProof | null, pauseId = id) => engineOf(A).alarmPause({ op: "lift", pause_id: pauseId, proof: p });
    const refusals: [string, Awaited<ReturnType<typeof lift>>][] = [
      ["no proof", await lift(null)],
      ["a stale proof", await lift(proof({ verified_at: new Date(c.clock.now.getTime() - 6 * 60_000).toISOString() }))],
      ["another company's proof", await lift(proof({ tenant: B.id }))],
      ["an admin's proof", await lift(proof({ role: "admin" }))],
      ["a pause id that does not stand", await lift(proof(), "ap-1")],
    ];
    for (const [why, out] of refusals) expect(out.ok, why).toBe(false);
    expect((await engineOf(A).status()).alarm_pause?.id).toBe(id);
  });

  it("refused at the route: without a fresh passkey assertion, and with an API key", async () => {
    const row = (await pauseRow(A))!;
    expect((await c.req("POST", `/v1/security/guard/${row.id}/undo`, { key: A.session })).status).toBe(403);
    expect((await c.req("POST", `/v1/security/guard/${row.id}/undo`, { key: A.key })).status).toBe(403);
    expect((await pauseRow(A))!.status).toBe("active");
    expect((await engineOf(A).status()).alarm_pause).toBeDefined();
  });

  it("refused when the engine cannot be reached: the pause stays, the row stays active", async () => {
    const row = (await pauseRow(A))!;
    const out = await undoGuard({ sql: c.env.sql }, A.id, row.id, proof(), c.clock.now);
    expect(out).toMatchObject({ ok: false, code: "lift_failed" });
    expect((await pauseRow(A))!.status).toBe("active");
    expect((await engineOf(A).status()).alarm_pause).toBeDefined();
  });

  it("accepted: the owner's undo with a fresh passkey assertion lifts it in the engine; the card desk answers again; the stop untouched", async () => {
    const row = (await pauseRow(A))!;
    const u = await c.req("POST", `/v1/security/guard/${row.id}/undo`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const st = await engineOf(A).status();
    expect(st.alarm_pause).toBeUndefined();
    expect(st.emergency_stop?.on).toBe(false);
    expect((await pauseRow(A))!.status).toBe("undone");
    expect((await c.req("POST", "/v1/cards/actions", { key: A.session, body: { kind: "issue", agent: "sourcing" } })).json.error ?? "").not.toMatch(/critical alarm/);
  });
});

describe("cloudPort.pausePayments", () => {
  const finding = (o: Partial<GuardFinding> = {}): GuardFinding => ({ id: "pq-verify-disagreement:x:all", kind: "pq-verify-disagreement", tenant: B.id, severity: "critical", at: c.clock.now.toISOString(), subject: {}, count: 1, evidence: ["audit:1"], summary: "1 post-quantum verifier disagreement(s)", synthetic: false, ...o });
  const plan = { kind: "emergency_stop" as const, tenant: "", finding: "f", why: "w", alarms: [] };

  it("without an engine: unavailable, nothing armed", async () => {
    expect(await cloudPort({ sql: c.env.sql }, () => c.clock.now).pausePayments(B.id, finding(), plan)).toBe("unavailable");
  });

  it("the owners are told even when the guard's own row cannot be written", async () => {
    const failing: Sql = new Proxy(c.env.sql, { get: (s, k) => (k === "run" ? (q: string, p?: unknown[]) => (/^INSERT INTO guard_actions/.test(q) ? Promise.reject(new Error("disk full")) : s.run(q, p as never)) : (s as unknown as Record<string | symbol, unknown>)[k]) }) as Sql;
    const before = mails.length;
    expect((await c.req("POST", "/v1/alerts/targets", { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body: { channel: "email", target: "b@example.com" } })).status).toBe(201);
    const out = await cloudPort({ sql: failing, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now).pausePayments(B.id, finding(), plan);
    expect(out).toBe("armed");
    expect(mails.length).toBe(before + 1);
    expect((await engineOf(B).status()).alarm_pause).toBeDefined();
  });
});

describe("the Worker's clock never decides for the engine (re-review, 10 Dec)", () => {
  const real = () => new Date();
  async function pausedCompany(slug: string, seq: number): Promise<TestTenant> {
    c.clock.now = real();
    const T = await c.tenant(slug);
    await critical(T, seq);
    await guardCron({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now);
    expect((await engineOf(T).status()).alarm_pause).toBeDefined();
    return T;
  }
  /** The owner undoes the pause with a step-up made on the Worker's (skewed) clock. */
  async function undoAt(T: TestTenant, skewMs: number) {
    c.clock.now = new Date(real().getTime() + skewMs);
    T.session = await signIn(c, T.id === A.id ? "pauseco" : (await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [T.id]))!.slug, T.ownerPasskey);
    const headers = await stepUpHeaders(c, T.session, T.ownerPasskey);
    const row = (await pauseRow(T))!;
    return c.req("POST", `/v1/security/guard/${row.id}/undo`, { key: T.session, headers });
  }

  it("a step-up token issued over five minutes ago (a Worker clock behind) is refused at the engine; the pause and its row stand", async () => {
    const T = await pausedCompany("staleco", 910001);
    const u = await undoAt(T, -6 * 60_000);
    expect(u.status, JSON.stringify(u.json)).toBe(409);
    expect(u.json.error).toMatch(/not fresh/);
    expect((await pauseRow(T))!.status).toBe("active");
    expect((await engineOf(T).status()).alarm_pause).toBeDefined();
  });

  it("a Worker clock two hours ahead: the row is not marked undone or closed while the engine's pause stands", async () => {
    const T = await pausedCompany("skewco", 910002);
    const u = await undoAt(T, 2 * 3_600_000);
    expect(u.status, JSON.stringify(u.json)).toBe(409);
    expect((await pauseRow(T))!.status).toBe("active");
    expect((await engineOf(T).status()).alarm_pause).toBeDefined();
    // The cron with that clock closes nothing either: the engine still holds the pause.
    await guardCron({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now);
    expect((await pauseRow(T))!.status).toBe("active");
    c.clock.now = real();
  });

  it("the proof's verified_at is the step-up token's own issue time (exp minus its five minutes), never now", async () => {
    c.clock.now = real();
    const session = await signIn(c, "pauseco", A.ownerPasskey);
    const headers = await stepUpHeaders(c, session, A.ownerPasskey);
    const req = new Request("https://x/", { headers: { authorization: `Bearer ${session}`, ...headers } });
    const caller = { kind: "session", tenantId: A.id, principal: A.owner } as unknown as Parameters<typeof stepUpIssuedAt>[2];
    const issued = await stepUpIssuedAt(c.env.sessionSecret, req, caller);
    expect(issued).not.toBeNull();
    expect(Math.abs(issued!.getTime() - c.clock.now.getTime())).toBeLessThan(2_000);
    // Another person's caller: no time at all.
    expect(await stepUpIssuedAt(c.env.sessionSecret, req, { ...caller, principal: "u_other" } as typeof caller)).toBeNull();
  });
});

describe("the limit's alert in Purser Cloud goes out once per window", () => {
  it("alarm_pause|limited|<window_ends>: two limited alarms in one window page once; a new window pages again", async () => {
    c.clock.now = new Date();
    let windowEnds = "2026-12-11T09:00:00.000Z";
    const engine = () => ({ alarmPause: async () => ({ ok: true as const, outcome: "limited" as const, pause_id: null, until: windowEnds }), guardHold: async () => ({ ok: true as const, cooldown_until: null }), guardFreeze: async () => ({ ok: true as const }), status: async () => ({}) as never });
    const port = cloudPort({ sql: c.env.sql, engine: engine as never, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now);
    const f = (id: string): GuardFinding => ({ id, kind: "pq-verify-disagreement", tenant: A.id, severity: "critical", at: c.clock.now.toISOString(), subject: {}, count: 1, evidence: ["audit:1"], summary: "s", synthetic: false });
    const plan = { kind: "emergency_stop" as const, tenant: A.id, finding: "f", why: "w", alarms: [] };
    const paged = () => mails.filter((m) => /NOT paused/.test(m)).length;
    const before = paged();
    expect(await port.pausePayments(A.id, f("pq-1"), plan)).toBe("limited");
    expect(await port.pausePayments(A.id, f("pq-2"), plan)).toBe("limited");
    expect(paged()).toBe(before + 1);
    windowEnds = "2026-12-12T09:00:00.000Z";
    expect(await port.pausePayments(A.id, f("pq-3"), plan)).toBe("limited");
    expect(paged()).toBe(before + 2);
  });
});
