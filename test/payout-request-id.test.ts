// The request id a supplier invoice's payout carries to Airwallex (src/payouts/requestId.ts, 30 Nov). It is derived,
// never drawn at random: from the company's own key in its ledger, the bill (the supplier and the invoice number, as the
// duplicate guard compares them) and the attempt (the bill's closed payouts the ledger knows). So a ledger restored from
// a backup taken before a payment was planned plans that payment again under the same request id, and Airwallex (here
// a stand-in that answers a repeat as the live sandbox did on 20 Nov: 400 duplicate_request_id) adopts or refuses it:
// the invoice is never paid twice.
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout, replacementRequestId } from "../src/executors/replaceFailed.js";
import { gatewayCheck } from "../src/airwallex/gatewayRules.js";
import { decide } from "../src/policy/approvals.js";
import { heldPayoutCents, holdPayout, releasePayout } from "../src/policy/payoutLock.js";
import { accountantExport } from "../src/ledger/accountantExport.js";
import { syncLedger } from "../src/ledger/feed.js";
import { companyKey, payoutRequestId } from "../src/payouts/requestId.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";

const text = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const FAST = { delaysMs: [], sleep: async () => {} };
const UUID5 = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Airwallex as the live sandbox answered a repeated create on 20 Nov (docs/runs/2026-11-20-airwallex-replay.md). */
class LiveLikeAirwallex extends FakeAirwallex {
  refuse = 0;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    const held = this.transfers.find((x) => x.requestId === t.requestId);
    if (held) throw new AirwallexError(400, "duplicate_request_id", { code: "duplicate_request_id", details: { id: held.id } }, "/transfers/create");
    if (this.refuse > 0) { this.refuse--; throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); }
    return super.createTransfer(t);
  }
}

async function company(awx: FakeAirwallex, db: DB = permitTypedApprovals(openDb(":memory:"))) {
  await seedTreasury(db, awx, awx);
  return db;
}
async function plan(db: DB, awx: FakeAirwallex, doc = text) {
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(doc), doc);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return out;
}
const approve = (db: DB, p: Awaited<ReturnType<typeof plan>>) =>
  decide(db, { proposalId: p.proposal.proposal_id, decision: "APPROVED", typedPrefix: p.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
const restore = (backup: Buffer) => permitTypedApprovals(new Database(backup) as unknown as DB);
const events = (db: DB, e: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(e) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

describe("the company's key", () => {
  it("is made once with the ledger, kept when it is opened again, and cannot be changed", () => {
    const file = join(mkdtempSync(join(tmpdir(), "purser-key-")), "ledger.sqlite");
    const first = openDb(file);
    const key = companyKey(first);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    first.close();
    const again = openDb(file);
    expect(companyKey(again)).toBe(key);
    expect(() => again.prepare("UPDATE company_key SET key = ?").run("0".repeat(64))).toThrow(/company_key is fixed/);
    expect(companyKey(again)).toBe(key);
    again.close();
  });

  it("differs between two companies' ledgers", () => {
    expect(companyKey(permitTypedApprovals(openDb(":memory:")))).not.toBe(companyKey(permitTypedApprovals(openDb(":memory:"))));
  });
});

describe("a supplier payout's request id", () => {
  it("is a version-5 UUID that Airwallex's gateway takes as a request_id", async () => {
    const awx = new FakeAirwallex();
    const p = await plan(await company(awx), awx);
    expect(p.terms.transfer_request_id).toMatch(UUID5);
    expect(gatewayCheck({ method: "POST", path: "/transfers/create", body: { request_id: p.terms.transfer_request_id, metadata: { approval_sha256: "a".repeat(64) } } })).toHaveProperty("rule");
  });

  it("is the same when a ledger restored from a backup taken before the plan plans the invoice again", async () => {
    const awx = new FakeAirwallex();
    const db = await company(awx);
    const backup = db.serialize();
    const first = await plan(db, awx);
    const restored = restore(backup);
    expect(restored.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    const again = await plan(restored, awx);
    expect(again.terms.transfer_request_id).toBe(first.terms.transfer_request_id);
  });

  it("is the same however the invoice number and the supplier's name are written, and differs for another invoice or another supplier", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const id = (invoice_no: string, vendor: string) => payoutRequestId(db, { invoice_no, vendor });
    const base = id("SLL-2026-11", "Stockline Data GmbH");
    expect(id("sll/2026/011", "STOCKLINE  data gmbh")).toBe(base);
    expect(id("SLL-2026-11 · Stockline Data GmbH", "Stockline Data GmbH")).toBe(base);
    expect(id("SLL-2026-12", "Stockline Data GmbH")).not.toBe(base);
    expect(id("SLL-2026-11", "Bergtex Textil GmbH")).not.toBe(base);
  });

  it("is the bill's as issued for a negotiated invoice of it: one bill, one request id", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const issued = payoutRequestId(db, { invoice_no: "SLL-2026-11", vendor: "Stockline Data GmbH" });
    expect(payoutRequestId(db, { invoice_no: "SLL-2026-11-0a1b2c3d", vendor: "Stockline Data GmbH", negotiation: { original_invoice_no: "SLL-2026-11" } })).toBe(issued);
  });

  it("differs between two companies planning the same invoice (each ledger's own key)", async () => {
    const awx = new FakeAirwallex();
    const a = await plan(await company(awx), awx);
    const b = await plan(await company(awx), awx);
    expect(a.terms.transfer_request_id).not.toBe(b.terms.transfer_request_id);
  });

  it("moves on after a closed attempt, to the id a replacement of that attempt would carry: a legitimate re-payment goes out", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const first = await plan(db, awx);
    approve(db, first);
    awx.refuse = 1;
    await expect(executeInvoicePayment(db, awx, awx, first.proposal.proposal_id, undefined, FAST)).rejects.toMatchObject({ code: "fee_unknown" });
    expect(db.prepare("SELECT status FROM transfers").get()).toEqual({ status: "CANCELLED" });
    const again = await plan(db, awx);
    expect(again.terms.transfer_request_id).toBe(replacementRequestId(first.terms.transfer_request_id));
    approve(db, again);
    await executeInvoicePayment(db, awx, awx, again.proposal.proposal_id, undefined, FAST);
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);
  });

  it("is refused at the plan when the ledger already holds a payout row under it", async () => {
    const awx = new FakeAirwallex();
    const db = await company(awx);
    const rid = payoutRequestId(db, { invoice_no: "SLL-2026-11", vendor: "Stockline Data GmbH" });
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, status) SELECT 'OTHER-1', 'Someone', '1.00', 'EUR', '2026-12-01', iban_sha256, bic, beneficiary_id, 'x', 'RECEIVED' FROM beneficiaries LIMIT 1").run();
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, 'OTHER-1', '1.00', 'EUR', 'SWIFT', '0.00', 'PAID', 'h', ?)").run(rid, new Date().toISOString());
    const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
    expect(out).toMatchObject({ kind: "escalated", reason: expect.stringContaining(rid) });
  });
});

describe("two plans of one attempt share the request id", () => {
  it("the paid one is the payout's own: the accountant's export names its signed terms, not the rejected plan's", async () => {
    const awx = new FakeAirwallex();
    const db = await company(awx);
    const rejected = await plan(db, awx);
    decide(db, { proposalId: rejected.proposal.proposal_id, decision: "REJECTED", typedPrefix: rejected.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
    const paid = await plan(db, awx);
    expect(paid.terms.transfer_request_id).toBe(rejected.terms.transfer_request_id);
    approve(db, paid);
    const r = await executeInvoicePayment(db, awx, awx, paid.proposal.proposal_id, undefined, FAST);
    syncLedger(db);
    const entries = accountantExport(db, new Date().toISOString().slice(0, 7)).entries.filter((e) => e.payment_id === r.transfer.id);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(e.terms_sha256).toBe(paid.proposal.terms_sha256);
  });

  it("a hold under the shared key is the proposal's that holds it now", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    holdPayout(db, "P-0001", "rid-shared-0001", "EUR", 100);
    releasePayout(db, "rid-shared-0001");
    holdPayout(db, "P-0002", "rid-shared-0001", "EUR", 200);
    expect(db.prepare("SELECT proposal_id, status, cents FROM payout_reservations WHERE key = 'rid-shared-0001'").get()).toEqual({ proposal_id: "P-0002", status: "HELD", cents: 200 });
    expect(heldPayoutCents(db, "EUR", "P-0002")).toBe(0);
  });
});

describe("a ledger restored from a backup taken before the plan", () => {
  it("plans the paid invoice again under the same request id: Airwallex's duplicate answer names the transfer, it is adopted, one transfer", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const backup = db.serialize();
    const first = await plan(db, awx);
    approve(db, first);
    await executeInvoicePayment(db, awx, awx, first.proposal.proposal_id, undefined, FAST);
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);

    const restored = restore(backup);
    const again = await plan(restored, awx);
    expect(again.terms.transfer_request_id).toBe(first.terms.transfer_request_id);
    approve(restored, again);
    await executeInvoicePayment(restored, awx, awx, again.proposal.proposal_id, undefined, FAST);
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);
    expect(events(restored, "transfer.adopted")).toEqual([expect.objectContaining({ request_id: first.terms.transfer_request_id })]);
    expect(events(restored, "transfer.created")).toEqual([]);
  });

  it("that forgot a failed attempt: the later attempt is found before the send, nothing is written or paid twice, and the bill is not planned again", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const backup = db.serialize();
    // Attempt 1: sent, then failed for good by the supplier's bank (CANCELLED with its failure type at Airwallex).
    const first = await plan(db, awx);
    approve(db, first);
    const sent = await executeInvoicePayment(db, awx, null, first.proposal.proposal_id, undefined, FAST);
    await awx.transitionTransfer(sent.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
    // Attempt 2: the legitimate re-payment, Purser's one replacement under the next request id, paid.
    expect(await replaceFailedPayout(db, awx, awx, first.proposal.proposal_id)).toMatchObject({ outcome: "replaced", request_id: replacementRequestId(first.terms.transfer_request_id) });
    expect(awx.transfers.map((t) => t.status)).toEqual(["CANCELLED", "PAID"]);

    // The ledger from before attempt 1 knows neither: it plans attempt 1's request id again.
    const restored = restore(backup);
    const again = await plan(restored, awx);
    expect(again.terms.transfer_request_id).toBe(first.terms.transfer_request_id);
    approve(restored, again);
    // 10 Dec (P07-023): the replacement it does not know is found at Airwallex before the first send, so nothing is
    // written or sent (before, Airwallex's duplicate answer for attempt 1's id stopped it and left the row open).
    await expect(executeInvoicePayment(restored, awx, awx, again.proposal.proposal_id, undefined, FAST)).rejects.toThrow(/^Airwallex already holds a later attempt of this bill \(.*, PAID\): this ledger is behind Airwallex/);
    expect(awx.transfers.map((t) => t.status)).toEqual(["CANCELLED", "PAID"]);
    expect(restored.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
    expect(events(restored, "transfer.ledger_behind")).toEqual([expect.objectContaining({ request_id: first.terms.transfer_request_id, later: replacementRequestId(first.terms.transfer_request_id), status: "PAID" })]);
    // And the invoice is not planned a third time while that payout is open.
    const third = await proposeInvoicePayment(restored, awx, parseInvoiceFallback(text), text);
    expect(third.kind).toBe("escalated");
    // By the planner's guard on transfer.ledger_behind (src/payouts/requestId.ts planRequestId), not by chance.
    expect(third.kind === "escalated" ? third.reason : "").toContain("transfer.ledger_behind");
  });

  // P07-023 (the open risk in src/payouts/requestId.ts): an attempt Airwallex never recorded (refused at create), then a
  // paid one under the next id. The ledger restored from before both plans the first id again, new to Airwallex: before
  // the first send of an id, the executor looks up the ids of the bill's next attempts, finds the paid one, sends nothing.
  it("that forgot an attempt Airwallex never recorded: the later attempt it paid is found before any send, nothing is paid twice", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const backup = db.serialize();
    const first = await plan(db, awx);
    approve(db, first);
    awx.refuse = 1;
    await expect(executeInvoicePayment(db, awx, awx, first.proposal.proposal_id, undefined, FAST)).rejects.toMatchObject({ code: "fee_unknown" });
    const second = await plan(db, awx);
    expect(second.terms.transfer_request_id).toBe(replacementRequestId(first.terms.transfer_request_id));
    approve(db, second);
    await executeInvoicePayment(db, awx, awx, second.proposal.proposal_id, undefined, FAST);
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);

    const restored = restore(backup);
    const replay = await plan(restored, awx);
    expect(replay.terms.transfer_request_id).toBe(first.terms.transfer_request_id);
    approve(restored, replay);
    await expect(executeInvoicePayment(restored, awx, awx, replay.proposal.proposal_id, undefined, FAST)).rejects.toThrow(`Airwallex already holds a later attempt of this bill (${second.terms.transfer_request_id}, PAID): this ledger is behind Airwallex, perhaps restored from a backup; nothing is sent, a person compares the ledger with Airwallex (npm run reconcile)`);
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);
    expect(restored.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
    expect(events(restored, "transfer.ledger_behind")).toEqual([expect.objectContaining({ request_id: first.terms.transfer_request_id, later: second.terms.transfer_request_id })]);
  });

  it("a look-ahead that cannot read Airwallex's list sends nothing (fail closed): no row, no create", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const p = await plan(db, awx);
    approve(db, p);
    awx.findTransferByRequestIdStrict = async () => { throw new Error("Airwallex's transfer list was not filtered by the request_id"); };
    await expect(executeInvoicePayment(db, awx, awx, p.proposal.proposal_id, undefined, FAST)).rejects.toThrow("Airwallex's transfer list was not filtered by the request_id");
    expect(awx.transfers).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  // Review of p1-a: the look-ahead runs before any money step starts, so a retry after it failed is judged afresh
  // (the EUR floor, commitments and holds), never resumed past them as a transfer step already begun.
  it("after a failed look-ahead, a retry with too little EUR is refused and sends nothing", async () => {
    const awx = new LiveLikeAirwallex();
    const db = await company(awx);
    const p = await plan(db, awx);
    approve(db, p);
    const strict = awx.findTransferByRequestIdStrict.bind(awx);
    awx.findTransferByRequestIdStrict = async () => { throw new Error("Airwallex's transfer list was not filtered by the request_id"); };
    await expect(executeInvoicePayment(db, awx, awx, p.proposal.proposal_id, undefined, FAST)).rejects.toThrow(/not filtered/);
    expect(db.prepare("SELECT step, status FROM money_steps WHERE action_id = ?").all(p.proposal.proposal_id)).toEqual([]);
    awx.findTransferByRequestIdStrict = strict;
    awx.bal.EUR.availableCents = 100;
    await expect(executeInvoicePayment(db, awx, awx, p.proposal.proposal_id, undefined, FAST)).rejects.toThrow(/EUR would now drop under its floor/);
    expect(awx.transfers).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });
});
