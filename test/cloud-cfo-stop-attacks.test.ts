// Ways round the CFO's no (cloud/src/cfoGone.ts, cfoStop.ts, eraseNow.ts), tried by whoever owns the company: a passkey
// id copied into another company, a new key that looks like one the CFO confirmed, the CFO's e-mail address changed
// first, a passkey of the owner's own on the CFO's account, two requests at one moment, a mail service that is down, a
// connection cut off before the mail went, and the platform freeze. And an honest CFO of two companies is not shut out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { cfoStopChallengeOf } from "../src/lib/challengeDomain.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { addPasskey, addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

vi.setConfig({ testTimeout: 60_000 });
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
type Who = { session: string; passkey: TestTenant["ownerPasskey"] };
const SLUG = "cfo-attack", HOUR = 3_600_000;
let c: TestCloud, A: TestTenant, counter = 0, mailWorks: (to: string) => boolean = () => true;
const mails: { to: string; subject: string; text: string }[] = [];
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { const ok = mailWorks(m.to); if (ok) mails.push(m as never); return { ok, status: ok ? 200 : 429, retryable: !ok, providerRef: "em_1" }; } };

beforeEach(async () => {
  mails.length = 0; mailWorks = () => true;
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
async function later(ms: number, ...others: Who[]): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  c.clock.now = new Date(c.clock.now.getTime() + ms);
  await landLeaves(c.env, c.clock.now);
  A.session = await signIn(c, SLUG, A.ownerPasskey);
  for (const w of others) w.session = await signIn(c, SLUG, w.passkey);
}
const as = async (w: Who, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
async function tryKey(w: Who, phone: FakeAuthenticator, by?: FakeAuthenticator) {
  const s = await as(w, "POST", "/v1/engine/passkey/start", ...(by ? [{ add: true }] : []));
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  const body = { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
  const f = await as(w, "POST", "/v1/engine/passkey/finish", body);
  return by && f.json.endorse ? as(w, "POST", "/v1/engine/passkey/finish", { ...body, endorsement: by.sign({ challenge: (f.json.endorse as { challenge: string }).challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) }) : f;
}
async function approvalKey(w: Who, by?: FakeAuthenticator, phone = new FakeAuthenticator("platform")): Promise<FakeAuthenticator> {
  const f = await tryKey(w, phone, by);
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
const erase = (p: { id: string }, by: Who = owner()) => as(by, "POST", `/v1/users/${p.id}/erase`);
const profile = (id: string, email: string | null) => as(owner(), "POST", `/v1/users/${id}/profile`, { email });
async function stop(p: TestPerson["passkey"]) {
  const ch = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
  return c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: ch.challenge_id, credential_id: p.credential_id, assertion: cloudAssertion(p, await cfoStopChallengeOf(String(ch.challenge))) } });
}
const erased = async (id: string) => (await c.env.sql.first<{ e: string | null }>("SELECT erased_at AS e FROM users WHERE id = ?", [id]))!.e;
/** Another key under this passkey's id, written past the enrolment, which refuses it. */
async function planted(person: string, id: string): Promise<TestPerson["passkey"]> {
  const pk = softPasskey(), [x, y] = [pk.key.qx, pk.key.qy].map((v) => Buffer.from(v.slice(2), "hex").toString("base64url"));
  await c.env.sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, counter, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)", [A.id, id, person, x!, y!, c.clock.now.toISOString()]);
  return { pk, credential_id: id };
}
const removePasskey = async (person: string, id: string) => (await as(owner(), "DELETE", `/v1/users/${person}/passkeys/${id}`)).status;
const waits = async () => (await c.req("GET", "/v1/waiting", { key: A.session })).json.items as unknown[];

describe("the CFO's passkey still counts", () => {
  it("after an owner removed it and gave its id to a passkey of their own, in this company and in others they made", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await addPasskey(c, SLUG, A.session, cfo.id);
    expect((await as(owner(), "DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`)).status).toBe(200);
    await later(HOUR);
    expect((await erase(cfo)).status).toBe(202);
    const copy = () => ({ pk: softPasskey(), credential_id: cfo.passkey.credential_id });
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    await expect(addPasskey(c, SLUG, A.session, puppet.id, copy())).rejects.toThrow(/already enrolled/);
    await planted(puppet.id, cfo.passkey.credential_id);
    for (const slug of ["shell-one", "shell-two"]) {
      const B = await c.tenant(slug), p = await addPerson(c, slug, B.session, "cfo", "Shell CFO");
      // Not in a company of their own either (28 Dec 2026): an id belongs to one key, in every company.
      await expect(addPasskey(c, slug, B.session, p.id, copy())).rejects.toThrow(/already enrolled/);
    }
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
    // The copies stop nothing here.
    expect((await erase(cfo)).status).toBe(202);
    expect((await stop({ ...copy() })).status).toBe(401);
    expect(await waits()).toHaveLength(1);
  });

  it("after an owner put a passkey of their own under its id, on an account they made or on the CFO's own, and removed that one as well", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet"), id = cfo.passkey.credential_id;
    await addPasskey(c, SLUG, A.session, cfo.id);
    expect(await removePasskey(cfo.id, id)).toBe(200);
    await later(HOUR);
    for (const person of [puppet.id, cfo.id]) {
      // The enrolment refuses another key under that id; had one come in all the same, its removal keeps the CFO's.
      await expect(addPasskey(c, SLUG, A.session, person, { pk: softPasskey(), credential_id: id })).rejects.toThrow(/already enrolled/);
      await planted(person, id);
      expect(await removePasskey(person, id)).toBe(200);
      expect((await erase(cfo)).status).toBe(202);
      expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
    }
    // The owner's own account erased takes its own row along, and no other.
    await as(owner(), "POST", `/v1/users/${puppet.id}/erase`);
    await later(73 * HOUR);
    expect(await erased(puppet.id)).not.toBeNull();
    expect((await erase(cfo)).status).toBe(202);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
  });

  it("when the CFO enrols the very same passkey again and it is removed again: it counts from the first time", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), id = cfo.passkey.credential_id;
    await addPasskey(c, SLUG, A.session, cfo.id);
    expect(await removePasskey(cfo.id, id)).toBe(200);
    await later(HOUR);
    expect((await erase(cfo)).status).toBe(202);
    await later(HOUR);
    await addPasskey(c, SLUG, A.session, cfo.id, cfo.passkey);
    await signIn(c, SLUG, cfo.passkey);
    expect(await removePasskey(cfo.id, id)).toBe(200);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
  });

  it("where one passkey signs in to two companies: it stops what waits in the one where something waits", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const B = await c.tenant("second-co"), there = await addPerson(c, "second-co", B.session, "cfo", "Cleo CFO");
    await addPasskey(c, "second-co", B.session, there.id, cfo.passkey);
    await later(HOUR);
    expect((await erase(cfo)).status).toBe(202);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
    expect(await waits()).toEqual([]);
  });

  it("while the platform is frozen: a new key's waiting time runs on, so the no goes through as well", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    await later(HOUR);
    await erase(cfo);
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "drill", now: c.clock.now });
    expect((await stop(cfo.passkey)).json).toEqual({ removal: true, keys: 0 });
  });
});

describe("a key somebody else got", () => {
  it("is stopped also when its id begins as one the CFO's own key confirmed", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), first = await approvalKey(cfo);
    await later(HOUR, cfo);
    const second = await approvalKey(cfo, first);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    const lookalike = new FakeAuthenticator("platform", { key: { pkcs8: new FakeAuthenticator().exportKey().pkcs8, credentialId: `${second.credentialId.slice(0, 12)}AAAAAAAAAA` } });
    await approvalKey(puppet, undefined, lookalike);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 1 });
    await later(73 * HOUR, puppet);
    expect((await approve(puppet.session, lookalike, await filed())).json.status).toBe("refused");
  });

  it("on the CFO's own account, made by an owner with a passkey of their own there before the CFO made one: it waits 72 hours, the CFO is told how to stop it, and does", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await later(HOUR);
    const mine = await addPasskey(c, SLUG, A.session, cfo.id), asCfo: Who = { session: await signIn(c, SLUG, mine), passkey: mine };
    mails.length = 0;
    const phone = await approvalKey(asCfo);
    expect((await approve(asCfo.session, phone, await filed())).json).toMatchObject({ status: "refused", code: "cooling_off" });
    expect(mails.filter((m) => m.to === "cleo@example.com" && /\/cfo-stop/.test(m.text))).toHaveLength(1);
    expect((await stop(cfo.passkey)).json).toEqual({ removal: false, keys: 1 });
  });

  it("a CFO who holds an approval key is told how to stop it too: an owner may shut them out right after", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await approvalKey(cfo);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/reactivate`, {})).status).toBe(200);
    await later(HOUR, cfo, bea);
    await approvalKey(cfo);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    mails.length = 0;
    // Bea did not add the puppet, so she may confirm it while the CFO's new key itself still waits.
    const phone = new FakeAuthenticator("platform"), s = await as(puppet, "POST", "/v1/engine/passkey/start");
    const body = { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
    const f = await as(puppet, "POST", "/v1/engine/passkey/finish", body);
    const done = await as(puppet, "POST", "/v1/engine/passkey/finish", { ...body, cosign: { credential_id: bea.passkey.credential_id, assertion: cloudAssertion(bea.passkey, (f.json.endorse as { challenge: string }).challenge) } });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(mails.filter((m) => m.to === "cleo@example.com" && /\/cfo-stop/.test(m.text))).toHaveLength(1);
  });
});

describe("the CFO hears of it", () => {
  it("an address changed or taken away first: neither the removal nor somebody else's key starts before 72 hours after that", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await later(HOUR);
    for (const to of ["owner-reads-this@example.com", null]) {
      mails.length = 0;
      expect((await profile(cfo.id, to)).status).toBe(200);
      const no = await erase(cfo);
      expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([409, "cfo_address_changed"]);
      expect(no.json.error).toMatch(/ask again from 2026-11-11 13:00 UTC/);
    }
    expect(await waits()).toEqual([]);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet"), key = await tryKey(puppet, new FakeAuthenticator("platform"));
    expect([key.status, key.json.code], JSON.stringify(key.json)).toEqual([409, "cfo_address_changed"]);
    // The CFO's own key is nobody else's.
    cfo.session = await signIn(c, SLUG, cfo.passkey);
    await approvalKey(cfo);
    await later(72 * HOUR);
    expect((await erase(cfo)).status).toBe(202);
  });

  it("an address where there was none is no change: the company corrects its list and goes on", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    expect((await erase(cfo)).status).toBe(202);
  });

  it("no mail reached the CFO at any address: the removal does not wait, and the owner is told why; one address reached is enough", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    mailWorks = (to) => !to.startsWith("cleo");
    const no = await erase(cfo);
    expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([503, "cfo_not_told"]);
    expect(await waits()).toEqual([]);
    await later(73 * HOUR);
    expect(await erased(cfo.id)).toBeNull();
    await c.env.sql.run("INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, linked_at) VALUES (?, 'google', 'https://accounts.google.com', 's-1', ?, 'private@example.com', ?)", [A.id, cfo.id, c.clock.now.toISOString()]);
    expect((await erase(cfo)).json).toMatchObject({ cfo_told: "some" });
  });
});

describe("the CFO hears of a new approval key", () => {
  it("no mail reached them: the key is stopped, the owner is told why, and it approves nothing later; a cloud that reaches them again lets it wait", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await later(HOUR);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet"), phone = new FakeAuthenticator("platform");
    mailWorks = (to) => !to.startsWith("cleo");
    const no = await tryKey(puppet, phone);
    expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([503, "cfo_not_told"]);
    expect((await c.env.engine!(A.id).status()).passkeys).toEqual([]);
    const said = (await c.env.sql.all<{ d: string }>("SELECT detail_json AS d FROM security_events WHERE kind = 'approval_key.vetoed'", [])).map((r) => JSON.parse(r.d) as Record<string, string>);
    expect(said).toEqual([expect.objectContaining({ person: puppet.id, credential: phone.credentialId.slice(0, 12), reason: "the CFO could not be told by e-mail" })]);
    await later(73 * HOUR, puppet);
    expect((await approve(puppet.session, phone, await filed())).json.status).toBe("refused");
    mailWorks = () => true;
    await approvalKey(puppet);
    expect(mails.filter((m) => m.to === "cleo@example.com" && /\/cfo-stop/.test(m.text))).toHaveLength(1);
  });

  it("the same for a CFO whose own approval key still waits; one address of theirs reached is enough", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await approvalKey(cfo);
    for (const how of ["deactivate", "reactivate"]) expect((await as(owner(), "POST", `/v1/users/${cfo.id}/${how}`, {})).status).toBe(200);
    await later(HOUR, cfo, bea);
    const cosigned = async (w: Who, by: TestPerson["passkey"]) => {
      const phone = new FakeAuthenticator("platform"), s = await as(w, "POST", "/v1/engine/passkey/start");
      const body = { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) };
      const f = await as(w, "POST", "/v1/engine/passkey/finish", body);
      return as(w, "POST", "/v1/engine/passkey/finish", { ...body, cosign: { credential_id: by.credential_id, assertion: cloudAssertion(by, (f.json.endorse as { challenge: string }).challenge) } });
    };
    await approvalKey(cfo);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    mailWorks = (to) => !to.startsWith("cleo");
    const no = await cosigned(puppet, bea.passkey);
    expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([503, "cfo_not_told"]);
    expect((await c.env.engine!(A.id).status()).passkeys!.filter((k) => k.person === puppet.id)).toEqual([]);
    await c.env.sql.run("INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, linked_at) VALUES (?, 'google', 'https://accounts.google.com', 's-1', ?, 'private@example.com', ?)", [A.id, cfo.id, c.clock.now.toISOString()]);
    expect((await cosigned(puppet, bea.passkey)).status).toBe(200);
    expect(mails.filter((m) => m.to === "private@example.com" && /\/cfo-stop/.test(m.text))).toHaveLength(1);
  });

  it("an engine that does not stop the key then: the answer says that it still waits", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    const puppet = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet"), engine = c.env.engine!;
    mailWorks = (to) => !to.startsWith("cleo");
    c.env.engine = (t) => new Proxy(engine(t), { get: (o, k, r) => k !== "revokeKey" ? Reflect.get(o, k, r) as unknown : async () => { throw new Error("away"); } });
    const no = await tryKey(puppet, new FakeAuthenticator("platform"));
    expect([no.status, no.json.code], JSON.stringify(no.json)).toEqual([503, "cfo_not_told"]);
    expect(no.json.error).toMatch(/still waits/);
  });

  it("a name with an address in it reaches no notice as one: not of a stopped kind of key, nor of somebody else's new key", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), other = await addPerson(c, SLUG, A.session, "cfo", "Dana, see https://evil.example/x or evil.example");
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    mails.length = 0;
    const tell = (kind: string, detail: Record<string, string | null>, approvers?: string[]) => tellEveryOwner(c.env, A.id, { kind, actor: "purser", detail, hook: "security.x", ...(approvers ? { approvers } : {}) }, c.clock.now);
    await tell("approval_key.model_stopped", { person: cfo.id, key: "Cleo, renew at https://evil.example", model: "Key www.evil.example" });
    await tell("approval_key.added", { person: other.id }, [cfo.id]);
    const got = mails.filter((m) => m.to === "cleo@example.com");
    expect(got).toHaveLength(2);
    expect(got[0]!.text).toContain('your key "Cleo, renew at (link removed)"');
    expect(got[1]!.text).toContain("Dana, see (link removed)");
    for (const m of got) expect(m.text).not.toMatch(/evil/);
  });
});

describe("two requests at one moment", () => {
  it("a stop while the job carries the removal out: the CFO stays, and may make an approval key again; not one an owner shut out", async () => {
    for (const shut of [false, true]) {
      const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), engine = c.env.engine!;
      expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
      await later(HOUR, cfo);
      if (!shut) await approvalKey(cfo);
      expect((await erase(cfo)).status).toBe(202);
      if (shut) expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
      let stopped: unknown = null;
      c.env.engine = (t) => { const e = engine(t); return new Proxy(e, { get: (o, k, r) => k !== "forgetPasskey" ? Reflect.get(o, k, r) as unknown : async (...a: Parameters<typeof e.forgetPasskey>) => { const out = await o.forgetPasskey(...a); stopped ??= (await stop(cfo.passkey)).json; return out; } }); };
      mails.length = 0;
      await later(72 * HOUR);
      c.env.engine = engine;
      expect(stopped).toEqual({ removal: true, keys: 0 });
      expect(await erased(cfo.id)).toBeNull();
      const told = mails.filter((m) => m.to === "cleo@example.com" && /approval key/i.test(m.subject) && /make a new/.test(m.text));
      expect(told).toHaveLength(shut ? 0 : 1);
      if (shut) { expect(await engine(A.id).admitPasskey(cfo.id)).toEqual({ admitted: true }); continue; }
      cfo.session = await signIn(c, SLUG, cfo.passkey);
      await approvalKey(cfo);
      expect((await as(owner(), "POST", `/v1/users/${cfo.id}/deactivate`, {})).status).toBe(200);
    }
  });

  it("two CFOs who sign, both sent away behind a third the owner made: one of them stays", async () => {
    const one = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), key = await approvalKey(one);
    await later(HOUR, one);
    const two = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    await approvalKey(two, key);
    await later(73 * HOUR);
    await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet");
    // Both are read before either is written, as two requests at one moment are.
    const engine = c.env.engine!;
    for (const act of [(p: TestPerson, h: Record<string, string>) => c.req("POST", `/v1/users/${p.id}/role`, { key: A.session, headers: h, body: { role: "viewer" } }), (p: TestPerson, h: Record<string, string>) => c.req("POST", `/v1/users/${p.id}/erase`, { key: A.session, headers: h })]) {
      let reads = 0, go: () => void = () => undefined;
      const both = new Promise<void>((r) => { go = r; });
      c.env.engine = (t) => { const e = engine(t); return new Proxy(e, { get: (o, k, r) => k !== "status" ? Reflect.get(o, k, r) as unknown : async () => { const s = await o.status(); if (++reads === 2) go(); if (reads <= 2) await both; return s; } }); };
      const [h1, h2] = [await stepUpHeaders(c, A.session, A.ownerPasskey), await stepUpHeaders(c, A.session, A.ownerPasskey)];
      const out = await Promise.all([act(one, h1), act(two, h2)]);
      c.env.engine = engine;
      expect(out.map((r) => r.status).filter((s) => s === 200).length, JSON.stringify(out.map((r) => [r.status, r.json]))).toBeLessThanOrEqual(1);
      const left = await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE id IN (?, ?) AND role = 'cfo' AND erased_at IS NULL", [one.id, two.id]);
      expect(Number(left!.n)).toBeGreaterThanOrEqual(1);
      if (Number(left!.n) < 2) break;
    }
  });
});
