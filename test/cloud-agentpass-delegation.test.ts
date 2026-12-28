// Delegation, action scopes, the VC view, the status list and the verifier in Purser Cloud (cloud/src/agentPassRoutes.ts,
// 20 Dec 2026). Success and refusal: a sub-agent's chain registers only when no link is wider; its spend is counted
// against every link and the CFO's passport in one D1 transaction (a sub-agent never exceeds its parent); revoking a
// link or the passport refuses everything below; an unregistered link is refused; another company never sees or acts on
// a chain; a scope never approves a payment; the VC verifies against the published trust and its status list says
// revoked; the verifier page answers what it was shown and keeps nothing.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import {
  passportChallenge, revokedInList, signAction, signDelegation, signSpend, subPassportSha256, verifyPassportVc,
  type PassportBody, type SpendRequest, type SubPassport, type SubPassportBody,
} from "../src/agentpass/passport.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { gavePassport, addPerson, aDayOn, cloudAssertion, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const subAgent = compositeSigner(new Uint8Array(32).fill(11));
const pub = (s: typeof agent) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
let c: TestCloud, t: TestTenant, cfo: TestPerson;

beforeEach(async () => {
  useCloudPqSecret("agent-delegation-routes-test-secret-not-a-real-one-012345678");
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  await aDayOn(c, "northwind", t, cfo);
});
afterEach(() => { vi.restoreAllMocks(); useCloudPqSecret(null); c.close(); });

async function issued(o: Record<string, unknown> = {}, who = cfo): Promise<{ body: PassportBody; sha256: string }> {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: who.session, body: { agent_id: "procurement", agent_name: "Procurement agent", agent_key: pub(agent), currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: who.passkey.credential_id, scopes: ["read:invoices", "propose:payment"], ...o } });
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
  const r = await c.req("POST", "/v1/agents/passports", { key: who.session, body: { body, assertion: cloudAssertion(who.passkey, passportChallenge(sha)) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: sha };
}
const subOf = (p: { body: PassportBody; sha256: string }, over: Partial<SubPassportBody["mandate"]> = {}, rest: Partial<SubPassportBody> = {}): SubPassport => signDelegation({
  schema: "purser.agent-delegation/v1", delegation_id: "sp_buyer000001", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
  issuer: { agent_id: p.body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(subAgent) },
  mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until, ...over },
  scopes: ["read:invoices"], issued_at: p.body.issued_at, ...rest,
}, agent);
const register = (p: { sha256: string }, chain: unknown[], company = "northwind") => c.req("POST", "/v1/agents/delegations", { body: { company, passport_sha256: p.sha256, chain } });
const spendBy = (who: typeof agent, passSha: string, over: Partial<SpendRequest> = {}) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: passSha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 10_000, currency: "EUR", at: c.clock.now.toISOString(), ...over }, who);
const check = (p: { sha256: string }, s: ReturnType<typeof spendBy>, chain?: unknown[], company = "northwind") => c.req("POST", "/v1/agents/spend-check", { body: { company, passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, ...(chain ? { chain } : {}) } });

describe("delegation in Purser Cloud", () => {
  it("registers a narrower chain; a sub-agent's spend is within, and counted on the passport's own counter", async () => {
    const p = await issued();
    const l = subOf(p), sha = subPassportSha256(l.body);
    const r = await register(p, [l]);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ root_sha256: p.sha256, chain: [{ sha256: sha, depth: 1, agent_id: "buyer", status: "live", status_index: expect.any(Number), status_entry: { sha256: sha, kind: "delegation" } }], registered: [sha] });
    expect((await register(p, [l])).json).toMatchObject({ registered: [] });
    const s = spendBy(subAgent, sha, { amount_cents: 15_000 });
    expect((await check(p, s, [l])).json).toMatchObject({ ok: true, decision: "within", passport_sha256: sha, root_sha256: p.sha256, left_today_cents: 25_000 });
    expect((await check(p, s, [l])).json).toMatchObject({ ok: false, code: "replayed" });
    const act = await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: t.key });
    expect(act.json).toMatchObject({ counter: { today_cents: 15_000 } });
    const list = await c.req("GET", "/v1/agents/delegations", { key: t.key });
    expect(list.json).toMatchObject({ delegations: [{ sha256: sha, agent_name: "Buyer sub-agent", status: "live", scopes: ["read:invoices"] }] });
  });

  it("a sub-agent never exceeds its parent: the passport's own spends share the day", async () => {
    const p = await issued();
    const l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    // The root agent spends 45,000 + 45,000 = 90,000 of its 100,000 day.
    for (let i = 0; i < 2; i++) expect((await check(p, spendBy(agent, p.sha256, { amount_cents: 45_000 }))).json).toMatchObject({ ok: true });
    // The sub-agent's 15,000 is within its own 40,000 day, but over the passport's: needs the CFO, an ask with the passport's hash.
    const big = spendBy(subAgent, sha, { amount_cents: 15_000 });
    const first = await check(p, big, [l]);
    expect(first.json).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/daily/), ask_status: "waiting" });
    // Nothing was reserved for it: the passport's day is still 90,000.
    expect((await c.req("GET", `/v1/agents/passports/${p.body.passport_id}/activity`, { key: t.key })).json).toMatchObject({ counter: { today_cents: 90_000 } });
    // The CFO and a second person approve exactly this request with their passkeys; the same request then goes, once.
    const askId = first.json.ask_id as string, reqSha = first.json.request_sha256 as string;
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: cfo.session, body: { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(reqSha)) } })).json).toMatchObject({ status: "first_approved" });
    expect((await check(p, big, [l])).json).toMatchObject({ ok: false, code: "needs_cfo" });
    expect((await c.req("POST", `/v1/agents/asks/${askId}/approve`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } })).json).toMatchObject({ status: "approved" });
    expect((await check(p, big, [l])).json).toMatchObject({ ok: true, decision: "cfo_approved", passport_sha256: sha });
    expect((await check(p, big, [l])).json).toMatchObject({ ok: false, code: "replayed" });
  });

  it("refuses: a widened link (by name), an unregistered link, a link signed by another agent, a chain deeper than the cap", async () => {
    const p = await issued();
    expect((await register(p, [subOf(p, { per_day_cents: 100_001, per_month_cents: 200_000 })])).json).toMatchObject({ code: "widened", error: expect.stringContaining("per_day_cents") });
    expect((await register(p, [subOf(p, {}, { scopes: ["read:invoices", "read:bank"] })])).json).toMatchObject({ code: "widened", error: expect.stringContaining("scopes") });
    expect((await register(p, [subOf(p, { valid_until: new Date(Date.parse(p.body.mandate.valid_until) + 1).toISOString() })])).json).toMatchObject({ code: "widened" });
    const l = subOf(p), sha = subPassportSha256(l.body);
    const s = spendBy(subAgent, sha);
    expect((await check(p, s, [l])).json).toMatchObject({ ok: false, code: "not_registered" });
    const rogue = compositeSigner(new Uint8Array(32).fill(13));
    const forged = { body: l.body, parent_signature: rogue.sign("agentDelegation", new TextEncoder().encode("x")) };
    expect((await register(p, [forged])).json).toMatchObject({ code: expect.stringMatching(/^delegation_bad_/) });
    expect((await register(p, [l, l, l, l])).status).toBe(400);
    expect((await c.req("GET", "/v1/agents/delegations", { key: t.key })).json).toMatchObject({ delegations: [] });
  });

  it("revoking a link, or the passport, refuses the chain (and the D1 guard refuses it at commit)", async () => {
    const p = await issued();
    const l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    expect((await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: t.key })).status).toBe(403);
    expect((await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: t.session })).json).toMatchObject({ sha256: sha, revoked_at: expect.any(String) });
    expect((await check(p, spendBy(subAgent, sha), [l])).json).toMatchObject({ ok: false, code: "revoked" });
    // A second chain under a fresh passport: revoking the passport refuses the chain below it.
    const p2 = await issued({ agent_id: "procurement2" });
    const l2 = subOf(p2), sha2 = subPassportSha256(l2.body);
    await register(p2, [l2]);
    expect((await check(p2, spendBy(subAgent, sha2), [l2])).json).toMatchObject({ ok: true });
    await c.req("POST", `/v1/agents/passports/${p2.body.passport_id}/revoke`, { key: t.session });
    expect((await check(p2, spendBy(subAgent, sha2), [l2])).json).toMatchObject({ ok: false, code: "revoked" });
    expect((await c.req("GET", "/v1/agents/delegations", { key: t.key })).json.delegations).toMatchObject([{ status: "revoked" }, { status: "revoked" }]);
    // The reservation itself refuses a revoked link when it commits.
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const db = new TenantDb(c.env.sql, t.id);
    const iso = c.clock.now.toISOString();
    const links = [{ passport_sha256: p.sha256, per_day_cents: 100_000, per_month_cents: 500_000 }, { passport_sha256: sha, per_day_cents: 40_000, per_month_cents: 100_000 }];
    expect(await db.reserveAgentChain({ links, nonce: "n".repeat(16), amount_cents: 1, day: iso.slice(0, 10), month: iso.slice(0, 7), at: iso, totals: true })).toEqual({ result: "revoked" });
  });

  it("above the limits, a chain reserves only while its ask stands approved, looked at when it commits", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body), { TenantDb } = await import("../cloud/src/tenant.js");
    await register(p, [l]);
    const db = new TenantDb(c.env.sql, t.id), iso = c.clock.now.toISOString(), request_sha256 = "ab".repeat(32);
    const links = [{ passport_sha256: p.sha256, per_day_cents: 100_000, per_month_cents: 500_000 }, { passport_sha256: sha, per_day_cents: 40_000, per_month_cents: 100_000 }];
    const reserve = () => db.reserveAgentChain({ links, nonce: "n".repeat(16), amount_cents: 1, day: iso.slice(0, 10), month: iso.slice(0, 7), at: iso, totals: false, request_sha256 });
    expect(await reserve()).toEqual({ result: "revoked" });
    await c.env.sql.run("INSERT INTO agent_spend_asks (tenant_id, id, passport_sha256, request_sha256, request_json, payee, amount_cents, currency, reason, status, asked_at) VALUES (?, 'ask_1', ?, ?, '{}', 'p', 1, 'EUR', 'r', 'first_approved', ?)", [t.id, sha, request_sha256, iso]);
    expect(await reserve()).toEqual({ result: "revoked" });
    await c.env.sql.run("UPDATE agent_spend_asks SET status = 'approved' WHERE id = 'ask_1'");
    expect(await reserve()).toMatchObject({ result: "reserved" });
  });

  it("one company never sees or acts on another's chain", async () => {
    const p = await issued();
    const l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    const t2 = await c.tenant("otherco");
    expect((await register(p, [l], "otherco")).status).toBe(404);
    expect((await check(p, spendBy(subAgent, sha), [l], "otherco")).status).toBe(404);
    expect((await c.req("GET", "/v1/agents/delegations", { key: t2.key })).json).toMatchObject({ delegations: [] });
    expect((await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: t2.session })).status).toBe(404);
    expect((await c.req("GET", `/v1/agents/vc?company=otherco&passport_sha256=${p.sha256}`)).status).toBe(404);
    expect((await check(p, spendBy(subAgent, sha), [l])).json).toMatchObject({ ok: true });
  });
});

describe("action scopes in Purser Cloud", () => {
  const ask = (p: { sha256: string }, who: typeof agent, passSha: string, scope: string, chain?: unknown[], action = { scope }) => {
    const a = signAction({ schema: "purser.agent-action/v1", passport_sha256: passSha, scope, nonce: randomBytes(12).toString("base64url"), at: c.clock.now.toISOString() }, who);
    return c.req("POST", "/v1/agents/permission-check", { body: { company: "northwind", passport_sha256: p.sha256, request: a.request, signature: a.signature, action, ...(chain ? { chain } : {}) } });
  };

  it("answers allowed for a granted scope, for the agent and a sub-agent, never approving a payment", async () => {
    const p = await issued();
    expect((await ask(p, agent, p.sha256, "propose:payment")).json).toMatchObject({ ok: true, decision: "allowed", approves_payment: false });
    const l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    expect((await ask(p, subAgent, sha, "read:invoices", [l])).json).toMatchObject({ ok: true, chain: [p.sha256, sha] });
    expect((await ask(p, subAgent, sha, "propose:payment", [l])).json).toMatchObject({ ok: false, code: "scope_not_granted" });
    expect((await ask(p, agent, p.sha256, "read:invoices", undefined, { scope: "read:suppliers" })).json).toMatchObject({ ok: false, code: "not_this_action" });
    // The passport holds propose:payment; a spend over its limit is still needs_cfo, never ok.
    expect((await check(p, spendBy(agent, p.sha256, { amount_cents: 50_001 }))).json).toMatchObject({ ok: false, code: "needs_cfo" });
  });

  it("refuses a money verb as a scope at the draft, and a malformed request", async () => {
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: { agent_id: "procurement", agent_name: "P", agent_key: pub(agent), currency: "EUR", per_payment_cents: 1, per_day_cents: 1, per_month_cents: 1, valid_days: 1, credential_id: cfo.passkey.credential_id, scopes: ["approve:payment"] } });
    expect(d.json).toMatchObject({ code: "scope" });
    const p = await issued();
    expect((await c.req("POST", "/v1/agents/permission-check", { body: { company: "northwind", passport_sha256: p.sha256, request: { junk: 1 }, signature: {}, action: { scope: "read:invoices" } } })).json).toMatchObject({ ok: false, code: "request_malformed" });
  });
});

describe("the passport as a W3C credential, the status list and the verifier", () => {
  const trustOf = async () => {
    const tr = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] }; cfo_passkeys: { credential_id: string; public_key: string; rp_id: string; origin: string }[] };
    return { companyKeys: tr.company.agent_keys, cfoKeys: tr.cfo_passkeys };
  };

  it("the VC verifies against the published trust; the status list says revoked once the passport is", async () => {
    const p = await issued();
    const vc = await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`);
    expect(vc.status).toBe(200);
    const trust = await trustOf();
    const v = verifyPassportVc(vc.json, { now: c.clock.now, trust });
    expect(v, JSON.stringify(v)).toMatchObject({ ok: true, sha256: p.sha256, status: { kind: "passport", index: expect.any(Number) } });
    const entry = (v as { status: { list: string; index: number } }).status;
    const list1 = (await c.req("GET", "/v1/agents/status-list?company=northwind")).json;
    expect(await revokedInList(list1, trust.companyKeys, entry, c.clock.now, { sha256: p.sha256, kind: "passport" })).toEqual({ ok: true, revoked: false });
    // A sub-passport gets its own (random) index and a signed entry; revoking the passport sets both bits.
    const l = subOf(p), lsha = subPassportSha256(l.body);
    const reg = await register(p, [l]);
    const subEntry = (reg.json.chain as { status_entry: { index: number } }[])[0]!.status_entry;
    expect(subEntry.index).not.toBe(entry.index);
    expect(await revokedInList(list1, trust.companyKeys, subEntry, c.clock.now, { sha256: lsha, kind: "delegation" })).toEqual({ ok: true, revoked: false });
    await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.session });
    const list2 = (await c.req("GET", "/v1/agents/status-list?company=northwind")).json;
    expect(await revokedInList(list2, trust.companyKeys, entry, c.clock.now, { sha256: p.sha256, kind: "passport" })).toEqual({ ok: true, revoked: true });
    expect(await revokedInList(list2, trust.companyKeys, subEntry, c.clock.now, { sha256: lsha, kind: "delegation" })).toEqual({ ok: true, revoked: true });
    // The revoked holder moves its entry to another index, or drops it: refused.
    const moved = structuredClone(vc.json) as { credentialStatus: Record<string, string> };
    const to = (entry.index + 1) % 131_072;
    Object.assign(moved.credentialStatus, { statusListIndex: String(to), id: `${entry.list}#${to}` });
    expect(verifyPassportVc(moved, { now: c.clock.now, trust })).toMatchObject({ ok: false, code: "status_unsigned" });
    expect(await revokedInList(list2, trust.companyKeys, { ...entry, index: to }, c.clock.now, { sha256: p.sha256, kind: "passport" })).toMatchObject({ ok: false, code: "status_unsigned" });
    const { credentialStatus: _d, ...bare } = vc.json as Record<string, unknown>; void _d;
    expect(verifyPassportVc(bare, { now: c.clock.now, trust })).toMatchObject({ ok: false, code: "no_status" });
    // The same VC again keeps its index.
    expect((await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json).toMatchObject({ credentialStatus: { statusListIndex: String(entry.index) } });
  });

  it("the status list is limited per caller; the delegation cap holds under concurrent registrations", async () => {
    const { RECEIPTS_PER_MINUTE } = await import("../cloud/src/agentPassRoutes.js");
    await gavePassport(c, "northwind");
    for (let i = 0; i < RECEIPTS_PER_MINUTE; i++) expect((await c.req("GET", "/v1/agents/status-list?company=northwind")).status).toBe(200);
    expect((await c.req("GET", "/v1/agents/status-list?company=northwind")).json).toMatchObject({ code: "rate_limited" });
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const db = new TenantDb(c.env.sql, t.id);
    const row = (n: number) => ({ sha256: n.toString(16).padStart(64, "0"), root_sha256: "f".repeat(64), parent_sha256: "f".repeat(64), depth: 1, agent_id: `a${n}`, body_json: "{}", sig_json: "{}", registered_at: c.clock.now.toISOString() });
    const both = await Promise.all([db.insertAgentDelegations([row(1)], 1), db.insertAgentDelegations([row(2)], 1)]);
    // Either of the two may be first: which one is not the test's to say.
    const won = both[0] === "inserted" ? 1 : 2;
    expect([...both].sort()).toEqual(["inserted", "too_many"]);
    expect(await db.count("agent_delegations", { root_sha256: "f".repeat(64) })).toBe(1);
    expect(await db.insertAgentDelegations([row(3), row(4)], 2)).toBe("too_many");
    expect(await db.insertAgentDelegations([row(won)], 5)).toBe("conflict");
  }, 30_000);

  it("the verifier page: its own CSP; a VC or a passport is answered plainly; malformed, forged or another site's is invalid; nothing is kept", async () => {
    const page = await c.req("GET", "/v1/agents/verify");
    expect(page.res.headers.get("content-type")).toMatch(/text\/html/);
    expect(page.res.headers.get("content-security-policy")).toMatch(/script-src 'nonce-[A-Za-z0-9_-]+'/);
    const p = await issued();
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json;
    const rows = async () => (await c.env.sql.first<{ n: number }>("SELECT (SELECT COUNT(*) FROM agent_status_entries) + (SELECT COUNT(*) FROM agent_delegations) + (SELECT COUNT(*) FROM agent_passports) AS n", []))!.n;
    const before = await rows();
    const ok = await c.req("POST", "/v1/agents/verify", { body: { document: vc } });
    expect(ok.json).toMatchObject({ status: "active", authorized_by: { cfo: "Casey CFO" }, passport: { agent: { id: "procurement" }, scopes: ["read:invoices", "propose:payment"], mandate: { per_payment_cents: 50_000, payees: "Any" } } });
    const row = await c.env.sql.first<{ body_json: string; company_sig_json: string; cfo_sig_json: string }>("SELECT body_json, company_sig_json, cfo_sig_json FROM agent_passports WHERE sha256 = ?", [p.sha256]);
    const passport = { body: JSON.parse(row!.body_json), company_signature: JSON.parse(row!.company_sig_json), cfo_signature: JSON.parse(row!.cfo_sig_json) };
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: passport } })).json).toMatchObject({ status: "invalid", reason: expect.stringMatching(/address/) });
    const l = subOf(p);
    await register(p, [l]);
    const withChain = await c.req("POST", "/v1/agents/verify", { body: { company: "northwind", document: passport, chain: [l] } });
    expect(withChain.json).toMatchObject({ status: "active", chain: [{ depth: 0, agent: "Procurement agent" }, { depth: 1, agent: "Buyer sub-agent", status: "active" }] });
    const cent = structuredClone(passport); cent.body.mandate.per_payment_cents += 1;
    expect((await c.req("POST", "/v1/agents/verify", { body: { company: "northwind", document: cent } })).json).toMatchObject({ status: "invalid" });
    expect((await c.req("POST", "/v1/agents/verify", { body: { company: "northwind", document: { nope: 1 } } })).json).toMatchObject({ status: "invalid" });
    const elsewhere = JSON.parse(JSON.stringify(vc).split(c.env.origin).join("https://evil.example"));
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: elsewhere } })).json).toMatchObject({ status: "invalid" });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc, extra: 1 } })).status).toBe(400);
    expect(await rows()).toBe(before + 2); // only the registration above wrote: its row and its status index
    await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.session });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc } })).json).toMatchObject({ status: "revoked" });
  });
});

describe("status entries only for what is registered (money-path re-review, 20 Dec)", () => {
  it("a registration that lost its race signs no entry for a link it did not insert", async () => {
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const p = await issued();
    const l = subOf(p);
    // The batch is rolled back as after a lost race (another request's row conflicted), nothing inserted.
    vi.spyOn(TenantDb.prototype, "insertAgentDelegations").mockResolvedValueOnce("conflict");
    const r = await register(p, [l]);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ registered: [], chain: [{ status: "not_registered" }] });
    expect((r.json.chain as Record<string, unknown>[])[0]).not.toHaveProperty("status_entry");
    // Registered for real afterwards: then it has its entry.
    expect((await register(p, [l])).json).toMatchObject({ chain: [{ status: "live", status_entry: { kind: "delegation" } }] });
  });

  it("a full status list refuses the credential and the registration (503), inserting nothing", async () => {
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const p = await issued();
    vi.spyOn(TenantDb.prototype, "agentStatusIndex").mockResolvedValue(null);
    expect((await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json).toMatchObject({ code: "status_list_full" });
    const r = await register(p, [subOf(p)]);
    expect(r.status).toBe(503);
    expect(r.json).toMatchObject({ code: "status_list_full" });
    expect(await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM agent_delegations WHERE tenant_id = ?", [t.id])).toEqual({ n: 0 });
  });

  it("an index draw never takes a used index: a taken draw is drawn again; always taken, no index (null)", async () => {
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const db = new TenantDb(c.env.sql, t.id), at = c.clock.now.toISOString();
    const draw = (...v: number[]) => { const spy = vi.spyOn(globalThis.crypto, "getRandomValues"); for (const x of v) spy.mockImplementationOnce(((a: Uint32Array) => { a[0] = x; return a; }) as never); return spy; };
    draw(5);
    expect(await db.agentStatusIndex("a".repeat(64), "passport", at)).toBe(5);
    vi.restoreAllMocks();
    draw(5, 5, 9);
    expect(await db.agentStatusIndex("b".repeat(64), "passport", at)).toBe(9);
    expect(await db.agentStatusIndex("a".repeat(64), "passport", at)).toBe(5); // kept, never moved
    vi.restoreAllMocks();
    draw(...Array(16).fill(5));
    expect(await db.agentStatusIndex("c".repeat(64), "passport", at)).toBeNull();
    vi.restoreAllMocks();
    expect(await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM agent_status_entries WHERE tenant_id = ?", [t.id])).toEqual({ n: 2 });
  });

  it("the verifier page shows a credential with a moved or forged status entry as not valid", async () => {
    const p = await issued();
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json as { credentialStatus: Record<string, string> };
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc } })).json).toMatchObject({ status: "active" });
    const moved = structuredClone(vc), to = (Number(vc.credentialStatus.statusListIndex) + 1) % 131_072;
    Object.assign(moved.credentialStatus, { statusListIndex: String(to), id: `${vc.credentialStatus.statusListCredential}#${to}` });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: moved } })).json).toMatchObject({ status: "invalid", reason: expect.stringMatching(/status entry/) });
    const forged = structuredClone(vc); forged.credentialStatus.purserEntrySignature = "uAAAA";
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: forged } })).json).toMatchObject({ status: "invalid" });
  });
});

describe("no orphan status indexes (third review, 20 Dec)", () => {
  const entries = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM agent_status_entries WHERE tenant_id = ?", [t.id]))!.n;

  it("registrations refused at the cap take no index; one refused in the transaction gives its indexes back", async () => {
    const { TenantDb } = await import("../cloud/src/tenant.js");
    const { DELEGATIONS_PER_PASSPORT } = await import("../cloud/src/agentPassRoutes.js");
    const p = await issued();
    // Fill the cap directly (rows only), as fifty registrations would.
    const db = new TenantDb(c.env.sql, t.id);
    const fill = Array.from({ length: DELEGATIONS_PER_PASSPORT }, (_, i) => ({ sha256: (i + 1).toString(16).padStart(64, "0"), root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1, agent_id: `f${i}`, body_json: "{}", sig_json: "{}", registered_at: c.clock.now.toISOString() }));
    expect(await db.insertAgentDelegations(fill, DELEGATIONS_PER_PASSPORT)).toBe("inserted");
    const before = await entries();
    for (let i = 0; i < 5; i++) {
      const r = await register(p, [subOf(p, {}, { delegation_id: `sp_atcap000${i}` })]);
      expect(r.json).toMatchObject({ code: "too_many" });
    }
    expect(await entries()).toBe(before);
    // The cap passed before the draw but not in the transaction (a concurrent registration took the last place): the
    // drawn index is removed again.
    vi.spyOn(TenantDb.prototype, "count").mockResolvedValueOnce(0);
    expect((await register(p, [subOf(p, {}, { delegation_id: "sp_raced00001" })])).json).toMatchObject({ code: "too_many" });
    expect(await entries()).toBe(before);
    // A lost race: indexes for links with no row go again, a registered link's stays.
    const p2 = await issued({ agent_id: "procurement2" });
    const l = subOf(p2);
    vi.spyOn(TenantDb.prototype, "insertAgentDelegations").mockResolvedValueOnce("conflict");
    await register(p2, [l]);
    expect(await entries()).toBe(before);
    await register(p2, [l]);
    expect(await entries()).toBe(before + 1);
    await db.dropOrphanAgentStatusIndexes([subPassportSha256(l.body)]);
    expect(await entries()).toBe(before + 1);
  });
});
