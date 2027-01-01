// A batch that is never submitted any more and whose draft is still at Airwallex (30 Dec 2026). ./airwallexBatch.ts deletes the
// draft of a batch it refuses, but that is one more call: with Airwallex switched off, its answer lost or the process gone, the
// draft stayed, the batch ended FAILED, and its lines' payout rows stood SUBMITTING for good, their bills with them. So Purser
// Cloud's hourly reconciliation (src/engine/host.ts reconcile) finishes it, whenever Airwallex may be used again:
//
//   - a batch Purser refused (its record is DELETING), whatever its window;
//   - one that ended with its draft there and can run no more: over, and past the expiry inside its signed terms;
//   - one that ended the same way before Purser had Airwallex's id for it (its record is CREATING: the answer to its creation
//     was lost, or Airwallex was away). It is looked up by its request id. Found, with this batch's own hash: the id is kept,
//     and it is one of the second kind. Not found: never made, once two whole look-ups after that expiry, NEVER_SENT_APART_MS
//     apart, say so (as ../payouts/neverSent.ts closes one payout), and the bank holds no transfer of a later attempt of
//     its bills (one in another batch is looked for right before a bill is sent again).
//
// Read first, and deleted only while Airwallex says it is DRAFTING and it carries this batch's own hash; the record says
// DELETING before that is asked, so a lost answer is finished the next time. A draft that is gone closes as the refusal would
// have: the payout rows CANCELLED, the record REFUSED, every proposal NEEDS_REAPPROVAL, so each bill needs a new request and a
// new signature. A deleted batch is "not found" at Airwallex (docs/runs/2026-11-19-airwallex-coverage.md, call 6), and so is
// every batch at another account: notDeleted below tells the two apart, and until it can no bill is free. (No record shows
// whether a deleted batch stays in the list by request id, or whether a look-up finds a booked line's transfer.) A batch past its
// draft is said once and left to a person: its rows stay under way, so no bill in it is paid again. Nothing is created, added
// or submitted here.
import type { AwxBatch, BatchTransferRail } from "../airwallex/batchTransfers.js";
import type { AirwallexRail } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { closeAsStale, signedExpiry } from "../policy/approvals.js";
import { batchLinesOf } from "../policy/batchLines.js";
import { NEVER_SENT_APART_MS } from "../payouts/neverSent.js";
import { laterAttemptHeld, ledgerBehindWords } from "../payouts/requestId.js";
import { secureTimes } from "../time/secureClock.js";

/** What this needs of Airwallex: reads, and the deletion of a draft. */
export interface DraftRails {
  batches: Pick<BatchTransferRail, "getBatch" | "listItems" | "findBatchByRequestId" | "deleteBatch">;
  rail: Pick<AirwallexRail, "findTransferByRequestIdStrict" | "readPayee">;
}

interface Left { batch_id: string; request_id: string; awx_batch_id: string | null; status: "DELETING" | "DRAFTING" | "CREATING"; batch_sha256: string; detail_json: string | null; terms_json: string; expires_at: string }
export interface DraftLine { transfer_request_id: string; beneficiary_id: string }

/** This file's own words on a batch, by its id at Airwallex, or its request id while Purser has none: left to a person for good, or not known to be gone and asked about again. */
const LEFT = "awx_batch.draft_left", UNSURE = "awx_batch.draft_unsure";
/** Of one with no id: a whole look-up found nothing, and the second did too. */
const NOT_AT_BANK = "awx_batch.not_at_bank", NEVER_MADE = "awx_batch.never_made";
/** Of the batch's proposal: it ended, and nothing runs it now. */
const ENDED = "('FAILED', 'EXPIRED', 'NEEDS_REAPPROVAL')";

/** The batches whose draft is still to be looked up or deleted, or will be once their window is over. One left to a person is not among them. */
export function draftsLeft(db: DB): Left[] {
  return db.prepare(`SELECT a.batch_id, a.request_id, a.awx_batch_id, a.status, a.batch_sha256, a.detail_json, p.terms_json, p.expires_at FROM awx_batches a JOIN proposals p ON p.proposal_id = a.batch_id
    WHERE ((a.status = 'DELETING' AND a.awx_batch_id IS NOT NULL) OR (a.status IN ('DRAFTING', 'CREATING') AND p.status IN ${ENDED}))
      AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.event = '${LEFT}' AND l.subject = COALESCE(a.awx_batch_id, a.request_id)) ORDER BY a.rowid`).all() as Left[];
}

/** Whether this is Airwallex's own "not found", by its status and its code: no answer, and any other one, says nothing. */
export const notFoundThere = (e: unknown): boolean => { const x = e as { status?: unknown; code?: unknown } | null; return x?.status === 404 && x.code === "not_found"; };

/**
 * Why a batch that is no draft at Airwallex any more is not known to be a deleted one, or null when it is. `there`: as Airwallex
 * shows it by its id, or null for "not found". Asked only of a batch that is never submitted any more. Deleted: cancelled there,
 * or neither found by its id nor listed under its request id; no line has a transfer; and the account that answers is the one
 * it was made at, for that one has a payee of the batch. The payee is what tells "deleted" from "another account", which finds
 * no batch and no transfer either. `final`: a person's, and not asked about again. A look-up that fails throws.
 */
export async function notDeleted(rails: DraftRails, requestId: string, lines: readonly DraftLine[], there: AwxBatch | null): Promise<{ why: string; final: boolean } | null> {
  const shown = there ?? await rails.batches.findBatchByRequestId(requestId);
  if (shown && shown.status !== "CANCELLED") return { why: `Airwallex does not find this batch by its id, and still lists it (${shown.status})`, final: false };
  const booked = shown ? (await rails.batches.listItems(shown.id)).find((i) => i.transferId)?.requestId : undefined;
  if (booked) return { why: `at Airwallex this batch is cancelled, and its line ${booked} has a transfer`, final: true };
  for (const l of lines) {
    if (await rails.rail.findTransferByRequestIdStrict(l.transfer_request_id)) return { why: `at Airwallex this batch is gone, and its line ${l.transfer_request_id} has a transfer`, final: true };
  }
  for (const id of new Set(lines.map((l) => l.beneficiary_id))) {
    try { await rails.rail.readPayee(id); return null; } catch (e) { if ((e as { status?: unknown } | null)?.status !== 404) throw e; }
  }
  return { why: "Airwallex finds neither this batch nor any of its payees: another account may be answering", final: false };
}

/** When a batch with no id was first looked up and not found, written down now if this is that time. One from while a clock ran ahead counts for nothing. */
function firstNotThere(db: DB, b: Left, at: Date, now: Date): string {
  const first = db.prepare("SELECT json_extract(payload_json, '$.at') AS at FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.at') <= ? ORDER BY seq LIMIT 1").get(NOT_AT_BANK, b.request_id, at.toISOString()) as { at: string } | undefined;
  if (!first) audit(db, "awx-executor", NOT_AT_BANK, b.request_id, { batch_id: b.batch_id, request_id: b.request_id, at: at.toISOString() }, now);
  return first?.at ?? at.toISOString();
}

/**
 * That a line's payout was closed because of its Airwallex batch, under its own request id: a line has no transfer whose status says it. It is
 * Purser's word about the batch, and no proof that the bank has nothing under that id (../payouts/goesUpAs.ts).
 */
export const CLOSED_WITH_BATCH = "transfer.closed_with_batch";
export function noteClosedWithBatch(db: DB, batchId: string, requestId: string, how: string, now: Date): void {
  const p = db.prepare("SELECT l.proposal_id FROM batch_lines l JOIN proposals p ON p.proposal_id = l.proposal_id WHERE l.batch_id = ? AND json_extract(p.terms_json, '$.transfer_request_id') = ?").get(batchId, requestId) as { proposal_id: string } | undefined;
  audit(db, "awx-executor", CLOSED_WITH_BATCH, requestId, { request_id: requestId, proposal_id: p?.proposal_id ?? null, batch_id: batchId, how }, now);
}

/** A refused batch's record and its lines' payouts, once its draft is gone: nothing of it was paid, and nothing can be. */
export function closeRefusedBatch(db: DB, batchId: string, requestIds: readonly string[], now: Date, how: "READ_BACK_DIFFERS" | "closed_unsent" = "READ_BACK_DIFFERS"): void {
  db.transaction(() => {
    for (const id of requestIds) {
      const open = !!db.prepare("SELECT 1 FROM transfers WHERE request_id = ? AND transfer_id IS NULL AND status <> 'CANCELLED'").get(id);
      db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL").run(how, now.toISOString(), id);
      if (open) noteClosedWithBatch(db, batchId, id, how, now);
    }
    db.prepare("UPDATE awx_batches SET status = 'REFUSED', updated_at = ? WHERE batch_id = ?").run(now.toISOString(), batchId);
  }).immediate();
}

/** Deletes those drafts and closes their batches; answers which. One Airwallex does not answer for is asked about again the next time. */
export async function finishDrafts(db: DB, rails: DraftRails, now: Date): Promise<string[]> {
  const done: string[] = [], { batches } = rails;
  for (const b of draftsLeft(db)) {
    // The earlier of the clocks: one that runs ahead ends no batch that a person may still try again.
    const at = secureTimes(db, now).waiting;
    if (b.status !== "DELETING" && !(Date.parse(signedExpiry(b)) <= at.getTime())) continue;
    const signed = batchLinesOf(db, b.batch_id).map((l) => ({ ...(JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { terms_json: string }).terms_json) as DraftLine), proposal_id: l.proposal_id }));
    const why = said(b.detail_json) ?? "it ended before it was submitted, and the time to pay it has passed";
    /** Only as it was read, and still ended: one begun or sent since is left alone. */
    const move = (set: string, ...values: (string | null)[]): boolean => db.prepare(`UPDATE awx_batches SET ${set}, updated_at = ? WHERE batch_id = ? AND status = ? AND awx_batch_id IS ? AND (status = 'DELETING' OR EXISTS (SELECT 1 FROM proposals p WHERE p.proposal_id = batch_id AND p.status IN ${ENDED}))`)
      .run(...values, now.toISOString(), b.batch_id, b.status, b.awx_batch_id).changes === 1;
    const deleting = () => move("status = 'DELETING', detail_json = ?", b.detail_json ?? JSON.stringify({ differences: [why] }));
    let is = "not found", first = "", doubt: Awaited<ReturnType<typeof notDeleted>> = null;
    try {
      const there = b.awx_batch_id ? await batches.getBatch(b.awx_batch_id).catch((e: unknown) => { if (notFoundThere(e)) return null; throw e; }) : await batches.findBatchByRequestId(b.request_id) ?? null;
      if (there) is = there.status;
      if (there && !b.awx_batch_id && there.metadata.approval_sha256 === b.batch_sha256) {
        // Kept before anything is deleted: with that answer lost, it is known by its id the next time.
        if (!move("awx_batch_id = ?, status = 'DRAFTING'", there.id)) continue;
        audit(db, "awx-executor", "awx_batch.adopted", there.id, { batch_id: b.batch_id, request_id: b.request_id }, now);
        b.awx_batch_id = there.id; b.status = "DRAFTING";
      }
      if (there && !(there.id === b.awx_batch_id && there.metadata.approval_sha256 === b.batch_sha256 && (is === "DRAFTING" || is === "CANCELLED"))) {
        doubt = { why: "Purser does not submit this batch any more, and at Airwallex it is not a draft, or not this batch: a person looks at it there", final: true };
      } else if (is !== "DRAFTING") doubt = await notDeleted(rails, b.request_id, signed, there);
      if (!doubt && !b.awx_batch_id) {
        first = firstNotThere(db, b, at, now);
        if (!(at.getTime() - Date.parse(first) >= NEVER_SENT_APART_MS)) continue;
        for (const l of signed) { const later = await laterAttemptHeld(rails.rail, l.transfer_request_id); if (later) { doubt = { why: ledgerBehindWords(later), final: true }; break; } }
      } else if (!doubt) {
        // Before the deletion is asked: with its answer lost, "not found" the next time is this one.
        if (!deleting()) continue;
        if (is === "DRAFTING") await batches.deleteBatch(b.awx_batch_id!);
      }
    } catch { continue; } // off, or no answer: nothing is known, and no bill is free
    const subject = b.awx_batch_id ?? b.request_id;
    if (doubt) {
      const event = doubt.final ? LEFT : UNSURE;
      if (!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(event, subject)) audit(db, "awx-executor", event, subject, { batch_id: b.batch_id, status: is, reason: `${doubt.why}. Nothing was sent or deleted now, and no bill in it is free` }, now);
      continue;
    }
    if (!db.transaction((): boolean => {
      const made = b.awx_batch_id !== null;
      if (!made && !deleting()) return false;
      closeRefusedBatch(db, b.batch_id, signed.map((l) => l.transfer_request_id), now, made ? "READ_BACK_DIFFERS" : "closed_unsent");
      if (made) audit(db, "awx-executor", "awx_batch.refused_and_deleted", subject, { batch_id: b.batch_id, reason: is === "DRAFTING" ? "its draft was still at Airwallex; deleted while DRAFTING, nothing submitted" : "its draft is gone at Airwallex, and nothing was submitted", differences: [why] }, now);
      else audit(db, "awx-executor", NEVER_MADE, subject, { batch_id: b.batch_id, request_id: b.request_id, reason: "Airwallex was asked twice and has neither this batch nor a payout of its lines", looked_up_at: [first, at.toISOString()], approval_sha256: b.batch_sha256 }, now);
      for (const id of [...signed.map((l) => l.proposal_id), b.batch_id]) closeAsStale(db, id, { error: `refused before submit: ${why}`, awx_batch_id: b.awx_batch_id, batch_id: b.batch_id }, { resuming: true }, now);
      return true;
    }).immediate()) continue;
    done.push(b.batch_id);
  }
  return done;
}

/** Why the batch was refused, as the refusal wrote it down. */
function said(detail: string | null): string | null {
  const d = (JSON.parse(detail ?? "{}") as { differences?: unknown }).differences;
  return Array.isArray(d) && d.length ? d.map(String).join("; ").slice(0, 280) : null;
}
