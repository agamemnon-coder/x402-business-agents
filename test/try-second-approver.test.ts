// The hands-on demo's second approver from another browser session (cloud/src/try/agentsDemo.ts, 13 Dec 2026; the
// owner: "at the 2 passkeys of A2A I could just make my own twice, so that already bypasses it"). After the test CFO's
// approval, the CFO's session asks for an invite (a one-time token, kept hashed, bound to the test company and the ask);
// another browser session opens it once, makes its own passkey and signs. Refused: the CFO's own session, the browser
// that made the invite, no token, a wrong token, a used token, an expired token, another company's token, the CFO's
// passkey (by id and by public key), the same passkey twice, as: second through the CFO's route. And the honest way on
// for a visitor with no second device: the test company's rule switched to the CFO alone (POST /v1/try/agents/rule),
// recorded as one person; without the switch the CFO alone is refused; the switch is per test company and for test
// companies only.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalChallengeOf, passportChallenge } from "../src/agentpass/passport.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { sha256Hex } from "../cloud/src/crypto.js";
import { approveAsk } from "../cloud/src/agentPassRoutes.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { TRY_ROUTES } from "../cloud/src/try/gate.js";
import { ROUTES } from "../cloud/src/app.js";
import { CFO_ALONE_LINE, CFO_MARK_COOKIE, DEMO, INVITE_MINUTES, SECOND_APPROVER_NAME, SECOND_SESSION_MINUTES } from "../cloud/src/try/agentsDemo.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { ADMIN_TOKEN, cloudAssertion, ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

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
  useCloudPqSecret("try-second-approver-test-secret-not-a-real-one-0123456789");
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
/** The phone: no session of the company, its own address. */
let phoneIp = 1;
const phone = (path: string, body: unknown, headers: Record<string, string> = {}) => c.req("POST", path, { key: null, body, headers: { "cf-connecting-ip": `203.0.113.${phoneIp++ % 250}`, ...headers } });

/** A test company with its passport issued and one over-limit ask the test CFO approved first. */
async function askedAndFirst(): Promise<{ s: Started; cfo: Key; ask: string; sha: string; challenge: string }> {
  const s = await started(), cfo = newKey();
  const d = await req(s, "POST", "/v1/try/agents/passport/draft", pub(cfo));
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const r = await req(s, "POST", "/v1/try/agents/passport", { body: d.json.body, assertion: cloudAssertion(cfo, passportChallenge(d.json.sha256 as string)) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const over = await req(s, "POST", "/v1/try/agents/pay", { kind: "over" });
  const a = over.json.answer as { ask_id: string; request_sha256: string };
  const challenge = approvalChallengeOf(a.request_sha256);
  const first = await req(s, "POST", `/v1/try/agents/asks/${a.ask_id}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) });
  expect(first.json, JSON.stringify(first.json)).toMatchObject({ status: "first_approved" });
  return { s, cfo, ask: a.ask_id, sha: a.request_sha256, challenge };
}
interface Invite { tenant: string; ask_id: string; invite: string; mark: string; url: string }
async function invite(s: Started, ask: string): Promise<Invite> {
  const r = await req(s, "POST", `/v1/try/agents/asks/${ask}/invite`, {});
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const url = r.json.url as string;
  const m = /^https:\/\/cloud\.test\/try#second=(t_try_[0-9a-f]{16})\.(ask_[0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(url);
  expect(m, url).toBeTruthy();
  const cookie = r.res.headers.get("set-cookie") ?? "";
  expect(cookie).toMatch(new RegExp(`^${CFO_MARK_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=\\d+; HttpOnly; Secure; SameSite=Strict$`));
  expect(r.json).toMatchObject({ approver: SECOND_APPROVER_NAME, qr: { size: expect.any(Number), d: expect.stringMatching(/^M/) } });
  return { tenant: m![1]!, ask_id: m![2]!, invite: m![3]!, mark: cookie.split(";")[0]!.split("=")[1]!, url };
}
const open = (i: Invite, headers: Record<string, string> = {}) => phone("/v1/try/second/open", { tenant: i.tenant, ask_id: i.ask_id, invite: i.invite }, headers);
const approve = (i: Invite, session: string, k: Key, challenge: string, headers: Record<string, string> = {}) =>
  phone("/v1/try/second/approve", { tenant: i.tenant, ask_id: i.ask_id, session, ...pub(k), assertion: cloudAssertion(k, challenge) }, headers);
const credsOf = (tenant: string) => c.env.sql.all<{ credential_id: string; user_id: string }>("SELECT credential_id, user_id FROM credentials WHERE tenant_id = ?", [tenant]);

describe("the second approver from another browser session", () => {
  it("invite, opened once in another session, its own passkey signs: approved, then the request goes once", async () => {
    const { s, ask, sha, challenge } = await askedAndFirst();
    const i = await invite(s, ask);
    // Only hashes are kept.
    const row = await c.env.sql.first<{ token_sha256: string; mark_sha256: string }>("SELECT token_sha256, mark_sha256 FROM try_second_invites WHERE tenant_id = ? AND ask_id = ?", [s.tenant, ask]);
    expect(row).toEqual({ token_sha256: await sha256Hex(i.invite), mark_sha256: await sha256Hex(i.mark) });
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM try_second_invites"))).not.toContain(i.invite);

    const o = await open(i);
    expect(o.status, JSON.stringify(o.json)).toBe(200);
    expect(o.json).toMatchObject({ approver: SECOND_APPROVER_NAME, ask: { id: ask, amount_cents: DEMO.overCents, currency: "EUR", payee: DEMO.shop, request_sha256: sha, challenge } });
    const session = o.json.session as string;
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM try_second_invites"))).not.toContain(session);

    const second = newKey();
    const ok = await approve(i, session, second, challenge);
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ ask_id: ask, status: "approved" });
    const pay = (await req(s, "GET", "/v1/try/agents")).json as { asks: { id: string; status: string }[] };
    expect(pay.asks[0]).toMatchObject({ id: ask, status: "approved" });
    const decided = await c.env.sql.first<{ first_by: string; decided_by: string }>("SELECT first_by, decided_by FROM agent_spend_asks WHERE tenant_id = ? AND id = ?", [s.tenant, ask]);
    expect(decided!.first_by).toMatch(/^u_trycfo_/);
    expect(decided!.decided_by).toMatch(/^u_trysecond_/);
    const people = await c.env.sql.all<{ display_name: string }>("SELECT display_name FROM users WHERE tenant_id = ? AND id = ?", [s.tenant, decided!.decided_by]);
    expect(people).toEqual([{ display_name: SECOND_APPROVER_NAME }]);
  }, 30_000);

  it("refuses the CFO's own session, at the open and at the approval, and as: second through the CFO's route", async () => {
    const { s, cfo, ask, challenge } = await askedAndFirst();
    const i = await invite(s, ask);
    const bearer = { authorization: `Bearer ${s.session}` };
    expect((await open(i, bearer)).json).toMatchObject({ code: "same_session" });
    // The invite was not used up by the refusal: another session opens it.
    const o = await open(i);
    expect(o.status).toBe(200);
    expect((await approve(i, o.json.session as string, newKey(), challenge, bearer)).json).toMatchObject({ code: "same_session" });
    // The old way, the CFO's session holding the second passkey: refused, and nothing stored.
    const second = newKey();
    expect((await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "second", credential_id: second.credential_id, assertion: cloudAssertion(second, challenge) })).json).toMatchObject({ code: "second_elsewhere" });
    expect((await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "second", ...pub(second), assertion: cloudAssertion(second, challenge) })).status).toBe(400);
    // The CFO's own key through the CFO's route a second time: one person, refused.
    expect((await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) })).json).toMatchObject({ code: "same_person" });
    expect((await credsOf(s.tenant)).map((k) => k.credential_id)).toEqual([cfo.credential_id]);
  }, 30_000);

  it("refuses the browser that made the invite (its mark), at the open and at the approval", async () => {
    const { s, ask, challenge } = await askedAndFirst();
    const i = await invite(s, ask);
    const cookie = { cookie: `other=1; ${CFO_MARK_COOKIE}=${i.mark}` };
    expect((await open(i, cookie)).json).toMatchObject({ code: "same_browser" });
    const o = await open(i);
    expect((await approve(i, o.json.session as string, newKey(), challenge, cookie)).json).toMatchObject({ code: "same_browser" });
    // Another mark (another invite's browser) is not this one.
    expect((await approve(i, o.json.session as string, newKey(), challenge, { cookie: `${CFO_MARK_COOKIE}=${"A".repeat(43)}` })).json).toMatchObject({ status: "approved" });
  }, 30_000);

  it("refuses no token, a wrong token, a used token, an expired token, and the invite before the CFO's approval", async () => {
    const { s, ask, challenge } = await askedAndFirst();
    const i = await invite(s, ask);
    expect((await phone("/v1/try/second/open", { tenant: i.tenant, ask_id: i.ask_id })).status).toBe(400);
    expect((await phone("/v1/try/second/open", { tenant: i.tenant, ask_id: i.ask_id, invite: "" })).status).toBe(400);
    expect((await open({ ...i, invite: "B".repeat(43) })).json).toMatchObject({ code: "invite_unknown" });
    // No session, a wrong session: refused.
    expect((await phone("/v1/try/second/approve", { tenant: i.tenant, ask_id: i.ask_id, ...pub(newKey()), assertion: cloudAssertion(newKey(), challenge) })).status).toBe(400);
    expect((await approve(i, "C".repeat(43), newKey(), challenge)).json).toMatchObject({ code: "second_session" });
    // Opened once: a second open is refused, whoever asks.
    const o = await open(i);
    expect(o.status).toBe(200);
    expect((await open(i)).json).toMatchObject({ code: "invite_used" });
    // Signed once: the same session again is refused, with another new key too.
    expect((await approve(i, o.json.session as string, newKey(), challenge)).json).toMatchObject({ status: "approved" });
    expect((await approve(i, o.json.session as string, newKey(), challenge)).json).toMatchObject({ code: "invite_used" });

    // Expired: an invite past its 10 minutes, and a second session past its own.
    const t = await askedAndFirst();
    const late = await invite(t.s, t.ask);
    const was = c.clock.now;
    c.clock.now = new Date(was.getTime() + (INVITE_MINUTES * 60 + 1) * 1000);
    expect((await open(late)).json).toMatchObject({ code: "invite_expired" });
    c.clock.now = was;
    const late2 = await invite(t.s, t.ask);
    // A new invite ends the earlier one (it would be expired anyway): only one is open.
    const o2 = await open(late2);
    expect(o2.status).toBe(200);
    c.clock.now = new Date(was.getTime() + (SECOND_SESSION_MINUTES * 60 + 1) * 1000);
    expect((await approve(late2, o2.json.session as string, newKey(), t.challenge)).json).toMatchObject({ code: "invite_expired" });
    c.clock.now = was;

    // Before the CFO's approval there is nothing to invite to.
    const u = await started(), cfo = newKey();
    const d = await req(u, "POST", "/v1/try/agents/passport/draft", pub(cfo));
    await req(u, "POST", "/v1/try/agents/passport", { body: d.json.body, assertion: cloudAssertion(cfo, passportChallenge(d.json.sha256 as string)) });
    const over = await req(u, "POST", "/v1/try/agents/pay", { kind: "over" });
    expect((await req(u, "POST", `/v1/try/agents/asks/${(over.json.answer as { ask_id: string }).ask_id}/invite`, {})).json).toMatchObject({ code: "cfo_first" });
  }, 60_000);

  it("refuses an earlier invite once a new one was made for the ask", async () => {
    const { s, ask } = await askedAndFirst();
    const first = await invite(s, ask);
    await invite(s, ask);
    expect((await open(first)).json).toMatchObject({ code: "invite_expired" });
  }, 30_000);

  it("refuses the CFO's passkey (by its id and by its public key) and the same passkey twice", async () => {
    const { s, cfo, ask, challenge } = await askedAndFirst();
    const i = await invite(s, ask);
    const o = await open(i);
    const session = o.json.session as string;
    expect((await approve(i, session, cfo, challenge)).json).toMatchObject({ code: "cfo_passkey" });
    // The CFO's key under a new id: refused by its public key.
    expect((await approve(i, session, { ...cfo, credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") }, challenge)).json).toMatchObject({ code: "cfo_passkey" });
    // A signature over anything else: refused, the invite and the key released (nothing kept).
    const second = newKey();
    expect((await phone("/v1/try/second/approve", { tenant: i.tenant, ask_id: i.ask_id, session, ...pub(second), assertion: cloudAssertion(second, approvalChallengeOf("0".repeat(64))) })).json).toMatchObject({ code: "cfo_signature" });
    expect((await credsOf(s.tenant)).map((k) => k.credential_id)).toEqual([cfo.credential_id]);
    expect((await approve(i, session, second, challenge)).json).toMatchObject({ status: "approved" });

    // The same second passkey on the next ask (a new invite, a new session): refused, it signed before.
    const over = await req(s, "POST", "/v1/try/agents/pay", { kind: "over" });
    const a2 = over.json.answer as { ask_id: string; request_sha256: string };
    const ch2 = approvalChallengeOf(a2.request_sha256);
    expect((await req(s, "POST", `/v1/try/agents/asks/${a2.ask_id}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, ch2) })).json).toMatchObject({ status: "first_approved" });
    const i2 = await invite(s, a2.ask_id);
    const o2 = await open(i2);
    expect((await approve(i2, o2.json.session as string, second, ch2)).json).toMatchObject({ code: "passkey_used" });
    expect((await approve(i2, o2.json.session as string, newKey(), ch2)).json).toMatchObject({ status: "approved" });
  }, 60_000);

  it("refuses another company's token: an invite opens for its own company and ask only", async () => {
    const a = await askedAndFirst(), b = await askedAndFirst();
    const ia = await invite(a.s, a.ask);
    // A's token named under B's company or B's ask: unknown.
    expect((await open({ ...ia, tenant: b.s.tenant })).json).toMatchObject({ code: "invite_unknown" });
    expect((await open({ ...ia, tenant: b.s.tenant, ask_id: b.ask })).json).toMatchObject({ code: "invite_unknown" });
    expect((await open({ ...ia, ask_id: b.ask })).json).toMatchObject({ code: "invite_unknown" });
    // A's second session against B's ask: unknown; B's visitor cannot invite to A's ask.
    const oa = await open(ia);
    expect((await approve({ ...ia, tenant: b.s.tenant, ask_id: b.ask }, oa.json.session as string, newKey(), b.challenge)).json).toMatchObject({ code: "second_session" });
    expect((await req(b.s, "POST", `/v1/try/agents/asks/${a.ask}/invite`, {})).status).toBe(404);
    // B's own session is not A's: it may open A's invite as another session (it is another browser session), but cannot
    // approve B's ask with A's invite. A's ask is approved through A's invite only.
    expect((await approve(ia, oa.json.session as string, newKey(), a.challenge, { authorization: `Bearer ${b.s.session}` })).json).toMatchObject({ status: "approved" });
    const bAsk = await c.env.sql.first<{ status: string }>("SELECT status FROM agent_spend_asks WHERE tenant_id = ? AND id = ?", [b.s.tenant, b.ask]);
    expect(bAsk).toEqual({ status: "first_approved" });
    // An ordinary company's id is never a test company's invite.
    expect((await phone("/v1/try/second/open", { tenant: "t_ordinary0000", ask_id: a.ask, invite: ia.invite })).status).toBe(400);
  }, 60_000);

  it("is on the hands-on deployment only, passed on by the site, and listed in the try gate", async () => {
    const plain = testCloud({});
    clouds.push(plain);
    expect((await plain.req("POST", "/v1/try/second/open", { body: { tenant: "t_try_0123456789abcdef", ask_id: `ask_${"0".repeat(32)}`, invite: "A".repeat(43) } })).status).toBe(404);
    for (const r of ["POST /v1/try/agents/asks/{id}/invite", "POST /v1/try/agents/rule"]) expect(TRY_ROUTES).toContain(r);
    for (const r of ["POST /v1/try/agents/asks/{id}/invite", "POST /v1/try/agents/rule", "POST /v1/try/second/open", "POST /v1/try/second/approve"]) expect(ROUTES.some((x) => `${x.method} ${x.path}` === r), r).toBe(true);
    for (const p of [`/v1/try/agents/asks/ask_${"0".repeat(32)}/invite`, "/v1/try/agents/rule", "/v1/try/second/open", "/v1/try/second/approve"]) expect(isTryEngineRequest("POST", p), p).toBe(true);
    expect(isTryEngineRequest("GET", "/v1/try/second/open")).toBe(false);
    expect(ORIGIN).toBe("https://cloud.test");
  });
});

describe("one passkey: the test company's rule switched to the CFO alone", () => {
  it("without the switch the CFO alone is refused; with it, the CFO's one signature approves, recorded as one person", async () => {
    const { s, cfo, ask, challenge } = await askedAndFirst();
    // Without the switch: the CFO's second signature is refused (four eyes).
    expect((await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) })).json).toMatchObject({ code: "same_person" });
    expect((await req(s, "GET", "/v1/try/agents")).json).toMatchObject({ rule: { asks: "two_people" } });
    // The switch: recorded, said plainly.
    const sw = await req(s, "POST", "/v1/try/agents/rule", { asks: "cfo_alone" });
    expect(sw.json).toMatchObject({ rule: "cfo_alone", since: c.clock.now.toISOString(), line: CFO_ALONE_LINE });
    expect(await c.env.sql.first("SELECT id, set_by FROM try_ask_rules WHERE tenant_id = ?", [s.tenant])).toEqual({ id: "asks", set_by: expect.stringMatching(/^u_visitor_/) });
    expect((await req(s, "GET", "/v1/try/agents")).json).toMatchObject({ rule: { asks: "cfo_alone", line: CFO_ALONE_LINE } });
    // A signature over anything else is still refused.
    expect((await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, approvalChallengeOf("1".repeat(64))) })).json).toMatchObject({ code: "cfo_signature" });
    const ok = await req(s, "POST", `/v1/try/agents/asks/${ask}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, challenge) });
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "approved", rule: "cfo_alone", approved_by: [expect.stringMatching(/^u_trycfo_/)] });
    const row = await c.env.sql.first<{ first_by: string; decided_by: string }>("SELECT first_by, decided_by FROM agent_spend_asks WHERE tenant_id = ? AND id = ?", [s.tenant, ask]);
    expect(row!.decided_by).toBe(row!.first_by);
    // No second person was made up.
    expect(await c.env.sql.first("SELECT 1 AS x FROM users WHERE tenant_id = ? AND id LIKE 'u_trysecond_%'", [s.tenant])).toBeFalsy();
    // A new ask under the rule: the CFO's one signature approves it at once.
    const over = await req(s, "POST", "/v1/try/agents/pay", { kind: "over" });
    const a2 = over.json.answer as { ask_id: string; request_sha256: string };
    const one = await req(s, "POST", `/v1/try/agents/asks/${a2.ask_id}/approve`, { as: "cfo", credential_id: cfo.credential_id, assertion: cloudAssertion(cfo, approvalChallengeOf(a2.request_sha256)) });
    expect(one.json).toMatchObject({ status: "approved", rule: "cfo_alone" });
    const go = await req(s, "POST", "/v1/try/agents/pay/again", { request: over.json.request, signature: over.json.signature });
    expect(go.json).toMatchObject({ answer: { ok: true, decision: "cfo_approved", charge: { amount_cents: DEMO.overCents } } });
  }, 60_000);

  it("is per test company: another company's switch does not change this one's rule", async () => {
    const a = await askedAndFirst(), b = await started();
    expect((await req(b, "POST", "/v1/try/agents/rule", { asks: "cfo_alone" })).status).toBe(200);
    expect((await req(a.s, "POST", `/v1/try/agents/asks/${a.ask}/approve`, { as: "cfo", credential_id: a.cfo.credential_id, assertion: cloudAssertion(a.cfo, a.challenge) })).json).toMatchObject({ code: "same_person" });
    expect(await c.env.sql.first("SELECT 1 AS x FROM try_ask_rules WHERE tenant_id = ?", [a.s.tenant])).toBeFalsy();
    // B's session cannot approve A's ask under B's rule.
    expect((await req(b, "POST", `/v1/try/agents/asks/${a.ask}/approve`, { as: "cfo", credential_id: a.cfo.credential_id, assertion: cloudAssertion(a.cfo, a.challenge) })).status).toBe(404);
    // Only that one value; nothing else in the body.
    expect((await req(b, "POST", "/v1/try/agents/rule", { asks: "nobody" })).status).toBe(400);
    expect((await req(b, "POST", "/v1/try/agents/rule", { asks: "cfo_alone", tenant: a.s.tenant })).status).toBe(400);
  }, 60_000);

  it("is for test companies only: an ordinary company cannot switch it, and approveAsk refuses the CFO alone outside one", async () => {
    const t = await c.tenant("acme");
    for (const key of [t.key, t.session]) expect((await c.req("POST", "/v1/try/agents/rule", { key, body: { asks: "cfo_alone" } })).json).toMatchObject({ code: "try_only" });
    // The approval itself: the CFO-alone rule asked for an ordinary company's ask is refused before anything is read.
    const db = new TenantDb(c.env.sql, t.id);
    const ctx = { url: new URL(`${ORIGIN}/v1/agents/asks/x/approve`), params: [], db, now: c.clock.now, env: { sql: c.env.sql, origin: ORIGIN, rpId: "cloud.test" },
      caller: { tenantId: t.id, kind: "session" as const, principal: "u_cfo", scopes: new Set(["read", "approve"]) as Set<never>, role: "cfo" as const, user: "u_cfo" } };
    await expect(approveAsk(ctx as never, `ask_${"0".repeat(32)}`, async () => { throw new Error("must not read"); }, async () => null, { cfoAlone: true })).rejects.toMatchObject({ code: "four_eyes" });
    // A test company's owner (not its CFO) is refused the rule too, and so is a handle on another company.
    const s = await started();
    const own = { ...ctx, db: new TenantDb(c.env.sql, s.tenant), caller: { ...ctx.caller, tenantId: s.tenant, role: "owner" as const } };
    await expect(approveAsk(own as never, `ask_${"0".repeat(32)}`, async () => { throw new Error("must not read"); }, async () => null, { cfoAlone: true })).rejects.toMatchObject({ code: "four_eyes" });
    const cross = { ...ctx, db, caller: { ...ctx.caller, tenantId: s.tenant } };
    await expect(approveAsk(cross as never, `ask_${"0".repeat(32)}`, async () => { throw new Error("must not read"); }, async () => null, { cfoAlone: true })).rejects.toMatchObject({ code: "four_eyes" });
  }, 30_000);
});
