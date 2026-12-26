// The platform freeze (MEDIUM audit finding, 21 Dec 2026; cloud/src/platformFreeze.ts, src/lib/platformFreeze.ts,
// scripts/freeze.ts): one switch that stops every write of Purser Cloud and every bank call of kit11's gateways. Set only
// by a named admin with a fresh passkey step-up, in every deployment; it may only stop, never approve or pay.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { readFileSync } from "node:fs";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { HeldBeforeCreate } from "../src/airwallex/routedRail.js";
import { openDb } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { cardActionThroughFreeze, freezeState, passesFreeze, setFreeze } from "../cloud/src/platformFreeze.js";
import { CARD_OPS_THROUGH_FREEZE, FROZEN_PREFIX, kitFrozen } from "../src/lib/platformFreeze.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { freezePlan, runFreeze } from "../scripts/freeze.js";
import { ADMIN_TOKEN, ORIGIN, RP, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));

type Pk = { pk: ReturnType<typeof softPasskey>; credential_id: string };
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const newPasskey = (): Pk => ({ pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) });
const xy = (p: Pk) => ({ x: Buffer.from(p.pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(p.pk.key.qy.slice(2), "hex").toString("base64url") });

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); });
afterEach(() => c.close());

async function namedAdmin(): Promise<{ key: string; p: Pk; up: () => Promise<string> }> {
  const k = await newAdminKey({ id: "ops-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const p = newPasskey();
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, ...xy(p), assertion: signInAssertion(p, ch.json.challenge as string) } })).status).toBe(201);
  const up = async () => {
    const s = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
    const r = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: s.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, s.json.challenge as string) } });
    return r.json.step_up as string;
  };
  return { key: k.key, p, up };
}
const freeze = (key: string, on: boolean, up?: string) => c.req("POST", "/v1/admin/freeze", { key, body: { on, reason: "incident drill" }, ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });

describe("setting it takes a named admin's fresh passkey step-up, in every deployment", () => {
  it("the legacy token, and a named key without a passkey or without a step-up, are refused; nothing is frozen", async () => {
    expect((await freeze(ADMIN_TOKEN, true)).status).toBe(403);
    const k = await newAdminKey({ id: "nopk-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
    c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
    expect((await freeze(k.key, true)).json.code).toBe("admin_passkey_required");
    const a = await namedAdmin();
    expect((await freeze(a.key, true)).json.code).toBe("admin_step_up_required");
    expect((await freezeState(c.env.sql)).on).toBe(false);
  });
});

describe("while it stands", () => {
  it("every write answers 503 platform_frozen; reads, the sign-in and the admin's routes still work; lifted, writes work again", async () => {
    const a = await namedAdmin();
    const on = await freeze(a.key, true, await a.up());
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(on.json).toMatchObject({ on: true, by: "ops-2026q4", reason: "incident drill" });
    const write = await c.req("POST", "/v1/keys", { key: A.session, body: { name: "during the freeze", scopes: ["read"] } });
    expect([write.status, write.json.code]).toEqual([503, "platform_frozen"]);
    // Widening access waits: an enrolment, and an admin write other than the freeze itself (a new company).
    expect((await c.req("POST", "/v1/auth/enrol", { body: { tenant: "alpha" } })).status).toBe(503);
    expect((await c.req("POST", "/v1/admin/tenants", { key: a.key, body: { slug: "during", name: "During", owner: { display_name: "O" } }, headers: { [ADMIN_STEP_UP_HEADER]: await a.up() } })).status).toBe(503);
    // Signing in with an account waits too, and says what does work: the passkey.
    for (const step of ["start", "finish"]) {
      const o = await c.req("POST", `/v1/auth/oidc/google/${step}`, { body: { tenant: "alpha" } });
      expect([o.status, o.json.code]).toEqual([503, "platform_frozen"]);
      expect(o.json.error).toMatch(/Log in with your passkey/);
    }
    // What only tightens passes the gate: a key revoked, a session ended (their own checks then answer).
    expect((await c.req("DELETE", "/v1/keys/k_nonexistent", { key: A.session })).status).not.toBe(503);
    expect((await c.req("GET", "/v1/invoices", { key: A.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/auth/challenge", { body: { tenant: "alpha" } })).status).toBe(200);
    const token = await c.req("GET", "/v1/connect/airwallex/token", { key: A.key });
    expect([token.status, token.json.code]).toEqual([503, "platform_frozen"]);
    expect((await c.req("GET", "/v1/admin/freeze", { key: a.key, headers: { [ADMIN_STEP_UP_HEADER]: await a.up() } })).json).toMatchObject({ on: true });
    expect((await freeze(a.key, false, await a.up())).json).toMatchObject({ on: false });
    expect((await c.req("POST", "/v1/keys", { key: A.session, body: { name: "after the freeze", scopes: ["read"] } })).status).toBe(201);
  });

  it("a company can still be told of a data breach, and write its own down with its hours: records only; another write waits", async () => {
    const a = await namedAdmin(), at = c.clock.now.toISOString();
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "drill", now: c.clock.now });
    const told = await c.req("POST", `/v1/admin/tenants/${A.id}/breach-notice`, { key: a.key, headers: { [ADMIN_STEP_UP_HEADER]: await a.up() }, body: { confirm_name: "alpha test company", reference: "INC-2026-001", aware_at: at, what: "A supplier of Purser was hacked." } });
    expect(told.status, JSON.stringify(told.json)).toBe(201);
    const own = await c.req("POST", "/v1/incidents", { key: A.session, body: { aware_at: at, what: "We were told by Purser." } });
    expect(own.status, JSON.stringify(own.json)).toBe(201);
    expect((await c.req("POST", `/v1/incidents/${own.json.id as string}/lines`, { key: A.session, body: { kind: "reported", reported_at: at, reference: "AP-1" } })).status).toBe(201);
    expect((await c.req("POST", "/v1/keys", { key: A.session, body: { name: "x", scopes: ["read"] } })).status).toBe(503);
  });

  it("a freeze that cannot be read counts as standing: writes and the bank guard refuse, reads go on", async () => {
    const real = c.env.sql.first.bind(c.env.sql);
    c.env.sql.first = (async (q: string, p?: unknown[]) => { if (q.includes("FROM platform_freeze")) throw new Error("D1 down"); return real(q, p as never); }) as typeof c.env.sql.first;
    const st = await freezeState(c.env.sql);
    expect(st).toMatchObject({ on: true, unreadable: true });
    const w = await c.req("POST", "/v1/keys", { key: A.session, body: { name: "x", scopes: ["read"] } });
    expect([w.status, w.json.code]).toEqual([503, "platform_frozen"]);
    expect((await c.req("GET", "/v1/invoices", { key: A.session })).status).toBe(200);
    expect(await cloudGuard({ sql: c.env.sql, tenantId: A.id, gateway: true, cacheMs: 0 }).blocked()).toMatch(/^the platform is frozen by its operator/);
    c.env.sql.first = real as typeof c.env.sql.first;
  });

  it("the passes are exact: reads, sign-in and sign-out, the admin's sign-in and the freeze, and only what tightens", () => {
    for (const [m, p] of [["POST", "/v1/auth/enrol"], ["POST", "/v1/auth/invite"], ["POST", "/v1/admin/tenants"], ["POST", "/v1/admin/tenants/{id}/recovery/{request}/approve"], ["POST", "/v1/admin/passkey"], ["POST", "/v1/engine/proposals/{id}/release"], ["POST", "/v1/engine/invoices/{id}/pay"], ["POST", "/v1/keys"]] as const) expect(passesFreeze(m, p), `${m} ${p}`).toBe(false);
    for (const [m, p] of [["GET", "/v1/invoices"], ["POST", "/v1/auth/login"], ["POST", "/v1/admin/freeze"], ["POST", "/v1/engine/emergency-stop"], ["POST", "/v1/engine/payment-stop"], ["POST", "/v1/engine/proposals/{id}/cancel"], ["POST", "/v1/engine/passkeys/{credential}/revoke"], ["POST", "/v1/recovery/{request}/cancel"], ["DELETE", "/v1/keys/{id}"], ["DELETE", "/v1/sessions/{id}"], ["POST", "/v1/security/devices/lost"], ["POST", "/v1/auth/cfo-stop/challenge"], ["POST", "/v1/auth/cfo-stop"]] as const) expect(passesFreeze(m, p), `${m} ${p}`).toBe(true);
    expect([cardActionThroughFreeze("freeze"), cardActionThroughFreeze("unfreeze"), cardActionThroughFreeze("limits")]).toEqual([true, false, false]);
    // Review C5: a connected bank account's access token is not handed out while the freeze stands.
    expect(passesFreeze("GET", "/v1/connect/{provider}/token")).toBe(false);
  });

  it("the cloud's side of the bank gateway sends nothing", async () => {
    const g = cloudGuard({ sql: c.env.sql, tenantId: A.id, gateway: true, cacheMs: 0 });
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "drill", now: c.clock.now });
    expect(await g.blocked()).toMatch(/^the platform is frozen by its operator/);
    await setFreeze(c.env.sql, { on: false, by: "test", reason: "drill over", now: c.clock.now });
    expect(await g.blocked()).not.toMatch(/frozen/);
  });
});

describe("kit11's gateways", () => {
  const KEY = { AWX_ACT_CLIENT_ID: "client-id", AWX_ACT_API_KEY: "api-key-secret", AWX_GATEWAY_WRITE: "on" };
  it("send no write and no money call while PLATFORM_FREEZE is on; the sandbox is never asked", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => { seen.push(url); return Response.json({ token: "t" }); }) as unknown as typeof fetch;
    const desk = new AwxGatewayDesk({ ...KEY, PLATFORM_FREEZE: "on" }, { fetchImpl });
    const money = await desk.call({ method: "POST", path: "/transfers/create", body: { request_id: "req-12345678", metadata: { approval_sha256: "a".repeat(64) } } });
    expect(money).toMatchObject({ ok: false, status: 503, code: "platform_frozen" });
    expect(await desk.call({ method: "POST", path: "/beneficiaries/create", body: {} })).toMatchObject({ code: "platform_frozen" });
    expect(seen).toEqual([]);
  });

  it("only the exact word on freezes, and the card gateway lets through reads and card freezes only", () => {
    expect([kitFrozen("on"), kitFrozen("ON"), kitFrozen("yes"), kitFrozen(undefined)]).toEqual([true, false, false, false]);
    expect([...CARD_OPS_THROUGH_FREEZE].sort()).toEqual(["card", "freeze_many", "list", "scope", "transactions"]);
  });
});

describe("scripts/freeze.ts", () => {
  it("freezing tries both sides: with the Cloud unreachable kit11 is still set, each is reported, and the run is not ok (review C3)", async () => {
    const plan = freezePlan(["on", "bank", "incident"], "https://cloud.example");
    const kit: string[] = [];
    const r = await runFreeze(plan, { cloud: async () => { throw new Error("fetch failed"); }, kit11: () => { kit.push(plan.kit11.input); } });
    expect(kit).toEqual(["on"]);
    expect(r).toMatchObject({ ok: false, kit11: "done", cloud: expect.stringMatching(/^the Cloud could not be reached/) });
    // And kit11 failing still has the Cloud asked.
    let asked = 0;
    const r2 = await runFreeze(plan, { cloud: async () => { asked++; return { ok: true, status: 200 }; }, kit11: () => { throw new Error("wrangler failed"); } });
    expect([asked, r2.ok, r2.cloud]).toEqual([1, false, "done"]);
  });

  it("lifting lifts kit11 first, and the Cloud only once kit11 is lifted", async () => {
    const plan = freezePlan(["off", "all", "clear"], "https://cloud.example");
    let asked = 0;
    const r = await runFreeze(plan, { cloud: async () => { asked++; return { ok: true, status: 200 }; }, kit11: () => { throw new Error("wrangler failed"); } });
    expect([asked, r.ok]).toEqual([0, false]);
    const order: string[] = [];
    expect((await runFreeze(plan, { cloud: async () => { order.push("cloud"); return { ok: true, status: 200 }; }, kit11: () => { order.push("kit11"); } })).ok).toBe(true);
    expect(order).toEqual(["kit11", "cloud"]);
  });

  it("is exactly on|off with a reason and the cloud's https origin; kit11's secret follows it", () => {
    expect(freezePlan(["on", "bank", "incident"], "https://cloud.example")).toMatchObject({ on: true, reason: "bank incident", cloud: { url: "https://cloud.example/v1/admin/freeze" }, kit11: { input: "on" } });
    expect(freezePlan(["off", "all clear"], "https://cloud.example").kit11.input).toBe("off");
    // Half done, either order leaves the Cloud frozen: freezing sets the Cloud first; lifting lifts kit11 first.
    expect([freezePlan(["on", "drill"], "https://cloud.example").steps, freezePlan(["off", "drill"], "https://cloud.example").steps]).toEqual([["cloud", "kit11"], ["kit11", "cloud"]]);
    expect(() => freezePlan(["approve", "x y z"], "https://cloud.example")).toThrow(/usage/);
    expect(() => freezePlan(["on"], "https://cloud.example")).toThrow(/reason/);
    expect(() => freezePlan(["on", "drill"], "http://cloud.example")).toThrow(/https origin/);
  });
});

describe("with a company's engine: the CFO can still tighten while the freeze stands", () => {
  let e: TestCloud, B: TestTenant, counter = 0;
  const phone = new FakeAuthenticator("platform");
  interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
  const approve = (p: Proposal) => e.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: B.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  const proposal = async (id: string) => (await e.req("GET", `/v1/engine/proposals/${id}`, { key: B.session })).json.proposal as Proposal;

  beforeAll(async () => {
    e = testCloud({ engine: true });
    B = await e.tenant("northwind");
    expect((await e.req("POST", "/v1/company", { key: B.session, body: { language: "en" } })).status).toBe(200);
    const start = await e.req("POST", "/v1/engine/passkey/start", { key: B.session });
    expect((await e.req("POST", "/v1/engine/passkey/finish", { key: B.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  }, 120_000);
  afterAll(() => e.close());

  it("the stop is pulled and its approval passes; lifting it, a loosening and a payment's approval are refused", async () => {
    // Before the freeze: a payment waiting for the CFO, and a policy change that loosens.
    expect((await e.req("POST", "/v1/engine/documents", { key: B.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } })).status).toBe(200);
    expect((await e.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: B.session })).status).toBe(200);
    const payment = await proposal("P-0001");
    // The rule is off by default: switched on first (it tightens; signed now), so switching it off again loosens.
    const on = await e.req("POST", "/v1/engine/policy/second-key", { key: B.session, body: { changes: [{ key: "approval.second_key_new_payee", to: "on" }] } });
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect((await approve(on.json.proposal as Proposal)).json).toMatchObject({ status: "approved" });
    const asked = await e.req("POST", "/v1/engine/policy/second-key", { key: B.session, body: { changes: [{ key: "approval.second_key_new_payee", to: "off" }] } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(200);
    const loosen = asked.json.proposal as Proposal;
    expect(loosen).toMatchObject({ kind: "policy_change", status: "PENDING_APPROVAL" });
    await setFreeze(e.env.sql, { on: true, by: "test", reason: "drill", now: e.clock.now });
    const pull = await e.req("POST", "/v1/engine/emergency-stop", { key: B.session, body: { on: true } });
    expect(pull.status, JSON.stringify(pull.json)).toBe(200);
    expect((await approve(pull.json.proposal as Proposal)).json).toMatchObject({ status: "approved" });
    // A person's stop works too, and is not lifted while the freeze stands (22 Dec, src/policy/personStop.ts).
    expect((await e.req("POST", "/v1/engine/payment-stop", { key: B.session, body: { on: true } })).status).toBe(200);
    expect((await e.req("POST", "/v1/engine/payment-stop", { key: B.session, body: { on: false } })).json.code).toBe("platform_frozen");
    const lift = await e.req("POST", "/v1/engine/emergency-stop", { key: B.session, body: { on: false } });
    expect([lift.status, lift.json.code]).toEqual([503, "platform_frozen"]);
    const pay = await approve(payment);
    expect([pay.status, pay.json.code]).toEqual([503, "platform_frozen"]);
    const loose = await approve(loosen);
    expect([loose.status, loose.json.code]).toEqual([503, "platform_frozen"]);
    expect((await proposal(loosen.id)).status).toBe("PENDING_APPROVAL");
    // The payment is still waiting, unapproved; a cancel passes the freeze gate (only its own checks answer it).
    expect((await proposal("P-0001")).status).toBe("PENDING_APPROVAL");
    expect((await e.req("POST", "/v1/engine/proposals/P-0001/cancel", { key: B.session, body: {} })).status).not.toBe(503);
  }, 120_000);
});

describe("a payout the freeze stopped before the bank: the row's end state (review 1.5)", () => {
  /** Airwallex behind a frozen rail: the next creates answer as RoutedRail does for a freeze (HeldBeforeCreate), after an optional lost answer. */
  class FrozenRail extends FakeAirwallex {
    plan: ("lost" | "frozen" | "fee" | "feeMade")[] = [];
    /** The strict look-up fails once a create has been tried (the ledger-behind check before it still answers). */
    lookUpFails = false;
    creates = 0;
    override async findTransferByRequestIdStrict(id: string) {
      if (this.lookUpFails && this.creates > 0) throw new Error("look-up unavailable");
      return super.findTransferByRequestIdStrict(id);
    }
    override async createTransfer(t: NewTransfer): Promise<Transfer> {
      this.creates++;
      const n = this.plan.shift();
      if (n === "fee") throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create");
      if (n === "feeMade") { await super.createTransfer(t); throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); }
      if (n === "lost") throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up"));
      if (n === "frozen") throw new HeldBeforeCreate(`${FROZEN_PREFIX}: nothing is sent to Airwallex until it is lifted`);
      return super.createTransfer(t);
    }
  }
  const doc = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
  async function approvedPayment() {
    const awx = new FrozenRail();
    const db = permitTypedApprovals(openDb(":memory:"));
    await seedTreasury(db, awx, awx);
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(doc), doc);
    if (out.kind !== "proposed") throw new Error(out.reason);
    decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
    const rid = (out.terms as unknown as { transfer_request_id: string }).transfer_request_id;
    const row = () => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null };
    return { awx, db, id: out.proposal.proposal_id, row };
  }
  const FAST = { delaysMs: [], sleep: async () => {} };

  it("a first send held by the freeze closes its row: nothing was sent, nothing stays under way", async () => {
    const w = await approvedPayment();
    w.awx.plan = ["frozen"];
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST)).rejects.toBeInstanceOf(HeldBeforeCreate);
    expect(w.row()).toEqual({ status: "CANCELLED", transfer_id: null });
    expect(w.awx.transfers).toEqual([]);
  });

  // Review C1: held by the freeze after an earlier attempt (a fee refusal, then the resend): the row is closed only when a
  // strict look-up finds nothing; what it finds is adopted; a look-up that fails leaves the row SUBMITTING.
  const RETRY = { delaysMs: [0], sleep: async () => {} };
  it("after a fee refusal, a resend held by the freeze: nothing at Airwallex, so the row is closed", async () => {
    const w = await approvedPayment();
    w.awx.plan = ["fee", "frozen"];
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), RETRY)).rejects.toBeInstanceOf(HeldBeforeCreate);
    expect(w.row()).toEqual({ status: "CANCELLED", transfer_id: null });
  });

  it("after a fee refusal whose create had landed, a resend held by the freeze: the look-up finds it and it is adopted", async () => {
    const w = await approvedPayment();
    w.awx.plan = ["feeMade", "frozen"];
    await executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), RETRY);
    expect(w.awx.transfers).toHaveLength(1);
    expect(w.row().transfer_id).toBe(w.awx.transfers[0]!.id);
  });

  it("after a fee refusal, a resend held by the freeze and a look-up that fails: the row stays SUBMITTING", async () => {
    const w = await approvedPayment();
    w.awx.plan = ["fee", "frozen"];
    w.awx.lookUpFails = true;
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), RETRY)).rejects.toBeInstanceOf(HeldBeforeCreate);
    expect(w.row()).toEqual({ status: "SUBMITTING", transfer_id: null });
  });

  it("after a lost answer, a resend held by the freeze leaves the row SUBMITTING, to be looked up", async () => {
    const w = await approvedPayment();
    w.awx.plan = ["lost", "frozen"];
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST)).rejects.toBeInstanceOf(HeldBeforeCreate);
    expect(w.row()).toEqual({ status: "SUBMITTING", transfer_id: null });
  });
});
