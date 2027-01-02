// A batch the CFO signed with one Face ID (src/policy/batch.ts), sent to Airwallex as ONE batch transfer
// (src/airwallex/batchTransfers.ts) instead of one transfer per line. Behind AIRWALLEX_BATCH_TRANSFER=on; off, a batch
// runs line by line as before (src/executors/paymentBatch.ts).
//
// Order of events, and why:
//  1. Purser's own checks, as for a single payment, for every line and for the whole: the batch's hash and approval, each
//     line's hash and approval, the CFO's holds and blocks, the payee still the supplier's active account, no other live
//     payout for the invoice, and the EUR floor for the sum of the lines. One line failing refuses the whole batch:
//     nothing is created at Airwallex.
//  2. Each line's payout row is written (SUBMITTING) before any call, so the one-live-payout-per-invoice rule holds.
//  3. ONE batch is created at Airwallex under a request_id derived from the signed batch hash (never sent twice; a lost
//     answer is resolved by listing by that request_id), with the batch hash in its metadata.
//  4. The lines are added as items, each under its own transfer_request_id (Airwallex ignores a repeated one), with its
//     own approval hash in the item's metadata.
//  5. The batch is quoted, then read back item by item and compared with the signed terms: count, request ids, payee,
//     amount, currencies, method, reference, the approval hashes, the fee within each line's ceiling, and what the payer
//     pays within the signed total plus the fee ceilings. Any difference: the batch is deleted at Airwallex (it is still
//     DRAFTING, so nothing can move), every row is closed, and the batch needs a new signature. Nothing is submitted.
//  6. Only then is it submitted. With Airwallex's approval workflow on, it waits IN_APPROVAL for a person in Airwallex's
//     web app (Purser never approves there and never simulates past it); otherwise Airwallex schedules it.
//  followAirwallexBatch reads it back later (GET only) and records each booked transfer id on its payout row.

import { allRailsTermsRefusal } from "../policy/allRails.js";
import { submitSealRefusal, windowOver, type SealedTerms } from "../policy/submitSeal.js";
import { payeeAtBankRefusal } from "../policy/payeeAtBank.js";
import { signerStopped } from "../policy/signedApproval.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { sha256Hex } from "../lib/terms.js";
import { otherPayoutForBill, snapshot, treasuryState, type InvoicePaymentTerms } from "../agents/euroBill.js";
import { beginExecution, finishExecution, resuming } from "../policy/approvals.js";
import { hashFirst, signedHashRefusal } from "../policy/hashFirst.js";
import { batchLinesOf, BATCH_KIND, type BatchTerms } from "../policy/batchLines.js";
import { eurInFlightCents } from "../policy/available.js";
import { exclusive } from "../policy/payoutLock.js";
import { originJson } from "../provenance/origin.js";
import { closedButHeld, laterAttemptHeld, ledgerBehindWords, recordLedgerBehind, replacementRequestId } from "../payouts/requestId.js";
import type { AirwallexRail } from "../airwallex/port.js";
import { batchTransferOn, BATCH_TRANSFER_FLAG, notFoundThere, type AwxBatch, type AwxBatchItem, type BatchItemIn, type BatchTransferRail } from "../airwallex/batchTransfers.js";
import { describeTransferStatus } from "../airwallex/approvals.js";
import { closeRefusedBatch, noteClosedWithBatch, notDeleted } from "./batchDrafts.js";
import { askedFirst, asksFirst } from "./beforeCreate.js";
import { holdReason, payeeReason } from "./invoicePayment.js";
import { canaryHoldWords } from "../policy/canary.js";
import { sanctionsCreateHold } from "../compliance/sanctions/gate.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { invoiceRefusal } from "../policy/letGo.js";
import { checkPayingAccount } from "../airwallex/binding.js";
import { noteRefusedThere } from "../payouts/atBank.js";
import { batchCompanyTag, BatchesUnread, billRequestIds, type HeldInBatch, type HeldLine, heldInUnknownBatches, heldWords, type Looks, notedBatches, type OwnBatch, unreadWords } from "../payouts/openBatches.js";
import { recordBlocked } from "../policy/blocked.js";

export interface OneBatchResult {
  batch_id: string;
  awx_batch_id: string | null;
  request_id: string;
  /**
   * SUBMITTED: sent for Airwallex's approval or schedule; REFUSED: refused before submit (the read-back differed, or a
   * hold), deleted while DRAFTING, nothing submitted; NOT_PAID: at Airwallex but rejected, cancelled, failed, or not as
   * signed (an alarm), so these terms do not run again.
   */
  outcome: "SUBMITTED" | "REFUSED" | "NOT_PAID";
  status: string;
  differences: string[];
  items: { proposal_id: string; request_id: string; item_id: string | null; status: string }[];
}

/** A UUID-shaped request_id derived from the signed batch hash: the same signed batch always maps to the same id. */
export function batchRequestId(batchSha256: string): string {
  const h = sha256Hex(`kit11 awx-batch v1 ${batchSha256}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

type Line = { proposal_id: string; terms_sha256: string; terms: InvoicePaymentTerms };

/** Why a line cannot go into an Airwallex batch transfer, or null. Only a EUR SWIFT invoice payment without a conversion. */
export function lineShapeRefusal(l: { proposal_id: string; kind: string; terms: unknown }): string | null {
  const t = l.terms as Partial<InvoicePaymentTerms>;
  if (l.kind !== "invoice_payment") return `${l.proposal_id} is a ${l.kind}; an Airwallex batch transfer holds EUR invoice payments only (run this batch line by line)`;
  if (t.conversion) return `${l.proposal_id} needs a conversion on its own approved quote first; run this batch line by line`;
  if (t.currency !== "EUR" || t.method !== "SWIFT") return `${l.proposal_id} is not a EUR SWIFT payment`;
  if ((t as { platform_fee?: unknown }).platform_fee) return `${l.proposal_id} carries a Purser fee, which this path does not take; run this batch line by line`;
  if ((t as { paying_account?: unknown }).paying_account) return `${l.proposal_id} pays from a connected account; run this batch line by line`;
  if ((t as { funding_account?: unknown }).funding_account) return `${l.proposal_id} pays from a legal entity's own account; run this batch line by line`;
  return null;
}

const outCents = (t: InvoicePaymentTerms) => toCents(t.amount) + toCents(t.fee_max);

/** The item Airwallex is asked to book for one signed line: exactly its terms. */
export function itemOf(l: Line, batchSha256: string): BatchItemIn {
  const t = l.terms;
  return {
    requestId: t.transfer_request_id, beneficiaryId: t.beneficiary_id, amountCents: toCents(t.amount), currency: "EUR", sourceCurrency: "EUR",
    method: "SWIFT", reference: t.reference, reason: t.reason, metadata: { approval_sha256: l.terms_sha256, batch_sha256: batchSha256, proposal_id: l.proposal_id },
  };
}

/** The differences on one item: Airwallex's transfer draft against the signed line, to the cent. */
function itemDifferences(l: Line, i: AwxBatchItem, opts: { requireDraft: boolean; status: string | null }): string[] {
  const out: string[] = [];
  const t = l.terms;
  const tag = `${l.proposal_id} (${t.invoice_no})`;
  if (opts.status && i.status !== opts.status) out.push(`${tag}: item is ${i.status}${i.errors.length ? ` (${i.errors.join("; ")})` : ""}`);
  const d = i.draft;
  if (!d) { if (opts.requireDraft) out.push(`${tag}: Airwallex shows no transfer draft to compare`); return out; }
  const want: [string, unknown, unknown][] = [
    ["payee", d.beneficiaryId, t.beneficiary_id],
    ["amount", fromCents(d.amountCents), t.amount],
    ["currency", d.currency, "EUR"],
    ["source currency", d.sourceCurrency, "EUR"],
    ["method", d.method, "SWIFT"],
    ["reference", d.reference, t.reference],
    ["approval hash", d.metadata.approval_sha256, l.terms_sha256],
  ];
  for (const [what, got, signed] of want) if (got !== signed) out.push(`${tag}: ${what} at Airwallex is ${String(got)}, signed ${String(signed)}`);
  if (d.reason != null && d.reason !== t.reason) out.push(`${tag}: reason at Airwallex is ${d.reason}, signed ${t.reason}`);
  // The fee and what the payer pays must be shown, in euros, and add up: the payer pays the amount plus the fee, and the
  // fee is within the signed ceiling. A draft without them is not a read-back.
  if (d.feeCents == null) out.push(`${tag}: Airwallex shows no fee to compare with the signed ceiling EUR ${t.fee_max}`);
  else {
    if (d.feeCurrency !== "EUR") out.push(`${tag}: fee is in ${d.feeCurrency ?? "no currency"}, not EUR`);
    if (d.feeCents > toCents(t.fee_max)) out.push(`${tag}: fee EUR ${fromCents(d.feeCents)} is above the signed ceiling EUR ${t.fee_max}`);
  }
  if (d.payerPaysCents == null) out.push(`${tag}: Airwallex shows no amount the payer pays`);
  else if (d.feeCents != null && d.payerPaysCents !== d.amountCents + d.feeCents) out.push(`${tag}: the payer would pay EUR ${fromCents(d.payerPaysCents)}, not the amount plus the fee (EUR ${fromCents(d.amountCents + d.feeCents)})`);
  return out;
}

/** Items Airwallex holds against the signed lines: exactly one per line, and none the CFO did not sign. */
function setDifferences(lines: Line[], items: AwxBatchItem[]): string[] {
  const out: string[] = [];
  if (items.length !== lines.length) out.push(`Airwallex holds ${items.length} items, the CFO signed ${lines.length}`);
  const signedIds = new Set(lines.map((l) => l.terms.transfer_request_id));
  for (const i of items) if (!signedIds.has(i.requestId)) out.push(`item ${i.id} (${i.requestId}) is not a line the CFO signed`);
  for (const l of lines) {
    const n = items.filter((i) => i.requestId === l.terms.transfer_request_id).length;
    if (n !== 1) out.push(`${l.proposal_id}: Airwallex holds ${n} items under ${l.terms.transfer_request_id}`);
  }
  return out;
}

/**
 * The read-back before submit: every difference between what Airwallex holds and what the CFO signed, line by line;
 * empty when they agree exactly. Pure, so it is tested on its own.
 */
export function compareReadBack(lines: Line[], batchSha256: string, batch: AwxBatch, items: AwxBatchItem[]): string[] {
  const out: string[] = [];
  if (batch.metadata.approval_sha256 !== batchSha256) out.push(`the batch at Airwallex carries approval hash ${batch.metadata.approval_sha256 ?? "none"}, the CFO signed ${batchSha256}`);
  if (batch.totalItemCount !== lines.length || batch.validItemCount !== lines.length) out.push(`Airwallex counts ${batch.validItemCount} valid of ${batch.totalItemCount} items, the CFO signed ${lines.length}`);
  out.push(...setDifferences(lines, items));
  let ceiling = 0, itemsPay = 0;
  for (const l of lines) {
    ceiling += outCents(l.terms);
    const i = items.find((x) => x.requestId === l.terms.transfer_request_id);
    if (!i) continue;
    out.push(...itemDifferences(l, i, { requireDraft: true, status: "VALIDATED" }));
    itemsPay += i.draft?.payerPaysCents ?? 0;
  }
  // The quote: present, in euros only, the same total as the items, and within the signed amounts plus fee ceilings.
  if (!batch.quotes.length) out.push("Airwallex shows no quote for the batch");
  if (batch.quotes.some((q) => q.sourceCurrency !== "EUR" || q.transferCurrency !== "EUR")) out.push("Airwallex quotes a currency other than EUR");
  const pays = batch.quotes.reduce((s, q) => s + q.payerPaysCents, 0);
  if (batch.quotes.length && pays !== itemsPay) out.push(`the quote totals EUR ${fromCents(pays)}, the items EUR ${fromCents(itemsPay)}`);
  if (pays > ceiling) out.push(`the payer would pay EUR ${fromCents(pays)}, above the signed EUR ${fromCents(ceiling)} (amounts plus fee ceilings)`);
  return out;
}

/** A batch already past DRAFTING at Airwallex (a resume): exactly the signed items, and any draft still shown agrees. */
export function compareSubmitted(lines: Line[], batchSha256: string, batch: AwxBatch, items: AwxBatchItem[]): string[] {
  const out: string[] = [];
  if (batch.metadata.approval_sha256 !== batchSha256) out.push(`the batch at Airwallex carries approval hash ${batch.metadata.approval_sha256 ?? "none"}, the CFO signed ${batchSha256}`);
  out.push(...setDifferences(lines, items));
  for (const l of lines) {
    const i = items.find((x) => x.requestId === l.terms.transfer_request_id);
    if (i?.draft) out.push(...itemDifferences(l, i, { requireDraft: false, status: null }));
  }
  return out;
}

const awxRow = (db: DB, batchId: string) => db.prepare("SELECT * FROM awx_batches WHERE batch_id = ?").get(batchId) as
  { batch_id: string; request_id: string; awx_batch_id: string | null; status: string; batch_sha256: string; detail_json: string | null } | undefined;

function setAwx(db: DB, batchId: string, f: { awx_batch_id?: string | null; status: string; detail?: unknown }): void {
  db.prepare("UPDATE awx_batches SET awx_batch_id = COALESCE(?, awx_batch_id), status = ?, detail_json = COALESCE(?, detail_json), updated_at = ? WHERE batch_id = ?")
    .run(f.awx_batch_id ?? null, f.status, f.detail === undefined ? null : JSON.stringify(f.detail), new Date().toISOString(), batchId);
}

/** Why a refusal that did not finish was made, as it wrote it down. */
const refusedFor = (detail: string | null): string[] => (JSON.parse(detail ?? "{}") as { differences?: string[] }).differences ?? ["an earlier refusal, finished on a re-run"];

/** The most items Airwallex takes in one call. */
export const ITEMS_PER_CALL = 100;
/** Purser's own states of the record, before anything was submitted at Airwallex. */
const BEFORE_SUBMIT = new Set(["CREATING", "DRAFTING", "DELETING"]);
/** Airwallex batch statuses after which the batch goes on towards payment (or waits for a person at Airwallex). */
const GOING = new Set(["IN_APPROVAL", "SCHEDULED", "OVERDUE", "BOOKING", "BOOKED", "PARTIALLY_BOOKED"]);

/** Why one line must not be submitted now (the holds, the payee, its expiry), or null. Checked again just before submit. */
function lineRefusalNow(db: DB, l: Line, at: Date): string | null {
  // The canary tripwire (src/policy/canary.ts) per line, last of all: its payee and its own document, also a trip recorded
  // after the line began (a resume at DRAFTING, or one that lands between the lines' guards and the submit).
  // The submit seal per line (src/policy/submitSeal.ts): its terms, its approval and its signed payee, at the begin and
  // again right before the submit.
  const held = submitSealRefusal(db, l.terms as unknown as SealedTerms, l.terms_sha256, { statuses: ["APPROVED", "FAILED", "EXECUTING"] }) ?? holdReason(db, l.terms, at) ?? allRailsTermsRefusal(db, l.terms, at) ?? guardHoldRefusal(db, l.proposal_id, l.terms) ?? invoiceRefusal(db, l.proposal_id) ?? payeeReason(db, l.terms) ?? canaryHoldWords(db, l.terms)
    ?? sanctionsCreateHold(db, l.proposal_id, l.terms, at); // the list may name the payee since the batch began
  if (held) return `${l.proposal_id}: ${held}`;
  if (windowOver(db, l.terms, at)) return `${l.proposal_id} ran out at ${l.terms.expires_at}; approval void`;
  return null;
}

/**
 * Why this signed batch cannot go to Airwallex as one batch transfer (a line that is not a EUR SWIFT invoice payment, or
 * one with a conversion, a Purser fee or a connected account), or null when every line fits. A batch that does not fit
 * runs line by line, each line its own checked payment, as before.
 */
export function oneBatchRefusal(db: DB, batchId: string): string | null {
  for (const l of batchLinesOf(db, batchId)) {
    const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { kind: string; terms_json: string } | undefined;
    if (!p) return `${l.proposal_id} is missing`;
    const why = lineShapeRefusal({ proposal_id: l.proposal_id, kind: p.kind, terms: JSON.parse(p.terms_json) });
    if (why) return why;
  }
  return null;
}

/** Airwallex holds a payout of a line already: this batch is not made, and nothing was written or sent. `inBatch`: the lines another batch there holds. `whole`: that one is this very batch, sent before, and not found under its request id, or Airwallex does not find it any more: nothing of this batch is sent. */
export class LineSentBefore extends Error {
  constructor(message: string, readonly inBatch: { requestId: string; approvalSha256: string; held: HeldInBatch }[] = [], readonly whole = false) { super(message); }
}

/**
 * The look-up a single payment makes, for every line before the batch is made (an outside reading, 24 Dec 2026): a
 * ledger restored to an earlier point forgot what it sent, and Airwallex takes an item under a request id it has paid.
 * The line's own request id, its bill's closed payouts and later attempts, among the transfers and in every batch this ledger does not
 * know (src/payouts/openBatches.ts; `own`: this batch's own request id, and what was found under it). Run line by line instead (./index.ts), the
 * line's own payment asks the same, adopts exactly this payout and holds anything else. A failed look-up throws, and
 * nothing is sent.
 */
async function refuseIfLineSentBefore(db: DB, rails: { batches: BatchTransferRail; rail: AirwallexRail }, lines: { proposal_id: string; terms: unknown; terms_sha256: string }[], own: OwnBatch, now: Date, looks?: Looks): Promise<void> {
  const { rail } = rails, sent: string[] = [];
  // Every line is asked after, also once one was found: what runs line by line after this knows all of it.
  for (const l of lines) {
    const id = (l.terms as InvoicePaymentTerms).transfer_request_id;
    const there = await rail.findTransferByRequestIdStrict(id);
    if (there) {
      recordLedgerBehind(db, id, { requestId: id, status: there.status }, l.terms_sha256);
      sent.push(`${l.proposal_id}: Airwallex already holds a payout under its request id (${there.status}), which this ledger does not know, perhaps restored from a backup; no batch is made`);
      continue;
    }
    // A payout of this bill the ledger holds as closed, and that the bank holds after all, is this bill's payment too.
    const closed = await closedButHeld(db, rail, l.terms as InvoicePaymentTerms, now);
    if (closed) { sent.push(`${l.proposal_id}: ${closed}`); continue; }
    const later = await laterAttemptHeld(rail, id);
    if (later) {
      recordLedgerBehind(db, id, later, l.terms_sha256);
      sent.push(`${l.proposal_id}: ${ledgerBehindWords(later)}`);
    }
  }
  let held: HeldLine[];
  try { held = await heldInUnknownBatches(db, rails.batches, lines.map((l) => { const t = l.terms as InvoicePaymentTerms; return { proposalId: l.proposal_id, requestId: t.transfer_request_id, all: billRequestIds(db, t, t.transfer_request_id) }; }), { own, now, ...(looks ? { looks } : {}) }); } catch (cause) {
    throw new BatchesUnread(unreadWords(cause), { cause });
  }
  const all = held.find((h) => h.itself) ?? held.find((h) => h.whole), first = all ?? held[0], sha = new Map(lines.map((l) => [l.proposal_id, l.terms_sha256]));
  if (first || sent.length) throw new LineSentBefore(all ? heldWords(all) : sent[0] ?? heldWords(first!), held.map((h) => ({ requestId: h.requestId, approvalSha256: sha.get(h.proposalId)!, held: h.held })), !!all);
}

/**
 * Before a batch runs line by line without having asked as one batch: where a line of it was noted in a batch at Airwallex that this ledger does not
 * know, what that batch holds is read for all its lines first, so that no line goes out before a later one has shown that it is in there. Stops the
 * whole batch where that one is this very batch, or is not found any more. Nothing noted: nothing is asked here, each line asks for itself.
 */
export async function askForAllLines(db: DB, batches: BatchTransferRail | null, batchId: string, looks?: Looks, now = new Date()): Promise<void> {
  const p = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(batchId) as { terms_json: string; terms_sha256: string };
  const asked = (JSON.parse(p.terms_json) as BatchTerms).lines.flatMap((l) => { const t = l.terms as unknown as InvoicePaymentTerms; return t.transfer_request_id ? [{ proposalId: l.proposal_id, requestId: t.transfer_request_id, all: billRequestIds(db, t, t.transfer_request_id) }] : []; });
  if (!batches || !notedBatches(db, asked.flatMap((l) => l.all)).length) return;
  hashFirst(db, batchId);
  let held: HeldLine[];
  try { held = await heldInUnknownBatches(db, batches, asked, { own: { requestId: batchRequestId(p.terms_sha256), found: undefined }, now, ...(looks ? { looks } : {}) }); } catch (cause) {
    recordBlocked(db, batchId, unreadWords(cause), now, "payment_unchecked");
    throw new BatchesUnread(unreadWords(cause), { cause });
  }
  const all = held.find((h) => h.itself) ?? held.find((h) => h.whole);
  if (all) { recordBlocked(db, batchId, heldWords(all), now, "paid_before_restore"); throw new Error(heldWords(all)); }
}

/** Runs an approved batch as one Airwallex batch transfer. Throws when the flag is off or a check refuses it. */
export async function executeAsOneAirwallexBatch(db: DB, rails: { batches: BatchTransferRail; rail: AirwallexRail }, batchId: string,
  opts: { now?: () => Date; env?: Record<string, string | undefined>; looks?: Looks } = {}): Promise<OneBatchResult> {
  const now = opts.now ?? (() => new Date());
  if (!batchTransferOn(opts.env ?? process.env)) throw new Error(`${BATCH_TRANSFER_FLAG} is not on; the batch runs line by line`);
  const p = db.prepare("SELECT kind, terms_sha256 FROM proposals WHERE proposal_id = ?").get(batchId) as { kind: string; terms_sha256: string } | undefined;
  if (p?.kind !== BATCH_KIND) throw new Error(`${batchId} is not a payment batch`);
  const sha = p.terms_sha256;
  const requestId = batchRequestId(sha);
  const prior = awxRow(db, batchId);
  if (prior && prior.status === "REFUSED") throw new Error(`${batchId} was refused at the read-back and deleted at Airwallex; a new batch and signature are needed`);
  // Submitted at Airwallex already (a resume): what was decided then is recorded now, not judged again on balances.
  const submitted = !!prior && !BEFORE_SUBMIT.has(prior.status);
  // Hash first (19 November): the batch's own signed terms, and each line's own terms against its own approval and the
  // hash the batch signed for it, before anything outside Purser is called (the balance read below included).
  hashFirst(db, batchId);
  const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(batchId) as { terms_json: string }).terms_json) as BatchTerms;
  const signedLines = terms.lines;
  for (const l of signedLines) {
    const why = signedHashRefusal(db, l.proposal_id);
    if (why) throw new Error(why);
    const own = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { terms_sha256: string };
    if (own.terms_sha256 !== l.terms_sha256) throw new Error(`${l.proposal_id} is not approved on the terms signed in the batch`);
  }

  // Was this already sent? The batch under its own request id first (adopted below, exactly as signed), then each line.
  // Asked before anything is written, so a refusal leaves the batch approved and nothing begun.
  // One begun before (its payout rows are written) and not found there: made as a draft and refused below, which closes its rows.
  let there = false, sentBefore: LineSentBefore | null = null;
  if (!submitted && !prior?.awx_batch_id) {
    const found = await rails.batches.findBatchByRequestId(requestId);
    there = !!found;
    // Under way at Airwallex, this batch is adopted as signed; a draft of it, or one that ended unpaid, is not yet the answer.
    if (!found || !GOING.has(found.status)) {
      try { await refuseIfLineSentBefore(db, rails, signedLines, { requestId, found }, now(), opts.looks); } catch (e) {
        // This very batch was sent before and is not found under its request id: no other is made with that id, whatever the bank would answer to it, also not as a draft to refuse.
        // Nor where a line was in a batch that is not found any more: a refusal would free the others, and that batch may have held them.
        if (e instanceof LineSentBefore && e.whole && !found) { recordBlocked(db, batchId, e.message, now(), "paid_before_restore"); throw e; }
        if (e instanceof BatchesUnread) recordBlocked(db, batchId, e.message, now(), "payment_unchecked");
        if (!(e instanceof LineSentBefore) || (!found && !prior)) throw e;
        if (!found) sentBefore = e; else {
        // Not deleted by Purser: the deletion frees each line's mark that it was sent (src/airwallex/routedRail.ts). Not run
        // line by line either: whoever submits the draft would pay those lines a second time.
        const why = `${e.message}. Airwallex also holds this batch itself (${found.id}, ${found.status})${found.status === "DRAFTING" ? ": a person must delete that draft at Airwallex, never submit it" : ""}. Nothing is sent, and nothing is paid line by line`;
        audit(db, "awx-executor", "awx_batch.left_at_airwallex", found.id, { batch_id: batchId, request_id: requestId, status: found.status, reason: e.message.slice(0, 300) }, now());
        recordBlocked(db, batchId, why, now(), "paid_before_restore");
        throw new Error(why, { cause: e });
        }
      }
    }
  }

  /** Why these lines' total does not fit the EUR floor now, or null. */
  const floorRefusal = (s: ReturnType<typeof treasuryState>, checked: Line[]): string | null => {
    // This batch's own rows (a re-run, or already written) are not counted twice: they are what the floor is judged for.
    const own = checked.reduce((sum, l) => {
      const r = db.prepare("SELECT amount, fee_estimate FROM transfers WHERE request_id = ? AND status = 'SUBMITTING'").get(l.terms.transfer_request_id) as { amount: string; fee_estimate: string } | undefined;
      return sum + (r ? toCents(r.amount) + toCents(r.fee_estimate) : 0);
    }, 0);
    const total = checked.reduce((sum, l) => sum + outCents(l.terms), 0);
    return s.eurAvailableCents - total < s.eurFloorCents + s.eurObligationsCents + eurInFlightCents(db) - own
      ? `EUR would drop under its floor, commitments and payouts under way with this batch (EUR ${fromCents(total)} with fee ceilings); nothing is sent` : null;
  };

  // A run that ended with its draft at Airwallex, resumed: what refuses the batch now deletes that draft below and closes the
  // batch, as it does before the submit. Thrown here, it would leave the lines under way for good. Past DRAFTING it is adopted.
  const drafted = resuming.has(db, batchId) && !!prior?.awx_batch_id, over: string[] = [];
  const no = (why: string): void => { if (!drafted) throw new Error(why); over.push(why); };

  // 1 and 2: every check, and in the same transaction the payout rows and the record of the Airwallex batch, under the
  // payout lock: from the moment the floor is judged, these rows count as money under way.
  const lines = await exclusive(db, async () => {
    const pre = submitted ? null : treasuryState(db, await snapshot(db, rails.rail, `pre-exec:${batchId}`));
    let checked: Line[] = [];
    beginExecution<BatchTerms>(db, batchId, (t) => {
      const filed = batchLinesOf(db, batchId).map((l) => `${l.proposal_id}:${l.terms_sha256}`);
      if (filed.join(",") !== t.lines.map((l) => `${l.proposal_id}:${l.terms_sha256}`).join(",")) throw new Error(`${batchId}: its lines no longer match the signed batch`);
      checked = t.lines.map((l) => {
        const shape = lineShapeRefusal(l);
        if (shape) throw new Error(shape);
        const row = db.prepare("SELECT p.status, p.terms_sha256, a.approved_sha256, a.decision FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.proposal_id WHERE p.proposal_id = ?").get(l.proposal_id) as
          { status: string; terms_sha256: string; approved_sha256: string | null; decision: string | null } | undefined;
        if (!row || row.terms_sha256 !== l.terms_sha256 || row.approved_sha256 !== l.terms_sha256 || row.decision !== "APPROVED") throw new Error(`${l.proposal_id} is not approved on the terms signed in the batch`);
        if (row.status !== "APPROVED" && !(prior && (row.status === "FAILED" || row.status === "EXECUTING"))) throw new Error(`${l.proposal_id} is ${row.status}, not approved`);
        const line: Line = { proposal_id: l.proposal_id, terms_sha256: l.terms_sha256, terms: l.terms as unknown as InvoicePaymentTerms };
        // Purser as a platform: only from the account the CFO signed for (the batch client acts for the same account).
        checkPayingAccount(db, line.terms, { payingAccount: rails.batches.payingAccount ?? null }, now());
        if (submitted) return line;
        const why = lineRefusalNow(db, line, now());
        if (why) no(why);
        const other = otherPayoutForBill(db, line.terms, l.terms_sha256);
        if (other) throw new Error(`${l.proposal_id}: invoice ${line.terms.invoice_no} already has a payout (${other.status}); nothing is sent`);
        return line;
      });
      const floor = pre && floorRefusal(pre, checked);
      if (floor) no(floor);
      if (!prior) db.prepare("INSERT INTO awx_batches (batch_id, request_id, awx_batch_id, status, batch_sha256, detail_json, updated_at) VALUES (?, ?, NULL, 'CREATING', ?, NULL, ?)").run(batchId, requestId, sha, now().toISOString());
      for (const l of checked) {
        if (db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(l.terms.transfer_request_id)) continue;
        // A plain insert: the one-live-payout-per-invoice index refuses a duplicate here, before anything is sent.
        db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at, origin_json) VALUES (?, ?, ?, 'EUR', 'SWIFT', ?, 'SUBMITTING', ?, ?, ?)")
          .run(l.terms.transfer_request_id, l.terms.invoice_no, l.terms.amount, l.terms.fee_max, l.terms_sha256, now().toISOString(), originJson());
      }
      // Every line stands as a row now: with all of them, never over the limit of every way of paying together (src/policy/allRails.ts).
      for (const l of submitted ? [] : checked) { const together = allRailsTermsRefusal(db, l.terms, now()); if (together) no(`${batchId}: ${together}; nothing is sent`); }
    }, now());
    // Each line moves to EXECUTING through its own guard (its hash against its own approval), as a single payment does.
    try {
      for (const l of checked) {
        const st = (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { status: string }).status;
        if (st === "APPROVED" || st === "FAILED") beginExecution(db, l.proposal_id, () => {}, now());
      }
    } catch (err) {
      for (const l of checked) {
        if ((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { status: string }).status === "EXECUTING") finishExecution(db, l.proposal_id, "FAILED", { error: (err as Error).message.slice(0, 300), batch_id: batchId }, now());
      }
      finishExecution(db, batchId, "FAILED", { error: (err as Error).message.slice(0, 300) }, now());
      throw err;
    }
    return checked;
  });

  const finishAll = (outcome: "EXECUTED" | "FAILED" | "NEEDS_REAPPROVAL", detail: Record<string, unknown>) => {
    for (const l of lines) {
      const st = (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { status: string }).status;
      if (st === "EXECUTING") finishExecution(db, l.proposal_id, outcome, { ...detail, batch_id: batchId } as never, now());
    }
    finishExecution(db, batchId, outcome, detail as never, now());
  };
  /** A line rejected with its batch at Airwallex is said so under its own id (src/payouts/atBank.ts). */
  const noteLines = (status: string) => { for (const l of lines) noteRefusedThere(db, { proposal_id: l.proposal_id, request_id: l.terms.transfer_request_id, transfer_id: null }, status, now()); };
  const itemsOf = (read: AwxBatchItem[]) => lines.map((l) => {
    const i = read.find((x) => x.requestId === l.terms.transfer_request_id);
    return { proposal_id: l.proposal_id, request_id: l.terms.transfer_request_id, item_id: i?.id ?? null, status: i?.status ?? "missing" };
  });

  /** Refuses the batch while DRAFTING: the intent is recorded first, then Airwallex deletes it; nothing is submitted. A deletion that does not come about is made later (./batchDrafts.ts). */
  const refuse = async (batch: Pick<AwxBatch, "id" | "status">, differences: string[], read: AwxBatchItem[]): Promise<OneBatchResult> => {
    // The refusal closes the lines' payouts, so their bills' next plans take the next ids: said of those, so none is planned
    // while another batch there holds one.
    for (const l of sentBefore?.inBatch ?? []) recordLedgerBehind(db, replacementRequestId(l.requestId), l.held, l.approvalSha256);
    setAwx(db, batchId, { status: "DELETING", detail: { differences } });
    if (batch.status === "DRAFTING") await rails.batches.deleteBatch(batch.id);
    closeRefusedBatch(db, batchId, lines.map((l) => l.terms.transfer_request_id), now());
    audit(db, "awx-executor", "awx_batch.refused_and_deleted", batch.id, { batch_id: batchId, reason: "refused before submit; deleted while DRAFTING, nothing submitted", differences: differences.slice(0, 20) });
    finishAll("NEEDS_REAPPROVAL", { awx_batch_id: batch.id, error: `refused before submit: ${differences.join("; ").slice(0, 280)}` });
    return { batch_id: batchId, awx_batch_id: batch.id, request_id: requestId, outcome: "REFUSED", status: "CANCELLED", differences, items: itemsOf(read) };
  };

  try {
    // 3: one batch, never two.
    /** A refusal that did not finish, and its batch is no draft there any more: finished when that is known to be this deletion (./batchDrafts.ts), else no bill is free. */
    const finishRefusal = async (there: AwxBatch | null, id: string, detail: string | null): Promise<OneBatchResult> => {
      const doubt = await notDeleted(rails, requestId, lines.map((l) => l.terms), there);
      if (doubt) throw new Error(`${doubt.why}. Nothing is sent, and no bill in it is free`);
      return refuse({ id, status: "CANCELLED" }, refusedFor(detail), []);
    };
    let batch: AwxBatch;
    try { batch = await findOrCreate(db, rails.batches, batchId, requestId, sha, lines.length, !!prior || there, there); } catch (e) {
      // The deletion went through and only its answer was lost: a deleted batch is not found there any more.
      if (prior?.status !== "DELETING" || !prior.awx_batch_id || !notFoundThere(e)) throw e;
      return await finishRefusal(null, prior.awx_batch_id, prior.detail_json);
    }
    if (batch.metadata.approval_sha256 !== sha) throw new Error(`the batch under ${requestId} at Airwallex does not carry this batch's approval hash; nothing is submitted, a person checks it`);
    const was = awxRow(db, batchId)!.status;
    if (was !== "DELETING") setAwx(db, batchId, { awx_batch_id: batch.id, status: batch.status === "DRAFTING" ? "DRAFTING" : was });
    else setAwx(db, batchId, { awx_batch_id: batch.id, status: was });
    audit(db, "awx-executor", "awx_batch.created", batch.id, { batch_id: batchId, request_id: requestId, approval_sha256: sha, items: lines.length, status: batch.status });

    if (was === "DELETING" && (batch.status === "DRAFTING" || batch.status === "CANCELLED")) {
      // A refusal that did not finish (its answer lost, a crash): finished now, never submitted.
      const detail = awxRow(db, batchId)!.detail_json;
      return batch.status === "DRAFTING" ? await refuse(batch, refusedFor(detail), []) : await finishRefusal(batch, batch.id, detail);
    }
    let read: AwxBatchItem[] = [];
    if (batch.status === "DRAFTING") {
      if (over.length) return await refuse(batch, over, []);
      // Before the checks that end in the lines being added, and again before those that end in the submission, the read-back
      // among them: the host's question, which they may not wait for in between (./beforeCreate.ts).
      const first = () => askedFirst(db, rails.rail, "batch", batch.id, terms, now);
      const kept = await first();
      if (kept) return await refuse(batch, [kept], []);
      // The batch's approval itself, before anything is added: a restart may be here to look up a batch begun on an
      // approval that does not stand (hashFirst). A draft is deleted; past DRAFTING it is adopted, below.
      const stopped = signerStopped(db, batchId);
      if (stopped) return await refuse(batch, [stopped], []);
      // 4: the items (≤ 100 per call; a Purser batch holds at most 50, so one call, and one answer of the host for it). A repeated
      // request_id is ignored by Airwallex.
      // Each payee as Airwallex has it now, before its item is added and again before the submit (src/policy/payeeAtBank.ts).
      const payees = async () => { const out: string[] = []; for (const l of lines) { const no = await payeeAtBankRefusal(db, rails.rail, l.terms); if (no) out.push(`${l.proposal_id}: ${no}`); } return out; };
      const elsewhere = await payees();
      if (elsewhere.length) return await refuse(batch, elsewhere, []);
      const items = lines.map((l) => itemOf(l, sha));
      for (let i = 0; i < items.length; i += ITEMS_PER_CALL) batch = await rails.batches.addItems(batch.id, items.slice(i, i + ITEMS_PER_CALL));
      const keptThen = await first();
      if (keptThen) return await refuse(batch, [keptThen], []);
      // 5: the quote fills each item's transfer draft; then the read-back, item by item.
      batch = await rails.batches.quoteBatch(batch.id, "MIN_15");
      read = await rails.batches.listItems(batch.id);
      const differences = compareReadBack(lines, sha, batch, read);
      audit(db, "awx-executor", "awx_batch.read_back", batch.id, {
        batch_id: batchId, items: read.length, valid: batch.validItemCount, agrees: differences.length === 0, differences: differences.slice(0, 20),
        // What Airwallex would book, per item, as read: the numbers a page about this batch shows come from here.
        read: read.map((i) => ({ request_id: i.requestId, status: i.status, amount: i.draft ? fromCents(i.draft.amountCents) : null, currency: i.draft?.currency ?? null, fee: i.draft?.feeCents != null ? fromCents(i.draft.feeCents) : null, fee_currency: i.draft?.feeCurrency ?? null, payer_pays: i.draft?.payerPaysCents != null ? fromCents(i.draft.payerPaysCents) : null })),
        quotes: batch.quotes.map((q) => ({ source_currency: q.sourceCurrency, transfer_currency: q.transferCurrency, payer_pays: fromCents(q.payerPaysCents), fee: fromCents(q.feeCents), fee_currency: q.feeCurrency })),
      });
      if (differences.length) return await refuse(batch, differences, read);
      // What Airwallex holds of these bills under another payout: one the ledger closed, or, for a batch begun before (the
      // ledger may be an older copy since), a later attempt; and under the line's own request id. Asked first: a stop set while it answers is seen below.
      const others: (string | null)[] = [sentBefore?.message ?? null];
      for (const l of lines) {
        const id = l.terms.transfer_request_id;
        others.push(await closedButHeld(db, rails.rail, l.terms, now()));
        const own = await rails.rail.findTransferByRequestIdStrict(id);
        if (own) others.push(ledgerBehindWords({ requestId: id, status: own.status }));
        const later = prior ? await laterAttemptHeld(rails.rail, id) : null;
        if (!own && !later) continue;
        if (later) others.push(ledgerBehindWords(later));
        // The refusal closes this line's payout, so its bill's next plan takes the next id: said of that one, so it is not planned.
        recordLedgerBehind(db, replacementRequestId(id), later ?? { requestId: id, status: own!.status }, l.terms_sha256);
      }
      if (asksFirst(rails.rail)) others.push(await exclusive(db, async () => floorRefusal(treasuryState(db, await snapshot(db, rails.rail, `pre-submit:${batchId}`)), lines)));
      // The holds, the payee and each line's expiry, again just before submit (several calls have passed): no call to the
      // bank may come between this and the submit.
      const moved = await payees();
      const late = [...others, ...lines.map((l) => lineRefusalNow(db, l, now())), signerStopped(db, batchId), ...moved].filter((x): x is string => !!x);
      if (late.length) return await refuse(batch, late, read);
      // 6: submit.
      batch = await rails.batches.submitBatch(batch.id);
    } else if (BEFORE_SUBMIT.has(was) || was === "DELETING") {
      // Past DRAFTING at Airwallex though Purser never recorded a submit (a lost answer, or submitted elsewhere): adopted
      // only if it holds exactly the signed items.
      read = await rails.batches.listItems(batch.id);
      const differences = compareSubmitted(lines, sha, batch, read);
      if (was === "DELETING") differences.unshift("Purser had refused this batch, yet Airwallex shows it past DRAFTING");
      if (differences.length) {
        audit(db, "awx-executor", "awx_batch.submitted_differs", batch.id, { batch_id: batchId, status: batch.status, differences: differences.slice(0, 20) });
        db.transaction(() => {
          setAwx(db, batchId, { status: batch.status, detail: { differences } });
          for (const l of lines) moveLine(db, batchId, l.terms.transfer_request_id, batch.status, now());
        }).immediate();
        finishAll("NEEDS_REAPPROVAL", { awx_batch_id: batch.id, status: batch.status, error: `at Airwallex past DRAFTING and not as signed: ${differences.join("; ").slice(0, 260)}` });
        noteLines(batch.status);
        return { batch_id: batchId, awx_batch_id: batch.id, request_id: requestId, outcome: "NOT_PAID", status: batch.status, differences, items: itemsOf(read) };
      }
    }
    const status = batch.status;
    db.transaction(() => {
      setAwx(db, batchId, { status });
      for (const l of lines) moveLine(db, batchId, l.terms.transfer_request_id, status, now());
    }).immediate();
    audit(db, "awx-executor", "awx_batch.submitted", batch.id, { batch_id: batchId, status, in_words: describeBatchStatus(status), approval_sha256: sha });
    const final = await rails.batches.listItems(batch.id).catch(() => read);
    if (!GOING.has(status)) {
      // Rejected, recalled, blocked, cancelled or failed at Airwallex: not paid, and these terms do not run again.
      finishAll("NEEDS_REAPPROVAL", { awx_batch_id: batch.id, status, error: `Airwallex ${describeBatchStatus(status)}` });
      noteLines(status);
      return { batch_id: batchId, awx_batch_id: batch.id, request_id: requestId, outcome: "NOT_PAID", status, differences: [], items: itemsOf(final) };
    }
    finishAll("EXECUTED", { awx_batch_id: batch.id, status, ...(status === "IN_APPROVAL" ? { waiting_for: "Airwallex approval" } : {}) });
    return { batch_id: batchId, awx_batch_id: batch.id, request_id: requestId, outcome: "SUBMITTED", status, differences: [], items: itemsOf(final) };
  } catch (err) {
    // The payout rows stay as they are (SUBMITTING counts them as money under way): a re-run resumes from the recorded
    // Airwallex batch, by its id or its request_id, and never creates a second one. The lines stay tied to the batch
    // (src/policy/awxBatchLink.ts), so they are never paid on their own meanwhile.
    finishAll("FAILED", { error: (err as Error).message.slice(0, 300) });
    throw err;
  }
}

async function findOrCreate(db: DB, rail: BatchTransferRail, batchId: string, requestId: string, sha: string, n: number, resuming: boolean, there = false): Promise<AwxBatch> {
  const known = awxRow(db, batchId)?.awx_batch_id;
  if (known) return rail.getBatch(known);
  if (resuming) {
    const found = await rail.findBatchByRequestId(requestId);
    if (found) { audit(db, "awx-executor", "awx_batch.adopted", found.id, { batch_id: batchId, request_id: requestId }); return found; }
  }
  // It was there when the lines were looked up: one that is not found now is not made a second time.
  if (there) throw new Error(`the batch under ${requestId} was at Airwallex a moment ago and is not found now; nothing is created, and it is looked up again at the next try`);
  // Nothing at Airwallex under its request id: a new batch is made only on an approval that stands now.
  const stopped = signerStopped(db, batchId);
  if (stopped) throw new Error(`${stopped}; no batch is created at Airwallex`);
  try {
    return await rail.createBatch({ requestId, name: `Purser ${batchId} (${n} invoices)`, metadata: { approval_sha256: sha, purser_batch: batchId, purser_company: batchCompanyTag(db) } });
  } catch (err) {
    // The answer may be lost while Airwallex made it (or it already holds this request_id): look it up, never resend.
    const found = await rail.findBatchByRequestId(requestId);
    if (found) { audit(db, "awx-executor", "awx_batch.adopted", found.id, { batch_id: batchId, request_id: requestId }); return found; }
    throw err;
  }
}

/** The payout rows' status while their batch is at Airwallex. */
function rowStatus(batchStatus: string): string {
  if (batchStatus === "IN_APPROVAL" || batchStatus.startsWith("APPROVAL_")) return batchStatus;
  if (batchStatus === "CANCELLED" || batchStatus === "FAILED") return "CANCELLED";
  return "SCHEDULED";
}

/** A line's payout as its batch is at Airwallex now. Where that closes it, it is written down under its own id, with it. */
function moveLine(db: DB, batchId: string, requestId: string, batchStatus: string, now: Date): void {
  const to = rowStatus(batchStatus), was = (db.prepare("SELECT status FROM transfers WHERE request_id = ? AND transfer_id IS NULL").get(requestId) as { status: string } | undefined)?.status;
  const moved = db.prepare("UPDATE transfers SET status = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL").run(to, now.toISOString(), requestId).changes === 1;
  if (moved && to === "CANCELLED" && was !== "CANCELLED") noteClosedWithBatch(db, batchId, requestId, batchStatus, now);
}

export function describeBatchStatus(status: string): string {
  switch (status) {
    case "DRAFTING": return "being drafted at Airwallex; nothing submitted";
    case "SCHEDULED": case "BOOKING": case "BOOKED": case "PARTIALLY_BOOKED": return `${status.toLowerCase().replace("_", " ")} at Airwallex`;
    default: return describeTransferStatus(status);
  }
}

/**
 * Reads the Airwallex batch back (GET only) and records what changed: its status, and each booked item's transfer id on
 * its payout row (from then on each payout is followed like any other, src/airwallex/approvals.ts). Never approves,
 * submits or resends anything.
 */
export async function followAirwallexBatch(db: DB, rail: BatchTransferRail, batchId: string, now = new Date()): Promise<{ status: string; changed: boolean; booked: number; mismatch: string | null }> {
  const row = awxRow(db, batchId);
  if (!row?.awx_batch_id) throw new Error(`${batchId} has no Airwallex batch`);
  const b = await rail.getBatch(row.awx_batch_id);
  const items = await rail.listItems(row.awx_batch_id);
  const changed = b.status !== row.status;
  let booked = 0;
  let mismatch: string | null = null;
  const ours = new Set((db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ?").all(batchId) as { proposal_id: string }[]).map((r) => r.proposal_id));
  const signed = new Map<string, string>();
  for (const id of ours) {
    const t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as InvoicePaymentTerms;
    signed.set(t.transfer_request_id, id);
  }
  for (const i of items) if (!signed.has(i.requestId)) mismatch = `item ${i.id} (${i.requestId}) at Airwallex is not a line the CFO signed`;
  db.transaction(() => {
    setAwx(db, batchId, { status: b.status });
    for (const i of items) {
      if (!signed.has(i.requestId)) continue;
      if (i.transferId) {
        booked++;
        db.prepare("UPDATE transfers SET transfer_id = ?, status = CASE WHEN status IN ('IN_APPROVAL', 'SCHEDULED', 'SUBMITTING') THEN 'SCHEDULED' ELSE status END, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL")
          .run(i.transferId, now.toISOString(), i.requestId);
      } else if (i.status === "BOOKING_FAILED" || i.status === "VALIDATION_FAILED") {
        // This item will never be booked: its payout row is closed, so the invoice can be paid again (a new proposal).
        if (db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status <> 'CANCELLED'").run(i.status, now.toISOString(), i.requestId).changes === 1) noteClosedWithBatch(db, batchId, i.requestId, i.status, now);
      } else if (changed) {
        moveLine(db, batchId, i.requestId, b.status, now);
        noteRefusedThere(db, { proposal_id: signed.get(i.requestId)!, request_id: i.requestId, transfer_id: null }, b.status, now);
      }
    }
  }).immediate();
  if (changed) audit(db, "awx-executor", "awx_batch.status", row.awx_batch_id, { batch_id: batchId, status: b.status, was: row.status, in_words: describeBatchStatus(b.status), booked }, now);
  if (mismatch) audit(db, "awx-executor", "awx_batch.item_not_signed", row.awx_batch_id, { batch_id: batchId, detail: mismatch }, now);
  return { status: b.status, changed, booked, mismatch };
}
