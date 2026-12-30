// A batch that is never submitted any more and whose draft is still at Airwallex (30 Dec 2026). ./airwallexBatch.ts deletes the
// draft of a batch it refuses, but that is one more call: with Airwallex switched off, its answer lost or the process gone, the
// draft stayed, the batch ended FAILED, and its lines' payout rows stood SUBMITTING for good, their bills with them. So Purser
// Cloud's hourly reconciliation (src/engine/host.ts reconcile) finishes it, whenever Airwallex may be used again:
//
//   - a batch Purser refused (its record is DELETING), whatever its window;
//   - one that ended with its draft there and can run no more: over, and past the expiry inside its signed terms.
//
// Read first, and deleted only while Airwallex says it is DRAFTING and it carries this batch's own hash. A draft that is gone
// closes as the refusal would have: the payout rows CANCELLED, the record REFUSED, every proposal NEEDS_REAPPROVAL, so each bill
// needs a new request and a new signature. A batch past its draft is said once and left to a person: its rows stay under way,
// so no bill in it is paid again. Nothing is created, added or submitted here.
import { audit } from "../audit/log.js";
import type { BatchTransferRail } from "../airwallex/batchTransfers.js";
import type { DB } from "../db/open.js";
import { closeAsStale, signedExpiry } from "../policy/approvals.js";
import { batchLinesOf } from "../policy/batchLines.js";
import { secureTimes } from "../time/secureClock.js";

/** What this needs of Airwallex: two reads, and the deletion of a draft. */
export type DraftRail = Pick<BatchTransferRail, "getBatch" | "listItems" | "deleteBatch">;

interface Left { batch_id: string; awx_batch_id: string; status: "DELETING" | "DRAFTING"; batch_sha256: string; detail_json: string | null; terms_json: string; expires_at: string }

const LEFT = "awx_batch.left_at_airwallex";

/** The batches whose draft is still to be deleted, or will be once their window is over. One left to a person is not among them. */
export function draftsLeft(db: DB): Left[] {
  return db.prepare(`SELECT a.batch_id, a.awx_batch_id, a.status, a.batch_sha256, a.detail_json, p.terms_json, p.expires_at FROM awx_batches a JOIN proposals p ON p.proposal_id = a.batch_id
    WHERE a.awx_batch_id IS NOT NULL AND (a.status = 'DELETING' OR (a.status = 'DRAFTING' AND p.status IN ('FAILED', 'EXPIRED', 'NEEDS_REAPPROVAL')))
      AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.event = '${LEFT}' AND l.subject = a.awx_batch_id) ORDER BY a.rowid`).all() as Left[];
}

/** A refused batch's record and its lines' payouts, once its draft is gone: nothing of it was paid, and nothing can be. */
export function closeRefusedBatch(db: DB, batchId: string, requestIds: readonly string[], now: Date): void {
  db.transaction(() => {
    for (const id of requestIds) db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'READ_BACK_DIFFERS', updated_at = ? WHERE request_id = ? AND transfer_id IS NULL").run(now.toISOString(), id);
    db.prepare("UPDATE awx_batches SET status = 'REFUSED', updated_at = ? WHERE batch_id = ?").run(now.toISOString(), batchId);
  }).immediate();
}

/** Deletes those drafts and closes their batches; answers which. One Airwallex does not answer for is asked about again the next time. */
export async function finishDrafts(db: DB, rail: DraftRail, now: Date): Promise<string[]> {
  const done: string[] = [];
  for (const b of draftsLeft(db)) {
    // The earlier of the clocks: one that runs ahead ends no batch that a person may still try again.
    if (b.status === "DRAFTING" && !(Date.parse(signedExpiry(b)) <= secureTimes(db, now).waiting.getTime())) continue;
    let is: string, ours: boolean;
    try {
      const there = await rail.getBatch(b.awx_batch_id);
      is = there.status;
      // Cancelled there, and yet a line has a transfer: that is not a draft that was deleted.
      ours = there.id === b.awx_batch_id && there.metadata.approval_sha256 === b.batch_sha256 && (is === "DRAFTING" || (is === "CANCELLED" && !(await rail.listItems(b.awx_batch_id)).some((i) => i.transferId)));
      if (ours && is === "DRAFTING") await rail.deleteBatch(b.awx_batch_id);
    } catch { continue; } // off, or no answer: nothing is known, and nothing changes
    if (!ours) {
      audit(db, "awx-executor", LEFT, b.awx_batch_id, { batch_id: b.batch_id, status: is, reason: "Purser does not submit this batch any more, and at Airwallex it is not a draft, or not this batch: a person looks at it there. Nothing was sent or deleted now" }, now);
      continue;
    }
    const lines = batchLinesOf(db, b.batch_id), why = said(b.detail_json) ?? "it ended before it was submitted, and the time to pay it has passed";
    db.transaction(() => {
      closeRefusedBatch(db, b.batch_id, lines.map((l) => (JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { terms_json: string }).terms_json) as { transfer_request_id: string }).transfer_request_id), now);
      audit(db, "awx-executor", "awx_batch.refused_and_deleted", b.awx_batch_id, { batch_id: b.batch_id, reason: "its draft was still at Airwallex; deleted while DRAFTING, nothing submitted", differences: [why] }, now);
      for (const id of [...lines.map((l) => l.proposal_id), b.batch_id]) closeAsStale(db, id, { error: `refused before submit: ${why}`, awx_batch_id: b.awx_batch_id, batch_id: b.batch_id }, { resuming: true }, now);
    }).immediate();
    done.push(b.batch_id);
  }
  return done;
}

/** Why the batch was refused, as the refusal wrote it down. */
function said(detail: string | null): string | null {
  const d = (JSON.parse(detail ?? "{}") as { differences?: unknown }).differences;
  return Array.isArray(d) && d.length ? d.map(String).join("; ").slice(0, 280) : null;
}
