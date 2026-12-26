// Signed audit checkpoints in Purser Cloud's hosted engine (30 Nov; cloud/src/engine/checkpoints.ts): a company's engine
// in its Durable Object (cloud/src/engine/hostWorker.ts openHost), in plain Node, the object's storage the stand-in of
// test/support/doStorage.ts and the cloud's database a D1 stand-in with the cloud's migrations. With the Worker secret
// PURSER_CLOUD_CHECKPOINT_KEY each company's checkpoints are signed with an Ed25519 key derived from it and the company's
// id (HKDF-SHA256); a writer of the object's SQLite (ledger and stored checkpoints both) cannot sign one, another
// company's key signs nothing here, and a store cut back with its ledger is found against the latest checkpoint kept
// in D1. Without the secret the engine runs as before and says so. The test secrets below are test values, not secrets.
import Database from "better-sqlite3";
import { createPrivateKey, hkdfSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { D1Like } from "../cloud/src/store.js";
import { checkpointId, keyIdOf, parseCheckpoint, rawPublicKey, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
import { resetCheckpointMemory } from "../src/audit/checkpointer.js";
import type { AuditRowStored } from "../src/audit/log.js";
import { sha256Hex } from "../src/lib/terms.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

type V = string | number | null;
function d1(db: Database.Database): D1Like {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params,
    bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like;
}

// Test values only (each at least 43 characters, as a base64 of 32 random bytes is).
const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const NEXT_SECRET = "test-only-cloud-checkpoint-secret-rotated-9876543210ZYXW";
const A = "t_try_ccaa000000000001", B = "t_try_ccbb000000000002";
const RP = "cloud.test", ORIGIN = `https://${RP}`;
const TABLE = "engine_audit_checkpoints", ANCHORS = "engine_checkpoint_anchors";

/** The company's checkpoint key, derived here the way the docs say, independently of the code under test. */
function derived(secret: string, tenant: string) {
  const seed = Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), "purser.cloud-checkpoint/v1", tenant, 32));
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  // Its ML-DSA-65 half (30 Nov, hybrid checkpoints): HKDF-SHA256 over the same seed, then FIPS 204 key generation.
  const pqSeed = new Uint8Array(hkdfSync("sha256", seed, "purser.hybrid-signature/v1", "purser/checkpoint/ml-dsa-65/v1", 32));
  const pqPublicKey = Buffer.from(ml_dsa65.keygen(pqSeed).publicKey).toString("base64url");
  return { key, publicKey, keyId: keyIdOf(publicKey), pqPublicKey };
}

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { resetCheckpointMemory(); delete process.env.PURSER_CHECKPOINT_KEY; });

/** The cloud's database, and per company its object's SQLite. */
function cloud() {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  for (const t of [A, B]) db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Check Co', 'en', '2026-11-01')").run(t, t.replace(/_/g, "-"));
  // The sanctions list the engines screen against (cloud/src/engine/sanctionsLoad.ts): without one every payment above
  // the limit to pay alone is held as for a missing list, which is not what these tests are about.
  seedCleanSanctionsListSync(db);
  return db;
}
function object(raw = new Database(":memory:")) {
  const storage = { ...sqliteDoStorage(raw), deleteAll: async () => undefined };
  storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  return { raw, ctx: { storage } as never };
}
const envOf = (db: Database.Database, secrets: { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS?: string } = {}) =>
  ({ RP_ID: RP, ORIGIN, DB: d1(db), ...secrets }) as never;
/** A new isolate: nothing of the last one's memory. */
async function open(o: ReturnType<typeof object>, db: Database.Database, tenant: string, secrets?: Parameters<typeof envOf>[1]) {
  resetCheckpointMemory();
  return (await openHost(o.ctx, envOf(db, secrets), tenant)).api;
}
const tableExists = (db: Database.Database, t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const stored = (raw: Database.Database) => (raw.prepare(`SELECT line FROM ${TABLE} ORDER BY seq`).all() as { line: string }[]).map((r) => r.line);
const checkpoints = (raw: Database.Database) => stored(raw).map((l) => parseCheckpoint(l)).filter((c): c is Checkpoint => typeof c !== "string" && c.v === "purser.checkpoint/v1");
const said = async (p: Promise<unknown>): Promise<string> => { try { return JSON.stringify(await p); } catch (e) { return e instanceof Error ? e.message : String(e); } };

const rowHash = (r: Omit<AuditRowStored, "row_hash">) =>
  sha256Hex(r.prev_hash + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: JSON.parse(r.payload_json) as Json }));
/** A correctly chained money row written into the object's SQLite directly, past the engine: the chain still verifies. */
function forgeMoneyRow(raw: Database.Database): AuditRowStored {
  const last = raw.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; row_hash: string };
  const r = { seq: last.seq + 1, ts: new Date().toISOString(), actor: "treasury", event: "refund.paid", subject: "forged", payload_json: jcs({ amount: "500.00", origin: null }), prev_hash: last.row_hash };
  const full = { ...r, row_hash: rowHash(r) };
  raw.prepare("INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run(full);
  return full;
}

/** Up to a payment waiting for the visitor's signature: an invoice, the approval passkey, the proposal. */
async function toProposal(api: Awaited<ReturnType<typeof open>>, phone = new FakeAuthenticator()) {
  const up = await api.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf", mime: "application/pdf" });
  const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
  expect(await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Visitor", person: "u_visitor" })).toMatchObject({ ok: true });
  const p = await api.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return { phone, proposal: p.proposal };
}
async function pay(api: Awaited<ReturnType<typeof open>>, at: { phone: FakeAuthenticator; proposal: { id: string; challenge: string; terms_sha256: string } }) {
  const credential = at.phone.sign({ challenge: at.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
  return api.approve({ proposal_id: at.proposal.id, terms_sha256: at.proposal.terms_sha256, credential, person: "u_visitor" });
}

describe("without PURSER_CLOUD_CHECKPOINT_KEY: the hosted engine fails closed, and says why (L1, 5 Dec)", () => {
  it("refuses the payment and the key enrolment, writes no checkpoint, says broken, and ignores the runner's variables that process.env carries", async () => {
    // A Worker's bindings are copied into process.env (nodejs_compat): the runner's own variable must not switch anything on.
    process.env.PURSER_CHECKPOINT_KEY = "not a key";
    const db = cloud();
    const o = object();
    const api = await open(o, db, A);
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "broken", key_id: null, words: expect.stringContaining("PURSER_CLOUD_CHECKPOINT_KEY is not set") });
    await api.seed();
    const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
    expect(await said(api.passkeyFinish({ code: st.code, credential: new FakeAuthenticator().register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Visitor", person: "u_visitor" }))).toMatch(/PURSER_CLOUD_CHECKPOINT_KEY is not set.*refused/);
    expect((await api.status()).passkey).toBeNull();
    expect(tableExists(o.raw, TABLE) ? stored(o.raw) : []).toEqual([]);
    expect(tableExists(db, ANCHORS) ? db.prepare(`SELECT COUNT(*) AS n FROM ${ANCHORS} WHERE tenant_id = ?`).get(A) : { n: 0 }).toEqual({ n: 0 });
  });
});

describe("without PURSER_CLOUD_CHECKPOINT_KEY an approved payment is refused end to end (L1, 5 Dec)", () => {
  it("a payment filed while the key was set, approved after it was unset: refused, and the bank is never called", async () => {
    const db = cloud();
    const o = object();
    const at = await toProposal(await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }));
    // Every payout row (SUBMITTING is written before the bank is called): none may appear.
    const transfers = () => (o.raw.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
    const before = transfers();
    const api = await open(o, db, A);
    expect(await said(pay(api, at))).toMatch(/PURSER_CLOUD_CHECKPOINT_KEY is not set/);
    expect(transfers()).toBe(before);
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "broken" });
  });
});

describe("with PURSER_CLOUD_CHECKPOINT_KEY: each company's checkpoints, signed with its own derived key", () => {
  it("signs a checkpoint after every money row with the company's key, keeps the latest in D1, and never shows the secret", async () => {
    const logged: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(" ")); }));
    try {
      const db = cloud();
      const o = object();
      const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
      const k = derived(SECRET, A);
      expect(await pay(api, await toProposal(api))).toMatchObject({ status: "approved" });
      const st = (await api.status()).audit_checkpoints!;
      const cps = checkpoints(o.raw);
      expect(cps.length).toBeGreaterThan(1);
      expect(new Set(cps.map((c) => c.public_key))).toEqual(new Set([k.publicKey]));
      // Each hybrid (30 Nov): ML-DSA-65 as well, with the key derived from the same seed; no new secret.
      expect(new Set(cps.map((c) => `${c.sig_scheme} ${c.pq_public_key}`))).toEqual(new Set([`ed25519+ml-dsa-65 ${k.pqPublicKey}`]));
      expect(st).toMatchObject({ state: "ok", key_id: k.keyId, public_key: k.publicKey, latest: { n: cps.at(-1)!.n, entries: cps.at(-1)!.entries }, alerts: [] });
      // What npm run verify-audit does with the company's public key: every checkpoint verifies over the object's ledger.
      const rows = o.raw.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
      expect(verifyCheckpointedLedger({ rows, checkpoints: stored(o.raw).map((l) => `${l}\n`).join(""), trusted: [k.publicKey] })).toMatchObject({ ok: true, problems: [] });
      // The latest checkpoint is also in the cloud's D1, where a writer of the object's storage alone cannot reach it.
      expect(db.prepare(`SELECT tenant_id, n, checkpoint_id, key_id FROM ${ANCHORS}`).all()).toEqual([{ tenant_id: A, n: cps.at(-1)!.n, checkpoint_id: checkpointId(cps.at(-1)!), key_id: k.keyId }]);
      // Another company: another key.
      const ob = object();
      const apiB = await open(ob, db, B, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
      expect((await apiB.status()).audit_checkpoints).toMatchObject({ state: "ok", key_id: derived(SECRET, B).keyId });
      expect(derived(SECRET, B).keyId).not.toBe(k.keyId);
      // The secret is nowhere: not in the object's storage, the cloud's database, the status or a log line.
      const dump = (d: Database.Database) => JSON.stringify((d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => d.prepare(`SELECT * FROM "${t.name}"`).all()));
      for (const text of [dump(o.raw), dump(db), JSON.stringify(st), logged.join("\n")]) expect(text).not.toContain(SECRET);
    } finally { for (const s of spies) s.mockRestore(); }
  });

  it("switched on for a company that already has a ledger: its first checkpoint covers the ledger as it stands, and it pays", async () => {
    const db = cloud();
    const o = object();
    // A ledger with money rows and no checkpoint, no anchor (as a company made before the secret was set has it).
    const at = await toProposal(await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }));
    o.raw.exec(`DELETE FROM ${TABLE}`);
    db.prepare(`DELETE FROM ${ANCHORS} WHERE tenant_id = ?`).run(A);
    db.prepare("DELETE FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?").run(A);
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    const rows = (o.raw.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    expect(checkpoints(o.raw)[0]).toMatchObject({ n: 1, entries: rows, key_id: derived(SECRET, A).keyId });
    expect(await pay(api, at)).toMatchObject({ status: "approved" });
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "ok" });
  });

  it("a money row written into the object's SQLite past the engine: the payment and a key enrolment are refused, and the status says why", async () => {
    const db = cloud();
    const o = object();
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    const at = await toProposal(api);
    forgeMoneyRow(o.raw);
    expect(await said(pay(api, at))).toMatch(/audit_checkpoint_mismatch: .*no payment until/);
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "mismatch", alerts: expect.arrayContaining([expect.objectContaining({ code: "audit_checkpoint_mismatch", severity: "critical" })]) });
    // Another company, no key enrolled yet: its first approval key is refused on a forged ledger.
    const ob = object();
    const apiB = await open(ob, db, B, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    await apiB.seed();
    forgeMoneyRow(ob.raw);
    const st = await apiB.passkeyStart({ rpId: RP, origin: ORIGIN });
    expect(await said(apiB.passkeyFinish({ code: st.code, credential: new FakeAuthenticator().register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Visitor", person: "u_visitor" }))).toMatch(/audit_checkpoint_mismatch: .*no key enrolment until/);
    expect((await apiB.status()).passkey).toBeNull();
  });

  it("the whole object's storage of another company, its checkpoints included, is not trusted here: that company's key signs nothing for this one", async () => {
    const db = cloud();
    const ob = object();
    const apiB = await open(ob, db, B, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    await toProposal(apiB);
    // A's object, made a copy of B's (ledger and checkpoints together), opened as A.
    const o = object(new Database(ob.raw.serialize()));
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    // Two things give it away: its rows name the other company (P14-002), and no key of this one signed its checkpoints.
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "mismatch", words: expect.stringContaining("the row names another company") });
    const rows = ob.raw.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
    const checkpoints = (ob.raw.prepare(`SELECT line FROM ${TABLE} ORDER BY seq`).all() as { line: string }[]).map((r) => r.line).join("\n");
    expect(verifyCheckpointedLedger({ rows, checkpoints, trusted: [derived(SECRET, B).publicKey] }).problems).toEqual([]);
    expect(verifyCheckpointedLedger({ rows, checkpoints, trusted: [derived(SECRET, A).publicKey] }).problems.map((p) => p.code)).toEqual(["untrusted"]);
  });

  it("the ledger and its checkpoints cut back together to an earlier state, or the checkpoints deleted: found on the next start against D1", async () => {
    const db = cloud();
    const o = object();
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    const at = await toProposal(api);
    const before = o.raw.serialize(); // an earlier state, consistent in itself
    expect(await pay(api, at)).toMatchObject({ status: "approved" });
    const rolled = object(new Database(before));
    expect((await (await open(rolled, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET })).status()).audit_checkpoints).toMatchObject({ state: "mismatch", words: expect.stringMatching(/was seen before: the file was cut back/) });
    o.raw.exec(`DELETE FROM ${TABLE}`);
    const again = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    expect((await again.status()).audit_checkpoints).toMatchObject({ state: "mismatch" });
    expect(stored(o.raw)).toEqual([]); // not signed again from scratch
  });

  it("a new secret alone refuses; with the old one as PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS the chain is handed to the new key once", async () => {
    const db = cloud();
    const o = object();
    await toProposal(await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }));
    const alone = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET });
    // Refused: the anchor in D1 is signed by the old key only (L1, 5 Dec: signed anchors), which a new secret alone does not trust.
    expect((await alone.status()).audit_checkpoints).toMatchObject({ state: "broken", words: expect.stringMatching(/no signature this deployment's keys verify.*PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS/) });
    const rotating = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: SECRET });
    expect((await rotating.status()).audit_checkpoints).toMatchObject({ state: "ok", key_id: derived(NEXT_SECRET, A).keyId });
    const cps = checkpoints(o.raw);
    expect(cps.filter((c) => c.rotate_to)).toEqual([expect.objectContaining({ public_key: derived(SECRET, A).publicKey, rotate_to: { key_id: derived(NEXT_SECRET, A).keyId, public_key: derived(NEXT_SECRET, A).publicKey, pq_public_key: derived(NEXT_SECRET, A).pqPublicKey } })]);
    expect(db.prepare(`SELECT n, key_id FROM ${ANCHORS} WHERE tenant_id = ?`).get(A)).toEqual({ n: cps.at(-1)!.n, key_id: derived(NEXT_SECRET, A).keyId });
    // The old secret can go: the new one alone carries on; and the previous secret set again changes nothing.
    expect((await (await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET })).status()).audit_checkpoints).toMatchObject({ state: "ok" });
    await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: SECRET });
    expect(checkpoints(o.raw).filter((c) => c.rotate_to)).toHaveLength(1);
  });

  it("a secret too short to be one is a broken setting: refused and said, never off", async () => {
    const db = cloud();
    const o = object();
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: "short" });
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "broken", words: expect.stringContaining("PURSER_CLOUD_CHECKPOINT_KEY") });
    const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
    expect(await said(api.passkeyFinish({ code: st.code, credential: new FakeAuthenticator().register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Visitor", person: "u_visitor" }))).toMatch(/audit_checkpoint_mismatch: .*the checkpoint configuration is broken/);
  });

  it("an anchor the owner set back to 0 in D1 starts the company's checkpoints afresh, once", async () => {
    const db = cloud();
    const o = object();
    await toProposal(await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }));
    o.raw.exec(`DELETE FROM ${TABLE}`);
    db.prepare(`UPDATE ${ANCHORS} SET n = 0 WHERE tenant_id = ?`).run(A);
    const api = await open(o, db, A, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    expect((await api.status()).audit_checkpoints).toMatchObject({ state: "ok", latest: { n: 1 } });
    expect((db.prepare(`SELECT n FROM ${ANCHORS} WHERE tenant_id = ?`).get(A) as { n: number }).n).toBeGreaterThan(0);
  });

  it("the object mails the owners itself, through the Worker's own e-mail binding and with no key; a refused mail stops nothing (26 Dec)", async () => {
    for (const works of [true, false]) {
      const db = cloud(), o = object(), sent: { to: string; from: { email: string } }[] = [];
      db.prepare("INSERT INTO users (id, tenant_id, display_name, role, email, created_at) VALUES ('u_anna', ?, 'Anna', 'owner', 'anna@example.com', '2026-11-01')").run(A);
      const env = { PURSER_CLOUD_CHECKPOINT_KEY: SECRET, ALERT_EMAIL_SENDER: "notices@purseragent.com", ALERT_EMAIL: { send: async (m: (typeof sent)[number]) => { sent.push(m); if (!works) throw Object.assign(new Error("no anna@example.com"), { code: "E_RECIPIENT_SUPPRESSED" }); return { messageId: "x" }; } } };
      await toProposal(await open(o, db, A, env));
      sent.length = 0;
      o.raw.exec(`DELETE FROM ${TABLE}`);
      db.prepare(`UPDATE ${ANCHORS} SET n = 0 WHERE tenant_id = ?`).run(A);
      expect((await (await open(o, db, A, env)).status()).audit_checkpoints).toMatchObject({ state: "ok" });
      expect(sent).toEqual([expect.objectContaining({ to: "anna@example.com", from: { email: "notices@purseragent.com", name: "Purser" }, subject: "[Purser] The audit checkpoints of the company's engine started afresh" })]);
    }
  });
});

describe("four eyes on by default reaches a company seeded before it (A2, 5 Dec)", () => {
  it("writes the default at the engine's next start, labelled, and never over the company's own value", async () => {
    const db = cloud();
    // A real company (a /try test company keeps four eyes off, labelled as the demo's).
    const R = "t_realco00001";
    db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'real-co', 'Real Co', 'en', '2026-11-01')").run(R);
    const o = object();
    await open(o, db, R, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    const value = () => (o.raw.prepare("SELECT value FROM settings WHERE key = 'approval.four_eyes_eur'").get() as { value: string } | undefined)?.value;
    expect(value()).toBe("10000.00");
    // A company seeded before the default existed: no value. The next start writes it.
    o.raw.prepare("DELETE FROM settings WHERE key = 'approval.four_eyes_eur'").run();
    await open(o, db, R, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    expect(value()).toBe("10000.00");
    // The company's own value stays.
    o.raw.prepare("UPDATE settings SET value = '2500.00' WHERE key = 'approval.four_eyes_eur'").run();
    await open(o, db, R, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET });
    expect(value()).toBe("2500.00");
  });
});
