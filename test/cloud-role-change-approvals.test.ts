// Who approves after a person change (money-path review of 12 Dec 2026; cloud/src/people.ts, cloud/src/auth.ts
// companyHasCfo, docs/security/approver-continuity.md "An insider owner deactivates the CFO"):
// - a deactivated CFO still counts as the company's CFO: an owner whose approval key was enrolled before the company had
//   a CFO does not gain the approval by deactivating the CFO;
// - every role change revokes the person's approval keys first, into the CFO role too: a key enrolled as an owner (no
//   cooling-off) never approves as the CFO's;
// - a CFO who becomes an owner loses their keys, and what they signed that has not run goes back for a new signature.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

// The engine loads on first use; each test files, signs and changes people on it.
vi.setConfig({ testTimeout: 60_000 });

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
let c: TestCloud, A: TestTenant, counter = 0;
const SLUG = "roles-approve";
const stubEmail: EmailProvider = { name: "stand-in", async send() { return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true });
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant(SLUG);
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
}, 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

/** `who` enrols an approval key with a fresh sign-in's passkey check; answers the authenticator that holds it. */
async function enrolApprovalKey(who: { session: string; passkey: TestTenant["ownerPasskey"] }): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: who.session, headers: await stepUpHeaders(c, who.session, who.passkey) });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  const f = await c.req("POST", "/v1/engine/passkey/finish", { key: who.session, headers: await stepUpHeaders(c, who.session, who.passkey), body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  expect(f.status, JSON.stringify(f.json)).toBe(200);
  return phone;
}
async function filed(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const r = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
}
const approve = (session: string, phone: FakeAuthenticator, p: Proposal) =>
  c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
/** A CFO who signs: their approval key confirmed by the owner's (the company's first key otherwise) and past its cooling-off. */
async function signingCfo(name: string, by?: FakeAuthenticator): Promise<TestPerson & { phone: FakeAuthenticator }> {
  const p = await addPerson(c, SLUG, A.session, "cfo", name), phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) });
  const body = { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
  let f = await c.req("POST", "/v1/engine/passkey/finish", { key: p.session, body });
  if (by) f = await c.req("POST", "/v1/engine/passkey/finish", { key: p.session, body: { ...body, endorsement: by.sign({ challenge: (f.json.endorse as { challenge: string }).challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  expect(f.status, JSON.stringify(f.json)).toBe(200);
  vi.setSystemTime(Date.now() + 73 * 3_600_000);
  c.clock.now = new Date(c.clock.now.getTime() + 73 * 3_600_000);
  A.session = await signIn(c, SLUG, A.ownerPasskey);
  return { ...p, phone };
}
const statusOf = async (id: string) => ((await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal).status;
const asOwner = async (method: string, path: string, body: unknown) => c.req(method, path, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), ...(body === undefined ? {} : { body }) });

describe("an insider owner deactivates the CFO", () => {
  it("gains no approval: the owner's old approval key (from before the CFO) is refused, 403, while the CFO is deactivated", async () => {
    // The owner enrolled an approval key while the company had no CFO (no cooling-off: the company's first key).
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const p = await filed();
    // With a CFO, the owner does not approve.
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect(((await c.req("GET", "/v1/me", { key: A.session })).json as { approves: unknown }).approves).toBeNull();
    const after = await approve(A.session, ownerPhone, p);
    expect(after.status).toBe(403);
    expect(after.json.error).toMatch(/this company has a CFO/);
    expect(await statusOf(p.id)).toBe("PENDING_APPROVAL");
    // Reactivated, the CFO approves again with a new approval key (their old ones were revoked at the deactivation).
    expect((await asOwner("POST", `/v1/users/${cfo.id}/reactivate`, {})).status).toBe(200);
    expect(((await c.req("GET", "/v1/me", { key: await signIn(c, SLUG, cfo.passkey) })).json as { approves: unknown }).approves).toBe("cfo");
  });
});

describe("an owner who also signs in as a CFO they added (finding 4)", () => {
  it("cannot make their old approval key the CFO's by enrolling it again: refused, and it approves nothing in that session", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const p = await filed();
    const id = ownerPhone.credentialId;
    const claimed = await c.req("POST", "/v1/engine/passkey/finish", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey),
      body: { code: "x", credential: { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: "AA", attestationObject: "AA" } } } });
    expect(claimed.status, JSON.stringify(claimed.json)).toBe(409);
    expect(claimed.json.error).toMatch(/not yours/);
    const engine = await c.req("GET", "/v1/engine", { key: A.session });
    expect((engine.json as unknown as { passkeys: { credential_id: string; person: string }[] }).passkeys).toMatchObject([{ credential_id: id, person: A.owner }]);
    const out = await approve(cfo.session, ownerPhone, p);
    expect(out.status).toBe(403);
    expect(out.json).toMatchObject({ code: "not_your_key" });
    expect(await statusOf(p.id)).toBe("PENDING_APPROVAL");
  });

  it("cannot finish, as the CFO, a registration the owner started", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    // With a CFO in the company an owner may not even start one; a CFO's registration is another CFO's to finish as little.
    const starter = s.status === 200 ? { session: A.session, passkey: A.ownerPasskey, s } : await (async () => {
      const dana = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
      return { ...dana, s: await c.req("POST", "/v1/engine/passkey/start", { key: dana.session, headers: await stepUpHeaders(c, dana.session, dana.passkey) }) };
    })();
    expect(starter.s.status, JSON.stringify(starter.s.json)).toBe(200);
    const body = { code: starter.s.json.code, credential: new FakeAuthenticator("platform").register({ challenge: starter.s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
    const other = await c.req("POST", "/v1/engine/passkey/finish", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body });
    expect(other.status, JSON.stringify(other.json)).toBe(409);
    expect(other.json.error).toMatch(/started by someone else/);
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: starter.session, headers: await stepUpHeaders(c, starter.session, starter.passkey), body })).status).toBe(200);
  });
});

describe("a role change into the CFO role", () => {
  it("revokes the owner's earlier approval keys: self-promoted to CFO, the old key approves nothing", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const self = await asOwner("POST", `/v1/users/${A.owner}/role`, { role: "cfo" });
    expect(self.status, JSON.stringify(self.json)).toBe(200);
    expect(self.json).toMatchObject({ from: "owner", to: "cfo", approval_keys_revoked: 1 });
    // Bea, still an owner, files a payment; the new CFO signs its exact terms with the key enrolled as an owner.
    const up = await c.req("POST", "/v1/engine/samples/clean", { key: bea.session });
    const filedByBea = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: bea.session });
    expect(filedByBea.status, JSON.stringify(filedByBea.json)).toBe(200);
    const p = filedByBea.json.proposal as Proposal;
    const session = await signIn(c, SLUG, A.ownerPasskey);
    expect(((await c.req("GET", "/v1/me", { key: session })).json as { approves: unknown }).approves).toBe("cfo");
    const old = await approve(session, ownerPhone, p);
    expect(old.json).toMatchObject({ status: "refused", message: "this passkey was revoked" });
    expect(((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: bea.session })).json.proposal as Proposal).status).toBe("PENDING_APPROVAL");
  });
});

describe("a CFO who becomes an owner while a second CFO stays", () => {
  it("loses their approval keys, and what they signed that has not run goes back for a new signature", async () => {
    const c1 = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const c1Phone = await enrolApprovalKey({ session: c1.session, passkey: c1.passkey });
    await signingCfo("Dana CFO", c1Phone);
    c1.session = await signIn(c, SLUG, c1.passkey);
    const p = await filed();
    const a = await approve(c1.session, c1Phone, p);
    expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null });
    const r = await asOwner("POST", `/v1/users/${c1.id}/role`, { role: "owner" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ from: "cfo", to: "owner", approval_keys_revoked: 1, approvals_voided: [p.id] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    A.session = await signIn(c, SLUG, A.ownerPasskey);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    expect(await statusOf(p.id)).toBe("NEEDS_REAPPROVAL");
  });
});

describe("the company's last CFO keeps the role (money-path review, 12 Dec 2026)", () => {
  it("an owner with a pre-CFO approval key cannot demote the only CFO, to viewer or to owner: 409 last_cfo, and still cannot approve", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    for (const role of ["viewer", "owner", "accountant", "clerk"]) {
      const r = await asOwner("POST", `/v1/users/${cfo.id}/role`, { role });
      expect(r.status, role).toBe(409);
      expect(r.json).toMatchObject({ code: "last_cfo" });
      expect(r.json.error).toMatch(/erase them \(that waits 72 hours, and the CFO can stop it\)/);
    }
    // Refused before the engine was asked: the CFO's role, session and approval stand; the owner approves nothing.
    expect((await c.req("GET", "/v1/me", { key: cfo.session })).json).toMatchObject({ role: "cfo", approves: "cfo" });
    const p = await filed();
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
    // Deactivated, the only CFO still cannot be demoted.
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect((await asOwner("POST", `/v1/users/${cfo.id}/role`, { role: "viewer" })).json).toMatchObject({ code: "last_cfo" });
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
  });

  it("with a second CFO who signs, the demotion goes through, and the owner still cannot approve; one who only signs in is not enough", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const c1 = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    expect((await asOwner("POST", `/v1/users/${c1.id}/role`, { role: "viewer" })).json).toMatchObject({ code: "last_cfo" });
    await signingCfo("Dana CFO", ownerPhone);
    const r = await asOwner("POST", `/v1/users/${c1.id}/role`, { role: "viewer" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const p = await filed();
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
    // Dana is now the last CFO who signs: her demotion is refused.
    const dana = (await c.env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND display_name = ?", [A.id, "Dana CFO"]))!;
    expect((await asOwner("POST", `/v1/users/${dana.id}/role`, { role: "owner" })).json).toMatchObject({ code: "last_cfo" });
  });

  it("two demotions at once of the last two CFOs: one goes through, the other is refused; a CFO remains", async () => {
    const owner1 = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const c1 = await signingCfo("Cleo CFO", owner1), c2 = await signingCfo("Dana CFO", c1.phone);
    const [h1, h2] = [await stepUpHeaders(c, A.session, A.ownerPasskey), await stepUpHeaders(c, A.session, A.ownerPasskey)];
    const both = await Promise.all([
      c.req("POST", `/v1/users/${c1.id}/role`, { key: A.session, headers: h1, body: { role: "viewer" } }),
      c.req("POST", `/v1/users/${c2.id}/role`, { key: A.session, headers: h2, body: { role: "viewer" } }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.json).toMatchObject({ code: "last_cfo" });
    const { companyHasCfo } = await import("../cloud/src/auth.js");
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(true);
  });

  it("the commit's own guard refuses a write that would leave no CFO, whatever was read before (cfoRemainsGuard)", async () => {
    const { TenantDb, WriteConflict } = await import("../cloud/src/tenant.js");
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const db = new TenantDb(c.env.sql, A.id);
    const at = c.clock.now.toISOString();
    await expect(db.apply([db.update("users", { id: cfo.id }, { role: "viewer" }), db.cfoRemainsGuard(at)])).rejects.toBeInstanceOf(WriteConflict);
    expect((await db.one<{ role: string }>("users", { id: cfo.id }))?.role).toBe("cfo");
  });
});

describe("the company's last CFO keeps a passkey (DELETE /v1/users/{id}/passkeys/{credential})", () => {
  it("an owner with a pre-CFO approval key cannot remove the only CFO's last passkey: 409 last_cfo; the CFO keeps the approval, the owner 403", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const r = await asOwner("DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`, undefined);
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ code: "last_cfo" });
    expect((await c.req("GET", "/v1/me", { key: cfo.session })).json).toMatchObject({ role: "cfo", approves: "cfo" });
    expect(await c.env.sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ? AND credential_id = ?", [A.id, cfo.passkey.credential_id])).toBeTruthy();
    const p = await filed();
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
    // Deactivated, the only CFO's passkey still cannot be removed.
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect((await asOwner("DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`, undefined)).json).toMatchObject({ code: "last_cfo" });
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
  });

  it("with a second CFO who signs, the removal goes through, and the owner still cannot approve", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const c1 = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await signingCfo("Dana CFO", ownerPhone);
    const r = await asOwner("DELETE", `/v1/users/${c1.id}/passkeys/${c1.passkey.credential_id}`, undefined);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: c1.session })).status).toBe(401);
    const p = await filed();
    expect((await approve(A.session, ownerPhone, p)).status).toBe(403);
  });

  it("two removals at once of the last two CFOs' passkeys: one goes through, the other is refused; a CFO remains", async () => {
    const owner1 = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const c1 = await signingCfo("Cleo CFO", owner1), c2 = await signingCfo("Dana CFO", c1.phone);
    const [h1, h2] = [await stepUpHeaders(c, A.session, A.ownerPasskey), await stepUpHeaders(c, A.session, A.ownerPasskey)];
    const both = await Promise.all([
      c.req("DELETE", `/v1/users/${c1.id}/passkeys/${c1.passkey.credential_id}`, { key: A.session, headers: h1 }),
      c.req("DELETE", `/v1/users/${c2.id}/passkeys/${c2.passkey.credential_id}`, { key: A.session, headers: h2 }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.json).toMatchObject({ code: "last_cfo" });
    const { companyHasCfo } = await import("../cloud/src/auth.js");
    expect(await companyHasCfo(c.env.sql, A.id)).toBe(true);
  });

  it("the commit's guard alone refuses deleting the last CFO's last passkey", async () => {
    const { TenantDb, WriteConflict } = await import("../cloud/src/tenant.js");
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const db = new TenantDb(c.env.sql, A.id);
    await expect(db.apply([db.delete("credentials", { user_id: cfo.id }), db.cfoRemainsGuard(c.clock.now.toISOString())])).rejects.toBeInstanceOf(WriteConflict);
    expect(await db.count("credentials", { user_id: cfo.id })).toBe(1);
  });
});

// Review of 22 Dec 2026: the route asked whether the signed-in person may approve, and the engine whether the key is
// one of the company's, but nobody asked whether the key is this person's.
describe("an approval is the signed-in person's, with their own key", () => {
  it("the owner's pre-CFO key sent in the CFO's session is refused, 403 not_your_key, and nothing is stored; the CFO's own key then pays", async () => {
    const ownerPhone = await enrolApprovalKey({ session: A.session, passkey: A.ownerPasskey });
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const p = await filed();
    const borrowed = await approve(cfo.session, ownerPhone, p);
    expect(borrowed.status, JSON.stringify(borrowed.json)).toBe(403);
    expect(borrowed.json).toMatchObject({ code: "not_your_key", status: "refused" });
    expect(await statusOf(p.id)).toBe("PENDING_APPROVAL");
    const seen = (await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: A.session })).json.proposal as { cosigned_by?: string[] };
    expect(seen.cosigned_by ?? []).toEqual([]);
  });

  it("a person removes their own lost security key; nobody else's is listed or removed", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), dana = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    await enrolApprovalKey({ session: cfo.session, passkey: cfo.passkey });
    const yubi = new FakeAuthenticator("cross-platform");
    const up = async (who: typeof cfo) => stepUpHeaders(c, who.session, who.passkey);
    const s = await c.req("POST", "/v1/engine/security-key/start", { key: cfo.session, headers: await up(cfo) });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const f = await c.req("POST", "/v1/engine/security-key/finish", { key: cfo.session, headers: await up(cfo), body: { credential: yubi.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect(f.status, JSON.stringify(f.json)).toBe(200);
    const mine = async (who: typeof cfo) => ((await c.req("GET", "/v1/engine", { key: who.session })).json.my_security_keys as { credential_id: string }[]);
    const id = (await mine(cfo))[0]!.credential_id;
    expect(await mine(dana)).toEqual([]);
    const path = `/v1/engine/passkeys/${encodeURIComponent(id)}/revoke`;
    expect((await c.req("POST", path, { key: dana.session, headers: await up(dana) })).status).toBe(404);
    const gone = await c.req("POST", path, { key: cfo.session, headers: await up(cfo) });
    expect(gone.json, JSON.stringify(gone.json)).toMatchObject({ revoked: id, kind: "security_key", person: cfo.id });
    expect(await mine(cfo)).toEqual([]);
    expect(await c.env.sql.first("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'security_key.removed'", [A.id])).not.toBeNull();
  });
});

describe("the approval key of someone whose access ended (24 Dec 2026)", () => {
  const started = async (who: { session: string; passkey: TestTenant["ownerPasskey"] }) => c.req("POST", "/v1/engine/passkey/start", { key: who.session, headers: await stepUpHeaders(c, who.session, who.passkey) });

  it("a CFO deactivated gets none, reactivated they do; a change that is refused leaves them able to", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const barred = async () => c.env.engine!(A.id).admitPasskey(cfo.id);
    expect((await asOwner("POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    // The engine keeps the mark after the database's step (and gives it back once, here only to look).
    expect(await barred()).toEqual({ admitted: true });
    expect(await barred()).toEqual({ admitted: false });
    await c.env.engine!(A.id).forgetPasskey(cfo.id, { why: "deactivation" });
    const back = await asOwner("POST", `/v1/users/${cfo.id}/reactivate`, {});
    expect(back.status, JSON.stringify(back.json)).toBe(200);
    expect(back.json.note).toBeUndefined();
    expect(await barred()).toEqual({ admitted: false });
    const session = await signIn(c, SLUG, cfo.passkey);
    expect((await started({ session, passkey: cfo.passkey })).status).toBe(200);
  });

  it("between the engine's step and the database's no key is started, and a role that does not approve keeps it so", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await c.env.engine!(A.id).forgetPasskey(cfo.id, { why: "deactivation" });
    const s = await started(cfo);
    expect(s.status, JSON.stringify(s.json)).toBe(403);
    expect(s.json.error).toMatch(/does not approve payments/);
    const dana = await signingCfo("Dana CFO");
    // Another role that approves: they enrol; one that does not: the engine goes on refusing.
    expect((await asOwner("POST", `/v1/users/${cfo.id}/role`, { role: "viewer" })).status).toBe(200);
    expect(await c.env.engine!(A.id).admitPasskey(cfo.id)).toEqual({ admitted: true });
    await c.env.engine!(A.id).forgetPasskey(cfo.id, { why: "deactivation" });
    expect((await asOwner("POST", `/v1/users/${cfo.id}/role`, { role: "cfo" })).status).toBe(200);
    expect(await c.env.engine!(A.id).admitPasskey(cfo.id)).toEqual({ admitted: false });
    expect(dana.id).not.toBe(cfo.id);
  });
});
