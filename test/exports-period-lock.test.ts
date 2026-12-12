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
import { assertMonthLocks, monthClosedAt, periodColumn, periodLockCheck, PeriodLockBreach } from "../src/ledger/periodLock.js";
import { ledgerRows, lockMonth, verifyLedgerRows } from "../src/ledger/core.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { sha256Hex } from "../src/lib/terms.js";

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

/**
 * The attack the lock must catch on its own: a row written straight into the table after October closed, posted in
 * October, with a created_at chosen to lie before the close, and its entry_hash recomputed the way the ledger does
 * (the hash is not keyed), so the chain check alone passes. `extra` changes the row (another key, other lines).
 */
function writeBackdated(db: DB, createdAt: string, extra: { source_key?: string; posting_date?: string; lines?: { account: string; debit_cents: number; credit_cents: number }[] } = {}): number {
  const last = (db.prepare("SELECT entry_id, entry_hash FROM ledger_entries ORDER BY entry_id DESC LIMIT 1").get() as { entry_id: number; entry_hash: string } | undefined) ?? { entry_id: 0, entry_hash: "0".repeat(64) };
  const id = last.entry_id + 1;
  const day = extra.posting_date ?? "2026-10-31";
  const lines = (extra.lines ?? [{ account: "2100", debit_cents: 9_900, credit_cents: 0 }, { account: "1200", debit_cents: 0, credit_cents: 9_900 }])
    .map((l, i) => ({ line_no: i + 1, ...l, currency: "EUR", cost_centre: null, vat_code: null, vat_cents: null, party: null, due_date: null, doc_ref: "LATE-1", memo: null }));
  const body = { entry_id: id, posting_date: day, doc_date: day, description: "Late payment", source_key: extra.source_key ?? "pay:LATE", doc_ref: "LATE-1", doc_sha256: null, created_by: "someone", reverses: null, created_at: createdAt, lines };
  const entryHash = sha256Hex(last.entry_hash + jcs(body as unknown as Json));
  db.prepare(`INSERT INTO ledger_entries (entry_id, posting_date, doc_date, description, source_key, doc_ref, doc_sha256, created_by, reverses, created_at, prev_hash, entry_hash)
    VALUES (@entry_id, @posting_date, @doc_date, @description, @source_key, @doc_ref, @doc_sha256, @created_by, @reverses, @created_at, @prev_hash, @entry_hash)`).run({ ...body, lines: undefined, prev_hash: last.entry_hash, entry_hash: entryHash });
  const line = db.prepare("INSERT INTO ledger_lines (entry_id, line_no, account, debit_cents, credit_cents, currency, doc_ref) VALUES (?, ?, ?, ?, ?, 'EUR', 'LATE-1')");
  for (const l of lines) line.run(id, l.line_no, l.account, l.debit_cents, l.credit_cents);
  return id;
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
    expect(check.breaches).toEqual([{ entry_id: 3, posting_date: "2026-10-31", created_at: "2026-11-20T12:00:00.000Z", month_closed_at: "2026-11-02T12:00:00.000Z", why: "after_lock" }]);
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

describe("the period lock against a row written around the ledger with a date of its choosing", () => {
  it("REFUSES a row in a closed month with a backdated created_at and a recomputed hash: its entry id is above the lock's", () => {
    const db = ledger();
    // Written on 20 Nov, it says 30 Oct; its hash is recomputed, so the chain verifies.
    const id = writeBackdated(db, "2026-10-30T09:00:00.000Z");
    expect(verifyLedgerRows(ledgerRows(db)).ok).toBe(true);
    const check = periodLockCheck(db, ledgerRows(db));
    expect(check.ok).toBe(false);
    expect(check.breaches).toMatchObject([{ entry_id: id, posting_date: "2026-10-31", created_at: "2026-10-30T09:00:00.000Z", why: "after_lock" }]);
    // DATEV writes no Festschreibung 1 batch for it: the month is refused.
    expect(() => datevBuchungsstapel(db, "2026-10", T("2026-12-01"))).toThrow(PeriodLockBreach);
    expect(() => datevBuchungsstapel(db, "2026-10", T("2026-12-01"))).toThrow(/written after the month's lock/);
    expect(() => accountantExport(db, "2026-10")).toThrow(PeriodLockBreach);
    expect(() => exportCsv(db)).toThrow(PeriodLockBreach);
    expect(() => periodColumn(db)).toThrow(PeriodLockBreach);
  });

  it("REFUSES a backdated created_at that goes back by entry id, on a lock made before locks kept their last entry", () => {
    const db = openDb(":memory:");
    postEntry(db, { date: "2026-10-20", description: "Payment of BTX-10 to Bergtex", created_by: "test", source_key: "pay:BTX-10", lines: [
      { account: "2100", debit: 50_000, currency: "EUR" }, { account: "1200", credit: 50_000, currency: "EUR" }] }, T("2026-10-20"));
    postEntry(db, { date: "2026-11-05", description: "Payment of SLL-11", created_by: "test", source_key: "pay:SLL-11", lines: [
      { account: "2100", debit: 20_000, currency: "EUR" }, { account: "1200", credit: 20_000, currency: "EUR" }] }, T("2026-11-05"));
    // A lock as an older ledger holds it: no last entry kept.
    db.prepare("INSERT INTO ledger_locks (month, kind, locked_by, locked_at) VALUES ('2026-10', 'month', 'cfo', ?)").run(T("2026-11-02").toISOString());
    const id = writeBackdated(db, "2026-10-30T09:00:00.000Z");
    const check = periodLockCheck(db, ledgerRows(db));
    expect(check.breaches).toMatchObject([{ entry_id: id, why: "backdated" }]);
    expect(() => datevBuchungsstapel(db, "2026-10", T("2026-12-01"))).toThrow(/goes back before the entry written ahead of it/);
  });

  it("REFUSES a closed month whose chain up to the close was written again, even when every hash is recomputed", () => {
    const db = ledger();
    const lock = db.prepare("SELECT last_entry_id, last_entry_hash FROM ledger_locks WHERE month = '2026-10'").get() as { last_entry_id: number; last_entry_hash: string };
    expect(lock.last_entry_id).toBe(2);
    expect(lock.last_entry_hash).toMatch(/^[0-9a-f]{64}$/);
    // Put the ledger back from a copy whose entries were rewritten and rehashed from the start: here a fresh ledger with
    // October's payment changed by one cent, and the lock row carried over as it was.
    const other = openDb(":memory:");
    postEntry(other, { date: "2026-10-20", description: "Payment of BTX-10 to Bergtex", created_by: "test", source_key: "pay:BTX-10", doc_ref: "BTX-10", lines: [
      { account: "2100", debit: 50_001, currency: "EUR", party: "Bergtex", doc_ref: "BTX-10" }, { account: "1200", credit: 50_001, currency: "EUR" }] }, T("2026-10-20"));
    postEntry(other, { date: "2026-11-05", description: "Payment of SLL-11 to Stockline", created_by: "test", source_key: "pay:SLL-11", doc_ref: "SLL-11", lines: [
      { account: "2100", debit: 20_000, currency: "EUR", party: "Stockline", doc_ref: "SLL-11" }, { account: "1200", credit: 20_000, currency: "EUR" }] }, T("2026-11-05"));
    const original = db.prepare("SELECT * FROM ledger_locks WHERE month = '2026-10'").get() as Record<string, unknown>;
    other.prepare("INSERT INTO ledger_locks (month, kind, locked_by, locked_at, last_entry_id, last_entry_hash) VALUES (@month, @kind, @locked_by, @locked_at, @last_entry_id, @last_entry_hash)").run(original);
    expect(verifyLedgerRows(ledgerRows(other)).ok).toBe(true);
    const check = periodLockCheck(other, ledgerRows(other));
    expect(check.breaches).toMatchObject([{ entry_id: 2, why: "rewritten" }]);
    expect(() => datevBuchungsstapel(other, "2026-10", T("2026-12-01"))).toThrow(PeriodLockBreach);
  });

  it("REFUSES a row that only borrows the closing entry's key: another day, or lines outside profit and loss", () => {
    const db = ledger();
    // close-year:2026 on 31 Oct: not the year's closing day.
    const wrongDay = writeBackdated(db, "2026-10-30T09:00:00.000Z", { source_key: "close-year:2026" });
    expect(periodLockCheck(db, ledgerRows(db)).breaches).toMatchObject([{ entry_id: wrongDay, why: "after_lock" }]);
    const db2 = openDb(":memory:");
    postEntry(db2, { date: "2026-12-10", description: "Consulting", created_by: "test", source_key: "cost:1", lines: [
      { account: "6900", debit: 10_000, currency: "EUR" }, { account: "1200", credit: 10_000, currency: "EUR" }] }, T("2026-12-10"));
    closeMonth(db2, "2026-12", "cfo", T("2027-01-03"));
    // close-year:2026 on 31 Dec, but moving the bank and payables: not a closing entry.
    const bankMove = writeBackdated(db2, "2026-12-31T09:00:00.000Z", { source_key: "close-year:2026", posting_date: "2026-12-31" });
    expect(periodLockCheck(db2, ledgerRows(db2)).breaches).toMatchObject([{ entry_id: bankMove, why: "after_lock" }]);
    // A key with something after the year (close-year:2026x) is not the closing entry either.
    const db3 = ledger();
    const suffixed = writeBackdated(db3, "2026-10-30T09:00:00.000Z", { source_key: "close-year:2026-x", posting_date: "2026-10-31", lines: [{ account: "6900", debit_cents: 100, credit_cents: 0 }, { account: "3100", debit_cents: 0, credit_cents: 100 }] });
    expect(periodLockCheck(db3, ledgerRows(db3)).breaches).toMatchObject([{ entry_id: suffixed }]);
  });

  it("REFUSES to write a closed month fixed while the ledger's chain does not verify", () => {
    const db = ledger();
    // A row in November (open, so no lock breach) whose hash is not its own: the chain breaks after October's close.
    const last = db.prepare("SELECT entry_id, entry_hash FROM ledger_entries ORDER BY entry_id DESC LIMIT 1").get() as { entry_id: number; entry_hash: string };
    db.prepare(`INSERT INTO ledger_entries (entry_id, posting_date, doc_date, description, source_key, doc_ref, doc_sha256, created_by, reverses, created_at, prev_hash, entry_hash)
      VALUES (?, '2026-11-30', '2026-11-30', 'x', 'x:1', NULL, NULL, 'someone', NULL, ?, ?, ?)`).run(last.entry_id + 1, T("2026-11-30").toISOString(), last.entry_hash, "e".repeat(64));
    const line = db.prepare("INSERT INTO ledger_lines (entry_id, line_no, account, debit_cents, credit_cents, currency) VALUES (?, ?, ?, ?, ?, 'EUR')");
    line.run(last.entry_id + 1, 1, "2100", 1, 0); line.run(last.entry_id + 1, 2, "1200", 0, 1);
    expect(periodLockCheck(db, ledgerRows(db)).ok).toBe(true);
    expect(() => datevBuchungsstapel(db, "2026-10", T("2026-12-01"))).toThrow(/not exported as fixed: the ledger's chain does not verify at entry 3/);
    // The open month is not written fixed in any case, and still goes out with its warning.
    expect(header(datevBuchungsstapel(db, "2026-11", T("2026-12-01")).csv)[20]).toBe("0");
  });

  it("keeps the last entry with each lock, and a clean close then later entries in open months stay clean", () => {
    const db = ledger();
    postEntry(db, { date: "2026-10-30", description: "Late fee", created_by: "test", source_key: "fee:late", lines: [
      { account: "6800", debit: 150, currency: "EUR" }, { account: "1200", credit: 150, currency: "EUR" }] }, T("2026-11-21"));
    expect(periodLockCheck(db, ledgerRows(db)).ok).toBe(true);
    // An empty ledger's lock keeps entry 0, and anything posted into that month later is a breach.
    const empty = openDb(":memory:");
    expect(lockMonth(empty, "2026-09", "cfo", T("2026-10-02"))).toBe(true);
    expect(empty.prepare("SELECT last_entry_id FROM ledger_locks").get()).toEqual({ last_entry_id: 0 });
    const id = writeBackdated(empty, "2026-09-01T00:00:00.000Z", { posting_date: "2026-09-15" });
    expect(periodLockCheck(empty, ledgerRows(empty)).breaches).toMatchObject([{ entry_id: id, why: "after_lock" }]);
  });

  it("answers 409 for a breached month's pack, and the vault files neither its report nor its pack", async () => {
    const db = ledger();
    writeBackdated(db, "2026-10-30T09:00:00.000Z");
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lock-p-"));
    const reader: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
    const server = payablesApp(db, { inbox: { dir, reader, now: () => T("2026-12-01") }, rail: null, payeeNames: null, notify: () => {} }).listen(0, "127.0.0.1");
    try {
      await new Promise<void>((r) => server.once("listening", () => r()));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const r = await fetch(`${base}/api/payables/reports/2026-10/pack.pdf`);
      expect(r.status).toBe(409);
      expect(String(((await r.json()) as { error: string }).error)).toMatch(/written into a closed month after it closed/);
      // November's pack carries balances run through October's breach: refused too. September's, before it, is not.
      expect((await fetch(`${base}/api/payables/reports/2026-11/pack.pdf`)).status).toBe(409);
      const ok = await fetch(`${base}/api/payables/reports/2026-09/pack.pdf`);
      expect(ok.status).toBe(200);
      const out = await syncVault(db, new LocalSink(join(dir, "vault")), { company: "Northwind Outdoor", now: T("2026-12-01"), today: "2026-12-01" });
      expect(out.refused.map((x) => x.key)).toEqual(expect.arrayContaining(["month:2026-10", "pack:2026-10", "export:2026-10"]));
      expect(out.added.filter((a) => ["month", "pack", "export"].includes(a.kind))).toEqual([]);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("REFUSES a later closed month's pack and report while an earlier closed month holds a breach (running balances)", async () => {
    const db = ledger();
    closeMonth(db, "2026-11", "cfo", T("2026-12-02"));
    writeBackdated(db, "2026-10-30T09:00:00.000Z");
    expect(() => assertMonthLocks(db, "2026-11")).toThrow(PeriodLockBreach);
    expect(() => assertMonthLocks(db, "2026-09")).not.toThrow();
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lock-r-"));
    try {
      const out = await syncVault(db, new LocalSink(join(dir, "vault")), { company: "Northwind Outdoor", now: T("2026-12-03"), today: "2026-12-03" });
      expect(out.refused.map((x) => x.key)).toEqual(expect.arrayContaining(["month:2026-11", "pack:2026-11", "month:2026-10", "pack:2026-10"]));
      expect(out.added.filter((a) => ["month", "pack"].includes(a.kind))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not breach a lock that kept its last entry when the clock stepped back before the close", () => {
    const db = openDb(":memory:");
    // The second October entry is written with a clock 5 minutes behind the first (an NTP step), both before the close.
    postEntry(db, { date: "2026-10-20", description: "Payment A", created_by: "test", source_key: "pay:A", lines: [
      { account: "2100", debit: 100, currency: "EUR" }, { account: "1200", credit: 100, currency: "EUR" }] }, new Date("2026-10-20T12:05:00Z"));
    postEntry(db, { date: "2026-10-21", description: "Payment B", created_by: "test", source_key: "pay:B", lines: [
      { account: "2100", debit: 200, currency: "EUR" }, { account: "1200", credit: 200, currency: "EUR" }] }, new Date("2026-10-20T12:00:00Z"));
    // And a lock whose own time is a moment before the last entry's (made beside it on another clock).
    closeMonth(db, "2026-10", "cfo", new Date("2026-10-20T11:59:00Z"));
    expect(periodLockCheck(db, ledgerRows(db))).toEqual({ closed_through: "2026-10", ok: true, breaches: [] });
    expect(header(datevBuchungsstapel(db, "2026-10", T("2026-12-01")).csv)[20]).toBe("1");
  });

  it("closes a year through lockMonth's own transaction inside closeYear's (a savepoint), each month keeping the closing entry as its last", () => {
    const db = openDb(":memory:");
    postEntry(db, { date: "2026-06-10", description: "Consulting", created_by: "test", source_key: "cost:1", lines: [
      { account: "6900", debit: 10_000, currency: "EUR" }, { account: "1200", credit: 10_000, currency: "EUR" }] }, T("2026-06-10"));
    const y = closeYear(db, 2026, "cfo", T("2027-01-20"));
    const locks = db.prepare("SELECT month, kind, last_entry_id FROM ledger_locks ORDER BY month").all() as { month: string; kind: string; last_entry_id: number }[];
    expect(locks).toHaveLength(12);
    expect(new Set(locks.map((l) => `${l.kind}:${l.last_entry_id}`))).toEqual(new Set([`year:${y.entry_id}`]));
    expect(periodLockCheck(db, ledgerRows(db)).ok).toBe(true);
    // A second close is refused and adds no lock.
    expect(() => closeYear(db, 2026, "cfo", T("2027-01-21"))).toThrow(/already closed/);
    expect((db.prepare("SELECT COUNT(*) AS n FROM ledger_locks").get() as { n: number }).n).toBe(12);
  });
});
