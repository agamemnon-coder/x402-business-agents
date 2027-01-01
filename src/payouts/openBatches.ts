// Whether a bill already sits in a batch at Airwallex that this ledger does not know (an outside reading, 24 Dec 2026).
// A submitted batch waits there IN_APPROVAL and holds no transfer yet, so the look-up of transfers by request id
// (./requestId.ts laterAttemptHeld) finds nothing: a ledger restored to an earlier point made a second batch of the same
// bills, and approving both paid them twice. So before a batch is made, before a payment is sent on its own and before a
// failed one is replaced (src/executors/replaceFailed.ts), every batch is listed, and the items of each one this ledger does
// not know are compared with the bill's request ids, those of its payouts this ledger closed as never sent among them.
//
// Read:    also a batch that is booked (no committed record shows its transfers under the items' request ids), rejected
//          or recalled (a person can submit it again in Airwallex's web app), or in a status not known here.
// Skipped: CANCELLED and FAILED, which pay nothing; one in this ledger, whose lines are tied to it already
//          (src/policy/awxBatchLink.ts); one that says it is another company's (its request ids come from another key).
// A listing that fails or is not whole is no answer: nothing is sent, a person looks.
// Once:    a line that was found in such a batch is written down, and that is over only by that batch's own word
//          (heldInUnknownBatches); a batch that is not in the list any more may have paid it.

import type { AwxBatch, BatchTransferRail } from "../airwallex/batchTransfers.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { recordBlocked, recordLookupClear } from "../policy/blocked.js";
import { hashFirst } from "../policy/hashFirst.js";
import { unansweredPutBack } from "./sentBeforeRestore.js";
import { closedRequestIds, companyKey, laterAttemptIds, type PayoutBill } from "./requestId.js";

/** What was said of it until 1 Jan 2027, in ledgers that hold such a stop still: a clear look-up ends that too. */
const IN_BATCH_WORDS = "this bill is already in a batch at Airwallex that this company's records don't hold: they may have been restored from an earlier copy. Nothing is sent; a person compares the records with Airwallex first";
export const BATCHES_UNREAD = "Airwallex's batches could not be read in full, so Purser cannot tell whether this bill is already in one. Nothing is sent; try again in a few minutes, or a person looks at Airwallex";

const DEAD_BATCH = new Set(["CANCELLED", "FAILED"]);
/** Items Airwallex never books (src/executors/airwallexBatch.ts followAirwallexBatch closes them too). */
const DEAD_ITEM = new Set(["BOOKING_FAILED", "VALIDATION_FAILED"]);
/** Not submitted yet: a person can still put a line right that failed its validation, and submit it. */
const DRAFT = "DRAFTING";

/** What a batch says of whose it is, in its metadata at Airwallex: a fingerprint of the company's key, never the key. */
export const batchCompanyTag = (db: DB): string => sha256Hex(`purser:awx-batch-company:1:${companyKey(db)}`).slice(0, 32);

export interface HeldInBatch { batchId: string; status: string; requestId: string }

export const IN_UNKNOWN_BATCH = "transfer.in_unknown_batch", UNKNOWN_BATCH_OVER = "transfer.unknown_batch_over";
const WHAT_THEN = "Look up that batch there. Did it pay this bill? Close the bill as paid another way. Was it cancelled? Pay the bill again. Both once this payment is cancelled or over.";
/** Of a line that is in such a batch now, and of one that was and is not seen to have ended with nothing paid. One text for each batch, so that its end ends exactly this finding (recordLookupClear). In Dutch: cloud/src/afterSign.ts. */
export const listedWords = (batchId: string): string => `this bill is in batch ${batchId} at Airwallex, which is not in these records, and may be paid there. ${WHAT_THEN}`;
export const notedWords = (batchId: string): string => `this bill may have been paid in batch ${batchId} at Airwallex, which is not in these records. ${WHAT_THEN}`;
/** The batch that such a reason names, for a page that says it in its own words, or null. */
export const batchNamed = (reason: string): string | null => /this bill (?:is|may have been paid) in batch (\S+) at Airwallex, which is not in these records/.exec(reason)?.[1] ?? null;

export interface NotedBatch extends HeldInBatch { /** The payment it was found for: its own request id, which the batch may hold under a later one of the bill. */ of: string }
/**
 * What was written down of a batch this ledger does not know and is not over: which of a bill's request ids it holds. Read by the sending below and by
 * what tells where a payout stands (./goesUpAs.ts), so that neither goes on where the other stops. An end counts for the batch that it names. A batch
 * that this ledger holds itself since is followed as its own (src/executors/airwallexBatch.ts).
 */
export function notedBatches(db: DB, requestIds?: readonly string[]): NotedBatch[] {
  const of = new Map<string, NotedBatch>(), ids = requestIds && new Set(requestIds);
  for (const r of db.prepare(`SELECT event, subject, json_extract(payload_json, '$.request_id') AS id, json_extract(payload_json, '$.awx_batch_id') AS batch, json_extract(payload_json, '$.status') AS status
      FROM audit_log WHERE event IN ('${IN_UNKNOWN_BATCH}', '${UNKNOWN_BATCH_OVER}') ORDER BY seq`).all() as { event: string; subject: string; id: string | null; batch: string | null; status: string | null }[]) {
    if (!r.id || !r.batch || ids && !ids.has(r.id)) continue;
    if (r.event === IN_UNKNOWN_BATCH) of.set(JSON.stringify([r.id, r.batch, r.subject]), { batchId: r.batch, status: String(r.status), requestId: r.id, of: r.subject });
    else for (const [k, n] of of) if (n.requestId === r.id && n.batchId === r.batch) of.delete(k);
  }
  if (!of.size) return [];
  const own = db.prepare("SELECT 1 FROM awx_batches WHERE awx_batch_id = ?");
  return [...of.values()].filter((n) => !own.get(n.batchId));
}

/** The batch that asks (src/executors/airwallexBatch.ts): its request id, and the batch that Airwallex has under it, when it was found. Only that one is this batch itself, and is adopted; never another is made beside one that it does not find. */
export interface OwnBatch { requestId: string; found: AwxBatch | undefined }
const isOwn = (own: OwnBatch | undefined, b: AwxBatch): boolean => !!own?.found && b.requestId === own.requestId && b.id === own.found.id && b.status === own.found.status;

/** What a noted batch says of this line when it is read by its own id now: over, this batch itself, or null, which is no end. `itself`: it carries the request id of the batch that asks. */
async function endOf(batches: BatchTransferRail, n: HeldInBatch, mine: string, own: OwnBatch | undefined): Promise<{ end: "over" | "own" | null; itself?: boolean }> {
  try {
    const b = await batches.getBatch(n.batchId);
    if (b?.id !== n.batchId || (b.metadata.purser_company ?? mine) !== mine) return { end: null };
    const itself = !!own && b.requestId === own.requestId; if (isOwn(own, b)) return { end: "own" };
    const items = await batches.listItems(n.batchId), line = items.filter((i) => i.requestId === n.requestId), paid = line.some((i) => i.transferId !== null || i.status === "BOOKED");
    if (DEAD_BATCH.has(b.status)) return { end: paid ? null : "over", itself };
    // Not ended as a whole: only its line, read among all of them, as one that is never booked. In a draft a line can still be put right, and a batch that does not say how many it has is not read in full.
    return { end: b.status !== DRAFT && !paid && line.length > 0 && line.every((i) => DEAD_ITEM.has(i.status)) && b.totalItemCount !== null && items.length >= b.totalItemCount ? "over" : null, itself };
  } catch { return { end: null }; }
}

/** A payment that is about to go, or a line of a batch that is: `all`, its bill's request ids (billRequestIds). */
export interface AskedLine { proposalId: string; requestId: string; all: readonly string[] }
export interface HeldLine { proposalId: string; requestId: string; held: HeldInBatch; /** It is in such a batch as that is listed now; else it was, and no end of it can be seen. */ listed: boolean; /** That is the batch that asks, sent before and not found under its request id: no other is made. */ itself: boolean }

/**
 * Which of these lines a batch at Airwallex holds that this ledger does not know: the one question before anything of a bill is sent. Found in the
 * list, or noted before and not over: a noted batch is over for a line only when that batch itself, read by its own id, is CANCELLED or FAILED, or says
 * that it never books that line. One that is not listed any more, is not found, does not answer, or answers as another batch or another company's is not
 * over; and what the list says and what its own read says count as the worse of the two. Each find and each end is written down. A line that nobody
 * noted costs the list and the lines of the unknown batches in it, and nothing more. `own`: the batch that asks; where it was found it is left out. Throws
 * when the list or a batch in it is not read in full. `batches` null: none can be read here, so only what was noted is known.
 */
export async function heldInUnknownBatches(db: DB, batches: BatchTransferRail | null, lines: readonly AskedLine[], o: { own?: OwnBatch; now?: Date } = {}): Promise<HeldLine[]> {
  const ids = new Set(lines.flatMap((l) => l.all)), mine = batchCompanyTag(db), listed: (HeldInBatch & { itself: boolean })[] = [];
  const known = new Set((db.prepare("SELECT request_id FROM awx_batches WHERE status <> 'REFUSED'").all() as { request_id: string }[]).map((r) => r.request_id)); if (o.own) known.delete(o.own.requestId);
  for (const b of batches ? await batches.listBatches() : []) {
    if (DEAD_BATCH.has(b.status) || known.has(b.requestId) || o.own?.found && b.id === o.own.found.id || (b.metadata.purser_company ?? mine) !== mine) continue;
    for (const i of await batches!.listItems(b.id)) if (ids.has(i.requestId) && (b.status === DRAFT || !DEAD_ITEM.has(i.status))) listed.push({ batchId: b.id, status: b.status, requestId: i.requestId, itself: b.requestId === o.own?.requestId });
  }
  const same = (a: HeldInBatch, b: HeldInBatch) => a.batchId === b.batchId && a.requestId === b.requestId, left: (HeldInBatch & { itself: boolean })[] = [];
  for (const n of notedBatches(db, [...ids]).filter((x, k, all) => all.findIndex((y) => same(x, y)) === k)) {
    if (listed.some((l) => same(l, n))) continue;
    const { end, itself } = batches ? await endOf(batches, n, mine, o.own) : { end: null, itself: false };
    if (end === "over") audit(db, "awx-executor", UNKNOWN_BATCH_OVER, n.requestId, { request_id: n.requestId, awx_batch_id: n.batchId }, o.now);
    else if (end !== "own") left.push({ ...n, itself: itself === true });
  }
  return lines.flatMap(({ proposalId, requestId, all }) => {
    const now = listed.filter((h) => all.includes(h.requestId)), before = left.filter((h) => all.includes(h.requestId));
    for (const h of now) noteInUnknownBatch(db, proposalId, requestId, h, o.now);
    const held = now[0] ?? before[0]; return held ? [{ proposalId, requestId, held, listed: now.length > 0, itself: [...now, ...before].some((h) => h.itself) }] : [];
  });
}
/** What a person reads of a line that is held. */
export const heldWords = (h: HeldLine): string => (h.listed ? listedWords : notedWords)(h.held.batchId);

/** Written once for a payment while it stays the same. */
function noteInUnknownBatch(db: DB, proposalId: string, requestId: string, held: HeldInBatch, now?: Date): void {
  if (notedBatches(db, [held.requestId]).some((n) => n.of === requestId && n.batchId === held.batchId && n.status === held.status)) return;
  audit(db, "awx-executor", IN_UNKNOWN_BATCH, requestId, { proposal_id: proposalId, request_id: held.requestId, awx_batch_id: held.batchId, status: held.status }, now);
}

/** A bill's request ids: the payment's own, the bill's next attempts, and its payouts this ledger closed, also one whose transfer ended: a batch that waits may hold it all the same. */
export const billRequestIds = (db: DB, bill: PayoutBill, requestId: string): string[] => [requestId, ...laterAttemptIds(requestId), ...closedRequestIds(db, bill)];

/**
 * Asked before an approved payment runs on its own. Held: the approval stays as it was, shown as blocked with the reason.
 * Asked before the first send only, as refuseIfLedgerBehind is: once the ledger holds the payout's row, a re-run looks up
 * and adopts that payout, and a listing that does not answer must not stand in its way. A row put back after a restore
 * (./sentBeforeRestore.ts) is no send of this ledger's own and may have gone out in such a batch: for it the batches are
 * read, and so for a bill of which that was noted before. The signed hash comes before it: changed terms reach nothing outside Purser, this listing included.
 */
export async function refuseIfInUnknownBatch(db: DB, batches: BatchTransferRail | null, proposalId: string): Promise<void> {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as PayoutBill & { transfer_request_id?: string };
  const id = t.transfer_request_id, ids = id ? billRequestIds(db, t, id) : [], noted = notedBatches(db, ids).length > 0;
  if (!batches && !noted) return;
  hashFirst(db, proposalId);
  if (!id || !noted && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(id) && !unansweredPutBack(db, id)) return;
  let held: HeldLine | undefined;
  try { [held] = await heldInUnknownBatches(db, batches, [{ proposalId, requestId: id, all: ids }]); } catch (cause) {
    recordBlocked(db, proposalId, BATCHES_UNREAD, new Date(), "payment_unchecked");
    throw new Error(BATCHES_UNREAD, { cause });
  }
  if (held) { recordBlocked(db, proposalId, heldWords(held), new Date(), "paid_before_restore"); throw new Error(heldWords(held)); }
  const were = (db.prepare(`SELECT DISTINCT json_extract(payload_json, '$.awx_batch_id') AS b FROM audit_log WHERE event = '${IN_UNKNOWN_BATCH}' AND json_extract(payload_json, '$.proposal_id') = ?`).all(proposalId) as { b: string | null }[]).flatMap((r) => r.b ?? []);
  recordLookupClear(db, proposalId, [IN_BATCH_WORDS, ...were.flatMap((b) => [listedWords(b), notedWords(b)])].map((reason) => ({ check: "paid_before_restore", reason })));
}
/** The same for a file for the company's own bank, before it is begun: asked only of a bill that was noted in such a batch. */
export async function refuseFileIfInUnknownBatch(db: DB, batches: (() => Promise<BatchTransferRail | null>) | undefined, proposalId: string): Promise<void> {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as PayoutBill & { transfer_request_id?: string };
  if (t.transfer_request_id && notedBatches(db, billRequestIds(db, t, t.transfer_request_id)).length) await refuseIfInUnknownBatch(db, batches ? await batches().catch(() => null) : null, proposalId);
}
