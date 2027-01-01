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

/** Each payment that was ever found in such a batch, by its own request id, and whether one still has it: for what is told of a payment that has no payout here (./goesUpAs.ts). */
export function everInUnknownBatch(db: DB): { of: string; proposalId: string; status: string; at: string; open: boolean }[] {
  const open = new Set(notedBatches(db).map((n) => n.of)), out = new Map<string, { of: string; proposalId: string; status: string; at: string; open: boolean }>();
  // Found before this ledger had the payment: the one it got since under that id.
  const since = db.prepare("SELECT proposal_id AS p FROM proposals WHERE json_extract(terms_json, '$.transfer_request_id') = ? ORDER BY rowid DESC LIMIT 1");
  for (const r of db.prepare(`SELECT subject, ts, json_extract(payload_json, '$.proposal_id') AS p, json_extract(payload_json, '$.status') AS status FROM audit_log WHERE event = '${IN_UNKNOWN_BATCH}' ORDER BY seq`).all() as { subject: string; ts: string; p: string | null; status: string | null }[]) {
    const proposalId = r.p ?? (since.get(r.subject) as { p: string } | undefined)?.p;
    if (proposalId) out.set(r.subject, { of: r.subject, proposalId, status: String(r.status), at: r.ts, open: open.has(r.subject) });
  }
  return [...out.values()];
}

/** The batch that asks (src/executors/airwallexBatch.ts): its request id, and the batch that Airwallex has under it, when it was found. Only that one is this batch itself, and is adopted; never another is made beside one that it does not find. */
export interface OwnBatch { requestId: string; found: AwxBatch | undefined }
const isOwn = (own: OwnBatch | undefined, b: AwxBatch): boolean => !!own?.found && b.requestId === own.requestId && b.id === own.found.id && b.status === own.found.status;

type Item = Awaited<ReturnType<BatchTransferRail["listItems"]>>[number];
const paidIn = (i: Item): boolean => i.transferId !== null || i.status === "BOOKED";
/** Whether this batch pays this item, or still may: in a draft a line can still be put right, and what was booked stays so however its batch ended. */
const holds = (b: AwxBatch, i: Item): boolean => paidIn(i) || !DEAD_BATCH.has(b.status) && (b.status === DRAFT || !DEAD_ITEM.has(i.status));

/** A noted batch as it is read by its own id now, or null, which ends nothing: no answer, or another batch or another company's. `own`: the batch that asks, adopted. `itself`: it carries that one's request id. */
async function readNoted(batches: BatchTransferRail, batchId: string, mine: string, own: OwnBatch | undefined): Promise<{ b: AwxBatch; items: Item[]; own: boolean; itself: boolean } | null> {
  try {
    const b = await batches.getBatch(batchId);
    if (b?.id !== batchId || (b.metadata.purser_company ?? mine) !== mine) return null;
    if (isOwn(own, b)) return { b, items: [], own: true, itself: false };
    return { b, items: await batches.listItems(batchId), own: false, itself: !!own && b.requestId === own.requestId };
  } catch { return null; }
}
/** Whether a batch that was read is over for a line that was noted in it: ended as a whole with that line not paid, or, read in full, with that line as one that is never booked. */
function overFor(r: { b: AwxBatch; items: Item[] }, requestId: string): boolean {
  const line = r.items.filter((i) => i.requestId === requestId);
  if (line.some((i) => holds(r.b, i))) return false;
  return DEAD_BATCH.has(r.b.status) || r.b.status !== DRAFT && line.length > 0 && r.b.totalItemCount !== null && r.items.length >= r.b.totalItemCount;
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
 *
 * What such a batch is seen to hold counts for every bill, not only for the one that was asked after: each line of it that is asked now is held, and each
 * other one is written down, so that no later payment of this ledger sends what an earlier look has seen.
 */
export async function heldInUnknownBatches(db: DB, batches: BatchTransferRail | null, lines: readonly AskedLine[], o: { own?: OwnBatch; now?: Date } = {}): Promise<HeldLine[]> {
  const ids = new Set(lines.flatMap((l) => l.all)), mine = batchCompanyTag(db), listed: Seen[] = [], left: Seen[] = [], before = notedBatches(db);
  const known = new Set((db.prepare("SELECT request_id FROM awx_batches WHERE status <> 'REFUSED'").all() as { request_id: string }[]).map((r) => r.request_id)); if (o.own) known.delete(o.own.requestId);
  const same = (a: HeldInBatch, b: HeldInBatch) => a.batchId === b.batchId && a.requestId === b.requestId;
  /** Every line this batch holds: the asked ones to `to`, the others written down. */
  const see = (b: AwxBatch, items: readonly Item[], to: Seen[]): void => {
    const itself = b.requestId === o.own?.requestId, rest: HeldInBatch[] = [];
    for (const i of items) if (holds(b, i)) {
      const h = { batchId: b.id, status: b.status, requestId: i.requestId };
      if (!ids.has(i.requestId)) rest.push(h); else if (![...listed, ...left].some((l) => same(l, h))) to.push({ ...h, itself, seen: true });
    }
    noteOthers(db, rest.filter((h) => !before.some((n) => same(n, h))), b.metadata.purser_company === mine, o.now);
  };
  for (const b of batches ? await batches.listBatches() : []) {
    if (DEAD_BATCH.has(b.status) || known.has(b.requestId) || o.own?.found && b.id === o.own.found.id || (b.metadata.purser_company ?? mine) !== mine) continue;
    see(b, await batches!.listItems(b.id), listed);
  }
  const asked = before.filter((n, k) => ids.has(n.requestId) && before.findIndex((y) => same(n, y)) === k && !listed.some((l) => same(l, n)));
  for (const batchId of new Set(asked.map((n) => n.batchId))) {
    const r = batches ? await readNoted(batches, batchId, mine, o.own) : null; if (r?.own) continue;
    // Each line that was noted in it, asked now or not: it was read once, for all of them.
    for (const n of before.filter((x, k) => x.batchId === batchId && before.findIndex((y) => same(x, y)) === k)) {
      if (r && overFor(r, n.requestId)) { if (!listed.some((l) => same(l, n))) audit(db, "awx-executor", UNKNOWN_BATCH_OVER, n.requestId, { request_id: n.requestId, awx_batch_id: n.batchId }, o.now); }
      else if (asked.includes(n)) left.push({ batchId, status: n.status, requestId: n.requestId, itself: r?.itself === true });
    }
    if (r) see(r.b, r.items, left);
  }
  return lines.flatMap(({ proposalId, requestId, all }) => {
    const now = listed.filter((h) => all.includes(h.requestId)), was = left.filter((h) => all.includes(h.requestId));
    for (const h of [...now, ...was]) if (h.seen) noteInUnknownBatch(db, proposalId, requestId, h, o.now);
    const held = now[0] ?? was[0]; return held ? [{ proposalId, requestId, held, listed: now.length > 0, itself: [...now, ...was].some((h) => h.itself) }] : [];
  });
}
/** A line of a batch: the batch that asks (`itself`), and read in it now, not only noted before (`seen`). */
type Seen = HeldInBatch & { itself: boolean; seen?: true };
/** What a person reads of a line that is held. */
export const heldWords = (h: HeldLine): string => (h.listed ? listedWords : notedWords)(h.held.batchId);

/** Written once for a payment while it stays the same. */
function noteInUnknownBatch(db: DB, proposalId: string, requestId: string, held: HeldInBatch, now?: Date): void {
  if (notedBatches(db, [held.requestId]).some((n) => n.of === requestId && n.batchId === held.batchId && n.status === held.status)) return;
  audit(db, "awx-executor", IN_UNKNOWN_BATCH, requestId, { proposal_id: proposalId, request_id: held.requestId, awx_batch_id: held.batchId, status: held.status }, now);
}

/** Lines of such a batch that nobody asked after, under the payment that carries the request id; where this ledger has none, as after it was put back to an earlier copy, under the id itself: of a batch that says it is this company's, or an id in the shape that only Purser derives (./requestId.ts). */
const DERIVED = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function noteOthers(db: DB, held: readonly HeldInBatch[], ours: boolean, now?: Date): void {
  if (!held.length) return;
  const of = new Map((db.prepare("SELECT proposal_id AS p, json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals ORDER BY rowid").all() as { p: string; r: string | null }[]).map((x) => [x.r, x.p]));
  for (const h of held) {
    const p = of.get(h.requestId); if (!p && !ours && !DERIVED.test(h.requestId)) continue;
    audit(db, "awx-executor", IN_UNKNOWN_BATCH, h.requestId, { proposal_id: p ?? null, request_id: h.requestId, awx_batch_id: h.batchId, status: h.status }, now);
  }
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
