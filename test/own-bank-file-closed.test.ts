// A file for the company's own bank that is out of use, thrown away as never uploaded (src/payouts/thrownAway.ts) or given
// back because the bank has nothing of it (src/payouts/ownBank.ts givesBack): both ask for a person's signature on the
// bill's next payment (src/ap/pay.ts payAlone asks fileThrownFor), so code never pays such a bill alone.
import { describe, expect, it } from "vitest";
import { anyThrown } from "../src/ap/billFamily.js";
import { openDb } from "../src/db/open.js";
import { fileThrownFor } from "../src/payouts/requestId.js";

const closed = (failure: string | null) => {
  const db = openDb(":memory:");
  db.pragma("foreign_keys = OFF");
  db.prepare(`INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at)
    VALUES ('first-file', 'BTX-1', '10.00', 'EUR', 'BANK_FILE', '0.00', 'CANCELLED', ?, 'x', '2026-12-24T10:00:00.000Z')`).run(failure);
  return db;
};

describe("a bill whose own-bank file is out of use", () => {
  it.each(["file_thrown_away", "bank_file_given_back"])("%s: a person signs its next payment", (failure) => {
    const db = closed(failure);
    expect(anyThrown(db)).toBe(true);
    expect(fileThrownFor(db, { invoice_no: "BTX-1", vendor: "Bergtex" })).toBe(true);
    expect(fileThrownFor(db, { invoice_no: "ANOTHER-9", vendor: "Bergtex" })).toBe(false);
  });
  it("a payout closed for another reason asks nothing of this kind", () => {
    const db = closed("held_by_purser");
    expect(anyThrown(db)).toBe(false);
    expect(fileThrownFor(db, { invoice_no: "BTX-1", vendor: "Bergtex" })).toBe(false);
  });
});
