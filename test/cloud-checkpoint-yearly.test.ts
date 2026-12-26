// The yearly change of a company's audit checkpoint key in Purser Cloud (P02-024; cloud/src/engine/checkpoints.ts): the
// key in use signs the checkpoint that hands the chain to the next, a verifier that pins the first key follows it, and a
// chain that does not verify is never handed over. The secrets below are test values, not secrets.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { companyCheckpoints, CHECKPOINT_SECRET, ROTATE_AFTER_DAYS, companyCheckpointKey } from "../cloud/src/engine/checkpoints.js";
import type { Sql } from "../cloud/src/store.js";
import { checkpointId, parseCheckpoint, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
import { checkpointRefusal, checkpointHealth, resetCheckpointMemory, writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit, type AuditRowStored } from "../src/audit/log.js";
import { loadPq } from "../src/audit/pq.js";
import { openDb, type DB } from "../src/db/open.js";

const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
const NEXT_SECRET = "test-only-cloud-checkpoint-secret-rotated-9876543210ZYXW";
const A = "t_yearlyco000001", B = "t_yearlyco000002";
const TABLE = "engine_audit_checkpoints";

beforeAll(async () => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); await loadPq(); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date("2026-01-10T09:00:00Z")); });
afterEach(() => { resetCheckpointMemory(); });
const later = (days: number) => vi.setSystemTime(new Date(Date.now() + days * 864e5));

function cloud(): { db: Database.Database; sql: Sql } {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  const run = (sql: string, p: unknown[] = []) => { const s = db.prepare(sql); if (s.reader) s.all(...p); else s.run(...p); };
  return { db, sql: {
    all: async <T>(q: string, p: unknown[] = []) => db.prepare(q).all(...p) as T[],
    first: async <T>(q: string, p: unknown[] = []) => (db.prepare(q).get(...p) as T | undefined) ?? null,
    run: async (q: string, p: unknown[] = []) => { run(q, p); },
    exec: async (q: string) => { db.exec(q); },
    batch: async (qs: { sql: string; params?: unknown[] }[]) => { db.transaction(() => { for (const q of qs) run(q.sql, q.params); })(); },
  } as unknown as Sql };
}
const start = async (c: ReturnType<typeof cloud>, ledger: DB, secrets: { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS?: string } = { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, tenantId = A) => {
  resetCheckpointMemory();
  await companyCheckpoints({ db: ledger, sql: c.sql, tenantId, secrets, otherLedger: null });
  return checkpointHealth(ledger);
};
const lines = (l: DB) => (l.prepare(`SELECT line FROM ${TABLE} ORDER BY seq`).all() as { line: string }[]).map((r) => r.line);
const cps = (l: DB) => lines(l).map(parseCheckpoint).filter((c): c is Checkpoint => typeof c === "object" && c.v === "purser.checkpoint/v1");
const rows = (l: DB) => l.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const work = (l: DB) => { audit(l, "system", "note.kept", null, { at: Date.now() }); expect(writeCheckpoint(l).ok).toBe(true); };
const events = (c: ReturnType<typeof cloud>) => (c.db.prepare("SELECT detail_json FROM security_log WHERE kind = 'key.created' AND tenant_id = ?").all(A) as { detail_json: string }[]).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>);

describe("a company's checkpoint key changes each year by itself", () => {
  it("not before its time; then once, the old key signing the new one; and again the year after", async () => {
    const c = cloud(), l = openDb(":memory:");
    const first = await start(c, l);
    expect(first).toMatchObject({ state: "ok", key_id: companyCheckpointKey(SECRET, A).keyId });
    work(l);
    later(ROTATE_AFTER_DAYS - 1);
    expect((await start(c, l)).key_id).toBe(first.key_id);
    expect(events(c)).toEqual([]);
    later(1);
    const second = await start(c, l);
    expect(second.state).toBe("ok");
    expect(second.key_id).not.toBe(first.key_id);
    const over = cps(l).filter((x) => x.rotate_to);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ key_id: first.key_id, rotate_to: { key_id: second.key_id, pq_public_key: second.pq_public_key } });
    expect(c.db.prepare("SELECT key_id FROM engine_checkpoint_anchors WHERE tenant_id = ?").get(A)).toEqual({ key_id: second.key_id });
    expect((c.db.prepare("SELECT key_id FROM engine_checkpoint_keys WHERE tenant_id = ?").all(A) as { key_id: string }[]).map((k) => k.key_id)).toEqual(expect.arrayContaining([first.key_id, second.key_id]));
    expect(events(c)).toEqual([expect.objectContaining({ what: "audit_checkpoint_key", key_id: second.key_id, introduced_by: first.key_id, why: "a year of use" })]);
    work(l);
    // Opened again: nothing more to do.
    expect((await start(c, l)).key_id).toBe(second.key_id);
    later(ROTATE_AFTER_DAYS);
    const third = await start(c, l);
    expect(third.state).toBe("ok");
    expect(new Set([first.key_id, second.key_id, third.key_id]).size).toBe(3);
  });

  it("a verifier that pinned the first key alone follows the chain through two years; one that pinned another company's does not", async () => {
    const c = cloud(), l = openDb(":memory:");
    const first = await start(c, l);
    for (let i = 0; i < 2; i++) { work(l); later(ROTATE_AFTER_DAYS); await start(c, l); }
    work(l);
    const r = verifyCheckpointedLedger({ rows: rows(l), checkpoints: lines(l).map((x) => `${x}\n`).join(""), trusted: [first.public_key!] });
    expect(r.problems).toEqual([]);
    expect(cps(l).filter((x) => x.rotate_to)).toHaveLength(2);
    expect(verifyCheckpointedLedger({ rows: rows(l), checkpoints: lines(l).map((x) => `${x}\n`).join(""), trusted: [companyCheckpointKey(SECRET, B).publicKey] }).problems).not.toEqual([]);
  });

  it("refuse: a ledger changed behind the engine is not handed to a new key, and payments stay refused", async () => {
    const c = cloud(), l = openDb(":memory:");
    const first = await start(c, l);
    work(l);
    later(ROTATE_AFTER_DAYS);
    l.exec("DROP TRIGGER IF EXISTS audit_log_no_update");
    for (const t of l.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").all() as { name: string }[]) l.exec(`DROP TRIGGER "${t.name}"`);
    l.prepare("UPDATE audit_log SET payload_json = '{\"at\":1}' WHERE seq = (SELECT MAX(seq) FROM audit_log)").run();
    const v = await start(c, l);
    expect(v.state).not.toBe("ok");
    expect(cps(l).some((x) => x.rotate_to)).toBe(false);
    expect(v.key_id).toBe(first.key_id);
    expect(checkpointRefusal(l, "payment", new Date())).toMatch(/ledger_tampered/);
    // The key that never signed is not among the ones a customer is told to trust.
    expect(c.db.prepare("SELECT COUNT(*) AS n FROM engine_checkpoint_keys WHERE tenant_id = ?").get(A)).toEqual({ n: 2 }); // Ed25519 and ML-DSA-65 of the first
  });

  it("refuse: a hand-over written into the store by someone without the key", async () => {
    const c = cloud(), l = openDb(":memory:");
    const first = await start(c, l);
    work(l);
    const last = cps(l).at(-1)!, thief = companyCheckpointKey(NEXT_SECRET, A);
    const forged = { ...last, n: last.n + 1, prev: checkpointId(last), rotate_to: { key_id: thief.keyId, public_key: thief.publicKey, pq_public_key: thief.pq!.publicKey } };
    l.prepare(`INSERT INTO ${TABLE} (line) VALUES (?)`).run(JSON.stringify(forged));
    const v = await start(c, l);
    expect(v.state).not.toBe("ok");
    expect(v.key_id).toBe(first.key_id);
  });

  it("refuse: the store cut back to before the change of key", async () => {
    const c = cloud(), l = openDb(":memory:");
    await start(c, l);
    work(l);
    const n = lines(l).length;
    later(ROTATE_AFTER_DAYS);
    expect((await start(c, l)).state).toBe("ok");
    l.prepare(`DELETE FROM ${TABLE} WHERE seq > ?`).run(n);
    const v = await start(c, l);
    expect(v.state).not.toBe("ok");
    expect(cps(l).some((x) => x.rotate_to)).toBe(false);
  });

  it("stopped between the hand-over and the copy kept in the cloud's database: the next start goes on", async () => {
    const c = cloud(), l = openDb(":memory:");
    await start(c, l);
    work(l);
    await start(c, l); // the anchor is at the newest checkpoint, signed by the first key
    const kept = ["engine_checkpoint_anchors", "engine_checkpoint_anchor_sigs"].map((t) => [t, c.db.prepare(`SELECT * FROM ${t} WHERE tenant_id = ?`).get(A) as Record<string, unknown>] as const);
    later(ROTATE_AFTER_DAYS);
    const second = await start(c, l);
    for (const [t, row] of kept) c.db.prepare(`UPDATE ${t} SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(", ")} WHERE tenant_id = @tenant_id`).run(row);
    const v = await start(c, l);
    expect(v).toMatchObject({ state: "ok", key_id: second.key_id });
    expect(cps(l).filter((x) => x.rotate_to)).toHaveLength(1);
  });

  it("the secret changed after a year's change, and set back later: each hand-over is to a key the chain never had", async () => {
    const c = cloud(), l = openDb(":memory:");
    await start(c, l);
    later(ROTATE_AFTER_DAYS);
    const second = await start(c, l);
    // The new secret alone is refused; with the old one beside it the chain is handed over.
    expect((await start(c, l, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET })).state).toBe("broken");
    const third = await start(c, l, { PURSER_CLOUD_CHECKPOINT_KEY: NEXT_SECRET, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: SECRET });
    expect(third).toMatchObject({ state: "ok", key_id: companyCheckpointKey(NEXT_SECRET, A).keyId });
    expect(events(c).at(-1)).toMatchObject({ introduced_by: second.key_id, why: "the secret was changed" });
    const back = await start(c, l, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: NEXT_SECRET });
    expect(back.state).toBe("ok");
    expect(new Set(cps(l).map((x) => x.key_id)).size).toBe(4);
    expect(verifyCheckpointedLedger({ rows: rows(l), checkpoints: lines(l).map((x) => `${x}\n`).join(""), trusted: [companyCheckpointKey(SECRET, A, CHECKPOINT_SECRET).publicKey] }).problems).toEqual([]);
  });
});
