// A payout row whose create was never answered, and that the bank does not have (24 December). Until now such a row stayed
// SUBMITTING for good, and with it its bill. Purser Cloud's reconciliation (./reconcileOpen.ts) closes it as never sent, but
// only when nothing can still send it and the bank has twice said it has nothing:
//
//   - the row is SUBMITTING with no transfer id, of exactly one signed payment whose hash it carries (./adoptable.ts), not
//     refused for adoption and not in conflict; a replacement and a line of a batch at Airwallex stay a person's;
//   - that payment can never run again: FAILED, EXPIRED or NEEDS_REAPPROVAL, and past the expiry inside its signed terms.
//     One EXECUTING may still be resumed, which sends, so it is never closed here;
//   - two strict look-ups by its request id, both after that expiry and at least NEVER_SENT_APART_MS apart, found nothing.
//     A look-up that fails, or a list that may not be whole, is not one of them;
//   - the bank holds no later attempt of the bill either: then this ledger is behind, and a person compares the two.
//
// Closed is CANCELLED, closed_unsent, audited. The bill may be planned again: under a new request id, with a new signature.
// The closed one is looked up every hour for CLOSED_LOOKUP_DAYS more, and always before its bill is planned or sent again
// (./requestId.ts closedButHeld). A transfer found there is flagged, and the bill is not paid again. Reads only.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { PayoutRow } from "../finance/reconcileTransfers.js";
import { signedExpiry } from "../policy/approvals.js";
import { awxBatchOfLine } from "../policy/awxBatchLink.js";
import { secureTimes } from "../time/secureClock.js";
import { adoptableRow, adoptionRefused, type AdoptableRow } from "./adoptable.js";
import { everyBatchOver } from "./openBatches.js";
import { laterAttemptHeld, type ClosedLookup } from "./requestId.js";
import { rowConflict } from "./rowConflict.js";
import { sentInBatchBefore } from "./sentBeforeRestore.js";

/** How far apart the two look-ups are, at least: the bank's list may lag behind a create. */
export const NEVER_SENT_APART_MS = 3600_000;
/** How long one closed is still looked up, as the runner's own reconciliation does (src/finance/reconcile.ts). */
const CLOSED_LOOKUP_DAYS = 7;
const NOT_AT_BANK = "transfer.not_at_bank", NEVER_SENT = "transfer.never_sent";

/** The row, when nothing can send it any more; else null. Judged on the earlier of the clocks, so no wait ends early. */
function over(db: DB, requestId: string, at: Date): AdoptableRow | null {
  const row = adoptableRow(db, requestId);
  if (!row || adoptionRefused(db, requestId) || rowConflict(db, requestId)) return null;
  // Its item has no transfer until that batch is approved there, so nothing found means nothing. Not once that batch is over (./openBatches.ts); before its bill is sent again every batch is read.
  if (awxBatchOfLine(db, row.proposal_id) || sentInBatchBefore(db, requestId) && !everyBatchOver(db, requestId)) return null;
  const p = db.prepare("SELECT status, terms_json, expires_at FROM proposals WHERE proposal_id = ?").get(row.proposal_id) as { status: string; terms_json: string; expires_at: string };
  return ["FAILED", "EXPIRED", "NEEDS_REAPPROVAL"].includes(p.status) && Date.parse(signedExpiry(p)) <= at.getTime() ? row : null;
}

/** Asked right after a strict look-up found nothing under this request id. True: closed now. Sends nothing. */
export async function closeIfNeverSent(db: DB, rail: ClosedLookup, requestId: string, now: Date): Promise<boolean> {
  const at = secureTimes(db, now).waiting;
  const row = over(db, requestId, at);
  if (!row) return false;
  // One written while a clock ran ahead lies in the future once it is put right: it counts for nothing.
  const first = db.prepare("SELECT json_extract(payload_json, '$.at') AS at FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.at') <= ? ORDER BY seq LIMIT 1").get(NOT_AT_BANK, requestId, at.toISOString()) as { at: string } | undefined;
  if (!first) {
    audit(db, "awx-executor", NOT_AT_BANK, requestId, { request_id: requestId, invoice_no: row.invoice_no, proposal_id: row.proposal_id, at: at.toISOString() }, now);
    return false;
  }
  if (!(at.getTime() - Date.parse(first.at) >= NEVER_SENT_APART_MS)) return false;
  let later: Awaited<ReturnType<typeof laterAttemptHeld>>;
  try { later = await laterAttemptHeld(rail, requestId); } catch { return false; }
  return db.transaction((): boolean => {
    if (!over(db, requestId, at)) return false;
    if (later) {
      // Once for each word of the bank: that it ended there meanwhile is news to whoever is told that it may have been paid (./goesUpAs.ts).
      const last = db.prepare("SELECT json_extract(payload_json, '$.later') AS later, json_extract(payload_json, '$.status') AS status FROM audit_log WHERE event = 'transfer.ledger_behind' AND subject = ? ORDER BY seq DESC LIMIT 1").get(requestId) as { later: string; status: string } | undefined;
      if (last?.later !== later.requestId || last.status !== later.status) {
        audit(db, "awx-executor", "transfer.ledger_behind", requestId, { request_id: requestId, later: later.requestId, status: later.status, approval_sha256: row.approval_sha256 }, now);
      }
      return false;
    }
    const w = db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'closed_unsent', failure_reason = ?, updated_at = ? WHERE request_id = ? AND status = 'SUBMITTING' AND transfer_id IS NULL")
      .run(`never sent: nothing at the bank under this request_id (asked ${first.at} and ${at.toISOString()})`, now.toISOString(), requestId);
    if (w.changes !== 1) return false;
    db.prepare("UPDATE platform_fees SET status = 'VOID', updated_at = ? WHERE payout_request_id = ? AND status = 'DUE' AND fee_transfer_id IS NULL").run(now.toISOString(), requestId);
    audit(db, "awx-executor", NEVER_SENT, requestId, { request_id: requestId, invoice_no: row.invoice_no, proposal_id: row.proposal_id, looked_up_at: [first.at, at.toISOString()], approval_sha256: row.approval_sha256 }, now);
    return true;
  }).immediate();
}

/**
 * The payouts closed with nothing at the bank within CLOSED_LOOKUP_DAYS, and not found there since: still looked up. `how`: as never sent, or
 * with the Airwallex batch that Purser refused (READ_BACK_DIFFERS), whose lines the bank may have under another payment all the same.
 */
export function closedLately(db: DB, now: Date, how: "closed_unsent" | "READ_BACK_DIFFERS" = "closed_unsent"): PayoutRow[] {
  const since = new Date(now.getTime() - CLOSED_LOOKUP_DAYS * 24 * 3600_000).toISOString();
  return (db.prepare(`SELECT request_id, transfer_id, invoice_no, amount, currency, status, failure_type, updated_at FROM transfers
    WHERE status = 'CANCELLED' AND transfer_id IS NULL AND failure_type = ? AND updated_at >= ? ORDER BY rowid`).all(how, since) as PayoutRow[]).filter((r) => !rowConflict(db, r.request_id));
}
