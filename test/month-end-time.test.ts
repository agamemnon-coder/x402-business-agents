// What the month's end costs at every sync, and on its page (1 January 2027; src/accounting/monthEndPosts.ts creditsByBill). It was found by the
// third reader: each credit note was set beside every bill, by the supplier's name, so 4,000 bills took 39 seconds where 0.7 was enough. The page also set every bill beside every other (src/agents/controllerCore.ts).
// Measured in processor time, against the same ledger with the credit notes as plain bills: a busy machine slows both.
import { beforeAll, describe, expect, it } from "vitest";
import { creditsByBill } from "../src/accounting/monthEndPosts.js";
import { monthEnd, pressMonthEnd } from "../src/accounting/monthEnd.js";
import { apInvoices } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { syncLedger } from "../src/ledger/feed.js";

const D = new Date("2027-01-06T09:00:00Z"), N = 2_000;
/** 2,000 bills of 200 suppliers, one in twenty a credit note for the bill before it; or that one a plain bill too. */
function ledger(credits: boolean): DB {
  const db = openDb(":memory:"), doc = db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, text_chars, received_at) VALUES (?, 'a.pdf', 'application/pdf', 9, 'm', 'upload', 200, ?)");
  const ins = db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, credits_no, credit_accepted_at, received_at, updated_at)
    VALUES (?, ?, ?, 'rules', ?, ?, ?, '', 'EUR', '100.00', '21.00', '121.00', '', '', ?, 'parser', '6900', 'made', '', ?, '[]', ?, ?, ?, ?)`);
  db.transaction(() => {
    for (let i = 0; i < N; i++) {
      const sha = String(i).padStart(64, "d"), day = new Date(Date.parse("2025-10-01") + (i % 450) * 86_400_000).toISOString().slice(0, 10), at = `${day}T09:00:00.000Z`, note = credits && i % 20 === 19, vendor = `Firma ${(i % 20 === 19 ? i - 1 : i) % 200} B.V.`;
      const reading = { vendor, vat_id: "NL123456782B01", invoice_no: `N-${i}`, issue_date: day, due_date: "", currency: "EUR", subtotal: "100.00", tax: "21.00", total: "121.00", iban: "", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: "" };
      doc.run(sha, at); ins.run(`AP-${String(i).padStart(5, "0")}`, sha, note ? "credit_note" : "invoice", vendor, `N-${i}`, day, JSON.stringify(reading), note ? "needs_review" : "ready", note ? (i % 40 === 39 ? `N ${i - 1}` : `N-${i - 1}`) : null, note ? at : null, at, at);
    }
  })();
  syncLedger(db, D); return db;
}
/** Processor time in ms, the best of three. */
const spent = (f: () => unknown): number => Math.min(...[0, 1, 2].map(() => { const t = process.cpuUsage(); f(); const u = process.cpuUsage(t); return (u.user + u.system) / 1000; }));
let plain: DB, noted: DB;
beforeAll(() => { plain = ledger(false); noted = ledger(true); }, 120_000);

describe("2,000 bills, 100 of them credit notes", () => {
  it("each is matched to its own bill, also where its number is written otherwise", () => { const c = creditsByBill(apInvoices(noted)); expect([c.of.size, c.unclear.length, c.of.get("AP-00018")!.map((x) => x.id), c.of.get("AP-00038")!.map((x) => x.id)]).toEqual([N / 20, 0, ["AP-00019"], ["AP-00039"]]); });
  it("a sync takes at most half as long again as without one", () => { expect(spent(() => syncLedger(noted, D))).toBeLessThan(spent(() => syncLedger(plain, D)) * 1.5 + 30); }, 120_000);
  it("the page too, and it takes no more than five syncs; and a sync where VAT was paid back", () => {
    expect(spent(() => monthEnd(noted, "2026-12", []))).toBeLessThan(spent(() => syncLedger(noted, D)) * 5 + 50);
    expect(spent(() => monthEnd(noted, "2026-12", []))).toBeLessThan(spent(() => monthEnd(plain, "2026-12", [])) * 1.5 + 30);
    for (const db of [plain, noted]) { const l = monthEnd(db, "2026-12", []).lines.find((x) => x.kind === "vat_back")!; pressMonthEnd(db, { month: "2026-12", id: l.id, about: l.about, answer: "book", by: "u", actor: "human" }, [], D); syncLedger(db, D); }
    expect(spent(() => syncLedger(noted, D))).toBeLessThan(spent(() => syncLedger(plain, D)) * 1.5 + 30);
  }, 240_000);
});
