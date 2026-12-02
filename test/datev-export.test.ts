// The DATEV export (v1.7.0): the booked supplier payments of one month from the ledger's journal, as a DATEV
// Buchungsstapel (an EXTF file: the header line, the column line, one posting per line). On a demo ledger of the demo
// company's November: two supplier invoices accrued and paid in November (one with a bank fee in the same entry), one
// paid in December, one paid in USD, and a payment reversed. Breaks if a payment outside the month, an accrual (no money
// moved) or a non-EUR line is exported as a EUR posting, if a reversal is dropped, if an amount loses a cent, or if the
// file is not the same bytes for the same ledger and clock.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { postEntry, reverseEntry } from "../src/ledger/core.js";
import { purchaseInvoice, settleOpenItem } from "../src/ledger/documents.js";
import { datevBuchungsstapel, datevBytes, DATEV_COLUMNS } from "../src/ledger/datev.js";

const MADE = new Date("2026-12-01T08:00:00Z");
const NOW = new Date("2026-11-30T12:00:00Z");

/** The demo company's November in the ledger (made-up data, test money). */
function demoLedger(): DB {
  const db = openDb(":memory:");
  const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());
  set("datev.consultant_number", "1001");
  set("datev.client_number", "42");
  purchaseInvoice(db, { supplier: "Bergtex Textil GmbH", doc_ref: "BTX-2026-11", date: "2026-11-03", due_date: "2026-11-17", currency: "EUR", created_by: "test", lines: [{ account: "6200", net_cents: 185_000, vat_code: "P0" }] }, NOW);
  purchaseInvoice(db, { supplier: "Stockline Data GmbH", doc_ref: "SLL-1121", date: "2026-11-04", due_date: "2026-11-30", currency: "EUR", created_by: "test", lines: [{ account: "6350", net_cents: 40_000, vat_code: "P21" }] }, NOW);
  purchaseInvoice(db, { supplier: "Fjällräven Händler AB", doc_ref: "FH-77", date: "2026-11-20", due_date: "2026-12-20", currency: "EUR", created_by: "test", lines: [{ account: "6900", net_cents: 10_000, vat_code: "PRC_EU" }] }, NOW);
  purchaseInvoice(db, { supplier: "Pacific Goods Inc.", doc_ref: "PG-9", date: "2026-11-10", due_date: "2026-11-25", currency: "USD", created_by: "test", lines: [{ account: "6900", net_cents: 30_000, vat_code: "P0" }] }, NOW);
  // Paid in November: Bergtex in full by SEPA with the bank's fee in the same entry; Stockline in full.
  postEntry(db, { date: "2026-11-16", description: "Payment of BTX-2026-11 to Bergtex Textil GmbH", created_by: "test", source_key: "transfer|req-btx|", doc_ref: "BTX-2026-11", lines: [
    { account: "2100", debit: 185_000, currency: "EUR", party: "Bergtex Textil GmbH", doc_ref: "BTX-2026-11" },
    { account: "6800", debit: 269, currency: "EUR", memo: "SEPA fee" },
    { account: "1200", credit: 185_269, currency: "EUR", doc_ref: "BTX-2026-11" },
  ] }, NOW);
  settleOpenItem(db, { kind: "pay", party: "Stockline Data GmbH", doc_ref: "SLL-1121", amount_cents: 48_400, currency: "EUR", bank: "1200", date: "2026-11-28", created_by: "test", source_key: "pay:SLL-1121" }, NOW);
  // Paid in USD: not a EUR posting; listed as skipped.
  settleOpenItem(db, { kind: "pay", party: "Pacific Goods Inc.", doc_ref: "PG-9", amount_cents: 30_000, currency: "USD", bank: "1201", date: "2026-11-25", created_by: "test", source_key: "pay:PG-9" }, NOW);
  // Paid in December: another period.
  settleOpenItem(db, { kind: "pay", party: "Fjällräven Händler AB", doc_ref: "FH-77", amount_cents: 10_000, currency: "EUR", bank: "1200", date: "2026-12-02", created_by: "test", source_key: "pay:FH-77" }, new Date("2026-12-02T09:00:00Z"));
  // A payment booked twice by mistake, then reversed: both are in the month.
  purchaseInvoice(db, { supplier: "Stockline Data GmbH", doc_ref: "SLL-1122", date: "2026-11-05", due_date: "2026-11-30", currency: "EUR", created_by: "test", lines: [{ account: "6350", net_cents: 10_000, vat_code: "P0" }] }, NOW);
  const wrong = settleOpenItem(db, { kind: "pay", party: "Stockline Data GmbH", doc_ref: "SLL-1122", amount_cents: 10_000, currency: "EUR", bank: "1200", date: "2026-11-29", created_by: "test", source_key: "pay:SLL-1122" }, NOW);
  reverseEntry(db, wrong.entry_id, "booked on the wrong day", "test", NOW);
  return db;
}

const lines = (csv: string) => csv.split("\r\n").filter((l) => l !== "");

describe("the DATEV Buchungsstapel of a month's booked payments", () => {
  it("starts with the EXTF header (format 700, category 21, Buchungsstapel) for the month, the adviser's and client's numbers", () => {
    const x = datevBuchungsstapel(demoLedger(), "2026-11", MADE);
    const [header, columns] = lines(x.csv);
    const h = header!.split(";");
    expect(h.slice(0, 5)).toEqual(['"EXTF"', "700", "21", '"Buchungsstapel"', "13"]);
    expect(h[5]).toBe("20261201080000000");
    expect(h.slice(10, 16)).toEqual(["1001", "42", "20260101", "4", "20261101", "20261130"]);
    expect(h[21]).toBe('"EUR"');
    expect(columns).toBe(DATEV_COLUMNS.map((c) => `"${c}"`).join(";"));
  });

  it("holds one posting per amount of each payment entry in the month, in EUR with a decimal comma, against the bank", () => {
    const x = datevBuchungsstapel(demoLedger(), "2026-11", MADE);
    const rows = lines(x.csv).slice(2).map((l) => l.split(";"));
    // Umsatz; S/H; WKZ; Kurs; Basis-Umsatz; WKZ Basis; Konto; Gegenkonto; BU; Belegdatum (TTMM); Belegfeld 1; Belegfeld 2; Skonto; Buchungstext
    expect(rows.map((r) => [r[0], r[1], r[2], r[6], r[7], r[9], r[10]])).toEqual([
      ["1850,00", "S", '"EUR"', "2100", "1200", "1611", '"BTX-2026-11"'],
      ["2,69", "S", '"EUR"', "6800", "1200", "1611", '"BTX-2026-11"'],
      ["484,00", "S", '"EUR"', "2100", "1200", "2811", '"SLL-1121"'],
      ["100,00", "S", '"EUR"', "2100", "1200", "2911", '"SLL-1122"'],
      // The reversal: the same posting the other way (H), on the day it was booked.
      ["100,00", "H", '"EUR"', "2100", "1200", "3011", '"SLL-1122"'],
    ]);
    expect(x.postings).toBe(5);
    expect(x.total_cents).toBe(185_000 + 269 + 48_400 + 10_000 - 10_000);
    expect(rows[0]![13]).toBe('"Payment of BTX-2026-11 to Bergtex Textil GmbH"');
  });

  it("leaves out accruals, other months, and says which payment entries it could not export (not EUR)", () => {
    const x = datevBuchungsstapel(demoLedger(), "2026-11", MADE);
    expect(x.csv).not.toContain("FH-77"); // paid in December
    expect(x.csv).not.toContain('"6200"'); // an accrual moved no money
    expect(x.skipped).toEqual([expect.objectContaining({ reason: expect.stringMatching(/USD/), doc_ref: "PG-9" })]);
    const dec = datevBuchungsstapel(demoLedger(), "2026-12", MADE);
    expect(lines(dec.csv).slice(2)).toHaveLength(1);
    expect(dec.csv).toContain('"FH-77"');
  });

  it("is the same bytes for the same ledger and clock, encoded as Windows-1252 text (umlauts kept)", () => {
    const a = datevBuchungsstapel(demoLedger(), "2026-11", MADE);
    const b = datevBuchungsstapel(demoLedger(), "2026-11", MADE);
    expect(a.csv).toBe(b.csv);
    const bytes = datevBytes("Fjällräven ✓");
    expect(bytes.toString("latin1")).toBe("Fjällräven ?");
  });

  it("refuses a month that is not one, and says when the adviser's numbers are not set", () => {
    expect(() => datevBuchungsstapel(demoLedger(), "2026-13", MADE)).toThrow(/not a month/);
    const db = demoLedger();
    db.prepare("DELETE FROM settings WHERE key LIKE 'datev.%'").run();
    const x = datevBuchungsstapel(db, "2026-11", MADE);
    expect(x.warnings.join(" ")).toMatch(/datev.consultant_number/);
  });
});
