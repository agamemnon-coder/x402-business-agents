// Purser Cloud's signed actions and the passkey's counter (24 Dec 2026). Each of them checks a person's passkey over one
// exact thing: an agent's over-limit ask, a passport, a delegation, a second owner's co-signature, a hold action, a
// lost-laptop report, a card action, an access review. If another signature by the same key (a copy of it) moved the
// counter while this one was being checked, the action is refused and nothing of it is kept. And where the counter goes
// with the action in one write (passport, ask, delegation, review), a write that lost another race leaves the counter
// where it was: "nothing of this request was written: send it again" is true, and the same signature then counts once.
// No network.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deviceRevocations } from "../cloud/src/deviceLost.js";
import { delegationChallenge } from "../cloud/src/headless/delegation.js";
import { holdChallengeOf, startHoldAction, takeHoldAction } from "../cloud/src/holdActions.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import type { SqlValue } from "../cloud/src/store.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { passportChallenge, signSpend } from "../src/agentpass/passport.js";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import type { DB } from "../src/db/open.js";
import { accessReviewChallengeOf } from "../src/lib/challengeDomain.js";
import { lostChallengeOf } from "../src/notary/revocation.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { AwxCardsDesk } from "../worker/src/awxCards.js";
import { fakeSandbox } from "./support/awxCardsFake.js";
import { addPerson, aDayOn, boundProof, cloudAssertion, ORIGIN, RP, stepUpHeaders, testCloud, usedMeanwhile, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const agentKey = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
let c: TestCloud, t: TestTenant, cfo: TestPerson;
const ledgers = new Map<string, DB>();

const start = async (engine = false) => {
  c = testCloud(engine ? { engine: true, onLedger: (id, l) => { ledgers.set(id, l); } } : {});
  t = await c.tenant("northwind");
  if (!engine) { cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO"); await aDayOn(c, "northwind", t, cfo); }
};
beforeEach(() => { useCloudPqSecret("counter-race-test-secret-not-a-real-one-0123456789abc"); });
afterEach(() => { useCloudPqSecret(null); c.close(); });

const post = (path: string, key: string, body: unknown) => c.req("POST", path, { key, body });
const rows = async (table: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, [t.id]))!.n;
const counterOf = async (p: TestPerson["passkey"]) => (await c.env.sql.first<{ counter: number }>("SELECT counter FROM credentials WHERE credential_id = ?", [p.credential_id]))!.counter;

/** Each signed action up to its signed request: `send` sends that one request (again and again the same signature). */
async function passport() {
  const d = await post("/v1/agents/passports/draft", cfo.session, { agent_id: "sourcing", agent_name: "Sourcing agent", agent_key: agentKey, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id });
  const sha = d.json.sha256 as string, body = { body: d.json.body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) };
  return { sha, send: () => post("/v1/agents/passports", cfo.session, body) };
}
async function ask() {
  const p = await passport();
  expect((await p.send()).status).toBe(201);
  const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: p.sha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 70_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
  const r = await c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: p.sha, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency } } });
  const id = r.json.ask_id as string, body = { credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, challengeFor(r.json.request_sha256 as string)) };
  const status = async () => (await c.env.sql.first<{ status: string }>("SELECT status FROM agent_spend_asks WHERE id = ?", [id]))!.status;
  return { status, send: () => post(`/v1/agents/asks/${id}/approve`, cfo.session, body) };
}
async function delegation() {
  const deputy = await addPerson(c, "northwind", t.session, "accountant", "Dana Deputy");
  const d = await post("/v1/headless/delegations/draft", cfo.session, { deputy: deputy.id, max_cents: 80_000, currency: "EUR", days: 7 });
  const body = { terms: d.json.terms, credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, delegationChallenge(d.json.terms_sha256 as string)) };
  return { send: () => post("/v1/headless/delegations", cfo.session, body) };
}
async function review() {
  const r = await c.req("GET", "/v1/access-review", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
  const ch = await post("/v1/access-review/challenge", t.session, { fingerprint: r.json.fingerprint });
  const body = { challenge_id: ch.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string)) };
  const signed = async () => (await c.env.sql.all("SELECT id FROM security_events WHERE tenant_id = ? AND kind = 'access_review.signed'", [t.id])).length;
  return { signed, send: () => post("/v1/access-review/sign-off", t.session, body) };
}

describe("another signature by the same key moved the counter while this one was checked: refused, nothing kept", () => {
  it("an agent's over-limit ask: it stays waiting", async () => {
    await start();
    const a = await ask(), seen = usedMeanwhile(c);
    expect(await a.send()).toMatchObject({ status: 403, json: { code: "cfo_signature", error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(await a.status()).toBe("waiting");
    expect(await counterOf(cfo.passkey)).toBe(900);
  });

  it("the second person's approval of an ask: it stays at one", async () => {
    await start();
    const a = await ask();
    expect((await a.send()).json).toMatchObject({ status: "first_approved" });
    const { id, request_sha256 } = (await c.env.sql.first<{ id: string; request_sha256: string }>("SELECT id, request_sha256 FROM agent_spend_asks"))!;
    usedMeanwhile(c);
    expect(await post(`/v1/agents/asks/${id}/approve`, t.session, { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challengeFor(request_sha256)) })).toMatchObject({ status: 403, json: { code: "cfo_signature" } });
    expect(await a.status()).toBe("first_approved");
  });

  it("a passport: none is issued", async () => {
    await start();
    const p = await passport(), seen = usedMeanwhile(c);
    expect(await p.send()).toMatchObject({ status: 403, json: { code: "cfo_signature", error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(await rows("agent_passports")).toBe(0);
  });

  it("a delegation: none is kept", async () => {
    await start();
    const d = await delegation(), seen = usedMeanwhile(c);
    expect(await d.send()).toMatchObject({ status: 403, json: { code: "cfo_signature", error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(await rows("headless_delegations")).toBe(0);
  });

  it("an access review: not signed off", async () => {
    await start();
    const r = await review(), seen = usedMeanwhile(c);
    expect(await r.send()).toMatchObject({ status: 401, json: { code: "signature", error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(await r.signed()).toBe(0);
  });

  it("a lost-laptop report: nothing is revoked", async () => {
    await start();
    const report = { schema: "purser/device-lost/v1", company: t.id, device: "purser-n2-thinkpad", reported_at: c.clock.now.toISOString().replace(/\.\d{3}Z$/, "Z"), revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: [] }, wipe: true };
    const ch = await post("/v1/security/devices/lost/challenge", t.session, { report });
    expect(ch.status, JSON.stringify(ch.json)).toBe(200);
    const body = { challenge_id: ch.json.challenge_id, report, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string)) };
    const seen = usedMeanwhile(c);
    expect(await post("/v1/security/devices/lost", t.session, body)).toMatchObject({ status: 403, json: { error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(await deviceRevocations(c.env.sql, t.id)).toEqual([]);
  });

  it("a card action: nothing is sent to the card partner", async () => {
    await start();
    const s = fakeSandbox(), desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "id", AIRWALLEX_API_KEY: "k", AWX_CARDS_WRITE: "on" }, { fetchImpl: s.fetchImpl });
    c.env.awxCards = { ask: (a) => desk.ask(a) };
    await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', '2026-11-08T00:00:00Z') ON CONFLICT(key) DO UPDATE SET value = 'on'");
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 1, '2026-11-01T10:00:00Z', 'sourcing', 'card.issued', 'sourcing', ?, '0', '1')", [t.id, JSON.stringify({ agent: "sourcing", last4: "0000", limits: "30.00 / 100.00", currency: "EUR", nickname: "sourcing agent: software" })]);
    const asked = await post("/v1/cards/actions", t.session, { kind: "issue", agent: "sourcing" });
    expect(asked.status, JSON.stringify(asked.json)).toBe(201);
    const action = asked.json.action as { id: string; challenge: string };
    const seen = usedMeanwhile(c);
    expect(await post(`/v1/cards/actions/${action.id}/sign`, t.session, { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, action.challenge) })).toMatchObject({ status: 401, json: { error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(s.calls.filter((x) => x.startsWith("POST ") && x !== "POST /authentication/login")).toEqual([]);
    expect(await c.env.sql.first("SELECT status FROM card_actions WHERE id = ?", [action.id])).toEqual({ status: "pending" });
  });

  it("a hold action (here the company's own account): nothing is set", async () => {
    await start(true);
    const own = { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
    const proof = await boundProof(c, t.session, t.ownerPasskey, { action: "own_account", target: "own-account", text: `${own.name}\n${own.iban}\n${own.bic}` });
    const seen = usedMeanwhile(c);
    expect(await post("/v1/engine/own-account", t.session, { ...own, ...proof })).toMatchObject({ status: 403, json: { error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect((await c.req("GET", "/v1/engine/own-account", { key: t.session })).json.account).toMatchObject({ set: false });
  });

  it("a hold action whose counter callback answers no: refused; the same signature again is refused as used", async () => {
    await start();
    const statement = { action: "own_account" as const, company: t.id, target: "own-account", other: null, text: "Northwind" }, now = c.clock.now, at = { tenantId: t.id, user: cfo.id, statement, now };
    const key = (await c.env.sql.first<{ x: string; y: string; counter: number }>("SELECT x, y, counter FROM credentials WHERE credential_id = ?", [cfo.passkey.credential_id]))!;
    const take = async (free: boolean) => {
      const ch = await startHoldAction(c.env.sql, at);
      if (!ch.ok) throw new Error(ch.reason);
      const signed = { ...at, challengeId: ch.challenge_id, assertion: cloudAssertion(cfo.passkey, holdChallengeOf(ch.statement_sha256, ch.nonce)), signer: { ...key, user_id: cfo.id, erased_at: null }, origin: ORIGIN, rpId: RP };
      return [await takeHoldAction(c.env.sql, { ...signed, bump: async () => free }), await takeHoldAction(c.env.sql, { ...signed, bump: async () => true })];
    };
    expect(await take(false)).toEqual([{ ok: false, status: 403, reason: expect.stringContaining("(counter)") as string }, { ok: false, status: 403, reason: expect.stringContaining("used or expired") as string }]);
    expect((await take(true))[0]).toEqual({ ok: true });
  });

  it("a second owner's co-signature: no approval key is enrolled", async () => {
    await start(true);
    const enrol = async (session: string, extra: (challenge: string) => object) => {
      const s = await post("/v1/engine/passkey/start", session, undefined);
      const credential = new FakeAuthenticator().register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
      const first = await post("/v1/engine/passkey/finish", session, { code: s.json.code, credential });
      return first.status === 409 ? post("/v1/engine/passkey/finish", session, { code: s.json.code, credential, ...extra((first.json.endorse as { challenge: string }).challenge) }) : first;
    };
    expect((await enrol(t.session, () => ({}))).status).toBe(200);
    const second = await addPerson(c, "northwind", t.session, "owner", "Second Owner");
    let seen = () => 0;
    const r = await enrol(second.session, (challenge) => { seen = usedMeanwhile(c); return { cosign: { credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, challenge) } }; });
    expect(r).toMatchObject({ status: 403, json: { error: expect.stringContaining("(counter)") as string } });
    expect(seen()).toBe(1);
    expect(ledgers.get(t.id)!.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE status = 'ACTIVE'").get()).toEqual({ n: 1 });
  });
});

describe("a write that lost another race takes the counter back with it", () => {
  /** The batch that writes `table` fails once at its end, as when another request for the company committed first. */
  const lostRace = (table: string) => {
    const { sql } = c.env, batch = sql.batch.bind(sql);
    let done = 0;
    sql.batch = async (s: { sql: string; params?: SqlValue[] }[]) => {
      if (done || !s.some((x) => new RegExp(`^(INSERT INTO|UPDATE) ${table}\\b`).test(x.sql))) return batch(s);
      done++;
      return batch([...s, { sql: "INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, 'lost-race', NULL, '')", params: [t.id] }]);
    };
    return () => done;
  };
  /** Told that nothing was written; the counter is where it was; the same signed request then goes through, once. */
  const againGoes = async (table: string, p: TestPerson["passkey"], send: () => ReturnType<typeof post>, ok: number) => {
    const before = await counterOf(p), seen = lostRace(table);
    expect(await send()).toMatchObject({ status: 409, json: { error: expect.stringContaining("nothing of this request was written: send it again") as string } });
    expect(seen()).toBe(1);
    expect(await counterOf(p)).toBe(before);
    expect((await send()).status).toBe(ok);
    expect(await counterOf(p)).toBeGreaterThan(before);
    expect((await send()).status).toBeGreaterThanOrEqual(400);
  };

  it("a passport", async () => {
    await start();
    await againGoes("agent_passports", cfo.passkey, (await passport()).send, 201);
    expect(await rows("agent_passports")).toBe(1);
  });

  it("an agent's over-limit ask", async () => {
    await start();
    const a = await ask();
    await againGoes("agent_spend_asks", cfo.passkey, a.send, 200);
    expect(await a.status()).toBe("first_approved");
  });

  it("a delegation", async () => {
    await start();
    await againGoes("headless_delegations", cfo.passkey, (await delegation()).send, 201);
    expect(await rows("headless_delegations")).toBe(1);
  });

  it("an access review: the counter is back; its one-time challenge was used, so the owner starts the sign-off again", async () => {
    await start();
    const r = await review(), before = await counterOf(t.ownerPasskey);
    lostRace("security_events");
    expect((await r.send()).status).toBe(409);
    expect([await r.signed(), await counterOf(t.ownerPasskey)]).toEqual([0, before]);
    expect(await r.send()).toMatchObject({ status: 401, json: { code: "challenge" } });
    expect((await (await review()).send()).status).toBe(200);
    expect(await r.signed()).toBe(1);
  });

  it("a passkey removed meanwhile signs for nothing", async () => {
    await start();
    const p = await passport(), { sql } = c.env, batch = sql.batch.bind(sql);
    sql.batch = async (s) => { if (s.some((x) => x.sql.startsWith("INSERT INTO agent_passports"))) await sql.run("DELETE FROM credentials WHERE credential_id = ?", [cfo.passkey.credential_id]); return batch(s); };
    const r = await p.send();
    expect([r.status, r.json.code]).toEqual([403, "cfo_signature"]);
    expect(await rows("agent_passports")).toBe(0);
  });

  it("a counter that stays 0 (most phones) keeps signing, and the guard leaves no row behind", async () => {
    await start();
    const p = await passport(), db = new TenantDb(c.env.sql, t.id), id = cfo.passkey.credential_id;
    await c.env.sql.run("UPDATE credentials SET counter = 0 WHERE credential_id = ?", [id]);
    const before = await rows("push_log");
    for (let i = 0; i < 2; i++) expect(await db.applySigned(id, 0, [])).toBe(true);
    expect(await rows("push_log")).toBe(before);
    expect((await p.send()).status).toBe(201);
    expect(await db.applySigned(id, 0, [])).toBe(false);
  });
});
