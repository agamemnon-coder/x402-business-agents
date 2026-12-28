// Taking the CFO's say away (cloud/src/cfoGone.ts, cfoStop.ts, eraseNow.ts; 24 and 26 Dec 2026). One owner erases the
// company's last CFO and then approves alone, with the approval key made before the CFO came: that waits 72 hours, with
// one owner and with two alike. The CFO keeps their place in those hours, is told at every address, and stops it with
// their own passkey, also when an owner shut them out first. The roads round it, a CFO of the owner's own, another role,
// a passkey taken away, wait as long and are stopped the same way. Honest: after the wait it works; another CFO who
// signs, or never having had one, changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { passportChallenge, passportSha256, signSpend, type PassportBody } from "../src/agentpass/passport.js";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { eraseUser } from "../cloud/src/privacy.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { cfoStopPage } from "../cloud/src/cfoStop.js";
import { cfoStopChallengeOf, signInChallengeOf } from "../src/lib/challengeDomain.js";
import { addPasskey, addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

vi.setConfig({ testTimeout: 60_000 });
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
type Who = { session: string; passkey: TestTenant["ownerPasskey"] };
const SLUG = "cfo-gone", HOUR = 60 * 60_000;
let c: TestCloud, A: TestTenant, counter = 0;
const mails: { to: string; subject: string; text: string }[] = [];
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { mails.push(m as never); return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } };

beforeEach(async () => {
  mails.length = 0;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true });
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant(SLUG);
  expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
}, 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

const owner = (): Who => ({ session: A.session, passkey: A.ownerPasskey });
async function later(ms: number): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  c.clock.now = new Date(c.clock.now.getTime() + ms);
  await landLeaves(c.env, c.clock.now);
  A.session = await signIn(c, SLUG, A.ownerPasskey);
}
const as = async (w: Who, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
async function approvalKey(w: Who, by?: FakeAuthenticator): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator("platform");
  const s = await as(w, "POST", "/v1/engine/passkey/start");
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  const body = { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
  let f = await as(w, "POST", "/v1/engine/passkey/finish", body);
  if (by && f.json.endorse) f = await as(w, "POST", "/v1/engine/passkey/finish", { ...body, endorsement: by.sign({ challenge: (f.json.endorse as { challenge: string }).challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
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
const statusOf = async (id: string) => ((await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal).status;
const erase = (p: { id: string }, by: Who = owner()) => as(by, "POST", `/v1/users/${p.id}/erase`);
/** The page /cfo-stop: this passkey, no session. `tag`: signed as another ceremony's. */
async function stop(p: TestPerson["passkey"], o: { tag?: "signin"; challenge?: Record<string, unknown> } = {}) {
  const ch = o.challenge ?? (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
  return c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: ch.challenge_id, credential_id: p.credential_id, assertion: cloudAssertion(p, await (o.tag ? signInChallengeOf : cfoStopChallengeOf)(ch.challenge as string)) } });
}
/** An erasure that did not wait: one from before 26 Dec 2026, or a database put back in time. Its own 72 hours still hold (ownersWait). */
async function goneAtOnce(p: { id: string }): Promise<void> {
  await eraseUser(c.env.sql, A.id, p.id, A.owner, c.clock.now, A.owner);
  await c.env.engine!(A.id).forgetPasskey(p.id);
}
const waits = async (session = A.session) => (await c.req("GET", "/v1/waiting", { key: session })).json.items as { id: string; kind: string; starts_at: string; can_confirm: boolean }[];
const erased = async (id: string) => (await c.env.sql.first<{ e: string | null }>("SELECT erased_at AS e FROM users WHERE id = ?", [id]))!.e;
const me = async (session = A.session) => (await c.req("GET", "/v1/me", { key: session })).json as { approves: unknown; approves_from?: string };

describe("an owner erases the last CFO and approves alone", () => {
  it("waits 72 hours: until then the CFO is there and signs, and the owner's payment and policy change are refused; after them it works", async () => {
    const phone = await approvalKey(owner());
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const r = await erase(cfo);
    expect([r.status, r.json.waits_until], JSON.stringify(r.json)).toEqual([202, "2026-11-11T12:00:00.000Z"]);
    expect(await me(cfo.session)).toMatchObject({ approves: "cfo" });
    const p = await filed();
    const policy = await as(owner(), "POST", "/v1/engine/policy/cooldown", { minutes: 5 });
    expect(policy.status, JSON.stringify(policy.json)).toBeLessThan(300);
    for (const q of [p, policy.json.proposal as Proposal]) {
      expect((await approve(A.session, phone, q)).status).toBe(403);
      expect(await statusOf(q.id)).toBe("PENDING_APPROVAL");
    }
    // A second request while one runs.
    expect((await erase(cfo)).status).toBe(409);
    expect(await waits()).toHaveLength(1);
    await later(72 * HOUR - 60_000);
    expect(await erased(cfo.id)).toBeNull();
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
    await later(60_000);
    expect(await erased(cfo.id)).not.toBeNull();
    expect(await me()).toMatchObject({ approves: "owner_without_cfo" });
    const ok = await approve(A.session, phone, await filed());
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "approved" });
  });

  it("the CFO hears of it at once at every address on record, with when and how to stop it; every owner hears it too, and the CFO once more when it is done", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/profile`, { email: "cleo@example.com" })).status).toBe(200);
    expect((await as(owner(), "POST", `/v1/users/${A.owner}/profile`, { email: "olivia@example.com" })).status).toBe(200);
    await c.env.sql.run("INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, linked_at) VALUES (?, 'google', 'https://accounts.google.com', 's-1', ?, 'cleo.private@example.com', ?)", [A.id, cfo.id, c.clock.now.toISOString()]);
    mails.length = 0;
    expect((await erase(cfo)).json).toMatchObject({ cfo_told: "sent" });
    const toCleo = mails.filter((m) => m.subject === "[Purser] An owner asked to remove you as CFO");
    expect(toCleo.map((m) => m.to).sort()).toEqual(["cleo.private@example.com", "cleo@example.com"]);
    for (const m of toCleo) {
      expect(m.text).toMatch(/happens at 2026-11-11 12:00 UTC/);
      expect(m.text).toMatch(/\/cfo-stop/);
      expect(m.text).not.toMatch(/https?:/);
    }
    expect(mails.filter((m) => m.to === "olivia@example.com").map((m) => m.subject)).toEqual(["[Purser] The CFO is removed in 72 hours"]);
    mails.length = 0;
    await later(72 * HOUR);
    expect(mails.filter((m) => m.subject === "[Purser] You were removed as CFO").map((m) => m.to).sort()).toEqual(["cleo.private@example.com", "cleo@example.com"]);
    expect((await c.env.sql.first<{ email: string | null }>("SELECT email FROM users WHERE id = ?", [cfo.id]))!.email).toBeNull();
    const rows = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'cfo.none_left'", [A.id]);
    expect(rows.map((r) => JSON.parse(r.detail_json) as unknown)).toEqual([{ person: cfo.id, by_user: A.owner, asked_at: "2026-11-08T12:00:00.000Z" }]);
    // Erased again: no new wait and no second mail.
    mails.length = 0;
    expect((await erase(cfo)).status).toBe(409);
    expect(mails.filter((m) => m.to.startsWith("cleo"))).toEqual([]);
  });

  it("two owners together wait as long: nobody confirms it sooner", async () => {
    const phone = await approvalKey(owner());
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    await later(73 * HOUR);
    bea.session = await signIn(c, SLUG, bea.passkey);
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), r = await erase(cfo);
    expect((await as(bea, "POST", "/v1/security/cfo-gone/confirm")).status).toBe(404);
    expect((await erase(cfo, bea)).status).toBe(409);
    const [item] = await waits(bea.session);
    expect(item).toMatchObject({ id: r.json.waits, kind: "removal", can_confirm: false });
    const sure = await as(bea, "POST", `/v1/waiting/${item!.id}/confirm`, { credential_id: bea.passkey.credential_id, assertion: cloudAssertion(bea.passkey, "AAAA") });
    expect([sure.status, sure.json.code]).toEqual([409, "waits_72_hours"]);
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
    expect(await erased(cfo.id)).toBeNull();
  });
});

describe("the CFO stops it with their own passkey", () => {
  it("signed in, or on the page without a sign-in; then nothing happens after the 72 hours, and asked again it waits anew", async () => {
    const phone = await approvalKey(owner()), cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await later(HOUR);
    await erase(cfo);
    cfo.session = await signIn(c, SLUG, cfo.passkey);
    const [item] = await waits(cfo.session);
    expect((await c.req("POST", `/v1/waiting/${item!.id}/stop`, { key: cfo.session })).status).toBe(200);
    expect((await c.req("POST", `/v1/waiting/${item!.id}/stop`, { key: cfo.session })).status).toBe(404);
    expect((await erase(cfo)).status).toBe(202);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
    expect(await waits()).toEqual([]);
    await later(73 * HOUR);
    expect(await erased(cfo.id)).toBeNull();
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
    const kinds = (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'cfo.%' ORDER BY at, kind", [A.id])).map((x) => x.kind);
    expect(kinds).toEqual(["cfo.leaves", "cfo.leaves", "cfo.leaves_stopped", "cfo.leaves_stopped"]);
  });

  it("also when the owner first deactivates them, or takes their passkey away and puts one of their own there", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const mine = await addPasskey(c, SLUG, A.session, cfo.id);
    expect((await as(owner(), "DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`)).status).toBe(200);
    await later(HOUR);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect((await erase(cfo)).status).toBe(202);
    await expect(signIn(c, SLUG, cfo.passkey)).rejects.toThrow();
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
    await later(73 * HOUR);
    expect(await erased(cfo.id)).toBeNull();
    // Nothing of the passkey is left once the person is erased.
    expect((await erase(cfo)).status).toBe(202);
    await later(73 * HOUR);
    expect(await erased(cfo.id)).not.toBeNull();
    expect(await c.env.sql.all("SELECT * FROM cfo_old_passkeys", [])).toEqual([]);
    expect((await stop(cfo.passkey)).status).toBe(401);
    expect((await stop(mine)).status).toBe(401);
  });

  it("refused, always the same 401: an owner's passkey, another company's CFO, a sign-in's signature, one sent twice, a passkey made after it was asked for, too late", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const B = await c.tenant("other-co"), other = await addPerson(c, "other-co", B.session, "cfo", "Otto CFO");
    await later(HOUR);
    await erase(cfo);
    const no = async (r: ReturnType<typeof stop>) => { const x = await r; expect([x.status, x.json.error]).toEqual([401, "the sign-in did not work: check the company address and use a passkey made for this company"]); };
    await no(stop(A.ownerPasskey));
    await no(stop(cfo.passkey, { tag: "signin" }));
    // Another company's CFO is a CFO, and stops nothing here.
    expect((await stop(other.passkey)).json).toEqual({ removal: false, keys: 0 });
    // A challenge of a sign-in is none of this page's, and one of this page signs nobody in.
    const signin = (await c.req("POST", "/v1/auth/challenge", { body: {} })).json, page = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
    expect((await stop(cfo.passkey, { challenge: signin })).status).toBe(401);
    expect((await c.req("POST", "/v1/auth/login", { body: { challenge_id: page.challenge_id, credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, await signInChallengeOf(page.challenge as string)) } })).status).toBe(401);
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const late = await addPasskey(c, SLUG, A.session, cfo.id);
    expect((await stop(late)).json).toEqual({ removal: false, keys: 0 });
    expect(await waits()).toHaveLength(1);
    const used = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
    expect((await stop(cfo.passkey, { challenge: used })).json).toMatchObject({ removal: true });
    await erase(cfo);
    expect((await stop(cfo.passkey, { challenge: used })).status).toBe(401);
    expect(await waits()).toHaveLength(1);
    await later(72 * HOUR);
    expect((await stop(cfo.passkey)).status).toBe(401);
  });

  it("the page is a page of its own: Dutch or English, one script under a nonce, nothing else loaded", async () => {
    for (const [lang, says] of [["nl-NL,nl;q=0.9", "Neemt iemand jouw plek als CFO in?"], ["en", "Is someone taking your place as CFO?"]] as const) {
      const r = await c.fetch(`${ORIGIN}/cfo-stop`, { headers: { "accept-language": lang } }), html = await r.text();
      expect(r.status).toBe(200);
      expect(html).toContain(says);
      expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'; script-src 'nonce-[^']+'; .*frame-ancestors 'none'/);
    }
    expect(cfoStopPage("n", { rpId: "app.example", nl: false })).toContain("purser/cfo-stop/v1");
  });
});

describe("the roads round it", () => {
  it("another role: refused while no other CFO signs, also when the owner added one of their own", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    const role = () => as(owner(), "POST", `/v1/users/${cfo.id}/role`, { role: "viewer" });
    const no = await role();
    expect([no.status, no.json.code]).toEqual([409, "last_cfo"]);
    // Nor by taking their only passkey first, which would leave a CFO without a say; nor by an erasure at once behind the one they added.
    const gone = await as(owner(), "DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`);
    expect([gone.status, gone.json.code]).toEqual([409, "last_cfo"]);
    expect((await erase(cfo)).status).toBe(202);
    await stop(cfo.passkey);
    const phone = await approvalKey(puppet);
    expect((await role()).status).toBe(409);
    expect((await approve(puppet.session, phone, await filed())).json.code).toBe("cooling_off");
    await later(73 * HOUR);
    expect((await role()).status).toBe(200);
  });

  it("a CFO of the owner's own, before the real one made an approval key: that key waits 72 hours, the CFO is told and stops it", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/profile`, { email: "cleo@example.com" })).status).toBe(200);
    await later(HOUR);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    mails.length = 0;
    const phone = await approvalKey(puppet), p = await filed();
    expect(mails.filter((m) => m.to === "cleo@example.com").map((m) => m.subject)).toEqual(["[Purser] Someone else gets an approval key"]);
    expect((await approve(puppet.session, phone, p)).status).toBe(403);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 1 });
    await later(73 * HOUR);
    puppet.session = await signIn(c, SLUG, puppet.passkey);
    expect((await approve(puppet.session, phone, await filed())).json.status).toBe("refused");
  });

  it("the CFO deactivated and one of the owner's own in their place: told, and stopped for 30 days, not for ever", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), real = await approvalKey(cfo);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/profile`, { email: "cleo@example.com" })).status).toBe(200);
    await later(HOUR);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    mails.length = 0;
    await approvalKey(puppet);
    expect(mails.filter((m) => m.to === "cleo@example.com").map((m) => m.subject)).toEqual(["[Purser] Someone else gets an approval key"]);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 1 });
    expect(real.credentialId).toBeTruthy();
    await later(31 * 24 * HOUR);
    puppet.session = await signIn(c, SLUG, puppet.passkey);
    const phone = await approvalKey(puppet);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 0 });
    await later(73 * HOUR);
    puppet.session = await signIn(c, SLUG, puppet.passkey);
    expect((await approve(puppet.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("a key a CFO's own approval key confirmed is the CFO's choice, and stays", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), mine = await approvalKey(cfo);
    await later(HOUR);
    const dana = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    await approvalKey(dana, mine);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 0 });
  });
});

describe("carried out by the five-minute job", () => {
  const land = () => landLeaves(c.env, c.clock.now);
  it("not when whoever asked is no owner any more, nor a day too late; closed, and every owner reads why", async () => {
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner"), cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo, bea)).status).toBe(202);
    expect((await as(owner(), "POST", `/v1/users/${bea.id}/role`, { role: "viewer" })).status).toBe(200);
    c.clock.now = new Date(c.clock.now.getTime() + 72 * HOUR);
    expect(await land()).toEqual({ erased: 0, dropped: 1 });
    vi.setSystemTime(c.clock.now);
    A.session = await signIn(c, SLUG, A.ownerPasskey);
    expect((await erase(cfo)).status).toBe(202);
    c.clock.now = new Date(c.clock.now.getTime() + 97 * HOUR);
    expect(await land()).toEqual({ erased: 0, dropped: 1 });
    const why = (await c.env.sql.all<{ d: string }>("SELECT detail_json AS d FROM security_events WHERE kind = 'cfo.leaves_stopped' ORDER BY at", [])).map((r) => (JSON.parse(r.d) as { why: string }).why);
    expect(why).toEqual(["asker_no_owner", "too_late"]);
    expect(await erased(cfo.id)).toBeNull();
  });

  it("not while the engine is away: the approval keys go first, and it is tried again", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), engine = c.env.engine!;
    await approvalKey(cfo);
    await erase(cfo);
    c.clock.now = new Date(c.clock.now.getTime() + 72 * HOUR);
    c.env.engine = () => { throw new Error("the object is away"); };
    expect(await land()).toEqual({ erased: 0, dropped: 0 });
    expect(await erased(cfo.id)).toBeNull();
    c.env.engine = engine;
    expect(await land()).toEqual({ erased: 1, dropped: 0 });
    expect((await engine(A.id).status()).passkeys).toEqual([]);
    expect(await land()).toEqual({ erased: 0, dropped: 0 });
  });
});

describe("an agent's passport and its asks during the wait", () => {
  const agent = compositeSigner(new Uint8Array(32).fill(7));
  const agent_key = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
  const WAITS = /last CFO was erased.*counts from 2026-11-11T12:00:00/;
  beforeEach(() => useCloudPqSecret("cfo-gone-test-secret-not-a-real-one-0123456789"));
  afterEach(() => useCloudPqSecret(null));
  const draft = (w: TestPerson) => c.req("POST", "/v1/agents/passports/draft", { key: w.session, body: { agent_id: "sourcing", agent_name: "Sourcing agent", agent_key, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: w.passkey.credential_id } });
  const issue = (w: TestPerson, body: PassportBody) => c.req("POST", "/v1/agents/passports", { key: w.session, body: { body, assertion: cloudAssertion(w.passkey, passportChallenge(passportSha256(body))) } });

  it("a CFO made in the wait drafts and issues no passport with the company's first approval key; after the wait it works", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const drafted = (await draft(cfo)).json.body as PassportBody;
    await goneAtOnce(cfo);
    const next = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    await approvalKey(next);
    // Written by hand, as a caller who skips the draft would.
    for (const r of [await draft(next), await issue(next, { ...drafted, cfo: { name: "Sock Puppet", credential_id: next.passkey.credential_id } })]) {
      expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([403, "cfo_gone_waits"]);
      expect(r.json.error).toMatch(WAITS);
    }
    expect((await c.req("GET", "/v1/agents/passports", { key: A.session })).json.passports).toEqual([]);
    await later(72 * HOUR);
    next.session = await signIn(c, SLUG, next.passkey);
    expect((await issue(next, (await draft(next)).json.body as PassportBody)).status).toBe(201);
  });

  it("that CFO approves no agent's ask a day later either, but may reject one; after the wait the first signature counts", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await approvalKey(cfo);
    await later(73 * HOUR);
    cfo.session = await signIn(c, SLUG, cfo.passkey);
    const body = (await draft(cfo)).json.body as PassportBody, sha = passportSha256(body);
    expect((await issue(cfo, body)).status).toBe(201);
    const ask = async (): Promise<{ id: string; sha: string }> => {
      const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 60_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
      const r = await c.req("POST", "/v1/agents/spend-check", { body: { company: SLUG, passport_sha256: sha, request: s.request, signature: s.signature, charge: { payee: "acct_supplier_7", amount_cents: 60_000, currency: "EUR" } } });
      return { id: r.json.ask_id as string, sha: r.json.request_sha256 as string };
    };
    const [one, two] = [await ask(), await ask()];
    await goneAtOnce(cfo);
    const next = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    const sign = (x: { id: string; sha: string }) => c.req("POST", `/v1/agents/asks/${x.id}/approve`, { key: next.session, body: { credential_id: next.passkey.credential_id, assertion: cloudAssertion(next.passkey, challengeFor(x.sha)) } });
    // Without a cooling-off, so only the wait can refuse here.
    c.env.approvalKeyCoolingHours = 0;
    await later(25 * HOUR);
    next.session = await signIn(c, SLUG, next.passkey);
    const no = await sign(one);
    expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([403, "cfo_gone_waits"]);
    expect((await c.req("POST", `/v1/agents/asks/${two.id}/reject`, { key: next.session })).status).toBe(200);
    await later(47 * HOUR);
    next.session = await signIn(c, SLUG, next.passkey);
    const ok = await sign(one);
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "first_approved" });
  });
});

describe("what does not change", () => {
  it("a company that never had a CFO approves as today, also after an invited CFO who never signed in is erased", async () => {
    const phone = await approvalKey(owner());
    const invited = await c.req("POST", "/v1/users", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { display_name: "Never Came", role: "cfo" } });
    expect((await as(owner(), "POST", `/v1/users/${invited.json.id as string}/erase`)).status).toBe(200);
    expect((await approve(A.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("with a second CFO who signs nothing waits: erased at once, the CFO approves, the owner does not", async () => {
    const two = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO"), phone = await approvalKey(two);
    const one = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(one)).status).toBe(200);
    expect(await me()).toMatchObject({ approves: null });
    expect((await me()).approves_from).toBeUndefined();
    expect((await approve(two.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("two CFOs erased at once, neither of them signing yet: both wait", async () => {
    const one = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), two = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    const [h1, h2] = [await stepUpHeaders(c, A.session, A.ownerPasskey), await stepUpHeaders(c, A.session, A.ownerPasskey)];
    const both = await Promise.all([one, two].map((p, i) => c.req("POST", `/v1/users/${p.id}/erase`, { key: A.session, headers: i ? h2 : h1 })));
    expect(both.map((r) => r.status)).toEqual([202, 202]);
    await later(72 * HOUR);
    expect([await erased(one.id), await erased(two.id)].every(Boolean)).toBe(true);
    expect(await me()).toMatchObject({ approves: "owner_without_cfo" });
  });

  it("an owner may make their approval key while an erasure that did not wait has its 72 hours; it approves nothing before they end", async () => {
    await goneAtOnce(await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"));
    const phone = await approvalKey(owner()), p = await filed(), r = await approve(A.session, phone, p);
    expect([r.status, r.json.error]).toEqual([403, expect.stringMatching(/last CFO was erased: an owner's approval counts from 2026-11-11T12:00:00/)]);
    expect(await me()).toMatchObject({ approves: null, approves_from: "2026-11-11T12:00:00.000Z" });
    await later(72 * HOUR);
    expect((await approve(A.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("that new CFO may stop all payments meanwhile, which only holds money back; starting again takes someone who may sign", async () => {
    await goneAtOnce(await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"));
    const next = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO"), pay = (on: boolean) => c.req("POST", "/v1/engine/payment-stop", { key: next.session, body: { on } });
    expect((await pay(true)).status).toBe(200);
    expect((await pay(false)).status).toBe(403);
  });
});
