// P20-032: service level indicators for what a payment system must get right, measured from the ledger itself:
// approval correctness (every executed payment ran on terms whose hash the approval signed), reconciliation (every run
// in the window found no difference, and none was more than three hours late) and pay-once (no bill paid twice). The
// objective of each is all of them: one miss is a breach, named by its id, never averaged away.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { lastMoneySliMiss, MONEY_SLI_ALERT, moneySli, recordMoneySli } from "../src/ops/moneySli.js";
import { health } from "../src/ops/health.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function executed(db: DB, id: string, o: { signed?: string; tamper?: boolean; at?: Date; kind?: string } = {}): void {
  // Stored as JSON.stringify writes it (not in canonical key order), hashed as the approval hashes it (termsHash).
  const t = { total: "10.00", schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2099-01-01T00:00:00Z" } as unknown as Terms;
  const terms = JSON.stringify(t);
  const h = termsHash(t);
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'treasury', 'EXECUTED', ?, ?)")
    .run(id, o.kind ?? "refund_batch", o.tamper ? terms.replace("10.00", "99.00") : terms, h, NOW.toISOString(), (o.at ?? ago(24)).toISOString());
  if (o.signed !== "none") db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'cfo', 'passkey', 'x', ?)").run(id, o.signed ?? h, (o.at ?? ago(24)).toISOString());
}
const reconciled = (db: DB, at: Date, differences = 0) => audit(db, "system", "reconcile.done", null, { checked: 3, differences }, at);
function paid(db: DB, invoice: string, rid: string, status = "PAID"): void {
  db.prepare("INSERT OR IGNORE INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES (?, 'V', '10.00', 'EUR', '2026-12-20', 'x', 'B', 'd', 'RECEIVED')").run(invoice);
  db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, '10.00', 'EUR', 'LOCAL', '0.00', ?, 'h', ?)")
    .run(`tr-${rid}`, rid, invoice, status, ago(5).toISOString());
}

describe("money SLIs (P20-032)", () => {
  it("all met on a clean month: approvals match, reconciliations clean and on time, each bill paid once", () => {
    const db = openDb(":memory:");
    executed(db, "P-1"); executed(db, "P-2");
    for (let h = 30; h >= 0; h -= 2) reconciled(db, ago(h));
    paid(db, "INV-1", "r1"); paid(db, "INV-2", "r2b", "CANCELLED"); paid(db, "INV-2", "r2");
    const s = moneySli(db, NOW);
    expect(s.approval_correctness).toMatchObject({ executed: 2, correct: 2, misses: [] });
    expect(s.reconciliation).toMatchObject({ runs: 16, clean: 16, with_differences: [], longest_gap_hours: 2 });
    expect(s.pay_once).toMatchObject({ paid_bills: 2, paid_twice: [] });
    expect(s.met).toEqual({ approval_correctness: true, reconciliation: true, pay_once: true });
  });

  it("names every approval miss: no approval, another hash signed, or terms changed after the signature", () => {
    const db = openDb(":memory:");
    executed(db, "P-ok"); executed(db, "P-none", { signed: "none" }); executed(db, "P-other", { signed: "f".repeat(64) }); executed(db, "P-tamper", { tamper: true });
    executed(db, "P-old", { signed: "none", at: ago(24 * 40) });
    // Terms of another kind than the proposal run as (the approval checks it too): a miss.
    executed(db, "P-swap", { kind: "invoice_payment" });
    const s = moneySli(db, NOW);
    expect(s.approval_correctness).toMatchObject({ executed: 5, correct: 1, misses: ["P-none", "P-other", "P-swap", "P-tamper"] });
    expect(s.met.approval_correctness).toBe(false);
  });

  it("a reconciliation with differences, or a gap over three hours, misses; none in the window is not measured, never met", () => {
    const db = openDb(":memory:");
    reconciled(db, ago(10)); reconciled(db, ago(6), 2); reconciled(db, ago(1));
    const s = moneySli(db, NOW);
    expect(s.reconciliation).toMatchObject({ runs: 3, clean: 2, longest_gap_hours: 5 });
    expect(s.reconciliation.with_differences).toHaveLength(1);
    expect(s.met.reconciliation).toBe(false);
    expect(moneySli(openDb(":memory:"), NOW)).toMatchObject({ reconciliation: { runs: 0 }, met: { reconciliation: false } });
  });

  it("a bill with two payouts that went through is a pay-once breach, named, measured apart from the ledger's own guards", () => {
    const db = openDb(":memory:");
    // The ledger refuses a second live payout for a bill itself; the indicator does not rely on that guard being there
    // (a ledger opened with an older schema, a restored copy): with the guard gone, the second payout is still caught.
    expect(() => { paid(db, "INV-1", "r1"); paid(db, "INV-1", "r1-again"); }).toThrow();
    db.exec("DROP INDEX one_live_transfer_per_invoice; DROP TRIGGER one_live_transfer_per_bill;");
    paid(db, "INV-1", "r1-again");
    const s = moneySli(db, NOW);
    expect(s.pay_once).toMatchObject({ paid_twice: ["INV-1"] });
    expect(s.met.pay_once).toBe(false);
  });

  it("the runner's daily measurement is recorded; a miss is a critical alarm on health until a later one meets every SLI (P20-032)", () => {
    const db = openDb(":memory:");
    const rec = (at: Date) => recordMoneySli(db, at, (event, payload) => audit(db, "system", event, null, payload, at));
    executed(db, "P-1");
    for (let h = 30; h >= 0; h -= 2) reconciled(db, ago(h));
    rec(NOW);
    expect(lastMoneySliMiss(db)).toBeNull();
    expect(health(db, NOW).alerts.map((a) => a.code)).not.toContain(MONEY_SLI_ALERT);
    // A payment that ran on other terms than the signature: the next measurement misses, named.
    executed(db, "P-2", { tamper: true });
    rec(new Date(NOW.getTime() + 60_000));
    expect(lastMoneySliMiss(db)).toMatchObject({ missed: ["approval_correctness"], ids: ["P-2"] });
    const alarm = health(db, new Date(NOW.getTime() + 60_000)).alerts.find((a) => a.code === MONEY_SLI_ALERT);
    expect(alarm).toMatchObject({ severity: "critical", words: expect.stringMatching(/approval correctness \(P-2\)/) });
    // It clears only when a later measurement meets every SLI.
    db.prepare("UPDATE proposals SET status = 'REJECTED' WHERE proposal_id = 'P-2'").run();
    rec(new Date(NOW.getTime() + 120_000));
    expect(lastMoneySliMiss(db)).toBeNull();
  });
});
