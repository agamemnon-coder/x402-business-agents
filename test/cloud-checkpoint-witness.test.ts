// Audit checkpoints of the hosted engine, seen from outside Purser (security review item 4, 30 Nov). Before, an anchor in
// D1 reset to 0, or missing, re-baselined the company's checkpoints with only a log line. It holds: every start afresh
// (the first use, an owner's reset to 0, an anchor missing while checkpoints are stored) is a critical security event
// (integrity.alarm in the platform's log, audit.checkpoint_reset in the company's), is told to every owner, and shows in
// the engine's status (audit_checkpoints.resets); each new checkpoint goes to the company's signed webhook as
// audit.checkpoint, with its number, hash, signature and public key, so the customer keeps a copy Purser cannot change;
// and the company's checkpoint public key is listed (GET /v1/audit/checkpoint-keys). Test values only, no secret.
import Database from "better-sqlite3";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { D1Like } from "../cloud/src/store.js";
import { checkpointId, parseCheckpoint, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
import { resetCheckpointMemory } from "../src/audit/checkpointer.js";
import type { AuditRowStored } from "../src/audit/log.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { testCloud } from "./support/cloud.js";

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

const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const A = "t_ckwitness01";
const RP = "cloud.test", ORIGIN = `https://${RP}`;
const HOOK = "https://hooks.example/purser-audit";
const HOOK_SECRET = "whsec_test_only_plain_secret_0123456789";
const posts: { url: string; body: string; signature: string }[] = [];

function cloud() {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'ck-witness', 'Witness Co', 'en', '2026-11-01')").run(A);
  return db;
}
function object(raw = new Database(":memory:")) {
  const storage = { ...sqliteDoStorage(raw), deleteAll: async () => undefined };
  storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  return { raw, ctx: { storage } as never };
}
async function open(o: ReturnType<typeof object>, db: Database.Database) {
  resetCheckpointMemory();
  return (await openHost(o.ctx, ({ RP_ID: RP, ORIGIN, DB: d1(db), PURSER_CLOUD_CHECKPOINT_KEY: SECRET }) as never, A)).api;
}
const checkpoints = (raw: Database.Database) => (raw.prepare("SELECT line FROM engine_audit_checkpoints ORDER BY seq").all() as { line: string }[])
  .map((r) => parseCheckpoint(r.line)).filter((c): c is Checkpoint => typeof c !== "string" && c.v === "purser.checkpoint/v1");
const resets = (db: Database.Database) => db.prepare("SELECT reason, stored, told_at FROM engine_checkpoint_resets WHERE tenant_id = ? ORDER BY at, rowid").all(A) as { reason: string; stored: number; told_at: string | null }[];
const events = (db: Database.Database, kind: string) => db.prepare("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ?").all(A, kind) as { detail_json: string }[];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-11-10T09:00:00Z"));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    posts.push({ url: String(url), body: String(init.body), signature: (init.headers as Record<string, string>)["x-purser-signature"] ?? "" });
    return new Response("ok", { status: 200 });
  });
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
afterEach(() => { resetCheckpointMemory(); posts.length = 0; });

describe("a start afresh is loud", () => {
  it("the first use: a critical security event, every owner told, and the engine's status shows it", async () => {
    const db = cloud();
    const api = await open(object(), db);
    expect(resets(db)).toEqual([expect.objectContaining({ reason: "first_use", stored: 0, told_at: expect.any(String) })]);
    expect(events(db, "audit.checkpoint_reset")).toHaveLength(1);
    const alarms = db.prepare("SELECT detail_json FROM security_log WHERE kind = 'integrity.alarm' AND tenant_id = ?").all(A) as { detail_json: string }[];
    expect(alarms.map((a) => JSON.parse(a.detail_json).what)).toEqual(["audit_checkpoint_reset"]);
    expect(db.prepare("SELECT 1 FROM security_log WHERE kind = 'alarm.raised'").all()).toHaveLength(1);
    expect((await api.status()).audit_checkpoints).toMatchObject({ resets: [expect.objectContaining({ reason: "first_use" })] });
  });

  it("a /try visitor's new company: its first use is recorded and told, but raises no alarm (v1.7.0: every visit made one)", async () => {
    const T = "t_try_0123456789abcdef";
    const db = cloud(), same = object(); // the visitor's own engine, opened twice
    db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'try-visitor', 'Try Co', 'en', '2026-11-01')").run(T);
    resetCheckpointMemory();
    await openHost(same.ctx, ({ RP_ID: RP, ORIGIN, DB: d1(db), PURSER_CLOUD_CHECKPOINT_KEY: SECRET }) as never, T);
    const rows = db.prepare("SELECT detail_json FROM security_log WHERE kind = 'integrity.alarm' AND tenant_id = ?").all(T) as { detail_json: string }[];
    expect(rows.map((a) => JSON.parse(a.detail_json))).toEqual([expect.objectContaining({ what: "audit_checkpoint_reset", reason: "first_use", alarm: "no: a new company's first use is expected" })]);
    expect(db.prepare("SELECT 1 FROM security_log WHERE kind = 'alarm.raised'").all()).toHaveLength(0);
    // Anything else on a /try company still raises one: an anchor an owner set back.
    db.prepare("UPDATE engine_checkpoint_anchors SET n = 0 WHERE tenant_id = ?").run(T);
    resetCheckpointMemory();
    await openHost(same.ctx, ({ RP_ID: RP, ORIGIN, DB: d1(db), PURSER_CLOUD_CHECKPOINT_KEY: SECRET }) as never, T);
    expect(db.prepare("SELECT 1 FROM security_log WHERE kind = 'alarm.raised'").all()).toHaveLength(1);
  });

  it("a company made today: its first use is recorded and told, and rings no alarm; the same on an older company does (28 Dec 2026: every new pilot rang)", async () => {
    const N = "t_newpilot01", raised = (d: Database.Database) => d.prepare("SELECT 1 FROM security_log WHERE kind = 'alarm.raised'").all().length;
    for (const [born, rings] of [["2026-11-10T08:00:00.000Z", 0], ["2026-11-01T08:00:00.000Z", 1]] as const) {
      const db = cloud();
      db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'new-pilot', 'New Pilot', 'en', ?)").run(N, born);
      resetCheckpointMemory();
      await openHost(object().ctx, ({ RP_ID: RP, ORIGIN, DB: d1(db), PURSER_CLOUD_CHECKPOINT_KEY: SECRET }) as never, N);
      expect(db.prepare("SELECT 1 FROM engine_checkpoint_resets WHERE tenant_id = ? AND told_at IS NOT NULL").all(N)).toHaveLength(1);
      expect(raised(db), born).toBe(rings);
    }
  });

  it("an anchor an owner set to 0, and an anchor missing while checkpoints are stored: each one told, never silent", async () => {
    const db = cloud();
    const o = object();
    await open(o, db);
    db.prepare("UPDATE engine_checkpoint_anchors SET n = 0 WHERE tenant_id = ?").run(A);
    await open(o, db);
    db.prepare("DELETE FROM engine_checkpoint_anchors WHERE tenant_id = ?").run(A);
    await open(o, db);
    expect(resets(db).map((r) => r.reason)).toEqual(["first_use", "owner_reset", "anchor_missing"]);
    expect(resets(db).every((r) => r.told_at)).toBe(true);
    expect(events(db, "audit.checkpoint_reset")).toHaveLength(3);
  });
});

describe("an outside witness", () => {
  it("each new checkpoint goes to the company's signed webhook as audit.checkpoint: number, hash, signature, public key", async () => {
    const db = cloud();
    db.prepare("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by) VALUES (?, 'main', ?, ?, '2026-11-01', 'u')").run(A, HOOK, HOOK_SECRET);
    const o = object();
    // A checkpoint is published after the action that wrote it (the engine's start writes some; any action then sends them).
    await (await open(o, db)).status();
    const cps = checkpoints(o.raw);
    const sent = posts.filter((p) => p.url === HOOK).map((p) => ({ ...p, json: JSON.parse(p.body) as { type: string; data: Record<string, string> } })).filter((p) => p.json.type === "audit.checkpoint");
    expect(sent.length).toBe(cps.length);
    const last = sent.at(-1)!.json.data, cp = cps.at(-1)!;
    expect(last).toMatchObject({ n: String(cp.n), entries: String(cp.entries), head: cp.head, checkpoint_id: checkpointId(cp), sig: cp.sig, public_key: cp.public_key, key_id: cp.key_id, prev: cp.prev, sig_scheme: "ed25519+ml-dsa-65", pq_public_key: cp.pq_public_key, pq_sig: cp.pq_sig });
    expect(cp.sig_scheme).toBe("ed25519+ml-dsa-65");
    // Signed with the company's webhook secret, as every event.
    const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent.at(-1)!.signature)!;
    expect(sig[2]).toBe(createHmac("sha256", HOOK_SECRET).update(`${sig[1]}.${sent.at(-1)!.body}`).digest("hex"));
    // What the customer kept is enough to check the ledger with the public key alone.
    const rows = o.raw.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
    expect(verifyCheckpointedLedger({ rows, checkpoints: `${o.raw.prepare("SELECT line FROM engine_audit_checkpoints ORDER BY seq").all().map((r) => (r as { line: string }).line).join("\n")}\n`, trusted: [last.public_key!] })).toMatchObject({ ok: true });
  });

  it("the company's checkpoint public keys are listed for it: Ed25519 and the ML-DSA-65 key of its hybrid checkpoints", async () => {
    const db = cloud();
    const o = object();
    await open(o, db);
    const cp = checkpoints(o.raw)[0]!;
    const pqId = createHash("sha256").update(Buffer.from(cp.pq_public_key!, "base64url")).digest("hex").slice(0, 16);
    expect(db.prepare("SELECT key_id, public_key FROM engine_checkpoint_keys WHERE tenant_id = ? ORDER BY length(public_key)").all(A))
      .toEqual([{ key_id: cp.key_id, public_key: cp.public_key }, { key_id: pqId, public_key: cp.pq_public_key }]);
    // Through the API, for the company's own key holders.
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const listed: [string, string][] = [[cp.key_id, cp.public_key], [pqId, cp.pq_public_key!]];
      for (const [id, pub] of listed) {
        await c.env.sql.run("INSERT INTO engine_checkpoint_keys (tenant_id, key_id, public_key, first_seen) VALUES (?, ?, ?, ?)", [t.id, id, pub, "2026-11-10T09:00:00.000Z"]);
      }
      const r = await c.req("GET", "/v1/audit/checkpoint-keys", { key: t.key });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({
        algorithm: "Ed25519 + ML-DSA-65", sig_scheme: "ed25519+ml-dsa-65",
        keys: expect.arrayContaining([{ key_id: cp.key_id, public_key: cp.public_key, algorithm: "Ed25519", first_seen: expect.any(String) }, { key_id: pqId, public_key: cp.pq_public_key, algorithm: "ML-DSA-65", first_seen: expect.any(String) }]),
      });
    } finally { c.close(); }
  });
});
