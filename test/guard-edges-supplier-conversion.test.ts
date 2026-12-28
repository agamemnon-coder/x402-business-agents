// The edges of the conversion inside a supplier payment (src/executors/supplierPayment.ts), 24 Dec 2026: found by breaking
// a guard on purpose and seeing no test fail. A quote pays for one conversion, a conversion is made once whatever is lost
// on the way, and a payout Purser closed is never opened again. Test money, no network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { executePayeeAdd, checkThenProposePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { chaos } from "../src/policy/saga.js";
import type { SupplierPaymentTerms } from "../src/payouts/plan.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { UK } from "./fakes/fxInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned } from "./support/signedApproval.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const ADDRESS = { street: "1 Supplier Street", city: "Supplier City", postcode: "12345" };
const HOW = "called the supplier's accounts team on the number in our signed 2025 purchase contract; they confirmed the account";

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "sp-floors-"));
  db = openDb(":memory:");
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  awx.bal.GBP = { availableCents: 0, pendingCents: 0, reservedCents: 0 };
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => { chaos.at = null; rmSync(dir, { recursive: true, force: true }); });

const approve = (id: string) => { approveSigned(db, id, now); };
async function ingest(text: string, filename: string): Promise<string> {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename, source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
}
async function proposeAndApprove(invoiceId: string): Promise<{ id: string; terms: SupplierPaymentTerms }> {
  const p = await payApInvoice(db, awx, invoiceId, now);
  if (p.kind !== "proposed") throw new Error(p.reason);
  approve(p.proposal.proposal_id);
  return { id: p.proposal.proposal_id, terms: JSON.parse(p.proposal.terms_json) as SupplierPaymentTerms };
}
/** The UK supplier added in three steps, then its invoice's payment proposed and approved: GBP bought from EUR. */
async function approvedUk(text = UK): Promise<{ id: string; terms: SupplierPaymentTerms }> {
  const invoiceId = await ingest(text, "uk.pdf");
  const req = requestPayeeAddForInvoice(db, invoiceId, "treasury", now);
  recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
  const add = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", now);
  approve(add.proposal_id);
  await executePayeeAdd(db, awx, add.proposal_id, { now: () => now, reader: parserOnly }, now);
  const p = await proposeAndApprove(invoiceId);
  if (!p.terms.conversion) throw new Error("the UK invoice is expected to need a conversion from EUR");
  return p;
}

const sells = () => awx.calls.filter((c) => c === "createConversionAny").length;

describe("the conversion of a supplier payment", () => {
  it.each([["used for another conversion", "UPDATE fx_quotes SET used_by_conversion = 'another' WHERE quote_id = ?", /was already used/], ["not on file", "DELETE FROM fx_quotes WHERE quote_id = ?", /unknown quote/]])("a quote %s: nothing is converted or paid", async (_what, sql, why) => {
    const { id, terms } = await approvedUk();
    db.prepare(sql).run(terms.conversion!.quote_id);
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow(why);
    expect(sells()).toBe(0);
    expect(awx.transfers).toHaveLength(0);
  });

  it("the euros are no longer there: refused before anything is converted", async () => {
    const { id } = await approvedUk();
    awx.bal.EUR.availableCents = 0;
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow(/^EUR would now drop under its floor/);
    expect(sells()).toBe(0);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id)).toEqual({ status: "APPROVED" });
  });

  it("made at Airwallex, its answer lost: the next run finds it and converts nothing more", async () => {
    const { id } = await approvedUk();
    const make = awx.createConversionAny.bind(awx);
    awx.createConversionAny = async (a) => { await make(a); throw new AirwallexAmbiguous("/conversions/create", new Error("lost")); };
    const find = awx.findConversionByRequestId.bind(awx);
    awx.findConversionByRequestId = async () => undefined;
    await executeSupplierPayment(db, awx, awx, id).catch(() => {});
    expect(awx.conversions).toHaveLength(1);
    awx.findConversionByRequestId = find;
    await executeSupplierPayment(db, awx, awx, id);
    expect(sells()).toBe(1);
    expect(awx.transfers).toHaveLength(1);
  });

  it("written, and Purser stops before the payout: the next run converts nothing and asks nothing about it", async () => {
    const { id } = await approvedUk();
    const pay = awx.createPayoutTransfer.bind(awx);
    awx.createPayoutTransfer = async () => { throw new Error("stopped here"); };
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow("stopped here");
    awx.createPayoutTransfer = pay;
    await executeSupplierPayment(db, awx, awx, id);
    expect(sells()).toBe(1);
    expect(awx.transfers).toHaveLength(1);
  });

  it("a payout Purser closed as never sent is not opened again: nothing is converted or paid on it", async () => {
    const { id, terms } = await approvedUk();
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, ?, '0.00', 'CANCELLED', 'x', ?)").run(terms.transfer_request_id, terms.invoice_no, terms.amount, terms.currency, terms.method, now.toISOString());
    await expect(executeSupplierPayment(db, awx, awx, id)).rejects.toThrow();
    expect(sells()).toBe(0);
    expect(awx.transfers).toHaveLength(0);
  });
});
