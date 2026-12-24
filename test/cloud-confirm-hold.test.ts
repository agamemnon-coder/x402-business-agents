// The second-channel confirmation fails closed (security review item 2, 30 Nov). Before, the confirmation of what was
// signed shared the 30-an-hour cap with ordinary alerts, and a confirmation that reached no one blocked nothing. It holds:
// confirmations count in a bucket of their own (ordinary alerts that used up theirs do not stop one); with the CFO's
// cancel window set, a payment whose confirmation reached no alert target is held, not paid when its window ends, and
// raises an alarm (an integrity.alarm in the platform's security log, and every owner is told); a capped or failed
// confirmation is an alarm too; a held payment is paid only after a signed-in approver releases it (a key cannot), or
// it is cancelled. With every target reached, it is paid when its window ends, as before.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addTarget, ALERTS_PER_HOUR, CONFIRMATIONS_PER_HOUR, dispatchConfirmation, MAX_ALERT_TARGETS, type DispatchEnv, type EmailProvider } from "../cloud/src/alerts.js";
import { confirmationVerdict } from "../cloud/src/app.js";
import { bump } from "../cloud/src/auth.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
const EMAIL = "cfo@example.com";
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const mails: { to: string; subject: string }[] = [];
let mailWorks = true;
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { mails.push(m); return mailWorks ? { ok: true, status: 200, retryable: false } : { ok: false, status: 400, retryable: false }; } };
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
async function invoiceToPay(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const p = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  return p.json.proposal as Proposal;
}
const minutes = async (m: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + m * 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  A.session = await signIn(c, "northwind", A.ownerPasskey);
};
const alarms = async () => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'integrity.alarm' AND tenant_id = ?", [A.id])).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>);
const companyEvents = async () => ((await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string; detail: Record<string, unknown> }[]);

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {} });
  c.env.outbound = async () => new Response("{}", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant("northwind");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: EMAIL } })).status).toBe(201);
  // The CFO's cancel window, 30 minutes, approved with the passkey.
  const w = await c.req("POST", "/v1/engine/policy/cooldown", { key: A.session, body: { minutes: 30 } });
  expect((await approve(w.json.proposal as Proposal)).json).toMatchObject({ status: "approved" });
});
afterAll(() => { vi.useRealTimers(); c.close(); });

describe("the confirmation of an approval", () => {
  it("has its own bucket: ordinary alerts that used up their hour do not stop it, and the payment is paid after its window", async () => {
    // The ordinary alerts' bucket is full for this hour.
    const hour = Math.floor(c.clock.now.getTime() / 3_600_000) * 3600;
    await bump(c.env.sql, `alerts:${A.id}`, hour, ALERTS_PER_HOUR + 5);
    const p = await invoiceToPay();
    const before = mails.length;
    expect((await approve(p)).json).toMatchObject({ status: "approved", settled: null });
    expect(mails.slice(before).some((m) => m.subject.includes(p.id))).toBe(true);
    await minutes(31);
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ settled: { invoice_status: "paid" } });
  });

  it("delivered to no one: the payment is held past its window, an alarm is raised and every owner is told", async () => {
    mailWorks = false;
    const p = await invoiceToPay();
    expect((await approve(p)).json).toMatchObject({ status: "approved", settled: null });
    mailWorks = true;
    expect((await alarms()).some((a) => a.what === "confirmation_undelivered" && a.proposal === p.id && a.held === "yes")).toBe(true);
    expect((await companyEvents()).some((e) => e.kind === "confirmation.undelivered" && e.detail.proposal === p.id)).toBe(true);
    const engine = (await c.req("GET", "/v1/engine", { key: A.session })).json as { cancel_window: { held: { proposal_id: string; state: string }[] } };
    expect(engine.cancel_window.held).toContainEqual(expect.objectContaining({ proposal_id: p.id, state: "held" }));
    // The window is over, and still nothing is paid: the retry the Durable Object's alarm makes refuses.
    await minutes(31);
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/held/);
    expect((await proposal(p.id)).status).toBe("APPROVED");
    // A key releases nothing; the signed-in approver does, and then it is paid.
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/release`, { key: A.key })).status).toBe(403);
    const rel = await c.req("POST", `/v1/engine/proposals/${p.id}/release`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(rel.status, JSON.stringify(rel.json)).toBe(200);
    expect(rel.json).toMatchObject({ released: p.id, settled: { invoice_status: "paid" } });
    expect((await companyEvents()).some((e) => e.kind === "payment.hold_released" && e.detail.proposal === p.id)).toBe(true);
  });

  it("capped in its own bucket: an alarm, and with nothing delivered the payment is held", async () => {
    const hour = Math.floor(c.clock.now.getTime() / 3_600_000) * 3600;
    await bump(c.env.sql, `confirm:${A.id}`, hour, 10_000);
    const p = await invoiceToPay();
    await approve(p);
    expect((await alarms()).some((a) => a.what === "confirmation_undelivered" && a.proposal === p.id && a.capped === "1")).toBe(true);
    await minutes(31);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    // Cancelling it still works.
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session })).status).toBe(200);
  });

  it("counts payments, not messages: ten addresses, 60 payments, all told and none held; the 61st is capped and held; a retry takes no second place", async () => {
    // A new hour, and ten addresses for each of two companies.
    await minutes(60 - c.clock.now.getUTCMinutes());
    const B = await c.tenant("southwind"), long = new Date(c.clock.now.getTime() - 48 * 3_600_000);
    for (const [id, from] of [[A.id, 1], [B.id, 0]] as const) for (let i = from; i < MAX_ALERT_TARGETS; i++) await addTarget(c.env.sql, id, { channel: "email", target: `cfo${i}@example.com` }, "u_1", long, 0);
    const env = (tenantId: string): DispatchEnv => ({ sql: c.env.sql, tenantId, now: c.clock.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: 0, origin: ORIGIN });
    const told = (tenantId: string, n: number) => dispatchConfirmation(env(tenantId), { proposal_id: `P-9${String(n).padStart(3, "0")}`, terms_sha256: "a".repeat(64), approved_at: "2026-11-10T09:00:00Z", subject: "Signed", text: "What was signed" });
    const count = async (id: string) => (await c.env.sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = ? ORDER BY window_start DESC", [`confirm:${id}`]))?.count;
    // Another company's hour is its own: it uses all of its places, and one more is refused.
    for (let n = 0; n <= CONFIRMATIONS_PER_HOUR; n++) {
      const d = await told(B.id, n);
      expect(d.map((x) => x.status), String(n)).toEqual(Array.from({ length: 10 }, () => (n < CONFIRMATIONS_PER_HOUR ? "sent" : "capped")));
    }
    for (let n = 0; n < CONFIRMATIONS_PER_HOUR - 1; n++) expect(confirmationVerdict(await told(A.id, n))).toMatchObject({ delivered: true, sent: 10, capped: 0 });
    // The same payment again, also twice at once: no message and no place.
    const sentSoFar = mails.length;
    for (const again of [await told(A.id, 0), ...await Promise.all([told(A.id, 1), told(A.id, 1)])]) expect(new Set(again.map((x) => x.status))).toEqual(new Set(["duplicate"]));
    expect(mails).toHaveLength(sentSoFar);
    expect(await count(A.id)).toBe(CONFIRMATIONS_PER_HOUR - 1);
    // The 60th and the 61st are real payments, signed with the passkey.
    const p = await invoiceToPay(), q = await invoiceToPay();
    await approve(p);
    await approve(q);
    expect(mails.filter((m) => m.subject.includes(p.id) && /^cfo/.test(m.to)).length).toBeGreaterThanOrEqual(10);
    expect((await alarms()).filter((a) => a.what === "confirmation_undelivered" && a.proposal === p.id)).toEqual([]);
    expect((await alarms()).find((a) => a.what === "confirmation_undelivered" && a.proposal === q.id)).toMatchObject({ sent: "0", capped: "10", held: "yes" });
    await minutes(31);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).json).toMatchObject({ settled: { invoice_status: "paid" } });
    const held = await c.req("POST", `/v1/engine/proposals/${q.id}/retry`, { key: A.session });
    expect([held.status, held.json.error]).toEqual([409, expect.stringMatching(/held/)]);
    // A capped one asked again in the next hour is not told late, and takes no place there.
    await minutes(31);
    expect((await told(B.id, CONFIRMATIONS_PER_HOUR)).every((x) => x.status === "duplicate")).toBe(true);
    expect(await c.env.sql.all("SELECT window_start FROM rate_hits WHERE bucket = ?", [`confirm:${B.id}`])).toHaveLength(1);
    await c.env.sql.run("DELETE FROM alert_targets WHERE tenant_id = ? AND created_by = 'u_1'", [A.id]);
  });
});
