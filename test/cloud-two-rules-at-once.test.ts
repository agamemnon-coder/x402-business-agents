// Two rules that meet (26 Dec 2026; docs/security/approver-continuity.md cases 18 and 19, docs/security/roles.md). One:
// taking a CFO's say away waits 72 hours, and a lost post-quantum key too (cloud/src/cfoGone.ts, cfoStop.ts,
// src/passkey/pqLegRecovery.ts). The other: a key of a kind the FIDO Alliance reports unsafe signs nothing new
// (src/passkey/modelStatus.ts). Breaks if: a CFO whose only key stopped counts as one who signs, so the other goes at
// once; the shut-out CFO's no stops at a key such a key confirmed; the card names a way that is refused; or one lost key
// and one stopped key together leave a person without a way on. Purser Cloud's own routes; test money, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { KEY_MODELS_SCHEMA } from "../cloud/src/keyModels.js";
import { KEY_MODELS_RECHECK_MS } from "../cloud/src/engine/keyModelsLoad.js";
import { cfoStopChallengeOf } from "../src/lib/challengeDomain.js";
import { pqBindHash } from "../src/passkey/pqLeg.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { SoftLeg } from "./support/pqLeg.js";

vi.setConfig({ testTimeout: 60_000 });
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
type Who = { id: string; session: string; passkey: TestTenant["ownerPasskey"] };
const SLUG = "two-rules", HOUR = 3_600_000, DAY = 24 * HOUR, AT = { origin: ORIGIN, rpId: RP };
/** The kind the list reports unsafe, and one nobody reports. */
const BAD = "6a5f1c3e-1111-4222-8333-444455556666", FINE = "7b5f1c3e-1111-4222-8333-444455556666";
let c: TestCloud, A: TestTenant, me: Who, counter = 0, listNo = 0;
const mails: { to: string; subject: string; text: string }[] = [];
const stubEmail: EmailProvider = { name: "stand-in", async send(m) { mails.push(m as never); return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } };

async function start(o: { keyLogSecret?: string } = {}): Promise<void> {
  mails.length = 0; listNo = 0;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true, secureDefaults: true, keyModels: true, ...o });
  c.env.outbound = async () => new Response("ok", { status: 200 });
  c.env.retryDelayMs = 0;
  c.env.alerts = { email: stubEmail, testMoney: true };
  A = await c.tenant(SLUG);
  me = { id: A.owner, session: A.session, passkey: A.ownerPasskey };
}
beforeEach(() => start(), 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

const as = async (w: Who, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
const sign = (key: FakeAuthenticator, challenge: string) => key.sign({ challenge, ...AT, counter: ++counter });
/** Time goes on, the five-minute job runs, and whoever is named signs in again. */
async function later(ms: number, ...who: Who[]): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  c.clock.now = new Date(c.clock.now.getTime() + ms);
  await landLeaves(c.env, c.clock.now);
  for (const w of [me, ...who]) w.session = await signIn(c, SLUG, w.passkey);
}
/** The FIDO Alliance reports these kinds from now on; every engine takes the list at its next action. */
async function reported(...models: string[]): Promise<void> {
  await c.env.sql.run(KEY_MODELS_SCHEMA);
  const at = c.clock.now.toISOString();
  await c.env.sql.run("INSERT OR REPLACE INTO key_models (id, tried_at, state, read_at, list_no, next_update, models) VALUES ('current', ?, 'read', ?, ?, '2027-01-15', ?)", [at, at, ++listNo, JSON.stringify(models.map((aaguid) => ({ aaguid, status: "REVOKED", description: "Key model 6a" })))]);
  const next = new Date(c.clock.now.getTime() + KEY_MODELS_RECHECK_MS + 1_000);
  vi.setSystemTime(next); c.clock.now = next;
}
/** Asks for a new approval key; `by`: the active key that confirms it; `cosign`: the owner who does. */
async function enrol(w: Who, o: { model?: string; add?: boolean; by?: FakeAuthenticator; cosign?: Who } = {}) {
  const key = new FakeAuthenticator("platform", { aaguid: o.model ?? FINE }), s = await as(w, "POST", "/v1/engine/passkey/start", o.add ? { add: true } : undefined);
  if (s.status !== 200) return { key, status: s.status, json: s.json };
  const body = { code: s.json.code, credential: key.register({ challenge: s.json.challenge as string, ...AT }) };
  let f = await as(w, "POST", "/v1/engine/passkey/finish", body);
  const challenge = (f.json.endorse as { challenge: string } | undefined)?.challenge;
  if (challenge && o.by) f = await as(w, "POST", "/v1/engine/passkey/finish", { ...body, endorsement: sign(o.by, challenge) });
  else if (challenge && o.cosign) f = await as(w, "POST", "/v1/engine/passkey/finish", { ...body, cosign: { credential_id: o.cosign.passkey.credential_id, assertion: cloudAssertion(o.cosign.passkey, challenge) } });
  return { key, status: f.status, json: f.json };
}
async function approvalKey(w: Who, o: Parameters<typeof enrol>[1] = {}): Promise<FakeAuthenticator> {
  const r = await enrol(w, o);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.key;
}
async function filed(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: me.session });
  const r = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: me.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
}
async function pay(w: Who, key: FakeAuthenticator, leg?: SoftLeg) {
  const p = await filed();
  const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.session, body: { terms_sha256: p.terms_sha256, credential: sign(key, p.challenge), ...(leg ? { pq: await leg.sign({ challenge: p.challenge, ...AT }) } : {}) } });
  return r.status === 200 ? r.json.status : r.status;
}
const erase = (p: Who) => as(me, "POST", `/v1/users/${p.id}/erase`);
const again = async (p: Who) => { for (const step of ["deactivate", "reactivate"]) expect((await as(me, "POST", `/v1/users/${p.id}/${step}`, {})).status).toBe(200); p.session = await signIn(c, SLUG, p.passkey); };
const erased = async (p: Who) => (await c.env.sql.first<{ e: string | null }>("SELECT erased_at AS e FROM users WHERE id = ?", [p.id]))!.e !== null;
async function stop(p: TestPerson["passkey"]) {
  const ch = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
  return c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: ch.challenge_id, credential_id: p.credential_id, assertion: cloudAssertion(p, await cfoStopChallengeOf(ch.challenge as string)) } });
}
interface Warning { code: string; person?: string; name?: string; until?: string; key?: string; message: string }
const engine = async (w: Who = me) => (await c.req("GET", "/v1/engine", { key: w.session })).json as { continuity: { ready: boolean; warnings: Warning[] }; pq_recovery?: { ready: boolean }; my_passkeys: { credential_id: string }[] };
/** What the card says about this person's stopped key. */
const said = async (p: Who): Promise<Warning | undefined> => (await engine()).continuity.warnings.find((w) => w.key && w.person === p.id);
const person = async (role: "owner" | "cfo", name: string): Promise<Who> => addPerson(c, SLUG, me.session, role, name);

describe("another CFO whose only key's kind is reported unsafe does not sign, so nobody goes at once behind them", () => {
  it("the erasure waits 72 hours, another role and the last passkey are refused; with a colleague whose key works each goes at once", async () => {
    const cleo = await person("cfo", "Cleo CFO"), dana = await person("cfo", "Dana CFO"), kc = await approvalKey(cleo);
    await later(73 * HOUR, cleo, dana);
    await approvalKey(dana, { model: BAD, by: kc });
    await later(73 * HOUR, cleo, dana);
    await reported(BAD);
    expect((await as(me, "POST", `/v1/users/${cleo.id}/role`, { role: "viewer" })).json.code).toBe("last_cfo");
    expect((await as(me, "DELETE", `/v1/users/${cleo.id}/passkeys/${cleo.passkey.credential_id}`)).json.code).toBe("last_cfo");
    const r = await erase(cleo);
    expect([r.status, r.json.waits_until !== undefined]).toEqual([202, true]);
    expect(await pay(cleo, kc)).toBe("approved");
    expect((await stop(cleo.passkey)).json).toMatchObject({ removal: true });
    // Dana, whose key signs nothing, may still go at once: Cleo signs.
    expect((await erase(dana)).status).toBe(200);
    expect(await erased(dana)).toBe(true);
  });

  it("nor does a CFO whose sign-in passkey ended with a restore: they cannot sign in", async () => {
    const cleo = await person("cfo", "Cleo CFO"), dana = await person("cfo", "Dana CFO"), kc = await approvalKey(cleo);
    await later(73 * HOUR, cleo, dana);
    await approvalKey(dana, { by: kc });
    await later(73 * HOUR, cleo, dana);
    await c.env.sql.run("UPDATE credentials SET credential_id = 'ENDED_' || credential_id, x = '', y = '' WHERE user_id = ?", [dana.id]);
    expect((await as(me, "POST", `/v1/users/${cleo.id}/role`, { role: "viewer" })).json.code).toBe("last_cfo");
    expect((await erase(cleo)).status).toBe(202);
  });

  it("a kind reported while the 72 hours run changes nothing about them: the CFO still stops it with the same passkey, and what they do not stop happens", async () => {
    const cleo = await person("cfo", "Cleo CFO");
    await approvalKey(cleo, { model: BAD });
    await later(HOUR, cleo);
    expect((await erase(cleo)).status).toBe(202);
    await reported(BAD);
    expect((await stop(cleo.passkey)).json).toMatchObject({ removal: true });
    expect((await erase(cleo)).status).toBe(202);
    await later(71 * HOUR, cleo);
    expect(await erased(cleo)).toBe(false);
    await later(2 * HOUR);
    expect(await erased(cleo)).toBe(true);
  });
});

describe("the CFO's no, with a key that stopped", () => {
  it("a key that a CFO's key confirmed is no CFO's choice any more once that key's kind is reported: the CFO an owner shut out stops it too", async () => {
    const cleo = await person("cfo", "Cleo CFO"), kc = await approvalKey(cleo, { model: BAD });
    await later(73 * HOUR, cleo);
    const puppet = await person("cfo", "Sock Puppet");
    await approvalKey(puppet, { by: kc });
    expect((await as(me, "POST", `/v1/users/${cleo.id}/deactivate`, {})).status).toBe(200);
    // Confirmed by a CFO's key nobody doubts: it stays.
    expect((await stop(cleo.passkey)).json).toEqual({ removal: false, keys: 0 });
    await reported(BAD);
    expect((await stop(cleo.passkey)).json).toEqual({ removal: false, keys: 1 });
  });

  it("signed in, a CFO whose own key stopped still stops somebody else's new key; one whose key never approved does not", async () => {
    const cleo = await person("cfo", "Cleo CFO"), kc = await approvalKey(cleo, { model: BAD });
    await later(73 * HOUR, cleo);
    const dana = await person("cfo", "Dana CFO"), kd = await approvalKey(dana, { by: kc });
    await reported(BAD);
    // Dana's own key, the only one of a CFO's that is not stopped, still waits.
    const revoke = (w: Who, k: FakeAuthenticator) => as(w, "POST", `/v1/engine/passkeys/${encodeURIComponent(k.credentialId)}/revoke`);
    expect((await revoke(dana, kc)).status).toBe(403);
    expect((await revoke(cleo, kd)).status).toBe(200);
  });
});

describe("the way on that the card names is never refused", () => {
  it("another CFO's new key still waits: the card says from when, before that nobody confirms one, after it that CFO does", async () => {
    const cleo = await person("cfo", "Cleo CFO"), kc = await approvalKey(cleo, { model: BAD });
    await later(73 * HOUR, cleo);
    const dana = await person("cfo", "Dana CFO"), kd = await approvalKey(dana, { by: kc });
    await reported(BAD);
    const w = (await said(cleo))!;
    expect(w).toMatchObject({ code: "stopped_cfo_soon", name: "Dana CFO" });
    expect(w.message).toMatch(/^The key .* Dana CFO's new key approves from 2026-11-14 .* UTC\. After that make a new key here/);
    // The other way, by an owner, is refused while that key waits.
    const early = await enrol(cleo, { add: true, cosign: me });
    expect([early.status, early.json.error]).toEqual([403, expect.stringMatching(/a CFO's new approval key still waits/)]);
    await again(cleo);
    expect((await enrol(cleo, { cosign: me })).status).toBe(403);
    await later(73 * HOUR, cleo, dana);
    expect((await enrol(cleo, { by: kd })).status).toBe(200);
  });

  it("the CFO is being removed as well: the card says that first, and only then the way to a new key, which works", async () => {
    const cleo = await person("cfo", "Cleo CFO");
    await approvalKey(cleo, { model: BAD });
    await later(HOUR, cleo);
    await reported(BAD);
    expect((await said(cleo))!.code).toBe("stopped_cfo_alone");
    const r = await erase(cleo), w = (await said(cleo))!;
    expect(w).toMatchObject({ code: "stopped_leaves", until: r.json.waits_until });
    expect(w.message).toMatch(/removed as CFO at .* UTC\. Is that not right\? Then first stop it/);
    expect((await stop(cleo.passkey)).status).toBe(200);
    expect((await said(cleo))!.code).toBe("stopped_cfo_alone");
    await again(cleo);
    const k = await approvalKey(cleo, { cosign: me });
    expect(await pay(cleo, k)).toBe(403);
    await later(73 * HOUR, cleo);
    expect(await pay(cleo, k)).toBe("approved");
  });

  it("the owner's own key from before the CFO came stopped: the card says so before the CFO goes, and after the 72 hours the owner has a way on", async () => {
    await approvalKey(me, { model: BAD });
    const cleo = await person("cfo", "Cleo CFO");
    await reported(BAD);
    expect(await said(me)).toMatchObject({ code: "stopped_unused", message: expect.stringMatching(/does not approve payments now: the CFO does.*makes a new key first/) as string });
    expect((await engine()).continuity.ready).toBe(false);
    expect((await erase(cleo)).status).toBe(202);
    await later(73 * HOUR);
    expect(await erased(cleo)).toBe(true);
    expect((await said(me))!.code).toBe("stopped_alone");
    const bea = await person("owner", "Bea Owner");
    expect((await said(me))!.code).toBe("stopped_asks");
    const k = await approvalKey(me, { cosign: bea });
    await later(73 * HOUR);
    expect(await pay(me, k)).toBe("approved");
  });

  it("while nobody's approval counts yet, after a CFO's erasure that did not wait, the way the card names works already: the new key waits beside it", async () => {
    await approvalKey(me, { model: BAD });
    const bea = await person("owner", "Bea Owner");
    await reported(BAD);
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_gone', ?, 'cfo.none_left', 'purser', '{}')", [A.id, c.clock.now.toISOString()]);
    expect((await engine()).continuity.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["cfo_gone", "stopped_asks"]));
    const k = await approvalKey(me, { cosign: bea });
    expect(await pay(me, k)).toBe(403);
    await later(73 * HOUR);
    expect(await pay(me, k)).toBe("approved");
  });

  it("deactivated and reactivated after their key stopped, the only CFO gets a new key in 72 hours; a CFO who left can hold it up for 30 days, never longer", async () => {
    const dirk = await person("cfo", "Dirk Left"), kd = await approvalKey(dirk);
    await later(73 * HOUR, dirk);
    const cleo = await person("cfo", "Cleo CFO");
    await approvalKey(cleo, { model: BAD, by: kd });
    await later(73 * HOUR, dirk, cleo);
    expect((await as(me, "POST", `/v1/users/${dirk.id}/deactivate`, {})).status).toBe(200);
    await reported(BAD);
    await again(cleo);
    await approvalKey(cleo, { cosign: me });
    expect((await stop(dirk.passkey)).json).toEqual({ removal: false, keys: 1 });
    await later(31 * DAY, cleo);
    const k = await approvalKey(cleo, { cosign: me });
    expect((await stop(dirk.passkey)).json).toEqual({ removal: false, keys: 0 });
    await later(73 * HOUR, cleo);
    expect(await pay(cleo, k)).toBe("approved");
  });
});

describe("a lost post-quantum key and a key whose kind is reported unsafe", () => {
  const ask = (w: Who, key: { credentialId: string }) => as(w, "POST", "/v1/engine/passkey/pq/recovery", { partner: key.credentialId, reason: "a new laptop: the second key is gone" });
  const confirm = (w: Who, key: FakeAuthenticator, r: { json: Record<string, unknown> }) => as(w, "POST", `/v1/engine/passkey/pq/recovery/${r.json.recovery_id as string}/confirm`, { assertion: sign(key, r.json.challenge as string) });
  async function started(w: Who, key: FakeAuthenticator): Promise<Record<string, unknown>> {
    const r = await ask(w, key);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const ok = await confirm(w, key, r);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    return ok.json;
  }
  /** Binds a post-quantum key to `key`, the one the server names; `vouch`: an earlier one that signs for it. */
  async function bind(w: Who, key: FakeAuthenticator, leg: SoftLeg, vouch?: SoftLeg) {
    const s = await as(w, "POST", "/v1/engine/passkey/pq/start");
    if (s.status !== 200) return s;
    expect(s.json.partner).toBe(key.credentialId);
    const ch = challengeFor(pqBindHash(key.credentialId, leg.id, leg.spkiSha256));
    return as(w, "POST", "/v1/engine/passkey/pq/finish", { credential: await leg.register({ challenge: s.json.challenge as string, ...AT }), partner_binding: sign(key, ch), pq_binding: await leg.sign({ challenge: ch, ...AT }), ...(vouch ? { vouch: await vouch.sign({ challenge: ch, ...AT }) } : {}) });
  }
  const address = async (w: Who, email: string) => { expect((await as(me, "POST", `/v1/users/${w.id}/profile`, { email })).status).toBe(200); };
  const drop = (w: Who, k: FakeAuthenticator) => as(w, "POST", `/v1/engine/passkeys/${encodeURIComponent(k.credentialId)}/revoke`);

  it("the only colleague's key stopped: they can confirm nothing, so the person's own passkey starts the 72 hours, told to everyone, and the colleague still stops it", async () => {
    const mine = await approvalKey(me);
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    const bea = await person("owner", "Bea Owner");
    await address(me, "olivia@example.com"); await address(bea, "bea@example.com");
    await approvalKey(bea, { model: BAD, by: mine });
    await later(73 * HOUR, bea);
    // While her key works it takes the two of them.
    expect((await confirm(me, mine, await ask(me, mine))).json).toMatchObject({ not_before: null });
    await reported(BAD);
    mails.length = 0;
    const r = await started(me, mine);
    expect(r).toMatchObject({ alone: true });
    expect(mails.map((m) => m.to)).toEqual(expect.arrayContaining(["olivia@example.com", "bea@example.com"]));
    expect((await as(bea, "POST", `/v1/engine/passkey/pq/recovery/${r.recovery_id as string}/cancel`)).status).toBe(200);
    await started(me, mine);
    const next = new SoftLeg();
    expect((await bind(me, mine, next)).status).toBe(409);
    await later(73 * HOUR);
    expect((await bind(me, mine, next)).status).toBe(200);
    expect(await pay(me, mine, next)).toBe("approved");
  });

  it("a colleague's new key that still waits does count: then it takes the two of them", async () => {
    const mine = await approvalKey(me);
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    await address(me, "olivia@example.com");
    const bea = await person("owner", "Bea Owner");
    await later(73 * HOUR, bea);
    await approvalKey(bea, { by: mine });
    await reported(BAD);
    expect((await confirm(me, mine, await ask(me, mine))).json).toMatchObject({ not_before: null });
  });

  it("the person's own passkey stopped: its post-quantum key cannot be replaced, said at once; a new passkey first, then the 72 hours, and both sign", async () => {
    const mine = await approvalKey(me, { model: BAD });
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    await address(me, "olivia@example.com");
    const bea = await person("owner", "Bea Owner");
    await later(73 * HOUR, bea);
    await reported(BAD);
    const no = await ask(me, mine);
    expect(no.status).toBe(409);
    expect(no.json.error).toMatch(/unsafe.*first get a new approval key/);
    const fresh = await approvalKey(me, { add: true, cosign: bea });
    await later(73 * HOUR, bea);
    // Both keys are still there: the new post-quantum key goes to the one that signs.
    expect(await started(me, fresh)).toMatchObject({ alone: true });
    await later(73 * HOUR, bea);
    const next = new SoftLeg();
    expect((await bind(me, fresh, next)).status).toBe(200);
    expect(await pay(me, fresh, next)).toBe("approved");
    expect((await drop(me, mine)).status).toBe(200);
  });

  it("a post-quantum key that is not lost signs for the one of the new passkey, while the stopped passkey is still there: no second wait", async () => {
    const mine = await approvalKey(me, { model: BAD }), leg = new SoftLeg();
    expect((await bind(me, mine, leg)).status).toBe(200);
    const bea = await person("owner", "Bea Owner");
    await reported(BAD);
    const fresh = await approvalKey(me, { add: true, cosign: bea }), next = new SoftLeg();
    await later(73 * HOUR);
    expect((await bind(me, fresh, next, leg)).status).toBe(200);
    expect(await pay(me, fresh, next)).toBe("approved");
  });

  it("the kind reported while the 72 hours run: that wait binds nothing any more and keeps nobody from a new one", async () => {
    const mine = await approvalKey(me, { model: BAD });
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    await address(me, "olivia@example.com");
    const bea = await person("owner", "Bea Owner");
    await later(73 * HOUR, bea);
    await started(me, mine);
    await reported(BAD);
    expect((await engine()).pq_recovery).toBeUndefined();
    await later(73 * HOUR, bea);
    expect((await bind(me, mine, new SoftLeg())).status).toBe(409);
    const fresh = await approvalKey(me, { add: true, cosign: bea });
    await later(73 * HOUR, bea);
    expect(await started(me, fresh)).toMatchObject({ alone: true });
  });

  it("a wait two people confirmed, one of them with a key whose kind is reported since: it no longer counts, and is asked for anew", async () => {
    const mine = await approvalKey(me);
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    await address(me, "olivia@example.com");
    const bea = await person("owner", "Bea Owner");
    const kb = await approvalKey(bea, { model: BAD, by: mine });
    await later(73 * HOUR, bea);
    const r = await ask(me, mine);
    expect((await confirm(me, mine, r)).json).toMatchObject({ not_before: null });
    expect((await confirm(bea, kb, r)).json.not_before).toEqual(expect.any(String));
    await reported(BAD);
    await later(73 * HOUR, bea);
    expect((await bind(me, mine, new SoftLeg())).status).toBe(409);
    expect(await started(me, mine)).toMatchObject({ alone: true });
  });

  it("with the company's key log on, a key an owner confirmed binds none: said when it is asked for, and the one it confirms does", async () => {
    c.close();
    await start({ keyLogSecret: "k".repeat(48) });
    const mine = await approvalKey(me, { model: BAD });
    expect((await bind(me, mine, new SoftLeg())).status).toBe(200);
    await address(me, "olivia@example.com");
    const bea = await person("owner", "Bea Owner");
    await later(73 * HOUR, bea);
    await reported(BAD);
    const first = await approvalKey(me, { add: true, cosign: bea });
    await later(73 * HOUR, bea);
    const no = await ask(me, first);
    expect([no.status, no.json.error]).toEqual([409, expect.stringMatching(/first add another approval key, and confirm it with this one/)]);
    const second = await approvalKey(me, { add: true, by: first });
    await later(73 * HOUR, bea);
    expect(await started(me, second)).toMatchObject({ alone: true });
    await later(73 * HOUR, bea);
    const next = new SoftLeg();
    expect((await bind(me, second, next)).status).toBe(200);
    expect(await pay(me, second, next)).toBe("approved");
  });
});
