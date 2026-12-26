// The two halves of a company's checkpoint signature from two secrets made apart (P03-012; cloud/src/engine/checkpoints.ts):
// whoever holds the Ed25519 half's secret cannot make the ML-DSA half, a chain begun with the derived key moves over once
// and verifies across the change, it never goes back, and nothing changes while the second secret is not set. The secrets
// below are test values, not secrets.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { companyCheckpoints, ROTATE_AFTER_DAYS, companyCheckpointKey, type CheckpointSecrets } from "../cloud/src/engine/checkpoints.js";
import type { Sql } from "../cloud/src/store.js";
import { checkpointId, parseCheckpoint, signCheckpoint, verifyCheckpointedLedger, type Checkpoint } from "../src/audit/checkpoint.js";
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
const start = async (c: ReturnType<typeof cloud>, ledger: DB, secrets: CheckpointSecrets = { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, tenantId = A) => {
  resetCheckpointMemory();
  await companyCheckpoints({ db: ledger, sql: c.sql, tenantId, secrets, otherLedger: null });
  return checkpointHealth(ledger);
};
const lines = (l: DB) => (l.prepare(`SELECT line FROM ${TABLE} ORDER BY seq`).all() as { line: string }[]).map((r) => r.line);
const cps = (l: DB) => lines(l).map(parseCheckpoint).filter((c): c is Checkpoint => typeof c === "object" && c.v === "purser.checkpoint/v1");
const rows = (l: DB) => l.prepare("SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const work = (l: DB) => { audit(l, "system", "note.kept", null, { at: Date.now() }); expect(writeCheckpoint(l).ok).toBe(true); };

const PQ = "test-only-ml-dsa-secret-of-its-own-0123456789ABCDEF", NEXT_PQ = "test-only-ml-dsa-secret-of-its-own-the-next-one-98765";
const both: CheckpointSecrets = { PURSER_CLOUD_CHECKPOINT_KEY: SECRET, PURSER_CLOUD_CHECKPOINT_PQ_KEY: PQ };
const chainHolds = (l: DB) => verifyCheckpointedLedger({ rows: rows(l), checkpoints: lines(l).join("\n"), trusted: [cps(l)[0]!.public_key, cps(l)[0]!.pq_public_key!] });
const mayPay = (l: DB) => checkpointRefusal(l, "payment");

describe("the two halves of a checkpoint's signature", () => {
  it("the Ed25519 secret alone does not give the ML-DSA key; each half has a key per company", async () => {
    const c = cloud(), l = openDb(":memory:"), other = openDb(":memory:");
    const a = await start(c, l, both); work(l);
    const b = await start(c, other, both, B);
    expect(a.state).toBe("ok");
    const derived = companyCheckpointKey(SECRET, A);
    expect(a.key_id).toBe(derived.keyId);
    expect(a.pq_public_key).not.toBe(derived.pq!.publicKey);
    expect(b.pq_public_key).not.toBe(a.pq_public_key);
    expect(chainHolds(l).ok).toBe(true);
  });

  it("not set: as before, the derived key and no hand-over", async () => {
    const c = cloud(), l = openDb(":memory:");
    const a = await start(c, l); work(l); await start(c, l);
    expect(a.pq_public_key).toBe(companyCheckpointKey(SECRET, A).pq!.publicKey);
    expect(cps(l).filter((x) => x.rotate_to)).toEqual([]);
  });

  it("a chain begun with the derived key hands itself over once, signed by both present keys, and verifies across the change", async () => {
    const c = cloud(), l = openDb(":memory:");
    const before = await start(c, l); work(l);
    const after = await start(c, l, both);
    expect(after.state).toBe("ok");
    expect([after.key_id === before.key_id, after.pq_public_key === before.pq_public_key]).toEqual([false, false]);
    const over = cps(l).filter((x) => x.rotate_to);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ key_id: before.key_id, pq_public_key: before.pq_public_key, rotate_to: { key_id: after.key_id, pq_public_key: after.pq_public_key } });
    work(l); await start(c, l, both); work(l);
    expect(cps(l).filter((x) => x.rotate_to)).toHaveLength(1);
    expect(chainHolds(l)).toMatchObject({ ok: true });
    expect(mayPay(l)).toBeNull();
    // The year after it changes with the Ed25519 key, and both come from their own secret.
    later(ROTATE_AFTER_DAYS);
    const year = await start(c, l, both); work(l);
    expect(new Set([before.pq_public_key, after.pq_public_key, year.pq_public_key]).size).toBe(3);
    expect(chainHolds(l).ok).toBe(true);
    expect((c.db.prepare("SELECT detail_json FROM security_log WHERE kind = 'key.created' AND tenant_id = ?").all(A) as { detail_json: string }[]).map((r) => (JSON.parse(r.detail_json) as { why: string }).why)).toEqual(["its ML-DSA half got a secret of its own", "a year of use"]);
  });

  it("going back to the derived key is refused: without its secret nothing is signed or paid, and with it the chain goes on", async () => {
    const c = cloud(), l = openDb(":memory:");
    await start(c, l, both); work(l);
    const n = lines(l).length, off = await start(c, l);
    expect(off.state).toBe("broken");
    expect(mayPay(l)).toMatch(/PURSER_CLOUD_CHECKPOINT_PQ_KEY to the value it had/);
    expect(writeCheckpoint(l).ok).toBe(false);
    expect((await start(c, l, { ...both, PURSER_CLOUD_CHECKPOINT_PQ_KEY: NEXT_PQ })).state).toBe("broken");
    expect(lines(l)).toHaveLength(n);
    expect((await start(c, l, both)).state).toBe("ok");
    work(l);
    expect(mayPay(l)).toBeNull();
    // A line whose ML-DSA half was made with the derived key, by whoever holds the Ed25519 secret alone.
    const last = cps(l).at(-1)!, { sig: _s, pq_sig: _p, ...body } = last, k = companyCheckpointKey(SECRET, A);
    const forged = signCheckpoint({ ...body, n: last.n + 1, prev: checkpointId(last) }, k.key, k.pq!);
    expect(verifyCheckpointedLedger({ rows: rows(l), checkpoints: [...lines(l), JSON.stringify(forged)].join("\n"), trusted: [k.publicKey] }).problems[0]).toMatchObject({ code: "unknown_key" });
  });

  it("its secret changes with the one before beside it; then that one may go", async () => {
    const c = cloud(), l = openDb(":memory:");
    const first = await start(c, l, both); work(l);
    const changed = await start(c, l, { ...both, PURSER_CLOUD_CHECKPOINT_PQ_KEY: NEXT_PQ, PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS: PQ });
    expect(changed.state).toBe("ok");
    expect(changed.pq_public_key).not.toBe(first.pq_public_key);
    work(l);
    expect((await start(c, l, { ...both, PURSER_CLOUD_CHECKPOINT_PQ_KEY: NEXT_PQ })).state).toBe("ok");
    expect((await start(c, l, both)).state).toBe("broken");
    expect(chainHolds(l).ok).toBe(true);
  });

  it("equal secrets, one too short and the previous one twice are refused, naming the setting and never the value", async () => {
    for (const [s, says] of [
      [{ PURSER_CLOUD_CHECKPOINT_PQ_KEY: SECRET }, /made apart/], [{ PURSER_CLOUD_CHECKPOINT_PQ_KEY: ` ${SECRET}\n` }, /made apart/],
      [{ PURSER_CLOUD_CHECKPOINT_PQ_KEY: "short" }, /at least 43/], [{ PURSER_CLOUD_CHECKPOINT_PQ_KEY: PQ, PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS: PQ }, /is PURSER_CLOUD_CHECKPOINT_PQ_KEY itself/],
      [{ PURSER_CLOUD_CHECKPOINT_PQ_KEY: NEXT_SECRET, PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS: NEXT_SECRET }, /made apart/],
    ] as [CheckpointSecrets, RegExp][]) {
      const l = openDb(":memory:");
      expect((await start(cloud(), l, { PURSER_CLOUD_CHECKPOINT_KEY: SECRET, ...s })).state).toBe("broken");
      expect(mayPay(l)).toMatch(says);
      expect(mayPay(l)).not.toContain(SECRET);
      expect(lines(l)).toEqual([]);
    }
  });

  it("a lost secret: the owner's fresh start begins a new chain under the new one", async () => {
    const c = cloud(), l = openDb(":memory:");
    await start(c, l, both); work(l);
    c.db.prepare("UPDATE engine_checkpoint_anchors SET n = 0 WHERE tenant_id = ?").run(A);
    expect((await start(c, l, { ...both, PURSER_CLOUD_CHECKPOINT_PQ_KEY: NEXT_PQ })).state).toBe("ok");
    expect(cps(l)[0]!.n).toBe(1);
    expect(chainHolds(l).ok).toBe(true);
  });
});
