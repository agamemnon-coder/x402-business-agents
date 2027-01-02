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
// Whole:   no whole answer is no answer: a list that fails, a batch that shows fewer lines than it says it has, and a noted batch whose own read fails.
//          Then nothing is sent. A noted batch that Airwallex does not find any more says nothing of its other lines: all that was signed with one waits.
// Once:    a line that was found in such a batch is written down, and that is over only by that batch's own word
//          (heldInUnknownBatches); a batch that is not in the list any more may have paid it.

import { type AwxBatch, type BatchTransferRail, notFoundThere } from "../airwallex/batchTransfers.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { recordBlocked, recordLookupClear } from "../policy/blocked.js";
import { hashFirst } from "../policy/hashFirst.js";
import { unansweredPutBack } from "./sentBeforeRestore.js";
import { closedRequestIds, companyKey, laterAttemptIds, type PayoutBill } from "./requestId.js";

/** What was said of it until 1 Jan 2027, in ledgers that hold such a stop still: a clear look-up ends that too. */
const IN_BATCH_WORDS = "this bill is already in a batch at Airwallex that this company's records don't hold: they may have been restored from an earlier copy. Nothing is sent; a person compares the records with Airwallex first";
/** No whole answer about the batches at Airwallex: nothing is sent, and it may be asked again inside the signed time. Its words name the batch, why, and what a person can do. In Dutch: cloud/src/afterSign.ts. */
export class BatchesUnread extends Error {}
const LIST_UNREAD = "Airwallex's batches could not be read in full, so Purser cannot tell whether this bill is already in one. Nothing is sent. Try again in a few minutes. Does it stay like this? Ask whoever manages your Airwallex account to look.";
export const batchUnreadWords = (batch: string, why: string): string => `batch ${batch} at Airwallex could not be read in full (${why}), so Purser cannot tell whether this bill is in it. Nothing is sent. Try again in a few minutes. Does it stay like this? Open that batch there. Is this bill in it? Do not pay it again. Is it not? Cancel this payment, and pay the bill from your own bank.`;
/** What is said of a look that failed, whatever it failed on. */
export const unreadWords = (e: unknown): string => (e instanceof BatchesUnread ? e.message : LIST_UNREAD);
/** Why a read of one batch failed, in a few words. */
const whyUnread = (e: unknown): string => { const s = (e as { status?: unknown } | null)?.status; return s === 401 || s === 403 ? `Airwallex does not let Purser see it, ${s}` : typeof s === "number" ? `Airwallex answered with error ${s}` : "Airwallex did not answer"; };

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
/** Of a payment that was signed with one which was found in such a batch, or is that one, where Airwallex does not find the batch any more: it may have held this one too. */
export const goneWords = (batchId: string): string => `this bill may have been paid in batch ${batchId}, which Airwallex does not find any more. Nothing is sent of what was signed with it. Look in your bank first. Was it paid? Close the bill as paid another way. Was it not? Cancel this payment, pay the bill from your own bank, and close it in the same way.`;
/** The batch that such a reason names, for a page that says it in its own words, or null. */
export const batchNamed = (reason: string): string | null => /this bill (?:is|may have been paid) in batch (\S+?)(?: at Airwallex, which is not in these records|, which Airwallex does not find any more)/.exec(reason)?.[1] ?? null;

export interface NotedBatch extends HeldInBatch { /** Not seen in it: it was signed with one that was, and the batch was not found any more. */ maybe: boolean; /** All lines of that batch were read then, after it was submitted: none can be unknown. */ whole: boolean; proposalId: string | null; /** The payment it was found for: its own request id, which the batch may hold under a later one of the bill. */ of: string }
/**
 * What was written down of a batch this ledger does not know and is not over: which of a bill's request ids it holds. Read by the sending below and by
 * what tells where a payout stands (./goesUpAs.ts), so that neither goes on where the other stops. An end counts for the batch that it names. A batch
 * that this ledger holds itself since is followed as its own (src/executors/airwallexBatch.ts).
 */
export function notedBatches(db: DB, requestIds?: readonly string[]): NotedBatch[] {
  const of = new Map<string, NotedBatch>(), ids = requestIds && new Set(requestIds);
  for (const r of db.prepare(`SELECT event, subject, json_extract(payload_json, '$.request_id') AS id, json_extract(payload_json, '$.awx_batch_id') AS batch, json_extract(payload_json, '$.status') AS status, json_extract(payload_json, '$.maybe') AS maybe, json_extract(payload_json, '$.whole') AS whole, json_extract(payload_json, '$.proposal_id') AS proposal
      FROM audit_log WHERE event IN ('${IN_UNKNOWN_BATCH}', '${UNKNOWN_BATCH_OVER}') ORDER BY seq`).all() as { event: string; subject: string; id: string | null; batch: string | null; status: string | null; maybe: number | null; whole: number | null; proposal: string | null }[]) {
    if (!r.id || !r.batch || ids && !ids.has(r.id)) continue;
    if (r.event === IN_UNKNOWN_BATCH) of.set(JSON.stringify([r.id, r.batch, r.subject]), { batchId: r.batch, status: String(r.status), requestId: r.id, of: r.subject, maybe: r.maybe === 1, whole: r.whole === 1, proposalId: r.proposal });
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

const isDead = (b: AwxBatch): boolean => DEAD_BATCH.has(b.status);
/** How many lines it says it has; anything but a whole number of 0 or more is no count. */
const countOf = (b: AwxBatch | undefined): number[] => { const n: unknown = b?.totalItemCount; return Number.isSafeInteger(n) && (n as number) >= 0 ? [n as number] : []; };
/** In one of these it was submitted, and not ended as a whole. */
const pastDraft = (b: AwxBatch | undefined): boolean => !!b && b.status !== DRAFT && !isDead(b);
/**
 * Every line of a batch, and the batch as it says of itself, read by its own id. No whole answer throws: no count, fewer lines than the larger of its two
 * counts (`listed`: as the list showed it), no line at all in one that either of them says was submitted, or, in one that says it is this company's (`mine`),
 * a line that does not say which payment it is. What the list and its own read say of it differs while it moves:
 * the one that may still pay counts.
 */
async function whole(batches: BatchTransferRail, mine: string, own: AwxBatch, listed?: AwxBatch): Promise<{ b: AwxBatch; items: Item[] }> {
  const name = own.shortReference ?? listed?.shortReference ?? own.id, unread = (why: string, cause?: unknown) => new BatchesUnread(batchUnreadWords(name, why), { cause });
  const counts = [...countOf(own), ...countOf(listed)], count = Math.max(...counts);
  const b = { ...own, status: listed && (isDead(own) || listed.status === DRAFT) ? listed.status : own.status, totalItemCount: count };
  if (!counts.length) throw unread("it does not say how many lines it has");
  let items: Item[];
  try { items = await batches.listItems(own.id); } catch (e) { throw unread(whyUnread(e), e); }
  const shown = new Set(items.map((i) => i.id)).size;
  if (shown < count) throw unread(`it shows ${shown} of its ${count} lines`);
  if (!shown && (pastDraft(own) || pastDraft(listed))) throw unread("it shows no lines");
  if ([own, listed].some((x) => x?.metadata.purser_company === mine) && items.some((i) => typeof i.requestId !== "string" || !i.requestId)) throw unread("one of its lines does not say which payment it is");
  return { b, items };
}
/** What one run of a signed batch has read of the batches in the list: one that was submitted is read once for all its lines, while each fresh list shows it exactly as it did then. */
export type Looks = Map<string, { b: AwxBatch; items: Item[] }>;
/** A batch of the list, read by its own id too. null: it ended there (`listed`), and is not found any more, or is one that this ledger refused itself (`refused`), that its own read says ended too, and that shows no line at all. Where it shows any, it is read as every other: what was booked stays booked. */
async function wholeListed(batches: BatchTransferRail, mine: string, listed: AwxBatch, refused: boolean, looks: Looks | undefined): Promise<{ b: AwxBatch; items: Item[] } | null> {
  const unread = (why: string, cause?: unknown) => new BatchesUnread(batchUnreadWords(listed.shortReference ?? listed.id, why), { cause }), as = JSON.stringify(listed), seen = looks?.get(as);
  if (seen) return seen;
  let own: AwxBatch;
  try { own = await batches.getBatch(listed.id); } catch (e) { if (isDead(listed) && notFoundThere(e)) return null; throw unread(whyUnread(e), e); }
  if (own?.id !== listed.id || own.requestId && listed.requestId && own.requestId !== listed.requestId) throw unread("Airwallex answered with another batch");
  // What is left: one that says it has lines and shows none at all is passed over, as it may be every batch that this ledger ever refused.
  if (refused && isDead(listed) && isDead(own)) {
    let shown: Item[];
    try { shown = await batches.listItems(own.id); } catch (e) { throw unread(whyUnread(e), e); }
    if (!shown.length) return null;
  }
  const r = await whole(batches, mine, own, listed);
  // A draft can still get a line, and the list may not say so: it is read anew for each.
  if (pastDraft(own) && pastDraft(listed)) looks?.set(as, r);
  return r;
}
/** A noted batch as it is read by its own id now. "own": the batch that asks, adopted. "gone": Airwallex does not find it, or answers with another one or another company's. No answer, or not a whole one, throws. */
async function readNoted(batches: BatchTransferRail, batchId: string, mine: string, own: OwnBatch | undefined): Promise<{ b: AwxBatch; items: Item[] } | "own" | "gone"> {
  let b: AwxBatch;
  try { b = await batches.getBatch(batchId); } catch (e) { if (notFoundThere(e)) return "gone"; throw new BatchesUnread(batchUnreadWords(batchId, whyUnread(e)), { cause: e }); }
  if (b?.id !== batchId || (b.metadata.purser_company ?? mine) !== mine) return "gone";
  return isOwn(own, b) ? "own" : whole(batches, mine, b);
}
/** Whether a batch that was read in full is over for a line that was noted in it: ended as a whole with that line not paid, or with that line as one that is never booked. One that was never seen in it (`maybe`) is over once it was read without that line. */
function overFor(r: { b: AwxBatch; items: Item[] }, requestId: string, maybe: boolean): boolean {
  const line = r.items.filter((i) => i.requestId === requestId);
  if (line.some((i) => holds(r.b, i))) return false;
  return isDead(r.b) || r.b.status !== DRAFT && line.length > 0 || maybe && line.length === 0;
}

/** A payment that is about to go, or a line of a batch that is: `all`, its bill's request ids (billRequestIds). */
export interface AskedLine { proposalId: string; requestId: string; all: readonly string[] }
export interface HeldLine { proposalId: string; requestId: string; held: HeldInBatch; /** It is in such a batch as that is listed now; else it was, and no end of it can be seen. */ listed: boolean; /** That is the batch that asks, sent before and not found under its request id: no other is made. */ itself: boolean; /** Airwallex does not find that batch any more. */ gone: boolean; /** So nothing of what was signed together is sent: the batch is this very one, or it is not found any more and one of these lines was seen in it. */ whole: boolean }

/**
 * Which of these lines a batch at Airwallex holds that this ledger does not know: the one question before anything of a bill is sent. Found in the
 * list, or noted before and not over: a noted batch is over for a line only when that batch itself, read by its own id, is CANCELLED or FAILED, or says
 * that it never books that line. One that is not listed any more, is not found, does not answer, or answers as another batch or another company's is not
 * over; and what the list says and what its own read says count as the worse of the two. Each find and each end is written down. A line that nobody
 * noted costs the list and two reads of each unknown batch in it, and nothing more. `own`: the batch that asks; where it was found it is left out. Throws
 * when the list or a batch in it is not read in full. `batches` null: none can be read here, so only what was noted is known.
 *
 * What such a batch is seen to hold counts for every bill, not only for the one that was asked after: each line of it that is asked now is held, and each
 * other one is written down, so that no later payment of this ledger sends what an earlier look has seen. So a batch that was noted for another bill is
 * read too while its lines were never read in full.
 *
 * A noted batch that Airwallex does not find any more (`gone`) holds every line that is asked with one that was noted in it: nobody can tell what else it had.
 */
export async function heldInUnknownBatches(db: DB, batches: BatchTransferRail | null, lines: readonly AskedLine[], o: { own?: OwnBatch; now?: Date; looks?: Looks } = {}): Promise<HeldLine[]> {
  const ids = new Set(lines.flatMap((l) => l.all)), mine = batchCompanyTag(db), listed: Seen[] = [], left: Seen[] = [], before = notedBatches(db), read = new Set<string>();
  const known = new Set((db.prepare("SELECT request_id FROM awx_batches WHERE status <> 'REFUSED'").all() as { request_id: string }[]).map((r) => r.request_id)); if (o.own) known.delete(o.own.requestId);
  const refused = db.prepare("SELECT 1 FROM awx_batches WHERE status = 'REFUSED' AND (awx_batch_id = ? OR awx_batch_id IS NULL AND request_id = ?)");
  const same = (a: HeldInBatch, b: HeldInBatch) => a.batchId === b.batchId && a.requestId === b.requestId;
  /** Every line this batch holds: the asked ones to `to`, the others written down. */
  const see = (b: AwxBatch, items: readonly Item[], to: Seen[]): void => {
    const itself = b.requestId === o.own?.requestId, rest: HeldInBatch[] = [], whole = b.status !== DRAFT; read.add(b.id);
    for (const i of items) if (holds(b, i)) {
      const h = { batchId: b.id, status: b.status, requestId: i.requestId };
      if (!ids.has(i.requestId)) rest.push(h); else if (![...listed, ...left].some((l) => same(l, h))) to.push({ ...h, itself, gone: false, seen: { whole } });
    }
    noteOthers(db, rest.filter((h) => !before.some((n) => same(n, h) && !n.maybe)), b.metadata.purser_company === mine, whole, o.now);
    // Once for a batch of which only older notes stand, so that it is not read for other bills again.
    const was = before.filter((n) => n.batchId === b.id && !n.maybe); if (whole && was[0] && !was.some((n) => n.whole)) note(db, was[0], { whole }, o.now);
  };
  for (const b of batches ? await batches.listBatches() : []) {
    // One that ended pays nothing, and is read only where it says that it is this company's: what it shows as booked stays booked.
    if (known.has(b.requestId) || o.own?.found && b.id === o.own.found.id || (isDead(b) ? b.metadata.purser_company : b.metadata.purser_company ?? mine) !== mine) continue;
    const r = await wholeListed(batches!, mine, b, !!refused.get(b.id, b.requestId), o.looks); if (r) see(r.b, r.items, listed);
  }
  const asked = before.filter((n, k) => ids.has(n.requestId) && before.findIndex((y) => same(n, y)) === k && !listed.some((l) => same(l, n))), here = new Set(asked.map((n) => n.batchId)), gone: NotedBatch[] = [];
  for (const batchId of new Set([...here, ...(batches ? before.filter((n) => !before.some((y) => y.batchId === n.batchId && y.whole)).map((n) => n.batchId).filter((id) => !read.has(id)) : [])])) {
    const r = batches ? await readNoted(batches, batchId, mine, o.own) : "gone"; if (r === "own") continue;
    const noted = before.filter((x, k) => x.batchId === batchId && before.findIndex((y) => same(x, y)) === k);
    // Each line that was noted in it, asked now or not: it was read once, for all of them.
    for (const n of noted) {
      if (r !== "gone" && overFor(r, n.requestId, before.every((y) => !same(y, n) || y.maybe))) { if (!listed.some((l) => same(l, n))) audit(db, "awx-executor", UNKNOWN_BATCH_OVER, n.requestId, { request_id: n.requestId, awx_batch_id: n.batchId }, o.now); }
      else if (asked.includes(n)) left.push({ batchId, status: n.status, requestId: n.requestId, itself: r !== "gone" && !!o.own && r.b.requestId === o.own.requestId, gone: !!batches && r === "gone" });
    }
    if (r !== "gone") see(r.b, r.items, left); else if (batches || !before.some((n) => n.batchId === batchId && n.whole)) gone.push(...noted.filter((n) => asked.includes(n) && before.some((y) => same(y, n) && !y.maybe)).slice(0, 1));
  }
  const whole = gone.length > 0;
  return lines.flatMap(({ proposalId, requestId, all }): HeldLine[] => {
    const now = listed.filter((h) => all.includes(h.requestId)), was = left.filter((h) => all.includes(h.requestId));
    for (const h of [...now, ...was]) if (h.seen) noteInUnknownBatch(db, proposalId, requestId, h, h.seen, o.now);
    const held = now[0] ?? was[0]; if (held) return [{ proposalId, requestId, held, listed: now.length > 0, itself: [...now, ...was].some((h) => h.itself), gone: !now.length && held.gone, whole: whole || [...now, ...was].some((h) => h.itself) }];
    if (!gone[0]) return [];
    const h = { batchId: gone[0].batchId, status: gone[0].status, requestId };
    // Kept for its next payment too, signed without the other one; not where all lines of that batch were read while it was there.
    if (!before.some((n) => n.batchId === h.batchId && n.whole)) noteInUnknownBatch(db, proposalId, requestId, h, { maybe: true }, o.now);
    return [{ proposalId, requestId, held: h, listed: false, itself: false, gone: !!batches, whole }];
  });
}
/** A line of a batch: the batch that asks (`itself`), not found any more (`gone`), and read in it now, not only noted before (`seen`). */
type Seen = HeldInBatch & { itself: boolean; gone: boolean; seen?: NoteAs };
/** What a person reads of a line that is held. */
export const heldWords = (h: HeldLine): string => (h.listed ? listedWords : h.gone ? goneWords : notedWords)(h.held.batchId);

interface NoteAs { maybe?: boolean; whole?: boolean }
function note(db: DB, n: HeldInBatch & { of: string; proposalId?: string | null }, as: NoteAs, now?: Date): void {
  audit(db, "awx-executor", IN_UNKNOWN_BATCH, n.of, { proposal_id: n.proposalId ?? null, request_id: n.requestId, awx_batch_id: n.batchId, status: n.status, ...(as.maybe ? { maybe: true } : {}), ...(as.whole ? { whole: true } : {}) }, now);
}
/** Written once for a payment while it stays the same. */
function noteInUnknownBatch(db: DB, proposalId: string, requestId: string, held: HeldInBatch, as: NoteAs, now?: Date): void {
  if (notedBatches(db, [held.requestId]).some((n) => n.of === requestId && n.batchId === held.batchId && (as.maybe || n.status === held.status && !n.maybe))) return;
  note(db, { ...held, of: requestId, proposalId }, as, now);
}

/** Lines of such a batch that nobody asked after, under the payment that carries the request id; where this ledger has none, as after it was put back to an earlier copy, under the id itself: of a batch that says it is this company's, or an id in the shape that only Purser derives (./requestId.ts). */
const DERIVED = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function noteOthers(db: DB, held: readonly HeldInBatch[], ours: boolean, whole: boolean, now?: Date): void {
  if (!held.length) return;
  const of = new Map((db.prepare("SELECT proposal_id AS p, json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals ORDER BY rowid").all() as { p: string; r: string | null }[]).map((x) => [x.r, x.p]));
  for (const h of held) {
    const p = of.get(h.requestId); if (!p && !ours && !DERIVED.test(h.requestId)) continue;
    note(db, { ...h, of: h.requestId, proposalId: p ?? null }, { whole }, now);
  }
}

/** A bill's request ids: the payment's own, the bill's next attempts, and its payouts this ledger closed, also one whose transfer ended: a batch that waits may hold it all the same. */
export const billRequestIds = (db: DB, bill: PayoutBill, requestId: string): string[] => [requestId, ...laterAttemptIds(requestId), ...closedRequestIds(db, bill)];

/** The other lines of the batch that this payment was signed in, where one of them was noted in such a batch: asked with it, as that one may have held this payment too. */
export function signedWith(db: DB, proposalId: string): AskedLine[] {
  const rows = db.prepare("SELECT p.proposal_id, p.terms_json FROM batch_lines l JOIN batch_lines o ON o.batch_id = l.batch_id JOIN proposals p ON p.proposal_id = o.proposal_id WHERE l.proposal_id = @id AND o.proposal_id <> @id GROUP BY p.proposal_id").all({ id: proposalId }) as { proposal_id: string; terms_json: string }[];
  const lines = rows.flatMap((r) => { const t = JSON.parse(r.terms_json) as PayoutBill & { transfer_request_id?: string }; return t.transfer_request_id ? [{ proposalId: r.proposal_id, requestId: t.transfer_request_id, all: billRequestIds(db, t, t.transfer_request_id) }] : []; });
  return lines.length && notedBatches(db, lines.flatMap((l) => l.all)).some((n) => !n.maybe) ? lines : [];
}

/**
 * Asked before an approved payment runs on its own. Held: the approval stays as it was, shown as blocked with the reason.
 * Asked before the first send only, as refuseIfLedgerBehind is: once the ledger holds the payout's row, a re-run looks up
 * and adopts that payout, and a listing that does not answer must not stand in its way. A row put back after a restore
 * (./sentBeforeRestore.ts) is no send of this ledger's own and may have gone out in such a batch: for it the batches are
 * read, and so for a bill of which that was noted before. The signed hash comes before it: changed terms reach nothing outside Purser, this listing included.
 */
export async function refuseIfInUnknownBatch(db: DB, batches: BatchTransferRail | null, proposalId: string, looks?: Looks): Promise<void> {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as PayoutBill & { transfer_request_id?: string };
  const id = t.transfer_request_id, ids = id ? billRequestIds(db, t, id) : [], noted = notedBatches(db, ids).length > 0, beside = id ? signedWith(db, proposalId) : [];
  if (!batches && !noted && !beside.length) return;
  hashFirst(db, proposalId);
  if (!id || !noted && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(id) && !unansweredPutBack(db, id)) return;
  let held: HeldLine | undefined;
  try { held = (await heldInUnknownBatches(db, batches, [{ proposalId, requestId: id, all: ids }, ...beside], { ...(looks ? { looks } : {}) })).find((h) => h.proposalId === proposalId); } catch (cause) {
    recordBlocked(db, proposalId, unreadWords(cause), new Date(), "payment_unchecked");
    throw new BatchesUnread(unreadWords(cause), { cause });
  }
  if (held) { recordBlocked(db, proposalId, heldWords(held), new Date(), "paid_before_restore"); throw new Error(heldWords(held)); }
  const were = (db.prepare(`SELECT DISTINCT json_extract(payload_json, '$.awx_batch_id') AS b FROM audit_log WHERE event = '${IN_UNKNOWN_BATCH}' AND json_extract(payload_json, '$.proposal_id') = ?`).all(proposalId) as { b: string | null }[]).flatMap((r) => r.b ?? []);
  recordLookupClear(db, proposalId, [IN_BATCH_WORDS, ...were.flatMap((b) => [listedWords(b), notedWords(b), goneWords(b)])].map((reason) => ({ check: "paid_before_restore", reason })));
}
/** The same for a file for the company's own bank, before it is begun: asked only of a bill that was noted in such a batch. */
export async function refuseFileIfInUnknownBatch(db: DB, batches: (() => Promise<BatchTransferRail | null>) | undefined, proposalId: string): Promise<void> {
  const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as PayoutBill & { transfer_request_id?: string };
  if (t.transfer_request_id && (notedBatches(db, billRequestIds(db, t, t.transfer_request_id)).length || signedWith(db, proposalId).length)) await refuseIfInUnknownBatch(db, batches ? await batches().catch(() => null) : null, proposalId);
}
