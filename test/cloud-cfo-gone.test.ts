// One owner erases the company's last CFO and then approves alone, with the approval key made before the CFO came
// (cloud/src/cfoGone.ts, 24 Dec 2026): refused for 72 hours, a payment and a policy change alike, unless a second owner
// who was there before confirms. Honest: after the wait it works; another CFO, or never having had one, changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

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
  A.session = await signIn(c, SLUG, A.ownerPasskey);
}
const as = async (w: Who, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
async function approvalKey(w: Who): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator("platform");
  const s = await as(w, "POST", "/v1/engine/passkey/start");
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  const f = await as(w, "POST", "/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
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
const erase = (p: TestPerson) => as(owner(), "POST", `/v1/users/${p.id}/erase`);
const confirm = (w: Who) => as(w, "POST", "/v1/security/cfo-gone/confirm");
const me = async (session = A.session) => (await c.req("GET", "/v1/me", { key: session })).json as { approves: unknown; approves_from?: string };

describe("an owner erases the last CFO and approves alone", () => {
  it("refused before the 72 hours end, a payment and a policy change; after them it works", async () => {
    const phone = await approvalKey(owner());
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo)).status).toBe(200);
    const p = await filed();
    const policy = await as(owner(), "POST", "/v1/engine/policy/cooldown", { minutes: 5 });
    expect(policy.status, JSON.stringify(policy.json)).toBeLessThan(300);
    const change = policy.json.proposal as Proposal;
    for (const q of [p, change]) {
      const r = await approve(A.session, phone, q);
      expect(r.status).toBe(403);
      expect(r.json.error).toMatch(/last CFO was erased: an owner's approval counts from 2026-11-11T12:00:00/);
      expect(await statusOf(q.id)).toBe("PENDING_APPROVAL");
    }
    expect(await me()).toMatchObject({ approves: null, approves_from: "2026-11-11T12:00:00.000Z" });
    await later(72 * HOUR - 60_000);
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
    await later(60_000);
    expect(await me()).toMatchObject({ approves: "owner_without_cfo" });
    const again = await filed();
    const ok = await approve(A.session, phone, again);
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "approved" });
  });

  it("the CFO hears of it at their own address, blanked by the erasure, and every owner is told until when", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/profile`, { email: "cleo@example.com" })).status).toBe(200);
    mails.length = 0;
    expect((await erase(cfo)).status).toBe(200);
    expect(mails.filter((m) => m.to === "cleo@example.com").map((m) => m.subject)).toEqual(["[Purser] You were removed as CFO"]);
    expect((await c.env.sql.first<{ email: string | null }>("SELECT email FROM users WHERE id = ?", [cfo.id]))!.email).toBeNull();
    const rows = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'cfo.none_left'", [A.id]);
    expect(rows.map((r) => JSON.parse(r.detail_json) as unknown)).toEqual([{ person: cfo.id, by_user: A.owner }]);
    // Erased again: no second mail, no new wait.
    expect((await erase(cfo)).status).toBe(409);
    expect(mails.filter((m) => m.to === "cleo@example.com")).toHaveLength(1);
  });
});

describe("a new CFO made during the wait", () => {
  it("waits as long as the owner: a company's first approval key, on a CFO added after the erasure, approves nothing before the end", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo)).status).toBe(200);
    const next = await addPerson(c, SLUG, A.session, "cfo", "Sock Puppet"), phone = await approvalKey(next);
    expect(await me(next.session)).toMatchObject({ approves: null, approves_from: "2026-11-11T12:00:00.000Z", scopes: ["read"] });
    const r = await approve(next.session, phone, await filed());
    expect(r.status).toBe(403);
    expect(r.json.error).toMatch(/a new CFO's approval counts from 2026-11-11T12:00:00/);
    await later(72 * HOUR);
    next.session = await signIn(c, SLUG, next.passkey);
    expect(await me(next.session)).toMatchObject({ approves: "cfo" });
    expect((await approve(next.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("may stop all payments meanwhile, which only holds money back; starting again takes someone who may sign", async () => {
    expect((await erase(await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"))).status).toBe(200);
    const next = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO"), stop = (on: boolean) => c.req("POST", "/v1/engine/payment-stop", { key: next.session, body: { on } });
    expect((await stop(true)).status).toBe(200);
    expect((await stop(false)).status).toBe(403);
  });

  it("a second owner who was there before confirms, and the new CFO approves at once", async () => {
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    await later(73 * HOUR);
    bea.session = await signIn(c, SLUG, bea.passkey);
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo)).status).toBe(200);
    const next = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO"), phone = await approvalKey(next);
    expect((await approve(next.session, phone, await filed())).status).toBe(403);
    expect((await confirm(bea)).status).toBe(200);
    expect((await approve(next.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });
});

describe("a second owner confirms sooner", () => {
  it("one who was there before: both owners approve at once; whoever erased the CFO, a key and a confirmation twice are refused", async () => {
    const phone = await approvalKey(owner());
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    await later(73 * HOUR);
    bea.session = await signIn(c, SLUG, bea.passkey);
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo)).status).toBe(200);
    const own = await confirm(owner());
    expect(own.status).toBe(409);
    expect(own.json.error).toMatch(/you erased the CFO/);
    expect((await c.req("POST", "/v1/security/cfo-gone/confirm", { key: bea.session })).status).toBe(403);
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
    const ok = await confirm(bea);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await approve(A.session, phone, await filed())).json).toMatchObject({ status: "approved" });
    expect((await confirm(bea)).status).toBe(404);
  });

  it("an owner made for the purpose, or made an owner for it, confirms nothing", async () => {
    const phone = await approvalKey(owner());
    const vic = await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    await later(73 * HOUR);
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const puppet = await addPerson(c, SLUG, A.session, "owner", "Sock Puppet");
    expect((await as(owner(), "POST", `/v1/users/${vic.id}/role`, { role: "owner" })).status).toBe(200);
    vic.session = await signIn(c, SLUG, vic.passkey);
    expect((await erase(cfo)).status).toBe(200);
    for (const w of [puppet, vic]) {
      const r = await confirm(w);
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(/72 hours before the CFO was erased/);
    }
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
  });
});

describe("what does not change", () => {
  it("a company that never had a CFO approves as today, also after an invited CFO who never signed in is erased", async () => {
    const phone = await approvalKey(owner());
    const invited = await c.req("POST", "/v1/users", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { display_name: "Never Came", role: "cfo" } });
    expect((await as(owner(), "POST", `/v1/users/${invited.json.id as string}/erase`)).status).toBe(200);
    expect((await approve(A.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("with a second CFO nothing waits: the CFO approves, the owner does not", async () => {
    const one = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), two = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    const phone = await approvalKey(two);
    expect((await erase(one)).status).toBe(200);
    expect(await me()).toMatchObject({ approves: null });
    expect((await me()).approves_from).toBeUndefined();
    expect((await approve(two.session, phone, await filed())).json).toMatchObject({ status: "approved" });
  });

  it("two CFOs erased at once still start the wait", async () => {
    const one = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO"), two = await addPerson(c, SLUG, A.session, "cfo", "Dana CFO");
    const [h1, h2] = [await stepUpHeaders(c, A.session, A.ownerPasskey), await stepUpHeaders(c, A.session, A.ownerPasskey)];
    const both = await Promise.all([one, two].map((p, i) => c.req("POST", `/v1/users/${p.id}/erase`, { key: A.session, headers: i ? h2 : h1 })));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await me()).approves_from).toBe("2026-11-11T12:00:00.000Z");
  });

  it("an owner may make their approval key during the wait; it approves nothing before the wait ends", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    expect((await erase(cfo)).status).toBe(200);
    const phone = await approvalKey(owner());
    expect((await approve(A.session, phone, await filed())).status).toBe(403);
  });
});
