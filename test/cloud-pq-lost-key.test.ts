// A person who made a post-quantum key loses it (a new browser, a wiped laptop) and nobody else in the company holds an
// approval key (26 Dec 2026; src/passkey/pqLegRecovery.ts, cloud/src/engine/routes.ts): the passkey alone pays nothing
// large, cannot loosen the rule and cannot bind a new key. The way back is their own passkey and 72 hours in which every
// owner and CFO is told and can stop it; nothing large is signed before those are over. Purser Cloud's own routes, the
// engine's own checks; test money, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { pqBindHash } from "../src/passkey/pqLeg.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { SoftLeg } from "./support/pqLeg.js";

vi.setConfig({ testTimeout: 60_000 });
const SLUG = "pq-lost", HOUR = 3_600_000, AT = { origin: ORIGIN, rpId: RP };
type Who = { session: string; passkey: TestTenant["ownerPasskey"] };
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
let c: TestCloud, A: TestTenant, me: Who, phone: FakeAuthenticator, counter = 0, mailWorks = true;
const mails: { to: string; subject: string; text: string }[] = [];
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { mails.push(m as never); return mailWorks ? { ok: true, status: 200, retryable: false, providerRef: "em_1" } : { ok: false, status: 500, retryable: false, providerRef: null } as never; } };

const as = async (w: Who, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
const sign = (key: FakeAuthenticator, challenge: string) => key.sign({ challenge, ...AT, counter: ++counter });
async function later(ms: number, ...others: Who[]): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  c.clock.now = new Date(c.clock.now.getTime() + ms);
  for (const w of [me, ...others]) w.session = await signIn(c, SLUG, w.passkey);
}
async function approvalKey(w: Who, by?: FakeAuthenticator): Promise<FakeAuthenticator> {
  const key = new FakeAuthenticator("platform"), s = await as(w, "POST", "/v1/engine/passkey/start");
  const body = { code: s.json.code, credential: key.register({ challenge: s.json.challenge as string, ...AT }) };
  let f = await as(w, "POST", "/v1/engine/passkey/finish", body);
  if (by) f = await as(w, "POST", "/v1/engine/passkey/finish", { ...body, endorsement: sign(by, (f.json.endorse as { challenge: string }).challenge) });
  expect(f.status, JSON.stringify(f.json)).toBe(200);
  return key;
}
async function bind(w: Who, key: FakeAuthenticator, leg: SoftLeg) {
  const s = await as(w, "POST", "/v1/engine/passkey/pq/start");
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  const ch = challengeFor(pqBindHash(key.credentialId, leg.id, leg.spkiSha256));
  return as(w, "POST", "/v1/engine/passkey/pq/finish", { credential: await leg.register({ challenge: s.json.challenge as string, ...AT }), partner_binding: sign(key, ch), pq_binding: await leg.sign({ challenge: ch, ...AT }) });
}
async function filed(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: me.session });
  const r = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: me.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
}
async function approve(w: Who, key: FakeAuthenticator, p: Proposal, leg?: SoftLeg) {
  return c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.session, body: { terms_sha256: p.terms_sha256, credential: sign(key, p.challenge), ...(leg ? { pq: await leg.sign({ challenge: p.challenge, ...AT }) } : {}) } });
}
const change = async (key: string, to: string) => {
  const r = await as(me, "POST", "/v1/engine/policy/security", { changes: [{ key, to }] });
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
  return r.json.proposal as Proposal;
};
const ask = (w: Who, key: FakeAuthenticator) => as(w, "POST", "/v1/engine/passkey/pq/recovery", { partner: key.credentialId, reason: "a new laptop: the second key is gone" });
const confirm = (w: Who, key: FakeAuthenticator, r: { json: Record<string, unknown> }) => as(w, "POST", `/v1/engine/passkey/pq/recovery/${r.json.recovery_id as string}/confirm`, { assertion: sign(key, r.json.challenge as string) });
/** Asked for and signed in one go; the wait runs. */
async function started(w: Who = me, key: FakeAuthenticator = phone): Promise<Record<string, unknown>> {
  const r = await ask(w, key);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const ok = await confirm(w, key, r);
  expect(ok.status, JSON.stringify(ok.json)).toBe(200);
  return ok.json;
}
const profile = (id: string, email: string) => as(me, "POST", `/v1/users/${id}/profile`, { email });

beforeEach(async () => {
  mails.length = 0; mailWorks = true;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true });
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant(SLUG);
  me = { session: A.session, passkey: A.ownerPasskey };
  phone = await approvalKey(me);
  expect((await bind(me, phone, new SoftLeg())).status).toBe(200);
  expect((await profile(A.owner, "olivia@example.com")).status).toBe(200);
  await later(73 * HOUR);
}, 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

describe("one person, the post-quantum key lost", () => {
  it("is stuck without a way back: no payment, no loosening, no new key with the passkey alone", async () => {
    const p = await filed();
    for (const q of [p, await change("approval.pq_large_eur", ""), await change("approval.pq_required", "off")]) {
      const r = await approve(me, phone, q);
      expect([r.json.status, r.json.code], JSON.stringify(r.json)).toEqual(["refused", "pq_key_missing"]);
      expect(r.json.message).toMatch(/post-quantum/);
    }
    const again = await bind(me, phone, new SoftLeg());
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/after a recovery/);
  });

  it("their own passkey starts 72 hours; before they are over no new key and no large payment, after them both", async () => {
    const p = await filed(), r = await started();
    expect(r).toMatchObject({ alone: true, not_before: "2026-11-14T13:00:00.000Z" });
    const seen = (await c.req("GET", "/v1/engine", { key: me.session })).json.pq_recovery;
    expect(seen).toMatchObject({ recovery_id: r.recovery_id, partner_credential_id: phone.credentialId, not_before: r.not_before, ready: false });
    await later(72 * HOUR - 60_000);
    const early = new SoftLeg();
    expect((await bind(me, phone, early)).status).toBe(409);
    expect((await approve(me, phone, p, early)).json).toMatchObject({ status: "refused" });
    await later(60_000);
    expect((await c.req("GET", "/v1/engine", { key: me.session })).json.pq_recovery).toMatchObject({ ready: true });
    const next = new SoftLeg();
    expect((await bind(me, phone, next)).json).toMatchObject({ credential_id: next.id });
    const q = await filed();
    expect((await approve(me, phone, q)).json).toMatchObject({ status: "refused" });
    expect((await approve(me, phone, q, next)).json, "both signatures").toMatchObject({ status: "approved" });
    // Used once: the next lost key waits again, and the requirement never lifted.
    expect((await bind(me, phone, new SoftLeg())).status).toBe(409);
    expect((await c.req("GET", "/v1/engine", { key: me.session })).json.pq_recovery).toBeUndefined();
  });

  it("every owner and CFO address is told at once, with when it ends and that it can be stopped", async () => {
    const bea = await addPerson(c, SLUG, me.session, "owner", "Bea Owner"), cfo = await addPerson(c, SLUG, me.session, "cfo", "Cleo CFO");
    expect((await profile(bea.id, "bea@example.com")).status).toBe(200);
    expect((await profile(cfo.id, "cleo@example.com")).status).toBe(200);
    await later(73 * HOUR, bea, cfo);
    mails.length = 0;
    await started();
    const starts = mails.filter((m) => /key is replaced/.test(m.subject));
    expect(starts.map((m) => m.to).sort()).toEqual(["bea@example.com", "cleo@example.com", "olivia@example.com"]);
    for (const m of starts) expect(m.text).toMatch(/2026-11-17T14:00/);
    for (const m of starts) expect(m.text).toMatch(/stop it/);
  });
});

describe("a wait that can bind nothing any more", () => {
  it("does not keep the same person from a new one: a new phone in those hours, and the old wait is over", async () => {
    const old = await started();
    const next = await approvalKey(me, phone);
    // The new phone's key took the old one's place, so the wait for the old one is shown to nobody and binds nothing.
    expect((await c.req("GET", "/v1/engine", { key: me.session })).json.pq_recovery).toBeUndefined();
    await later(73 * HOUR);
    const r = await started(me, next);
    expect(r).toMatchObject({ alone: true });
    expect(r.recovery_id).not.toBe(old.recovery_id);
    expect((await bind(me, next, new SoftLeg())).status).toBe(409);
    await later(72 * HOUR);
    expect((await bind(me, next, new SoftLeg())).status).toBe(200);
  });

  it("a wrong post-quantum signature is said to be wrong, not lost", async () => {
    const r = await approve(me, phone, await filed(), new SoftLeg());
    expect(r.json).toMatchObject({ status: "refused" });
    expect(r.json.code).toBeUndefined();
  });
});

describe("refused", () => {
  it("stopped by another owner, or by the CFO, who holds no approval key: the wait never ends", async () => {
    const bea = await addPerson(c, SLUG, me.session, "owner", "Bea Owner"), cfo = await addPerson(c, SLUG, me.session, "cfo", "Cleo CFO"), viewer = await addPerson(c, SLUG, me.session, "viewer", "Vic Viewer");
    for (const w of [bea, cfo]) {
      const r = await started(), stop = `/v1/engine/passkey/pq/recovery/${r.recovery_id as string}/cancel`;
      expect((await as(viewer, "POST", stop)).status).toBe(403);
      expect((await c.req("POST", stop, { key: w.session })).status).toBe(403);
      expect((await as(w, "POST", stop)).status).toBe(200);
      expect((await as(w, "POST", stop)).status).toBe(409);
      await later(73 * HOUR, bea, cfo, viewer);
      expect((await c.req("GET", "/v1/engine", { key: me.session })).json.pq_recovery).toBeUndefined();
      // With a CFO in the company an owner binds nothing at all (403); before, for want of a recovery (409).
      const s = await as(me, "POST", "/v1/engine/passkey/pq/start");
      expect(s.status).toBe(403);
    }
  });

  it("stopped by a second owner in a company without a CFO: 72 hours later still no new key", async () => {
    const bea = await addPerson(c, SLUG, me.session, "owner", "Bea Owner"), r = await started();
    expect((await as(bea, "POST", `/v1/engine/passkey/pq/recovery/${r.recovery_id as string}/cancel`)).status).toBe(200);
    await later(73 * HOUR, bea);
    expect((await bind(me, phone, new SoftLeg())).status).toBe(409);
  });

  it("another company, an unknown one, a key, a viewer, and a colleague for a passkey that is not theirs", async () => {
    const B = await c.tenant("other-co"), b: Who = { session: B.session, passkey: B.ownerPasskey };
    const r = await started();
    expect((await as(b, "POST", `/v1/engine/passkey/pq/recovery/${r.recovery_id as string}/cancel`)).status).toBe(409);
    expect((await ask(b, phone)).status).toBe(409);
    expect((await c.req("GET", "/v1/engine", { key: B.session })).json.pq_recovery).toBeUndefined();
    expect((await c.req("POST", "/v1/engine/passkey/pq/recovery", { key: A.key, body: { partner: phone.credentialId, reason: "a key asks for it" } })).status).toBe(403);
    // Bea is an owner without an approval key: she may ask, but her own passkey signs nothing here, and mine is not hers.
    expect((await as(me, "POST", `/v1/engine/passkey/pq/recovery/${r.recovery_id as string}/cancel`)).status).toBe(200);
    const bea = await addPerson(c, SLUG, me.session, "owner", "Bea Owner"), asked = await ask(bea, phone);
    expect((await confirm(bea, phone, asked)).status).toBe(409);
    const vic = await addPerson(c, SLUG, me.session, "viewer", "Vic Viewer");
    expect((await ask(vic, phone)).status).toBe(403);
  });

  it("a second request while one runs, and the same signature sent again", async () => {
    const r = await ask(me, phone), assertion = sign(phone, r.json.challenge as string), at = `/v1/engine/passkey/pq/recovery/${r.json.recovery_id as string}/confirm`;
    const first = await as(me, "POST", at, { assertion });
    expect(first.status).toBe(200);
    expect((await as(me, "POST", at, { assertion })).status).toBe(409);
    const second = await ask(me, phone);
    expect(second.status).toBe(409);
    expect(second.json.error).toMatch(/already runs/);
    // Stopped, asked again: the old signature starts nothing for the new one.
    expect((await as(me, "POST", at.replace("/confirm", "/cancel"))).status).toBe(200);
    const next = await ask(me, phone);
    expect(next.status).toBe(200);
    expect((await as(me, "POST", `/v1/engine/passkey/pq/recovery/${next.json.recovery_id as string}/confirm`, { assertion })).status).toBe(409);
  });

  it("while a colleague holds an approval key too, or lost it less than 72 hours ago, one person starts nothing", async () => {
    const bea = await addPerson(c, SLUG, me.session, "owner", "Bea Owner");
    await approvalKey(bea, phone);
    const r = await ask(me, phone), one = await confirm(me, phone, r);
    expect(one.json).toMatchObject({ not_before: null });
    expect(one.json.alone).toBeUndefined();
    expect((await as(me, "POST", `/v1/users/${bea.id}/deactivate`)).status).toBe(200);
    await as(me, "POST", `/v1/engine/passkey/pq/recovery/${r.json.recovery_id as string}/cancel`);
    const soon = await confirm(me, phone, await ask(me, phone));
    expect(soon.json).toMatchObject({ not_before: null });
    await later(73 * HOUR);
    expect(await started()).toMatchObject({ alone: true });
  });

  it("nobody could be told: no address, one changed less than 72 hours ago, or a mail that did not go", async () => {
    await c.env.sql.run("UPDATE users SET email = NULL WHERE tenant_id = ?", [A.id]);
    const none = await ask(me, phone);
    expect([none.status, none.json.error]).toEqual([409, expect.stringMatching(/e-mail address/)]);
    expect((await profile(A.owner, "thief@example.com")).status).toBe(200);
    const fresh = await ask(me, phone);
    expect([fresh.status, fresh.json.error]).toEqual([409, expect.stringMatching(/changed .*2026-11-14/)]);
    await later(73 * HOUR);
    mailWorks = false;
    const r = await ask(me, phone), out = await confirm(me, phone, r);
    expect(out.status).toBe(503);
    await later(73 * HOUR);
    expect((await bind(me, phone, new SoftLeg())).status).toBe(409);
  });
});
