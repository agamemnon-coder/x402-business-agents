// The second-channel confirmation fails closed (security review item 2, 30 Nov). Before, the confirmation of what was
// signed shared the 30-an-hour cap with ordinary alerts, and a confirmation that reached no one blocked nothing. It holds:
// confirmations count in a bucket of their own (ordinary alerts that used up theirs do not stop one); with the CFO's
// cancel window set, a payment whose confirmation reached no alert target is held, not paid when its window ends, and
// raises an alarm (an integrity.alarm in the platform's security log, and every owner is told); a capped or failed
// confirmation is an alarm too; a held payment is paid only after a signed-in approver releases it (a key cannot), or
// it is cancelled. With every target reached, it is paid when its window ends, as before.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALERTS_PER_HOUR, type EmailProvider } from "../cloud/src/alerts.js";
import { bump } from "../cloud/src/auth.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
const EMAIL = "cfo@example.com";
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const mails: { to: string; subject: string; text?: string }[] = [];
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
    expect(mails.slice(before).some((m) => (m.text ?? "").includes(p.id))).toBe(true);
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
});
