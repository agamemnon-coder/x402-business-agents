// Try again, from the payment's page (22 Dec 2026, the runbook's gap): the engine's own retry route and nothing beside
// it, for a signed payment of which nothing left. Each refusal: an answer that never came (never sent again from here,
// CLAUDE.md invariant 3), one whose time has passed, one that failed and whose invoice is free again, one still in its
// window, one the bank paid, another company, a viewer and a read key. The page's own ask carries never_left: true, so
// the server refuses what the page should not have offered.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { extendPilotWindow, pilotWindow } from "../cloud/src/pilotWindow.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { AirwallexError } from "../src/airwallex/client.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { listedSession, ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string; again?: { state: string; by?: string; check?: string; why?: string } }
type Fake = Record<string, (...a: unknown[]) => unknown>;
const fake = FakeAirwallex.prototype as unknown as Fake;
const real = { balances: fake.balances!, createConversion: fake.createConversion!, createTransfer: fake.createTransfer! };

let c: TestCloud, A: TestTenant, phone: FakeAuthenticator, counter = 0, sent = 0;
const clouds: TestCloud[] = [];
beforeEach(async () => {
  c = testCloud({ engine: true, tryIt: {} }); clouds.push(c);
  c.env.outbound = async () => new Response("{}", { status: 200 });
  A = await c.tenant("northwind"); phone = new FakeAuthenticator("platform"); counter = 0; sent = 0;
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  fake.createTransfer = function (...a: unknown[]) { sent++; return real.createTransfer.apply(this, a); };
}, 60_000);
afterEach(() => { Object.assign(fake, real); vi.useRealTimers(); });
afterAll(() => { for (const x of clouds) x.close(); });

const later = async (ms: number) => { vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms }); c.clock.now = new Date(c.clock.now.getTime() + ms); A.session = await signIn(c, "northwind", A.ownerPasskey); };
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
const invoice = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string; payable: boolean; proposal: unknown }[])[0]!;
const payments = async () => (await c.req("GET", "/v1/payments", { key: A.session })).json.items as { status: string }[];
/** As the page asks. */
const again = (id: string, key = A.session) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key, body: { never_left: true } });
/** As a program always did: no body. */
const plain = (id: string) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: A.session });
async function signed(before?: () => void): Promise<{ id: string; out: Record<string, unknown> }> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const p = (await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session })).json.proposal as Proposal;
  before?.();
  const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  expect(r.json, JSON.stringify(r.json)).toMatchObject({ status: "approved" });
  return { id: p.id, out: r.json };
}
/** Signed while the bank could not even be read: nothing began, nothing left. */
async function notStarted(): Promise<string> {
  const { id } = await signed(() => { fake.balances = async () => { throw new Error("the bank is away"); }; });
  fake.balances = real.balances;
  expect((await proposal(id)).status).toBe("APPROVED");
  return id;
}

describe("a signed payment that never began", () => {
  it("says so, runs once more on the same signature, is paid once and booked; then there is nothing to try again", async () => {
    const id = await notStarted(), sha = (await proposal(id)).terms_sha256;
    expect((await proposal(id)).again).toEqual({ state: "not_started", by: "person" });
    expect(await invoice()).toMatchObject({ status: "waiting_cfo", payable: false });
    const r = await again(id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ status: "retried", settled: { invoice_status: "paid", error: null } });
    expect(sent).toBe(1);
    const p = await proposal(id);
    expect(p.terms_sha256).toBe(sha);
    expect(p.again).toBeUndefined();
    expect(await invoice()).toMatchObject({ status: "paid" });
    for (const f of [again, plain]) expect((await f(id)).status).toBe(409);
    expect(sent).toBe(1);
    expect(await payments()).toHaveLength(1);
  });

  it("two asked at once pay once", async () => {
    const id = await notStarted();
    const both = await Promise.all([again(id), again(id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(sent).toBe(1);
    expect(await payments()).toHaveLength(1);
  });

  it("once its time has passed it is refused, nothing is sent, and the invoice asks a new signature", async () => {
    const id = await notStarted();
    await later(15 * 86_400_000);
    expect((await proposal(id)).again).toEqual({ state: "expired" });
    for (const f of [again, plain]) {
      const r = await f(id);
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(/time to pay .* has passed.*new signature.*nothing was paid/);
    }
    expect(sent).toBe(0);
    expect((await c.req("POST", "/v1/engine/sync", { key: A.session })).status).toBe(200);
    expect(await invoice()).toMatchObject({ status: "ready", payable: true });
    expect((await again(id)).status).toBe(409);
    expect(sent).toBe(0);
  });

  it("only an owner of this company: a viewer, a read key, another company and nobody are refused", async () => {
    const id = await notStarted(), B = await c.tenant("bravo");
    const v = await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Vic Viewer", role: "viewer" } });
    const viewer = await listedSession(c, { tenantId: A.id, userId: v.json.id as string, role: "viewer" });
    const reader = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    for (const key of [viewer, reader]) expect((await again(id, key)).status).toBe(403);
    expect((await again(id, B.session)).status).toBe(404);
    expect((await c.req("POST", `/v1/engine/proposals/${id}/retry`, { body: { never_left: true } })).status).toBe(401);
    expect(sent).toBe(0);
    expect((await proposal(id)).status).toBe("APPROVED");
  });

  it("while the platform freeze stands it is refused, whoever asks and however; lifted, it pays once", async () => {
    const id = await notStarted();
    await setFreeze(c.env.sql, { on: true, by: "ops", reason: "a drill", now: c.clock.now });
    for (const f of [again, plain]) expect(await f(id)).toMatchObject({ status: 503, json: { code: "platform_frozen" } });
    expect(sent).toBe(0);
    expect((await proposal(id)).status).toBe("APPROVED");
    await setFreeze(c.env.sql, { on: false, by: "ops", reason: "over", now: c.clock.now });
    expect((await again(id)).json).toMatchObject({ status: "retried", settled: { invoice_status: "paid" } });
    expect(sent).toBe(1);
  });

  it("after a pilot's last day it is refused on the test bank too, in the pilot's own words; with more days it pays once", async () => {
    // No business identity check here: the mode alone is what this test is about.
    await c.env.sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, set_by, set_at) VALUES (?, 'main', 1, 1, 'platform:test', ?)", [A.id, c.clock.now.toISOString()]);
    await pilotWindow(c.env.sql, A.id, c.clock.now);
    const id = await notStarted();
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(c.clock.now.getTime() - 60_000).toISOString(), A.id]);
    for (const f of [again, plain]) {
      const r = await f(id);
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(/pilot ended on .*no payment was filed or sent.*Everything stays readable/i);
    }
    expect(sent).toBe(0);
    expect((await proposal(id)).status).toBe("APPROVED");
    await extendPilotWindow(c.env.sql, A.id, { days: 5, invoices: 0 }, "platform:test", c.clock.now);
    expect((await again(id)).json).toMatchObject({ status: "retried", settled: { invoice_status: "paid" } });
    expect(sent).toBe(1);
  });

  it("the ask is never_left: true or nothing; anything else in it is refused", async () => {
    const id = await notStarted();
    for (const body of [{ never_left: false }, { force: true }, { never_left: true, amount: 1 }]) expect((await c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: A.session, body })).status).toBe(400);
    expect(sent).toBe(0);
  });
});

describe("a payment whose answer never came", () => {
  it("is never sent again from the page: refused with why, at the bank or not, and nothing is created", async () => {
    fake.createTransfer = async () => { sent++; throw new Error("socket hang up"); };
    const { id } = await signed();
    expect(sent).toBe(1);
    fake.createTransfer = function (...a: unknown[]) { sent++; return real.createTransfer.apply(this, a); };
    expect(await proposal(id)).toMatchObject({ status: "FAILED", again: { state: "unknown" } });
    const r = await again(id);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/may have reached the bank.*looking it up.*Do not pay it by hand/);
    expect(sent).toBe(1);
    expect((await proposal(id)).status).toBe("FAILED");
    expect(await invoice()).toMatchObject({ payable: false });
  });
});

describe("a payment that failed before it left", () => {
  it("sets its invoice free, so it is paid with a new signature only: the old one is not run again", async () => {
    fake.createConversion = async () => { throw new AirwallexError(400, "balance_insufficient", { code: "balance_insufficient", message: "the bank refused the conversion" }, "/fx/conversions/create"); };
    const { id } = await signed();
    fake.createConversion = real.createConversion;
    // Closed at once, so its signature is good for nothing any more (joined review of 22 Dec, finding 18).
    expect(await proposal(id)).toMatchObject({ status: "NEEDS_REAPPROVAL" });
    expect((await proposal(id)).again).toBeUndefined();
    expect(await invoice()).toMatchObject({ status: "ready", payable: true });
    for (const f of [again, plain]) {
      const r = await f(id);
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(/nothing was paid.*closed.*sign again/);
    }
    expect(sent).toBe(0);
    // The way on: a new proposal, a new signature, paid once and booked.
    const inv = await invoice();
    const p = (await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session })).json.proposal as Proposal;
    expect(p.id).not.toBe(id);
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect(ok.json).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
    expect(sent).toBe(1);
    expect(await payments()).toHaveLength(1);
  });
});

describe("a payment the engine stopped before it began", () => {
  it("says why, runs once the cause is gone, and is refused again while it is not", async () => {
    const ask = async (on: boolean) => {
      const p = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on } })).json.proposal as Proposal;
      expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } })).json).toMatchObject({ status: "approved" });
    };
    const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
    const p = (await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session })).json.proposal as Proposal;
    await ask(true);
    await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect((await proposal(p.id)).again).toMatchObject({ state: "stopped", by: "person", check: "policy_hold", why: expect.stringMatching(/emergency stop/) });
    const still = await again(p.id);
    expect(still.json).toMatchObject({ settled: { error: expect.stringMatching(/emergency stop/) } });
    expect(sent).toBe(0);
    await ask(false);
    expect((await again(p.id)).json).toMatchObject({ status: "retried", settled: { invoice_status: "paid" } });
    expect(sent).toBe(1);
  });
});
