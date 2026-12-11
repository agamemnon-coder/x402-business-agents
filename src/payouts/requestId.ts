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
// planning (transfer.ledger_behind). Not covered: more forgotten attempts in a row than that; the one replacement of a
// failed payout (src/executors/replaceFailed.ts) and open-banking payments (src/openBanking/pis.ts), which do not look
// ahead. Payouts planned before 30 Nov carry random ids. A conversion's request id
// stays random per plan: it moves money only between the company's own balances, and keying it to the bill would let a
// later plan reuse an earlier plan's recorded conversion while its euros were counted again (the floor check).

import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { invoiceKeyLoose, ledgerParts, negotiatedOriginal, sameBill, type LedgerParty } from "../lib/invoiceKey.js";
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
 */
export async function refuseIfLedgerBehind(db: DB, rail: { findTransferByRequestIdStrict(id: string): Promise<{ status: string } | undefined> }, requestId: string, approvalSha256: string): Promise<void> {
  if (db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(requestId)) return;
  const later = await laterAttemptHeld(rail, requestId);
  if (!later) return;
  audit(db, "awx-executor", "transfer.ledger_behind", requestId, { request_id: requestId, later: later.requestId, status: later.status, approval_sha256: approvalSha256 });
  throw new Error(ledgerBehindWords(later));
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

const partyOf = (db: DB, invoiceNo: string): LedgerParty => {
  const r = db.prepare("SELECT vendor, iban_sha256 FROM invoices WHERE invoice_no = ?").get(invoiceNo) as { vendor: string; iban_sha256: string } | undefined;
  return r ? { vendor: r.vendor, accountSha256: r.iban_sha256 } : {};
};

/** How many of this bill's payouts the ledger holds closed (CANCELLED): the attempt the next payout is. */
export function closedAttempts(db: DB, b: PayoutBill): number {
  const mine = { no: b.invoice_no, party: { ...partyOf(db, b.invoice_no), vendor: b.vendor }, original: b.negotiation?.original_invoice_no ?? negotiatedOriginal(db, b.invoice_no) };
  return (db.prepare("SELECT invoice_no FROM transfers WHERE status = 'CANCELLED'").all() as { invoice_no: string }[])
    .filter((r) => sameBill({ no: r.invoice_no, party: partyOf(db, r.invoice_no), original: negotiatedOriginal(db, r.invoice_no) }, mine)).length;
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
