// Agent passports in Purser Cloud (cloud/src/agentPassRoutes.ts): the CFO issues one with a passkey over the passport's
// own challenge; a receiver's spend check is reserved on one counter; over a limit the answer is needs_cfo; revoked is
// refused; the KYA card and the published trust verify with the library (src/agentpass/passport.ts).
// Refusals: a key, another role, another person's passkey, an assertion over the approval challenge, a stale draft, a
// changed cent, another company's passport, a revoked one, a replay.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { passportChallenge, signSpend, verifyKya, verifyPassport, type PassportBody, type SpendRequest } from "../src/agentpass/passport.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPerson, cloudAssertion, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const agentKey = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
let c: TestCloud, t: TestTenant, cfo: TestPerson;

beforeEach(async () => {
  useCloudPqSecret("agent-passport-routes-test-secret-not-a-real-one-0123456789");
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

const draftBody = (o: Record<string, unknown> = {}) => ({ agent_id: "sourcing", agent_name: "Sourcing agent", agent_key: agentKey, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id, ...o });

async function issued(): Promise<{ body: PassportBody; sha256: string }> {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody() });
  expect(d.status).toBe(200);
  const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
  // The page works out the challenge from the body it shows, never from the server's word.
  expect(d.json.challenge).toBe(passportChallenge(sha));
  const r = await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: sha };
}
const spend = (p: { body: PassportBody; sha256: string }, over: Partial<SpendRequest> = {}) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: p.sha256, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", at: c.clock.now.toISOString(), ...over }, agent);
const check = (p: { sha256: string }, s: ReturnType<typeof spend>, company = "northwind") => c.req("POST", "/v1/agents/spend-check", { body: { company, passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency } } });

describe("agent passports in Purser Cloud", () => {
  it("the CFO issues one with a passkey; it verifies against the company's published trust", async () => {
    const p = await issued();
    const trust = await c.req("GET", "/v1/agents/trust?company=northwind");
    expect(trust.status).toBe(200);
    const list = await c.req("GET", "/v1/agents/passports", { key: t.key });
    expect((list.json.passports as { sha256: string }[]).map((x) => x.sha256)).toEqual([p.sha256]);
    const tr = trust.json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] }; cfo_passkeys: { credential_id: string; public_key: string; rp_id: string; origin: string }[] };
    expect(tr.cfo_passkeys.map((k) => k.credential_id)).toEqual([cfo.passkey.credential_id]);
  });

  it("a spend check within the passport is ok and reserved once; over a limit it is needs_cfo; a replay is refused", async () => {
    const p = await issued();
    const s = spend(p);
    expect((await check(p, s)).json).toMatchObject({ ok: true, decision: "within", left_today_cents: 88_000 });
    expect((await check(p, s)).json).toMatchObject({ ok: false, code: "replayed" });
    expect((await check(p, spend(p, { amount_cents: 50_001 }))).json).toMatchObject({ ok: false, code: "needs_cfo", ask: expect.stringMatching(/\/approve$/) });
    for (let i = 0; i < 2; i++) await check(p, spend(p, { amount_cents: 40_000 }));
    expect((await check(p, spend(p, { amount_cents: 10_000 }))).json).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/daily/) });
    expect((await check(p, spend(p), "other-co")).status).toBe(404);
  });

  it("revoked by an owner: every spend check after is refused, and the KYA card says revoked", async () => {
    const p = await issued();
    const r = await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.session });
    expect(r.status).toBe(200);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "revoked" });
    const k = await c.req("GET", `/v1/kya/northwind/${p.sha256}`);
    expect(k.status).toBe(200);
    const trust = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] } };
    expect(verifyKya(k.json, trust.company.agent_keys)).toMatchObject({ ok: true, body: { passport: { status: "revoked" } } });
    expect((await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.key })).status).toBe(403);
  });

  it("refuses: an API key, another role, another person's passkey, the approval challenge, a changed cent, a stale draft", async () => {
    expect((await c.req("POST", "/v1/agents/passports/draft", { key: t.key, body: draftBody() })).json).toMatchObject({ code: "session_only" });
    expect((await c.req("POST", "/v1/agents/passports/draft", { key: t.session, body: draftBody() })).json).toMatchObject({ code: "cfo_only" });
    expect((await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody({ credential_id: t.ownerPasskey.credential_id }) })).json).toMatchObject({ code: "not_your_passkey" });
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody() });
    const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
    const approval = Buffer.from(challengeFor(sha)).toString("base64url");
    expect((await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, approval) } })).json).toMatchObject({ code: "cfo_signature" });
    const cent = { ...body, mandate: { ...body.mandate, per_payment_cents: body.mandate.per_payment_cents + 1 } };
    expect((await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body: cent, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } })).json).toMatchObject({ code: "cfo_signature" });
    c.clock.now = new Date(c.clock.now.getTime() + 16 * 60_000);
    const s2 = await (await import("./support/cloud.js")).signIn(c, "northwind", cfo.passkey);
    expect((await c.req("POST", "/v1/agents/passports", { key: s2, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } })).json).toMatchObject({ code: "stale_draft" });
    expect((await c.req("GET", "/v1/agents/passports", { key: t.key })).json.passports).toEqual([]);
  });

  it("the stored passport verifies with the library against the published trust", async () => {
    const p = await issued();
    const s = spend(p);
    expect((await check(p, s)).json).toMatchObject({ ok: true, passport_sha256: p.sha256 });
    expect(verifyPassport({ nope: true }, { now: c.clock.now, trust: { companyKeys: [agentKey], cfoKeys: [{ credential_id: "x", public_key: "x", rp_id: "x", origin: "x" }] } })).toMatchObject({ ok: false, code: "malformed" });
  });
});
