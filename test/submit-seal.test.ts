// The submit seal (src/policy/submitSeal.ts, 21 Dec): the second, independent check of the signed terms right before the
// create at the bank. Red team "IBAN swap mid-flow" (src/redteam/agenticAttacks.ts): the payee's account on file was
// replaced, or swapped in place, AFTER the execution guard let the payout begin and BEFORE its create; until the seal the
// create went out. Each case below must end with nothing sent and the refusal on record.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { decide } from "../src/policy/approvals.js";
import { SUBMIT_SEAL, submitSealRefusal, type SealedTerms } from "../src/policy/submitSeal.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { guardKeys, payeeKey } from "../src/policy/guardHold.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import Database from "better-sqlite3";

const text = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const FAST = { delaysMs: [], sleep: async () => {} };

/** Airwallex whose first strict look-up (the ledger-behind check, after the execution guard) runs `midFlight` once. */
class MidFlight extends FakeAirwallex {
  midFlight: (() => void) | null = null;
  override async findTransferByRequestIdStrict(id: string) {
    const f = this.midFlight; this.midFlight = null; f?.();
    return super.findTransferByRequestIdStrict(id);
  }
}

/** Airwallex whose next create runs `onCreate` and then fails as asked: refused for its fee (400), or its answer lost unsent. */
class Flaky extends MidFlight {
  next: { fail: "fee" | "lost"; onCreate?: () => void } | null = null;
  creates = 0;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    this.creates++;
    const n = this.next; this.next = null;
    if (n) { n.onCreate?.(); if (n.fail === "fee") throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); }
    return super.createTransfer(t);
  }
}

async function approved() {
  const awx = new Flaky();
  const db = permitTypedApprovals(openDb(":memory:"));
  await seedTreasury(db, awx, awx);
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "max", method: "cli" });
  return { db, awx, id: out.proposal.proposal_id, terms: out.terms as unknown as SealedTerms & { beneficiary_id: string; iban_last4: string } };
}
const sealRows = (db: DB) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.held_before_create'").all() as { payload_json: string }[])
  .map((r) => JSON.parse(r.payload_json) as { code?: string; reason: string });
const refusal = (p: Promise<unknown>) => p.then(() => "it went through", (e: Error) => e.message);

describe("the submit seal at the create", () => {
  it("lets the honest payout through (control)", async () => {
    const w = await approved();
    const out = await executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST);
    expect(out.transfer.status).not.toBe("FAILED");
    expect(w.awx.transfers).toHaveLength(1);
    expect(sealRows(w.db)).toEqual([]);
  });

  it("refuses when the signed payee was replaced on file mid-flow (a bank-detail change applied while the payout was under way)", async () => {
    const w = await approved();
    w.awx.midFlight = () => {
      w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ?").run(w.terms.beneficiary_id);
      w.db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) SELECT 'ben-attacker', name, '6819', ?, bic, currency, method FROM beneficiaries WHERE beneficiary_id = ?").run("a".repeat(64), w.terms.beneficiary_id);
    };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/^submit_seal: the signed payee .* is no longer the active account on file \(REPLACED\)/);
    expect(w.awx.transfers).toEqual([]);
    expect(sealRows(w.db)).toMatchObject([{ code: SUBMIT_SEAL }]);
  });

  it("refuses when Sentinel Guard froze the payee, or held the payment, while the payout was under way", async () => {
    for (const what of ["freeze", "hold"]) {
      const w = await approved(), payee = payeeKey((w.terms as unknown as { beneficiary_name: string }).beneficiary_name)!;
      w.awx.midFlight = () => { w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', '')").run(what === "hold" ? guardKeys.hold(w.id) : guardKeys.freeze(payee)); };
      expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/(payee frozen|held) by Sentinel Guard/);
      expect(w.awx.transfers).toEqual([]);
      expect(sealRows(w.db)).toHaveLength(1);
    }
  });

  it("refuses when the payee's account was swapped in place mid-flow (same id, other IBAN)", async () => {
    const w = await approved();
    w.awx.midFlight = () => { w.db.prepare("UPDATE beneficiaries SET iban_last4 = '6819', iban_sha256 = ? WHERE beneficiary_id = ?").run("b".repeat(64), w.terms.beneficiary_id); };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/^submit_seal: the account on file .* no longer ends in the signed/);
    expect(w.awx.transfers).toEqual([]);
    expect(sealRows(w.db)).toMatchObject([{ code: SUBMIT_SEAL }]);
  });

  it("refuses when the approval was rewritten mid-flow to another hash", async () => {
    const w = await approved();
    w.awx.midFlight = () => { w.db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = ?").run("c".repeat(64), w.id); };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/^submit_seal: the approval of .* is no longer an approval of these exact terms/);
    expect(w.awx.transfers).toEqual([]);
  });

  it("refuses when the stored terms were rewritten mid-flow", async () => {
    const w = await approved();
    w.awx.midFlight = () => { w.db.prepare("UPDATE proposals SET terms_json = replace(terms_json, ?, '9850.00') WHERE proposal_id = ?").run(String((w.terms as unknown as { amount: string }).amount), w.id); };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/^submit_seal: the ledger's terms .* are not the signed ones any more/);
    expect(w.awx.transfers).toEqual([]);
  });
});

describe("the submit seal on every resend", () => {
  const rowOf = (db: DB, rid: string) => db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null };

  it("a payee swapped in place during the fee retry's wait: the resend is not sent", async () => {
    const w = await approved();
    w.awx.next = { fail: "fee" };
    const swap = { delaysMs: [15_000], sleep: async () => { w.db.prepare("UPDATE beneficiaries SET iban_last4 = '6819', iban_sha256 = ? WHERE beneficiary_id = ?").run("d".repeat(64), w.terms.beneficiary_id); } };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), swap))).toMatch(/fee_unknown/);
    expect([w.awx.creates, w.awx.transfers.length]).toEqual([1, 0]);
    const stopped = (w.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'transfer.retry_stopped'").all() as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as { code?: string; reason: string });
    expect(stopped).toMatchObject([{ code: SUBMIT_SEAL, reason: expect.stringMatching(/^submit_seal: the account on file .* no longer ends in the signed/) }]);
    // Refused outright at its one send (a 400): nothing exists, so the row is closed, not left under way.
    expect(rowOf(w.db, String((w.terms as unknown as { transfer_request_id: string }).transfer_request_id)).status).toBe("CANCELLED");
  });

  it("an approval rewritten while the first answer was lost: the resend is not sent, and the row stays SUBMITTING to be looked up", async () => {
    const w = await approved();
    w.awx.next = { fail: "lost", onCreate: () => { w.db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = ?").run("f".repeat(64), w.id); } };
    expect(await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST))).toMatch(/^submit_seal: the approval of .* is no longer an approval of these exact terms/);
    expect([w.awx.creates, w.awx.transfers.length]).toEqual([1, 0]);
    expect(rowOf(w.db, String((w.terms as unknown as { transfer_request_id: string }).transfer_request_id))).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(sealRows(w.db)).toMatchObject([{ code: SUBMIT_SEAL }]);
  });

  /** Sentinel Guard freezes the payee, or holds this payment (22 Dec). */
  const guards = (db: DB, w: { id: string; terms: unknown }, what: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', '')")
    .run(what === "hold" ? guardKeys.hold(w.id) : guardKeys.freeze(payeeKey((w.terms as { beneficiary_name: string }).beneficiary_name)!));
  const rid = (w: { terms: unknown }) => (w.terms as { transfer_request_id: string }).transfer_request_id;

  it.each(["freeze", "hold"])("a %s set while the first answer was lost, or during the fee retry's last balance read: no resend", async (what) => {
    const lost = await approved();
    lost.awx.next = { fail: "lost", onCreate: () => { guards(lost.db, lost, what); } };
    expect(await refusal(executeInvoicePayment(lost.db, lost.awx, lost.awx, lost.id, () => new Date(), FAST))).toMatch(/(payee frozen|held) by Sentinel Guard/);
    expect([lost.awx.creates, lost.awx.transfers.length]).toEqual([1, 0]);
    expect(rowOf(lost.db, rid(lost))).toEqual({ status: "SUBMITTING", transfer_id: null });
    const fee = await approved(), read = fee.awx.balances.bind(fee.awx);
    fee.awx.next = { fail: "fee", onCreate: () => { fee.awx.balances = async () => { fee.awx.balances = read; guards(fee.db, fee, what); return read(); }; } };
    expect(await refusal(executeInvoicePayment(fee.db, fee.awx, fee.awx, fee.id, () => new Date(), { delaysMs: [15_000], sleep: async () => {} }))).toMatch(/fee_unknown/);
    expect([fee.awx.creates, fee.awx.transfers.length]).toEqual([1, 0]);
  });

  it("a restart's resume with a frozen payee: a payout the bank has is adopted; one it does not have is not sent and stays SUBMITTING", async () => {
    for (const [point, there] of [["transfer:after-create", 1], ["transfer:after-insert", 0]] as const) {
      const w = await approved();
      let image: DB | null = null;
      chaos.at = (at) => { if (at === point) { image = permitTypedApprovals(new Database(w.db.serialize()) as DB); throw new Error("killed"); } };
      try { await refusal(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), FAST)); } finally { chaos.at = null; }
      const ledger = image! as DB;
      guards(ledger, w, "freeze");
      const [out] = await resumeInterrupted(ledger, async (d, id) => { await executeInvoicePayment(d, w.awx, w.awx, id, () => new Date(), FAST); });
      expect(out!.outcome).toMatch(there ? /^EXECUTED$/ : /payee frozen by Sentinel Guard/);
      expect(w.awx.transfers, point).toHaveLength(there);
      expect(rowOf(ledger, rid(w))).toEqual(there ? { status: "PAID", transfer_id: w.awx.transfers[0]!.id } : { status: "SUBMITTING", transfer_id: null });
    }
  });

  it("a replacement and a batch line state the statuses their own guard allows", async () => {
    const w = await approved();
    const sha = termsHash(w.terms as Terms);
    w.db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(w.id);
    expect(submitSealRefusal(w.db, w.terms, sha)).toMatch(/is EXECUTED, not executing/);
    expect(submitSealRefusal(w.db, w.terms, sha, { statuses: ["EXECUTED", "FAILED", "EXECUTING"] })).toBeNull();
    w.db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ?").run(w.terms.beneficiary_id);
    expect(submitSealRefusal(w.db, w.terms, sha, { statuses: ["EXECUTED", "FAILED", "EXECUTING"] })).toMatch(/no longer the active account on file/);
  });
});

describe("submitSealRefusal on its own", () => {
  it("refuses terms changed in memory after the guard hashed them, one cent is enough", async () => {
    const w = await approved();
    const sha = termsHash(w.terms as Terms);
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(w.id);
    expect(submitSealRefusal(w.db, w.terms, sha)).toBeNull();
    const amount = (w.terms as unknown as { amount: string }).amount;
    const cent = { ...w.terms, amount: (Number(amount) + 0.01).toFixed(2) } as SealedTerms;
    expect(submitSealRefusal(w.db, cent, sha)).toMatch(/^submit_seal: the terms about to be sent no longer hash to the signed/);
  });

  it("refuses a proposal that is not executing, an unknown proposal and a malformed hash", async () => {
    const w = await approved();
    const sha = termsHash(w.terms as Terms);
    expect(submitSealRefusal(w.db, w.terms, sha)).toMatch(/is APPROVED, not executing/);
    expect(submitSealRefusal(w.db, { ...w.terms, proposal_id: "P-nope" } as SealedTerms, termsHash({ ...w.terms, proposal_id: "P-nope" } as Terms))).toMatch(/no proposal P-nope/);
    expect(submitSealRefusal(w.db, w.terms, "not-a-hash")).toMatch(/no longer hash to the signed/);
  });
});
