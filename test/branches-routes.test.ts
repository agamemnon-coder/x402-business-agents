// The engine's routes (cloud/src/engine/routes.ts), refusal by refusal: who may not ask (a key, a sign-in with another
// provider's account, a role that is not an owner's, no fresh passkey), what is refused before the engine is asked, and
// what the engine's own "no" becomes: a status, a code, and nobody told of something that did not happen. The engine is
// a stand-in that writes down every call, so "the engine was not asked" is checked, not assumed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import { ensureSchema } from "../cloud/src/app.js";
import { AuthError, type Caller } from "../cloud/src/auth.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { engineRoutes, type EngineCtx } from "../cloud/src/engine/routes.js";
import { sqliteSql } from "../cloud/src/node.js";
import { setCompanyMode } from "../cloud/src/pilot.js";
import { BadRequest } from "../cloud/src/read.js";
import { STEP_UP_HEADER, StepUpRequired, stepUpToken } from "../cloud/src/stepUp.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { aDayOn, addPerson, boundProof, stepUpHeaders, testCloud, type TestCloud } from "./support/cloud.js";

type Json = Record<string, unknown>;
const TENANT = "t_routebranch1", NOW = new Date("2026-11-20T10:00:00Z"), ISO = NOW.toISOString();
const SECRET = "test-only-session-secret-0123456789abcdef", BEARER = "test-only-session-token";
let sql: ReturnType<typeof sqliteSql>;

/** An engine that answers what a case says and writes down each call; any other call fails the case. */
function engineOf(answers: Record<string, unknown>) {
  const calls: { name: string; args: unknown[] }[] = [];
  const api = new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => {
    calls.push({ name, args });
    if (!(name in answers)) return Promise.reject(new Error(`the engine was asked ${name}`));
    const a = answers[name];
    return typeof a === "function" ? Promise.resolve((a as (...x: unknown[]) => unknown)(...args)) : Promise.resolve(a);
  } }) as EngineApi;
  return { api, calls, names: () => calls.map((c) => c.name) };
}

const owner = (o: Partial<Caller> = {}): Caller => ({ tenantId: TENANT, kind: "session", principal: "u_owner", user: "u_owner", role: "owner", scopes: new Set(["read", "admin", "approve", "propose", "ap"]) as Caller["scopes"], ...o });
const apiKey = (): Caller => ({ tenantId: TENANT, kind: "key", principal: "k_1", user: null, scopes: new Set(["read", "admin", "approve", "propose", "ap"]) as Caller["scopes"] });
const viaProvider = owner({ via: "oidc" });

interface Kit { hold?: () => Promise<{ reason: string } | null>; frozen?: boolean; told?: "yes" | "no" | "throws" | "absent"; guard?: { status: number; code: string; error: string }; text?: string }
interface Call { method?: "GET" | "POST"; path: string; id?: string; query?: string; body?: unknown; caller?: Caller; engine?: ReturnType<typeof engineOf>; kit?: Kit; fresh?: boolean; noSql?: boolean }
async function run(o: Call): Promise<{ status: number; json: Json; told: [string, Json][]; asked: string[]; res: Response }> {
  const told: [string, Json][] = [], k = o.kit ?? {}, engine = o.engine ?? engineOf({});
  const kit = {
    json: (status: number, body: unknown) => new Response(JSON.stringify(body), { status }),
    err: (status: number, error: string) => new Response(JSON.stringify({ error }), { status }),
    body: async <T>(c: EngineCtx, schema: z.ZodType<T>) => schema.parse(await c.req.json()),
    optionalBody: async <T>(c: EngineCtx, schema: z.ZodType<T>) => { const t = await c.req.text(); return t ? schema.parse(JSON.parse(t)) : null; },
    legalHold: k.hold ?? (async () => null),
    frozen: async () => k.frozen ?? false,
    tellOwners: async (_c: EngineCtx, kind: string, detail: Json) => { told.push([kind, detail]); },
    ...(k.guard ? { guard: async () => k.guard! } : {}),
    ...(k.text !== undefined ? { text: async () => k.text! } : {}),
    ...(k.told && k.told !== "absent" ? { toldOwners: async (_c: EngineCtx, kind: string, detail: Json) => { if (k.told === "throws") throw new Error("mail is down"); told.push([kind, detail]); return k.told === "yes"; } } : {}),
  };
  const method = o.method ?? "POST";
  const route = engineRoutes<EngineCtx>(kit as never).find((r) => r.method === method && r.path === o.path);
  if (!route) throw new Error(`no route ${method} ${o.path}`);
  const caller = o.caller ?? owner();
  const headers: Record<string, string> = { authorization: `Bearer ${BEARER}`, ...(o.body !== undefined ? { "content-type": "application/json" } : {}) };
  if (o.fresh) headers[STEP_UP_HEADER] = (await stepUpToken(SECRET, BEARER, caller, NOW)).token;
  const url = new URL(`https://cloud.test${o.path}${o.query ?? ""}`);
  const res = await route.run({
    env: { rpId: "cloud.test", origin: "https://cloud.test", sessionSecret: SECRET, engine: () => engine.api, ...(o.noSql ? {} : { sql }) },
    req: new Request(url, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) }), url, params: o.id === undefined ? [] : [o.id], caller, db: new TenantDb(sql, TENANT), now: NOW,
  });
  const text = await res.clone().text();
  let json: Json = {};
  try { json = JSON.parse(text) as Json; } catch { /* a file */ }
  return { status: res.status, json, told, asked: engine.names(), res };
}

beforeEach(async () => {
  sql = sqliteSql(":memory:");
  await ensureSchema(sql);
  await sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, 'routebranch', 'X', ?, 'en')", [TENANT, ISO]);
  await sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_owner', 'Olga Owner', 'owner', ?)", [TENANT, ISO]);
});
afterEach(() => { sql.close(); });

/** A refusal thrown for the router (a 403), and nothing asked of the engine. */
async function refused(o: Call, kind: typeof AuthError | typeof StepUpRequired | typeof BadRequest, words?: RegExp): Promise<void> {
  const engine = engineOf({});
  const e = await run({ ...o, engine }).then((r) => { throw new Error(`answered ${r.status}`); }, (x: unknown) => x as Error);
  expect(e, `${o.path}: ${e.message}`).toBeInstanceOf(kind);
  if (words) expect(e.message).toMatch(words);
  expect(engine.names(), o.path).toEqual([]);
}

describe("who may not ask", () => {
  const POLICY = { key_id: "ab".repeat(8), policy: {} }, R = `r${"A".repeat(22)}`;
  const PEOPLE: [string, unknown, string | undefined][] = [
    ["/v1/engine/supplier-contacts", { vendor: "Molen Papier", kind: "phone", value: "+31 20 000 0000", source: "contract" }, undefined],
    ["/v1/engine/supplier-contacts/{id}/erase", {}, "K-0001"],
    ["/v1/engine/callbacks/accounts/{id}/phone", { value: "+31 20 000 0000", where: "an old contract" }, "C-0001"],
    ["/v1/engine/notary/devices", POLICY, undefined],
    ["/v1/engine/notary/devices/reenrolments", POLICY, undefined],
    ["/v1/engine/notary/devices/reenrolments/{id}/confirm", {}, R],
    ["/v1/engine/notary/devices/reenrolments/{id}/cancel", {}, R],
    ["/v1/payments/{id}/evidence/reveal", {}, "P-0001"],
  ];
  it("a key, and a sign-in with another provider's account, get a refusal even with a fresh passkey; an owner without one is asked for it", async () => {
    for (const [path, body, id] of PEOPLE) {
      await refused({ path, body, id, caller: apiKey(), fresh: true }, AuthError);
      await refused({ path, body, id, caller: viaProvider, fresh: true }, AuthError, /sign-in reads only: sign in with your passkey/);
      await refused({ path, body, id }, StepUpRequired);
    }
  });
  it("what only an owner does is refused to the CFO; the CFO is the second person of a re-enrolment, never its asker", async () => {
    const cfo = owner({ role: "cfo" });
    for (const [path, body, id] of PEOPLE.filter(([p]) => /erase|devices$|reenrolments$|cancel|reveal/.test(p))) await refused({ path, body, id, caller: cfo, fresh: true }, AuthError, /only (a signed-in owner|an owner of this company)/);
    const viewer = owner({ role: "viewer" });
    await refused({ path: "/v1/engine/notary/devices/reenrolments/{id}/confirm", id: R, body: {}, caller: viewer, fresh: true }, AuthError, /only an owner or the CFO/);
  });
  it("a call-back is worked by an owner, the CFO or the clerk, signed in with their passkey; a reader with another provider's account may look", async () => {
    const task = { method: "GET" as const, path: "/v1/engine/callbacks/{id}/statement", id: "CB-0001", query: "?outcome=NO_ANSWER" };
    await refused({ ...task, caller: apiKey() }, AuthError, /a key, an agent or a model cannot/);
    await refused({ ...task, caller: viaProvider }, AuthError, /reads only/);
    await refused({ ...task, caller: owner({ role: "viewer", scopes: new Set(["read"]) as Caller["scopes"] }) }, AuthError, /only an owner, the CFO or the AP clerk/);
    const look = engineOf({ callbacks: { on: true, tasks: [] } });
    expect((await run({ method: "GET", path: "/v1/engine/callbacks", caller: viaProvider, engine: look })).status).toBe(200);
    // A clerk's scope alone is enough.
    const clerk = owner({ role: "clerk", scopes: new Set(["read", "ap"]) as Caller["scopes"] });
    expect((await run({ method: "GET", path: "/v1/engine/callbacks", caller: clerk, engine: look })).status).toBe(200);
  });
  it("a hold is loosened by a signed-in owner only: no key, no other provider's sign-in", async () => {
    for (const [path, id] of [["/v1/engine/invoices/{id}/hold-cleared", "AP-0001"], ["/v1/engine/invoices/{id}/release-debit", "AP-0001"], ["/v1/engine/invoices/{id}/rejection", "AP-0001"], ["/v1/engine/invoices/{id}/release-copy", "AP-0001"], ["/v1/engine/payees/{id}/ask-bank", "b1"], ["/v1/engine/proposals/{id}/own-bank-check", "P-0001"], ["/v1/engine/own-account", ""], ["/v1/engine/hold-actions/challenge", ""]] as const) {
      await refused({ path, id, body: {}, caller: apiKey() }, AuthError, /only a signed-in owner/);
      await refused({ path, id, body: {}, caller: viaProvider }, AuthError, /sign-in reads only/);
    }
    await refused({ path: "/v1/engine/invoices/{id}/do-not-pay", id: "AP-0001", body: { reason: "a copy" }, caller: apiKey() }, AuthError);
    await refused({ method: "GET", path: "/v1/engine/proposals/{id}/bank-file", id: "P-0001", caller: apiKey() }, AuthError);
  });
  it("stopping an approval key takes the person's own passkey sign-in, and a fresh check of it", async () => {
    const path = "/v1/engine/passkeys/{credential}/revoke";
    await refused({ path, id: "cred-1", caller: viaProvider, fresh: true }, AuthError, /reads only/);
    await refused({ path, id: "cred-1" }, StepUpRequired);
    const none = await run({ path, id: "cred-1", fresh: true, engine: engineOf({ status: {} }) });
    expect(none).toMatchObject({ status: 404, told: [] }); expect(none.asked).not.toContain("revokeKey");
  });
  it("a person whose row is gone is no longer signed in", async () => {
    await sql.run("DELETE FROM users WHERE tenant_id = ?", [TENANT]);
    await refused({ path: "/v1/engine/policy/cooldown", body: { minutes: 5 } }, AuthError, /no longer valid/);
  });
});

describe("a laptop's attestation", () => {
  const laptop = (purpose?: string): Caller => ({ ...apiKey(), ...(purpose ? { purpose } : {}) }) as Caller;
  const nonce = "/v1/engine/notary/devices/{device}/nonce", attest = "/v1/engine/notary/devices/{device}/attest", body = { nonce: "A".repeat(43), evidence: {} };
  it("only that laptop's own key: an admin key, an owner and another laptop's key are a 403; a malformed name a 404", async () => {
    for (const path of [nonce, attest]) {
      for (const caller of [laptop(), owner(), laptop("device-attest:laptop-b")]) expect(await run({ path, id: "laptop-a", body, caller }), path).toMatchObject({ status: 403, asked: [] });
      for (const id of ["../laptop", "Laptop A", ""]) expect(await run({ path, id, body, caller: laptop("device-attest:laptop-a") }), path).toMatchObject({ status: 404, asked: [] });
    }
  });
  it("a quote that fails is answered ok false; one with no open nonce, or of a laptop reported lost, is a 409", async () => {
    const at = (out: unknown) => run({ path: attest, id: "laptop-a", body, caller: laptop("device-attest:laptop-a"), engine: engineOf({ notaryAttest: out }) });
    expect(await at({ ok: true, at: ISO, max_age_seconds: 60, recoveries: [] })).toMatchObject({ status: 200, json: { ok: true } });
    expect(await at({ ok: false, reason: "PCR 7 differs" })).toMatchObject({ status: 200, json: { ok: false, reason: "PCR 7 differs" } });
    for (const reason of ["no open nonce for this device", "this device was reported lost"]) expect((await at({ ok: false, reason })).status).toBe(409);
    expect((await run({ path: nonce, id: "laptop-a", body: {}, caller: laptop("device-attest:laptop-a"), engine: engineOf({ notaryAttestNonce: { ok: false, reason: "eight are open" } }) })).status).toBe(409);
  });
});

describe("a supplier's contact person", () => {
  const path = "/v1/engine/supplier-contacts/{id}/erase", id = "K-0001";
  it("under a legal hold, or when the hold cannot be read, nothing is erased and the engine is not asked", async () => {
    const held = await run({ path, id, body: {}, fresh: true, kit: { hold: async () => ({ reason: "A court case." }) } });
    expect(held).toMatchObject({ status: 409, asked: [], told: [] }); expect(held.json.error).toMatch(/legal hold.*A court case\./);
    expect(await run({ path, id, body: {}, fresh: true, kit: { hold: async () => { throw new Error("the database is away"); } } })).toMatchObject({ status: 503, asked: [], told: [] });
  });
  it("the engine's no is a 404 or a 409 and no owner is told; the notice of an erasure carries ids, never the number", async () => {
    for (const [code, status] of [["not_found", 404], ["in_use", 409]] as const) expect(await run({ path, id, body: {}, fresh: true, engine: engineOf({ callbackContactErase: { ok: false, code, reason: "no" } }) })).toMatchObject({ status, told: [] });
    const done = await run({ path, id, body: {}, fresh: true, engine: engineOf({ callbackContactErase: { ok: true, erased: ["K-0001", "K-0002"], found_in: [], found_stopped: false, not_opened: 0, stays: [] } }) });
    expect(done.told).toEqual([["supplier_contact.erased", { person: "u_owner", contacts: "K-0001 K-0002" }]]);
    expect((await run({ method: "GET", path: "/v1/engine/supplier-contacts/{id}/export", id, engine: engineOf({ callbackContactExport: null }) })).status).toBe(404);
  });
  it("a new contact, or a number a person found, that the engine refuses is told to nobody", async () => {
    const add = { path: "/v1/engine/supplier-contacts", body: { vendor: "Molen Papier", kind: "phone", value: "+31 20 000 0000", source: "contract" }, fresh: true };
    expect(await run({ ...add, engine: engineOf({ callbackContactAdd: { ok: false, reason: "already on file" } }) })).toMatchObject({ status: 409, told: [] });
    const contact = { contact_id: "K-0003", vendor: "Molen Papier", kind: "phone", source: "contract", value: "+31 20 000 0000", printed_on: null };
    const ok = await run({ ...add, engine: engineOf({ callbackContactAdd: { ok: true, contact } }) });
    expect(ok.status).toBe(201); expect(JSON.stringify(ok.told)).not.toContain("000 0000");
    const phone = { path: "/v1/engine/callbacks/accounts/{id}/phone", id: "C-0001", body: { value: "+31 20 000 0000", where: "an old contract" }, fresh: true };
    expect(await run({ ...phone, engine: engineOf({ callbackPhoneFound: { ok: false, code: "printed_on_bill", reason: "it is on the bill", printed_on: "AP-0001" } }) })).toMatchObject({ status: 409, json: { code: "printed_on_bill", printed_on: "AP-0001" }, told: [] });
    expect((await run({ ...phone, engine: engineOf({ callbackPhoneFound: { ok: false, code: "not_found", reason: "no" } }) })).status).toBe(404);
    const found = await run({ ...phone, engine: engineOf({ callbackPhoneFound: { ok: true, contact: { ...contact, printed_on: "AP-0002" }, unreachable: ["K-0001"] } }) });
    expect(found.told[0]![1]).toMatchObject({ printed_on: "AP-0002", not_reached: "K-0001" });
  });
});

describe("a call-back's outcome", () => {
  const path = "/v1/engine/callbacks/{id}/outcome", body = { outcome: "NO_ANSWER", recorded_at: ISO, credential: {} };
  it("a refused signature is a 403 told to the owners; the engine's other words are a 404 or a 409, told to nobody", async () => {
    const at = (out: unknown) => run({ path, id: "CB-0001", body, engine: engineOf({ callbackRecord: out }) });
    const no = await at({ ok: false, code: "refused", reason: "not this person's key" });
    expect(no).toMatchObject({ status: 403, json: { code: "refused" } }); expect(no.told.map(([k]) => k)).toEqual(["callback.refused"]);
    expect(await at({ ok: false, code: "not_found", reason: "no" })).toMatchObject({ status: 404, told: [] });
    expect(await at({ ok: false, code: "conflict", reason: "no" })).toMatchObject({ status: 409, told: [] });
    expect(await run({ path, id: "CB-x", body })).toMatchObject({ status: 404, asked: [] });
  });
  it("the statement to sign: a malformed task a 404, an outcome not on the list a 400, the engine's no with its own status", async () => {
    const path = "/v1/engine/callbacks/{id}/statement";
    expect(await run({ method: "GET", path, id: "../x", query: "?outcome=NO_ANSWER" })).toMatchObject({ status: 404, asked: [] });
    for (const query of ["", "?outcome=PAID"]) await refused({ method: "GET", path, id: "CB-0001", query }, BadRequest);
    for (const [code, status] of [["not_found", 404], ["conflict", 409], ["refused", 403]] as const) expect((await run({ method: "GET", path, id: "CB-0001", query: "?outcome=NO_ANSWER", engine: engineOf({ callbackStatement: { ok: false, code, reason: "no" } }) })).status).toBe(status);
    for (const [code, status] of [["not_found", 404], ["conflict", 409]] as const) expect((await run({ path: "/v1/engine/callbacks/open", body: { account: "C-0001" }, engine: engineOf({ callbackOpen: { ok: false, code, reason: "no" } }) })).status).toBe(status);
  });
});

describe("stopping payments, and starting them again", () => {
  it("while the platform is frozen a stop may be pulled and never lifted, by either stop", async () => {
    for (const path of ["/v1/engine/emergency-stop", "/v1/engine/payment-stop"]) expect(await run({ path, body: { on: false }, kit: { frozen: true } })).toMatchObject({ status: 503, json: { code: "platform_frozen" }, asked: [], told: [] });
    const pull = await run({ path: "/v1/engine/emergency-stop", body: { on: true }, kit: { frozen: true }, engine: engineOf({ emergencyStop: { ok: true, proposal: { id: "P-0001" } } }) });
    expect(pull.status).toBe(200); expect(pull.told.map(([k]) => k)).toEqual(["emergency_stop.requested"]);
    const stop = await run({ path: "/v1/engine/payment-stop", body: { on: true }, kit: { frozen: true }, engine: engineOf({ paymentStop: { already: false, sent: 2, stop: { id: "S-1", by: "Olga Owner", at: ISO } } }) });
    expect(stop.status).toBe(200); expect(stop.told).toEqual([["payments.stopped", expect.objectContaining({ stop: "S-1", already_sent: "2" })]]);
  });
  it("a second stop is one stop, told once; the engine's no to a stop is a 409 told to nobody", async () => {
    expect(await run({ path: "/v1/engine/payment-stop", body: { on: true }, engine: engineOf({ paymentStop: { already: true, sent: 0, stop: { id: "S-1", by: "x", at: ISO } } }) })).toMatchObject({ status: 200, told: [] });
    expect(await run({ path: "/v1/engine/emergency-stop", body: { on: false }, engine: engineOf({ emergencyStop: { ok: false, reason: "it is off" } }) })).toMatchObject({ status: 409, told: [] });
  });
  it("a key, another provider's sign-in and a reader stop nothing; an owner who may not sign stops, and does not start", async () => {
    const path = "/v1/engine/payment-stop", reads = new Set(["read"]) as Caller["scopes"];
    await refused({ path, body: { on: true }, caller: apiKey() }, AuthError, /a key, an agent or a model cannot/);
    await refused({ path, body: { on: true }, caller: viaProvider }, AuthError, /reads only/);
    await refused({ path, body: { on: true }, caller: owner({ role: "viewer", scopes: reads }) }, AuthError, /only an owner or whoever may sign/);
    expect(await run({ path, body: { on: false }, caller: owner({ scopes: new Set(["read", "admin"]) as Caller["scopes"] }) })).toMatchObject({ status: 403, asked: [] });
  });
  it("with no approval key yet, payments are not started: 409 no_approval_key; else the engine's proposal or its no", async () => {
    const path = "/v1/engine/payment-stop", body = { on: false };
    const none = await run({ path, body, engine: engineOf({ status: { person_stop: { id: "S-1" }, passkeys: [] } }) });
    expect(none).toMatchObject({ status: 409, json: { code: "no_approval_key" } }); expect(none.asked).toEqual(["status"]);
    expect((await run({ path, body, engine: engineOf({ status: { person_stop: { id: "S-1" }, passkeys: [{}] }, paymentStart: { ok: true, proposal: { id: "P-9" } } }) })).json).toEqual({ proposal: { id: "P-9" } });
    expect((await run({ path, body, engine: engineOf({ status: {}, paymentStart: { ok: false, reason: "not stopped" } }) })).status).toBe(409);
  });
});

describe("approving, releasing and paying", () => {
  const approve = { path: "/v1/engine/proposals/{id}/approve", id: "P-0001", body: { terms_sha256: "ab".repeat(32), credential: {} } };
  it("the guard's no comes before the engine's approval, release, payment or batch", async () => {
    const guard = { status: 423, code: "company_frozen", error: "stopped" };
    for (const [o, answers] of [[approve, { proposal: { kind: "payment" } }], [{ path: "/v1/engine/proposals/{id}/release", id: "P-0001" }, { proposal: { kind: "payment" } }], [{ path: "/v1/engine/invoices/{id}/pay", id: "AP-0001" }, { invoice: { id: "AP-0001", total: "10.00" } }], [{ path: "/v1/engine/batch", body: { invoice_ids: ["AP-0001"] } }, {}]] as [Call, Json][]) {
      const r = await run({ ...o, kit: { guard }, engine: engineOf(answers) });
      expect(r, o.path).toMatchObject({ status: 423, json: { code: "company_frozen" }, told: [] });
      for (const n of ["approve", "releaseHold", "propose", "proposeBatch"]) expect(r.asked, o.path).not.toContain(n);
    }
  });
  it("a key still in its cooling-off or another person's key is a 403; a possible copy, or a bill its supplier collects, a 409", async () => {
    const at = (out: Json) => run({ ...approve, engine: engineOf({ proposal: { kind: "payment" }, approve: { status: "refused", message: "no", ...out } }) });
    const cool = await at({ code: "cooling_off" });
    expect(cool).toMatchObject({ status: 403, json: { code: "cooling_off", status: "refused", cooling_until: null } }); expect(cool.told.map(([k]) => k)).toEqual(["approval.refused_cooling_off"]);
    expect(await at({ code: "not_your_key" })).toMatchObject({ status: 403, json: { code: "not_your_key" }, told: [] });
    for (const code of ["copy_held", "supplier_collects"]) expect(await at({ code })).toMatchObject({ status: 409, json: { code, status: "refused" }, told: [] });
  });
  it("a policy the CFO signed is told once: a stop that moved, a person's stop that ended, or the policy; a refused one is told to nobody", async () => {
    const at = async (before: Json, after: Json, status = "approved") => { let n = 0; return (await run({ ...approve, engine: engineOf({ proposal: { kind: "policy_change" }, status: () => (n++ ? after : before), approve: { status, message: "" } }) })).told.map(([k]) => k); };
    const off = { emergency_stop: { on: false, since: ISO } }, on = { emergency_stop: { on: true, since: ISO } };
    expect(await at(off, on)).toEqual(["emergency_stop.on"]);
    expect(await at(on, off)).toEqual(["emergency_stop.lifted"]);
    expect(await at(off, off)).toEqual(["policy.signed"]);
    expect(await at({ ...off, person_stop: { id: "S-1" } }, off)).toEqual(["payments.started", "policy.signed"]);
    expect(await at(off, off, "refused")).toEqual([]);
  });
  it("a batch over the pilot's cap files nothing", async () => {
    await capped(5_000);
    const engine = engineOf({ invoice: (id: string) => (id === "AP-0002" ? { id, total: "50.01" } : { id, total: "10.00" }) });
    await expect(run({ path: "/v1/engine/batch", body: { invoice_ids: ["AP-0001", "AP-0002"] }, engine })).rejects.toMatchObject({ code: "pilot_cap" });
    expect(engine.names()).not.toContain("proposeBatch");
  });
  it("cancel and release: 404 for no proposal, 409 in the engine's words, and only what happened is told", async () => {
    for (const [verb, call] of [["cancel", "cancel"], ["release", "releaseHold"]] as const) {
      const path = `/v1/engine/proposals/{id}/${verb}`;
      const none = await run({ path, id: "P-0009", engine: engineOf({ proposal: null }) });
      expect(none).toMatchObject({ status: 404, told: [] }); expect(none.asked).toEqual(["proposal"]);
      expect(await run({ path, id: "P-0001", engine: engineOf({ proposal: { kind: "payment" }, [call]: { ok: false, reason: "too late" } }) })).toMatchObject({ status: 409, json: { error: "too late" }, told: [] });
    }
    const waits = await run({ path: "/v1/engine/proposals/{id}/release", id: "P-0001", engine: engineOf({ proposal: { kind: "payment" }, releaseHold: { ok: true, cooldown_until: "2999-01-01T00:00:00.000Z" } }) });
    expect(waits).toMatchObject({ status: 200, json: { status: "waits_in_window", settled: null } }); expect(waits.asked).not.toContain("retry");
  });
  it("a change of the security settings that loosens takes a fresh passkey: the engine hears whether there was one", async () => {
    const o = { path: "/v1/engine/policy/security", body: { changes: [{ key: "ap.alone_eur", to: "100.00" }] } };
    const engine = engineOf({ changeSecurity: (_c: unknown, by: { freshPasskey: boolean }) => (by.freshPasskey ? { ok: true, applied: [], proposed: [{ key: "ap.alone_eur", from: "", to: "100.00" }], proposal: { id: "P-7" } } : { ok: false, code: "fresh_passkey_required", reason: "x" }) });
    await expect(run({ ...o, engine })).rejects.toBeInstanceOf(StepUpRequired);
    const r = await run({ ...o, engine, fresh: true });
    expect(r.told).toEqual([["security_settings.change_proposed", { person: "u_owner", proposal: "P-7", changes: "ap.alone_eur: not set -> 100.00" }]]);
    expect(await run({ ...o, engine: engineOf({ changeSecurity: { ok: false, code: "bounds", reason: "too high" } }) })).toMatchObject({ status: 409, told: [] });
  });
});

/** A sandbox company with this cap for one payment. */
const capped = (cents: number) => setCompanyMode(sql, TENANT, { sandbox: true, pilot: false, caps: { invoice_max_cents: cents, day_cents: cents, month_cents: cents, budget_cents: cents } }, "platform:test", NOW);

describe("the confirmation of an act that ends a hold", () => {
  const path = "/v1/engine/hold-actions/challenge";
  const open = async () => (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges", []))!.n;
  it("each act names exactly what it is about, or it is a 400 and no challenge is made", async () => {
    const bad: Json[] = [
      { action: "reject", target: "AP-0001", other: "AP-0002", text: "a copy" }, { action: "release_copy", target: "AP-0001", text: "both checked" },
      { action: "release_debit", target: "AP-0001", text: "we pay it" }, { action: "clear_hold", target: "AP-0001", other: "AP-0002", text: "checked it" },
      { action: "own_account", target: "own-account", other: "x", text: "A\nB\nC" }, { action: "own_account", target: "elsewhere", text: "A\nB\nC" }, { action: "own_account", target: "own-account", text: "A\nB" },
      { action: "clear_check", target: "P-0001", text: "asked" }, { action: "clear_check", target: "P-0001", other: "maybe", text: "asked" },
    ];
    for (const body of bad) expect(await run({ path, body }), JSON.stringify(body)).toMatchObject({ status: 400, asked: [] });
    expect((await run({ path, body: bad[0], noSql: true })).status).toBe(404);
    expect(await open()).toBe(0);
  });
  it("an account that would be refused, or a payment with no line to clear, is refused before a passkey is asked for", async () => {
    expect(await run({ path, body: { action: "own_account", target: "own-account", text: "Own BV\nNOT-AN-IBAN\nABNANL2A" } })).toMatchObject({ status: 409, asked: [] });
    expect((await run({ path, body: { action: "clear_check", target: "P-0001", other: "paid", text: "asked them" }, engine: engineOf({ ownBankFlags: { lines: [], reopens: false } }) })).status).toBe(409);
    expect(await open()).toBe(0);
  });
  it("a hold no person ends is refused with its code: unknown, not held, another way out, over the cap, payments stopped", async () => {
    const hold = { clear: true, reasons: ["a"], hold_sha256: "ab".repeat(32), content_sha256: "cd".repeat(32) };
    const at = async (inv: unknown, st: unknown = {}) => { const r = await run({ path, body: { action: "clear_hold", target: "AP-0001", text: "I checked it" }, engine: engineOf({ invoice: inv, status: st }) }); return [r.status, r.json.code]; };
    const inv = (o: Json) => ({ id: "AP-0001", status: "needs_review", total: "100.00", ...o });
    expect(await at(null)).toEqual([404, "no_invoice"]);
    expect(await at(inv({ status: "paid" }))).toEqual([409, "not_held"]);
    expect(await at(inv({ hold: { clear: false, next: "callback", because: "bank_changed", refusal: "call them" } }))).toEqual([409, "callback"]);
    expect(await at(inv({ hold: { clear: false, next: null } }))).toEqual([409, "refused"]);
    for (const st of [{ emergency_stop: { on: true } }, { person_stop: { id: "S-1" } }, { alarm_pause: {} }]) expect(await at(inv({ hold }), st)).toEqual([409, "stopped"]);
    expect(await open()).toBe(0);
    expect((await at(inv({ hold })))[0]).toBe(200);
    await capped(9_999);
    expect(await at(inv({ hold }))).toEqual([409, "over_cap"]);
    expect(await open()).toBe(1);
  });
  it("a bill its supplier collects: the notice shown must be the latest, on this very invoice", async () => {
    const at = async (inv: unknown, st: unknown = {}) => { const r = await run({ path, body: { action: "release_debit", target: "AP-0001", other: "N-1", text: "we pay it" }, engine: engineOf({ invoice: inv, status: st }) }); return [r.status, r.json.code]; };
    const inv = (d: unknown) => ({ id: "AP-0001", status: "waiting_cfo", total: "1.00", debit_hold: d });
    expect(await at(null)).toEqual([404, "no_invoice"]);
    expect(await at(inv({ of: "AP-0002", notice: "N-1", says: "x" }))).toEqual([409, "not_held"]);
    expect(await at(inv(null))).toEqual([409, "not_held"]);
    expect(await at(inv({ notice: "N-2", says: "x" }))).toEqual([409, "changed"]);
    expect(await at(inv({ notice: "N-1", says: "x" }), { person_stop: { id: "S" } })).toEqual([409, "stopped"]);
    expect((await at(inv({ notice: "N-1", says: "x" })))[0]).toBe(200);
  });
  it("a made-up confirmation ends nothing: the engine is asked what it holds, never to act", async () => {
    const proof = { challenge_id: `h${"A".repeat(24)}`, credential_id: "A".repeat(20), assertion: { authenticatorData: "a", clientDataJSON: "b", signature: "c" } };
    const lines = [{ key: "l1" }], invoice = { id: "AP-0001", status: "needs_review", total: "1.00", debit_hold: { notice: "N-1", says: "x" }, hold: { clear: true, reasons: [], hold_sha256: "ab".repeat(32) } };
    const holds = { invoice, status: {}, proposal: { kind: "payment" }, rejectionFrees: ["AP-0002"], ownBankFlags: { lines, reopens: false } };
    for (const [p, id, body, act] of [
      ["/v1/engine/invoices/{id}/hold-cleared", "AP-0001", { note: "I checked it all" }, "clearInvoiceHold"], ["/v1/engine/invoices/{id}/release-debit", "AP-0001", { other: "N-1", note: "we pay this one" }, "releaseDebit"],
      ["/v1/engine/invoices/{id}/rejection", "AP-0001", { reason: "a copy" }, "rejectInvoice"], ["/v1/engine/invoices/{id}/release-copy", "AP-0001", { other: "AP-0002", note: "both were checked" }, "releaseCopyMatch"],
      ["/v1/engine/payees/{id}/ask-bank", "b1", { iban: "NL00 TEST 0000 0000 00" }, "askPayeeBank"], ["/v1/engine/proposals/{id}/own-bank-check", "P-0001", { answer: "paid", reason: "the bank said so" }, "clearOwnBankCheck"],
    ] as [string, string, Json, string][]) {
      const engine = engineOf(holds);
      await expect(run({ path: p, id, body: { ...body, ...proof }, engine }), p).rejects.toBeInstanceOf(AuthError);
      expect(engine.names(), p).not.toContain(act);
      await expect(run({ path: p, id, body: { ...body, ...proof }, engine, noSql: true }), p).rejects.toThrow(/cannot check a passkey confirmation/);
    }
    for (const p of ["/v1/engine/invoices/{id}/hold-cleared", "/v1/engine/invoices/{id}/release-debit"]) expect((await run({ path: p, id: "AP-0009", body: {}, engine: engineOf({ invoice: null }) })).status).toBe(404);
    expect((await run({ path: "/v1/engine/proposals/{id}/own-bank-check", id: "P-9", body: {}, engine: engineOf({ proposal: null }) })).status).toBe(404);
    expect((await run({ path: "/v1/engine/proposals/{id}/own-bank-check", id: "P-1", body: { answer: "paid", reason: "the bank said so", ...proof }, engine: engineOf({ ...holds, ownBankFlags: { lines: [], reopens: false } }) })).status).toBe(409);
  });
  it("do not pay: 404 or 409 with the engine's code, told only when it is so", async () => {
    const at = (a: Json) => run({ path: "/v1/engine/invoices/{id}/do-not-pay", id: "AP-0001", body: { reason: "a copy" }, engine: engineOf(a) });
    expect(await at({ invoice: null })).toMatchObject({ status: 404, told: [] });
    for (const [code, status] of [["not_found", 404], ["frees_others", 409]] as const) expect(await at({ invoice: {}, doNotPay: { ok: false, code, reason: "no" } })).toMatchObject({ status, json: { code }, told: [] });
    expect((await at({ invoice: {}, doNotPay: { ok: true, invoice: { id: "AP-0001" } } })).told).toEqual([["invoice.not_paid", { person: "u_owner", invoice: "AP-0001" }]]);
  });
});

describe("with a real passkey, behind the cloud's own gates", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => c.close());
  it("each act runs once on its own confirmation; the engine's no after it is a 409 and the confirmation is spent", async () => {
    const t = await c.tenant("holds-co"), other = await c.tenant("holds-other"), asked: string[] = [];
    let no = false;
    const invoice = { id: "AP-0001", status: "needs_review", total: "1.00", debit_hold: { notice: "N-1", says: "x" }, hold: { clear: true, reasons: ["r"], hold_sha256: "ab".repeat(32), content_sha256: "cd".repeat(32) } };
    const act = (ok: Json) => () => (no ? { ok: false, code: "changed", reason: "it changed" } : { ok: true, ...ok });
    const engine = engineOf({ invoice, invoices: [invoice], status: {}, rejectionFrees: [], payees: { on: true, items: [{ beneficiary_id: "b1", name: "Molen Papier" }] }, proposal: { kind: "payment" }, ownBankFlags: { lines: [{ key: "l1", date: "2026-11-01", amount: "1.00", says: "x" }], reopens: false },
      clearInvoiceHold: act({ invoice }), releaseDebit: act({ invoice }), rejectInvoice: act({ invoice }), releaseCopyMatch: act({ invoice }), askPayeeBank: act({ check_id: "k", result: "match", matched_name: null }), clearOwnBankCheck: act({ state: "paid" }) });
    c.env.engine = (id) => { asked.push(id); return engine.api; };
    const acts: [string, string, { action: string; target: string; text: string; other?: string }, Json][] = [
      ["clearInvoiceHold", "/v1/engine/invoices/AP-0001/hold-cleared", { action: "clear_hold", target: "AP-0001", text: "I checked it all" }, { note: "I checked it all" }],
      ["releaseDebit", "/v1/engine/invoices/AP-0001/release-debit", { action: "release_debit", target: "AP-0001", other: "N-1", text: "we pay this one" }, { other: "N-1", note: "we pay this one" }],
      ["rejectInvoice", "/v1/engine/invoices/AP-0001/rejection", { action: "reject", target: "AP-0001", text: "a copy" }, { reason: "a copy" }],
      ["releaseCopyMatch", "/v1/engine/invoices/AP-0001/release-copy", { action: "release_copy", target: "AP-0001", other: "AP-0002", text: "both were checked" }, { other: "AP-0002", note: "both were checked" }],
      ["askPayeeBank", "/v1/engine/payees/b1/ask-bank", { action: "ask_bank", target: "b1", text: "NL00TEST0000000000" }, { iban: "NL00 TEST 0000 0000 00" }],
      ["clearOwnBankCheck", "/v1/engine/proposals/P-0001/own-bank-check", { action: "clear_check", target: "P-0001", other: "paid", text: "the bank said so" }, { answer: "paid", reason: "the bank said so" }],
    ];
    const count = (n: string) => engine.names().filter((x) => x === n).length;
    for (const [name, path, b, body] of acts) {
      no = false;
      const proof = await boundProof(c, t.session, t.ownerPasskey, b);
      // Another company's owner cannot spend it; the text cannot be changed under it.
      expect((await c.req("POST", path, { key: other.session, body: { ...body, ...proof } })).status, name).toBe(403);
      expect(count(name), name).toBe(0);
      expect((await c.req("POST", path, { key: t.session, body: { ...body, ...proof } })).status, name).toBe(200);
      expect((await c.req("POST", path, { key: t.session, body: { ...body, ...proof } })).status, name).toBe(403);
      expect(count(name), name).toBe(1);
      no = true;
      const again = await boundProof(c, t.session, t.ownerPasskey, b);
      expect((await c.req("POST", path, { key: t.session, body: { ...body, ...again } })).status, name).toBe(409);
      expect((await c.req("POST", path, { key: t.session, body: { ...body, ...again } })).status, name).toBe(403);
    }
    expect(new Set(asked)).toEqual(new Set([t.id, other.id]));
  }, 60_000);
  it("the CFO, not the owner who asked, confirms a lost laptop's re-enrolment; the engine hears who is an owner now", async () => {
    const t = await c.tenant("laptop-co"), cfo = await addPerson(c, "laptop-co", t.session, "cfo");
    const id = `r${"A".repeat(22)}`;
    let asked = c.clock.now.toISOString();
    const engine = engineOf({ notaryReenrolments: () => [{ id, requested_by: t.owner, requested_at: asked }], notaryReenrolConfirm: { ok: true, device: "laptop-b", lost_device: "laptop-a", key_id: "ab".repeat(16), policy_id: "p", requested_by: t.owner } });
    c.env.engine = () => engine.api;
    const path = `/v1/engine/notary/devices/reenrolments/${id}/confirm`;
    expect((await c.req("POST", path, { key: cfo.session, body: {} })).status).toBe(403);
    // A CFO of today may be the asker's own second account: nobody new here is the second person.
    expect((await c.req("POST", path, { key: cfo.session, body: {}, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) })).status).toBe(409);
    expect(engine.names()).not.toContain("notaryReenrolConfirm");
    await aDayOn(c, "laptop-co", t, cfo);
    asked = c.clock.now.toISOString();
    expect((await c.req("POST", path, { key: cfo.session, body: {}, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) })).status).toBe(200);
    expect(engine.calls.find((x) => x.name === "notaryReenrolConfirm")!.args[0]).toMatchObject({ by: { person: cfo.id }, owners: [t.owner] });
  }, 30_000);
});

describe("a re-enrolment, and pinning a laptop", () => {
  const R = `r${"A".repeat(22)}`, pin = { key_id: "ab".repeat(8), policy: {} }, lost = { ...pin, ek_public: "QUJD", ak_public: "QUJD" };
  const waiting = [{ id: R, requested_by: "u_owner", requested_at: ISO }];
  it("a malformed id is a 404 before the engine; the engine's no is a 409 told to nobody", async () => {
    for (const verb of ["confirm", "cancel"]) expect(await run({ path: `/v1/engine/notary/devices/reenrolments/{id}/${verb}`, id: "r1", body: {}, fresh: true })).toMatchObject({ status: 404, asked: [] });
    for (const [path, id, call, body] of [["/v1/engine/notary/devices", undefined, "notaryDevice", pin], ["/v1/engine/notary/devices/reenrolments", undefined, "notaryReenrolRequest", lost], ["/v1/engine/notary/devices/reenrolments/{id}/confirm", R, "notaryReenrolConfirm", {}], ["/v1/engine/notary/devices/reenrolments/{id}/cancel", R, "notaryReenrolCancel", {}]] as const)
      expect(await run({ path, id, body, fresh: true, engine: engineOf({ notaryReenrolments: waiting, [call]: { ok: false, reason: "no" } }) }), path).toMatchObject({ status: 409, told: [] });
  });
});

describe("what leaves the company", () => {
  it("what an agent was asked is shown only once every owner was told: not told, or the telling failed, is a 503 without it", async () => {
    const evidence = { reveal: [{ run_id: "run-1", prompt: "the secret prompt" }] }, o = { path: "/v1/payments/{id}/evidence/reveal", id: "P-0001", fresh: true };
    for (const told of ["no", "throws", "absent"] as const) {
      const r = await run({ ...o, kit: { told }, engine: engineOf({ evidenceReveal: { evidence } }) });
      expect(r.status, told).toBe(503); expect(JSON.stringify(r.json)).not.toContain("secret prompt");
    }
    const yes = await run({ ...o, kit: { told: "yes" }, engine: engineOf({ evidenceReveal: { evidence } }) });
    expect(yes.status).toBe(200); expect(yes.told).toEqual([["evidence.revealed", { person: "u_owner", payment: "P-0001", runs: "run-1" }]]);
    expect(await run({ ...o, kit: { told: "yes" }, engine: engineOf({ evidenceReveal: null }) })).toMatchObject({ status: 404, told: [] });
    expect(await run({ ...o, kit: { told: "yes" }, engine: engineOf({ evidenceReveal: { refused: "the chain is broken" } }) })).toMatchObject({ status: 409, told: [] });
    expect((await run({ method: "GET", path: "/v1/payments/{id}/evidence", id: "P-0001", engine: engineOf({ evidence: { refused: "the chain is broken" } }) })).status).toBe(409);
  });
  it("the bank's file is not handed out while Purser is stopped for every company, nor when the engine refuses it", async () => {
    const o = { method: "GET" as const, path: "/v1/engine/proposals/{id}/bank-file", id: "P-0001" };
    expect(await run({ ...o, kit: { frozen: true } })).toMatchObject({ status: 409, asked: [] });
    expect((await run({ ...o, engine: engineOf({ bankFile: null }) })).status).toBe(404);
    const no = await run({ ...o, engine: engineOf({ bankFile: { refused: "it does not match what was signed" } }) });
    expect(no).toMatchObject({ status: 409 }); expect(no.json).not.toHaveProperty("bank_file");
  });
  it("a dossier: another format is a 400, no payment a 404 in either format, and its file name is made safe", async () => {
    const o = { method: "GET" as const, path: "/v1/engine/proposals/{id}/dossier", id: "P-1/../\"x" }, dossier = { payment: { kind: "payment" } };
    await refused({ ...o, query: "?format=xml" }, BadRequest);
    expect((await run({ ...o, engine: engineOf({ dossier: null }) })).status).toBe(404);
    expect((await run({ ...o, query: "?format=pdf", engine: engineOf({ dossier, dossierPdf: null }) })).status).toBe(404);
    const pdf = await run({ ...o, query: "?format=pdf", engine: engineOf({ dossier, dossierPdf: new Uint8Array([1]) }) });
    expect(pdf.res.headers.get("content-disposition")).toMatch(/^attachment; filename="purser-dossier-P-1_[\w-]*\.pdf"$/);
  });
});

describe("what comes in", () => {
  it("a bank statement: an owner or the approver only, before a byte is read; the engine's no is a 400 with its code", async () => {
    const path = "/v1/engine/bank-statements";
    const reader = owner({ role: "accountant", scopes: new Set(["read"]) as Caller["scopes"] });
    expect(await run({ path, caller: reader, kit: { text: "<x/>" } })).toMatchObject({ status: 403, asked: [] });
    expect(await run({ path })).toMatchObject({ status: 404, asked: [] });
    const engine = engineOf({ importBankStatement: { ok: false, code: "other_account", reason: "not this account" } });
    const r = await run({ path, caller: apiKey(), kit: { text: "<x/>" }, engine, noSql: true });
    expect(r).toMatchObject({ status: 400, json: { error: "other_account: not this account" } });
    // A key is named as itself in the audit, never as a person.
    expect(engine.calls[0]!.args[1]).toEqual({ kind: "key", id: "k_1" });
  });
  it("shadow mode: an unknown format or a limit that is no amount is refused before the file is read", async () => {
    const path = "/v1/engine/shadow";
    for (const query of ["?format=exe", "?alone_limit=2000", "?alone_limit=-1.00", "?alone_limit=1e3"]) await refused({ path, query, kit: { text: "a,b" } }, BadRequest);
    expect(await run({ path, noSql: true })).toMatchObject({ status: 404, asked: [] });
    const engine = engineOf({ shadow: { ok: false, reason: "no rows" } });
    expect((await run({ path, query: "?alone_limit=none", noSql: true, kit: { text: "a,b" }, engine })).status).toBe(400);
    expect(engine.calls[0]!.args[1]).toEqual({ aloneLimit: null });
  });
  it("the key log takes a credential id and a whole number only", async () => {
    const path = "/v1/engine/keylog", method = "GET" as const;
    for (const query of ["?credential=short", "?credential=%3Cscript%3E-x-x-x", "?from=-1", "?from=1.5"]) await refused({ method, path, query }, BadRequest);
    const engine = engineOf({ keyLog: { on: true } });
    await run({ method, path, query: "?credential=cred_0001&from=3", engine }); await run({ method, path, engine });
    expect(engine.calls.map((x) => x.args[0])).toEqual([{ from: 3, credential: "cred_0001" }, {}]);
  });
  it("a correction, or a second reading, that the engine refuses is a 409 in its words", async () => {
    expect((await run({ path: "/v1/engine/invoices/{id}/correction", id: "AP-0001", body: { total: "10.00" }, engine: engineOf({ correctInvoice: { ok: false, reason: "it is paid" } }) })).status).toBe(409);
    expect((await run({ path: "/v1/engine/invoices/{id}/read-again", id: "AP-0001", body: {}, noSql: true, engine: engineOf({ readInvoiceAgain: { ok: false, reason: "read already" } }) })).status).toBe(409);
  });
  it("the post-quantum leg: a key has none, and the engine's no binds, removes and tells nothing", async () => {
    expect(await run({ method: "GET", path: "/v1/engine/passkey/pq/wraps", caller: apiKey() })).toMatchObject({ status: 200, json: { company_id: null, legs: [] }, asked: [] });
    const no = { ok: false, reason: "no" };
    expect((await run({ path: "/v1/engine/passkey/pq/start", engine: engineOf({ pqLegStart: no }) })).status).toBe(409);
    expect(await run({ path: "/v1/engine/passkey/pq/finish", body: { credential: {}, partner_binding: {}, pq_binding: {} }, engine: engineOf({ pqLegFinish: no }) })).toMatchObject({ status: 409, told: [] });
    expect(await run({ path: "/v1/engine/passkey/pq/{credential}/revoke", id: "cred-1", body: { assertion: {} }, engine: engineOf({ pqLegRevoke: no }) })).toMatchObject({ status: 409, told: [] });
  });
});
