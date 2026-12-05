// The runner's retention carried out (src/compliance/retention.ts retentionApply, npm run retention -- --apply; control
// D3): refused without a person and a reason, on a ledger whose chain breaks, or when nothing is past its period; then
// operational rows past their period are deleted, sealed free text past its period is crypto-shredded, and the books and
// the audit chain are never touched: the chain still verifies, its rows all there, the shredding recorded on it.
import { describe, expect, it } from "vitest";
import { verifyErasables } from "../src/audit/erasable.js";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { RETENTION, retentionApply, RetentionRefused, RETENTION_EVENT } from "../src/compliance/retention.js";
import { openDb } from "../src/db/open.js";

const OLD = new Date("2025-06-01T09:00:00Z");
const NOW = new Date("2026-12-05T09:00:00Z");
const WHY = { by: "the maintainer", reason: "yearly retention run (test)" };

function ledger() {
  const db = openDb(":memory:");
  audit(db, "system", "reconcile.done", null, { n: "old" }, OLD);
  const sealed = audit(db, "claude", "agent.note", "AP-1", { note: "old words (test data)" }, OLD, { offChain: ["note"] });
  audit(db, "claude", "agent.note", "AP-2", { note: "recent words (test data)" }, NOW, { offChain: ["note"] });
  const msg = db.prepare("INSERT INTO agent_messages (from_agent, to_agent, text, created_at) VALUES (?, ?, ?, ?)");
  msg.run("reader", "checker", "old (test)", OLD.toISOString());
  msg.run("reader", "checker", "recent (test)", NOW.toISOString());
  db.prepare("INSERT INTO tap_nonces (nonce, keyid, seen_at) VALUES (?, ?, ?)").run("n-old", "k", Math.floor(OLD.getTime() / 1000));
  return { db, oldRef: (JSON.parse(sealed.payload_json) as { note: { erasable: string } }).note.erasable };
}

describe("refused", () => {
  it("without who asked and why", () => {
    const { db } = ledger();
    expect(() => retentionApply(db, NOW, { by: " ", reason: "x" })).toThrow(RetentionRefused);
    expect(() => retentionApply(db, NOW, { by: "x", reason: "" })).toThrow(RetentionRefused);
  });

  it("on a ledger whose audit chain breaks: nothing deleted", () => {
    const { db } = ledger();
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET event = 'changed' WHERE seq = 1").run();
    expect(() => retentionApply(db, NOW, WHY)).toThrow(/audit chain breaks at row 1/);
    expect((db.prepare("SELECT COUNT(*) AS n FROM agent_messages").get() as { n: number }).n).toBe(2);
  });

  it("when nothing is past its period", () => {
    const { db } = ledger();
    expect(() => retentionApply(db, OLD, WHY)).toThrow(/nothing is past its period/);
  });
});

describe("applied", () => {
  it("deletes operational rows past their period, shreds old sealed text, keeps the books and the chain", () => {
    const { db, oldRef } = ledger();
    const auditRows = (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    const r = retentionApply(db, NOW, WHY);
    expect(r.deleted).toMatchObject({ agent_messages: 1, tap_nonces: 1 });
    expect(r.shredded).toEqual([oldRef]);
    // The books are never deleted row by row: the audit log keeps every row and gains the erasure's and the run's.
    expect(r.kept_past).toEqual({});
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n).toBe(auditRows + 2);
    expect(verifyAuditChain(db).ok).toBe(true);
    const er = verifyErasables(db);
    expect(er).toMatchObject({ ok: true, erased: 1, intact: 1 });
    expect((db.prepare("SELECT text FROM agent_messages").all() as { text: string }[]).map((x) => x.text)).toEqual(["recent (test)"]);
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").get(RETENTION_EVENT) as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ by: WHY.by, deleted: { agent_messages: 1, tap_nonces: 1 }, shredded: 1 });
  });

  it("names a keep, delete or shred action for every rule, and keeps the books and the evidence", () => {
    for (const r of RETENTION) expect(["keep", "delete", "shred"]).toContain(r.action);
    for (const t of ["audit_log", "ledger_entries", "proposals", "approvals", "passkey_assertions"]) expect(RETENTION.find((r) => r.table === t)!.action).toBe("keep");
    expect(RETENTION.find((r) => r.table === "audit_blobs")!.action).toBe("shred");
  });
});
