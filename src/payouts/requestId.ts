// The request id a supplier invoice's payout carries to Airwallex: the rail's idempotency key (30 Nov, open risk
// "backup-from-before-the-plan" in docs/zero-trust.md). Airwallex keeps one transfer per request id (the live sandbox
// refused every repeat, docs/runs/2026-11-20-airwallex-replay.md). Until today the id was drawn at random when a bill
// was planned, so a ledger restored from a backup taken before the plan, planning the bill again, sent a new id and
// Airwallex would make a second transfer. Now it is derived, so the restored ledger sends the same one:
//
//   attempt 0:  a v5-shaped UUID of SHA-256("purser:payout:1", the company's key, the bill)
//   attempt k:  replacementRequestId(attempt k-1), the id Purser's one replacement of a failed payout already uses
//               (src/executors/replaceFailed.ts), so a replacement and a new plan after a closed attempt agree.
//
// What it is derived from, and why:
// - The company's key (the company_key table, src/db/schema.sql): 32 random bytes made with the ledger and never
//   changed, so a backup of the ledger carries it and a restore keeps it, while two companies never share an id (and a
//   fresh demo ledger paying the same sample invoice gets ids of its own). Not the tenant id or the Airwallex account:
//   the runner has neither, and the key travels with the ledger it protects.
// - The bill as the duplicate guard compares it before money moves: the supplier's name by its skeleton
//   (src/policy/fraudCore.ts) and the invoice number by invoiceKeyLoose (src/lib/invoiceKey.ts), from the inbox's
//   "NUM · Supplier" form too; for a negotiated invoice, the bill as issued (negotiation.original_invoice_no), one bill.
// - Not the amount, currency, payee, quote, proposal id, row id or any time: a restore or a re-plan changes those. A
//   re-plan of the same bill on other terms (another amount, another account) gets the same id, and Airwallex refuses
//   it as a duplicate the executors do not adopt (sameTransfer, isThis): it stops for a person, never pays.
// - The attempt: how many of the bill's payouts the ledger holds closed (CANCELLED: refused at create, closed unsent,
//   held, or failed for good). A legitimate re-payment after a failed or cancelled payout takes the next id.
//
// Fail-closed: a ledger restored from before a failed attempt counts one attempt too few and plans that attempt's id
// again. Airwallex holds it as FAILED or CANCELLED: the executors refuse to adopt it (only a live transfer is this
// payout), the payout row stays SUBMITTING (under way, so the bill is not planned a third time), transfer.left_open
// says why, and a person compares the ledger with Airwallex (npm run reconcile). Nothing is paid twice.
//
// What remains (docs/zero-trust.md, open risks): an attempt Airwallex never recorded (refused at create, closed
// unsent) that a restore forgot leaves the restored ledger one id behind, and that id is new to Airwallex. Since 10 Dec
// the supplier and invoice payment executors look up the bill's next LOOKAHEAD_ATTEMPTS ids at Airwallex before an id's
// first send and before any money step (refuseIfLedgerBehind): a later attempt there stops the send and the bill's
// planning (transfer.ledger_behind); the one replacement of a failed payout (src/executors/replaceFailed.ts) looks ahead
// the same way. Where no host keeps a record of what was sent (the runner), the id itself is looked up with them, once,
// and what is there is adopted or held (./outside.ts heldUnderOwnId). Not covered: more forgotten attempts in a row than that; open-banking payments (src/openBanking/pis.ts),
// which do not look ahead. Payouts planned before 30 Nov carry random ids. A conversion's request id
// stays random per plan: it moves money only between the company's own balances, and keying it to the bill would let a
// later plan reuse an earlier plan's recorded conversion while its euros were counted again (the floor check). A bill is
// still converted for once: no plan converts while an earlier conversion of the same bill has no answer or its money is
// not in yet (src/policy/conversions.ts), and one that was made is in the balance the next plan pays from.

import { sameForm } from "../lib/accountForm.js";
import { createHash } from "node:crypto";
import type { Transfer } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { invoiceKeyLoose, ledgerParts, negotiatedOriginal, negotiatedOriginals, partyOf, sameBill } from "../lib/invoiceKey.js";
import { skeleton } from "../policy/fraudCore.js";

/** A UUID in version 5's shape (SHA-256, version and variant bits set): what Airwallex takes as a request_id. */
function uuidOf(seed: string): string {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The request_id of the one replacement of a failed payout, and of the attempt after `original`: derived from it. */
export function replacementRequestId(original: string): string {
  return uuidOf(`purser:replacement:1:${original}`);
}

/**
 * P07-023: how many of a bill's next attempts' ids an executor looks up at the rail before the first send of an id. A
 * ledger restored from a backup that forgot an attempt Airwallex never recorded (refused at create, closed unsent)
 * plans an id that is new to Airwallex while a later attempt of the same bill may already be paid there; finding any
 * of the next ids at Airwallex means the ledger is behind, and nothing is sent (laterAttemptHeld).
 */
export const LOOKAHEAD_ATTEMPTS = 3;

/** The request ids of the attempts after `requestId`, in order (each the replacement of the one before). */
export function laterAttemptIds(requestId: string, n: number = LOOKAHEAD_ATTEMPTS): string[] {
  const out: string[] = [];
  for (let id = requestId; out.length < n;) out.push((id = replacementRequestId(id)));
  return out;
}

/**
 * The first of `requestId`'s later attempts the rail holds, in whatever status, or null. Asked strictly (a failed
 * look-up throws, and the caller sends nothing). Moves no money.
 */
export async function laterAttemptHeld(rail: { findTransferByRequestIdStrict(id: string): Promise<{ status: string } | undefined> }, requestId: string): Promise<{ requestId: string; status: string } | null> {
  for (const id of laterAttemptIds(requestId)) {
    const held = await rail.findTransferByRequestIdStrict(id);
    if (held) return { requestId: id, status: held.status };
  }
  return null;
}

/**
 * The look-ahead as the executors run it: before any money step of a payout whose request id has no row yet (its first
 * send), so a refusal here leaves no step started and a retry is judged afresh (floors, commitments, holds). A later
 * attempt held: transfer.ledger_behind recorded, and thrown. A failed look-up throws as it is. Writes no payout row.
 * 24 Dec: the bill's closed payouts are looked up with it (closedButHeld): one the bank holds after all is this bill's
 * payment. `again`: a row is there and nothing was found under it, so the same is asked before it is sent once more: a
 * restored ledger may hold an old attempt as unanswered whose bill a later one paid.
 */
export async function refuseIfLedgerBehind(db: DB, rail: ClosedLookup, requestId: string, approvalSha256: string, bill: PayoutBill, o: { again?: true } = {}): Promise<void> {
  if (!o.again && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(requestId)) return;
  const held = await closedButHeld(db, rail, bill, new Date());
  if (held) throw new Error(held);
  const later = await laterAttemptHeld(rail, requestId);
  if (!later) return;
  recordLedgerBehind(db, requestId, later, approvalSha256);
  throw new Error(ledgerBehindWords(later));
}

/** The bill's plan under `requestId` is held for a person (planRequestId): the bank holds `later`, which this ledger does not. */
export function recordLedgerBehind(db: DB, requestId: string, later: { requestId: string; status: string }, approvalSha256: string): void {
  audit(db, "awx-executor", "transfer.ledger_behind", requestId, { request_id: requestId, later: later.requestId, status: later.status, approval_sha256: approvalSha256 });
}

/** The refusal when a later attempt is held (see laterAttemptHeld). */
export const ledgerBehindWords = (later: { requestId: string; status: string }): string =>
  `Airwallex already holds a later attempt of this bill (${later.requestId}, ${later.status}): this ledger is behind Airwallex, perhaps restored from a backup; nothing is sent, a person compares the ledger with Airwallex (npm run reconcile)`;

/** The company's own key in this ledger (made with it, src/db/schema.sql). A ledger without one plans no payout. */
export function companyKey(db: DB): string {
  const row = db.prepare("SELECT key FROM company_key WHERE id = 1").get() as { key: string } | undefined;
  if (!row || !/^[0-9a-f]{64}$/.test(row.key)) throw new Error("the ledger has no company key; no payout is planned without one (open the ledger with openDb)");
  return row.key;
}

/** What names a payout's bill: its ledger number, its supplier, and for a negotiated invoice the bill as issued. */
export interface PayoutBill { invoice_no: string; vendor: string; negotiation?: { original_invoice_no?: string } | null }

/** The bill as the duplicate guard compares it: the supplier's skeleton and the number however punctuated. */
function billKey(b: PayoutBill): string {
  const p = ledgerParts(b.negotiation?.original_invoice_no ?? b.invoice_no);
  return `${skeleton(p.vendor ?? b.vendor)}\n${invoiceKeyLoose(p.no)}`;
}

/** This bill's payouts the ledger holds closed (CANCELLED). */
interface ClosedRow { request_id: string; invoice_no: string; transfer_id: string | null; method: string; failure_type: string | null }
function closedRows(db: DB, b: PayoutBill): ClosedRow[] {
  const mine = { no: b.invoice_no, party: { ...partyOf(db, b.invoice_no), vendor: b.vendor }, original: b.negotiation?.original_invoice_no ?? negotiatedOriginal(db, b.invoice_no) };
  const originalOf = negotiatedOriginals(db);
  return (db.prepare("SELECT request_id, invoice_no, transfer_id, method, failure_type FROM transfers WHERE status = 'CANCELLED'").all() as ClosedRow[])
    .filter((r) => {
      const party = partyOf(db, r.invoice_no);
      // The attempt names the request id: one counted too many is an id the bank has never seen. So no guess here.
      if (party.accountSha256 && mine.party.accountSha256 && !sameForm(party.accountSha256, mine.party.accountSha256)) throw new Error(`whether ${r.invoice_no} is an earlier payout of this bill cannot be told (its account is kept in another form); nothing is planned`);
      return sameBill({ no: r.invoice_no, party, original: originalOf(r.invoice_no) }, mine);
    });
}

/** Those with no transfer id: the bank may hold one after all, so it is asked before the bill is planned or paid again. */
export const closedUnsent = (db: DB, b: PayoutBill): ClosedRow[] => closedRows(db, b).filter((r) => r.transfer_id === null);

/** The request ids of all of them, with a transfer or without. */
export const closedRequestIds = (db: DB, b: PayoutBill): string[] => closedRows(db, b).map((r) => r.request_id);

/** How many of them: the attempt the next payout is. */
export const closedAttempts = (db: DB, b: PayoutBill): number => closedRows(db, b).length;

/** Whether an owner threw a file of this bill away (./thrownAway.ts) or gave it back (./ownBank.ts givesBack): a person signs its next payment. */
export const fileThrownFor = (db: DB, b: PayoutBill): boolean => closedRows(db, b).some((r) => r.failure_type === "file_thrown_away" || r.failure_type === "bank_file_given_back");

/** The one read a look-up of a closed payout needs. */
export type ClosedLookup = { findTransferByRequestIdStrict(id: string): Promise<Transfer | undefined> };

/**
 * Another payout of this payout's bill that was sent, is on its way, or was closed too and turned out to be at the bank as
 * this one: then the bill may have been paid twice, and that is what is said.
 */
export function alsoPaidUnder(db: DB, r: { request_id: string; invoice_no: string }): { request_id: string; status: string } | undefined {
  const mine = { no: r.invoice_no, party: partyOf(db, r.invoice_no), original: negotiatedOriginal(db, r.invoice_no) };
  const originalOf = negotiatedOriginals(db);
  return (db.prepare(`SELECT request_id, invoice_no, status FROM transfers t WHERE request_id <> ? AND (status <> 'CANCELLED'
      OR EXISTS (SELECT 1 FROM audit_log WHERE event IN ('transfer.found_after_close', 'bank_statement.after_thrown_away') AND json_extract(payload_json, '$.request_id') = t.request_id))`).all(r.request_id) as { request_id: string; invoice_no: string; status: string }[])
    .find((x) => sameBill({ no: x.invoice_no, party: partyOf(db, x.invoice_no), original: originalOf(x.invoice_no) }, mine));
}

/** The bank holds a transfer under a payout this ledger closed with no transfer id: recorded once, loudly, for a person. */
export function recordFoundAfterClose(db: DB, r: { request_id: string; invoice_no: string }, tr: Pick<Transfer, "id" | "status" | "currency" | "amountCents">, now: Date): void {
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.found_after_close' AND subject = ?").get(tr.id)) return;
  audit(db, "awx-executor", "transfer.found_after_close", tr.id, { request_id: r.request_id, invoice_no: r.invoice_no, status: tr.status, amount: `${tr.currency} ${fromCents(tr.amountCents)}` }, now);
  audit(db, "system", "airwallex.disagrees", r.request_id, { event: "a payout closed as never sent", object: "transfer", outcome: `the bank holds transfer ${tr.id} (${tr.status}) under a payout the ledger closed` }, now);
  const other = alsoPaidUnder(db, r);
  if (other) audit(db, "system", "transfer.maybe_paid_twice", tr.id, { request_id: r.request_id, invoice_no: r.invoice_no, status: tr.status, amount: `${tr.currency} ${fromCents(tr.amountCents)}`, other_request_id: other.request_id, other_status: other.status }, now);
}

/**
 * Why this bill is not paid again, or null: the bank holds a transfer under one of its payouts that the ledger closed with
 * no transfer id (refused at create, held, or closed as never sent, ./neverSent.ts). Asked strictly before the bill is
 * planned and again before anything is sent; a look-up that fails throws, and nothing is planned or sent.
 */
export async function closedButHeld(db: DB, rail: ClosedLookup, b: PayoutBill, now: Date): Promise<string | null> {
  for (const r of closedUnsent(db, b)) {
    const tr = await rail.findTransferByRequestIdStrict(r.request_id);
    if (!tr) continue;
    recordFoundAfterClose(db, r, tr, now);
    return `Airwallex holds transfer ${tr.id} (${tr.currency} ${fromCents(tr.amountCents)}, ${tr.status}) under the payout ${r.request_id} that the ledger closed for invoice ${r.invoice_no}; the bill is not paid again, a person checks it now (npm run reconcile)`;
  }
  return null;
}

/** The request id of this bill's next payout in this company's ledger (see the header). */
export function payoutRequestId(db: DB, b: PayoutBill): string {
  return requestIdOfAttempt(db, b, closedAttempts(db, b) + 1);
}

/** The request id of this bill's payout attempt `attempt` (1 the first) in this company's ledger. */
function requestIdOfAttempt(db: DB, b: PayoutBill, attempt: number): string {
  let id = uuidOf(`purser:payout:1:${companyKey(db)}\n${billKey(b)}`);
  for (let k = attempt - 1; k > 0; k--) id = replacementRequestId(id);
  return id;
}

/**
 * Which attempt of this bill `requestId` is in this company's ledger (1 the first), or null when it is none of the
 * attempts up to the next one and LOOKAHEAD_ATTEMPTS after it. Terms v3 sign the attempt; the execution guard asks this
 * of the request id about to be sent (src/policy/termsV3.ts). Moves no money.
 */
export function attemptOfRequestId(db: DB, b: PayoutBill, requestId: string): number | null {
  const last = closedAttempts(db, b) + 1 + LOOKAHEAD_ATTEMPTS;
  let id = requestIdOfAttempt(db, b, 1);
  for (let k = 1; k <= last; k++, id = replacementRequestId(id)) if (id === requestId) return k;
  return null;
}

/**
 * The request id for a new plan of this bill, or why there is none: a payout row under it in the ledger already (a
 * ledger written by hand, or the ids out of step) is never planned over; a person checks it. `attempt`: which payout
 * of this bill it is ("1" the first), signed into v3 terms.
 */
export function planRequestId(db: DB, b: PayoutBill): { ok: true; requestId: string; attempt: string } | { ok: false; reason: string } {
  const attempt = closedAttempts(db, b) + 1;
  const requestId = requestIdOfAttempt(db, b, attempt);
  const row = db.prepare("SELECT invoice_no, status FROM transfers WHERE request_id = ?").get(requestId) as { invoice_no: string; status: string } | undefined;
  if (row) return { ok: false, reason: `the ledger already holds a payout (${row.status}, invoice ${row.invoice_no}) under the request id ${requestId} this plan would use; nothing is planned until a person checks it (npm run reconcile)` };
  // P07-023: an executor found a later attempt of this bill at Airwallex before sending this id (transfer.ledger_behind,
  // written nowhere else): the ledger is behind, and this bill is not planned again until a person has compared them.
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.ledger_behind' AND subject = ? LIMIT 1").get(requestId)) {
    return { ok: false, reason: `Airwallex already holds a later attempt of this bill than this ledger knows (transfer.ledger_behind under ${requestId}); nothing is planned until a person compares the ledger with Airwallex (npm run reconcile)` };
  }
  return { ok: true, requestId, attempt: String(attempt) };
}
