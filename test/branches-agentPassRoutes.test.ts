// Agent passports in Purser Cloud (cloud/src/agentPassRoutes.ts), the refusals the other tests of it leave: a cloud with no
// company keys issues and signs nothing; a public route whose counter cannot be read answers no; an agent cannot bury
// the CFO in asks; an ask changes hands once, and never on one person's word outside a hands-on test company; what is
// malformed, closed, another company's or broken in the records is not found or not valid, and is never shown as live.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { a2a, approveAsk, coseOf, kya, passportActivity, type AgentPassCtx } from "../cloud/src/agentPassRoutes.js";
import type { Caller } from "../cloud/src/auth.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import type { Sql } from "../cloud/src/store.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { passportChallenge, signDelegation, signSpend, subPassportSha256, type PassportBody, type SpendRequest, type SubPassport, type SubPassportBody } from "../src/agentpass/passport.js";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { aDayOn, addPerson, cloudAssertion, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const SECRET = "agent-pass-branches-test-secret-not-a-real-one-0123456789";
const agent = compositeSigner(new Uint8Array(32).fill(7)), sub = compositeSigner(new Uint8Array(32).fill(11));
const pub = (s: typeof agent) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const HEX = "ab".repeat(32);
type Issued = { body: PassportBody; sha256: string };
type Json = Record<string, unknown>;
let c: TestCloud, t: TestTenant, cfo: TestPerson;

beforeEach(async () => {
  useCloudPqSecret(SECRET);
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

const draftBody = (o: Json = {}) => ({ agent_id: "sourcing", agent_name: "Sourcing agent", agent_key: pub(agent), currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, scopes: ["read:invoices"], ...o });
const draft = (o: Json = {}) => c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: draftBody(o) });
const issue = (body: unknown, sha: string) => c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } });
async function issued(o: Json = {}): Promise<Issued> {
  const d = await draft(o);
  const p = { body: d.json.body as PassportBody, sha256: d.json.sha256 as string };
  expect((await issue(p.body, p.sha256)).status).toBe(201);
  return p;
}
const spend = (sha: string, over: Partial<SpendRequest> = {}, who = agent) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", at: c.clock.now.toISOString(), ...over }, who);
const spendBody = (p: { sha256: string }, s: ReturnType<typeof spend>, chain?: unknown[]) => ({ company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, ...(chain ? { chain } : {}) });
const check = (p: { sha256: string }, s: ReturnType<typeof spend>, chain?: unknown[]) => c.req("POST", "/v1/agents/spend-check", { body: spendBody(p, s, chain) });
const subOf = (p: Issued, rest: Partial<SubPassportBody> = {}): SubPassport => signDelegation({
  schema: "purser.agent-delegation/v1", delegation_id: "sp_buyer000001", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
  issuer: { agent_id: p.body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(sub) },
  mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until },
  scopes: ["read:invoices"], issued_at: p.body.issued_at, ...rest,
}, agent);
const register = (p: { sha256: string }, chain: unknown[]) => c.req("POST", "/v1/agents/delegations", { body: { company: "northwind", passport_sha256: p.sha256, chain } });
const verify = async (body: Json) => (await c.req("POST", "/v1/agents/verify", { body })).json;
const count = async (table: "agent_passports" | "agent_spend_nonces" | "agent_spend_asks" | "agent_delegations" | "agent_status_entries") => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;
const ctx = (caller: Caller | null, tenantId = t.id, sql: Sql = c.env.sql): AgentPassCtx => ({ url: new URL("https://cloud.test/"), params: [], db: caller ? new TenantDb(sql, tenantId) : null, now: c.clock.now, caller, env: { sql, origin: c.env.origin, rpId: c.env.rpId } });
const person = (o: Partial<Caller> = {}): Caller => ({ tenantId: t.id, kind: "session", principal: cfo.id, user: cfo.id, role: "cfo", scopes: new Set(["read"]) as Caller["scopes"], ...o });
const running = async () => null;
const code = (p: Promise<unknown>) => p.then(() => "answered", (e: { code?: string }) => e.code);

describe("a cloud without company keys", () => {
  it("drafts, issues, registers and signs nothing: 503 keys_unavailable on each route, and nothing is written", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    const s = spend(p.sha256);
    const reqSha = (await check(p, s)).json.request_sha256 as string;
    const d = await draft({ agent_id: "second" });
    const before = [await count("agent_passports"), await count("agent_delegations"), await count("agent_status_entries")];
    useCloudPqSecret(null);
    const q = `company=northwind&passport_sha256=`;
    for (const r of [
      await draft(), await issue(d.json.body, d.json.sha256 as string),
      await c.req("GET", `/v1/kya/northwind/${p.sha256}`), await c.req("GET", `/v1/kya/northwind/${sha}`),
      await c.req("GET", `/v1/agents/vc?${q}${p.sha256}`), await c.req("GET", "/v1/agents/status-list?company=northwind"),
      await c.req("GET", `/v1/agents/receipts?${q}${p.sha256}&request_sha256=${reqSha ?? HEX}`), await c.req("GET", "/companies/northwind/did.json"),
    ]) expect(r).toMatchObject({ status: 503, json: { code: "keys_unavailable" } });
    // No key to check a company's signature with: neither a passport nor a chain under it is taken as good.
    expect((await register(p, [subOf(p, { delegation_id: "sp_buyer000002" })])).status).toBeGreaterThanOrEqual(400);
    expect((await check(p, spend(p.sha256))).json.ok).toBe(false);
    expect([await count("agent_passports"), await count("agent_delegations"), await count("agent_status_entries")]).toEqual(before);
  });
});

describe("a draft and an issue that are refused", () => {
  it("an agent key under another id, a scope that moves money, no passkey named when there are two, and a body that does not read", async () => {
    expect((await draft({ agent_key: { ...pub(agent), key_id: "0123456789abcdef" } })).json).toMatchObject({ code: "agent_key" });
    for (const scopes of [["pay:invoice"], ["read:invoices", "read:invoices"], ["READ:invoices"]]) expect((await draft({ scopes })).json, scopes.join()).toMatchObject({ code: "scope" });
    await c.env.sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, counter, created_at) SELECT tenant_id, 'second-passkey-0001', user_id, x, y, 0, created_at FROM credentials WHERE user_id = ?", [cfo.id]);
    expect((await draft())).toMatchObject({ status: 400, json: { code: "choose_passkey" } });
    const d = await draft({ credential_id: cfo.passkey.credential_id });
    expect(d.status).toBe(200);
    expect((await issue({ ...(d.json.body as Json), extra: 1 }, d.json.sha256 as string)).json).toMatchObject({ code: "malformed" });
    // The body names another person's passkey, whoever signed it.
    const body = structuredClone(d.json.body as PassportBody); body.cfo.credential_id = t.ownerPasskey.credential_id;
    expect((await issue(body, d.json.sha256 as string)).json).toMatchObject({ code: "not_your_passkey" });
    expect(await count("agent_passports")).toBe(0);
  });
  it("payees are kept as their hash only", async () => {
    const d = await draft({ payees: ["acct_supplier_7", "acct_supplier_7"], categories: ["paper"] });
    expect((d.json.body as PassportBody).mandate.payees_sha256).toHaveLength(1);
    expect(JSON.stringify(d.json)).not.toContain("acct_supplier_7");
  });
  it("a coordinate that is not 32 bytes is no key", () => { expect(() => coseOf("AAAA", "AAAA")).toThrow(/32 bytes/); });
});

describe("revoking", () => {
  it("a passport and a sub-passport: a malformed or unknown id is 404, a key 403, and the first day it was revoked stays", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    for (const [kind, good, unknown] of [["passports", p.body.passport_id, "ap_0123456789abcdef"], ["delegations", sha, HEX]] as const) {
      expect((await c.req("POST", `/v1/agents/${kind}/not-an-id/revoke`, { key: cfo.session })).status).toBe(404);
      expect((await c.req("POST", `/v1/agents/${kind}/${unknown}/revoke`, { key: cfo.session })).status).toBe(404);
      const first = await c.req("POST", `/v1/agents/${kind}/${good}/revoke`, { key: cfo.session });
      expect(first.status).toBe(200);
      c.clock.now = new Date(c.clock.now.getTime() + 60_000);
      expect((await c.req("POST", `/v1/agents/${kind}/${good}/revoke`, { key: cfo.session })).json.revoked_at).toBe(first.json.revoked_at);
    }
    const viewer = await addPerson(c, "northwind", t.session, "viewer");
    expect((await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: viewer.session })).json).toMatchObject({ code: "owner_or_cfo" });
  });
  it("another company's owner revokes neither: 404, and both stay live", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body), other = await c.tenant("othercorp");
    await register(p, [l]);
    expect((await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: other.session })).status).toBe(404);
    expect((await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: other.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/agents/delegations", { key: t.key })).json).toMatchObject({ delegations: [{ sha256: sha, status: "live" }] });
  });
});

describe("a public route's limit", () => {
  /** The cloud with its rate counters away: every other read and write works. */
  const countersAway = () => {
    const real = c.env.sql, away = (q: string) => /rate/i.test(q);
    c.env.sql = new Proxy(real, { get: (o, k) => (["first", "run", "all"].includes(String(k)) ? (q: string, p?: never) => (away(q) ? Promise.reject(new Error("the counter is away")) : (o as unknown as Record<string, (q: string, p?: never) => unknown>)[String(k)]!(q, p)) : Reflect.get(o, k) as unknown) });
    return () => { c.env.sql = real; };
  };
  it("a counter that cannot be read is a no on every public check, and no spend is reserved", async () => {
    const p = await issued(), l = subOf(p);
    const read = (caller: Caller | null) => ctx(caller), back = countersAway();
    const x = read(null), body = spendBody(p, spend(p.sha256));
    const { companyDidDocumentResponse, companyStatusList, permissionCheck, registerDelegations, verifyDocument } = await import("../cloud/src/agentPassRoutes.js");
    const ask = (data: Json) => a2a(x, { jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "m1", parts: [{ kind: "data", data }] } } }, running) as Promise<{ result: { parts: { data: Json }[] } }>;
    expect((await ask({ skill: "agent_spend_check", ...body })).result.parts[0]!.data).toMatchObject({ ok: false, code: "rate_limited" });
    expect((await ask({ skill: "agent_receipt", company: "northwind", passport_sha256: p.sha256, request_sha256: HEX })).result.parts[0]!.data).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await code(companyStatusList(x, "northwind"))).toBe("rate_limited");
    expect(await code(registerDelegations(x, { company: "northwind", passport_sha256: p.sha256, chain: [l] }))).toBe("rate_limited");
    expect(await code(permissionCheck(x, { company: "northwind", passport_sha256: p.sha256, request: {}, signature: {}, action: { scope: "read:invoices" } }, running))).toBe("rate_limited");
    expect(await code(verifyDocument(x, { document: {} }))).toBe("rate_limited");
    expect((await companyDidDocumentResponse(x, "northwind")).status).toBe(429);
    back();
    expect([await count("agent_spend_nonces"), await count("agent_delegations")]).toEqual([0, 0]);
  });
  it("one IPv6 network shares one limit, whichever of its addresses asks; another network has its own", async () => {
    const get = (ip: string) => c.req("GET", "/v1/agents/status-list?company=nobody-here", { headers: { "cf-connecting-ip": ip } });
    const seen = new Set<number>();
    for (let i = 1; i <= 61; i++) seen.add((await get(`2001:db8:1:2:3:4:5:${i.toString(16)}`)).status);
    expect(seen).toEqual(new Set([404, 429]));
    expect((await get("2001:db8:1:3:3:4:5:1")).status).toBe(404);
    expect((await get("192.0.2.7")).status).toBe(404);
  });
});

describe("asks to the CFO", () => {
  it("at most five of one agent wait: the next is refused and not kept; one decided makes room", async () => {
    const p = await issued();
    for (let i = 0; i < 5; i++) await c.env.sql.run("INSERT INTO agent_spend_asks (tenant_id, id, passport_sha256, request_sha256, request_json, payee, amount_cents, currency, reason, status, asked_at) VALUES (?, ?, ?, ?, ?, 'p', 1, 'EUR', 'x', ?, ?)", [t.id, `ask_${i.toString(16).padStart(32, "0")}`, p.sha256, i.toString(16).padStart(64, "0"), JSON.stringify({ passport_sha256: p.sha256 }), i % 2 ? "waiting" : "first_approved", c.clock.now.toISOString()]);
    // Each of them asked under the passport itself: an ask whose asker is unknown or revoked takes no place.
    const over = spend(p.sha256, { amount_cents: 70_000 });
    expect((await check(p, over)).json).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "too_many_open" });
    expect(await count("agent_spend_asks")).toBe(5);
    expect((await c.req("POST", `/v1/agents/asks/ask_${"0".repeat(32)}/reject`, { key: t.session })).json).toMatchObject({ status: "rejected" });
    expect((await check(p, over)).json).toMatchObject({ ask_status: "waiting" });
    expect(await count("agent_spend_nonces")).toBe(0);
  });
  it("an unknown or malformed ask is 404 before the body is read; a reader neither approves nor rejects; a passkey that is not theirs is refused", async () => {
    const p = await issued(), first = (await check(p, spend(p.sha256, { amount_cents: 70_000 }))).json;
    const viewer = await addPerson(c, "northwind", t.session, "viewer"), id = first.ask_id as string, reqSha = first.request_sha256 as string;
    for (const bad of ["ask_1", `ask_${"f".repeat(32)}`]) expect((await c.req("POST", `/v1/agents/asks/${bad}/approve`, { key: cfo.session, body: { nonsense: 1 } })).status, bad).toBe(404);
    expect((await c.req("POST", "/v1/agents/asks/ask_1/reject", { key: cfo.session })).status).toBe(404);
    for (const verb of ["approve", "reject"]) expect((await c.req("POST", `/v1/agents/asks/${id}/${verb}`, { key: viewer.session, body: {} })).status, verb).toBe(403);
    const other = await c.tenant("othercorp");
    expect((await c.req("POST", `/v1/agents/asks/${id}/reject`, { key: other.session })).status).toBe(409);
    expect((await c.req("POST", `/v1/agents/asks/${id}/approve`, { key: cfo.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(reqSha)) } })).json).toMatchObject({ code: "not_your_passkey" });
    expect((await c.req("GET", "/v1/agents/asks", { key: t.key })).json).toMatchObject({ asks: [{ id, status: "waiting" }] });
  });
  it("the CFO alone approves in a hands-on test company only: anywhere else, or as an owner, or over another company's rows, never", async () => {
    const p = await issued(), first = (await check(p, spend(p.sha256, { amount_cents: 70_000 }))).json, id = first.ask_id as string;
    const never = () => { throw new Error("the body was read"); };
    const tried = "t_try_0123456789abcdef";
    for (const [caller, tenantId] of [[person(), t.id], [person({ tenantId: tried }), t.id], [person({ tenantId: tried, role: "owner" }), tried], [person({ tenantId: "t_try_short" }), "t_try_short"]] as const) expect(await code(approveAsk(ctx(caller, tenantId), id, never as never, running, { cfoAlone: true }))).toBe("four_eyes");
    expect(await code(approveAsk(ctx(person({ kind: "key" })), id, never as never, running))).toBe("session_only");
    expect(await code(approveAsk(ctx(person()), id, never as never, async () => "stopped"))).toBe("emergency_stop");
    expect((await c.req("GET", "/v1/agents/asks", { key: t.key })).json).toMatchObject({ asks: [{ status: "waiting" }] });
  });
  it("an ask someone else decided in the same moment is not approved: 409, and it stays as they decided", async () => {
    // A day on: a person new here is no first approver, whoever they say they are.
    await aDayOn(c, "northwind", t, cfo);
    const p = await issued(), first = (await check(p, spend(p.sha256, { amount_cents: 70_000 }))).json, id = first.ask_id as string;
    const x = ctx(person());
    const body = async () => {
      await c.env.sql.run("UPDATE agent_spend_asks SET status = 'rejected' WHERE id = ?", [id]);
      return { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(first.request_sha256 as string)) };
    };
    expect(await code(approveAsk(x, id, body, running))).toBe("decided");
    expect((await c.req("GET", "/v1/agents/asks", { key: t.key })).json).toMatchObject({ asks: [{ status: "rejected" }] });
  });
});

describe("what is not found", () => {
  it("a malformed hash, a missing or malformed company, a closed company and another company's passport", async () => {
    const p = await issued();
    await c.tenant("othercorp");
    for (const path of ["/v1/kya/northwind/xyz", "/v1/agents/vc?company=northwind&passport_sha256=xyz", `/v1/agents/receipts?company=northwind&passport_sha256=xyz&request_sha256=${HEX}`, `/v1/agents/receipts?company=northwind&passport_sha256=${HEX}&request_sha256=xyz`,
      `/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${HEX}`, `/v1/kya/othercorp/${p.sha256}`, `/v1/agents/vc?company=othercorp&passport_sha256=${p.sha256}`, `/v1/agents/vc?company=northwind&passport_sha256=${HEX}`, "/companies/Not_A_Slug/did.json", "/companies/nobody-here/did.json"]) expect((await c.req("GET", path)).status, path).toBe(404);
    for (const path of ["/v1/agents/trust", "/v1/agents/status-list?company=../x"]) expect((await c.req("GET", path)), path).toMatchObject({ status: 400, json: { code: "company" } });
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), t.id]);
    for (const path of ["/v1/agents/trust?company=northwind", `/v1/kya/northwind/${p.sha256}`, "/companies/northwind/did.json", "/v1/agents/status-list?company=northwind"]) expect((await c.req("GET", path)).status, path).toBe(404);
    expect((await check(p, spend(p.sha256))).status).toBe(404);
    expect(await verify({ company: "northwind", document: {} })).toMatchObject({ status: "invalid", reason: "no such company" });
  });
  it("a passport's activity takes a signed-in caller; past its end it says expired", async () => {
    const p = await issued(), id = p.body.passport_id;
    expect(await code(passportActivity(ctx(null), id))).toBe("unauthorized");
    expect(await code(passportActivity(ctx(person()), "ap_x"))).toBe("not_found");
    c.clock.now = new Date(Date.parse(p.body.mandate.valid_until));
    expect(await passportActivity(ctx(person()), id)).toMatchObject({ status: "expired", counter: { today_cents: 0, month_cents: 0 }, spends: [], asks: [] });
    expect((await c.req("GET", `/v1/kya/northwind/${p.sha256}`)).json).toMatchObject({ body: { passport: { status: "expired" } } });
  });
});

describe("the records of a chain", () => {
  it("a chain whose rows do not join up, or do not read, is never shown as a good one", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    const url = `/v1/kya/northwind/${sha}`, vc = `/v1/agents/vc?company=northwind&passport_sha256=${sha}`;
    expect((await c.req("GET", url)).status).toBe(200);
    expect((await c.req("GET", vc)).status).toBe(200);
    const row = (await c.env.sql.first<{ body_json: string }>("SELECT body_json FROM agent_delegations WHERE sha256 = ?", [sha]))!.body_json;
    const set = (sql: string, v: string | number) => c.env.sql.run(`UPDATE agent_delegations SET ${sql} = ? WHERE sha256 = '${sha}'`, [v]);
    await set("depth", 2);
    expect((await c.req("GET", url)).status).toBe(404); expect((await c.req("GET", vc)).status).toBe(404);
    await set("depth", 1); await set("parent_sha256", HEX);
    expect((await c.req("GET", url)).status).toBe(404);
    await set("parent_sha256", p.sha256); await set("body_json", row.replace("20000", "20001"));
    expect(await c.req("GET", url)).toMatchObject({ status: 409, json: { code: "chain_unreadable" } });
    await set("body_json", row);
    expect((await c.req("GET", url)).status).toBe(200);
    await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.session });
    expect((await c.req("GET", url)).json).toMatchObject({ body: { passport: { status: "revoked" } } });
    expect(await kya(ctx(null), "northwind", sha)).toMatchObject({ body: { passport: { status: "revoked" } } });
    expect((await c.req("GET", "/v1/agents/delegations", { key: t.key })).json).toMatchObject({ delegations: [{ status: "revoked" }] });
  });
  it("a registration under a revoked passport, or of a revoked link, is a 409 and writes nothing", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]);
    await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: cfo.session });
    expect(await register(p, [l])).toMatchObject({ status: 409, json: { code: "revoked" } });
    await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: cfo.session });
    expect(await register(p, [subOf(p, { delegation_id: "sp_buyer000002" })])).toMatchObject({ status: 409, json: { code: "revoked" } });
    expect((await register({ sha256: HEX }, [l])).status).toBe(404);
    expect(await count("agent_delegations")).toBe(1);
  });
});

describe("the verifier page's answer", () => {
  it("a sub-passport's credential: its own agent and limits; pasted with a chain, for another company, site or issuer it is invalid", async () => {
    const p = await issued(), l = subOf(p), sha = subPassportSha256(l.body);
    await register(p, [l]); await c.tenant("othercorp");
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha}`)).json;
    expect(await verify({ document: vc })).toMatchObject({ status: "active", kind: "sub_passport", passport: { agent: { id: "buyer" }, mandate: { per_payment_cents: 20_000 } }, chain: [{ depth: 0 }, { depth: 1, status: "active" }] });
    const swap = (from: string, to: string) => JSON.parse(JSON.stringify(vc).split(from).join(to)) as Json;
    for (const [why, body] of [
      ["chain", { document: vc, chain: [l] }], ["another company", { company: "othercorp", document: vc }], ["another site", { document: swap(c.env.origin, "https://elsewhere.example") }],
      ["other issuer", { document: { ...vc, issuer: { ...(vc.issuer as Json), id: String((vc.issuer as Json).id).replace("northwind", "othercorp") } } }],
      ["no such company", { document: swap("northwind", "nobody-here") }], ["not that company's", { document: swap("northwind", "othercorp") }], ["no status", { document: { ...vc, credentialStatus: undefined } }],
    ] as [string, Json][]) expect((await verify(body)).status, why).toBe("invalid");
    await c.req("POST", `/v1/agents/delegations/${sha}/revoke`, { key: cfo.session });
    expect(await verify({ document: vc })).toMatchObject({ status: "revoked", chain: [{ depth: 0 }, { depth: 1, status: "revoked" }] });
  });
  it("a passport's credential for another company is invalid; past its end it is expired; a passport the company does not hold is not one of its own", async () => {
    const p = await issued({ payees: ["acct_supplier_7"] }), vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json;
    expect(await verify({ company: "othercorp", document: vc })).toMatchObject({ status: "invalid", reason: expect.stringMatching(/another company/) });
    expect(await verify({ company: "northwind", document: vc })).toMatchObject({ status: "active", passport: { mandate: { payees: "1 named" } } });
    const unregistered = await verify({ document: vc, chain: [subOf(p)] });
    expect(unregistered.status).not.toBe("active"); expect(unregistered).toMatchObject({ chain: [{ depth: 0 }, { depth: 1, status: "unregistered" }] });
    c.clock.now = new Date(Date.parse(p.body.mandate.valid_until) + 1);
    expect(await verify({ document: vc })).toMatchObject({ status: "expired" });
    c.clock.now = new Date(Date.parse(p.body.mandate.valid_from) + 60_000);
    await c.env.sql.run("DELETE FROM agent_passports", []);
    expect(await verify({ document: vc })).toMatchObject({ status: "invalid", reason: "this is not one of the company's passports" });
  });
});

describe("agent-to-agent messages", () => {
  const send = async (method: string, data?: unknown) => (await c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 7, method, ...(data ? { params: { message: { role: "user", messageId: "m1", parts: [{ kind: "data", data }] } } } : {}) } })).json as { error?: { code: number }; result?: { parts: { data: Json }[] } };
  it("no task is kept, no stream and no push offered; a supplier's skill is sent elsewhere; each by its own error", async () => {
    for (const [m, n] of [["tasks/get", -32001], ["tasks/cancel", -32001], ["message/stream", -32004], ["tasks/resubscribe", -32004], ["tasks/pushNotificationConfig/set", -32003], ["agent/run", -32601], ["message/send", -32602]] as const) expect((await send(m)).error?.code, m).toBe(n);
    for (const skill of ["invoice_submit", "invoice_status", "approve_payment"]) expect((await send("message/send", { skill })).error?.code, skill).toBe(-32602);
  });
  it("each skill refuses as its route does, as an answer: nothing is approved and nothing reserved", async () => {
    const p = await issued(), of = async (data: Json) => (await send("message/send", { company: "northwind", passport_sha256: HEX, ...data })).result!.parts[0]!.data;
    for (const data of [{ skill: "agent_kya" }, { skill: "agent_ap2_mandate" }, { skill: "agent_receipt", request_sha256: HEX }, { skill: "agent_permission_check", request: {}, signature: {}, action: { scope: "read:invoices" } }]) expect(await of(data), data.skill).toMatchObject({ ok: false, code: "not_found" });
    expect((await send("message/send", { skill: "agent_verify", document: { nope: 1 } })).result!.parts[0]!.data).toMatchObject({ status: "invalid" });
    expect((await send("message/send", { skill: "agent_status_list", company: "northwind" })).result!.parts[0]!.data).toMatchObject({ type: expect.arrayContaining(["BitstringStatusListCredential"]) });
    const s = spend(p.sha256, { amount_cents: 70_000 });
    expect(await of({ skill: "agent_spend_check", ...spendBody(p, s) })).toMatchObject({ ok: false, code: "needs_cfo" });
    expect(await count("agent_spend_nonces")).toBe(0);
  });
});
