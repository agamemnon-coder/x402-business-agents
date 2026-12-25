// Whether a bill already sits in a batch at Airwallex that this ledger does not know (an outside reading, 24 Dec 2026).
// A submitted batch waits there IN_APPROVAL and holds no transfer yet, so the look-up of transfers by request id
// (./requestId.ts laterAttemptHeld) finds nothing: a ledger restored to an earlier point made a second batch of the same
// bills, and approving both paid them twice. So before a batch is made, and before a payment is sent on its own, every
// batch is listed, and the items of each one this ledger does not know are compared with the bill's request ids.
//
// Read:    also a batch that is booked (no committed record shows its transfers under the items' request ids), rejected
//          or recalled (a person can submit it again in Airwallex's web app), or in a status not known here.
// Skipped: CANCELLED and FAILED, which pay nothing; one in this ledger, whose lines are tied to it already
//          (src/policy/awxBatchLink.ts); one that says it is another company's (its request ids come from another key).
// A listing that fails or is not whole is no answer: nothing is sent, a person looks.

import type { BatchTransferRail } from "../airwallex/batchTransfers.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { recordBlocked, recordLookupClear } from "../policy/blocked.js";
import { companyKey, laterAttemptIds } from "./requestId.js";

/** Constant, so that a later clear look-up ends exactly this finding (recordLookupClear); the batch's id is in the audit row. */
export const IN_BATCH_WORDS = "this bill is already in a batch at Airwallex that this company's records don't hold: they may have been restored from an earlier copy. Nothing is sent; a person compares the records with Airwallex first";
export const BATCHES_UNREAD = "Airwallex's batches could not be read in full, so Purser cannot tell whether this bill is already in one. Nothing is sent; try again in a few minutes, or a person looks at Airwallex";

const DEAD_BATCH = new Set(["CANCELLED", "FAILED"]);
/** Items Airwallex never books (src/executors/airwallexBatch.ts followAirwallexBatch closes them too). */
const DEAD_ITEM = new Set(["BOOKING_FAILED", "VALIDATION_FAILED"]);

/** What a batch says of whose it is, in its metadata at Airwallex: a fingerprint of the company's key, never the key. */
export const batchCompanyTag = (db: DB): string => sha256Hex(`purser:awx-batch-company:1:${companyKey(db)}`).slice(0, 32);

export interface HeldInBatch { batchId: string; status: string; requestId: string }

/** The first batch unknown to this ledger that holds one of these request ids, or null. `own`: a batch request id left out. Throws when not read in full. */
export async function lineInUnknownBatch(db: DB, batches: BatchTransferRail, requestIds: readonly string[], own?: string): Promise<HeldInBatch | null> {
  const ids = new Set(requestIds);
  const known = new Set((db.prepare("SELECT request_id FROM awx_batches WHERE status <> 'REFUSED'").all() as { request_id: string }[]).map((r) => r.request_id));
  const mine = batchCompanyTag(db);
  for (const b of await batches.listBatches()) {
    if (DEAD_BATCH.has(b.status) || known.has(b.requestId) || b.requestId === own || (b.metadata.purser_company ?? mine) !== mine) continue;
    const held = (await batches.listItems(b.id)).find((i) => ids.has(i.requestId) && !DEAD_ITEM.has(i.status));
    if (held) return { batchId: b.id, status: b.status, requestId: held.requestId };
  }
  return null;
}

/** A bill's request ids: the payment's own and the bill's next attempts. */
export const billRequestIds = (requestId: string): string[] => [requestId, ...laterAttemptIds(requestId)];

/**
 * Asked before an approved payment runs on its own. Held: the approval stays as it was, shown as blocked with the reason.
 * Asked before the first send only, as refuseIfLedgerBehind is: once the ledger holds the payout's row, a re-run looks up
 * and adopts that payout, and a listing that does not answer must not stand in its way.
 */
export async function refuseIfInUnknownBatch(db: DB, batches: BatchTransferRail | null, proposalId: string): Promise<void> {
  if (!batches) return;
  const p = db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS id FROM proposals WHERE proposal_id = ?").get(proposalId) as { id: string | null } | undefined;
  if (!p?.id || db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(p.id)) return;
  let held: HeldInBatch | null;
  try { held = await lineInUnknownBatch(db, batches, billRequestIds(p.id)); } catch (cause) {
    recordBlocked(db, proposalId, BATCHES_UNREAD, new Date(), "payment_unchecked");
    throw new Error(BATCHES_UNREAD, { cause });
  }
  if (!held) { recordLookupClear(db, proposalId, [{ check: "paid_before_restore", reason: IN_BATCH_WORDS }]); return; }
  audit(db, "awx-executor", "transfer.in_unknown_batch", p.id, { proposal_id: proposalId, request_id: held.requestId, awx_batch_id: held.batchId, status: held.status });
  recordBlocked(db, proposalId, IN_BATCH_WORDS, new Date(), "paid_before_restore");
  throw new Error(IN_BATCH_WORDS);
}
