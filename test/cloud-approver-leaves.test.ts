// A person who approved leaves while what they signed still waits (docs/security/approver-continuity.md, "Person
// leaves"). Erased (POST /v1/users/{id}/erase), their approval keys are revoked; a payment they approved that waits in
// the CFO's cancel window does not run when the window ends: it goes back (NEEDS_REAPPROVAL, audited with the reason),
// its invoice can be filed again, and a person still at the company signs it. Nothing is paid, nothing is deleted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const stubEmail: EmailProvider = { name: "stand-in", async send() { return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true });
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant("leavers");
  // An alert target, so the confirmation of what was signed reaches someone and the payment is not held for it.
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterEach(() => { vi.useRealTimers(); c.close(); });

/** Time moves on: the engine's clock and the cloud's. Sessions last 15 minutes, so `who` signs in again. */
async function minutes(m: number, who: { session: string; passkey: { pk: TestTenant["ownerPasskey"]["pk"]; credential_id: string } }) {
  vi.setSystemTime(Date.now() + m * 60_000);
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  who.session = await signIn(c, "leavers", who.passkey);
}

async function approvedInWindow(): Promise<Proposal & { invoice: string }> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const invoice = (up.json.invoice as { id: string }).id;
  const filed = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session });
  expect(filed.status, JSON.stringify(filed.json)).toBe(200);
  const p = filed.json.proposal as Proposal;
  const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null });
  return { ...p, invoice };
}

describe("an approver who leaves while a payment they approved waits in the cancel window", () => {
  it("is erased: the payment never runs; it goes back for a new approval by someone still at the company, and its invoice can be filed again", async () => {
    const b = await addPerson(c, "leavers", A.session, "owner", "Bea Owner");
    const p = await approvedInWindow();
    // Bea erases the approver who signed it, while it waits.
    const erased = await c.req("POST", `/v1/users/${A.owner}/erase`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey), body: {} });
    expect(erased.status, JSON.stringify(erased.json)).toBe(200);
    // The window ends: what the leaver signed does not run.
    const bea = { session: b.session, passkey: b.passkey };
    await minutes(11, bea);
    const retry = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: bea.session });
    expect(retry.status, JSON.stringify(retry.json)).toBe(409);
    const after = (await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: bea.session })).json.proposal as Proposal;
    expect(after.status).toBe("NEEDS_REAPPROVAL");
    // Recorded, with the reason; nothing deleted, nothing paid.
    const events = (await c.req("GET", "/v1/engine/events?limit=200", { key: bea.session })).json.items as { event: string; subject: string; payload?: Record<string, unknown> }[];
    expect(events.some((e) => e.event === "proposal.needs_reapproval" && e.subject === p.id)).toBe(true);
    expect(events.some((e) => e.event === "proposal.executed" && e.subject === p.id)).toBe(false);
    // Every owner is told which approvals went back.
    const sec = (await c.req("GET", "/v1/security/events", { key: bea.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(sec.find((e) => e.kind === "approval.voided")?.detail).toMatchObject({ person: A.owner, proposals: p.id });
    // The invoice can be filed again, for an approver still at the company to sign.
    await c.req("POST", "/v1/engine/sync", { key: bea.session });
    const inv = ((await c.req("GET", "/v1/engine/invoices", { key: bea.session })).json.items as { id: string; status: string }[]).find((i) => i.id === p.invoice);
    expect(inv?.status).toBe("ready");
  });

  for (const change of ["deactivate", "role"] as const) {
    it(`is ${change === "deactivate" ? "deactivated" : "given a role that does not approve"}: the same (cloud/src/people.ts)`, async () => {
      const b = await addPerson(c, "leavers", A.session, "owner", "Bea Owner");
      const p = await approvedInWindow();
      const r = change === "deactivate"
        ? await c.req("POST", `/v1/users/${A.owner}/deactivate`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey), body: {} })
        : await c.req("POST", `/v1/users/${A.owner}/role`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey), body: { role: "viewer" } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ approval_keys_revoked: 1, approvals_voided: [p.id] });
      const bea = { session: b.session, passkey: b.passkey };
      await minutes(11, bea);
      expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: bea.session })).status).toBe(409);
      expect(((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: bea.session })).json.proposal as Proposal).status).toBe("NEEDS_REAPPROVAL");
      const sec = (await c.req("GET", "/v1/security/events", { key: bea.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
      expect(sec.find((e) => e.kind === "approval.voided")?.detail).toMatchObject({ person: A.owner, proposals: p.id });
      expect(sec.find((e) => e.kind === "approval_key.removed")?.detail).toMatchObject({ person: A.owner, revoked: "1" });
    });
  }
});
