// Whether a bill was already paid, asked of what a restored ledger does not take back (22 Dec 2026, money-path review of
// the own bank). A ledger brought back to an earlier copy plans a bill under the request id it had
// (src/payouts/requestId.ts). On the Airwallex route the bank refuses that repeat. A file for the company's own bank
// reaches no bank Purser can ask, so without this file a restored ledger could pay a bill twice, both ways round:
//
//   - paid through Airwallex, restored, then planned from the own bank: Airwallex is asked by the bill's request ids,
//     the planned one and its next attempts (LOOKAHEAD_ATTEMPTS), before the plan and again before the file is made.
//     Asked when the payee on file is one Airwallex holds. Whatever the payee, what this company ever sent to Airwallex
//     under those ids is looked up too, in Purser's own record outside the ledger (sentToAirwallex).
//   - a file made, restored, then planned again on either route: the ids files were made under are kept outside the
//     ledger (Purser Cloud: D1, cloud/src/engine/filedPayouts.ts), written before the file is made.
//
// A read that fails is a no: nothing is planned, filed or sent until it answers. The rail carries this (outsideOf), as
// the host that holds the rail holds the register. A host without one, the runner on a company's own machine, has the
// ledger alone: docs/ops/backup-and-restore.md says so. There what goes through Airwallex is looked up by its own
// request id before its first send (heldUnderOwnId); a file is not.
import type { DB } from "../db/open.js";
import { recordBlocked, recordLookupClear } from "../policy/blocked.js";
import type { Transfer } from "../airwallex/port.js";
import { closedUnsent, laterAttemptIds, recordFoundAfterClose, type PayoutBill } from "./requestId.js";

/** A file made for the company's own bank, as kept outside the ledger. No account number, no amount. */
export interface FiledPayout {
  request_id: string;
  terms_sha256: string;
  bill_id: string;
  /** When it was written, before the file was made. */
  filed_at: string;
  /** When the file stood in the ledger; null: written, and the file never finished. No file is handed out before this. */
  made_at: string | null;
}

export interface OutsidePayouts {
  /** Whether the payee on file is one Airwallex holds. */
  payeeAtAirwallex(beneficiaryId: string): boolean;
  /** Runs `fn` with the rail's calls going to Airwallex. */
  atAirwallex<T>(fn: () => Promise<T>): Promise<T>;
  /** The transfer Airwallex holds under a request id, asked strictly; throws when Airwallex cannot answer. */
  findAtAirwallex(requestId: string): Promise<Pick<Transfer, "id" | "status" | "currency" | "amountCents"> | undefined>;
  /** Which of these request ids this company's money was ever spoken for at Airwallex. Throws when unreadable. */
  sentToAirwallex(requestIds: readonly string[]): Promise<string[]>;
  /** Of those, the ones sent as a line of an Airwallex batch: such a line has no transfer until the batch is approved there. */
  sentInBatch?(requestIds: readonly string[]): Promise<string[]>;
  /** The files made under these request ids. Throws when unreadable. */
  filed(requestIds: readonly string[]): Promise<FiledPayout[]>;
  /** Writes a file down before it is made: true when this call wrote it. Throws when another payment holds the id. */
  keep(f: { requestId: string; termsSha256: string; billId: string; at: Date }): Promise<boolean>;
  /** The file stands in the ledger: from now it may be handed out. */
  made(f: { requestId: string; termsSha256: string; at: Date }): Promise<void>;
  /** The file was not made after all: the row this payment wrote goes, unless its file was made. */
  drop(f: { requestId: string; termsSha256: string }): Promise<void>;
  /**
   * Why no new file is made any more, in words, or null: a pilot past its last day (cloud/src/pilotWindow.ts pilotOver,
   * which also says no when it cannot be read). Asked before a file is made, also one a crash left half way. A file that
   * already stands is only finished in the record. A host without one has no last day.
   */
  over?(): Promise<string | null>;
  /**
   * Why this ledger may not be the one that paid this company's bills, in words, or null: it came back with another
   * company key, so its request ids are not those of the bills already paid (cloud/src/engine/companyKeyKept.ts, which
   * also says no when it cannot be read). Asked first, on both routes, before a plan and before a payment.
   */
  otherLedger?(): Promise<string | null>;
  /**
   * The clock of a host whose answers here can take many seconds (the copy of its audit log, cloud/src/engine/auditCopied.ts):
   * whether the approval still stands is then judged on the time after them. Without it, on the time the file was asked for.
   */
  now?(): Date;
}

/** What the rail's host keeps outside the ledger, or null for a host that keeps nothing. */
export function outsideOf(rail: unknown): OutsidePayouts | null {
  return (rail as { outside?: OutsidePayouts } | null | undefined)?.outside ?? null;
}

/**
 * What Airwallex holds under a payment's own request id, asked once before its first send; undefined: nothing, or nothing to ask. Asked where the host keeps
 * no record of what was sent (the runner on a company's own machine): there a ledger put back to an earlier copy has only the bank's refusal of a repeat
 * between it and a second transfer. Where a host keeps one, that puts the payout back (./sentBeforeRestore.ts), and nothing more is asked; but for what this
 * ledger wrote down itself that the bank holds (transfer.ledger_behind under this very id). A read that fails throws: nothing is begun, and it may be tried
 * again inside the signed time. What is found is adopted by the executor only when it is exactly this payout.
 */
export async function heldUnderOwnId(db: DB, rail: { findTransferByRequestIdStrict(id: string): Promise<Transfer | undefined> }, requestId: string): Promise<Transfer | undefined> {
  if (db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(requestId)) return undefined;
  if (outsideOf(rail) && !db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.ledger_behind' AND subject = ? AND json_extract(payload_json, '$.later') = ? LIMIT 1").get(requestId, requestId)) return undefined;
  return rail.findTransferByRequestIdStrict(requestId);
}
/** Why a payment is not begun for which Airwallex has something else under its request id: nothing is converted for it either. */
export const NOT_THIS_THERE = (there: { id: string; status: string }): string => `Airwallex already holds transfer ${there.id} (${there.status}) under this payment's request id, and it is not this payout, live: nothing is converted or sent, a person compares the ledger with Airwallex (npm run reconcile)`;

const RESTORED = "this company's records don't hold it: they may have been restored from an earlier copy";
export const FILED_WORDS = `a file for this bill was already made for your own bank, and ${RESTORED}. Nothing is planned or paid; a person checks with the bank first`;
export const FILED_UNREAD = "Purser could not check whether this bill was already paid, or put in a file for your own bank. Nothing is planned or paid until it can; try again in a few minutes";
export const SENT_WORDS = `this bill was already sent to Airwallex, and ${RESTORED}. No file is made; a person compares the records with Airwallex first`;
/** The register did not answer when a file was fetched. */
export const NOT_NOTED = "Purser could not note that this file was made, so it is not handed out yet: try again in a few minutes";
const HELD_WORDS = (status: string) => `Airwallex already holds a payment of this bill (${status}), and ${RESTORED}. No file is made; a person compares the records with Airwallex first`;
export const AWX_UNREAD = "Airwallex could not be asked whether it already holds a payment of this bill. No file is made until it answers; try again in a few minutes";

/**
 * Why a payment may not be planned or made, with the refusing check's own code for the record (src/policy/blocked.ts):
 * payment_unchecked when the look-up gave no answer (or could prove nothing: otherLedger), which is no sign of another payment, so it may be tried again; the
 * others when it found one. The code comes with the words, never read from them.
 */
export interface OutsideRefusal { words: string; check: "payment_unchecked" | "filed_at_own_bank" | "paid_before_restore" }
const unchecked = (words: string): OutsideRefusal => ({ words, check: "payment_unchecked" });
const sent = (words: string): OutsideRefusal => ({ words, check: "paid_before_restore" });

/** The request ids to ask about: the payment's own and the bill's next attempts, as the Airwallex executors look ahead. */
const idsOf = (requestId: string): string[] => [requestId, ...laterAttemptIds(requestId)];

/**
 * Why a file made for the company's own bank stands in the way of paying under `requestId`, or null. `own`: the terms of
 * the bank file payment asking, which may finish its own file (a crash between the note and the file), and only while
 * that file was never made: once it was, a ledger that does not hold it was restored, and no second file is made.
 */
export async function filedRefusal(outside: OutsidePayouts | null, requestId: string, own?: string): Promise<OutsideRefusal | null> {
  if (!outside) return null;
  // Under another company key the ids below are other ids, and finding nothing under them would prove nothing.
  const other = await outside.otherLedger?.();
  if (other) return unchecked(other);
  let rows: FiledPayout[];
  try { rows = await outside.filed(idsOf(requestId)); } catch { return unchecked(FILED_UNREAD); }
  return rows.some((r) => !(own && r.request_id === requestId && r.terms_sha256 === own && r.made_at === null)) ? { words: FILED_WORDS, check: "filed_at_own_bank" } : null;
}

/**
 * Why a file that stands in this ledger may not be handed out, or null: a later payment of its bill is on record outside
 * the ledger, so the ledger was restored to before the file was thrown away (./thrownAway.ts), given back (./ownBank.ts givesBack) or its
 * payout closed. A payment at Airwallex under the file's own id counts too.
 */
export async function laterPaymentRefusal(outside: OutsidePayouts | null, requestId: string): Promise<string | null> {
  if (!outside) return null;
  const ids = laterAttemptIds(requestId);
  try {
    return (await outside.filed(ids)).length || (await outside.sentToAirwallex([requestId, ...ids])).length ? `another payment of this bill was made after this file, and ${RESTORED}. The file is not handed out; a person checks with the bank first` : null;
  } catch { return "Purser could not check whether this bill was paid in another way since, so the file is not handed out yet: try again in a few minutes"; }
}

const SENT_USUAL = `this bill was already sent to Airwallex, and ${RESTORED}. Nothing is planned or paid; a person compares the records with Airwallex first`;
export const SENT_UNREAD = "This bill may already be paid: it was sent to Airwallex, and Airwallex could not be asked how it ended. Nothing is planned or paid until it answers; try again in a few minutes";

/**
 * Why a bill is not planned on the usual route, or null (24 Dec): this ledger knows no payout under the request id the plan
 * would use, but the host's record says one went to Airwallex. Airwallex is asked now. It has one, or a batch holds it: no
 * plan. No answer: no plan. It has none: planned, under the same request id.
 */
export async function sentRefusal(outside: OutsidePayouts | null, requestId: string): Promise<OutsideRefusal | null> {
  if (!outside) return null;
  const ids = idsOf(requestId);
  let went: string[], batched: ReadonlySet<string>;
  try {
    went = await outside.sentToAirwallex(ids);
    batched = new Set(went.length ? await outside.sentInBatch?.(went) : []);
  } catch { return unchecked(FILED_UNREAD); }
  for (const id of went) {
    let held: boolean;
    try { held = !!(await outside.findAtAirwallex(id)); } catch { return unchecked(SENT_UNREAD); }
    if (held || batched.has(id)) return sent(SENT_USUAL);
  }
  return null;
}

/** Why a file for the own bank may not be planned or made under `requestId`, or null: a file made before, then Airwallex. */
export async function ownBankRefusal(outside: OutsidePayouts | null, a: { requestId: string; beneficiaryId: string; own?: string }): Promise<OutsideRefusal | null> {
  if (!outside) return null;
  const filed = await filedRefusal(outside, a.requestId, a.own);
  if (filed) return filed;
  const ids = idsOf(a.requestId);
  try { if ((await outside.sentToAirwallex(ids)).length) return sent(SENT_WORDS); } catch { return unchecked(FILED_UNREAD); }
  if (!outside.payeeAtAirwallex(a.beneficiaryId)) return null;
  for (const id of ids) {
    try {
      const held = await outside.findAtAirwallex(id);
      if (held) return sent(HELD_WORDS(held.status));
    } catch { return unchecked(AWX_UNREAD); }
  }
  return null;
}

const CLOSED_HELD = (status: string) => `Airwallex holds an earlier payment of this bill after all (${status}), one Purser had closed as never sent. No file is made; a person checks it first`;

/**
 * Why no file is made because of a payout of this bill the ledger closed with no transfer id, or null. The own bank cannot
 * refuse a second payment, so Airwallex is asked again right before the file (24 Dec): each closed payout that ever went
 * there, or all of them where it holds the payee. No answer: no file.
 */
export async function closedAtAirwallexRefusal(db: DB, outside: OutsidePayouts | null, a: { bill: PayoutBill; beneficiaryId: string }, now: Date): Promise<OutsideRefusal | null> {
  const closed = closedUnsent(db, a.bill).filter((r) => r.method !== "BANK_FILE");
  if (!outside || !closed.length) return null;
  let went: ReadonlySet<string>;
  try { went = new Set(await outside.sentToAirwallex(closed.map((r) => r.request_id))); } catch { return unchecked(FILED_UNREAD); }
  const there = outside.payeeAtAirwallex(a.beneficiaryId);
  for (const r of closed.filter((x) => there || went.has(x.request_id))) {
    let held: Awaited<ReturnType<OutsidePayouts["findAtAirwallex"]>>;
    try { held = await outside.findAtAirwallex(r.request_id); } catch { return unchecked(AWX_UNREAD); }
    if (!held) continue;
    recordFoundAfterClose(db, r, held, now);
    return sent(CLOSED_HELD(held.status));
  }
  return null;
}

/**
 * Asked before an approved payment on the usual route runs, whatever its ledger row says: a file made for the own bank
 * under its request id, or an unanswered read, stops it. The approval stays as it was, shown as blocked with the reason.
 */
export async function refuseIfFiled(db: DB, outside: OutsidePayouts | null, proposalId: string): Promise<void> {
  if (!outside) return;
  const why = await filedLineRefusal(db, outside, proposalId);
  // Asked and answered: no file. Whether Airwallex holds a payment was not asked here, so that finding is not ended.
  if (!why) { recordLookupClear(db, proposalId, ["filed_at_own_bank"]); return; }
  recordBlocked(db, proposalId, why.words, new Date(), why.check);
  throw new Error(why.words);
}

/** The same question for one payment, a batch line among them, as an answer. */
export async function filedLineRefusal(db: DB, outside: OutsidePayouts | null, proposalId: string): Promise<OutsideRefusal | null> {
  if (!outside) return null;
  const p = db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS id FROM proposals WHERE proposal_id = ?").get(proposalId) as { id: string | null } | undefined;
  return p?.id ? filedRefusal(outside, p.id) : null;
}
