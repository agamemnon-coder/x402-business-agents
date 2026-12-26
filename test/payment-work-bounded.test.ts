// What one payment asks of the ledger does not multiply with the payments before it (P10-032). The checks that a bill is not
// paid already look at every payout on file, and for each they used to read every proposal again: with 2,000 bills that is
// four million reads for one payment. Here the reads are counted (every json_extract of the ledger goes through a counter),
// at 50 and at 2,000 bills, and may grow with the bills and no faster; and each check still finds what it found before.
import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { invoiceAlreadyHandled, otherPayoutForBill } from "../src/agents/euroBill.js";
import { openDb, type DB } from "../src/db/open.js";
import { negotiatedOriginal, negotiatedOriginals } from "../src/lib/invoiceKey.js";
import { closedAttempts } from "../src/payouts/requestId.js";
import { moneySli } from "../src/ops/moneySli.js";

const AT = "2026-11-01T09:00:00.000Z", NOW = new Date("2026-11-10T09:00:00Z");
const put = (db: DB) => ({
  invoice: (no: string, vendor = "Bergtex Textil GmbH", account = "a".repeat(64)) => db.prepare("INSERT INTO invoices (invoice_no, vendor, iban_sha256, bic, amount, currency, due_date, doc_sha256, status) VALUES (?, ?, ?, '', '10.00', 'EUR', '2026-12-31', ?, 'PAID')").run(no, vendor, account, "0".repeat(64)),
  proposal: (id: string, no: string, o: { original?: string; status?: string } = {}) => db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, 'supplier_payment', ?, ?, 'treasury', ?, ?, ?)")
    .run(id, JSON.stringify({ kind: "supplier_payment", invoice_no: no, vendor: "Bergtex Textil GmbH", transfer_request_id: `r-${no}`, ...(o.original ? { negotiation: { original_invoice_no: o.original } } : {}) }), `h-${id}`, o.status ?? "EXECUTED", AT, AT),
  transfer: (no: string, status = "PAID") => db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, '10.00', 'EUR', 'SEPA', '0.00', ?, 'x', ?)").run(`t-${no}`, `r-${no}`, no, status, AT),
});

/** A ledger with this many paid bills, every tenth paid as a negotiation agreed it, and a counter of what is read of the terms. */
function books(bills: number): { db: DB; reads: (f: () => unknown) => number } {
  const db = openDb(":memory:"), p = put(db);
  let n = 0;
  db.transaction(() => {
    for (let i = 0; i < bills; i++) { const no = i % 10 ? `INV-${i}` : `INV-${i}-0a1b2c3d`; p.invoice(no); p.transfer(no, i % 25 === 7 ? "CANCELLED" : "PAID"); }
    for (let i = 0; i < bills; i++) p.proposal(`P-${i}`, i % 10 ? `INV-${i}` : `INV-${i}-0a1b2c3d`, i % 10 ? {} : { original: `INV-${i}` });
  })();
  // SQLite's own function, counted: the same answer for the paths the ledger's checks ask.
  (db as unknown as Database.Database).function("json_extract", { deterministic: true, varargs: true }, (json: unknown, path: unknown) => {
    n++;
    if (json === null) return null;
    let v: unknown = JSON.parse(String(json));
    for (const k of String(path).slice(2).split(".")) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
    return v === undefined || v === null ? null : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? Number(v) : (v as string | number);
  });
  return { db, reads: (f) => { n = 0; f(); return n; } };
}

describe("what one payment reads of the ledger", () => {
  const few = books(50), many = books(2_000);
  const asks: [string, (db: DB) => unknown][] = [
    ["is this bill paid or waiting already", (db) => invoiceAlreadyHandled(db, "INV-NEW", NOW, undefined, { vendor: "Another B.V.", accountSha256: "b".repeat(64) })],
    ["does another payout of this bill stand", (db) => otherPayoutForBill(db, { transfer_request_id: "r-new", invoice_no: "INV-NEW", vendor: "Another B.V." }, "y")],
    ["which attempt is this", (db) => closedAttempts(db, { invoice_no: "INV-NEW", vendor: "Bergtex Textil GmbH" } as never)],
    ["the payout's row is written", (db) => { put(db).invoice("INV-NEW"); put(db).transfer("INV-NEW", "SUBMITTING"); }],
    ["was any bill paid twice this month", (db) => moneySli(db, NOW)],
  ];
  it.each(asks)("%s: the reads grow with the bills, never with the bills times the bills", (_what, ask) => {
    const a = few.reads(() => ask(few.db)), b = many.reads(() => ask(many.db));
    // Forty times the bills: forty times the reads and a little. It was a thousand times and more.
    expect(b, `${a} reads at 50 bills, ${b} at 2,000`).toBeLessThanOrEqual(12 * 2_000);
    if (a) expect(b / a).toBeLessThan(60);
  });

  it("what is asked by one invoice, one payment or one entry is found by an index, not by reading all of them", () => {
    const plan = (sql: string, ...v: unknown[]) => (few.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...v) as { detail: string }[]).map((r) => r.detail).join("; ");
    expect(plan("SELECT 1 FROM audit_log WHERE subject = ? AND event = 'ap.status'", "x")).toMatch(/SEARCH audit_log USING .*audit_subject/);
    expect(plan("SELECT e.entry_id FROM ledger_entries e WHERE e.created_by = ? AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id)", "x")).toMatch(/SEARCH r USING .*ledger_entries_reverses/);
    expect(plan("SELECT t.status FROM proposals p JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') OR t.replaces_request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?", "x")).toMatch(/MULTI-INDEX OR/);
  });
});

describe("and each check finds what it found before", () => {
  it("the list read once says of every number what the single look-up says", () => {
    const { db } = books(60), p = put(db);
    // Two proposals of one number: the first speaks, in both.
    p.proposal("P-a", "INV-7-ffffffff", { original: "INV-7" }); p.proposal("P-b", "INV-7-ffffffff", { original: "INV-8" });
    const all = negotiatedOriginals(db);
    for (const no of ["INV-7-ffffffff", "INV-0-0a1b2c3d", "INV-10-0a1b2c3d", "INV-1", "nothing"]) expect(all(no), no).toBe(negotiatedOriginal(db, no));
    expect(all("INV-7-ffffffff")).toBe("INV-7");
  });

  it("refused: a second live payout for a bill, as issued or as agreed, in either order; not refused: another supplier's same number, and one that was closed", () => {
    const fresh = () => { const db = openDb(":memory:"), p = put(db); return { db, p }; };
    const refused = (f: () => unknown) => expect(f).toThrow(/one live payout per bill|UNIQUE/);
    {
      const { p } = fresh(); p.invoice("INV-1"); p.invoice("INV-1-0a1b2c3d"); p.proposal("P-1", "INV-1-0a1b2c3d", { original: "INV-1" });
      p.transfer("INV-1"); refused(() => p.transfer("INV-1-0a1b2c3d", "SUBMITTING"));
    }
    {
      const { p } = fresh(); p.invoice("INV-1"); p.invoice("INV-1-0a1b2c3d"); p.proposal("P-1", "INV-1-0a1b2c3d", { original: "INV-1" });
      p.transfer("INV-1-0a1b2c3d"); refused(() => p.transfer("INV-1", "SUBMITTING"));
    }
    {
      // Two agreed invoices of one bill.
      const { p } = fresh(); for (const x of ["INV-1-0a1b2c3d", "INV-1-11112222"]) { p.invoice(x); p.proposal(`P-${x}`, x, { original: "INV-1" }); }
      p.transfer("INV-1-0a1b2c3d"); refused(() => p.transfer("INV-1-11112222", "SUBMITTING"));
    }
    {
      const { p } = fresh(); p.invoice("INV-1"); p.invoice("INV-1-0a1b2c3d", "Zeeland B.V.", "b".repeat(64)); p.proposal("P-1", "INV-1-0a1b2c3d", { original: "INV-1" });
      p.transfer("INV-1"); p.transfer("INV-1-0a1b2c3d", "SUBMITTING");
    }
    {
      const { p } = fresh(); p.invoice("INV-1"); p.invoice("INV-1-0a1b2c3d"); p.proposal("P-1", "INV-1-0a1b2c3d", { original: "INV-1" });
      p.transfer("INV-1", "CANCELLED"); p.transfer("INV-1-0a1b2c3d", "SUBMITTING");
    }
  });

  it("a ledger from before gets the new rule when it is opened, and keeps its rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "bounded-")), file = join(dir, "l.sqlite");
    try {
      let db = openDb(file);
      const sql = () => (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'one_live_transfer_per_bill'").get() as { sql: string }).sql;
      put(db).invoice("INV-1"); put(db).transfer("INV-1");
      const now = sql(), from = now.indexOf("  AND t.invoice_no IN (SELECT"), to = now.indexOf("  AND COALESCE((SELECT", from);
      expect(to).toBeGreaterThan(from);
      db.exec("DROP TRIGGER one_live_transfer_per_bill"); db.exec(now.slice(0, from) + now.slice(to));
      expect(sql()).not.toContain("t.invoice_no IN");
      db.close();
      db = openDb(file);
      expect(sql()).toBe(now);
      expect((db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n).toBe(1);
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
