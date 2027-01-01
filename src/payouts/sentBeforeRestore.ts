// A ledger brought back to an earlier copy forgets that a payment went out (24 Dec 2026). Under a request id the ledger has
// no payout row for, its host's own record (./outside.ts sentToAirwallex) may still say the money was spoken for there.
// Such a payment is not "not started": it may be paid. Before the restored engine acts, the payout row the ledger lost is
// put back as one whose answer never came (SUBMITTING, no transfer id). From there the rules for a lost answer hold: it is
// looked up at the bank by its request id, only exactly this payout is adopted, its bill is not offered again meanwhile,
// and it is closed only when the bank twice has nothing (./neverSent.ts). Nothing is sent here, and no status is guessed.
//
// Only a signed payment gets its row back: an unsigned one has no approval to adopt under. It is marked, its page says
// unknown, and its signature runs under the same request id, which the bank refuses to pay twice.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { releasePayout } from "../policy/payoutLock.js";
import { BATCH_KIND } from "../policy/batchLines.js";
import type { PlatformFields } from "./plan.js";

/** Written once per payment, under its proposal id: the host's record says it went out, and this ledger did not know. */
export const SENT_BEFORE_RESTORE = "transfer.sent_before_restore";

export interface UnknownPayment { proposal_id: string; request_id: string; status: string; kind: string; terms_sha256: string; signed: boolean; in_batch?: boolean }

/** Payments that could be out although this ledger has no payout row for them: to ask the host's record about. */
export function paymentsWithoutPayout(db: DB): UnknownPayment[] {
  return (db.prepare(`SELECT p.proposal_id, p.status, p.kind, p.terms_sha256, json_extract(p.terms_json, '$.transfer_request_id') AS request_id,
      EXISTS (SELECT 1 FROM approvals a WHERE a.proposal_id = p.proposal_id AND a.decision = 'APPROVED' AND a.approved_sha256 = p.terms_sha256) AS signed
    FROM proposals p WHERE p.kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')
      AND (p.status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING')
        OR (p.status IN ('FAILED', 'EXPIRED') AND EXISTS (SELECT 1 FROM ap_invoices i WHERE i.proposal_id = p.proposal_id)))
      AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.request_id = json_extract(p.terms_json, '$.transfer_request_id')) ORDER BY p.rowid`).all() as
    { proposal_id: string; status: string; kind: string; terms_sha256: string; request_id: string | null; signed: number }[])
    .filter((r) => typeof r.request_id === "string" && r.request_id !== "").map((r) => ({ ...r, request_id: r.request_id!, signed: r.signed === 1 }));
}

/** Puts back what the ledger lost about these payments, each once. Sends nothing. */
export function keepSent(db: DB, sent: readonly UnknownPayment[], now: Date): string[] {
  const kept: string[] = [];
  for (const p of sent) {
    db.transaction(() => {
      if (db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(p.request_id)) return;
      const row = p.signed && putBack(db, p, now);
      if (!row && marked(db, p.proposal_id)) return;
      audit(db, "system", SENT_BEFORE_RESTORE, p.proposal_id, { request_id: p.request_id, terms_sha256: p.terms_sha256, status: p.status, payout_row: row ? "put back" : "none", in_batch: p.in_batch === true,
        note: "this ledger was restored to a point before this payment went to the bank: whether it was paid is unknown until the bank is read; nothing is sent" }, now);
      kept.push(p.proposal_id);
    }).immediate();
  }
  return kept;
}

/** The payout row as its executor writes it before the bank is called. False when another payout of the bill stands. */
function putBack(db: DB, p: UnknownPayment, now: Date): boolean {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { terms_json: string }).terms_json) as
    { invoice_no: string; amount: string; currency: string; method?: string; fee_max?: string; fee_reserve?: string } & PlatformFields;
  const at = now.toISOString();
  try {
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'SUBMITTING', ?, ?)")
      .run(p.request_id, t.invoice_no, t.amount, t.currency, t.method ?? "SWIFT", t.fee_max ?? t.fee_reserve ?? "0.00", p.terms_sha256, at);
  } catch (e) {
    // One live payout per invoice and per bill (src/db/schema.sql): the one that stands is followed, this one is marked.
    if (String((e as { code?: unknown }).code ?? "").startsWith("SQLITE_CONSTRAINT") || /constraint|one live payout per bill/i.test((e as Error).message)) return false;
    throw e;
  }
  const fee = t.platform_fee;
  if (fee) {
    db.prepare(`INSERT OR IGNORE INTO platform_fees (request_id, proposal_id, payout_request_id, amount, currency, destination, fee_transfer_id, status, approval_sha256, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, 'DUE', ?, ?)`).run(fee.request_id, p.proposal_id, p.request_id, fee.amount, fee.currency, fee.to_account, p.terms_sha256, at);
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payout_reservations'").get()) releasePayout(db, p.request_id);
  return true;
}

/**
 * The same said of a payment that still waits for a signature and that the host's record has in a file for the company's own bank, or at Airwallex
 * while it is to go from the own bank. Only a word for whoever shows it (cloud/src/billState.ts): the engine reads nothing of it, asks the host again
 * before anything runs (./outside.ts), and refuses it there. It is no transfer to look up, so it is not SENT_BEFORE_RESTORE.
 */
export const OUT_BEFORE_RESTORE = "payment.sent_before_restore";
/** Written once per payment. */
export function noteOutBefore(db: DB, p: UnknownPayment, where: "own_bank_file" | "airwallex", now: Date): void {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(OUT_BEFORE_RESTORE, p.proposal_id)) return;
    audit(db, "system", OUT_BEFORE_RESTORE, p.proposal_id, { request_id: p.request_id, terms_sha256: p.terms_sha256, where, note: "this ledger was restored to a point before this bill left it: whether it was paid is unknown; nothing is sent" }, now);
  }).immediate();
}

const marked = (db: DB, proposalId: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(SENT_BEFORE_RESTORE, proposalId);

/** Whether this payment, or a line of this batch, is marked and still has no payout row: nobody has asked the bank yet. */
export function sentUnread(db: DB, proposalId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM proposals p JOIN audit_log a ON a.event = ? AND a.subject = p.proposal_id
    WHERE (p.proposal_id = ? OR p.proposal_id IN (SELECT proposal_id FROM batch_lines WHERE batch_id = ?)) AND p.kind <> ?
      AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.request_id = json_extract(p.terms_json, '$.transfer_request_id')) LIMIT 1`).get(SENT_BEFORE_RESTORE, proposalId, proposalId, BATCH_KIND);
}

/** A marked payment that is signed now: its payout row is put back, so the bank is read for it. */
export function keepSigned(db: DB, now: Date): void {
  keepSent(db, paymentsWithoutPayout(db).filter((p) => p.signed && marked(db, p.proposal_id)), now);
}
/** Sent as an item of an Airwallex batch: nothing found there proves nothing. */
export const sentInBatchBefore = (db: DB, requestId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.request_id') = ? AND json_extract(payload_json, '$.in_batch') = 1").get(SENT_BEFORE_RESTORE, requestId);
/** Whether the payout row under this request id was put back here and the bank has not answered for it: this ledger never sent it itself. */
export const unansweredPutBack = (db: DB, requestId: string): boolean =>
  !!db.prepare("SELECT 1 FROM transfers t JOIN audit_log a ON a.event = ? AND json_extract(a.payload_json, '$.request_id') = t.request_id AND json_extract(a.payload_json, '$.payout_row') = 'put back' WHERE t.request_id = ? AND t.status = 'SUBMITTING' AND t.transfer_id IS NULL").get(SENT_BEFORE_RESTORE, requestId);
