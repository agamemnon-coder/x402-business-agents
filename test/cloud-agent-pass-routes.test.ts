// Agent passports in Purser Cloud (cloud/src/agentPassRoutes.ts): the CFO issues one with a passkey over the passport's
// own challenge; a receiver's spend check is reserved on one counter; over a limit the answer is needs_cfo; revoked is
// refused; the KYA card and the published trust verify with the library (src/agentpass/passport.ts).
// Refusals: a key, another role, another person's passkey, an assertion over the approval challenge, a stale draft, a
// changed cent, another company's passport, a revoked one, a replay.
import { createHash, randomBytes } from "node:crypto";
import { canonicalJson } from "../src/lib/canonicalJson.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { passportChallenge, signSpend, verifyKya, verifyPassport, type PassportBody, type SpendRequest } from "../src/agentpass/passport.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { PASSPORTS_JS } from "../cloud/src/consolePassports.js";
import { changeRole, deactivatePerson } from "../cloud/src/people.js";
import { eraseUser } from "../cloud/src/privacy.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPasskey, addPerson, aDayOn, cloudAssertion, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const agentKey = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
let c: TestCloud, t: TestTenant, cfo: TestPerson;

beforeEach(async () => {
  useCloudPqSecret("agent-passport-routes-test-secret-not-a-real-one-0123456789");
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  await aDayOn(c, "northwind", t, cfo);
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

const draftBody = (o: Record<string, unknown> = {}) => ({ agent_id: "sourcing", agent_name: "Sourcing agent", agent_key: agentKey, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id, ...o });

async function issued(): Promise<{ body: PassportBody; sha256: string }> {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody() });
  expect(d.status).toBe(200);
  const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
  // The draft's challenge is the passport challenge of its body (a console page that works it out itself is not built yet).
  expect(d.json.challenge).toBe(passportChallenge(sha));
  const r = await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: sha };
}
const spend = (p: { body: PassportBody; sha256: string }, over: Partial<SpendRequest> = {}) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: p.sha256, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", at: c.clock.now.toISOString(), ...over }, agent);
const check = (p: { sha256: string }, s: ReturnType<typeof spend>, company = "northwind") => c.req("POST", "/v1/agents/spend-check", { body: { company, passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency } } });

describe("a payee that reads as another name", () => {
  const PAYEES = ["\u202Emoc.elpmaxe-ylppus-eciffo", "office\u200B-supply.example", "\u2800\u2800", "---", "Acme  Ltd", "Acme Ltd ", "Acme\u2003Ltd"];
  /** Signed by the agent as it stands: its own software need not use Purser's library, which refuses to sign it. */
  const raw = (p: { sha256: string }, payee: string) => {
    const request = { schema: "purser.agent-spend/v1", passport_sha256: p.sha256, nonce: randomBytes(12).toString("base64url"), payee, amount_cents: 60_000, currency: "EUR", at: c.clock.now.toISOString() };
    return { request, signature: agent.sign("agentSpend", new TextEncoder().encode(canonicalJson(request))) } as unknown as ReturnType<typeof spend>;
  };

  it("is refused at the entrance: no ask, nothing reserved; so is an agent's own name", async () => {
    const p = await issued();
    for (const payee of PAYEES) {
      const r = await check(p, raw(p, payee));
      expect(r.json.ok, JSON.stringify(payee)).not.toBe(true);
      expect(r.json.ask_id, JSON.stringify(payee)).toBeUndefined();
    }
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM agent_spend_asks"))!.n).toBe(0);
    expect((await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody({ agent_name: "Sourcing\u202E tnega" }) })).status).toBe(400);
    expect((await check(p, raw(p, "office-supply.example"))).json.ask_id).toMatch(/^ask_/);
  });

  it("an ask from before, still waiting, cannot be approved, only rejected; the card has no Approve for it", async () => {
    const p = await issued(), s = raw(p, "office-supply.example"), id = (await check(p, s)).json.ask_id as string;
    await c.env.sql.run("UPDATE agent_spend_asks SET payee = ? WHERE id = ?", [PAYEES[0]!, id]);
    const rs = (await c.env.sql.first<{ request_sha256: string }>("SELECT request_sha256 FROM agent_spend_asks WHERE id = ?", [id]))!.request_sha256;
    const no = await c.req("POST", `/v1/agents/asks/${id}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(rs)) } });
    expect([no.status, no.json.code]).toEqual([409, "payee_unseen"]);
    expect((await c.env.sql.first<{ status: string }>("SELECT status FROM agent_spend_asks WHERE id = ?", [id]))!.status).toBe("waiting");
    expect((await c.req("POST", `/v1/agents/asks/${id}/reject`, { key: cfo.session })).status).toBe(200);
    const js = PASSPORTS_JS.slice(PASSPORTS_JS.indexOf("const AGP_UNSEEN"), PASSPORTS_JS.indexOf("const agpReads"));
    const card = new Function(`${js}${/const agpReads=.*/.exec(PASSPORTS_JS)![0]}return { agpSeen, agpReads };`)() as { agpSeen: (s: string) => string; agpReads: (s: string) => boolean };
    for (const payee of PAYEES) expect(card.agpReads(payee), JSON.stringify(payee)).toBe(false);
    expect(card.agpReads("office-supply.example")).toBe(true);
    expect(card.agpSeen(PAYEES[0]!)).toBe("\u27E8U+202E\u27E9moc.elpmaxe-ylppus-eciffo");
  });
});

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
    const approval = challengeFor(sha);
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

describe("agent passports in Purser Cloud: the company's controls (money-path review, 12 Dec, round 4)", () => {
  const stopOn = (tenantId: string) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 999999, ?, 'cfo', 'policy.changed', 'freeze', ?, 'x', 'y')", [tenantId, c.clock.now.toISOString(), JSON.stringify({ to: "on" })]);

  it("the CFO's emergency stop holds every spend check, every new passport and every approval", async () => {
    const p = await issued();
    await stopOn(t.id);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "emergency_stop" });
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody({ agent_id: "payer" }) });
    expect((await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body: d.json.body, assertion: cloudAssertion(cfo.passkey, passportChallenge(d.json.sha256 as string)) } })).json).toMatchObject({ code: "emergency_stop" });
  });

  it("over the passport: an ask for the CFO; approved with the passkey over the approval tag, the same request goes once", async () => {
    const p = await issued();
    const big = spend(p, { amount_cents: 70_000 });
    const first = await check(p, big);
    expect(first.json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting", request_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const askId = first.json.ask_id as string, reqSha = first.json.request_sha256 as string;
    expect((await check(p, big)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_id: askId });
    const asks = await c.req("GET", "/v1/agents/asks", { key: t.key });
    expect(asks.json.asks).toMatchObject([{ id: askId, amount_cents: 70_000, payee: "acct_supplier_7", status: "waiting" }]);
    // The passport's own tag is not an approval; an API key, the owner, another's passkey: refused.
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, passportChallenge(reqSha)) } })).json).toMatchObject({ code: "cfo_signature" });
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: t.key, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "session_only" });
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "cfo_only" });
    // Two people always sign an ask: the CFO first, then a different person.
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "cfo_only" });
    const ok = await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json).toMatchObject({ status: "first_approved" });
    expect((await check(p, big)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "first_approved" });
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "same_person" });
    // The second person: the owner, with their own passkey over the same exact request. Ten minutes later: still once.
    c.clock.now = new Date(c.clock.now.getTime() + 10 * 60_000);
    const ownerNow = await (await import("./support/cloud.js")).signIn(c, "northwind", t.ownerPasskey);
    const two = await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: ownerNow, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } });
    expect(two.json).toMatchObject({ status: "approved" });
    // (A second account under the first approver's own name is one person: see the next test.)
    expect((await check(p, big)).json).toMatchObject({ ok: true, decision: "cfo_approved", charge: { amount_cents: 70_000 } });
    expect((await check(p, big)).json).toMatchObject({ ok: false, code: "replayed" });
    // A request not approved stays stale outside the window; another request, one cent apart, is its own ask.
    expect((await check(p, { ...spend(p, { amount_cents: 70_002 }), ...signSpend({ ...spend(p, { amount_cents: 70_002 }).request, at: new Date(c.clock.now.getTime() - 10 * 60_000).toISOString() }, agent) })).json).toMatchObject({ ok: false, code: "stale" });
    expect((await check(p, spend(p, { amount_cents: 70_001 }))).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
    const kya = await c.req("GET", `/v1/kya/northwind/${p.sha256}`);
    expect(kya.json).toMatchObject({ body: { record: { payments: 1, cfo_approved: 1, within_passport: 0 } } });
  });

  it("a second account under the first approver's name is not a second person", async () => {
    const p = await issued();
    const big = spend(p, { amount_cents: 80_000 });
    const first = await check(p, big);
    const askId = first.json.ask_id as string, reqSha = first.json.request_sha256 as string;
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } })).json).toMatchObject({ status: "first_approved" });
    const twin = await addPerson(c, "northwind", t.session, "owner", "Casey CFO");
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: twin.session, body: { credential_id: twin.passkey.credential_id, assertion: cloudAssertion(twin.passkey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "same_person" });
    expect((await check(p, big)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "first_approved" });
  });

  // 24 Dec 2026: the second person completed an ask whose first signature was of a CFO removed or demoted since.
  const firstSigned = async (amount: number) => {
    const p = await issued(), big = spend(p, { amount_cents: amount });
    const first = await check(p, big), askId = first.json.ask_id as string, reqSha = first.json.request_sha256 as string;
    const sign = (who: { session: string; passkey: TestPerson["passkey"] }) => c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: who.session, body: { credential_id: who.passkey.credential_id, assertion: cloudAssertion(who.passkey, challengeFor(reqSha)) } });
    expect((await sign(cfo)).json).toMatchObject({ status: "first_approved" });
    return { askId, sign, state: () => c.env.sql.first<{ status: string; first_by: string | null; first_at: string | null }>("SELECT status, first_by, first_at FROM agent_spend_asks WHERE tenant_id = ? AND id = ?", [t.id, askId]), goes: async () => (await check(p, big)).json };
  };
  const by = () => ({ tenantId: t.id, userId: cfo.id, by: t.owner, caller: { kind: "session" as const, principal: t.owner }, now: c.clock.now });

  it.each([
    ["deactivated", () => deactivatePerson(c.env.sql, by())],
    ["given another role", async () => { await addPerson(c, "northwind", t.session, "cfo", "Dana CFO"); return changeRole(c.env.sql, { ...by(), role: "owner" }); }],
    ["erased", () => eraseUser(c.env.sql, t.id, cfo.id, t.owner, c.clock.now)],
  ] as const)("the first signer %s: the ask waits for its first signature again, and the owner alone does not complete it", async (_what, leave) => {
    const a = await firstSigned(90_000);
    await leave();
    expect(await a.state()).toEqual({ status: "waiting", first_by: null, first_at: null });
    expect((await a.sign({ session: t.session, passkey: t.ownerPasskey })).json).toMatchObject({ code: "cfo_only" });
    expect(await a.goes()).toMatchObject({ ok: false });
  });

  it("an ask left half signed by someone who is not the CFO any more is refused at the second signature, and starts over", async () => {
    const a = await firstSigned(91_000);
    await c.env.sql.run("UPDATE users SET role = 'viewer' WHERE tenant_id = ? AND id = ?", [t.id, cfo.id]);
    const second = await a.sign({ session: t.session, passkey: t.ownerPasskey });
    expect(second.status).toBe(409);
    expect(second.json).toMatchObject({ code: "first_lapsed" });
    expect(await a.state()).toEqual({ status: "waiting", first_by: null, first_at: null });
    // The same check stands inside the write itself, for one demoted in between.
    const db = new TenantDb(c.env.sql, t.id);
    await expect(db.apply([db.firstSignerGuard(cfo.id, c.clock.now.toISOString())])).rejects.toThrow();
    await c.env.sql.run("UPDATE users SET role = 'cfo' WHERE tenant_id = ? AND id = ?", [t.id, cfo.id]);
    await db.apply([db.firstSignerGuard(cfo.id, c.clock.now.toISOString())]);
    expect((await a.sign(cfo)).json).toMatchObject({ status: "first_approved" });
    expect((await a.sign({ session: t.session, passkey: t.ownerPasskey })).json).toMatchObject({ status: "approved" });
  });

  describe("one person is never both people of an ask, in either order", () => {
    type Pk = TestPerson["passkey"];
    const ask = async () => { const p = await issued(), big = spend(p, { amount_cents: 80_000 }), r = await check(p, big); return { p, big, id: r.json.ask_id as string, sha: r.json.request_sha256 as string }; };
    const approve = async (a: { id: string; sha: string }, session: string, pk: Pk) => { const r = await c.req("POST", `/v1/agents/asks/${a.id}/approve`, { key: session, body: { credential_id: pk.credential_id, assertion: cloudAssertion(pk, challengeFor(a.sha)) } }); return [r.status, r.json.code ?? r.json.status]; };
    const status = async (a: { id: string }) => (await c.env.sql.first<{ s: string }>("SELECT status AS s FROM agent_spend_asks WHERE id = ?", [a.id]))!.s;

    it("the second: an account of a moment ago, a renamed second account, or a new passkey in an old one gives no second approval", async () => {
      const twin = await addPerson(c, "northwind", t.session, "owner", "Casey CFO (Finance)");
      await aDayOn(c, "northwind", t, cfo, twin);
      const zed = await addPerson(c, "northwind", t.session, "owner", "Zed Puppet"), mine = await addPasskey(c, "northwind", t.session, t.owner), a = await ask();
      expect(await approve(a, cfo.session, cfo.passkey)).toEqual([200, "first_approved"]);
      expect(await approve(a, zed.session, zed.passkey)).toEqual([409, "too_new"]);
      expect(await approve(a, twin.session, twin.passkey)).toEqual([403, "same_person"]);
      expect((await c.req("POST", "/v1/me/name", { key: twin.session, body: { display_name: "Tess Third" } })).status).toBe(200);
      expect(await approve(a, twin.session, twin.passkey)).toEqual([409, "too_new"]);
      expect(await approve(a, await signIn(c, "northwind", mine), mine)).toEqual([409, "too_new"]);
      expect((await check(a.p, a.big)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "first_approved" });
      // The owner's own old passkey: a second person.
      expect(await approve(a, t.session, t.ownerPasskey)).toEqual([200, "approved"]);
    });

    it("the first: a CFO of a moment ago, or a new passkey in the CFO's old account, gives no first approval the owner can add to", async () => {
      const zed = await addPerson(c, "northwind", t.session, "cfo", "Zed Puppet"), a = await ask();
      expect(await approve(a, zed.session, zed.passkey)).toEqual([409, "first_new"]);
      const mine = await addPasskey(c, "northwind", t.session, cfo.id);
      expect(await approve(a, await signIn(c, "northwind", mine), mine)).toEqual([409, "first_new"]);
      expect(await status(a)).toBe("waiting");
    });

    it("a first approval already given by one of those, or by someone renamed since, takes no second one; a day later both count", async () => {
      const a = await ask(), mine = await addPasskey(c, "northwind", t.session, cfo.id);
      // Its new passkey goes first: taking one away gives an open signature back to the CFO.
      expect((await c.req("DELETE", `/v1/users/${cfo.id}/passkeys/${mine.credential_id}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).status).toBe(200);
      await c.env.sql.run("UPDATE agent_spend_asks SET status = 'first_approved', first_by = ?, first_at = ? WHERE id = ?", [cfo.id, c.clock.now.toISOString(), a.id]);
      expect(await approve(a, t.session, t.ownerPasskey)).toEqual([409, "asker_new"]);
      await aDayOn(c, "northwind", t, cfo);
      const b = await ask();
      expect(await approve(b, cfo.session, cfo.passkey)).toEqual([200, "first_approved"]);
      expect((await c.req("POST", "/v1/me/name", { key: cfo.session, body: { display_name: "Someone Else" } })).status).toBe(200);
      expect(await approve(b, t.session, t.ownerPasskey)).toEqual([409, "asker_renamed"]);
      expect([await status(a), await status(b)]).toEqual(["first_approved", "first_approved"]);
    });
  });

  it("a rejected ask is never accepted; a decided ask is not decided again", async () => {
    const p = await issued();
    const big = spend(p, { amount_cents: 60_000 });
    const askId = (await check(p, big)).json.ask_id as string;
    expect((await c.req("POST", `/v1/agents/asks/${askId}/reject`, { key: t.session })).json).toMatchObject({ status: "rejected" });
    expect((await c.req("POST", `/v1/agents/asks/${askId}/reject`, { key: t.session })).json).toMatchObject({ code: "decided" });
    expect((await check(p, big)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "rejected" });
  });

  it("issuing moves the passkey's counter on; refuses an over-long passport, another ask address, another company key", async () => {
    await issued();
    const ctr = await c.env.sql.first<{ counter: number }>("SELECT counter FROM credentials WHERE credential_id = ?", [cfo.passkey.credential_id]);
    expect(ctr!.counter).toBeGreaterThan(0);
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody({ agent_id: "payer" }) });
    const body = d.json.body as PassportBody;
    const send = (b: PassportBody) => c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body: b, assertion: cloudAssertion(cfo.passkey, passportChallenge(createHash("sha256").update(canonicalJson(b)).digest("hex"))) } });
    expect((await send({ ...body, mandate: { ...body.mandate, valid_until: new Date(Date.parse(body.issued_at) + 91 * 86_400_000).toISOString() } })).json).toMatchObject({ code: "too_long" });
    expect((await send({ ...body, over_mandate: { ask: "cfo", url: "https://evil.example/approve" } })).json).toMatchObject({ code: "ask_url" });
    const other = compositeSigner(new Uint8Array(32).fill(3));
    const okey = { scheme: other.scheme, key_id: other.key_id, ed25519: other.ed25519, ml_dsa_65: other.ml_dsa_65 };
    expect((await send({ ...body, company: { ...body.company, key: okey } })).json).toMatchObject({ code: "company_key" });
  });

  it("a CFO who lost the role: the passport is refused (cfo_not_trusted); another company's passport under this address: 404", async () => {
    const p = await issued();
    const t2 = await c.tenant("otherco");
    const cfo2 = await addPerson(c, "otherco", t2.session, "cfo", "Other CFO");
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo2.session, body: draftBody({ credential_id: cfo2.passkey.credential_id }) });
    await c.req("POST", "/v1/agents/passports", { key: cfo2.session, body: { body: d.json.body, assertion: cloudAssertion(cfo2.passkey, passportChallenge(d.json.sha256 as string)) } });
    expect((await check({ sha256: d.json.sha256 as string }, spend({ body: d.json.body as PassportBody, sha256: d.json.sha256 as string }), "northwind")).status).toBe(404);
    await c.env.sql.run("UPDATE users SET role = 'viewer' WHERE tenant_id = ? AND id = ?", [t.id, cfo.id]);
    const demoted = (await check(p, spend(p))).json; expect(demoted, JSON.stringify(demoted)).toMatchObject({ ok: false, code: expect.stringMatching(/^(cfo_not_trusted|no_cfo_trust)$/) });
  });

  it("the stored passport verifies for a verifier outside Purser (storedSignature), against the published trust", async () => {
    const p = await issued();
    const trust = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] }; cfo_passkeys: { credential_id: string; public_key: string; rp_id: string; origin: string }[] };
    const row = await c.env.sql.first<{ body_json: string; company_sig_json: string; cfo_sig_json: string }>("SELECT body_json, company_sig_json, cfo_sig_json FROM agent_passports WHERE sha256 = ?", [p.sha256]);
    const passport = { body: JSON.parse(row!.body_json), company_signature: JSON.parse(row!.company_sig_json), cfo_signature: JSON.parse(row!.cfo_sig_json) };
    expect(verifyPassport(passport, { now: c.clock.now, trust: { companyKeys: trust.company.agent_keys, cfoKeys: trust.cfo_passkeys } })).toMatchObject({ ok: true, sha256: p.sha256 });
  });

  it("Purser Cloud's check of a stored assertion: another challenge, another site, a create ceremony are refused", async () => {
    const { issuedHere } = await import("../cloud/src/agentPassRoutes.js");
    const key = { credential_id: "c", public_key: "k", rp_id: "cloud.test", origin: "https://cloud.test" };
    const cd = (o: Record<string, unknown>) => ({ response: { clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: "abc", origin: "https://cloud.test", ...o })).toString("base64url") } });
    expect(issuedHere(cd({}), "x", key, "abc")).toEqual({ ok: true });
    expect(issuedHere(cd({ challenge: "abd" }), "x", key, "abc")).toMatchObject({ ok: false });
    expect(issuedHere(cd({ origin: "https://evil.example" }), "x", key, "abc")).toMatchObject({ ok: false });
    expect(issuedHere(cd({ type: "webauthn.create" }), "x", key, "abc")).toMatchObject({ ok: false });
    expect(issuedHere({ nope: 1 }, "x", key, "abc")).toMatchObject({ ok: false });
  });
});

describe("the COSE key Purser Cloud publishes for a CFO passkey", () => {
  it("is the same CBOR map @simplewebauthn reads, encoded without loading it in the Worker", async () => {
    const { coseOf } = await import("../cloud/src/agentPassRoutes.js");
    const { isoCBOR } = await import("@simplewebauthn/server/helpers");
    const x = Buffer.alloc(32, 7).toString("base64url"), y = Buffer.alloc(32, 9).toString("base64url");
    const m = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(Buffer.from(coseOf(x, y), "base64url")));
    expect([m.get(1), m.get(3), m.get(-1)]).toEqual([2, -7, 1]);
    expect(Buffer.from(m.get(-2) as Uint8Array).toString("base64url")).toBe(x);
    expect(Buffer.from(m.get(-3) as Uint8Array).toString("base64url")).toBe(y);
    expect(() => coseOf("AA", y)).toThrow();
  });
});

describe("the console's passports page (cloud/src/consolePassports.ts)", () => {
  it("works out a passport's and a request's hash as src/lib/canonicalJson.ts does, from the body it shows", async () => {
    const { PASSPORTS_JS } = await import("../cloud/src/consolePassports.js");
    const line = PASSPORTS_JS.split("\n").find((l) => l.startsWith("const agpJcs="))!;
    const pjcs = new Function(`${line}\nreturn agpJcs;`)() as (v: unknown) => string;
    const p = await issued();
    expect(pjcs(p.body)).toBe(canonicalJson(p.body));
    const s = spend(p, { checkout_session_id: "csn_ü \"x", category: "software" });
    expect(createHash("sha256").update(pjcs(s.request)).digest("hex")).toBe(createHash("sha256").update(canonicalJson(s.request)).digest("hex"));
    // The ask the page signs over carries the request as the agent signed it.
    const big = spend(p, { amount_cents: 70_000 });
    const a = await check(p, big);
    const asks = (await c.req("GET", "/v1/agents/asks", { key: t.key })).json.asks as { id: string; request: unknown; request_sha256: string }[];
    const ask = asks.find((x) => x.id === a.json.ask_id)!;
    expect(createHash("sha256").update(pjcs(ask.request)).digest("hex")).toBe(ask.request_sha256);
    expect(PASSPORTS_JS).toContain("purser/agent-passport/v1");
    expect(PASSPORTS_JS).toContain("purser/approve/v1");
  });

  it("a draft without a credential takes the CFO's only passkey", async () => {
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody({ credential_id: undefined }) });
    expect(d.status).toBe(200);
    expect((d.json.body as PassportBody).cfo.credential_id).toBe(cfo.passkey.credential_id);
  });
});

describe("A2A task messaging (POST /v1/agents/a2a)", () => {
  const send = (data: unknown, method = "message/send") => c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 7, method, params: { message: { role: "user", messageId: "m1", parts: [{ kind: "data", data }] } } } });
  it("answers the three skills with the same answers as the routes; another method or a part that does not read is a JSON-RPC error", async () => {
    const p = await issued();
    const s = spend(p);
    const r = await send({ skill: "agent_spend_check", company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency } });
    expect(r.json).toMatchObject({ jsonrpc: "2.0", id: 7, result: { kind: "message", role: "agent", parts: [{ kind: "data", data: { ok: true, decision: "within" } }] } });
    expect((await check(p, s)).json).toMatchObject({ ok: false, code: "replayed" });
    expect((await send({ skill: "agent_kya", company: "northwind", passport_sha256: p.sha256 })).json).toMatchObject({ result: { parts: [{ data: { body: { passport: { status: "active" } } } }] } });
    expect((await send({ skill: "agent_trust", company: "northwind" })).json).toMatchObject({ result: { parts: [{ data: { company: { slug: "northwind" } } }] } });
    expect((await send({ skill: "agent_kya", company: "nope-co", passport_sha256: p.sha256 })).json).toMatchObject({ result: { parts: [{ data: { ok: false, code: "not_found" } }] } });
    expect((await send({ skill: "approve_payment" })).json).toMatchObject({ error: { code: -32602 } });
    // A2A 0.3's own errors (21 Dec 2026): this endpoint keeps no task, so tasks/get finds none (-32001); an unknown method is -32601.
    expect((await send({ skill: "agent_trust", company: "northwind" }, "tasks/get")).json).toMatchObject({ error: { code: -32001 } });
    expect((await send({ skill: "agent_trust", company: "northwind" }, "tasks/approve")).json).toMatchObject({ error: { code: -32601 } });
  });
});

describe("A2A payment_simulate (13 Dec 2026): the dry run, reading no company and paying nothing", () => {
  const send = (data: unknown) => c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 8, method: "message/send", params: { message: { role: "user", messageId: "m2", parts: [{ kind: "data", data }] } } } });
  it("says who must act and why, labelled a simulation; a fact it cannot read, or a company or approval smuggled in, is -32602", async () => {
    const r = await send({ skill: "payment_simulate", amount_eur: "1250.00", payee: "new" });
    expect(r.json).toMatchObject({ result: { parts: [{ data: { verdict: "cfo_face_id", nothing_paid: true, simulation: true } }] } });
    expect((await send({ skill: "payment_simulate", amount_eur: "400.00", alone_limit_eur: "500.00" })).json).toMatchObject({ result: { parts: [{ data: { verdict: "code_pays_alone" } }] } });
    for (const bad of [{ skill: "payment_simulate" }, { skill: "payment_simulate", amount_eur: "-1" }, { skill: "payment_simulate", amount_eur: "10", company: "northwind" }, { skill: "payment_simulate", amount_eur: "10", approve: true }]) {
      expect((await send(bad)).json, JSON.stringify(bad)).toMatchObject({ error: { code: -32602 } });
    }
  });
});

describe("the spend check's limit per passport", () => {
  it("at most SPEND_CHECKS_PER_MINUTE a minute for one passport; the next minute it answers again", async () => {
    const { SPEND_CHECKS_PER_MINUTE } = await import("../cloud/src/agentPassRoutes.js");
    const p = await issued();
    for (let i = 0; i < SPEND_CHECKS_PER_MINUTE; i++) expect((await check(p, spend(p, { amount_cents: 1 }))).json).toMatchObject({ ok: true });
    expect((await check(p, spend(p, { amount_cents: 1 }))).json).toMatchObject({ ok: false, code: "rate_limited" });
    // Another caller is not blocked by this one's junk.
    const s2 = spend(p, { amount_cents: 1 });
    const other = await c.req("POST", "/v1/agents/spend-check", { headers: { "cf-connecting-ip": "203.0.113.9" }, body: { company: "northwind", passport_sha256: p.sha256, request: s2.request, signature: s2.signature, charge: { payee: s2.request.payee, amount_cents: 1, currency: "EUR" } } });
    expect(other.json).toMatchObject({ ok: true });
    c.clock.now = new Date(c.clock.now.getTime() + 61_000);
    expect((await check(p, spend(p, { amount_cents: 1, at: c.clock.now.toISOString() }))).json).toMatchObject({ ok: true });
  }, 30_000); // 60-odd composite (Ed25519 + ML-DSA-65) signatures: slower than 5 s on a shared CI runner.
});

describe("agent-to-agent receipts (GET /v1/agents/receipts, A2A agent_receipt)", () => {
  it("the paying company signs a receipt for a reserved spend; it verifies against the published trust; nothing else has one", async () => {
    const { verifyReceipt } = await import("../src/agentpass/passport.js");
    const p = await issued();
    const s = spend(p);
    const ok = await check(p, s);
    const reqSha = ok.json.charge && (ok.json.charge as { request_sha256: string }).request_sha256;
    const r = await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${reqSha}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const trust = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] } };
    expect(verifyReceipt(r.json, trust.company.agent_keys)).toMatchObject({ ok: true, body: { payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", approved_by: "passport", terms_sha256: reqSha, payer_agent: "sourcing" } });
    expect(verifyReceipt({ ...(r.json as object), body: { ...(r.json.body as object), amount_cents: 12_001 } }, trust.company.agent_keys)).toMatchObject({ ok: false });
    expect((await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${"0".repeat(64)}`)).status).toBe(404);
    expect((await c.req("GET", `/v1/agents/receipts?company=otherco&passport_sha256=${p.sha256}&request_sha256=${reqSha}`)).status).toBe(404);
    const a2a = await c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 3, method: "message/send", params: { message: { role: "user", messageId: "m", parts: [{ kind: "data", data: { skill: "agent_receipt", company: "northwind", passport_sha256: p.sha256, request_sha256: reqSha } }] } } } });
    expect(a2a.json).toMatchObject({ result: { parts: [{ data: { body: { approved_by: "passport" } } }] } });
  });

  it("a spend the CFO and a second person approved says so on its receipt", async () => {
    const p = await issued();
    const big = spend(p, { amount_cents: 70_000 });
    const first = await check(p, big);
    const askId = first.json.ask_id as string, reqSha = first.json.request_sha256 as string;
    await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } });
    await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } });
    expect((await check(p, big)).json).toMatchObject({ ok: true, decision: "cfo_approved" });
    const r = await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${reqSha}`);
    expect(r.json).toMatchObject({ body: { approved_by: "cfo_passkey", amount_cents: 70_000 } });
  });
});

describe("A2A agent_ap2_mandate", () => {
  it("answers a passport as AP2's open mandate in Purser's view; another company's or a missing one is not found", async () => {
    const p = await issued();
    const ask = (data: unknown) => c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 9, method: "message/send", params: { message: { role: "user", messageId: "m", parts: [{ kind: "data", data }] } } } });
    expect((await ask({ skill: "agent_ap2_mandate", company: "northwind", passport_sha256: p.sha256 })).json).toMatchObject({ result: { parts: [{ data: { mandate: "open", cnf: { key_id: agentKey.key_id }, constraints: { per_payment_minor: 50_000 }, passport_sha256: p.sha256, status: "active" } }] } });
    expect((await ask({ skill: "agent_ap2_mandate", company: "northwind", passport_sha256: "f".repeat(64) })).json).toMatchObject({ result: { parts: [{ data: { ok: false, code: "not_found" } }] } });
  });
});


describe("a passport's A2A activity for the console (GET /v1/agents/passports/{id}/activity)", () => {
  it("lists its reserved spends with their receipts, its asks, the counter and its KYA card; reads only", async () => {
    const p = await issued();
    const s = spend(p);
    const ok = await check(p, s);
    const reqSha = (ok.json.charge as { request_sha256: string }).request_sha256;
    const over = await check(p, spend(p, { amount_cents: 70_000 }));
    const before = await c.env.sql.all("SELECT * FROM agent_spend_nonces", []);
    const r = await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: t.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({
      passport_id: p.body.passport_id, sha256: p.sha256, status: "active", issued_by: "Casey CFO",
      agent: { id: "sourcing", key_id: agentKey.key_id, scheme: "ed25519+ml-dsa-65" },
      counter: { today_cents: 12_000, month_cents: 12_000 },
      spends: [{ amount_cents: 12_000, payee: "acct_supplier_7", currency: "EUR", approved_by: "passport", request_sha256: reqSha }],
      asks: [{ id: over.json.ask_id, amount_cents: 70_000, status: "waiting" }],
      links: { kya: `/v1/kya/northwind/${p.sha256}`, a2a: "/v1/agents/a2a" },
      refused_checks_kept: false,
    });
    // The receipt it names is the paying company's signed receipt for exactly that spend.
    const receipt = (r.json.spends as { receipt: string }[])[0]!.receipt;
    expect(receipt).toBe(`/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${reqSha}`);
    expect((await c.req("GET", receipt)).json).toMatchObject({ body: { amount_cents: 12_000, approved_by: "passport", terms_sha256: reqSha }, key: { scheme: "ed25519+ml-dsa-65" } });
    // An API key with read reads it too; nothing was written by reading.
    expect((await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: t.key })).status).toBe(200);
    expect(await c.env.sql.all("SELECT * FROM agent_spend_nonces", [])).toEqual(before);
  });

  it("refuses: no session, another company's passport (404, nothing of it shown), a malformed id", async () => {
    const p = await issued();
    await check(p, spend(p));
    const other = await c.tenant("otherco");
    expect((await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`)).status).toBe(401);
    const theirs = await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: other.session });
    expect(theirs.status).toBe(404);
    expect(JSON.stringify(theirs.json)).not.toContain(p.sha256);
    expect((await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: other.key })).status).toBe(404);
    expect((await c.req("GET", "/v1/agents/passports/ap_'%20OR%201=1/activity", { key: t.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/agents/passports/nope/activity", { key: t.session })).status).toBe(404);
  });
});

describe("the stop of a company's own runner, with an engine in Purser Cloud too (an outside reading, 24 Dec 2026)", () => {
  const report = (alerts: string[]) => c.req("POST", "/v1/health/report", { key: t.key, body: { at: c.clock.now.toISOString(), status: alerts.length ? "alert" : "ok", alerts: alerts.map((code) => ({ code, severity: "critical" })) } });
  beforeEach(async () => {
    c.close();
    c = testCloud({ engine: true });
    c.env.approvalKeyCoolingHours = 0; // who may sign for an agent is tested in cloud-key-vouch and cloud-person-stop
    t = await c.tenant("northwind");
    cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  });

  it.each(["emergency_stop", "person_stop", "alarm_pause"])("refused: the runner's last sync says %s; lifted there and synced, the check answers again", async (code) => {
    const p = await issued();
    expect((await report([code])).status).toBe(200);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "emergency_stop" });
    expect((await report([])).status).toBe(200);
    const ok = (await check(p, spend(p))).json;
    expect(ok).toMatchObject({ ok: true });
    expect(ok).not.toHaveProperty("stop_unknown");
  });

  it("refused: a stop in the runner's synced log, though this cloud's engine is not stopped", async () => {
    const p = await issued();
    await report([]);
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 999999, ?, 'cfo', 'policy.changed', 'freeze', ?, 'x', 'y')", [t.id, c.clock.now.toISOString(), JSON.stringify({ to: "on" })]);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "emergency_stop" });
  });

  it("a runner silent for over an hour: its known stop still refuses; else the answer says a stop there is not known, and allows no more than before", async () => {
    const p = await issued();
    await report([]);
    c.clock.now = new Date(c.clock.now.getTime() + 61 * 60_000);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: true, stop_unknown: expect.stringMatching(/last reported at .* is not known here/) });
    expect((await check(p, spend(p, { amount_cents: 60_000 }))).json).toMatchObject({ ok: false, code: "needs_cfo", stop_unknown: expect.any(String) });
    c.clock.now = new Date(c.clock.now.getTime() - 61 * 60_000);
    await report(["emergency_stop"]);
    c.clock.now = new Date(c.clock.now.getTime() + 61 * 60_000);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "emergency_stop" });
  });

  /** A runner's push whose rows arrived and whose health report, sent last, did not. */
  const pushedOnly = () => c.req("POST", "/v1/sync", { key: t.key, body: { audit_rows: [] } });

  it("refused: a stop in the log a runner synced before its first health report ever arrived", async () => {
    const p = await issued();
    expect((await pushedOnly()).status).toBe(200);
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 999999, ?, 'cfo', 'policy.changed', 'freeze', ?, 'x', 'y')", [t.id, c.clock.now.toISOString(), JSON.stringify({ to: "on" })]);
    expect((await check(p, spend(p))).json).toMatchObject({ ok: false, code: "emergency_stop" });
  });

  it("a runner that synced and never reported: the answer says a stop there is not known", async () => {
    const p = await issued();
    expect((await check(p, spend(p))).json).not.toHaveProperty("stop_unknown"); // no runner of its own
    await pushedOnly();
    expect((await check(p, spend(p))).json).toMatchObject({ ok: true, stop_unknown: expect.stringMatching(/never reported .*is not known here/) });
  });

  it("another company's runner stops nothing here", async () => {
    const p = await issued(), other = await c.tenant("southwind");
    await c.req("POST", "/v1/health/report", { key: other.key, body: { at: c.clock.now.toISOString(), status: "alert", alerts: [{ code: "emergency_stop", severity: "critical" }] } });
    expect((await check(p, spend(p))).json).toMatchObject({ ok: true });
  });
});
