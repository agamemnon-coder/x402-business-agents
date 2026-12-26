// Key transparency in Purser Cloud (cloud/src/keylog, docs/security/key-transparency.md), through its routes, with the
// key log's secret set: each company's approver-key log is kept by tenant id, its signed heads go to the outside witness
// (blinded: no tenant id, no entry), its latest head is anchored in D1 by tenant id, every key event is told to every
// owner, and an alarm (a fork, an approval key the log does not hold) is a critical security event told to every owner.
// One company's GET /v1/engine/keylog never holds or reveals another's entries, and the SDK's verifier refuses another
// company's log under this company's pins. Test values only; no network (the webhook and e-mail go to the test's outbound).
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { onKeyLogHead, type KeyLogHeadForWitness } from "../cloud/src/keylog/witness.js";
import { canonicalJson, KeyLogEntry } from "../src/keylog/entry.js";
import { signTreeHead, keyLogSigner } from "../src/keylog/head.js";
import { entryBytes } from "../src/keylog/entry.js";
import { leafHashOf, rootOf } from "../src/keylog/merkle.js";
import { openDb, type DB } from "../src/db/open.js";
import { endorsementChallenge } from "../src/engine/host.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { companyKeyLog } from "../cloud/src/keylog/setup.js";
import { appendKeyEvent, dropKeyLog, verifiedKeyLog } from "../src/keylog/log.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { checkKeyLog, type KeyLogAnswer } from "../sdk/typescript/src/keylog.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

/** A test value of the length the Worker's secret has (openssl rand -base64 32): not a secret. */
const SECRET = "dGVzdC1vbmx5LWtleWxvZy1zZWNyZXQtbm90LXNlY3JldA==";
const mlDsa65 = (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, ctx: Uint8Array) => ml_dsa65.verify(sig, msg, pub, { context: ctx });

async function enrol(c: TestCloud, session: string, phone: FakeAuthenticator, by?: FakeAuthenticator) {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
  if (s.status !== 200) throw new Error(JSON.stringify(s.json));
  const credential = phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (first.status !== 409 || !by) return first;
  const endorse = first.json.endorse as { challenge: string };
  return c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: by.sign({ challenge: endorse.challenge, origin: ORIGIN, rpId: RP, counter: 2 }) } });
}
const kinds = async (c: TestCloud, session: string) => ((await c.req("GET", "/v1/security/events", { key: session })).json.items as { kind: string; detail: Record<string, string> }[]);

describe("Purser Cloud's key log, per company", () => {
  const ledgers = new Map<string, DB>();
  const witnessed: KeyLogHeadForWitness[] = [];
  const tenants: string[] = [];
  let c: TestCloud, stop: () => void;
  beforeAll(() => {
    c = testCloud({ engine: true, keyLogSecret: SECRET, onLedger: (tenant, db) => { ledgers.set(tenant, db); } });
    c.env.retryDelayMs = 0;
    stop = onKeyLogHead((h) => { witnessed.push(h); });
  });
  afterAll(() => { stop(); c.close(); });

  it("logs each company's keys apart: its own entries only, its own blinded log, its own anchor; the SDK refuses one company's log under the other's pins", { timeout: 30_000 }, async () => {
    const acme = await c.tenant("acme"), beta = await c.tenant("beta");
    tenants.push(acme.id, beta.id);
    const owner = new FakeAuthenticator(), cfoKey = new FakeAuthenticator(), betaKey = new FakeAuthenticator();
    expect((await enrol(c, acme.session, owner)).status).toBe(200);
    const cfo = await addPerson(c, "acme", acme.session, "cfo", "Carla CFO");
    const second = await enrol(c, cfo.session, cfoKey, owner);
    expect(second.status, JSON.stringify(second.json)).toBe(200);
    expect((await enrol(c, beta.session, betaKey)).status).toBe(200);

    const a = (await c.req("GET", "/v1/engine/keylog", { key: acme.session })).json as unknown as KeyLogAnswer & { state: string; log_id: string; public_keys: { ed25519: string; ml_dsa_65: string }; keys: { credential_id: string; can_approve: boolean }[] };
    const b = (await c.req("GET", "/v1/engine/keylog", { key: beta.session })).json as unknown as typeof a;
    expect(a.state).toBe("ok");
    expect(a.entries.map((e) => [e.seq, e.credential_id, e.authorised_by.kind])).toEqual([[0, owner.credentialId, "first_key"], [1, cfoKey.credentialId, "approver_key"]]);
    expect(b.entries.map((e) => e.credential_id)).toEqual([betaKey.credentialId]);
    // Neither answer holds or names the other company's keys, log or tenant id.
    const aText = JSON.stringify(a), bText = JSON.stringify(b);
    for (const x of [betaKey.credentialId, b.log_id, beta.id]) expect(aText).not.toContain(x);
    for (const x of [owner.credentialId, cfoKey.credentialId, a.log_id, acme.id]) expect(bText).not.toContain(x);
    // The blinded log id is the company's own, derived from the secret; it is not the tenant id.
    expect(a.log_id).toBe(keyLogSigner(SECRET, acme.id).logId);
    expect(a.log_id).not.toContain(acme.id);
    // The client's own check, with the pins the answer names (pinned once, trust on first use).
    const pinsA = { logId: a.log_id, ed25519: a.public_keys.ed25519, mlDsa65: a.public_keys.ml_dsa_65 };
    const ok = checkKeyLog(a, { pins: pinsA, mlDsa65 });
    expect(ok.ok && ok.keys.map((k) => k.credential_id)).toEqual([owner.credentialId, cfoKey.credentialId]);
    expect(checkKeyLog(b, { pins: pinsA, mlDsa65 })).toMatchObject({ ok: false, reason: "the tree head is another log's" });
    // The anchors in D1: one row per company, by tenant id.
    const anchors = await c.env.sql.all<{ tenant_id: string; size: number }>("SELECT tenant_id, size FROM keylog_anchors ORDER BY size");
    expect(anchors).toEqual(expect.arrayContaining([{ tenant_id: acme.id, size: 2 }, { tenant_id: beta.id, size: 1 }]));
    // ?from= and ?credential= add the proofs a client checks.
    const proofs = (await c.req("GET", `/v1/engine/keylog?from=1&credential=${cfoKey.credentialId}`, { key: acme.session })).json as { consistency: { from_size: number }; inclusion: { seq: number } };
    expect(proofs.consistency.from_size).toBe(1);
    expect(proofs.inclusion.seq).toBe(1);
    // Another company's credential is not in this log: no inclusion proof for it.
    expect(((await c.req("GET", `/v1/engine/keylog?credential=${betaKey.credentialId}`, { key: acme.session })).json as { inclusion: unknown }).inclusion).toBeNull();
    expect((await c.req("GET", "/v1/engine/keylog?credential=../x", { key: acme.session })).status).toBe(400);
  });

  it("hands every new head to the witness, blinded: the log id, size, root and signatures, never a tenant id or an entry", () => {
    expect(witnessed.length).toBeGreaterThanOrEqual(3);
    for (const w of witnessed) {
      expect(Object.keys(w.head).sort()).toEqual(["key_id", "log", "pq_key_id", "pq_sig", "root", "sig", "sig_scheme", "size", "ts", "v"]);
      for (const id of tenants) expect(JSON.stringify(w)).not.toContain(id);
    }
    expect(new Set(witnessed.map((w) => w.head.log)).size).toBe(2);
  });

  it("tells every owner of each key event, and raises the alarm to every owner on a fork and on a key the log does not hold", { timeout: 30_000 }, async () => {
    const acme = await c.tenant("gamma");
    const owner = new FakeAuthenticator();
    expect((await enrol(c, acme.session, owner)).status).toBe(200);
    expect((await kinds(c, acme.session)).filter((e) => e.kind === "approval_key.logged").map((e) => e.detail.authorised)).toEqual(["first_key"]);
    // Whoever holds the log key rewrites history (re-signed), behind the cloud's back: the next action raises the alarm.
    const db = ledgers.get(acme.id)!;
    const rows = (db.prepare("SELECT entry_json FROM keylog_entries WHERE tenant_id = ? ORDER BY seq").all(acme.id) as { entry_json: string }[]).map((r) => KeyLogEntry.parse(JSON.parse(r.entry_json)));
    const changed = { ...rows[0]!, at: "2026-01-01T00:00:00.000Z" };
    db.prepare("UPDATE keylog_entries SET entry_json = ? WHERE tenant_id = ? AND seq = 0").run(canonicalJson(changed), acme.id);
    db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ? AND size = 1").run(JSON.stringify(signTreeHead(keyLogSigner(SECRET, acme.id), 1, rootOf([leafHashOf(entryBytes(changed))]), new Date().toISOString())), acme.id);
    const view = (await c.req("GET", "/v1/engine/keylog", { key: acme.session })).json as { state: string; reason: string; keys: unknown[] };
    expect(view).toMatchObject({ state: "fork", keys: [] });
    const events = await kinds(c, acme.session);
    expect(events.filter((e) => e.kind === "keylog.alarm").map((e) => e.detail.kind)).toContain("fork");
  });

  it("an approval key written into the database without a log entry: listed as unlogged, alarmed to every owner, and its endorsement of a new key refused", { timeout: 30_000 }, async () => {
    const t = await c.tenant("delta");
    const owner = new FakeAuthenticator(), evil = new FakeAuthenticator(), next = new FakeAuthenticator();
    expect((await enrol(c, t.session, owner)).status).toBe(200);
    const db = ledgers.get(t.id)!;
    const row = db.prepare("SELECT * FROM passkeys WHERE credential_id = ?").get(owner.credentialId) as Record<string, unknown>;
    // The attacker's key, with a public key of their own (copied from a key they enrolled elsewhere), straight into the ledger.
    const elsewhere = testCloud({ engine: true, onLedger: (_x, d) => { ledgers.set("elsewhere", d); } });
    const e = await elsewhere.tenant("elsewhere");
    await enrol(elsewhere, e.session, evil);
    const evilCose = (ledgers.get("elsewhere")!.prepare("SELECT public_key FROM passkeys WHERE credential_id = ?").get(evil.credentialId) as { public_key: string }).public_key;
    elsewhere.close();
    db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES (?, ?, 0, NULL, ?, ?, 'Mallory', NULL, '{}', ?, 'ACTIVE')")
      .run(evil.credentialId, evilCose, row.rp_id, row.origin, new Date().toISOString());
    const view = (await c.req("GET", "/v1/engine/keylog", { key: t.session })).json as { unlogged: { credential_id: string }[] };
    expect(view.unlogged.map((u) => u.credential_id)).toEqual([evil.credentialId]);
    expect((await kinds(c, t.session)).filter((x) => x.kind === "keylog.alarm").map((x) => x.detail.kind)).toContain("unlogged_key");
    // A new key vouched for by the unlogged key is not enrolled (the seal stops it first here, the log in any case).
    const cfo = await addPerson(c, "delta", t.session, "cfo", "Dan CFO");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: cfo.session });
    const credential = next.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
    const first = await c.req("POST", "/v1/engine/passkey/finish", { key: cfo.session, body: { code: s.json.code, credential } });
    const endorse = first.json.endorse as { challenge: string };
    const refused = await c.req("POST", "/v1/engine/passkey/finish", { key: cfo.session, body: { code: s.json.code, credential, endorsement: evil.sign({ challenge: endorse.challenge ?? endorsementChallenge(next.credentialId, next.spkiSha256), origin: ORIGIN, rpId: RP, counter: 5 }) } });
    expect(refused.status).toBe(403);
    const after = (await c.req("GET", "/v1/engine/keylog", { key: t.session })).json as { entries: { credential_id: string }[] };
    expect(after.entries.map((x) => x.credential_id)).toEqual([owner.credentialId]);
  });
});

describe("a mail service that is slow", () => {
  it("holds up the action that made the key event and no other, and each owner is told of the event once", { timeout: 30_000 }, async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("slow-mail"), db = openDb(":memory:"), asked: string[] = [];
      await c.env.sql.run("UPDATE users SET email = 'olga@acme.test' WHERE id = ?", [t.owner]);
      let answer = () => {};
      const email = { name: "cloudflare", send: (m: { subject: string }) => new Promise<{ ok: boolean; status: number; retryable: boolean }>((done) => { asked.push(m.subject); answer = () => done({ ok: true, status: 200, retryable: false }); }) };
      const log = await companyKeyLog({ db, sql: c.env.sql, tenantId: t.id, secret: SECRET, otherLedger: null, notice: { alerts: { email } } });
      const k = new FakeAuthenticator(), cose = Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(k.publicJwk.x, "base64url")], [-3, Buffer.from(k.publicJwk.y, "base64url")]]) as never)).toString("base64url");
      appendKeyEvent(db, { event: "enrol", credential_id: k.credentialId, key: { cose, rp_id: RP, origin: ORIGIN }, authorised_by: { kind: "first_key" } }, new Date());
      const first = log.flush();
      await vi.waitFor(() => expect(asked).toHaveLength(1));
      // Another request of the same company, such as a payment: it does not wait for that mail and tells nobody again.
      const next = await Promise.race([log.flush().then(() => "done"), new Promise((r) => setTimeout(() => r("waits"), 3_000))]);
      const alerted = async () => (await c.env.sql.first<{ alerted: number }>("SELECT alerted FROM keylog_anchors WHERE tenant_id = ?", [t.id]))?.alerted ?? 0;
      expect([next, asked.length]).toEqual(["done", 1]);
      // And it does not write down that the owners were told while that is still going on.
      expect(await alerted()).toBe(0);
      answer();
      await first;
      expect(await alerted()).toBe(1);
      expect((await c.env.sql.all("SELECT 1 AS x FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.logged'", [t.id])).length).toBe(1);
    } finally { c.close(); }
  });
});

describe("the log key rotates with the Worker secret", () => {
  /** A second test value of the same shape: not a secret. */
  const NEXT = "bmV4dC10ZXN0LW9ubHkta2V5bG9nLXNlY3JldC1ub3Qtc2VjcmV0";
  const cose = (k: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(k.publicJwk.x, "base64url")], [-3, Buffer.from(k.publicJwk.y, "base64url")]]) as never)).toString("base64url");

  it("with the old secret as the previous one, the same tree is signed again with the new key under the same log id; without it, the log does not verify", { timeout: 30_000 }, async () => {
    const c = testCloud();
    try {
      const tenantId = (await c.tenant("rotation")).id;
      const db = openDb(":memory:");
      const first = await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: SECRET, otherLedger: null });
      expect(first.on).toBe(true);
      appendKeyEvent(db, { event: "enrol", credential_id: new FakeAuthenticator().credentialId, key: { cose: cose(new FakeAuthenticator()), rp_id: RP, origin: ORIGIN }, authorised_by: { kind: "first_key" } }, new Date());
      await first.flush();
      const before = verifiedKeyLog(db);
      if (!before?.ok) throw new Error("the log does not verify");
      dropKeyLog(db);
      // A new secret alone: the stored head is not the new key's, so nothing counts, and the alarm is raised.
      await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: NEXT, otherLedger: null });
      expect(verifiedKeyLog(db)).toMatchObject({ ok: false, kind: "bad_head" });
      dropKeyLog(db);
      // With the old secret as the previous one: handed over.
      await companyKeyLog({ db, sql: c.env.sql, tenantId, secret: NEXT, otherLedger: null, previousSecret: SECRET });
      const after = verifiedKeyLog(db);
      if (!after?.ok) throw new Error(`the log does not verify after the handover: ${after?.ok === false ? after.reason : "off"}`);
      expect(after.log.head).toMatchObject({ size: 1, root: before.log.head!.root, log: before.log.head!.log, key_id: keyLogSigner(NEXT, tenantId).keyId });
      expect(after.log.entries).toEqual(before.log.entries);
      const told = await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? ORDER BY at", [tenantId]);
      expect(told.map((x) => x.kind)).toContain("keylog.key_rotated");
    } finally { c.close(); }
  });
});
