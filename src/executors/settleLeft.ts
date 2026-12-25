// Payments whose transfer the bank has, and whose last step in Purser did not finish (24 December). Three things, and no
// create is reachable from any of them, nor the begin of an approved payment:
//
//   settleLeft   sandbox only, where Purser itself asks the bank to settle: that step, run again on the transfer the row
//                names. For a payment left EXECUTING by an error, and one an earlier version left FAILED. First the terms, the
//                hash, the amount and the bank's own transfer as signed (else flagged, for a person), and every hold a
//                payment meets: the emergency stop, a pause, a blocked or changed payee, a guard's hold.
//   unsettled    how many settleLeft could settle now. One it could not (held, flagged, or waiting for a person at
//                Airwallex) does not count, so nothing asks again and again for it; the follow-up still reads it.
//   closeDone    a payment still EXECUTING whose payout is over (or flagged): finished as its row says, with no hold asked,
//                since nothing is left to do for it.

import { APPROVAL_STATES } from "../airwallex/approvals.js";
import type { PayoutRail, SandboxSim } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { anothersPayout, flagged, followProblem } from "../payouts/atBank.js";
import { finishExecution } from "../policy/approvals.js";
import { awxBatchOfLine } from "../policy/awxBatchLink.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { holdReason as invoiceHold, payeeReason, recordFee as invoiceFee } from "./invoicePayment.js";
import { holdReason as supplierHold, recordFee as supplierFee, settleInSandbox } from "./supplierPayment.js";

interface Left { proposal_id: string; kind: string; proposal_status: string; terms_json: string; request_id: string; transfer_id: string; status: string; amount: string; currency: string; approval_sha256: string }

function rows(db: DB, where: string): Left[] {
  return (db.prepare(`SELECT p.proposal_id, p.kind, p.status AS proposal_status, p.terms_json, t.request_id, t.transfer_id, t.status, t.amount, t.currency, t.approval_sha256
    FROM proposals p JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id')
    WHERE p.kind IN ('supplier_payment', 'invoice_payment') AND t.transfer_id IS NOT NULL AND ${where} ORDER BY p.proposal_id`).all() as Left[])
    // A line of one Airwallex batch is finished by that batch (./airwallexBatch.ts).
    .filter((r) => !awxBatchOfLine(db, r.proposal_id) && !anothersPayout(db, r.proposal_id, r));
}

/** Why it may not be settled now, or null. */
function heldNow(db: DB, r: Left, at: Date): string | null {
  const t = JSON.parse(r.terms_json) as never;
  return (r.kind === "supplier_payment" ? supplierHold(db, t, at) : invoiceHold(db, t, at) ?? payeeReason(db, t)) ?? guardHoldRefusal(db, r.proposal_id, t);
}

function left(db: DB, at: Date): Left[] {
  const over = ["PAID", "FAILED", "CANCELLED", ...APPROVAL_STATES].map((s) => `'${s}'`).join(", ");
  return rows(db, `p.status IN ('EXECUTING', 'FAILED', 'EXPIRED', 'NEEDS_REAPPROVAL') AND t.status NOT IN (${over})`)
    .filter((r) => !flagged(db, r.transfer_id) && followProblem(db, r.proposal_id, r) === null && heldNow(db, r, at) === null);
}

export const unsettled = (db: DB, at: Date): number => left(db, at).length;

/** Answers how many it looked at. One that fails is said once per reason and tried again later. */
export async function settleLeft(db: DB, rail: PayoutRail, sim: SandboxSim, within: <T>(proposalId: string, fn: () => Promise<T>) => Promise<T>, at: Date): Promise<number> {
  const all = left(db, at);
  for (const r of all) {
    try {
      const tr = await within(r.proposal_id, async () => settleInSandbox(db, rail, sim, await rail.getTransfer(r.transfer_id), r.proposal_id));
      if (tr.status === "PAID") (r.kind === "supplier_payment" ? supplierFee : invoiceFee)(db, tr, JSON.parse(r.terms_json) as never, r.approval_sha256);
    } catch (e) {
      const error = (e as Error).message.slice(0, 200);
      if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.follow_failed' AND subject = ? AND json_extract(payload_json, '$.error') = ?").get(r.transfer_id, error)) continue;
      audit(db, "awx-executor", "transfer.follow_failed", r.transfer_id, { error, step: "settle" }, at);
    }
  }
  return all.length;
}

/** Finishes them by the row alone: PAID and as signed is EXECUTED; one the bank did not pay, or that was flagged, FAILED. */
export function closeDone(db: DB, at: Date): void {
  for (const r of rows(db, "p.status = 'EXECUTING'")) {
    const over = ["PAID", "FAILED", "CANCELLED"].includes(r.status);
    if (!over && !flagged(db, r.transfer_id)) continue;
    const ok = r.status === "PAID" && !flagged(db, r.transfer_id) && followProblem(db, r.proposal_id, r) === null;
    finishExecution(db, r.proposal_id, ok ? "EXECUTED" : "FAILED", { transfer_id: r.transfer_id, status: r.status, by: "its payout was over" }, at);
  }
}
