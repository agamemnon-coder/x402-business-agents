// The runner's retention carried out (src/compliance/retention.ts retentionApply, npm run retention -- --apply; control
// D3): refused without a person and a reason, on a ledger whose chain breaks, or when nothing is past its period; then
// operational rows past their period are deleted, sealed free text past its period is crypto-shredded, and the books and
// the audit chain are never touched: the chain still verifies, its rows all there, the shredding recorded on it.
import { describe, expect, it } from "vitest";
import { verifyErasables } from "../src/audit/erasable.js";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { books } from "../src/accounting/books.js";
import { RETENTION, retentionApply, RetentionRefused, RETENTION_EVENT, TAP_NONCE_MIN_KEEP_S } from "../src/compliance/retention.js";
import { TAP_MAX_WINDOW_S } from "../src/visa/tap.js";
import { openDb } from "../src/db/open.js";

const OLD = new Date("2025-06-01T09:00:00Z");
const NOW = new Date("2026-12-05T09:00:00Z");
const WHY = { by: "the maintainer", reason: "yearly retention run (test)" };
const CLOCK = () => NOW.getTime();

/** Every row of every table, as text, but the tables retention may change (deleted, shredded, appended to). */
function snapshot(db: ReturnType<typeof openDb>): Record<string, string> {
  const skip = new Set(["audit_log", "audit_blobs", "audit_blob_keys", ...RETENTION.filter((r) => r.action !== "keep").map((r) => r.table)]);
  const out: Record<string, string> = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]) {
    if (!skip.has(name)) out[name] = JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all());
  }
  return out;
}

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
    expect(() => retentionApply(db, NOW, { by: " ", reason: "x" }, RETENTION, CLOCK)).toThrow(RetentionRefused);
    expect(() => retentionApply(db, NOW, { by: "x", reason: "" }, RETENTION, CLOCK)).toThrow(RetentionRefused);
  });

  it("on a ledger whose audit chain breaks: nothing deleted", () => {
    const { db } = ledger();
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET event = 'changed' WHERE seq = 1").run();
    expect(() => retentionApply(db, NOW, WHY, RETENTION, CLOCK)).toThrow(/audit chain breaks at row 1/);
    expect((db.prepare("SELECT COUNT(*) AS n FROM agent_messages").get() as { n: number }).n).toBe(2);
  });

  it("when nothing is past its period", () => {
    const { db } = ledger();
    expect(() => retentionApply(db, OLD, WHY, RETENTION, () => OLD.getTime())).toThrow(/nothing is past its period/);
  });
});

describe("applied", () => {
  it("deletes operational rows past their period, shreds old sealed text, keeps the books and the chain", () => {
    const { db, oldRef } = ledger();
    const auditRows = (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    const r = retentionApply(db, NOW, WHY, RETENTION, CLOCK);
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

describe("money-path review, 5 Dec", () => {
  it("refuses a time later than the clock, and the CLI refuses --now with --apply", () => {
    const { db } = ledger();
    expect(() => retentionApply(db, new Date(NOW.getTime() + 3_600_000), WHY, RETENTION, CLOCK)).toThrow(/later than the clock/);
    expect((db.prepare("SELECT COUNT(*) AS n FROM agent_messages").get() as { n: number }).n).toBe(2);
    const dir = mkdtempSync(join(tmpdir(), "retention-cli-"));
    try {
      const path = join(dir, "l.sqlite");
      openDb(path).close();
      let code = 0;
      try { execFileSync("npx", ["tsx", "src/cli/retention.ts", "--apply", "--by", "x", "--reason", "y", "--now", "2099-01-01T00:00:00Z"], { env: { ...process.env, KIT11_DB: path }, stdio: "pipe" }); } catch (e) { code = (e as { status: number }).status; }
      expect(code).toBe(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("keeps a nonce at least its window plus the skew, whatever a rule says", () => {
    expect(TAP_NONCE_MIN_KEEP_S).toBeGreaterThanOrEqual(TAP_MAX_WINDOW_S + 2 * 5);
    expect(RETENTION.find((r) => r.table === "tap_nonces")!.keep).toEqual({ days: 1 });
    const { db } = ledger();
    const ins = db.prepare("INSERT INTO tap_nonces (nonce, keyid, seen_at) VALUES (?, ?, ?)");
    ins.run("n-fresh", "k", Math.floor(NOW.getTime() / 1000) - TAP_MAX_WINDOW_S);
    // A rule that would keep nonces 0 days: the fresh one (inside window plus skew) stays, the old one goes.
    const rules = RETENTION.map((r) => (r.table === "tap_nonces" ? { ...r, keep: { days: 0 } } : r));
    retentionApply(db, NOW, WHY, rules, CLOCK);
    expect((db.prepare("SELECT nonce FROM tap_nonces ORDER BY nonce").all() as { nonce: string }[]).map((x) => x.nonce)).toEqual(["n-fresh"]);
  });

  it("keeps the balance snapshots: the books are the same before and after", () => {
    const { db } = ledger();
    db.prepare("INSERT INTO balance_snapshots (taken_at, label, json) VALUES (?, ?, ?)").run(OLD.toISOString(), "opening (test)", JSON.stringify({ EUR: "1000.00", USD: "500.00" }));
    expect(RETENTION.find((r) => r.table === "balance_snapshots")!.action).toBe("keep");
    const before = JSON.stringify(books(db));
    retentionApply(db, NOW, WHY, RETENTION, CLOCK);
    expect(JSON.stringify(books(db))).toBe(before);
    expect((db.prepare("SELECT COUNT(*) AS n FROM balance_snapshots").get() as { n: number }).n).toBe(1);
  });

  it("leaves every money table as it was: transfers, money steps, the company key, payout holds, invoices, every other table", () => {
    const { db } = ledger();
    const at = OLD.toISOString();
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('INV-1', 'Test Supplier', '240.00', 'EUR', '2025-06-30', ?, 'TESTNL2A', ?, 'PAID')").run("a".repeat(64), "b".repeat(64));
    db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('tr_1', 'req-1', 'INV-1', '240.00', 'EUR', 'SWIFT', '20.00', 'PAID', ?, ?)").run("c".repeat(64), at);
    db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, detail_json, updated_at) VALUES ('a1', 1, 'payout', 'req-1', 'DONE', NULL, ?)").run(at);
    db.prepare("INSERT OR IGNORE INTO company_key (id, key, created_at) VALUES (1, ?, ?)").run("d".repeat(64), at);
    db.prepare("INSERT INTO payout_reservations (key, proposal_id, currency, cents, status, updated_at) VALUES ('h1', 'P-1', 'EUR', 24000, 'RELEASED', ?)").run(at);
    const before = snapshot(db);
    for (const t of ["transfers", "money_steps", "company_key", "payout_reservations", "invoices"]) expect(before[t], t).not.toBe("[]");
    retentionApply(db, NOW, WHY, RETENTION, CLOCK);
    expect(snapshot(db)).toEqual(before);
  });
});
