// The hands-on demo's agent to agent (cloud/src/try/agentsDemo.ts), in a visitor's own test company, through the real
// passport functions: the visitor's passkey signs the demo agent's passport; the demo's shop asks over A2A; within, the
// spend is reserved once; the same request again is replayed; over the limit, needs_cfo; the visitor's passkey approves
// as the test CFO, then a second approver in another browser session (an invite opened elsewhere, its own passkey:
// test/try-second-approver.test.ts holds every refusal of that); the same request then goes once (cfo_approved).
// Refusals: no session, an API key, another company, a company that is not a test company, another person's passkey,
// a signature over anything else (the stored key is removed again), the second approval through the CFO's session,
// the CFO's passkey twice, a changed request, a second passport while one is valid, the limits per company. And the visitor keeps the
// approval of the CFO demo (cloud/src/auth.ts companyHasCfo leaves a test company's test CFO out).
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { passportChallenge, approvalChallengeOf, verifyKya } from "../src/agentpass/passport.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { TRY_TENANT_ID, TRY_TENANT_PREFIX, companyHasCfo } from "../cloud/src/auth.js";
import { readFileSync } from "node:fs";
import { TRY_PREFIX } from "../cloud/src/try/start.js";
import { TRY_ROUTES } from "../cloud/src/try/gate.js";
import { ROUTES } from "../cloud/src/app.js";
import { DEMO, PAYS_PER_COMPANY, demoAgent } from "../cloud/src/try/agentsDemo.js";
import { ADMIN_TOKEN, cloudAssertion, testCloud, type TestCloud } from "./support/cloud.js";

type Key = { pk: ReturnType<typeof softPasskey>; credential_id: string; x: string; y: string };
const newKey = (): Key => {
  const pk = softPasskey();
  return { pk, credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url") };
};
const pub = (k: Key) => ({ credential_id: k.credential_id, x: k.x, y: k.y });

const clouds: TestCloud[] = [];
let c: TestCloud;
afterAll(() => { for (const x of clouds) x.close(); });
beforeEach(async () => {
  useCloudPqSecret("try-agents-demo-test-secret-not-a-real-one-0123456789");
  c = testCloud({ engine: true, tryIt: { claude: false } });
  clouds.push(c);
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
});
afterEach(() => { useCloudPqSecret(null); });

interface Started { tenant: string; session: string }
let ip = 10;
async function started(): Promise<Started> {
  const r = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": `198.51.100.${ip++}` } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json as unknown as Started;
}
const req = (s: Started, method: string, path: string, body?: unknown) => c.req(method, path, { key: s.session, ...(body === undefined ? {} : { body }) });

async function passport(s: Started, cfo: Key): Promise<{ sha256: string }> {
  const d = await req(s, "POST", "/v1/try/agents/passport/draft", pub(cfo));
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const sha = d.json.sha256 as string;
  expect(d.json.challenge).toBe(passportChallenge(sha));
  const r = await req(s, "POST", "/v1/try/agents/passport", { body: d.json.body, assertion: cloudAssertion(cfo, passportChallenge(sha)) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  expect(r.json).toMatchObject({ sha256: sha, mandate: { per_payment_cents: DEMO.perPaymentCents, currency: "EUR" } });
  return { sha256: sha };
}

describe("agent to agent in a visitor's test company", () => {
  it("passport, within over A2A, replayed, needs_cfo, the CFO then a second approver in another session, then cfo_approved once", async () => {
    const s = await started(), cfo = newKey(), second = newKey();
    const p = await passport(s, cfo);

    const within = await req(s, "POST", "/v1/try/agents/pay", { kind: "within" });
    expect(within.status, JSON.stringify(within.json)).toBe(200);
    expect(within.json).toMatchObject({ a2a: { method: "message/send", skill: "agent_spend_check" }, answer: { ok: true, decision: "within", left_today_cents: DEMO.perDayCents - DEMO.withinCents } });
    const again = await req(s, "POST", "/v1/try/agents/pay/again", { request: within.json.request, signature: within.json.signature });
    expect(again.json).toMatchObject({ answer: { ok: false, code: "replayed" } });

    const over = await req(s, "POST", "/v1/try/agents/pay", { kind: "over" });
    expect(over.json).toMatchObject({ answer: { ok: false, code: "needs_cfo", ask_status: "waiting" } });
    const ans = over.json.answer as { ask_id: string; request_sha256: string };
    const challenge = approvalChallengeOf(ans.request_sha256);

    // The second approval through the CFO's own session: refused (it comes from another browser session), nothing kept.
    const early = await req(s, "POST", `/v1/try/agents/asks/${ans.ask_id}/approve`, { as: "second", credential_id: second.credential_id, assertion: cloudAssertion(second, challenge) });
    expect(early.json).toMatchObject({ code: "second_elsewhere" });
    expect(await c.env.sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ? AND credential_id = ?", [s.tenant, second.credential_id])).toBeFalsy();
    // No invite before the CFO approved.
    expect((await req(s, "POST", `/v1/try/agents/asks/${ans.ask_id}/invite`, {})).json).toMatchObject({ code: "cfo_first" });

    const first = await req(s, "POST", `/v1/try/agents/asks/${ans.ask_id}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) });
    expect(first.json, JSON.stringify(first.json)).toMatchObject({ status: "first_approved", needs: expect.stringMatching(/second person/) });
    expect((await req(s, "POST", "/v1/try/agents/pay/again", { request: over.json.request, signature: over.json.signature })).json).toMatchObject({ answer: { ok: false, code: "needs_cfo", ask_status: "first_approved" } });
    const same = await req(s, "POST", `/v1/try/agents/asks/${ans.ask_id}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) });
    expect(same.json).toMatchObject({ code: "same_person" });

    // The second approver: an invite, opened in another browser session (no session of the company), its own passkey.
    const inv = await req(s, "POST", `/v1/try/agents/asks/${ans.ask_id}/invite`, {});
    expect(inv.status, JSON.stringify(inv.json)).toBe(201);
    const [, tenant, askId, token] = /#second=([^.]+)\.([^.]+)\.(.+)$/.exec(inv.json.url as string)!;
    expect([tenant, askId]).toEqual([s.tenant, ans.ask_id]);
    const opened = await c.req("POST", "/v1/try/second/open", { key: null, body: { tenant, ask_id: askId, invite: token } });
    expect(opened.status, JSON.stringify(opened.json)).toBe(200);
    const both = await c.req("POST", "/v1/try/second/approve", { key: null, body: { tenant, ask_id: askId, session: opened.json.session, ...pub(second), assertion: cloudAssertion(second, challenge) } });
    expect(both.json, JSON.stringify(both.json)).toMatchObject({ status: "approved" });

    const go = await req(s, "POST", "/v1/try/agents/pay/again", { request: over.json.request, signature: over.json.signature });
    expect(go.json).toMatchObject({ answer: { ok: true, decision: "cfo_approved", charge: { amount_cents: DEMO.overCents, payee: DEMO.shop } } });
    expect((await req(s, "POST", "/v1/try/agents/pay/again", { request: over.json.request, signature: over.json.signature })).json).toMatchObject({ answer: { ok: false, code: "replayed" } });

    // The state: the passport, the ask approved, and the company's KYA card, which verifies against its published keys.
    const st = await req(s, "GET", "/v1/try/agents");
    expect(st.json).toMatchObject({ passport: { sha256: p.sha256 }, asks: [{ id: ans.ask_id, status: "approved" }] });
    const trust = await c.req("GET", `/v1/agents/trust?company=${s.tenant}`);
    expect(verifyKya(st.json.kya, (trust.json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] } }).company.agent_keys)).toMatchObject({ ok: true, body: { passport: { status: "active" } } });
    // The people: the visitor, the test CFO and the second approver, each named for what they are.
    const people = await c.env.sql.all<{ display_name: string; role: string }>("SELECT display_name, role FROM users WHERE tenant_id = ? ORDER BY created_at, id", [s.tenant]);
    expect(people.map((u) => `${u.display_name}:${u.role}`).sort()).toEqual(["Second approver (another browser session, a test passkey):owner", "Test CFO (you):cfo", "You (visitor):owner"]);
   }, 30_000);

  it("the visitor keeps the CFO demo's approval: a test company's test CFO does not count", async () => {
    expect(TRY_TENANT_PREFIX).toBe(TRY_PREFIX);
    const s = await started();
    await passport(s, newKey());
    expect(await companyHasCfo(c.env.sql, s.tenant)).toBe(false);
    const me = await req(s, "GET", "/v1/me");
    expect(me.json).toMatchObject({ approves: "owner_without_cfo" });
    // An ordinary company with a CFO still counts it.
    const t = await c.tenant("northwind");
    await (await import("./support/cloud.js")).addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
    expect(await companyHasCfo(c.env.sql, t.id)).toBe(true);
  });

  it("only a whole test company id skips the CFO: near misses and an admin-made company's id still count a CFO", async () => {
    for (const id of ["t_try_0123456789abcdef", "t_try_fedcba9876543210"]) expect(TRY_TENANT_ID.test(id)).toBe(true);
    for (const id of ["t_try_0123456789abcde", "t_try_0123456789ABCDEF", "t_try_0123456789abcdef0", "t_tryx0123456789abcdef", "xt_try_0123456789abcdef", "t_demo_company"]) expect(TRY_TENANT_ID.test(id)).toBe(false);
    // POST /v1/admin/tenants makes t_ and 12 letters or digits (every other character becomes x): never a test company's id.
    const app = readFileSync(new URL("../cloud/src/app.ts", import.meta.url), "utf8");
    expect(app).toContain('const id = `t_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;');
    // A company's slug cannot be one either: no underscore.
    expect(app).toMatch(/const SLUG = z\.string\(\)\.regex\(\/\^\[a-z0-9\]\[a-z0-9-\]\{1,40\}\$\//);
    const t = await c.tenant("near-miss");
    await (await import("./support/cloud.js")).addPerson(c, "near-miss", t.session, "cfo", "Casey CFO");
    expect(await companyHasCfo(c.env.sql, t.id)).toBe(true);
  });

  it("refuses: no session, an API key, an ordinary company, another test company's ask and request", async () => {
    const s = await started(), other = await started(), cfo = newKey();
    expect((await c.req("POST", "/v1/try/agents/pay", { body: { kind: "within" } })).status).toBe(401);
    const t = await c.tenant("acme");
    for (const key of [t.key, t.session]) expect((await c.req("POST", "/v1/try/agents/passport/draft", { key, body: pub(cfo) })).json).toMatchObject({ code: "try_only" });
    await passport(s, cfo);
    const over = await req(s, "POST", "/v1/try/agents/pay", { kind: "over" });
    const ask = (over.json.answer as { ask_id: string }).ask_id;
    expect((await req(other, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, "x") })).status).toBe(404);
    // Another company's request through this company: its passport is not this company's.
    expect((await req(other, "POST", "/v1/try/agents/pay/again", { request: over.json.request, signature: over.json.signature })).json).toMatchObject({ answer: { ok: false, code: "not_found" } });
    // The demo's agent exists for a test company only.
    expect(() => demoAgent("s", "t_ordinary")).toThrow(/test company/);
  });

  it("refuses: a signature over anything else (and drops the key it stored), another person's key, a changed request, a second passport, a bad body", async () => {
    const s = await started(), cfo = newKey();
    const d = await req(s, "POST", "/v1/try/agents/passport/draft", pub(cfo));
    const sha = d.json.sha256 as string;
    // Over the approval challenge, not the passport's: refused, and the key stored with the draft is gone.
    const wrong = await req(s, "POST", "/v1/try/agents/passport", { body: d.json.body, assertion: cloudAssertion(cfo, approvalChallengeOf(sha)) });
    expect(wrong.json).toMatchObject({ code: "cfo_signature" });
    expect(await c.env.sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ? AND credential_id = ?", [s.tenant, cfo.credential_id])).toBeFalsy();
    // Another key's signature over the right challenge: refused.
    const d2 = await req(s, "POST", "/v1/try/agents/passport/draft", pub(cfo));
    const stranger = newKey();
    expect((await req(s, "POST", "/v1/try/agents/passport", { body: d2.json.body, assertion: cloudAssertion(stranger, passportChallenge(d2.json.sha256 as string)) })).json).toMatchObject({ code: "cfo_signature" });
    // One changed cent in the body.
    const d3 = await req(s, "POST", "/v1/try/agents/passport/draft", pub(cfo));
    const b3 = d3.json.body as { mandate: { per_payment_cents: number } };
    expect((await req(s, "POST", "/v1/try/agents/passport", { body: { ...b3, mandate: { ...b3.mandate, per_payment_cents: b3.mandate.per_payment_cents + 1 } }, assertion: cloudAssertion(cfo, passportChallenge(d3.json.sha256 as string)) })).json).toMatchObject({ code: "cfo_signature" });

    await passport(s, cfo);
    expect((await req(s, "POST", "/v1/try/agents/passport/draft", pub(newKey()))).json).toMatchObject({ code: "already_issued" });
    const within = await req(s, "POST", "/v1/try/agents/pay", { kind: "within" });
    const req0 = within.json.request as { amount_cents: number; nonce: string };
    expect((await req(s, "POST", "/v1/try/agents/pay/again", { request: { ...req0, amount_cents: req0.amount_cents + 1, nonce: `${req0.nonce}x` }, signature: within.json.signature })).json).toMatchObject({ answer: { ok: false, code: expect.stringMatching(/^request_/) } });
    expect((await req(s, "POST", "/v1/try/agents/pay", { kind: "lots" })).status).toBe(400);
    expect((await req(s, "POST", "/v1/try/agents/pay", { kind: "within", amount_cents: 1 })).status).toBe(400);
    expect((await req(s, "POST", "/v1/try/agents/passport/draft", { credential_id: "short", x: "a", y: "b" })).status).toBe(400);
    expect((await req(s, "POST", "/v1/try/agents/asks/nope/approve", { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, "x") })).status).toBe(404);
  });

  it("refuses a pay before a passport, and past the company's limit", async () => {
    const s = await started();
    expect((await req(s, "POST", "/v1/try/agents/pay", { kind: "within" })).json).toMatchObject({ code: "no_passport" });
    await passport(s, newKey());
    let last = 0;
    for (let i = 0; i < PAYS_PER_COMPANY + 1; i++) last = (await req(s, "POST", "/v1/try/agents/pay", { kind: "within" })).status;
    expect(last).toBe(429);
  }, 60_000);

  it("lists every route in the try-only gate and the route table", () => {
    for (const r of ["GET /v1/try/agents", "POST /v1/try/agents/passport/draft", "POST /v1/try/agents/passport", "POST /v1/try/agents/pay", "POST /v1/try/agents/pay/again", "POST /v1/try/agents/asks/{id}/approve"]) {
      expect(TRY_ROUTES).toContain(r);
      expect(ROUTES.some((x) => `${x.method} ${x.path}` === r)).toBe(true);
    }
  });
});
