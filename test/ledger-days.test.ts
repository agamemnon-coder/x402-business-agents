// The day the books mean (24 Dec 2026): a period is closed only once it is over, as a close can never be undone, and an
// earlier open month never closes along without being named; an item corrected and posted again is due on its new day; and
// what a bank or the ERP gets carries the calendar day in the Netherlands (src/lib/businessDay.ts), not the UTC one.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import type { ErpConnector } from "../src/erp/connector.js";
import type { JournalEntry, Payment } from "../src/erp/model.js";
import { ledgerItems } from "../src/erp/source.js";
import { syncAll, syncStatus, type SyncItem } from "../src/erp/sync.js";
import { closeAsked, closeMonth, closeYear } from "../src/ledger/close.js";
import { closedThrough, ledgerRows, reverseEntry } from "../src/ledger/core.js";
import { purchaseInvoice } from "../src/ledger/documents.js";
import { ageing } from "../src/ledger/reports.js";
import { businessDay } from "../src/lib/businessDay.js";
import { proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { bankFileCompany } from "./support/bankFileLedger.js";

const at = (iso: string) => new Date(iso);
const bill = (db: DB, date: string, due_date: string, now: Date, source_key = `bill|${date}|${due_date}`) => purchaseInvoice(db, { date, supplier: "Bergtex Textil GmbH", doc_ref: "BTX-1", due_date, currency: "EUR", created_by: "test", source_key,
  lines: [{ account: "6900", net_cents: 100_000, vat_code: "P21" }] }, now);

describe("closing a period", () => {
  it("refused while it is not over, or for a mistyped year: nothing is locked and nothing is posted", () => {
    const db = openDb(":memory:"), now = at("2026-12-24T10:00:00Z");
    bill(db, "2026-12-05", "2027-01-04", now);
    for (const m of ["2026-12", "2027-01", "2027-11"]) expect(() => closeMonth(db, m, "t", now), m).toThrow(/is not over yet/);
    for (const y of [2026, 2027]) expect(() => closeYear(db, y, "t", now), String(y)).toThrow(/is not over yet/);
    expect([closedThrough(db), ledgerRows(db).length]).toEqual([null, 1]);
    // The last day itself is not over either; the first of the next month is, by the clock in the Netherlands.
    expect(() => closeMonth(db, "2026-12", "t", at("2026-12-31T22:30:00Z"))).toThrow(/is not over yet/);
    expect(closeMonth(db, "2026-12", "t", at("2026-12-31T23:30:00Z")).locked).toBe(true);
  });

  it("an earlier month that is still open closes along only when that is said", () => {
    const db = openDb(":memory:"), now = at("2027-01-05T10:00:00Z");
    bill(db, "2026-09-05", "2026-10-04", now); bill(db, "2026-10-06", "2026-11-04", now); bill(db, "2026-11-05", "2026-12-04", now);
    expect(() => closeAsked(db, { month: "2026-11" }, false, "t", now)).toThrow(/^2026-09, 2026-10 are still open/);
    expect(closedThrough(db)).toBeNull();
    expect(closeAsked(db, { month: "2026-09" }, false, "t", now)).toEqual({ month: "2026-09", locked: true, waiting: [] });
    expect(() => closeAsked(db, { month: "2026-11" }, false, "t", now)).toThrow(/^2026-10 is still open/);
    expect(closeAsked(db, { month: "2026-11" }, true, "t", now)).toEqual({ month: "2026-11", locked: true, waiting: [] });
    // A year closes its own months; one that skips the year before it is refused.
    const two = openDb(":memory:"), later = at("2028-01-05T10:00:00Z");
    bill(two, "2026-11-05", "2026-12-04", later);
    expect(() => closeAsked(two, { year: 2027 }, false, "t", later)).toThrow(/^2026-11 is still open/);
    expect(closedThrough(two)).toBeNull();
    expect(closeAsked(two, { year: 2026 }, false, "t", later)).toMatchObject({ locked_months: expect.arrayContaining(["2026-01", "2026-12"]) });
  });
});

describe("ageing after a correction", () => {
  it("an item taken back and posted again is due on the new day, later or earlier; before the correction it was due on the old one", () => {
    for (const [old, now] of [["2026-11-16", "2027-01-29"], ["2027-01-29", "2026-11-16"]] as const) {
      const db = openDb(":memory:"), first = bill(db, "2026-10-17", old, at("2026-10-20T10:00:00Z"));
      reverseEntry(db, first.entry_id, "the due date was misread", "t", at("2026-12-10T10:00:00Z"));
      bill(db, "2026-12-10", now, at("2026-12-10T10:00:00Z"));
      const item = (asOf: string) => ageing(db, "payables", asOf).items.map((i) => [i.due_date, i.open_cents]);
      expect(item("2026-12-24"), old).toEqual([[now, 121_000]]);
      expect(item("2026-12-01"), old).toEqual([[old, 121_000]]);
    }
  });
});

describe("the business day", () => {
  it("is the day in the Netherlands, in winter and in summer time", () => {
    expect(["2026-12-31T22:59:59Z", "2026-12-31T23:00:00Z", "2026-07-31T21:59:59Z", "2026-07-31T22:00:00Z"].map((t) => businessDay(t))).toEqual(["2026-12-31", "2027-01-01", "2026-07-31", "2026-08-01"]);
  });

  it("a bank file never asks for a day that is over", async () => {
    const db = openDb(":memory:"), now = at("2026-12-31T23:30:00Z");
    await bankFileCompany(db, now);
    const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: { result: "match", checked_at: "2026-12-31T23:00:00Z", provider_ref: "vop-test-0001" } }, now);
    expect(out.kind === "proposed" ? out.terms.requested_execution_date : out.reason).toBe("2027-01-01");
  });

  /** One payout of EUR 10.00 with a fee of EUR 0.50, paid, or come back the evening after, just before midnight UTC. */
  function lateEvening(back = false): DB {
    const db = openDb(":memory:"), paid = "2026-12-31T23:30:00.000Z";
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben-1', 'Paperclip BV', '3000', ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run("b".repeat(64));
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, status) VALUES ('P-1', 'Paperclip BV', '10.00', 'EUR', '2027-01-05', ?, 'COBADEFFXXX', 'ben-1', ?, 'PAID')").run("b".repeat(64), "d".repeat(64));
    db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, fee_actual, status, approval_sha256, updated_at) VALUES ('r1', 't1', 'P-1', '10.00', 'EUR', 'LOCAL', 'EUR 0.50', 'EUR 0.50', ?, 'a', ?)").run(back ? "FAILED" : "PAID", paid);
    if (back) {
      audit(db, "awx-executor", "transfer.status", "t1", { status: "PAID" }, at(paid));
      audit(db, "awx-executor", "transfer.returned_after_paid", "t1", {}, at("2027-01-04T23:30:00.000Z"));
    }
    return db;
  }
  const dated = (items: SyncItem[]) => Object.fromEntries(items.filter((i) => i.kind === "payment" || i.kind === "journal").map((i) => [i.object.id, (i.object as Payment | JournalEntry).date]));

  it("the ERP gets a payment, its fee and its return on the day they were made there: 1 January is the new year", () => {
    expect(dated(ledgerItems(lateEvening()))).toEqual({ r1: "2027-01-01", "transfer-fee:r1": "2027-01-01" });
    expect(dated(ledgerItems(lateEvening(true)))).toEqual({ r1: "2027-01-01", "payment-return:r1": "2027-01-05", "transfer-fee:r1": "2027-01-01" });
  });

  it("what the ERP already holds under the UTC day is the same payment, fee and return; any other difference is still a person's", async () => {
    const db = lateEvening(true), sent: string[] = [];
    const push = async (o: { id: string }) => { sent.push(o.id); return `ext-${o.id}`; };
    const erp = { name: "exact", findExisting: async () => null, pushVendor: push, pushPurchaseInvoice: push, pushPayment: push, pushJournalEntry: push } as unknown as ErpConnector;
    const before = ledgerItems(db).map(({ sentDay, ...i }): SyncItem => (sentDay ? { ...i, object: { ...i.object, date: sentDay } as Payment | JournalEntry } : i));
    expect(dated(before)).toEqual({ r1: "2026-12-31", "payment-return:r1": "2027-01-04", "transfer-fee:r1": "2026-12-31" });
    await syncAll(db, erp, before);
    const n = sent.length, held = () => syncStatus(db, "exact").filter((r) => r.status !== "synced").map((r) => r.object_id);
    // One that a run already marked as changed, for its day only, is cleared too.
    db.prepare("UPDATE erp_sync SET status = 'needs_correction', pending_hash = 'h' WHERE object_id = 'r1'").run();
    for (let run = 0; run < 2; run++) expect((await syncAll(db, erp, ledgerItems(db))).map((r) => r.outcome)).toEqual(before.map(() => "unchanged"));
    expect([held(), sent.length]).toEqual([[], n]);
    // Another amount beside the other day: not the same payment.
    const again = lateEvening(true);
    await syncAll(again, erp, before);
    again.prepare("UPDATE transfers SET amount = '11.00', fee_actual = 'EUR 0.60'").run();
    const out = Object.fromEntries((await syncAll(again, erp, ledgerItems(again))).map((r) => [r.id, r.outcome]));
    expect(out).toMatchObject({ r1: "needs_correction", "payment-return:r1": "needs_correction", "transfer-fee:r1": "needs_correction" });
  });
});
