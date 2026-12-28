// What the bank may hold of a payment, whatever its proposal says (24 December). A payment can end FAILED here while its
// transfer lives on at the bank: one status read that failed after the create did it. So:
//   leftOpen         an error after the transfer's id was written never ends the payment as FAILED. Where the bank settles by
//                    itself the payment is EXECUTED (written at the bank and not failed) and the follow-up (./follow.ts)
//                    reads how it ended. In the sandbox, where Purser asks the bank to settle, it stays EXECUTING, so the
//                    restart's resume finishes that step: it reads the transfer by its id and creates nothing;
//   bookingProblem   what a payout is checked against before it is booked or followed: the terms and hash the CFO signed;
//   followProblem    the same for a payment that did not end EXECUTED, before the follow-up touches its row;
//   whereItStands    the words: "nothing was paid" may be said only when no payout row could have reached the bank.
// Nothing here calls the bank or sends anything.

import type { Transfer } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import type { Terms } from "../lib/terms.js";
import { finishExecution, signedTerms } from "../policy/approvals.js";
import { rowConflict } from "./rowConflict.js";

/** The row a payout is checked by. */
export interface PaidPayout { amount: string; currency: string; approval_sha256: string }

/**
 * Why a paid payout may not be booked, or null: the proposal's stored terms no longer hash to what the CFO approved
 * (changed after signing), or the payout's own row is not the payment those terms describe (another approval hash,
 * amount or currency). The executor checks the same hash before it pays; the books check it again before they book.
 */
export function bookingProblem(db: DB, proposalId: string, paid: PaidPayout): string | null {
  const signed = signedTerms<Terms & { amount?: string; currency?: string }>(db, proposalId);
  if (!signed.ok) return signed.reason;
  if (paid.approval_sha256 !== signed.sha256) return `the payout carries another approval hash than ${proposalId}'s`;
  if (paid.amount !== signed.terms.amount || paid.currency !== signed.terms.currency) {
    return `the payout on record (${paid.currency} ${paid.amount}) is not the ${String(signed.terms.currency)} ${String(signed.terms.amount)} the CFO signed in ${proposalId}`;
  }
  return null;
}

/** Why the payout of a payment that did not end EXECUTED is not followed, or null: a person checks it instead. */
export function followProblem(db: DB, proposalId: string, row: PaidPayout & { request_id: string }): string | null {
  return bookingProblem(db, proposalId, row)
    ?? (rowConflict(db, row.request_id) ? `the bank held another transfer under ${row.request_id} than the ledger's row` : null);
}

/**
 * Why the transfer the bank answers is not the payout on the row, or null. `payee`: the signed beneficiary; an answer that
 * names none is taken as adoption takes it (src/executors/invoicePayment.ts sameTransfer). Another request id
 * is a difference for a booked batch line too: whether Airwallex keeps the item's on the transfer it books is not proven yet.
 */
export function notThisTransfer(row: PaidPayout & { request_id: string }, tr: Transfer, payee?: string): string | null {
  if (tr.requestId !== row.request_id || tr.amountCents !== toCents(row.amount) || tr.currency !== row.currency) {
    return `the bank's transfer is ${tr.currency} ${fromCents(tr.amountCents)} under ${tr.requestId}, not the ${row.currency} ${row.amount} on record under ${row.request_id}`;
  }
  return !payee || tr.beneficiaryId == null || tr.beneficiaryId === payee ? null : `the bank's transfer goes to the payee ${tr.beneficiaryId}, not to ${payee}, whom the signed terms name`;
}

/**
 * Whether the row is another plan's payout: two plans of one bill carry the same request id (src/payouts/requestId.ts), and
 * the row (or the replacement of it) has the hash of the terms it was written for. An older plan never speaks for it. The
 * other plan must be one that can have been paid, signed over that hash and in a state the follow-up reads: a row that
 * points at a plan nobody signed, or one rejected or replaced, is still checked, and flagged, here.
 */
export const anothersPayout = (db: DB, proposalId: string, row: { request_id: string; approval_sha256: string }): boolean =>
  !!db.prepare(`SELECT 1 FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED' AND a.approved_sha256 = p.terms_sha256
    WHERE p.proposal_id <> ? AND p.terms_sha256 = ? AND p.status IN ('EXECUTED', 'EXECUTING', 'FAILED', 'EXPIRED', 'NEEDS_REAPPROVAL')
      AND json_extract(p.terms_json, '$.transfer_request_id') IN (?, (SELECT replaces_request_id FROM transfers WHERE request_id = ?))
      AND NOT EXISTS (SELECT 1 FROM proposals me WHERE me.proposal_id = ? AND me.terms_sha256 = ?)`).get(proposalId, row.approval_sha256, row.request_id, row.request_id, proposalId, row.approval_sha256);

/** A payout that failed or was cancelled at the bank: no money of it is under way. */
const ended = (status: string): boolean => status === "FAILED" || status === "CANCELLED";

/** The transfer at Airwallex is no longer the one that was signed (it can be edited and sent on in Airwallex's web app). */
export const TERMS_CHANGED = "transfer.terms_changed_at_airwallex";
/** Whether that was found of this transfer: its bill goes to a person (src/ap/pay.ts). */
export const changedAtBank = (db: DB, transferId: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(TERMS_CHANGED, transferId);
export function flagChanged(db: DB, r: { proposal_id: string; request_id: string; transfer_id: string }, tr: Transfer, detail: string, now: Date): void {
  if (!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.detail') = ?").get(TERMS_CHANGED, r.transfer_id, detail)) {
    audit(db, "awx-executor", TERMS_CHANGED, r.transfer_id, { proposal_id: r.proposal_id, request_id: r.request_id, status: tr.status, detail }, now);
  }
  flag(db, r, detail, now);
}

/** The beneficiary the signed terms name, read as the hash is: SQLite takes the first of two equal keys, the hash the last. */
export function signedPayeeOf(db: DB, proposalId: string): string | undefined {
  const signed = signedTerms<Terms & { beneficiary_id?: unknown }>(db, proposalId), b = signed.ok ? signed.terms.beneficiary_id : undefined;
  return typeof b === "string" ? b : undefined;
}

const FLAGGED = "transfer.follow_refused";
/** A payout flagged as not what was signed: for a person, neither followed, settled nor booked. */
export const flagged = (db: DB, transferId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(FLAGGED, transferId);

/** Flags it, once for each reason, with the /health alarm. */
export function flag(db: DB, r: { proposal_id: string; request_id: string; transfer_id: string }, reason: string, now: Date): void {
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.reason') = ?").get(FLAGGED, r.transfer_id, reason)) return;
  audit(db, "awx-executor", FLAGGED, r.transfer_id, { proposal_id: r.proposal_id, request_id: r.request_id, reason, note: "neither followed nor booked; a person checks the payout against what was signed" }, now);
  audit(db, "system", "airwallex.disagrees", r.request_id, { event: "payout followed after an error", object: "transfer", outcome: reason }, now);
}

/**
 * Asked of every answer a payment takes for its own, and before the sandbox is told to settle: the transfer the bank
 * answers is exactly the payout on the row, to the payee that was signed. Else flagged, never PAID on the row, and it throws.
 */
export function refuseOtherTransfer(db: DB, proposalId: string, tr: Transfer): void {
  const r = db.prepare("SELECT request_id, transfer_id, amount, currency, approval_sha256 FROM transfers WHERE transfer_id = ?").get(tr.id) as (PaidPayout & { request_id: string; transfer_id: string }) | undefined;
  const ours = r ? followProblem(db, proposalId, r) : `no payout on record has transfer ${tr.id}`;
  const changed = r && !ours ? notThisTransfer(r, tr, signedPayeeOf(db, proposalId)) : null, wrong = ours ?? changed;
  if (!wrong) return;
  if (r) {
    if (changed) flagChanged(db, { ...r, proposal_id: proposalId }, tr, changed, new Date()); else flag(db, { ...r, proposal_id: proposalId }, wrong, new Date());
    db.prepare("UPDATE transfers SET status = 'PROCESSING' WHERE transfer_id = ? AND status = 'PAID'").run(tr.id);
  }
  throw new Error(`${wrong}; nothing is settled, a person checks it now`);
}

/**
 * An error in a payment whose transfer the bank already has (its id is on the row, not failed). Never FAILED: `simulated`
 * (the sandbox, where Purser itself asks the bank to settle) leaves it EXECUTING for the resume and answers "resume";
 * otherwise it ends EXECUTED, for the follow-up, and the transfer is answered as the row has it. Null when no transfer id
 * is there, the bank failed it, or it is flagged or in conflict: the caller then fails the payment as before. Sends nothing.
 */
export function leftOpen(db: DB, proposalId: string, requestId: string, conversionId: string | null, simulated: boolean, err: unknown): Transfer | "resume" | null {
  const r = db.prepare("SELECT transfer_id, amount, currency, status FROM transfers WHERE request_id = ?").get(requestId) as { transfer_id: string | null; amount: string; currency: string; status: string } | undefined;
  if (!r?.transfer_id || r.status === "FAILED" || r.status === "CANCELLED" || flagged(db, r.transfer_id) || rowConflict(db, requestId)) return null;
  const error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  const said = db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.left_to_follow_up' AND subject = ? AND json_extract(payload_json, '$.error') = ?").get(r.transfer_id, error);
  db.transaction(() => {
    if (!said) audit(db, "awx-executor", "transfer.left_to_follow_up", r.transfer_id, { request_id: requestId, proposal_id: proposalId, status: r.status, error, then: simulated ? "resume" : "follow-up", note: "the bank has it; an error after the create is not a failed payment" });
    if (!simulated) finishExecution(db, proposalId, "EXECUTED", { conversion_id: conversionId, transfer_id: r.transfer_id, status: r.status, left_to_follow_up: error });
  }).immediate();
  return simulated ? "resume" : { id: r.transfer_id, requestId, status: r.status, amountCents: toCents(r.amount), currency: r.currency as Transfer["currency"] };
}

/**
 * Stopped in Airwallex's own approval workflow (src/airwallex/approvals.ts): not paid, and not on its way. A person there
 * can still send it on, so the payout stays live and nothing else is paid for its bill until Airwallex says CANCELLED.
 */
const REFUSED_THERE = new Set(["APPROVAL_REJECTED", "APPROVAL_RECALLED", "APPROVAL_BLOCKED"]);
export const refusedThere = (status: string): boolean => REFUSED_THERE.has(status);
/** Under the proposal's own id, so whoever shows where a payment stands reads it with the rest (cloud/src/portalHome.ts). */
const REFUSED_EVENT = "transfer.refused_at_airwallex", REFUSAL_ENDED = "transfer.refusal_ended_at_airwallex";

/** Writes that once when it happens, and once when it is so no more (sent on, paid or cancelled there): for each payout of its own. */
export function noteRefusedThere(db: DB, r: { proposal_id: string; request_id: string; transfer_id: string | null }, status: string, now: Date): void {
  const last = db.prepare("SELECT event FROM audit_log WHERE subject = ? AND event IN (?, ?) AND json_extract(payload_json, '$.request_id') = ? ORDER BY seq DESC LIMIT 1").get(r.proposal_id, REFUSED_EVENT, REFUSAL_ENDED, r.request_id) as { event: string } | undefined;
  const refused = refusedThere(status), was = last?.event === REFUSED_EVENT;
  if (refused !== was) audit(db, "awx-executor", refused ? REFUSED_EVENT : REFUSAL_ENDED, r.proposal_id, { request_id: r.request_id, transfer_id: r.transfer_id, status }, now);
}

export type AtBank = "sending" | "conflict" | "refused_there" | "at_bank" | "filed" | "paid" | "not_paid";
type Row = { request_id?: string; status: string; transfer_id: string | null };

/** A payout as its row has it, for words: null when it never could have reached a bank (closed before it was sent). */
export function atBankOf(row: Row | null | undefined): AtBank | null {
  if (!row) return null;
  if (row.status === "PAID") return "paid";
  if (row.status === "FILED") return "filed";
  if (row.status === "FAILED" || row.status === "CANCELLED") return row.transfer_id === null ? null : "not_paid";
  if (refusedThere(row.status)) return "refused_there";
  // A line of a batch sent to Airwallex has a status there before it has an id of its own.
  return row.status === "SUBMITTING" && row.transfer_id === null ? "sending" : "at_bank";
}

const WORDS: Record<AtBank, string> = {
  sending: "it may have reached the bank; Purser is looking it up. Do not pay it by hand",
  conflict: "what the bank has for it does not match what is on record; a person checks it. Do not pay it by hand",
  refused_there: "rejected at Airwallex, not paid: cancel the transfer there, or resubmit it",
  at_bank: "it is at the bank; Purser is asking how it ended. Do not pay it by hand",
  filed: "it is in a file for your bank, which may have carried it out. Look at your bank before you pay it by hand",
  paid: "the bank has paid it. Do not pay it by hand",
  not_paid: "the bank had it and did not pay it, or it came back; a person decides what happens next",
};
const FIRST = ["sending", "conflict", "refused_there", "at_bank", "filed", "paid", "not_paid"] as const;

/** Where each payout of a payment stands (a batch: of each of its lines). */
function standings(db: DB, proposalId: string): (AtBank | null)[] {
  // The replacement of a failed payout stands for it (its row comes last). A batch's lines are proposals of their own.
  const rows = db.prepare(`SELECT p.proposal_id, t.request_id, t.status, t.transfer_id FROM proposals p
    JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') OR t.replaces_request_id = json_extract(p.terms_json, '$.transfer_request_id')
    WHERE p.proposal_id = ? OR p.proposal_id IN (SELECT proposal_id FROM batch_lines WHERE batch_id = ?) ORDER BY t.rowid`).all(proposalId, proposalId) as (Row & { proposal_id: string; request_id: string })[];
  const last = new Map(rows.map((r) => [r.proposal_id, r]));
  // Where the bank held another transfer than the row, or one that is not what was signed, a person checks it.
  return [...last.values()].map((r) => (rowConflict(db, r.request_id) || (r.transfer_id && !ended(r.status) && flagged(db, r.transfer_id)) ? "conflict" : atBankOf(r)));
}

/** That in one word, the least certain first; null: none could have reached a bank. */
export function standsAt(db: DB, proposalId: string): AtBank | null {
  const seen = standings(db, proposalId);
  return FIRST.find((s) => seen.includes(s)) ?? null;
}

/** Whether every payout of it stands so: a batch is "rejected there" only when each of its lines is. */
export function allStandAt(db: DB, proposalId: string, at: AtBank): boolean {
  const all = standings(db, proposalId), lines = (db.prepare("SELECT COUNT(*) AS n FROM batch_lines WHERE batch_id = ?").get(proposalId) as { n: number }).n;
  return all.length > 0 && all.length >= lines && all.every((s) => s === at);
}

/** That, as words for a sentence that ends without a full stop: "nothing was paid" only when that is so. */
export function whereItStands(db: DB, proposalId: string): string {
  const all = standings(db, proposalId), lines = (db.prepare("SELECT COUNT(*) AS n FROM batch_lines WHERE batch_id = ?").get(proposalId) as { n: number }).n;
  const kinds = FIRST.filter((s) => all.includes(s));
  if (!kinds.length) return "nothing was paid";
  const count = (s: AtBank) => all.filter((x) => x === s).length;
  // Lines of one batch that stand differently are each said: never "paid" for one that was not.
  if (lines > 1 && count(kinds[0]!) < lines) {
    const rest = lines - kinds.reduce((n, s) => n + count(s), 0);
    return [...kinds.map((s) => `${count(s)} of ${lines}: ${WORDS[s]}`), ...(rest ? [`${rest} of ${lines}: nothing was paid`] : [])].join("; ");
  }
  return WORDS[kinds[0]!];
}
