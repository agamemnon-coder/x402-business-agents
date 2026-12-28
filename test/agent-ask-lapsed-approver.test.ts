// An agent's ask over its passport carries two people's passkey signatures (cloud/src/agentPassRoutes.ts approveAsk).
// A signature counts only while its signer may still give it: once a signer is deactivated, erased, given another role
// or loses the passkey, the ask waits for the CFO again, and an ask approved before that lets no spend through.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { passportChallenge, signSpend } from "../src/agentpass/passport.js";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { approveAsk } from "../cloud/src/agentPassRoutes.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPerson, aDayOn, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
let c: TestCloud, t: TestTenant, issuer: TestPerson, second: TestPerson;

beforeEach(async () => {
  useCloudPqSecret("agent-passport-routes-test-secret-not-a-real-one-0123456789");
  c = testCloud();
  t = await c.tenant("northwind");
  issuer = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  second = await addPerson(c, "northwind", t.session, "cfo", "Robin Deputy");
  // Who signs first has been here for a day (cloud/src/deciders.ts askedBefore).
  await aDayOn(c, "northwind", t, issuer, second);
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

/** A passport, and a spend far over it: the ask it leaves, and the same request checked again. */
async function anAsk() {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: issuer.session, body: { agent_id: "sourcing", agent_name: "Sourcing agent",
    agent_key: { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 }, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000,
    valid_days: 30, credential_id: issuer.passkey.credential_id } });
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const sha = d.json.sha256 as string;
  expect((await c.req("POST", "/v1/agents/passports", { key: issuer.session, body: { body: d.json.body, assertion: cloudAssertion(issuer.passkey, passportChallenge(sha)) } })).status).toBe(201);
  const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier", amount_cents: 9_000_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
  const check = () => c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: sha, request: s.request, signature: s.signature, charge: { payee: "acct_supplier", amount_cents: 9_000_000, currency: "EUR" } } });
  const first = await check();
  expect(first.json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
  const approve = (p: { session: string; passkey: TestPerson["passkey"] }) => c.req("POST", `/v1/agents/asks/${first.json.ask_id as string}/approve`, { key: p.session,
    body: { credential_id: p.passkey.credential_id, assertion: cloudAssertion(p.passkey, challengeFor(first.json.request_sha256 as string)) } });
  return { check, approve, askId: first.json.ask_id as string, sha: first.json.request_sha256 as string, passport: sha };
}
const callerFor = async (p: TestPerson) => ({ kind: "session", tenantId: t.id, principal: p.id, user: p.id, role: "cfo", scopes: new Set(["read", "approve"]) });
const owner = () => ({ session: t.session, passkey: t.ownerPasskey });
const byOwner = async (method: string, path: string, body?: unknown) => c.req(method, path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), ...(body === undefined ? {} : { body }) });
const WAYS: [string, () => Promise<{ status: number }>][] = [
  ["deactivated", () => byOwner("POST", `/v1/users/${second.id}/deactivate`, {})],
  ["given another role", () => byOwner("POST", `/v1/users/${second.id}/role`, { role: "viewer" })],
  ["erased", () => byOwner("POST", `/v1/users/${second.id}/erase`, {})],
  ["without their passkey", () => byOwner("DELETE", `/v1/users/${second.id}/passkeys/${second.passkey.credential_id}`)],
];

describe("an agent's ask whose approver may no longer approve", () => {
  it.each(WAYS)("first approver %s: the second approval is refused, the ask waits for the CFO again", async (_how, leave) => {
    const { check, approve } = await anAsk();
    expect((await approve(second)).json).toMatchObject({ status: "first_approved" });
    expect((await leave()).status).toBe(200);
    const r = await approve(owner());
    // Taken back when they left (an owner is never the first to sign), or found lapsed at the second signature.
    expect([[403, "cfo_only"], [409, "first_lapsed"]]).toContainEqual([r.status, r.json.code]);
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
    // Two people who may still approve: it goes through, once.
    expect((await approve(issuer)).json).toMatchObject({ status: "first_approved" });
    expect((await approve(owner())).json).toMatchObject({ status: "approved" });
    expect((await check()).json).toMatchObject({ ok: true, decision: "cfo_approved" });
  });

  it.each(WAYS)("approved by both, then the CFO is %s before the spend: no spend, the ask waits again", async (_how, leave) => {
    const { check, approve } = await anAsk();
    await approve(second);
    expect((await approve(owner())).json).toMatchObject({ status: "approved" });
    expect((await leave()).status).toBe(200);
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
    expect((await approve(owner())).json).toMatchObject({ code: "cfo_only" });
  });

  it.each([["first signature", false], ["both signatures", true]])("a CFO deactivated and then reactivated: the %s given before stay taken back", async (_what, both) => {
    const { check, approve } = await anAsk();
    await approve(second);
    if (both) expect((await approve(owner())).json).toMatchObject({ status: "approved" });
    expect((await byOwner("POST", `/v1/users/${second.id}/deactivate`, {})).status).toBe(200);
    expect((await byOwner("POST", `/v1/users/${second.id}/reactivate`, {})).status).toBe(200);
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
  });

  it("one person with two accounts cannot erase the first to pass as the second person", async () => {
    const twin = await addPerson(c, "northwind", t.session, "owner", "Robin Deputy");
    await aDayOn(c, "northwind", t, issuer, second, twin);
    const { check, approve } = await anAsk();
    await approve(second);
    expect((await approve(twin)).json).toMatchObject({ code: "same_person" });
    expect((await c.req("POST", `/v1/users/${second.id}/erase`, { key: twin.session, headers: await stepUpHeaders(c, twin.session, twin.passkey), body: {} })).status).toBe(200);
    // The erasure took the first signature with it: the ask is at its start, where only the CFO signs.
    expect((await approve(twin)).json).toMatchObject({ code: "cfo_only" });
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
  });

  it("a spend let through stays let through: its ask is not opened again when the CFO leaves later", async () => {
    const { check, approve } = await anAsk();
    await approve(second);
    await approve(owner());
    expect((await check()).json).toMatchObject({ ok: true, decision: "cfo_approved" });
    expect((await byOwner("POST", `/v1/users/${second.id}/deactivate`, {})).status).toBe(200);
    expect((await check()).json).toMatchObject({ ok: false });
    expect(await c.env.sql.first("SELECT status FROM agent_spend_asks")).toEqual({ status: "approved" });
  });

  it("a held-back approval cannot make one CFO both signers", async () => {
    const { check, approve, askId, sha } = await anAsk();
    await approve(second);
    // The issuer's own request, stopped after the same-person check and before its body arrives.
    let send!: () => void;
    const held = new Promise<void>((r) => { send = r; });
    let asked!: () => void;
    const waiting = new Promise<void>((r) => { asked = r; });
    const slow = approveAsk({ req: null, caller: await callerFor(issuer), db: new TenantDb(c.env.sql, t.id), env: c.env, now: c.clock.now } as never, askId, async () => { asked(); await held; return { credential_id: issuer.passkey.credential_id, assertion: cloudAssertion(issuer.passkey, challengeFor(sha)) } as never; }, async () => null);
    const outcome = slow.then((r) => r.status, (e: { code?: string }) => e.code);
    await waiting;
    expect((await byOwner("POST", `/v1/users/${second.id}/deactivate`, {})).status).toBe(200);
    expect((await approve(issuer)).json).toMatchObject({ status: "first_approved" });
    send();
    expect(await outcome).toBe("first_lapsed");
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "first_approved" });
  });

  it("an ask that says one person signed twice lets nothing through", async () => {
    const { check, approve, askId } = await anAsk();
    await approve(second);
    await approve(owner());
    await c.env.sql.run("UPDATE agent_spend_asks SET decided_by = first_by WHERE id = ?", [askId]);
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
  });

  it("removing the passkey that signed takes the signature back, also from a person with another passkey", async () => {
    const { check, approve } = await anAsk();
    await c.env.sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, counter, created_at) SELECT tenant_id, 'another-passkey-of-theirs-0001', user_id, x, y, 0, created_at FROM credentials WHERE credential_id = ?", [second.passkey.credential_id]);
    await approve(second);
    expect((await approve(owner())).json).toMatchObject({ status: "approved" });
    expect((await byOwner("DELETE", `/v1/users/${second.id}/passkeys/${second.passkey.credential_id}`)).status).toBe(200);
    expect((await check()).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
  });

  it.each([["erase", {}], ["deactivate", {}], ["role", { role: "viewer" }]])("the signature goes in the same write as the access (%s), before anybody asks again", async (how, b) => {
    const { approve, askId } = await anAsk();
    await approve(second);
    await approve(owner());
    expect((await byOwner("POST", `/v1/users/${second.id}/${how}`, b)).status).toBe(200);
    expect(await c.env.sql.first("SELECT status, first_by, decided_by FROM agent_spend_asks WHERE id = ?", [askId])).toEqual({ status: "waiting", first_by: null, decided_by: null });
  });

  it("an approval taken back between the check and the reservation reserves nothing", async () => {
    const { askId, sha, passport } = await anAsk(), db = new TenantDb(c.env.sql, t.id);
    const r = { passport_sha256: passport, nonce: "n-0123456789abcdef", amount_cents: 9_000_000, at: c.clock.now.toISOString(), request_sha256: sha, payee: "acct_supplier", currency: "EUR" };
    expect(await db.reserveAgentNonce(r)).toBe("revoked");
    await c.env.sql.run("UPDATE agent_spend_asks SET status = 'approved' WHERE id = ?", [askId]);
    expect(await db.reserveAgentNonce(r)).toBe("reserved");
  });
});
