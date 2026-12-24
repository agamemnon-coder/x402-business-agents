// The `request_id = ?` and `transfer_id = ?` of each write on the payout rows, one by one (scripts/mutation-guards.ts,
// 24 Dec 2026). A payout closed as "not sent" may be paid again under a new proposal, so a write that closes more rows
// than its own could let another bill, whose answer from the bank was lost, be paid twice. Each ledger here therefore
// holds two other suppliers' payouts beside the one at work: one whose answer was lost (SUBMITTING, no transfer id) and
// one under way. Whatever happens to the payout at work, those two stay to the letter. Fakes only, no network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { AirwallexError } from "../src/airwallex/client.js";
import { HeldBeforeCreate } from "../src/airwallex/routedRail.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeAsOneAirwallexBatch, followAirwallexBatch, lineShapeRefusal } from "../src/executors/airwallexBatch.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { followPayouts } from "../src/payouts/follow.js";
import { decide } from "../src/policy/approvals.js";
import { STOP_KEY } from "../src/policy/emergencyStop.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { supplierWorld } from "./support/supplierWorld.js";

const bill = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
const LOST = "other-lost-answer", GOING = "other-under-way";
const NO_WAIT = { delaysMs: [], sleep: async () => {} };

/** The two other payouts, and another batch, in this ledger. */
function beside(db: DB): void {
  for (const [request, transfer, vendor, status] of [[LOST, null, "Zuiderlicht Print B.V.", "SUBMITTING"], [GOING, "tr_other", "Kade Koeriers B.V.", "PROCESSING"]] as const) {
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES (?, ?, '12.00', 'EUR', '2026-12-31', ?, 'INGBNL2A', ?, 'RECEIVED')").run(`bill-${request}`, vendor, `iban-${request}`, `doc-${request}`);
    db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, '12.00', 'EUR', 'SWIFT', '1.00', ?, 'h', '2026-12-01T10:00:00.000Z')").run(transfer, request, `bill-${request}`, status);
  }
  db.prepare("INSERT INTO awx_batches (batch_id, request_id, awx_batch_id, status, batch_sha256, detail_json, updated_at) VALUES ('P-OTHER', 'other-batch', 'bat_other', 'IN_APPROVAL', 'h', '{}', '2026-12-01T10:00:00.000Z')").run();
}
/** A company with money, and those two beside. */
async function company(): Promise<{ db: DB; awx: FakeAirwallex }> {
  const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  setSetting(db, "treasury", "eur_floor", "1000.00");
  beside(db);
  return { db, awx };
}
const others = (db: DB) => [...db.prepare("SELECT * FROM transfers WHERE request_id IN (?, ?) ORDER BY request_id").all(LOST, GOING), db.prepare("SELECT * FROM awx_batches WHERE batch_id = 'P-OTHER'").get()];

/** One approved invoice payment beside the two others. */
async function invoicePayment() {
  const { db, awx } = await company();
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill);
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  const id = out.proposal.proposal_id, request = (out.terms as { transfer_request_id: string }).transfer_request_id;
  const status = () => (db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(request) as { status: string }).status;
  return { db, awx, id, request, status, before: others(db), pay: (now = () => new Date()) => executeInvoicePayment(db, awx, awx, id, now, NO_WAIT) };
}
/** The same for a supplier added through the inbox, whose payout another executor sends. */
async function supplierPayment(): Promise<Awaited<ReturnType<typeof invoicePayment>>> {
  const w = await supplierWorld();
  dirs.push(w.done);
  const { proposalId: id, terms } = await w.approvedPayment(NL, "nl.pdf"), { db, awx } = w, request = terms.transfer_request_id;
  beside(db);
  const status = () => (db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(request) as { status: string }).status;
  return { db, awx, id, request, status, before: others(db), pay: (now = () => new Date()) => executeSupplierPayment(db, awx, awx, id, now) };
}
const dirs: (() => void)[] = [];
afterEach(() => { for (const done of dirs.splice(0)) done(); });

const refuseWith = (awx: FakeAirwallex, error: () => Error) => { awx.createTransfer = async () => { throw error(); }; awx.createPayoutTransfer = async () => { throw error(); }; };

describe.each([["an invoice payment", invoicePayment], ["a supplier payment", supplierPayment]] as const)("%s: its outcome never touches another payout", (_kind, approved) => {
  it("sent and paid", async () => {
    const w = await approved();
    await w.pay();
    expect(w.awx.transfers).toHaveLength(1);
    expect(others(w.db)).toEqual(w.before);
  });

  it("sent, and waiting for a person at Airwallex", async () => {
    const w = await approved();
    w.awx.approvalWorkflow = true;
    await w.pay();
    expect(w.status()).toBe("IN_APPROVAL");
    expect(others(w.db)).toEqual(w.before);
  });

  it.each([
    ["held at the last moment", () => new HeldBeforeCreate("frozen"), /frozen/],
    ["refused outright by Airwallex", () => new AirwallexError(400, "validation_failed", { code: "validation_failed" }, "/transfers/create"), /validation_failed/],
  ])("%s: its own row alone is closed", async (_name, error, says) => {
    const w = await approved();
    refuseWith(w.awx, error);
    await expect(w.pay()).rejects.toThrow(says);
    expect(w.status()).toBe("CANCELLED");
    expect(others(w.db)).toEqual(w.before);
  });

  it("stopped by the CFO between its row and its send: nothing is sent, its own row alone is closed", async () => {
    const w = await approved();
    const now = () => { if (w.db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(w.request)) setSetting(w.db, "human", STOP_KEY, "on"); return new Date(); };
    await expect(w.pay(now)).rejects.toThrow(/emergency stop/);
    expect(w.awx.transfers).toHaveLength(0);
    expect(w.status()).toBe("CANCELLED");
    expect(others(w.db)).toEqual(w.before);
  });

  const failed = async () => {
    const w = await approved(), r = await w.pay();
    await w.awx.transitionTransfer(r.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
    return w;
  };
  const inAnHour = () => new Date(Date.now() + 3_600_000);
  it("failed and replaced", async () => {
    const w = await failed();
    expect(await replaceFailedPayout(w.db, w.awx, w.awx, w.id, inAnHour)).toMatchObject({ outcome: "replaced" });
    expect(others(w.db)).toEqual(w.before);
  });

  it("failed, and the replacement refused or stopped before it is sent", async () => {
    const w = await failed();
    refuseWith(w.awx, () => new AirwallexError(400, "validation_failed", { code: "validation_failed" }, "/transfers/create"));
    expect(await replaceFailedPayout(w.db, w.awx, null, w.id, inAnHour)).toMatchObject({ outcome: "stopped" });
    expect(others(w.db)).toEqual(w.before);
    const v = await failed(), read = v.awx.balances.bind(v.awx), readAll = v.awx.balancesAll.bind(v.awx), pull = () => { setSetting(v.db, "human", STOP_KEY, "on"); };
    v.awx.balances = async () => { const b = await read(); pull(); return b; };
    v.awx.balancesAll = async () => { const b = await readAll(); pull(); return b; };
    expect(await replaceFailedPayout(v.db, v.awx, null, v.id, inAnHour)).toMatchObject({ outcome: "stopped" });
    expect(others(v.db)).toEqual(v.before);
  });

  it("followed to its end", async () => {
    const w = await failed();
    w.db.prepare("UPDATE transfers SET status = 'PROCESSING' WHERE request_id = ?").run(w.request);
    const get = w.awx.getTransfer.bind(w.awx);
    w.awx.getTransfer = async (id) => { if (id === "tr_other") throw new Error("not read now"); return get(id); };
    await followPayouts(w.db, w.awx);
    expect(["FAILED", "CANCELLED"]).toContain(w.status());
    expect(others(w.db)).toEqual(w.before);
  });
});

describe("one Airwallex batch never touches a payout outside it", () => {
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  const doc = (no: string, net: string, vat: string, total: string) => EN.replace(/BTX-2026-21/g, no).replace("Subtotal EUR 1,554.62", `Subtotal EUR ${net}`).replace("VAT 19% EUR 295.38", `VAT 19% EUR ${vat}`).replace("Total due EUR 1,850.00", `Total due EUR ${total}`);
  async function signed() {
    const { db, awx } = await company(), batches = new FakeBatchTransfers(), dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "awxothers-")), now = new Date();
    dirs.push(() => rmSync(dir, { recursive: true, force: true }));
    const ids: string[] = [];
    for (const t of [doc("BTX-2026-41", "1,100.00", "209.00", "1,309.00"), doc("BTX-2026-42", "1,480.00", "281.20", "1,761.20")]) {
      const out = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: await pdfOf(t), filename: "invoice.pdf", source: "upload" });
      if (out.kind !== "invoice") throw new Error(out.kind);
      ids.push(out.invoice.id);
    }
    const batch = (await payApInvoices(db, awx, ids, now)).batch!;
    decide(db, { proposalId: batch.proposal_id, decision: "APPROVED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
    const run = () => executeAsOneAirwallexBatch(db, { batches, rail: awx }, batch.proposal_id, { env: { AIRWALLEX_BATCH_TRANSFER: "on" } });
    return { db, batches, run, follow: () => followAirwallexBatch(db, batches, batch.proposal_id), before: others(db) };
  }

  it.each(["approve", "reject"] as const)("submitted, then decided at Airwallex: %s", async (how) => {
    const w = await signed(), r = await w.run();
    expect(r).toMatchObject({ outcome: "SUBMITTED" });
    expect(others(w.db)).toEqual(w.before);
    w.batches.decideInWebApp(r.awx_batch_id!, how);
    await w.follow();
    expect(others(w.db)).toEqual(w.before);
  });

  it("refused at the read-back: only its own lines are closed", async () => {
    const w = await signed();
    w.batches.tamper = (items) => { items[1]!.input.amountCents += 1; };
    expect(await w.run()).toMatchObject({ outcome: "REFUSED" });
    expect(others(w.db)).toEqual(w.before);
  });

  it("an item the bank could not book: only that line is closed", async () => {
    const w = await signed(), r = await w.run(), b = w.batches.batches.get(r.awx_batch_id!)!;
    b.items[0]!.status = "BOOKING_FAILED";
    await w.follow();
    expect(w.db.prepare("SELECT status, COUNT(*) AS n FROM transfers WHERE request_id NOT IN (?, ?) GROUP BY status ORDER BY status").all(LOST, GOING)).toEqual([{ status: "CANCELLED", n: 1 }, { status: "IN_APPROVAL", n: 1 }]);
    expect(others(w.db)).toEqual(w.before);
  });

  it("submitted elsewhere with an item nobody signed: only its own lines are marked", async () => {
    const w = await signed(), submit = w.batches.submitBatch.bind(w.batches);
    w.batches.submitBatch = async () => { throw new Error("network: no answer"); };
    await expect(w.run()).rejects.toThrow(/no answer/);
    w.batches.submitBatch = submit;
    const b = [...w.batches.batches.values()][0]!;
    b.items.push({ ...structuredClone(b.items[0]!), id: "bti_x", requestId: "not-signed" });
    b.batch.status = "IN_APPROVAL";
    expect(await w.run()).toMatchObject({ outcome: "NOT_PAID" });
    expect(others(w.db)).toEqual(w.before);
  });

  it("takes no line that is not a plain EUR SWIFT payment from the company's own account", () => {
    const line = (over: Record<string, unknown>) => lineShapeRefusal({ proposal_id: "P-1", kind: "invoice_payment", terms: { currency: "EUR", method: "SWIFT", ...over } });
    expect(line({})).toBeNull();
    expect(line({ currency: "USD" })).toMatch(/not a EUR SWIFT payment/);
    expect(line({ method: "LOCAL" })).toMatch(/not a EUR SWIFT payment/);
    expect(line({ platform_fee: { amount: "1.00" } })).toMatch(/carries a Purser fee/);
    expect(line({ paying_account: { id: "acct_1" } })).toMatch(/connected account/);
    expect(line({ funding_account: { id: "ent_1" } })).toMatch(/legal entity's own account/);
  });
});
