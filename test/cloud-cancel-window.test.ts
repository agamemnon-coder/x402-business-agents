// Layer 4 in Purser Cloud's engine (30 Nov), end to end through the cloud's routes, with a software passkey and the
// stand-ins of test/cloud-alerts.test.ts for Twilio's WhatsApp API and the e-mail provider. Test money, the stand-in
// bank; nothing reaches the network.
// It holds: the cancel window is a policy change the CFO approves with the passkey; once set, an approved payment is not
// paid at once but waits, the answer says until when, and the confirmation of what was signed goes to the company's
// alert targets (e-mail, WhatsApp), rendered by the engine from the signed terms; the CFO cancels it with a signed-in
// session (a key cannot), it is closed and audited, and a retry pays nothing; another one is paid once its window is
// over. Purser Cloud's default for a real company (30 Nov, security review finding 2) is a 10-minute window: an approved
// payment waits, and the confirmation says until when.
import { addTarget } from "../cloud/src/alerts.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
const PHONE = "+31612345678", EMAIL = "cfo@example.com";
const TWILIO = { accountSid: "AC00000000000000000000000000000000", authToken: "test-token-not-a-secret", whatsappFrom: "+14155238886" };
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const mails: { to: string; subject: string; text: string; idempotencyKey: string }[] = [];
const whatsapp: string[] = [];
const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/notarealwebhook1";
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { mails.push(m); return { ok: true, status: 200, retryable: false, providerRef: `em_${mails.length}` }; } };
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
async function invoiceToPay(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const inv = up.json.invoice as { id: string };
  const p = await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  return p.json.proposal as Proposal;
}
/**
 * Time moves on: the engine's clock (the process's Date, faked here) and the cloud's test clock. A session lasts 15
 * minutes on the test clock, so the owner signs in again with the passkey.
 */
const minutes = async (m: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + m * 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  A.session = await signIn(c, "northwind", A.ownerPasskey);
};

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {}, secureDefaults: true });
  c.env.outbound = async (url, init) => {
    if (new URL(url).host === "api.twilio.com") whatsapp.push(new URLSearchParams(String(init.body)).get("Body") ?? "");
    return new Response(JSON.stringify({ sid: `SM${"0123456789abcdef".repeat(2)}` }), { status: 201 });
  };
  c.env.retryDelayMs = 0;
  c.env.alerts = { twilio: TWILIO, email: stubEmail, testMoney: true };
  A = await c.tenant("northwind");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  for (const [channel, target] of [["whatsapp", PHONE], ["email", EMAIL]]) expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel, target } })).status).toBe(201);
});
afterAll(() => { vi.useRealTimers(); c.close(); });

describe("the cancel window in Purser Cloud", () => {
  it("10 minutes by default for a real company: the payment waits, and the confirmation of what was signed goes to e-mail and WhatsApp", async () => {
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json).toMatchObject({ cancel_window: { minutes: 10 } });
    const p = await invoiceToPay();
    const t0 = Date.now();
    const a = await approve(p);
    expect(a.json).toMatchObject({ status: "approved", settled: null });
    expect(Date.parse(a.json.cooldown_until as string) - t0).toBeGreaterThanOrEqual(10 * 60_000);
    // Home no longer asks for a signature it has (22 Dec 2026); the invoice is on its way until its waiting time is over,
    // at once: nobody asks the engine to sync in between.
    const home = async () => ((await c.req("GET", "/v1/home", { key: A.session })).json as { stands: Record<string, string> }).stands;
    const invoiceId = ((await c.req("GET", "/v1/invoices?status=waiting_cfo", { key: A.session })).json.items as { id: string; proposal_id: string }[]).find((i) => i.proposal_id === p.id)!.id;
    expect(await home()).toEqual({ [invoiceId]: "signed" });
    const mail = mails.find((m) => m.text.includes(p.id) && /approved/.test(m.subject))!;
    expect(mail.to).toBe(EMAIL);
    expect(mail.subject).toMatch(new RegExp(`^\\[TEST MONEY\\] You approved [A-Z]{3} [\\d,]+\\.\\d{2} to .+ \\(${p.id}\\)$`));
    expect(mail.text).toContain(p.terms_sha256.slice(0, 12));
    expect(mail.text).not.toMatch(/It runs now/);
    expect(whatsapp.some((w) => w.includes(p.id) && w.includes(p.terms_sha256.slice(0, 12)))).toBe(true);
    // Cancelled within its window: nothing is paid, and the next tests start with nothing waiting.
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session })).status).toBe(200);
    expect(await home()).toEqual({});
  });

  it("is set only by a policy change the CFO signs with the passkey", async () => {
    expect((await c.req("POST", "/v1/engine/policy/cooldown", { key: A.key, body: { minutes: 30 } })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/policy/cooldown", { key: A.session, body: { minutes: 7 } })).status).toBe(400);
    const r = await c.req("POST", "/v1/engine/policy/cooldown", { key: A.session, body: { minutes: 30 } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const change = r.json.proposal as Proposal;
    expect(change).toMatchObject({ kind: "policy_change", status: "PENDING_APPROVAL" });
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json).toMatchObject({ cancel_window: { minutes: 10 } });
    expect((await approve(change)).json).toMatchObject({ status: "approved" });
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json).toMatchObject({ cancel_window: { minutes: 30, waiting: [] } });
  });

  it("an approved payment waits, the CFO reads the real terms on another channel and cancels it: nothing is paid", async () => {
    const p = await invoiceToPay();
    const before = mails.length;
    // The engine keeps its own clock (the process's), the cloud's routes the test clock: both move together below.
    const t0 = Date.now();
    const a = await approve(p);
    const until = a.json.cooldown_until as string;
    expect(a.json).toMatchObject({ status: "approved", settled: null });
    expect(Date.parse(until) - t0).toBeGreaterThanOrEqual(30 * 60_000);
    expect(Date.parse(until) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
    expect((await proposal(p.id)).status).toBe("APPROVED");
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json).toMatchObject({ cancel_window: { minutes: 30, waiting: [{ proposal_id: p.id, not_before: until }] } });
    const mail = mails.slice(before).find((m) => m.text.includes(p.id))!;
    expect(mail.text).toContain(`${until.slice(0, 10)} ${until.slice(11, 16)} UTC`);
    expect(mail.text).toMatch(/sign in to Purser Cloud with your passkey/);
    expect(mail.text).not.toMatch(/token=|code=|pcs\.|pck_/);
    // A key is not the CFO: it cancels nothing. The signed-in CFO does.
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.key })).status).toBe(403);
    await minutes(5);
    const x = await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session });
    expect(x.status, JSON.stringify(x.json)).toBe(200);
    expect(x.json).toMatchObject({ cancelled: [p.id] });
    expect((await proposal(p.id)).status).toBe("NEEDS_REAPPROVAL");
    const events = (await c.req("GET", "/v1/engine/events?after=0&limit=200", { key: A.session })).json.items as { event: string; subject: string }[];
    expect(events.some((e) => e.event === "proposal.cancelled" && e.subject === p.id)).toBe(true);
    await minutes(30);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session })).status).toBe(409);
  });

  it("the only place was switched off in an outage that is over: the confirmation tries it once, it is on again, and nothing is held", async () => {
    const keep = await c.env.sql.all<Record<string, string>>("SELECT * FROM alert_targets WHERE tenant_id = ?", [A.id]);
    const real = c.env.outbound!, posts: string[] = [];
    let up = true;
    c.env.outbound = async (url, init) => (url === SLACK ? (posts.push(url), new Response("ok", { status: up ? 200 : 410 })) : real(url, init));
    await c.env.sql.run("DELETE FROM alert_targets WHERE tenant_id = ?", [A.id]);
    const { id } = await addTarget(c.env.sql, A.id, { channel: "slack", target: SLACK }, "u_1", new Date(c.clock.now.getTime() - 48 * 3_600_000), 0);
    const off = () => c.env.sql.run("UPDATE alert_targets SET disabled_at = '2026-11-01T00:00:00.000Z', consecutive_failures = 20 WHERE id = ?", [id]);
    const heldNow = async (p: Proposal) => { await minutes(31); return (await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).json as { settled?: { invoice_status: string } }; };
    try {
      await off();
      const p = await invoiceToPay();
      await approve(p);
      expect(posts).toHaveLength(1);
      expect(await c.env.sql.first("SELECT disabled_at, consecutive_failures FROM alert_targets WHERE id = ?", [id])).toEqual({ disabled_at: null, consecutive_failures: 0 });
      expect((await heldNow(p)).settled?.invoice_status).toBe("paid");
      // Still down: one try, and the payment stays held, as before.
      up = false; posts.length = 0;
      const q = await invoiceToPay();
      await off(); posts.length = 0;
      await approve(q);
      expect(posts).toHaveLength(1);
      expect((await heldNow(q)).settled?.invoice_status).not.toBe("paid");
    } finally {
      c.env.outbound = real;
      await c.env.sql.run("DELETE FROM alert_targets WHERE tenant_id = ?", [A.id]);
      for (const r of keep) await c.env.sql.run(`INSERT INTO alert_targets (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r));
    }
  });

  it("one not cancelled is paid once its window is over, and not before", async () => {
    const p = await invoiceToPay();
    await approve(p);
    await minutes(10);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    await minutes(21);
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ status: "retried", settled: { invoice_status: "paid" } });
  });
});
