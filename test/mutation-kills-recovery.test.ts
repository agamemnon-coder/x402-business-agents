// Mutation testing, 29 November (docs/evidence/mutation-testing.md, group recovery): the gaps the mutants of payout
// recovery showed. The CFO's close of a SUBMITTING row with no transfer (src/finance/closeUnsent.ts): its refusals for a
// request_id two proposals carry, an APPROVED or EXECUTED proposal and a proposal not yet expired were not all pinned, nor
// its quiet-minutes boundary, the latest of row and audit as the start of the quiet, or what the close writes. The
// follow-up of sent payouts (src/payouts/follow.ts): what is read again (under way, PAID with its fee due, a webhook's
// request), what is written when Airwallex answers, the return after PAID, voiding or refunding Purser's fee, a read that
// fails, and the hand-over to the replacement hook. Breaks if a stuck row is closed while its payment may still run,
// before it is quiet, or without its audit; or if a paid payout is read on every run, a recheck is not marked done, a
// payout that came back is not recorded or its fee not voided or refunded (or refunded twice), a fee is taken twice or
// left due, a failed read is not recorded, or a payout that did not fail is handed to the replacement. Test money only.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, PayoutRail, Transfer } from "../src/airwallex/port.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { CLOSE_UNSENT_MIN_AGE_MINUTES, closeUnsent } from "../src/finance/closeUnsent.js";
import { followPayouts, RECHECK_EVENT, recheckDue, RETURNED_EVENT } from "../src/payouts/follow.js";
import { RATIONALE_EVENT } from "../src/payouts/rationale.js";
import { decide } from "../src/policy/approvals.js";
import { chaos } from "../src/policy/saga.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { setSetting } from "../src/world/settings.js";
import { NL } from "./fakes/apInvoices.js";
import { US } from "./fakes/fxInvoices.js";
import { bind, BINDING_ENV } from "./support/platformBinding.js";
import { supplierWorld, type SupplierWorld } from "./support/supplierWorld.js";

const minutes = (n: number) => n * 60_000;
const events = (db: DB, event: string, subject?: string) =>
  (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[])
    .filter((r) => subject === undefined || r.subject === subject)
    .map((r) => ({ actor: r.actor, subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown> }));

// ---- closeUnsent ---------------------------------------------------------------------------------------------------

const text = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");

/** The sandbox answering fee_unknown to the next `refuse` creates (agent run 1, 2 November). */
class FeeUnknownAirwallex extends FakeAirwallex {
  refuse = 0;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    if (this.refuse > 0) {
      this.refuse--;
      throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown", message: "There is a problem with your transfer fee configuration." }, "/transfers/create", { traceId: "t1" });
    }
    return super.createTransfer(t);
  }
}
const FAST = { delaysMs: [15_000, 30_000, 60_000, 90_000, 120_000], sleep: async () => {} };

/** A crash after the payout row was written, then a resend refused: a SUBMITTING row with no transfer behind it. */
async function stuckRow() {
  const db = permitTypedApprovals(openDb(":memory:"));
  const awx = new FeeUnknownAirwallex();
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const id = out.proposal.proposal_id;
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  chaos.at = (point) => { if (point === "transfer:after-insert") throw new Error("crash"); };
  try {
    await expect(executeInvoicePayment(db, awx, awx, id, undefined, FAST)).rejects.toThrow("crash");
  } finally {
    chaos.at = null;
  }
  awx.refuse = 6;
  await expect(executeInvoicePayment(db, awx, awx, id, undefined, FAST)).rejects.toMatchObject({ code: "fee_unknown" });
  const requestId = out.terms.transfer_request_id;
  const expiry = Date.parse(out.terms.expires_at);
  return { db, id, requestId, expiry, later: new Date(expiry + minutes(CLOSE_UNSENT_MIN_AGE_MINUTES + 1)) };
}
const nothing = async () => undefined;
const rowStatus = (db: DB) => (db.prepare("SELECT status FROM transfers").get() as { status: string }).status;

describe("closeUnsent: when a stuck payout row may be closed", () => {
  it("without a clock handed in it reads the real one: a proposal not yet expired is refused, not a crash", async () => {
    const { db, requestId, id } = await stuckRow();
    expect(await closeUnsent(db, requestId, nothing)).toEqual({ closed: false, reason: expect.stringMatching(new RegExp(`^${id} is \\w+ and may still be run again until`)) });
    expect(rowStatus(db)).toBe("SUBMITTING");
  });

  it("refuses a request_id two proposals carry, saying how many, and changes nothing", async () => {
    const { db, id, requestId, later } = await stuckRow();
    db.prepare(`INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, evidence_json, explanation, status, expires_at, created_at)
      SELECT 'P-0999', kind, terms_json, 'another-hash', created_by, evidence_json, explanation, status, expires_at, created_at FROM proposals WHERE proposal_id = ?`).run(id);
    expect(await closeUnsent(db, requestId, nothing, { now: () => later })).toEqual({ closed: false, reason: `2 proposals carry request_id ${requestId}; a person checks it; nothing was changed` });
    expect(rowStatus(db)).toBe("SUBMITTING");
  });

  it("refuses while its proposal is APPROVED (a retry may start) and when it is EXECUTED", async () => {
    const { db, id, requestId, later } = await stuckRow();
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    expect(await closeUnsent(db, requestId, nothing, { now: () => later })).toEqual({ closed: false, reason: `${id} is APPROVED: an execution is live or may start (a retry may be waiting); nothing was changed` });
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
    expect(await closeUnsent(db, requestId, nothing, { now: () => later })).toEqual({ closed: false, reason: `${id} is EXECUTED while its payout row is SUBMITTING; a person checks it; nothing was changed` });
    expect(rowStatus(db)).toBe("SUBMITTING");
  });

  it("at the very moment its proposal expires it can no longer run: closed (with no quiet minutes asked)", async () => {
    const { db, requestId, expiry } = await stuckRow();
    expect(await closeUnsent(db, requestId, nothing, { now: () => new Date(expiry), minAgeMinutes: 0 })).toMatchObject({ closed: true });
    expect(rowStatus(db)).toBe("CANCELLED");
  });

  it("the quiet starts at the latest of the row's change and its proposal's last audit row, and is counted in whole minutes", async () => {
    const { db, id, requestId, expiry } = await stuckRow();
    const touched = new Date(expiry + minutes(20));
    audit(db, "human", "proposal.reviewed", id, { note: "a person looked at it" }, touched);
    const r = await closeUnsent(db, requestId, nothing, { now: () => new Date(expiry + minutes(31)) });
    expect(r).toEqual({ closed: false, reason: `the payout or ${id} changed 11 minutes ago, at ${touched.toISOString()}; it may be closed only after ${CLOSE_UNSENT_MIN_AGE_MINUTES} quiet minutes; nothing was changed` });
    expect(rowStatus(db)).toBe("SUBMITTING");
  });

  it("exactly N quiet minutes are enough; the close records why on the row and is audited as the person's", async () => {
    const { db, id, requestId, expiry } = await stuckRow();
    audit(db, "human", "proposal.reviewed", id, { note: "a person looked at it" }, new Date(expiry + minutes(5)));
    const at = new Date(expiry + minutes(5 + CLOSE_UNSENT_MIN_AGE_MINUTES));
    expect(await closeUnsent(db, requestId, nothing, { now: () => at })).toMatchObject({ closed: true, requestId, proposalId: id, lookedUpAt: at.toISOString() });
    expect(db.prepare("SELECT status, failure_type, failure_reason FROM transfers").get()).toEqual({
      status: "CANCELLED", failure_type: "closed_unsent",
      failure_reason: `closed by the CFO's command: no transfer at Airwallex under this request_id (looked up ${at.toISOString()})`,
    });
    expect(events(db, "transfer.closed_unsent").map((e) => [e.actor, e.subject])).toEqual([["human", requestId]]);
  });
});

// ---- followPayouts -------------------------------------------------------------------------------------------------

const ENV = { AIRWALLEX_PLATFORM: "on", AIRWALLEX_PLATFORM_FEE: "on", ...BINDING_ENV };
let worlds: SupplierWorld[] = [];
afterEach(() => { for (const w of worlds) w.done(); worlds = []; for (const k of Object.keys(ENV)) delete process.env[k]; });

/** An approved, executed supplier payment whose payout is PROCESSING at Airwallex; with Purser's fee (USD, DUE) or without. */
async function sent(withFee: boolean) {
  const w = await supplierWorld();
  worlds.push(w);
  if (withFee) {
    Object.assign(process.env, ENV);
    await bind(w.db);
    setSetting(w.db, "human", "platform.fee_bps", "50");
    w.awx.payingAccount = "acct_northwind";
  }
  const pay = withFee ? await w.approvedPayment(US, "us.pdf") : await w.approvedPayment(NL, "nl.pdf");
  const r = await executeSupplierPayment(w.db, w.awx, null, pay.proposalId);
  expect(r.transfer.status).toBe("PROCESSING");
  const transferId = r.transfer.id;
  const reads: string[] = [];
  const rail = { getTransfer: async (tid: string) => { reads.push(tid); return w.awx.getTransfer(tid); } } as unknown as PayoutRail;
  const db = w.db;
  return {
    w, db, rail, reads, transferId, proposalId: pay.proposalId,
    /** Airwallex's own record of the payout, as a later read answers it. */
    atAirwallex: (o: Record<string, unknown>) => Object.assign(w.awx.transfers.find((t) => t.id === transferId)!, o),
    ledger: (status: string) => db.prepare("UPDATE transfers SET status = ? WHERE transfer_id = ?").run(status, transferId),
    row: () => db.prepare("SELECT status, failure_type, failure_reason, updated_at FROM transfers WHERE transfer_id = ?").get(transferId) as { status: string; failure_type: string | null; failure_reason: string | null; updated_at: string },
    fee: () => (db.prepare("SELECT status FROM platform_fees").get() as { status: string } | undefined)?.status,
    setFee: (status: string) => db.prepare("UPDATE platform_fees SET status = ?").run(status),
    rationales: () => events(db, RATIONALE_EVENT, pay.proposalId).length,
  };
}

describe("recheckDue: a webhook's request to read a paid payout again, until it is read", () => {
  it("is due only after a request and until the next read; a new request makes it due again", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(recheckDue(db, "tr_1")).toBe(false);
    audit(db, "awx-executor", "transfer.rechecked", "tr_1", { status: "PAID" });
    expect(recheckDue(db, "tr_1")).toBe(false);
    audit(db, "system", RECHECK_EVENT, "tr_1", { webhook_status: "FAILED" });
    expect(recheckDue(db, "tr_1")).toBe(true);
    audit(db, "awx-executor", "transfer.rechecked", "tr_1", { status: "FAILED" });
    expect(recheckDue(db, "tr_1")).toBe(false);
    audit(db, "system", RECHECK_EVENT, "tr_1", { webhook_status: "CANCELLED" });
    expect(recheckDue(db, "tr_1")).toBe(true);
  });
});

describe("followPayouts: what is read again", () => {
  it("a payout under way is read; unchanged, nothing is written, nothing listed, a webhook's request is not a paid payout's recheck", async () => {
    const s = await sent(true);
    audit(s.db, "system", RECHECK_EVENT, s.transferId, { webhook_status: "FAILED" });
    const before = s.row();
    const rationales = s.rationales();
    const hooked: string[] = [];
    expect(await followPayouts(s.db, s.rail, new Date(), { replaceFailed: async (id) => { hooked.push(id); return "replaced"; } })).toEqual([]);
    expect(s.reads).toEqual([s.transferId]);
    expect(s.row()).toEqual(before);
    expect(events(s.db, "transfer.status")).toEqual([]);
    expect(events(s.db, "transfer.rechecked")).toEqual([]);
    expect(recheckDue(s.db, s.transferId)).toBe(true);
    expect(s.fee()).toBe("DUE");
    expect(s.rationales()).toBe(rationales);
    expect(hooked).toEqual([]);
  });

  it("a PAID payout with no fee and no webhook asking is never read again, nor handed to the replacement", async () => {
    const s = await sent(false);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    s.ledger("PAID");
    const hooked: string[] = [];
    expect(await followPayouts(s.db, s.rail, new Date(), { replaceFailed: async (id) => { hooked.push(id); return "replaced"; } })).toEqual([]);
    expect(s.reads).toEqual([]);
    expect(hooked).toEqual([]);
    expect(events(s.db, "transfer.rechecked")).toEqual([]);
  });

  it("a failed payout whose fee is still due is not read again: the fee is voided, once; nothing is refunded", async () => {
    const s = await sent(true);
    s.atAirwallex({ status: "CANCELLED" });
    s.ledger("CANCELLED");
    expect(await followPayouts(s.db, s.rail)).toEqual([]);
    expect(s.reads).toEqual([]);
    expect(s.fee()).toBe("VOID");
    const fees = s.db.prepare("SELECT request_id FROM platform_fees").get() as { request_id: string };
    expect(events(s.db, "platform_fee.void")).toEqual([{ actor: "awx-executor", subject: fees.request_id, payload: { why: "the payout is CANCELLED; no fee is owed" } }]);
    // Followed again: the fee is VOID, so nothing more is written about it.
    await followPayouts(s.db, s.rail);
    expect(events(s.db, "platform_fee.void")).toHaveLength(1);
    expect(events(s.db, "platform_fee.refund_due")).toEqual([]);
  });

  it("a PAID payout whose fee is still DUE is read once more and the fee taken off it", async () => {
    const s = await sent(true);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    s.ledger("PAID");
    expect(await followPayouts(s.db, s.rail)).toEqual([{ proposal_id: s.proposalId, payout: "PAID", fee: "SETTLED" }]);
    expect(s.reads).toEqual([s.transferId]);
    expect(s.fee()).toBe("SETTLED");
    // Taken: not read again, not taken twice.
    expect(await followPayouts(s.db, s.rail)).toEqual([]);
    expect(s.reads).toEqual([s.transferId]);
  });

  it("a PAID payout whose signed fee has no row yet is read and the fee taken", async () => {
    const s = await sent(true);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    s.ledger("PAID");
    s.db.prepare("DELETE FROM platform_fees").run();
    expect(await followPayouts(s.db, s.rail)).toEqual([{ proposal_id: s.proposalId, payout: "PAID", fee: "SETTLED" }]);
    expect(s.reads).toEqual([s.transferId]);
  });

  it.each(["SETTLED", "NOT_TAKEN", "VOID", "OPEN"])("a webhook asks to read a PAID payout whose fee is %s; still PAID: marked read, the fee left as it is", async (feeStatus) => {
    const s = await sent(true);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    s.ledger("PAID");
    s.setFee(feeStatus);
    audit(s.db, "system", RECHECK_EVENT, s.transferId, { webhook_status: "FAILED" });
    const taken = events(s.db, "platform_fee.taken").length;
    expect(await followPayouts(s.db, s.rail)).toEqual([]);
    expect(s.reads).toEqual([s.transferId]);
    expect(s.fee()).toBe(feeStatus);
    expect(events(s.db, "platform_fee.taken")).toHaveLength(taken);
    expect(events(s.db, "transfer.rechecked", s.transferId)).toEqual([{ actor: "awx-executor", subject: s.transferId, payload: { status: "PAID", read: "read again at Airwallex after a webhook" } }]);
    expect(recheckDue(s.db, s.transferId)).toBe(false);
    expect(events(s.db, RETURNED_EVENT)).toEqual([]);
  });
});

describe("followPayouts: what is written when Airwallex answers", () => {
  it("no fee: a payout that turned PAID is recorded, audited and its rationale renewed; nothing is listed", async () => {
    const s = await sent(false);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    const rationales = s.rationales();
    const at = new Date(Date.now() + minutes(1));
    expect(await followPayouts(s.db, s.rail, at)).toEqual([]);
    expect(s.row()).toEqual({ status: "PAID", failure_type: null, failure_reason: null, updated_at: at.toISOString() });
    expect(events(s.db, "transfer.status")).toEqual([{ actor: "awx-executor", subject: s.transferId, payload: { status: "PAID", read: "followed up at Airwallex" } }]);
    expect(s.rationales()).toBe(rationales + 1);
  });

  it("Airwallex FAILED a payout under way: its failure type and reason are kept, its fee voided, it goes to the replacement; it was never PAID, so not 'returned'", async () => {
    const s = await sent(true);
    s.atAirwallex({ status: "FAILED", failureType: "INVALID_BENEFICIARY_ACCOUNT", failureReason: "the account is closed" });
    const hooked: string[] = [];
    const out = await followPayouts(s.db, s.rail, new Date(), { replaceFailed: async (id) => { hooked.push(id); return "replaced"; } });
    expect(out).toEqual([{ proposal_id: s.proposalId, payout: "replaced", fee: null }]);
    expect(hooked).toEqual([s.proposalId]);
    expect(s.row()).toMatchObject({ status: "FAILED", failure_type: "INVALID_BENEFICIARY_ACCOUNT", failure_reason: "the account is closed" });
    expect(s.fee()).toBe("VOID");
    expect(events(s.db, "platform_fee.void").map((e) => e.payload)).toEqual([{ why: "the payout is FAILED; no fee is owed" }]);
    expect(events(s.db, RETURNED_EVENT)).toEqual([]);
  });

  it("an OPEN fee (left for a person) on a payout that failed is voided too", async () => {
    const s = await sent(true);
    s.setFee("OPEN");
    s.atAirwallex({ status: "CANCELLED", failureType: "INVALID_BENEFICIARY_ACCOUNT" });
    await followPayouts(s.db, s.rail);
    expect(s.fee()).toBe("VOID");
  });

  it("a payout that failed with its fee row missing: nothing to void or refund, and the run goes on", async () => {
    const s = await sent(true);
    s.db.prepare("DELETE FROM platform_fees").run();
    s.atAirwallex({ status: "CANCELLED", failureType: "INVALID_BENEFICIARY_ACCOUNT" });
    expect(await followPayouts(s.db, s.rail)).toEqual([]);
    expect(s.row().status).toBe("CANCELLED");
    expect(events(s.db, "platform_fee.void")).toEqual([]);
    expect(events(s.db, "platform_fee.refund_due")).toEqual([]);
  });

  it("PAID, then returned by the supplier's bank after Purser's fee was taken: recorded as returned, the fee refund due once", async () => {
    const s = await sent(true);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    await s.w.awx.transitionTransfer(s.transferId, "PAID");
    await followPayouts(s.db, s.rail);
    expect(s.fee()).toBe("SETTLED");
    // The webhook only asks; Airwallex's answer is read.
    audit(s.db, "system", RECHECK_EVENT, s.transferId, { webhook_status: "FAILED" });
    s.atAirwallex({ status: "FAILED", failureType: "BENEFICIARY_BANK_RETURNED", failureReason: "returned by the bank" });
    expect(await followPayouts(s.db, s.rail)).toEqual([]);
    expect(events(s.db, "transfer.rechecked", s.transferId)).toEqual([{ actor: "awx-executor", subject: s.transferId, payload: { status: "FAILED", read: "read again at Airwallex after a webhook" } }]);
    expect(recheckDue(s.db, s.transferId)).toBe(false);
    expect(s.row()).toMatchObject({ status: "FAILED", failure_type: "BENEFICIARY_BANK_RETURNED", failure_reason: "returned by the bank" });
    expect(events(s.db, RETURNED_EVENT)).toEqual([{
      actor: "awx-executor", subject: s.transferId,
      payload: {
        proposal_id: s.proposalId, status: "FAILED", failure_type: "BENEFICIARY_BANK_RETURNED", failure_reason: "returned by the bank",
        note: "Airwallex had it PAID; the supplier's bank returned it. Airwallex refunds the amount less the transfer fee. Nothing is sent again under this approval.",
      },
    }]);
    // The fee was taken: it is not voided; a person refunds it.
    expect(s.fee()).toBe("SETTLED");
    const feeId = (s.db.prepare("SELECT request_id FROM platform_fees").get() as { request_id: string }).request_id;
    const refund = [{ actor: "awx-executor", subject: feeId, payload: { why: "the payout came back (FAILED) after Purser's fee was taken; a person refunds it" } }];
    expect(events(s.db, "platform_fee.refund_due")).toEqual(refund);
    // Followed again (Airwallex closes it as CANCELLED): nothing is recorded twice.
    s.atAirwallex({ status: "CANCELLED" });
    await followPayouts(s.db, s.rail);
    expect(events(s.db, "platform_fee.refund_due")).toEqual(refund);
    expect(events(s.db, RETURNED_EVENT)).toHaveLength(1);
  });

  it("a paid payout read again that Airwallex has as neither FAILED nor CANCELLED is not recorded as returned", async () => {
    const s = await sent(false);
    await s.w.awx.transitionTransfer(s.transferId, "SENT");
    s.ledger("PAID");
    audit(s.db, "system", RECHECK_EVENT, s.transferId, { webhook_status: "FAILED" });
    await followPayouts(s.db, s.rail);
    expect(s.row().status).toBe("SENT");
    expect(events(s.db, RETURNED_EVENT)).toEqual([]);
  });

  it("a read that fails is audited, its error cut to 200 characters, and the payout left as it was", async () => {
    const s = await sent(true);
    const message = `upstream timeout ${"x".repeat(300)}`;
    const rail = { getTransfer: async () => { throw new Error(message); } } as unknown as PayoutRail;
    expect(await followPayouts(s.db, rail)).toEqual([]);
    expect(events(s.db, "transfer.follow_failed")).toEqual([{ actor: "awx-executor", subject: s.transferId, payload: { error: message.slice(0, 200) } }]);
    expect(s.row().status).toBe("PROCESSING");
    expect(s.fee()).toBe("DUE");
  });
});
