// P08-030: a completed owner recovery also ends the lost owner's approval keys in the company's engine. The sign-in side
// (old passkeys, sessions, keys behind the owner and the keys those made, open invites) ends in the same write as the new
// passkey (cloud/src/auth.ts enrolPasskey; test/cloud-rt6.test.ts RT6-R). The approval keys live in the engine, so the
// thief of the lost phone could still sign a payment with it: after the recovery that key approves nothing, what it
// approved that has not run goes back for a new signature, and every owner is told. A new approval key the recovered
// owner enrols starts from scratch (its cooling-off, cloud/src/console.ts).
import { tenantTag } from "../src/audit/ledgerTenant.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import type { DB } from "../src/db/open.js";
import { retryRecoveryRevocations } from "../cloud/src/recovery.js";
import { issueRecovery, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const stubEmail: EmailProvider = { name: "stand-in", async send() { return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } };
let c: TestCloud, A: TestTenant, counter = 0;
const ledgers = new Map<string, DB>();
const lostPhone = new FakeAuthenticator("platform");

/** Redeems the recovery key's enrolment with a new sign-in passkey, as the recovered owner's new phone does. */
async function redeem(e: { enrolment_id: string; token: string }): Promise<{ status: number; pk: ReturnType<typeof softPasskey>; credential_id: string; json: Record<string, unknown> }> {
  const pk = softPasskey();
  const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const a = pk.assert("0x00", { challenge: signInChallengeFor(e.token), origin: ORIGIN, rpId: RP });
  const r = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "recovers", enrolment_id: e.enrolment_id, token: e.token, credential_id,
    x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url"),
    assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
  return { status: r.status, pk, credential_id, json: r.json };
}

async function filed(session: string): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: session });
  const r = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
}
const approveWith = (session: string, p: Proposal, phone: FakeAuthenticator) =>
  c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T09:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  // One clock for the cloud, the engine and Date: a key's enrolment and the recovery are compared by time.
  c.clock.now = new Date("2026-12-10T09:00:00Z");
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant("recovers");
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
  // The owner's approval key, on the phone that is then lost.
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: lostPhone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterEach(() => { vi.useRealTimers(); c.close(); });

describe("a completed owner recovery ends the lost owner's approval keys", () => {
  it("the lost phone's approval key approves nothing afterwards, what it approved that has not run goes back, and every owner is told", async () => {
    // Before the recovery the thief signs a payment with the lost phone; it waits in the cancel window.
    const stolen = await filed(A.session);
    expect((await approveWith(A.session, stolen, lostPhone)).json).toMatchObject({ status: "approved" });

    const r = await issueRecovery(c, A.id, A.owner);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const e = await c.req("POST", `/v1/users/${A.owner}/enrolment`, { key: r.json.recovery_key as string });
    const fresh = await redeem(e.json as { enrolment_id: string; token: string });
    expect(fresh.status, JSON.stringify(fresh.json)).toBe(201);
    expect(fresh.json).toMatchObject({ recovery: true, approval_keys_revoked: 1 });

    const session = await signIn(c, "recovers", fresh);
    // The lost phone's key approves nothing now.
    const next = await filed(session);
    const tried = await approveWith(session, next, lostPhone);
    expect(tried.json.status, JSON.stringify(tried.json)).not.toBe("approved");
    expect(((await c.req("GET", `/v1/engine/proposals/${next.id}`, { key: session })).json.proposal as Proposal).status).toBe("PENDING_APPROVAL");
    // What it approved before the recovery and that has not run goes back for a new signature.
    expect(((await c.req("GET", `/v1/engine/proposals/${stolen.id}`, { key: session })).json.proposal as Proposal).status).toBe("NEEDS_REAPPROVAL");
    // Every owner is told, with the reason.
    const ev = (await c.req("GET", "/v1/security/events", { key: session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(ev.find((x) => x.kind === "approval_key.removed")?.detail).toMatchObject({ person: A.owner, reason: "owner recovery", revoked: "1" });
    // Recorded in the engine as a recovery's revocation, not an erasure: the key keeps its name, the reason says why.
    const ledger = ledgers.get(A.id)!;
    expect(ledger.prepare("SELECT status, label FROM passkeys WHERE credential_id = ?").get(lostPhone.credentialId)).toEqual({ status: "REVOKED", label: "Owner (revoked: owner recovery)" });
    const revoked = ledger.prepare("SELECT payload_json FROM audit_log WHERE event = 'passkey.revoked' AND subject = ?").all(lostPhone.credentialId) as { payload_json: string }[];
    expect(revoked.map((r) => JSON.parse(r.payload_json) as unknown)).toEqual([{ reason: "the owner's account was recovered: approval keys from before the recovery are revoked", ledger_tenant: tenantTag(A.id) }]);
  });

  it("when the engine cannot be reached, the recovery stands; the revocation is retried until it lands, and never takes a key enrolled after the recovery", async () => {
    // The owner has a security key too, on the lost key ring: it stops with the phone.
    const lostUsb = new FakeAuthenticator("cross-platform");
    const usb = await c.req("POST", "/v1/engine/security-key/start", { key: A.session });
    expect(usb.status, JSON.stringify(usb.json)).toBe(200);
    expect((await c.req("POST", "/v1/engine/security-key/finish", { key: A.session, body: { credential: lostUsb.register({ challenge: usb.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const engine = c.env.engine!;
    c.env.engine = (id) => new Proxy(engine(id), { get: (t, k) => (k === "forgetPasskey" ? async () => { throw new Error("engine unreachable"); } : (t as unknown as Record<string | symbol, unknown>)[k]) });
    const r = await issueRecovery(c, A.id, A.owner);
    const e = await c.req("POST", `/v1/users/${A.owner}/enrolment`, { key: r.json.recovery_key as string });
    const fresh = await redeem(e.json as { enrolment_id: string; token: string });
    expect(fresh.status).toBe(201);
    expect(fresh.json).toMatchObject({ recovery: true, approval_keys_revoked: null, note: "the owner's old approval keys could not be revoked yet: Purser tries again every five minutes and tells every owner once they are" });
    // Still unreachable at the next cron: nothing lands, and it stays pending.
    expect(await retryRecoveryRevocations(c.env, c.clock.now)).toEqual({ tried: 1, revoked: 0 });
    c.env.engine = engine;
    // A minute later the engine answers: the cron's retry revokes the key from before the recovery, and tells every owner.
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    vi.setSystemTime(c.clock.now);
    expect(await retryRecoveryRevocations(c.env, c.clock.now)).toEqual({ tried: 1, revoked: 1 });
    const ledger = ledgers.get(A.id)!;
    const status = (cred: string) => (ledger.prepare("SELECT status, label FROM passkeys WHERE credential_id = ?").get(cred) as { status: string; label: string });
    expect(status(lostPhone.credentialId)).toEqual({ status: "REVOKED", label: "Owner (revoked: owner recovery)" });
    const session = await signIn(c, "recovers", fresh);
    const next = await filed(session);
    expect((await approveWith(session, next, lostPhone)).json.status).not.toBe("approved");
    const ev = (await c.req("GET", "/v1/security/events", { key: session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(ev.find((x) => x.kind === "approval_key.revoke_pending")?.detail).toMatchObject({ person: A.owner, reason: "owner recovery" });
    expect(ev.find((x) => x.kind === "approval_key.removed")?.detail).toMatchObject({ person: A.owner, reason: "owner recovery", revoked: "1", security_keys: "1" });
    // Done once: the next cron has nothing left to do.
    expect(await retryRecoveryRevocations(c.env, c.clock.now)).toEqual({ tried: 0, revoked: 0 });
    // A recovery's revocation never takes a key enrolled after the recovery: the recovered owner's new key stays.
    const newPhone = new FakeAuthenticator("platform");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential: newPhone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const recoveredAt = new Date(c.clock.now.getTime() - 60_000).toISOString();
    expect(await engine(A.id).forgetPasskey(A.owner, { why: "recovery", enrolledBefore: recoveredAt })).toEqual({ revoked: 0 });
    expect(status(newPhone.credentialId).status).toBe("ACTIVE");
    // And a recovery's revocation must name the recovery's time.
    await expect(engine(A.id).forgetPasskey(A.owner, { why: "recovery" })).rejects.toThrow(/names the recovery's time/);
  });
});
