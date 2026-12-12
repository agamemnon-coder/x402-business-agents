// P13-042: a closed period stays closed in every export of the books, not only in the ledger and the books push. The
// DATEV batch of a closed month is written fixed (Festschreibung 1), an open month's is not and says so; an entry
// written into a month after that month closed (around the ledger's own functions: the ledger never posts there) stops
// the DATEV batch, the accountant's month export, the whole-ledger CSV and the GL journal, and shows in the ledger's
// JSON; the year's closing entry, posted into a closed December on purpose, is not such an entry. Breaks if a closed
// month's export carries an entry written after its close, if an open month's batch is marked fixed, or if a clean
// closed month is refused. Made-up data, test money.
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Asker } from "../src/ap/read.js";
import { payablesApp } from "../src/servers/payables.js";
import { syncVault } from "../src/vault/build.js";
import { LocalSink } from "../src/vault/sink.js";
import { openDb, type DB } from "../src/db/open.js";
import { accountantExport } from "../src/ledger/accountantExport.js";
import { closeMonth, closeYear } from "../src/ledger/close.js";
import { postEntry } from "../src/ledger/core.js";
import { datevBuchungsstapel } from "../src/ledger/datev.js";
import { exportCsv, exportJson } from "../src/ledger/export.js";
import { monthClosedAt, periodColumn, periodLockCheck, PeriodLockBreach } from "../src/ledger/periodLock.js";
import { ledgerRows } from "../src/ledger/core.js";

const T = (d: string) => new Date(`${d}T12:00:00Z`);

function ledger(): DB {
  const db = openDb(":memory:");
  postEntry(db, { date: "2026-10-20", description: "Payment of BTX-10 to Bergtex", created_by: "test", source_key: "pay:BTX-10", doc_ref: "BTX-10", lines: [
    { account: "2100", debit: 50_000, currency: "EUR", party: "Bergtex", doc_ref: "BTX-10" }, { account: "1200", credit: 50_000, currency: "EUR" }] }, T("2026-10-20"));
  postEntry(db, { date: "2026-11-05", description: "Payment of SLL-11 to Stockline", created_by: "test", source_key: "pay:SLL-11", doc_ref: "SLL-11", lines: [
    { account: "2100", debit: 20_000, currency: "EUR", party: "Stockline", doc_ref: "SLL-11" }, { account: "1200", credit: 20_000, currency: "EUR" }] }, T("2026-11-05"));
  closeMonth(db, "2026-10", "cfo", T("2026-11-02"));
  return db;
}

/** An entry written straight into the table, dated in closed October, after October closed: what the ledger never does. */
function writeAroundTheLedger(db: DB): void {
  const last = db.prepare("SELECT entry_id, entry_hash FROM ledger_entries ORDER BY entry_id DESC LIMIT 1").get() as { entry_id: number; entry_hash: string };
  const id = last.entry_id + 1;
  db.prepare(`INSERT INTO ledger_entries (entry_id, posting_date, doc_date, description, source_key, doc_ref, doc_sha256, created_by, reverses, created_at, prev_hash, entry_hash)
    VALUES (?, '2026-10-31', '2026-10-31', 'Late payment', 'pay:LATE', 'LATE-1', NULL, 'someone', NULL, ?, ?, ?)`).run(id, T("2026-11-20").toISOString(), last.entry_hash, "f".repeat(64));
  const line = db.prepare("INSERT INTO ledger_lines (entry_id, line_no, account, debit_cents, credit_cents, currency, doc_ref) VALUES (?, ?, ?, ?, ?, 'EUR', 'LATE-1')");
  line.run(id, 1, "2100", 9_900, 0);
  line.run(id, 2, "1200", 0, 9_900);
}

const header = (csv: string) => csv.split("\r\n")[0]!.split(";");

describe("the exports and the closed periods", () => {
  it("writes a closed month's DATEV batch fixed and an open month's not fixed, with a warning", () => {
    const db = ledger();
    const oct = datevBuchungsstapel(db, "2026-10", T("2026-12-01"));
    expect(header(oct.csv)[20]).toBe("1");
    expect(oct.postings).toBe(1);
    expect(oct.warnings.join(" ")).not.toMatch(/not closed/);
    const nov = datevBuchungsstapel(db, "2026-11", T("2026-12-01"));
    expect(header(nov.csv)[20]).toBe("0");
    expect(nov.warnings.join(" ")).toMatch(/2026-11 is not closed: the batch is not fixed/);
  });

  it("a late item for a closed month posts in the first open month, and the closed month's exports stay the same", () => {
    const db = ledger();
    const before = datevBuchungsstapel(db, "2026-10", T("2026-12-01")).csv;
    const late = postEntry(db, { date: "2026-10-30", description: "Late fee", created_by: "test", source_key: "fee:late", lines: [
      { account: "6800", debit: 150, currency: "EUR" }, { account: "1200", credit: 150, currency: "EUR" }] }, T("2026-11-21"));
    expect(late.posting_date).toBe("2026-11-01");
    expect(datevBuchungsstapel(db, "2026-10", T("2026-12-01")).csv).toBe(before);
    expect(periodLockCheck(db, ledgerRows(db))).toEqual({ closed_through: "2026-10", ok: true, breaches: [] });
    expect(() => exportCsv(db)).not.toThrow();
    expect(accountantExport(db, "2026-10").entries).toHaveLength(1);
  });

  it("refuses every export that would carry an entry written into a closed month after it closed", () => {
    const db = ledger();
    writeAroundTheLedger(db);
    const check = periodLockCheck(db, ledgerRows(db));
    expect(check.ok).toBe(false);
    expect(check.breaches).toEqual([{ entry_id: 3, posting_date: "2026-10-31", created_at: "2026-11-20T12:00:00.000Z", month_closed_at: "2026-11-02T12:00:00.000Z" }]);
    expect(() => datevBuchungsstapel(db, "2026-10", T("2026-12-01"))).toThrow(PeriodLockBreach);
    expect(() => accountantExport(db, "2026-10")).toThrow(/written into a closed month after it closed \(entry 3 on 2026-10-31/);
    expect(() => exportCsv(db)).toThrow(PeriodLockBreach);
    expect(() => periodColumn(db)).toThrow(PeriodLockBreach);
    // The JSON carries the check beside the chain check, so a copy shows it.
    expect(JSON.parse(exportJson(db)).period_locks).toMatchObject({ closed_through: "2026-10", ok: false, breaches: [{ entry_id: 3 }] });
    // The open month's exports are not touched by October's breach.
    expect(datevBuchungsstapel(db, "2026-11", T("2026-12-01")).postings).toBe(1);
    expect(accountantExport(db, "2026-11").entries).toHaveLength(1);
  });

  it("dates a month's close from the earliest lock of it or any later month", () => {
    const rows = [{ month: "2026-09", locked_at: "2026-10-03T00:00:00.000Z" }, { month: "2026-11", locked_at: "2026-12-02T00:00:00.000Z" }];
    expect(monthClosedAt(rows, "2026-08")).toBe("2026-10-03T00:00:00.000Z");
    expect(monthClosedAt(rows, "2026-10")).toBe("2026-12-02T00:00:00.000Z");
    expect(monthClosedAt(rows, "2026-12")).toBeNull();
  });

  it("does not count the year's closing entry, posted into a closed December, as a breach", () => {
    const db = openDb(":memory:");
    postEntry(db, { date: "2026-12-10", description: "Consulting", created_by: "test", source_key: "cost:1", lines: [
      { account: "6900", debit: 10_000, currency: "EUR" }, { account: "1200", credit: 10_000, currency: "EUR" }] }, T("2026-12-10"));
    closeMonth(db, "2026-12", "cfo", T("2027-01-03"));
    const y = closeYear(db, 2026, "cfo", T("2027-01-20"));
    expect(y.entry_id).not.toBeNull();
    expect(periodLockCheck(db, ledgerRows(db)).ok).toBe(true);
    expect(header(datevBuchungsstapel(db, "2026-12", T("2027-01-21")).csv)[20]).toBe("1");
  });

  it("marks each GL journal line closed or open from the ledger's locks", () => {
    const db = ledger();
    const p = periodColumn(db);
    expect(p.closed_through).toBe("2026-10");
    expect(p.column.name).toBe("period");
    expect(p.column.value({ date: "2026-10-31" })).toBe("closed");
    expect(p.column.value({ date: "2026-11-01" })).toBe("open");
    expect(periodColumn(openDb(":memory:")).column.value({ date: "2020-01-01" })).toBe("open");
  });

  it("answers 409 for a breached month's journal from the payables page, and the vault files no export for it", async () => {
    const db = ledger();
    writeAroundTheLedger(db);
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lock-x-"));
    const reader: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
    const server = payablesApp(db, { inbox: { dir, reader, now: () => T("2026-12-01") }, rail: null, payeeNames: null, notify: () => {} }).listen(0, "127.0.0.1");
    try {
      await new Promise<void>((r) => server.once("listening", () => r()));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const kind of ["csv", "json"]) {
        const r = await fetch(`${base}/api/payables/reports/2026-10/journal.${kind}`);
        expect(r.status, kind).toBe(409);
        expect(String(((await r.json()) as { error: string }).error)).toMatch(/written into a closed month after it closed/);
        expect((await fetch(`${base}/api/payables/reports/2026-11/journal.${kind}`)).status, kind).toBe(200);
      }
      const out = await syncVault(db, new LocalSink(join(dir, "vault")), { company: "Northwind Outdoor", now: T("2026-12-01"), today: "2026-12-01" });
      expect(out.refused.map((r) => r.key)).toContain("export:2026-10");
      expect(out.added.filter((a) => a.kind === "export")).toEqual([]);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
