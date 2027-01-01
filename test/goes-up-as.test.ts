// What one payout goes up to the cloud as, case by case (src/payouts/goesUpAs.ts). The pages say "nothing of it is out" of cancelled and failed,
// so a closed payout goes up as that only with a proof. The made lives of ./payment-never-said-unpaid.test.ts hold the whole; these are the
// fixed cases beside it, written down by hand, so that the two do not share a mistake.
import { afterEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { goesUpAs, type PayoutRow } from "../src/payouts/goesUpAs.js";

const open: DB[] = [];
afterEach(() => { for (const db of open.splice(0)) db.close(); });
const ledger = (): DB => { const db = openDb(":memory:"); open.push(db); return db; };
const closed = (over: Partial<PayoutRow> = {}): PayoutRow => ({ request_id: "r1", transfer_id: null, status: "CANCELLED", method: null, failure_type: null, failure_reason: null, ...over });
const says = (db: DB, row: PayoutRow) => goesUpAs(db).as(row);

describe("a closed payout goes up as ended only when the record proves it", () => {
  it.each(["CANCELLED", "FAILED"])("closed as %s with no reason on record: nobody knows, so it is not told as ended", (status) => {
    expect(says(ledger(), closed({ status }))).toBe("CONFLICT");
  });
  it("closed for a reason that proves nothing: the same", () => {
    for (const failure_type of ["something_else", "closed_with_batch", ""]) expect([failure_type, says(ledger(), closed({ failure_type }))]).toEqual([failure_type, "CONFLICT"]);
  });
  it("closed for a reason that says the bank never had it: ended", () => {
    for (const failure_type of ["held_by_purser", "closed_unsent", "READ_BACK_DIFFERS", "BOOKING_FAILED", "VALIDATION_FAILED", "file_thrown_away"]) expect([failure_type, says(ledger(), closed({ failure_type }))]).toEqual([failure_type, "CANCELLED"]);
  });
  it("closed with a transfer, by the bank's own answer about it: ended", () => {
    expect(says(ledger(), closed({ transfer_id: "t1", status: "FAILED" }))).toBe("FAILED");
  });
  it("the bank was found to have it: that goes before every reason, until the bank says that it failed", () => {
    for (const row of [closed(), closed({ failure_type: "closed_unsent" }), closed({ failure_type: "READ_BACK_DIFFERS" })]) {
      const db = ledger();
      audit(db, "awx-executor", "transfer.found_after_close", "t9", { request_id: "r1", status: "PROCESSING" });
      expect(says(db, row)).toBe("CONFLICT");
      audit(db, "awx-executor", "transfer.status", "t9", { status: "FAILED" });
      expect(says(db, row)).toBe("CANCELLED");
    }
  });
  it("another payout's word proves nothing of this one", () => {
    const db = ledger();
    audit(db, "awx-executor", "transfer.never_sent", "r2", { request_id: "r2" });
    audit(db, "awx-executor", "transfer.found_after_close", "t2", { request_id: "r2", status: "FAILED" });
    expect(says(db, closed())).toBe("CONFLICT");
  });
  it("one that is not closed goes up as it stands, and a paid one as paid", () => {
    for (const status of ["SUBMITTING", "SCHEDULED", "PROCESSING", "PAID"]) expect(says(ledger(), closed({ status }))).toBe(status);
  });
});
