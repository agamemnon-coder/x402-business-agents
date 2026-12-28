// Purser Cloud's routes (cloud/src/app.ts), refusals the other cloud tests leave: what the platform's operator may not do
// to a company that is malformed, a visitor's or closed; what only a signed-in owner does; a card action
// while the company's stop is on or cannot be read, or the platform is frozen; a body that does not fit; and one company's change, session,
// document or mail asked for by another. Each with its status and code, and with nothing written where it is refused.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { confirmationRaisesAlarm, confirmationVerdict, isJsonType } from "../cloud/src/app.js";
import { CODE_MANIFEST_PATH } from "../src/codeTransparency/manifest.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { lostChallengeOf } from "../src/notary/revocation.js";
import { ADMIN_TOKEN, addPerson, cloudAssertion, confirmChange, listedSession, signInAssertion, stepUpHeaders, testCloud, twoRecoveryAdmins, type TestCloud, type TestTenant } from "./support/cloud.js";
import { testKyb } from "./support/pilotKyb.js";

type Json = Record<string, unknown>;
let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => { c.close(); });

const admin = (method: string, path: string, body?: unknown) => c.req(method, `/v1/admin/tenants/${path}`, { key: ADMIN_TOKEN, ...(body !== undefined ? { body } : {}) });
const n = async (sql: string, p: (string | number)[] = []) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`, p))!.n;
const close = (id: string) => c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), id]);
const viaProvider = (t: TestTenant, role: "owner" | "cfo" = "owner", userId = t.owner) => listedSession(c, { tenantId: t.id, userId, role, via: "oidc" });

/** A person of the platform with a named key and their own passkey: signed in, and each with a fresh step-up. */
async function platformPerson() {
  const named = await newAdminKey({ id: "ops-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
  c.env.adminKeys = named.entry;
  const pk = softPasskey(), credential_id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), p = { pk, credential_id };
  const b64 = (hex: string) => Buffer.from(hex.slice(2), "hex").toString("base64url");
  const challenge = async (purpose: string) => (await c.req("POST", "/v1/admin/passkey/challenge", { key: named.key, body: { purpose } })).json;
  const signed = (ch: Json) => ({ challenge_id: ch.challenge_id, credential_id, assertion: signInAssertion(p, ch.challenge as string) });
  expect((await c.req("POST", "/v1/admin/passkey", { key: named.key, body: { ...signed(await challenge("register")), x: b64(pk.key.qx), y: b64(pk.key.qy) } })).status).toBe(201);
  const up = await c.req("POST", "/v1/admin/step-up", { key: named.key, body: signed(await challenge("step-up")) });
  const s = await c.req("POST", "/v1/admin/signin", { body: signed((await c.req("POST", "/v1/admin/signin/challenge", {})).json) });
  expect([up.status, s.status]).toEqual([200, 200]);
  return { key: named.key, keyUp: { [ADMIN_STEP_UP_HEADER]: up.json.step_up as string }, session: s.json.session as string, up: { [ADMIN_STEP_UP_HEADER]: s.json.step_up as string } };
}

describe("the platform operator and a company that is not one", () => {
  const TRY = "t_try_0123456789abcdef";
  it("a malformed id, a visitor's test company, one that is not there and one that closed are not found, and nothing is written", async () => {
    const t = await c.tenant("closedco", { bare: true, sandbox: true });
    await close(t.id);
    const kyb = testKyb("closedco test company", c.clock.now);
    const calls: [string, string, unknown?][] = [["POST", "starter-link"], ["POST", "pilot", { invoice_quota: 1 }], ["POST", "kyb", kyb], ["POST", "mail-route"], ["POST", "pilot/window", { days: 1, invoices: 1, reason: "they asked" }]];
    for (const [method, path, body] of calls) for (const id of ["nope", "t_x", TRY, "t_doesnotexist01", ...(path === "starter-link" ? [] : [t.id])]) expect((await admin(method, `${id}/${path}`, body)).status, `${path} ${id}`).toBe(404);
    for (const path of ["kyb", "agreement"]) for (const id of ["nope", "t_doesnotexist01"]) expect((await admin("GET", `${id}/${path}`)).status, path).toBe(path === "kyb" ? 404 : 403);
    expect((await c.req("GET", "/v1/admin/progress/nope", { key: ADMIN_TOKEN })).status).toBe(404);
    expect(await n("company_modes WHERE tenant_id <> ?", [t.id])).toBe(0);
    expect(await n("company_modes WHERE pilot = 1")).toBe(0);
  });
  it("an ordinary company never becomes a sandbox, and its pilot window is not one", async () => {
    const t = await c.tenant("plainco", { bare: true });
    expect(await admin("POST", `${t.id}/pilot`, { sandbox: true })).toMatchObject({ status: 409, json: { code: "not_sandbox" } });
    expect((await admin("POST", `${t.id}/pilot/window`, { days: 1, invoices: 0, reason: "they asked" })).status).toBe(404);
    expect(await n("company_modes")).toBe(0);
  });
  it("a limit raised, a pilot ended or a window made longer needs a reason; lowering a limit does not", async () => {
    const t = await c.tenant("pilotco", { bare: true, pilot: true });
    const mode = () => c.env.sql.first("SELECT * FROM company_modes WHERE tenant_id = ?", [t.id]);
    const was = await mode();
    for (const [path, body] of [["pilot", { invoice_max_eur: 1_000_000 }], ["pilot", { invoice_quota: null }], ["pilot", { pilot: false }], ["pilot/window", { days: 5, invoices: 0 }]] as const) expect(await admin("POST", `${t.id}/${path}`, body), JSON.stringify(body)).toMatchObject({ status: 400, json: { code: "reason_required" } });
    expect(await mode()).toEqual(was);
    for (const body of [{ invoice_max_eur: 1.5 }, { invoice_max_eur: -1 }, { sandbox: false }]) expect((await admin("POST", `${t.id}/pilot`, body)).status, JSON.stringify(body)).toBe(400);
    const low = await admin("POST", `${t.id}/pilot`, { invoice_max_eur: 1, invoice_quota: 1 });
    expect(low.json).toMatchObject({ mode: { sandbox: true, pilot: true, invoice_quota: 1, caps: { invoice_max_cents: 100 } } });
    expect((await admin("POST", `${t.id}/pilot`, { pilot: false, reason: "the pilot ended" })).json).toMatchObject({ mode: { sandbox: true, pilot: false } });
  });
  it("a pilot company is not made without its business identity check", async () => {
    expect(await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "nokyb", name: "No Check", owner: { display_name: "Owner" }, pilot: true } })).toMatchObject({ status: 409, json: { code: "pilot_kyb" } });
    expect((await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "purged", name: "[purged]", owner: { display_name: "Owner" } } })).status).toBe(400);
    expect(await n("tenants WHERE slug IN ('nokyb', 'purged')")).toBe(0);
  });
  it("an agreement is recorded by a person of the platform, signed in with their own passkey: never by a key, whoever holds it", async () => {
    const t = await c.tenant("agreeco", { bare: true, pilot: true, agreement: false });
    const body = { version: "0.4", language: "en", signed_on: "2026-11-08", signatory_name: "Test Signatory", signatory_role: "Director", leak_contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" }, confirmed: true };
    const p = await platformPerson();
    expect(await c.req("POST", `/v1/admin/tenants/${t.id}/agreement`, { key: ADMIN_TOKEN, body })).toMatchObject({ status: 401 });
    // The named key, even with its own fresh step-up, is still a key.
    expect(await c.req("POST", `/v1/admin/tenants/${t.id}/agreement`, { key: p.key, headers: p.keyUp, body })).toMatchObject({ status: 403, json: { code: "agreement_person" } });
    const record = (id: string) => c.req("POST", `/v1/admin/tenants/${id}/agreement`, { key: p.session, headers: p.up, body });
    for (const id of ["nope", TRY, "t_doesnotexist01"]) expect((await record(id)).status, id).toBe(404);
    expect(await n("pilot_agreement")).toBe(0);
    const ok = await record(t.id);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(await n("pilot_agreement WHERE tenant_id = ?", [t.id])).toBe(1);
    // Every owner hears of it, without the signer's name.
    expect(JSON.stringify(await c.env.sql.all("SELECT kind, detail_json FROM security_events WHERE tenant_id = ?", [t.id]))).not.toContain("Test Signatory");
  });
  it("a legal hold: only on a company that is there, with a reason; a release of none is not found", async () => {
    const t = await c.tenant("holdco", { bare: true });
    for (const id of ["nope", "t_doesnotexist01"]) expect((await admin("POST", `${id}/legal-hold`, { reason: "a court order" })).status).toBe(404);
    expect((await admin("POST", `${t.id}/legal-hold`, { reason: "  a " })).status).toBe(400);
    expect((await admin("DELETE", `${t.id}/legal-hold`)).status).toBe(404);
    expect((await admin("POST", `${t.id}/legal-hold`, { reason: "a court order" })).status).toBe(201);
    expect((await c.req("GET", "/v1/admin/legal-holds", { key: ADMIN_TOKEN })).json).toMatchObject({ items: [{ tenant: t.id, reason: "a court order" }] });
    expect((await admin("DELETE", `${t.id}/legal-hold`)).json).toEqual({ tenant: t.id, released: true });
    expect(await n("legal_holds")).toBe(0);
  });
  it("a cloud that takes no mail makes no address, and one that reaches nothing outside says so", async () => {
    const t = await c.tenant("mailco", { bare: true });
    expect((await admin("POST", `${t.id}/mail-route`)).status).toBe(409);
    expect(await c.req("GET", "/v1/admin/tls-probe", { key: ADMIN_TOKEN })).toMatchObject({ status: 502, json: { code: "upstream" } });
  });
  it("a company's own key is no operator's key", async () => {
    const t = await c.tenant("notadmin");
    for (const key of [t.key, t.session]) for (const [method, path] of [["GET", "/v1/admin/companies"], ["GET", "/v1/admin/feedback"], ["POST", `/v1/admin/tenants/${t.id}/legal-hold`], ["POST", "/v1/admin/freeze"]] as const) expect([401, 403], path).toContain((await c.req(method, path, { key, ...(method === "POST" ? { body: { reason: "abc", on: true } } : {}) })).status);
    expect(await n("legal_holds")).toBe(0);
  });
});

describe("what only a signed-in owner does", () => {
  const ROUTES: [string, unknown][] = [
    ["/v1/security/customer-key", { mode: "byok", provider: "aws-kms", key: "x" }], ["/v1/security/device-attest-keys", { device: "laptop-a", name: "Laptop" }], ["/v1/security/ip-allowlist", { cidrs: ["192.0.2.0/24"] }],
    ["/v1/security/passkey-aaguids", { aaguids: [] }], ["/v1/offboarding", { confirm: "ownersco", export_id: "x" }], ["/v1/alerts/pending/alert.x/confirm", {}], ["/v1/changes/x/challenge", {}], ["/v1/changes/x/confirm", { challenge_id: "a", credential_id: "b", assertion: { authenticatorData: "a", clientDataJSON: "b", signature: "c" } }],
  ];
  it("an API key with every scope, the CFO, and an owner signed in with another provider's account are refused, and nothing changes", async () => {
    const t = await c.tenant("ownersco"), cfo = await addPerson(c, "ownersco", t.session, "cfo"), oidc = await viaProvider(t);
    const keys = await n("api_keys");
    for (const [path, body] of ROUTES) for (const [who, key] of [["key", t.key], ["cfo", cfo.session], ["provider", oidc]] as const) expect((await c.req("POST", path, { key, body })).status, `${path} ${who}`).toBe(403);
    expect(await n("api_keys")).toBe(keys);
    expect((await c.req("GET", "/v1/security/ip-allowlist", { key: t.key })).json).toMatchObject({ cidrs: [], enforced: false });
    expect((await c.req("GET", "/v1/keys", { key: t.key })).status).toBe(200);
  });
  it("a lost laptop is reported by a person: a key is refused on both steps, and a report that does not match its company is too", async () => {
    const t = await c.tenant("laptopco");
    const report = { schema: "purser/device-lost/v1", company: "t_doesnotexist01", device: "laptop-a", reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: [] }, wipe: false };
    for (const path of ["/v1/security/devices/lost/challenge", "/v1/security/devices/lost"]) expect((await c.req("POST", path, { key: t.key, body: { report } })).status, path).toBe(403);
    expect((await c.req("POST", "/v1/security/devices/lost/challenge", { key: t.session, body: { report } })).status).toBeGreaterThanOrEqual(400);
    expect((await c.req("GET", "/v1/security/devices/revocations", { key: t.key })).json).toEqual({ revocations: [] });
  });
  it("a provider's read-only session links no other account and raises no right by itself", async () => {
    const t = await c.tenant("linkco"), oidc = await viaProvider(t);
    const me = await c.req("GET", "/v1/me", { key: oidc });
    expect(me.json).toMatchObject({ signed_in_with: "oidc", has_passkey: true, scopes: ["read"] });
    expect((await c.req("POST", "/v1/keys", { key: oidc, body: { name: "x", scopes: ["read"] } })).status).toBe(403);
    expect((await c.req("POST", "/v1/company", { key: oidc, body: { name: "Taken Over" } })).status).toBe(403);
    expect((await c.req("GET", "/v1/me", { key: t.key })).json).toMatchObject({ tenant: { name: "linkco test company" } });
  });
});

describe("what belongs to a person, not to a key", () => {
  it("a key has no sessions, no language, no data and no name of its own", async () => {
    const t = await c.tenant("personco");
    for (const [method, path, status, body] of [["GET", "/v1/sessions", 403], ["DELETE", "/v1/sessions/x", 403], ["POST", "/v1/auth/logout", 400, {}], ["POST", "/v1/me/language", 400, { language: "en" }], ["GET", "/v1/me/data", 403], ["POST", "/v1/me/name", 403, { display_name: "X" }]] as const) expect((await c.req(method, path, { key: t.key, ...(body ? { body } : {}) })).status, path).toBe(status);
    expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(200);
  });
  it("a session ended is refused from then on; another person's, or another company's, is not found and goes on", async () => {
    const t = await c.tenant("sessco"), other = await c.tenant("sessother");
    const mine = (await c.req("GET", "/v1/sessions", { key: t.session })).json.items as { id: string }[];
    expect(mine.length).toBeGreaterThan(0);
    expect((await c.req("DELETE", `/v1/sessions/${mine[0]!.id}`, { key: other.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(200);
    expect((await c.req("DELETE", `/v1/sessions/${mine[0]!.id}`, { key: t.session })).status).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(401);
  });
  it("a person's language is their own; the company's is the rest's; a company may not take the name of one whose data is gone", async () => {
    const t = await c.tenant("langco");
    expect((await c.req("POST", "/v1/company", { key: t.key, body: { language: "en" } })).json).toMatchObject({ language: "en" });
    expect((await c.req("POST", "/v1/me/language", { key: t.session, body: { language: "nl" } })).json).toEqual({ language: "nl" });
    expect((await c.req("GET", "/v1/me", { key: t.session })).json).toMatchObject({ tenant: { language: "en" }, user: { language: "nl" } });
    for (const body of [{ name: "[purged]" }, {}, { language: "de" }]) expect((await c.req("POST", "/v1/company", { key: t.key, body })).status, JSON.stringify(body)).toBe(400);
  });
});

describe("notes to the platform", () => {
  it("at most twenty a day from one person; a colleague and the next day have their own; a company reads its own only", async () => {
    const t = await c.tenant("noteco"), other = await c.tenant("noteother");
    for (let i = 0; i < 20; i++) await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, ?, ?, 'x', ?)", [t.id, `fb_${i}`, t.owner, c.clock.now.toISOString()]);
    const say = (key: string, body: Json = { text: "The page is slow" }) => c.req("POST", "/v1/feedback", { key, body });
    expect((await say(t.session)).status).toBe(429);
    expect(await n("pilot_feedback")).toBe(20);
    expect((await say(t.key)).status).toBe(201);
    expect((await say(other.session)).status).toBe(201);
    expect((await c.req("GET", "/v1/feedback", { key: other.key })).json.items).toHaveLength(1);
    expect((await say(t.key, { text: "x", page: "https://elsewhere.example" })).status).toBe(400);
  });
});

describe("a card action against the company's stop and the platform's freeze", () => {
  const ask = (t: TestTenant, kind: string) => c.req("POST", "/v1/cards/actions", { key: t.session, body: { kind, agent: "sourcing" } });
  const synced = (t: TestTenant, seq: number, payload: string) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'cfo', 'policy.changed', 'freeze', ?, 'x', ?)", [t.id, seq, c.clock.now.toISOString(), payload, `r${seq}`]);
  it("the engine's stop, a person's stop and an alarm pause each refuse what can spend; an engine that does not answer refuses too", async () => {
    const t = await c.tenant("cardco");
    let status: () => Promise<Json> = async () => ({});
    c.env.engine = (id) => { expect(id).toBe(t.id); return { status } as unknown as EngineApi; };
    for (const [st, words] of [[{ emergency_stop: { on: true } }, /emergency stop is on/], [{ person_stop: { id: "S-1", by: "Olga Owner" } }, /a person of the company stopped every payment/], [{ alarm_pause: {} }, /./]] as const) {
      status = async () => st;
      for (const kind of ["issue", "unfreeze", "limits", "test"]) { const r = await ask(t, kind); expect(r.status, kind).toBe(409); expect(r.json.error).toMatch(words); expect(JSON.stringify(r.json)).not.toContain("Olga"); }
    }
    status = async () => { throw new Error("the engine is away"); };
    expect((await ask(t, "issue")).json.error).toMatch(/could not be read/);
    // Nothing was asked for: not even the table such an action is kept in was made.
    expect(await n("sqlite_master WHERE name = 'card_actions'")).toBe(0);
  });
  it("without an engine, the runner's synced log: on refuses, and so does an off nobody signed, a row that says neither and one that does not read", async () => {
    const t = await c.tenant("runnerco");
    await synced(t, 1, JSON.stringify({ to: "on" }));
    expect((await ask(t, "issue")).json.error).toMatch(/emergency stop is on/);
    for (const [i, bad] of ["{not json", JSON.stringify({ to: "maybe" }), JSON.stringify({})].entries()) { await synced(t, 2 + i, bad); expect((await ask(t, "issue")).json.error, bad).toMatch(/could not be read/); }
    await synced(t, 9, JSON.stringify({ to: "off" }));
    // Nobody signed this "off": it lifts nothing (test/agent-cards.test.ts has the signed one).
    expect((await ask(t, "issue")).json.error).toMatch(/stands on no signed change/);
  });
  it("while the platform is frozen no card is asked for that could spend; stopping a card still goes through the freeze", async () => {
    const t = await c.tenant("frozenco"), p = await platformPerson();
    expect((await c.req("POST", "/v1/admin/freeze", { key: p.session, headers: p.up, body: { on: true, reason: "incident drill" } })).status).toBe(200);
    for (const kind of ["issue", "unfreeze", "limits", "test"]) expect((await ask(t, kind)).status, kind).toBe(503);
    expect((await ask(t, "freeze")).status).not.toBe(503);
  });
  it("a card action asked for before the freeze is not run when it is signed during it: nothing is sent", async () => {
    const t = await c.tenant("signedco"), p = await platformPerson(), sent: unknown[] = [];
    c.env.awxCards = { ask: async (a: unknown) => { sent.push(a); return { ok: true, state: "ready", cards: [] }; } } as unknown as NonNullable<typeof c.env.awxCards>;
    await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', ?)", [c.clock.now.toISOString()]);
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 1, ?, 'sourcing', 'card.issued', 'sourcing', ?, 'x', 'r1')", [t.id, c.clock.now.toISOString(), JSON.stringify({ agent: "sourcing", last4: "0000", limits: "30.00 / 100.00", currency: "EUR", nickname: "sourcing agent: software" })]);
    const a = await ask(t, "issue");
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    const action = a.json.action as { id: string; challenge: string };
    expect((await c.req("POST", "/v1/admin/freeze", { key: p.session, headers: p.up, body: { on: true, reason: "incident drill" } })).status).toBe(200);
    const before = sent.length;
    expect((await c.req("POST", `/v1/cards/actions/${action.id}/sign`, { key: t.session, body: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, action.challenge) } })).status).toBe(503);
    expect(sent.length).toBe(before);
  });
  it("a card action that is not the company's is not found, before what is sent with it is read", async () => {
    const t = await c.tenant("signco");
    expect(await c.req("POST", "/v1/cards/actions/ca_nobody/sign", { key: t.session, body: { nonsense: 1 } })).toMatchObject({ status: 404 });
  });
});

describe("a change a key proposed", () => {
  it("refused by an owner, or withdrawn by the key that proposed it: not by another key, the CFO or another company; it then never runs", async () => {
    const t = await c.tenant("changeco"), other = await c.tenant("changeother"), cfo = await addPerson(c, "changeco", t.session, "cfo");
    const second = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "second", scopes: ["read", "admin"] } })).json.api_key as string;
    const propose = async () => { const r = await c.req("POST", "/v1/keys", { key: t.key, body: { name: "a new key", scopes: ["read"] } }); expect(r.status, JSON.stringify(r.json)).toBe(202); return (r.json.change as { id: string }).id; };
    const before = await n("api_keys");
    const id = await propose(), reject = (key: string, x = id) => c.req("POST", `/v1/changes/${x}/reject`, { key, body: {} });
    expect((await reject(other.session)).status).toBe(404);
    expect((await reject(second)).status).toBe(403); expect((await reject(cfo.session)).status).toBe(403);
    expect((await reject(t.key)).status).toBe(200);
    expect((await reject(t.session)).status).toBeGreaterThanOrEqual(400);
    const again = await propose();
    expect((await reject(t.session, again)).status).toBe(200);
    expect((await c.req("POST", `/v1/changes/${again}/challenge`, { key: t.session, body: {} })).status).toBeGreaterThanOrEqual(400);
    expect(await n("api_keys")).toBe(before);
  });
});

describe("a change confirmed, and one that cannot run any more", () => {
  it("an erasure a key proposed runs once the owner confirms it; under a legal hold it is refused and the person stays", async () => {
    const t = await c.tenant("eraseco"), gone = await addPerson(c, "eraseco", t.session, "viewer");
    const propose = () => c.req("POST", `/v1/users/${gone.id}/erase`, { key: t.key });
    const erased = async () => (await c.env.sql.first<{ erased_at: string | null }>("SELECT erased_at FROM users WHERE id = ?", [gone.id]))!.erased_at;
    const held = await propose();
    expect((await admin("POST", `${t.id}/legal-hold`, { reason: "a court order" })).status).toBe(201);
    expect((await confirmChange(c, t, held)).status).toBe(409);
    expect(await erased()).toBeNull();
    // It was used: the same change does not run later, when the hold is gone.
    expect((await admin("DELETE", `${t.id}/legal-hold`)).status).toBe(200);
    expect((await confirmChange(c, t, held)).status).toBeGreaterThanOrEqual(400);
    expect(await erased()).toBeNull();
    expect((await confirmChange(c, t, await propose())).status).toBe(200);
    expect(await erased()).toEqual(expect.any(String));
    expect((await propose()).status).toBe(404);
  });
  it("a key revoked takes the keys it made with it, and a second revoke keeps the first one's time", async () => {
    const t = await c.tenant("revokeco");
    const made = await c.req("POST", "/v1/keys", { key: t.session, body: { name: "made", scopes: ["read", "admin"] } });
    const id = made.json.id as string, at = async () => (await c.env.sql.first<{ revoked_at: string }>("SELECT revoked_at FROM api_keys WHERE id = ?", [id]))!.revoked_at;
    expect((await c.req("DELETE", `/v1/keys/${id}`, { key: t.session })).status).toBe(200);
    const first = await at();
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    expect((await c.req("DELETE", `/v1/keys/${id}`, { key: t.session })).status).toBe(200);
    expect(await at()).toBe(first);
    expect((await c.req("GET", "/v1/me", { key: made.json.api_key as string })).status).toBe(401);
  });
  it("an owner's recovery is refused when, before the second admin approves, that person is no owner any more; no key is made", async () => {
    const t = await c.tenant("recoverco"), two = await twoRecoveryAdmins(c);
    const asked = await c.req("POST", `/v1/admin/tenants/${t.id}/recovery`, { key: two.first, body: { owner_id: t.owner, check: "video_call" } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(202);
    await c.env.sql.run("UPDATE users SET role = 'viewer' WHERE id = ?", [t.owner]);
    const keys = await n("api_keys"), approve = (id: string) => c.req("POST", `/v1/admin/tenants/${id}/recovery/${asked.json.request_id as string}/approve`, { key: two.second });
    expect((await approve(t.id)).status).toBe(409);
    for (const id of ["nope", "t_doesnotexist01"]) expect((await approve(id)).status).toBe(404);
    expect(await n("api_keys")).toBe(keys);
  });
  it("a lost laptop's keys are revoked for its own company only, also where no engine runs", async () => {
    const t = await c.tenant("lostco"), other = await c.tenant("lostother");
    const report = { schema: "purser/device-lost/v1", company: t.id, device: "laptop-a", reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: [] }, wipe: false };
    const ch = await c.req("POST", "/v1/security/devices/lost/challenge", { key: t.session, body: { report } });
    const r = await c.req("POST", "/v1/security/devices/lost", { key: t.session, body: { challenge_id: ch.json.challenge_id, report, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string)) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ engine: "no engine", revocations: [{ key_id: "ab".repeat(8), kind: "notary" }] });
    expect(JSON.stringify((await c.req("GET", "/v1/security/devices/revocations", { key: t.key })).json)).toContain("laptop-a");
    expect((await c.req("GET", "/v1/security/devices/revocations", { key: other.key })).json).toEqual({ revocations: [] });
  });
});

describe("a company's mail address", () => {
  it("is made once and then left alone; when the mail service refuses, that is said, the token is not, and the company is made anyway", async () => {
    const t = await c.tenant("postco", { bare: true }), token = "not-a-real-token", rules: Json[] = [];
    let up = true;
    c.env.mailDomain = "in.example.com";
    c.env.mailRoute = { token, zoneId: "ab".repeat(16), domain: "in.example.com", worker: "purser-cloud" };
    c.env.outbound = async (_url, init) => {
      if (!up) return new Response(JSON.stringify({ success: false }), { status: 403 });
      if (init.method === "POST") { rules.push(JSON.parse(String(init.body)) as Json); return new Response(JSON.stringify({ success: true, result: {} })); }
      return new Response(JSON.stringify({ success: true, result: rules }));
    };
    const route = () => admin("POST", `${t.id}/mail-route`);
    expect((await route()).json).toEqual({ mail: { address: "postco@in.example.com", routed: true, created: true } });
    expect((await route()).json).toMatchObject({ mail: { routed: true, created: false } });
    expect(rules).toHaveLength(1);
    up = false;
    const no = await route();
    expect(no.json).toMatchObject({ mail: { routed: false } }); expect(JSON.stringify(no.json)).not.toContain(token);
    const made = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "nomail", name: "No Mail", owner: { display_name: "Owner" } } });
    expect(made.status).toBe(201); expect(made.json).toMatchObject({ mail: { routed: false } }); expect(JSON.stringify(made.json)).not.toContain(token);
  });
});

describe("what is read, and what is sent", () => {
  it("an e-mail is marked once, by its own company; a document, an invoice or a view that is not there is not found", async () => {
    const t = await c.tenant("docco"), other = await c.tenant("docother"), at = c.clock.now.toISOString();
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, 'm1', 'k', 'x', 1, ?, 'queued')", [t.id, at]);
    const done = (key: string, status: string) => c.req("POST", "/v1/mail/m1/done", { key, body: { status } });
    expect((await done(other.key, "refused")).status).toBe(404);
    expect((await done(t.key, "done")).status).toBe(200);
    // The same answer again is fine; another one is a conflict, and the first stays.
    expect((await done(t.key, "done")).status).toBe(200);
    expect(await done(t.key, "refused")).toMatchObject({ status: 409, json: { error: "this e-mail is already done" } });
    for (const path of [`/v1/documents/${"ab".repeat(32)}`, "/v1/invoices/AP-0001/document", "/v1/invoices/AP-0001", "/v1/airwallex-live/secrets"]) expect((await c.req("GET", path, { key: t.key })).status, path).toBe(404);
  });
  it("the checkpoint keys are the caller's own, each named by its algorithm; none is said when there is none", async () => {
    const t = await c.tenant("ckptco"), other = await c.tenant("ckptother");
    expect((await c.req("GET", "/v1/audit/checkpoint-keys", { key: t.key })).json).toMatchObject({ keys: [], current: null, latest_n: null });
    for (const [i, len] of [43, 2603, 3456].entries()) await c.env.sql.run("INSERT INTO engine_checkpoint_keys (tenant_id, key_id, public_key, first_seen) VALUES (?, ?, ?, ?)", [t.id, `k${i}`, "A".repeat(len), `2026-11-0${i + 1}`]);
    expect((await c.req("GET", "/v1/audit/checkpoint-keys", { key: t.key })).json).toMatchObject({ algorithm: "Ed25519 + ML-DSA-87", keys: [{ algorithm: "Ed25519" }, { algorithm: "ML-DSA-65" }, { algorithm: "ML-DSA-87" }] });
    expect((await c.req("GET", "/v1/audit/checkpoint-keys", { key: other.key })).json.keys).toEqual([]);
  });
  it("cash and currency of a sandbox company come from its engine; an ordinary company's do not", async () => {
    const t = await c.tenant("cashco", { sandbox: true }), plain = await c.tenant("cashplain");
    const asked: string[] = [];
    c.env.engine = (id) => { asked.push(id); return { status: async () => ({ balances: [{ currency: "EUR", amount: "100.00", available: "100.00" }] }), invoices: async () => [] } as unknown as EngineApi; };
    expect((await c.req("GET", "/v1/treasury", { key: plain.key })).json.treasury).toBeNull();
    expect(asked).toEqual([]);
    expect((await c.req("GET", "/v1/treasury", { key: t.key })).status).toBe(200);
    expect(new Set(asked)).toEqual(new Set([t.id]));
  });
  it("a body that is not JSON, says it is not, does not fit or is too large when read is refused and writes nothing", async () => {
    const t = await c.tenant("bodyco");
    const send = (body: string, type = "application/json") => c.fetch("https://cloud.test/v1/company", { method: "POST", headers: { authorization: `Bearer ${t.key}`, origin: "https://cloud.test", "content-type": type }, body });
    expect((await send("{not json")).status).toBe(400);
    for (const type of ["text/plain", "text/json", "application/jsonp"]) expect((await send(JSON.stringify({ name: "Other" }), type)).status, type).toBe(415);
    expect((await send(JSON.stringify({ name: "Other", extra: 1 }))).status).toBe(400);
    // No content-length says how much is coming: the bytes are counted as they are read.
    expect((await send(JSON.stringify({ name: "x".repeat(1_100_000) }))).status).toBe(400);
    expect((await c.req("GET", "/v1/me", { key: t.key })).json).toMatchObject({ tenant: { name: "bodyco test company" } });
    expect([isJsonType("Application/JSON; charset=utf-8"), isJsonType(null), isJsonType("application/json-patch")]).toEqual([true, false, false]);
  });
  it("an address that is not valid percent-encoding is a 400, not an internal error; no code manifest is a 404", async () => {
    const t = await c.tenant("urico");
    expect((await c.req("GET", "/v1/invoices/%E0%A4%A", { key: t.key })).status).toBe(400);
    for (const method of ["GET", "HEAD"]) expect((await c.fetch(`https://cloud.test${CODE_MANIFEST_PATH}`, { method })).status).toBe(404);
  });
  it("the public list of tools is held to a number a minute per network, before any sign-in", async () => {
    const list = (ip: string) => c.fetch("https://cloud.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "cf-connecting-ip": ip }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    const seen: number[] = [];
    for (let i = 0; i < 61; i++) seen.push((await list("192.0.2.1")).status);
    expect(seen.slice(0, 60).every((x) => x === 200)).toBe(true); expect(seen[60]).toBe(429);
    expect((await list("192.0.2.2")).status).toBe(200);
  });
  it("the security centre asks an owner who came in by a provider for the passkey, and is closed to a key", async () => {
    const t = await c.tenant("centreco");
    const oidc = await c.req("GET", "/v1/security/signals", { key: await viaProvider(t) });
    expect(oidc.status).toBe(403); expect(oidc.json.code).toBe("passkey_required");
    expect((await c.req("GET", "/v1/security/signals", { key: t.key })).status).toBe(403);
    expect((await c.req("GET", "/v1/connect/nobody/token", { key: t.key })).status).toBe(404);
  });
  it("events: a limit that is no number is the default, and a time that is none is refused", async () => {
    const t = await c.tenant("eventco");
    expect((await c.req("GET", "/v1/security/events?limit=x", { key: t.session })).status).toBe(200);
    expect((await c.req("GET", "/v1/security/events?before=yesterday", { key: t.session })).status).toBe(400);
    for (const h of ["0", "x", "9999"]) expect((await c.req("GET", `/v1/security/signals?hours=${h}`, { key: t.session })).status, h).toBe(400);
    expect((await c.req("GET", "/v1/records/digests/2026-13", { key: t.session })).status).toBe(400);
    expect((await c.req("GET", "/v1/records/digests/2026-01", { key: t.session })).status).toBe(404);
  });
});

describe("an access review and its passkey", () => {
  it("another fingerprint than the list's gets no challenge, and a made-up answer signs nothing off", async () => {
    const t = await c.tenant("reviewco"), head = await stepUpHeaders(c, t.session, t.ownerPasskey);
    const no = await c.req("POST", "/v1/access-review/challenge", { key: t.session, headers: head, body: { fingerprint: "ab".repeat(32) } });
    expect(no.status).toBeGreaterThanOrEqual(400); expect(no.json.code).toEqual(expect.any(String));
    const made = await c.req("POST", "/v1/access-review/sign-off", { key: t.session, headers: head, body: { challenge_id: "x", credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, signInChallengeFor("x")) } });
    expect(made.status).toBeGreaterThanOrEqual(400); expect(made.status).toBeLessThan(500);
    expect((await c.req("GET", "/v1/access-review", { key: t.session, headers: head })).json).toMatchObject({ last_sign_off: null });
  });
});

describe("whether a confirmation reached anyone", () => {
  const d = (...s: string[]) => s.map((status) => ({ status })) as unknown as Parameters<typeof confirmationVerdict>[0];
  it("delivered only when one was sent; a missing provider is a failure; an error is said", () => {
    expect(confirmationVerdict(d("sent", "failed", "no_provider", "capped"))).toEqual({ delivered: true, sent: 1, failed: 2, capped: 1, reason: "1 sent, 2 failed, 1 capped" });
    expect(confirmationVerdict(d("failed"))).toMatchObject({ delivered: false });
    expect(confirmationVerdict([])).toMatchObject({ delivered: false, sent: 0 });
    expect(confirmationVerdict([], "the database is away")).toMatchObject({ delivered: false, reason: expect.stringMatching(/the database is away/) });
  });
  it("one that reached nobody is an alarm on every company, except a visitor's that has nobody to tell", () => {
    const none = { sent: 0, failed: 0, capped: 0 }, visitor = "t_try_0123456789abcdef";
    expect(confirmationRaisesAlarm("t_company0001", none, null)).toBe(true);
    expect(confirmationRaisesAlarm(visitor, none, null)).toBe(false);
    for (const [v, e] of [[{ ...none, failed: 1 }, null], [{ ...none, capped: 1 }, null], [none, "away"]] as const) expect(confirmationRaisesAlarm(visitor, v, e)).toBe(true);
  });
});
