// A payment belongs to the invoice it was signed for (24 Dec 2026; src/ap/bill.ts byLedgerNo), whatever else came in under
// the same number: the blocked copy or a reminder never takes its place in the ERP's sync, in the transactions register
// or in the company's cloud copy. And the checks against the bank compare the currency, read from the ledger's own rows.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { plannedRecords } from "../src/accounting/t0Records.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { byLedgerNo } from "../src/ap/bill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice, setStatus, type ApInvoiceRow } from "../src/ap/store.js";
import { batchesFor } from "../src/cloudsync/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { ledgerItems } from "../src/erp/source.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { ledgerMovementsFromDb } from "../src/finance/awxFinancialTx.js";
import { compareTransfers, type PayoutRow, transferRows } from "../src/finance/reconcileTransfers.js";
import { transactionRegister } from "../src/money/register.js";
import { openPayouts } from "../src/payouts/reconcileOpen.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
let dir: string, db: DB, awx: FakeAirwallex, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paid-join-"));
  db = permitTypedApprovals(openDb(":memory:"));
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const file = async (text: string, name: string): Promise<string> => ((await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: name, source: "upload" })) as { invoice?: { id: string } }).invoice!.id;
async function pay(id: string) {
  const now = new Date(), out = await payApInvoice(db, awx, id, now) as { proposal: { proposal_id: string } }, pid = out.proposal.proposal_id;
  const { terms_sha256 } = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(pid) as { terms_sha256: string };
  decide(db, { proposalId: pid, decision: "APPROVED", typedPrefix: terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  await executeInvoicePayment(db, awx, awx, pid);
  await syncPayments(db, deps);
}

describe("a copy that came after the payment", () => {
  it("does not take the paid invoice out of the ERP's sync, nor its place as the payment's evidence", async () => {
    const paid = await file(EN, "en.pdf");
    await pay(paid);
    expect(apInvoice(db, paid)!.status).toBe("paid");
    const look = () => ({
      erp: ledgerItems(db).filter((i) => i.kind === "invoice").map((i) => (i.object as { documentSha256: string }).documentSha256),
      register: transactionRegister(db).rows.filter((r) => r.id.startsWith("transfer:")).map((r) => r.invoice!.ap_id),
      cloud: batchesFor(db, { documents: [], audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null } }).flatMap((b) => (b.payments ?? []) as { invoice_id: string | null }[]).map((p) => p.invoice_id),
    });
    const before = look();
    expect(before).toEqual({ erp: expect.arrayContaining([apInvoice(db, paid)!.doc_sha256]), register: [paid], cloud: [paid] });
    const copy = await file(`${EN}\nReminder: this invoice is still open.`, "copy.pdf");
    expect([apInvoice(db, copy)!.status, apInvoice(db, copy)!.invoice_no]).toEqual(["blocked", apInvoice(db, paid)!.invoice_no]);
    expect(look()).toEqual(before);
  });

  it("the paid one wins from an earlier one that was rejected; a rejected one stands only when it is alone", () => {
    const row = (id: string, status: string, more: Partial<ApInvoiceRow> = {}) => ({ id, status, invoice_no: "X-1", vendor: "Paperclip BV", doc_kind: "invoice", findings: [], proposal_id: null, ...more }) as unknown as ApInvoiceRow;
    const of = (...r: ApInvoiceRow[]) => byLedgerNo(r).get("X-1 · Paperclip BV")!.id;
    expect(of(row("A", "rejected"), row("B", "paid", { proposal_id: "P-1" }), row("C", "blocked"))).toBe("B");
    expect(of(row("A", "needs_review", { findings: [{ code: "reminder", level: "review", detail: "" }] }), row("B", "ready"))).toBe("B");
    expect(of(row("A", "ready"), row("B", "ready"))).toBe("A");
    expect(of(row("A", "rejected"))).toBe("A");
  });
});

describe("two bills under one number", () => {
  it("each payout stays with the bill its signed terms were filed for, also once that bill was given back and rejected", async () => {
    const first = await file(EN, "en.pdf");
    await pay(first);
    db.prepare("UPDATE transfers SET status = 'CANCELLED'").run();
    // Given back (its proposal is no longer named on the row), then rejected; the same number comes in again and is paid.
    db.prepare("UPDATE ap_invoices SET status = 'needs_review', proposal_id = NULL, paid_at = NULL WHERE id = ?").run(first);
    setStatus(db, first, "rejected", "human", { reason: "a new one was asked" });
    const second = await file(`${EN}\nSent again.`, "again.pdf"), at = new Date(Date.now() + 1000).toISOString();
    expect(apInvoice(db, second)!.invoice_no).toBe(apInvoice(db, first)!.invoice_no);
    db.prepare(`INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at)
      SELECT 'P-9999', kind, terms_json, ?, created_by, 'EXECUTED', expires_at, created_at FROM proposals WHERE terms_sha256 = (SELECT approval_sha256 FROM transfers)`).run("9".repeat(64));
    setStatus(db, second, "waiting_cfo", "treasury", { proposal_id: "P-9999" });
    setStatus(db, second, "paid", "awx-executor", { paid_at: at });
    db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT 'r-second', 't-second', invoice_no, amount, currency, method, fee_estimate, 'PAID', ?, ? FROM transfers").run("9".repeat(64), at);
    const register = Object.fromEntries(transactionRegister(db).rows.filter((r) => r.id.startsWith("transfer:")).map((r) => [r.status, [r.invoice!.ap_id, r.invoice!.document]]));
    expect(register).toEqual({ CANCELLED: [first, `/api/payables/invoices/${first}/document`], PAID: [second, `/api/payables/invoices/${second}/document`] });
    const cloud = batchesFor(db, { documents: [], audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null } }).flatMap((b) => (b.payments ?? []) as { invoice_id: string | null; status: string }[]);
    expect(Object.fromEntries(cloud.map((p) => [p.status, p.invoice_id]))).toEqual({ cancelled: first, paid: second });
    // The ERP and T:0 hold the bill that was paid.
    expect(ledgerItems(db).filter((i) => i.kind === "invoice").map((i) => (i.object as { documentSha256: string }).documentSha256)).toContain(apInvoice(db, second)!.doc_sha256);
    expect(plannedRecords(db).filter((r) => r.request.record_type !== "supplier").map((r) => r.request.external_ref)).toEqual([`purser:bill:${second}`, "purser:payment:r-second"]);
  });

  it("a payout no filing is on record for goes by its number, as before", async () => {
    const id = await file(EN, "en.pdf");
    await pay(id);
    db.prepare("UPDATE transfers SET approval_sha256 = ?").run("7".repeat(64));
    expect(transactionRegister(db).rows.filter((r) => r.id.startsWith("transfer:")).map((r) => r.invoice!.ap_id)).toEqual([id]);
  });
});

describe("the checks against the bank", () => {
  it("a payout booked at the bank in another currency is a difference, though the figure is the same; each side names its own currency", async () => {
    const at = new Date().toISOString(), add = db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, 'USD', 'LOCAL', 'USD 0.00', 'PAID', ?, ?)");
    for (const n of ["N1", "N2", "N3"]) db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES (?, 'US Supplier Inc', '1.00', 'USD', '2026-12-01', '', '', ?, 'PAID')").run(n, "a".repeat(64));
    add.run("r1", "t1", "N1", "1850.00", "a".repeat(64), at);
    add.run("r2", "t2", "N2", "900.00", "a".repeat(64), at);
    add.run("r3", "t3", "N3", "70.00", "a".repeat(64), at);
    const bank: Record<string, { status: string; amountCents: number; currency: string }> = { t1: { status: "PAID", amountCents: 185_000, currency: "USD" }, t2: { status: "PAID", amountCents: 90_000, currency: "EUR" }, t3: { status: "PAID", amountCents: 7_100, currency: "USD" } };
    const check = async (withId: PayoutRow[]) => (await compareTransfers({ transfer: async (id) => bank[id]! }, { withId, open: [] })).differences.map((d) => [d.ref, d.ledger, d.outside]);
    const want = [["t2", "USD 900.00, PAID", "EUR 900.00, PAID"], ["t3", "USD 70.00, PAID", "USD 71.00, PAID"]];
    expect(await check(transferRows(db, "2020-01-01T00:00:00Z").withId)).toEqual(want);
    // The engine's own check in the cloud reads the same column.
    expect(await check(openPayouts(db, new Date(), () => true))).toEqual(want);
  });

  it("a conversion is compared in the currencies of its own quote, both ways round", () => {
    const at = new Date().toISOString();
    for (const [n, pair, buy, sell] of [["1", "EUR/USD", "2000.00", "1850.00"], ["2", "USD/EUR", "1850.00", "2000.00"]] as const) {
      db.prepare("INSERT INTO fx_quotes (quote_id, pair, buy_amount, sell_amount, client_rate, valid_from, valid_to) VALUES (?, ?, ?, ?, '1.0', ?, ?)").run(`q${n}`, pair, buy, sell, at, at);
      db.prepare("INSERT INTO fx_conversions (conversion_id, quote_id, request_id, buy_amount, sell_amount, status, approval_sha256) VALUES (?, ?, ?, ?, ?, 'SETTLED', ?)").run(`c${n}`, `q${n}`, `x${n}`, buy, sell, "a".repeat(64));
    }
    expect(ledgerMovementsFromDb(db).filter((m) => m.kind === "conversion").map((m) => m.kind === "conversion" && [m.sourceId, m.buyCurrency, m.buyCents, m.sellCurrency, m.sellCents])).toEqual([["c1", "USD", 200_000, "EUR", 185_000], ["c2", "EUR", 185_000, "USD", 200_000]]);
  });
});
