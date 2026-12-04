// Sentinel Guard's hold inside Purser Cloud's engine (cloud/src/guard.ts, src/engine/host.ts guardHold): a payment the
// CFO approved BEFORE the hold, waiting out its cancel window, does not run when the window ends; an owner's undo with a
// fresh passkey assertion lifts the hold in the engine, and then it is paid. Through the cloud's routes and the engine in
// this process, a software passkey, the stand-in bank; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { guardCron } from "../cloud/src/guard.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const status = async (id: string) => ((await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal).status;
const minutes = async (m: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + m * 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  A.session = await signIn(c, "guardco", A.ownerPasskey);
};

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, secureDefaults: true });
  c.env.retryDelayMs = 0;
  // The confirmation of what was signed reaches an e-mail target (a stand-in), so the payment waits only for its window.
  c.env.outbound = async () => new Response("{}", { status: 200 });
  c.env.alerts = { email: { name: "stand-in", async send() { return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } }, testMoney: true };
  A = await c.tenant("guardco");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
});
afterAll(() => { vi.useRealTimers(); c.close(); });

describe("a payment approved, then held by the guard inside its cancel window", () => {
  it("does not run when the window ends; the owner's passkey undo lets it continue", async () => {
    const inv = (await c.req("POST", "/v1/engine/samples/clean", { key: A.session })).json.invoice as { id: string };
    const p = (await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session })).json.proposal as Proposal;
    const a = await approve(p);
    expect(a.json).toMatchObject({ status: "approved", settled: null });
    expect(typeof a.json.cooldown_until).toBe("string");

    // Inside the window, the guard sees an anomaly on exactly this payment and holds it, in the engine too.
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 900001, ?, 'system', 'payment.anomaly_held', ?, ?, ?, ?)",
      [A.id, c.clock.now.toISOString(), p.id, JSON.stringify({ proposal_id: p.id, agent: "treasury" }), "0".repeat(64), "9".repeat(64)]);
    const g = await guardCron({ sql: c.env.sql, engine: c.env.engine }, c.clock.now);
    expect(g.report.tenants.find((t) => t.tenant === A.id)!.done.map((x) => [x.action, x.target])).toContainEqual(["hold_payment", p.id]);

    // The window ends: the engine refuses to begin it. Still approved, nothing paid.
    await minutes(11);
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect((r.json.settled as { invoice_status: string; error: string }).invoice_status).not.toBe("paid");
    expect((r.json.settled as { error: string }).error).toMatch(/held by Sentinel Guard/);
    expect(await status(p.id)).toBe("APPROVED");

    // Undo without a fresh passkey assertion: refused, still held.
    const id = (await c.env.sql.first<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'hold_payment' AND target = ?", [A.id, p.id]))!.id;
    expect((await c.req("POST", `/v1/security/guard/${id}/undo`, { key: A.session })).status).toBe(403);
    expect(((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).json.settled as { invoice_status: string }).invoice_status).not.toBe("paid");

    // With the passkey: lifted in the engine, and the payment goes on.
    const u = await c.req("POST", `/v1/security/guard/${id}/undo`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const paid = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(paid.json).toMatchObject({ status: "retried", settled: { invoice_status: "paid" } });
  });
});
