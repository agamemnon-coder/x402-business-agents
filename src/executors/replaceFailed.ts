// A failed transfer, replaced once and never twice (25 November). Airwallex: a payout can fail after it was sent (the
// supplier's bank rejects it); the money comes back and the transfer ends CANCELLED with its failure type. Until now the
// invoice then waited for a person, who filed and approved a new payment. Here Purser may send exactly one replacement:
//   - only for a supplier or invoice payment whose stored terms still hash to the approved hash (the same amount, payee,
//     currency, reference and approval hash go to Airwallex again; a new conversion is never made: the money came back
//     in the payout's own currency);
//   - only after it read the first transfer at Airwallex itself as final-failed: CANCELLED with a failure type, under our
//     own request_id, amount, currency and payee. FAILED but not yet closed waits; still under way, cancelled by a person
//     in Airwallex's approval workflow (no failure type), paid and then returned, or a read that fails: a person decides;
//   - under one new request_id derived from the first (replacementRequestId), written before it is sent, so a crash, a
//     second runner or a lost answer can only find or resend that one: Airwallex keys transfers by request_id, and the
//     ledger's one_live_transfer_per_invoice index refuses a second live payout for the invoice;
//   - once: a replacement that fails too, or whose own outcome is not known, stops for a person. Never a third send;
//   - only within REPLACE_WITHIN_DAYS of the first transfer's failure (27 Nov, red team, runner finding 5): later, the
//     approval is old news and a person decides.
// The execution guard's own checks run first, as for any execution (27 Nov, red team, runner finding 5: a replacement
// was sent on a ledger whose audit log had been rewritten): the audit chain, the signed checkpoint, the signatures
// behind the approval, the hub gate, the paying account and the Airwallex batch (hashFirst, beginExecution). Then every
// hold the executors check (the emergency stop, a pause or stop, the agent's identity, a blocked or changed payee, a
// canary found since, the payee on the sanctions list since) and
// the currency's floor on fresh balances. Every stop is audited (transfer.replace_stopped).

import { allRailsTermsRefusal } from "../policy/allRails.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { SUBMIT_SEAL, submitSealRefusal } from "../policy/submitSeal.js";
import { payeeAtBankRefusal } from "../policy/payeeAtBank.js";
import { heldUnderOwnId } from "../payouts/outside.js";
import { closedButHeld, laterAttemptHeld, ledgerBehindWords, replacementRequestId } from "../payouts/requestId.js";
import { billRequestIds, heldInUnknownBatches, heldWords, signedWith } from "../payouts/openBatches.js";
import type { BatchTransferRail } from "../airwallex/batchTransfers.js";
import { AirwallexAmbiguous, AirwallexError } from "../airwallex/client.js";
import type { AirwallexRail, PayoutRail, SandboxSim, Transfer } from "../airwallex/port.js";
import { negotiationOf, type InvoicePaymentTerms } from "../agents/euroBill.js";
import { audit } from "../audit/log.js";
import { refuseOtherTransfer } from "../payouts/atBank.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { RETURNED_AFTER_PAID } from "../payouts/feeKept.js";
import { freeCents, type PlatformFields, type SupplierPaymentTerms } from "../payouts/plan.js";
import { recordRationale } from "../payouts/rationale.js";
import { signedTerms, unsignedRefusal } from "../policy/approvals.js";
import { auditChainRefusal } from "../audit/intact.js";
import { checkpointRefusal } from "../audit/checkpointer.js";
import { approvalSignatureRefusal, signerStopped } from "../policy/signedApproval.js";
import { notaryRefusal } from "../notary/guard.js";
import { hubGateRefusal } from "../hub/gate.js";
import { checkPayingAccount } from "../airwallex/binding.js";
import { refuseIfInAwxBatch } from "../policy/awxBatchLink.js";
import { invoiceRefusal } from "../policy/letGo.js";
import { coolingRefusal } from "../policy/payeeCooling.js";
import { canaryHoldWords } from "../policy/canary.js";
import { sanctionsCreateHold } from "../compliance/sanctions/gate.js";
import { secureTimes } from "../time/secureClock.js";
import { callbackRefusal } from "../policy/callbackVerify.js";
import { vopRefusal } from "../policy/vop.js";
import { exclusive } from "../policy/payoutLock.js";
import { originJson, withOrigin } from "../provenance/origin.js";
import { floorReasonNow, holdReason as invoiceHold, payeeReason, REFUSED_AT_CREATE } from "./invoicePayment.js";
import { holdReason as supplierHold } from "./supplierPayment.js";

/** What a replacement needs of Airwallex: read a transfer, find one by request_id, the balances, and create a payout. */
export type ReplaceRail = Pick<PayoutRail, "getTransfer" | "readPayee" | "findTransferByRequestIdStrict" | "balancesAll" | "createPayoutTransfer"> & Pick<AirwallexRail, "createTransfer" | "balances">;

export type ReplaceOutcome =
  | { outcome: "replaced"; original: string; request_id: string; transfer: Transfer; adopted: boolean }
  | { outcome: "already_replaced"; original: string; request_id: string; status: string }
  /** Airwallex has it FAILED but has not closed it yet: nothing is sent; the follow-up asks again later. */
  | { outcome: "waiting"; original: string; reason: string }
  /** Nothing is sent; a person decides (transfer.replace_stopped). */
  | { outcome: "stopped"; code: StopCode; reason: string };

export type StopCode = "not_a_payout" | "terms_changed" | "platform_fee" | "not_sent" | "read_failed" | "not_this_payout" | "returned_after_paid"
  | "cancelled_not_failed" | "not_failed" | "held" | "floor" | "refused_at_create" | "replacement_unknown" | "replaced_once" | "guard" | "too_late";

/**
 * How long after the first transfer's failure Purser may still replace it (27 Nov, red team, runner finding 5): a week.
 * A bank's rejection comes back within days; a replacement asked for later than this goes to a person, who files a new
 * payment if it is still owed. Measured from when Purser first recorded the failure, or, when it has recorded none yet,
 * from when the first transfer was sent (earlier than its failure, so never longer).
 */
export const REPLACE_WITHIN_DAYS = 7;

/** When the first transfer failed as far as the ledger knows: its first FAILED or CANCELLED status read, else its send. */
function failedSince(db: DB, row: Row): string | null {
  const seen = db.prepare(`SELECT MIN(ts) AS at FROM audit_log WHERE subject IN (?, ?) AND event = 'transfer.status'
    AND json_extract(payload_json, '$.status') IN ('FAILED', 'CANCELLED')`).get(row.transfer_id ?? "", row.request_id) as { at: string | null };
  if (seen.at) return seen.at;
  const sent = db.prepare("SELECT MIN(ts) AS at FROM audit_log WHERE subject = ? AND event IN ('transfer.created', 'transfer.adopted')").get(row.transfer_id ?? "") as { at: string | null };
  return sent.at;
}

/**
 * Why the execution guard would not let this payment run now, or null: the same checks hashFirst and beginExecution
 * (src/policy/hashFirst.ts, src/policy/approvals.ts) make before any money moves, for a replacement too.
 */
/** Why the payee's account takes no new money now, or null: the same three the execution guard asks (src/policy/approvals.ts). */
function payeeRefusal(db: DB, t: Terms, now: Date): string | null {
  const terms = t as unknown as Record<string, unknown>;
  return coolingRefusal(db, terms, secureTimes(db, now).waiting) ?? callbackRefusal(db, terms) ?? vopRefusal(db, terms);
}

function guardRefusal(db: DB, rail: unknown, proposalId: string, t: Terms, now: Date): string | null {
  const tampered = auditChainRefusal(db);
  if (tampered) return tampered;
  // Sentinel Guard holds this payment or froze its payee: a replacement sends money as the first send did (22 Dec).
  const guarded = guardHoldRefusal(db, proposalId, t);
  if (guarded) return guarded;
  const unanchored = checkpointRefusal(db, "payment", now);
  if (unanchored) return unanchored;
  // 4 Dec: each notary co-signs one payout per terms; above the first notary tier a replacement is a person's decision.
  const unsigned = approvalSignatureRefusal(db, proposalId) ?? notaryRefusal(db, proposalId, now, { replacement: true });
  if (unsigned) return unsignedRefusal(unsigned);
  const p = db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256, created_by, status FROM proposals WHERE proposal_id = ?").get(proposalId) as Parameters<typeof hubGateRefusal>[1];
  const hub = hubGateRefusal(db, p, now);
  if (hub) return hub;
  // 22 Dec: what the guard asks about the payee's account, asked again: a supplier's denial, a call-back that is missing
  // or was an e-mail, the bank's no match and the cooling-off may all have come since the first send.
  const payee = payeeRefusal(db, t, now);
  if (payee) return payee;
  try {
    checkPayingAccount(db, t, rail as { payingAccount?: string | null }, now);
    refuseIfInAwxBatch(db, proposalId);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}

type Terms = (SupplierPaymentTerms | InvoicePaymentTerms) & PlatformFields;
type Row = { request_id: string; transfer_id: string | null; status: string; failure_type: string | null };

// The one request_id a payout's replacement is sent under: derived from the first, so every runner finds the same one.
// Since 30 Nov it lives with the payout's own (src/payouts/requestId.ts): a new plan after a closed attempt takes the
// same next id, so a replacement and a re-plan of the bill can never both be sent.
export { replacementRequestId };

const DONE = new Set(["FAILED", "CANCELLED"]);
/** The failure type of a replacement row Purser closed before its create because a hold was set. */
const HELD = "held_by_purser";
/** A person's or Airwallex's own stop that is not a payment failure: approval rejected, recalled or blocked. */
const NOT_A_FAILURE = new Set(["APPROVAL_REJECTED", "APPROVAL_RECALLED", "APPROVAL_BLOCKED"]);
const codeOf = (e: unknown) => (e instanceof AirwallexError ? e.code : (e as { code?: string }).code) ?? "";

/**
 * Replaces the failed payout of an executed supplier or invoice payment once, as the header says. `sim` (sandbox only)
 * moves the replacement to PAID through Airwallex's simulation API, as the executors do. Never throws for a payment
 * reason: the outcome says what happened, and every stop is audited for a person. `batches`: Airwallex's batches, read
 * for one this ledger does not know that holds the bill already (a host without them has none to read).
 */
export async function replaceFailedPayout(db: DB, rail: ReplaceRail, sim: SandboxSim | null, proposalId: string, now: () => Date = () => new Date(), batches: BatchTransferRail | null = null): Promise<ReplaceOutcome> {
  const { approvalOrigin } = await import("./index.js");
  const origin = approvalOrigin(db, proposalId);
  const run = () => replace(db, rail, sim, proposalId, now, batches);
  const out = await (origin ? withOrigin(origin, run) : run());
  recordRationale(db, proposalId, null, now());
  return out;
}

async function replace(db: DB, rail: ReplaceRail, sim: SandboxSim | null, proposalId: string, now: () => Date, batches: BatchTransferRail | null): Promise<ReplaceOutcome> {
  const kind = (db.prepare("SELECT kind FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string } | undefined)?.kind;
  let original = proposalId;
  const stop = (code: StopCode, reason: string): ReplaceOutcome => {
    audit(db, "awx-executor", "transfer.replace_stopped", original, { proposal_id: proposalId, code, reason: reason.slice(0, 300), next: "nothing was sent; a person decides" }, now());
    return { outcome: "stopped", code, reason };
  };
  if (kind !== "supplier_payment" && kind !== "invoice_payment") return stop("not_a_payout", `${proposalId} is not a supplier or invoice payment`);
  // The same approved terms: the stored terms still hash to the hash the CFO's approval records.
  const signed = signedTerms<Terms>(db, proposalId);
  if (!signed.ok) return stop("terms_changed", signed.reason);
  const t = signed.terms;
  const sha = signed.sha256;
  original = t.transfer_request_id;
  // Purser's fee rides on the payout it was signed with; a payout carrying it is not replaced by code.
  if (t.platform_fee) return stop("platform_fee", "the payout carried Purser's platform fee; a replacement with it is left to a person");
  const row = db.prepare("SELECT request_id, transfer_id, status, failure_type FROM transfers WHERE request_id = ?").get(original) as Row | undefined;
  if (!row?.transfer_id) return stop("not_sent", "no transfer of this payment is at Airwallex; nothing to replace (an unsent row is the reconciliation's)");
  const newId = replacementRequestId(original);

  // Replaced before: never a second replacement. One whose outcome is not known yet is looked up by its own request_id.
  const prior = db.prepare("SELECT request_id, transfer_id, status, failure_type FROM transfers WHERE replaces_request_id = ?").get(original) as Row | undefined;
  if (prior) {
    // Held by Purser right before its create (below): nothing was sent under it, and it is never tried again by code.
    if (!prior.transfer_id && prior.status === "CANCELLED" && prior.failure_type === HELD) return stop("held", `the replacement ${prior.request_id} was held by Purser before its create; nothing was sent, and it is not tried again (a new proposal pays it)`);
    if (!prior.transfer_id) {
      let found: Transfer | undefined;
      try { found = await rail.findTransferByRequestIdStrict(prior.request_id); } catch { found = undefined; }
      if (!found || !isThis(found, t, prior.request_id)) return stop("replacement_unknown", `the replacement ${prior.request_id} was written but Airwallex does not show it; nothing is sent again under another request_id`);
      return adopt(db, t, sha, original, found, sim, now, stop);
    }
    let cur: Transfer;
    try { cur = await rail.getTransfer(prior.transfer_id); } catch (e) { return stop("read_failed", `the replacement ${prior.transfer_id} could not be read (${(e as Error).message.slice(0, 120)})`); }
    if (!isThis(cur, t, prior.request_id)) return changed(db, proposalId, cur, stop);
    note(db, prior.transfer_id, prior.status, cur, now());
    if (DONE.has(cur.status) || NOT_A_FAILURE.has(cur.status)) return stop("replaced_once", `the replacement ${prior.transfer_id} is ${cur.status} too; a payout is replaced once, never twice`);
    return { outcome: "already_replaced", original, request_id: prior.request_id, status: cur.status };
  }

  // When it failed, as recorded before this read writes its own status row below.
  const failedAt = failedSince(db, row);
  // The first transfer, read at Airwallex now: it must be this payout, and final-failed.
  let first: Transfer;
  try { first = await rail.getTransfer(row.transfer_id); } catch (e) { return stop("read_failed", `the transfer ${row.transfer_id} could not be read at Airwallex (${(e as Error).message.slice(0, 120)}); whether it failed is not known`); }
  if (!isThis(first, t, original)) return stop("not_this_payout", `Airwallex's transfer ${first.id} is not this payout's (request_id, amount, currency or payee differ)`);
  note(db, row.transfer_id, row.status, first, now());
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(RETURNED_AFTER_PAID, row.transfer_id)) {
    return stop("returned_after_paid", "it was paid and then returned by the supplier's bank; nothing is sent again under this approval");
  }
  if (first.status === "FAILED") return { outcome: "waiting", original, reason: "Airwallex has it FAILED and has not closed it yet; asked again once it is" };
  if (first.status === "CANCELLED" && !first.failureType) return stop("cancelled_not_failed", "cancelled at Airwallex without a failure (a person's decision in Airwallex); it is not replaced");
  if (first.status !== "CANCELLED") return stop(NOT_A_FAILURE.has(first.status) ? "cancelled_not_failed" : "not_failed", `Airwallex has it ${first.status}, not failed`);
  const since = failedAt;
  if (!since || now().getTime() - Date.parse(since) > REPLACE_WITHIN_DAYS * 86_400_000) {
    return stop("too_late", `the first transfer failed ${since ? `on ${since.slice(0, 10)}` : "at a time not on record"}, more than ${REPLACE_WITHIN_DAYS} days ago; a person decides whether it is still owed`);
  }
  // The execution guard, as for any payment that moves money now.
  const guard = guardRefusal(db, rail, proposalId, t, now());
  if (guard) return stop("guard", guard);

  // Another payment of this bill at Airwallex: one the ledger closed as never sent, a later attempt than this replacement, or
  // an item of a batch this ledger does not know (src/payouts/openBatches.ts): a person's.
  let earlier: string | null, there: Transfer | undefined;
  try {
    earlier = await closedButHeld(db, rail, t, now());
    const later = earlier ? null : await laterAttemptHeld(rail, newId);
    if (later) earlier = ledgerBehindWords(later);
    const held = earlier ? undefined : (await heldInUnknownBatches(db, batches ?? null, [{ proposalId, requestId: original, all: billRequestIds(db, t, newId) }, ...signedWith(db, proposalId)], { now: now() })).find((h) => h.proposalId === proposalId);
    if (held) earlier = heldWords(held);
    if (!earlier) there = await heldUnderOwnId(db, rail, newId);
  } catch (e) { return stop("read_failed", `whether Airwallex holds another payment of this bill could not be read (${(e as Error).message.slice(0, 120)})`); }
  if (earlier) return stop("held", earlier);

  // The approval itself (signerStopped: a new send needs a key that still stands), the invoice it pays (rejected, or copied by another supplier's since: src/policy/letGo.ts), every hold the executor checks, then the floor on fresh balances, before anything is written.
  const holdNow = () => invoiceRefusal(db, proposalId, { replacement: true }) ?? (kind === "supplier_payment" ? supplierHold(db, t as SupplierPaymentTerms, now()) : invoiceHold(db, t as InvoicePaymentTerms, now()) ?? payeeReason(db, t as InvoicePaymentTerms)) ?? allRailsTermsRefusal(db, { ...t, kind, transfer_request_id: newId }, now()) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, proposalId, t, now()) ?? signerStopped(db, proposalId);
  const held = holdNow();
  if (held) return stop("held", held);
  const fee = kind === "supplier_payment" ? (t as SupplierPaymentTerms).fee_reserve : (t as InvoicePaymentTerms).fee_max;
  const written = await exclusive(db, async (): Promise<string | null> => {
    if (kind === "invoice_payment") {
      const why = await floorReasonNow(db, rail as unknown as AirwallexRail, t as InvoicePaymentTerms);
      if (why) return why;
    } else {
      const fresh = await rail.balancesAll();
      if (freeCents(db, fresh, t.currency, newId, proposalId) - toCents(t.amount) - toCents(fee) < 0) return `${t.currency} would now drop under its floor, commitments and payouts under way`;
    }
    // Written before it is sent, once: the unique index allows one live payout per invoice, and the check below one
    // replacement per payout, in the same transaction.
    return db.transaction((): string | null => {
      const together = allRailsTermsRefusal(db, { ...t, kind, transfer_request_id: newId }, now());
      if (together) return together;
      if (db.prepare("SELECT 1 FROM transfers WHERE replaces_request_id = ? OR request_id = ?").get(original, newId)) return "replaced already by another runner, or by a new payment of the bill";
      db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, replaces_request_id, approval_sha256, updated_at, origin_json) VALUES (?, ?, ?, ?, ?, ?, 'SUBMITTING', ?, ?, ?, ?)")
        .run(newId, t.invoice_no, t.amount, t.currency, t.method, fee, original, sha, now().toISOString(), originJson());
      return null;
    }).immediate();
  });
  if (written) return stop(written.startsWith("replaced already") ? "replaced_once" : "floor", written);

  // At Airwallex already under its own id, and not known here: nothing is sent, and only exactly this replacement is adopted.
  if (there) return isThis(there, t, newId) ? adopt(db, t, sha, original, there, sim, now, stop) : stop("replacement_unknown", `Airwallex holds transfer ${there.id} under the replacement's request id ${newId}, and it is not this payout; nothing is sent, a person checks it`);

  // Review of 26 Nov: the holds again right before the create, so one set during the floor's round-trip (the emergency
  // stop, a pause, a revocation) stops it. The written row is closed as never sent, and the replacement is spent.
  // And the submit seal (src/policy/submitSeal.ts): the signed terms, their approval and the signed payee, and the guard's
  // hold or freeze set since (the balance reads above take time), right before the send.
  // The payee as Airwallex has it now is read just before them (src/policy/payeeAtBank.ts).
  const atBank = await payeeAtBankRefusal(db, rail, { proposal_id: proposalId, beneficiary_id: t.beneficiary_id, transfer_request_id: newId });
  const heldAtCreate = submitSealRefusal(db, t, sha, { statuses: ["EXECUTED", "FAILED", "EXECUTING"] }) ?? guardHoldRefusal(db, proposalId, t) ?? payeeRefusal(db, t, now()) ?? holdNow() ?? atBank;
  if (heldAtCreate) {
    db.transaction(() => {
      db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
        .run(HELD, `not sent: ${heldAtCreate}`.slice(0, 300), now().toISOString(), newId);
      audit(db, "awx-executor", "transfer.held_before_create", newId, { before: "transfer", reason: heldAtCreate.slice(0, 300), proposal_id: proposalId, request_id: newId, replaces: original, amount: `${t.currency} ${t.amount}`, approval_sha256: sha, ...(heldAtCreate.startsWith(`${SUBMIT_SEAL}:`) ? { code: SUBMIT_SEAL } : {}) }, now());
    })();
    return stop("held", heldAtCreate);
  }

  let made: Transfer;
  try {
    made = kind === "invoice_payment"
      ? await rail.createTransfer({ requestId: newId, beneficiaryId: t.beneficiary_id, amountCents: toCents(t.amount), currency: "EUR", sourceCurrency: "EUR", ...(t.method === "LOCAL" ? { method: "LOCAL" as const } : {}), reference: t.reference, reason: t.reason, approvalSha256: sha, ...(negotiationOf(t) ? { agreementSha256: negotiationOf(t)!.agreement_sha256 } : {}) })
      : await rail.createPayoutTransfer({ requestId: newId, beneficiaryId: t.beneficiary_id, amountCents: toCents(t.amount), currency: t.currency, sourceCurrency: t.currency, method: (t as SupplierPaymentTerms).method, reference: t.reference, reason: t.reason, approvalSha256: sha });
  } catch (e) {
    if (REFUSED_AT_CREATE.has(codeOf(e)) && (!(e instanceof AirwallexError) || e.status === 400) && !(e instanceof AirwallexAmbiguous)) {
      // Refused outright at its first send: nothing was made. The row is closed, and the replacement is spent: never another.
      db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
        .run(codeOf(e), `replacement refused by Airwallex at create: ${codeOf(e)}`, now().toISOString(), newId);
      return stop("refused_at_create", `Airwallex refused the replacement at create (${codeOf(e)}); nothing was made`);
    }
    // A lost answer, a duplicate, a server error: Airwallex may hold it. Looked up by its own request_id, never resent blind.
    let found: Transfer | undefined;
    try { found = await rail.findTransferByRequestIdStrict(newId); } catch { found = undefined; }
    if (!found || !isThis(found, t, newId)) return stop("replacement_unknown", `the replacement's outcome is not known (${(e as Error).message.slice(0, 120)}); it stays written under ${newId} and is never sent under another`);
    return adopt(db, t, sha, original, found, sim, now, stop);
  }
  return finish(db, t, sha, original, newId, made, false, sim, now, stop);
}

/** Airwallex's transfer is this payout under this request_id: the amount, currency and payee the CFO approved. */
function isThis(found: Transfer, t: Terms, requestId: string): boolean {
  return found.requestId === requestId && found.amountCents === toCents(t.amount) && found.currency === t.currency && (found.beneficiaryId == null || found.beneficiaryId === t.beneficiary_id);
}

type Stop = (code: StopCode, reason: string) => ReplaceOutcome;
/** The replacement at Airwallex is not the payment that was signed: flagged, never paid on the row, for a person. */
function changed(db: DB, proposalId: string, tr: Transfer, stop: Stop): ReplaceOutcome {
  try { refuseOtherTransfer(db, proposalId, tr); } catch (e) { return stop("not_this_payout", (e as Error).message); }
  return stop("not_this_payout", `Airwallex's transfer ${tr.id} is not the replacement that was signed (request_id, amount, currency or payee differ)`);
}

/** The ledger row follows Airwallex's status when it changed. */
function note(db: DB, transferId: string, was: string, fresh: Transfer, at: Date): void {
  if (fresh.status === was) return;
  db.prepare("UPDATE transfers SET status = ?, failure_type = ?, failure_reason = ?, updated_at = ? WHERE transfer_id = ?").run(fresh.status, fresh.failureType ?? null, fresh.failureReason ?? null, at.toISOString(), transferId);
  audit(db, "awx-executor", "transfer.status", transferId, { status: fresh.status, read: "read at Airwallex before a replacement" }, at);
}

function adopt(db: DB, t: Terms, sha: string, original: string, found: Transfer, sim: SandboxSim | null, now: () => Date, stop: Stop): Promise<ReplaceOutcome> {
  return finish(db, t, sha, original, found.requestId, found, true, sim, now, stop);
}

async function finish(db: DB, t: Terms, sha: string, original: string, newId: string, tr: Transfer, adopted: boolean, sim: SandboxSim | null, now: () => Date, stop: Stop): Promise<ReplaceOutcome> {
  const at = now();
  const first = db.prepare("SELECT transfer_id, failure_type FROM transfers WHERE request_id = ?").get(original) as { transfer_id: string; failure_type: string | null };
  db.transaction(() => {
    db.prepare("UPDATE transfers SET transfer_id = ?, status = ?, updated_at = ? WHERE request_id = ?").run(tr.id, isThis(tr, t, newId) ? tr.status : "PROCESSING", at.toISOString(), newId);
    audit(db, "awx-executor", adopted ? "transfer.adopted" : "transfer.created", tr.id, { request_id: newId, replaces: original, amount: `${t.currency} ${t.amount}`, beneficiary_id: t.beneficiary_id, status: tr.status, approval_sha256: sha }, at);
    audit(db, "awx-executor", "transfer.replaced", original, {
      proposal_id: t.proposal_id, first_transfer: first.transfer_id, failure_type: first.failure_type, replacement_request_id: newId, replacement_transfer: tr.id,
      same_terms: { amount: `${t.currency} ${t.amount}`, beneficiary_id: t.beneficiary_id, approval_sha256: sha }, once: "a payout is replaced once; if this one fails too, a person decides",
    }, at);
  }).immediate();
  if (!isThis(tr, t, newId)) return changed(db, t.proposal_id, tr, stop);
  let cur = tr;
  if (sim && !["IN_APPROVAL", "PAID"].includes(cur.status)) {
    // Sandbox only: the settlement Airwallex simulates, as the executors do (src/executors/supplierPayment.ts).
    for (const to of ["SENT", "PAID"] as const) {
      if (cur.status === to) continue;
      cur = await sim.transitionTransfer(tr.id, to);
      if (!isThis(cur, t, newId)) return changed(db, t.proposal_id, cur, stop);
      db.prepare("UPDATE transfers SET status = ?, updated_at = ? WHERE transfer_id = ?").run(cur.status, now().toISOString(), tr.id);
      audit(db, "awx-executor", "transfer.status", tr.id, { status: cur.status }, now());
    }
    if (cur.fee) db.prepare("UPDATE transfers SET fee_actual = ? WHERE transfer_id = ?").run(`${cur.fee.currency} ${fromCents(cur.fee.cents)}`, tr.id);
  }
  return { outcome: "replaced", original, request_id: newId, transfer: cur, adopted };
}

/**
 * The follow-up's hook (src/payouts/follow.ts FollowOptions.replaceFailed) for a runner that switched replacements on
 * (KIT11_REPLACE_FAILED_PAYOUT=on): null when it is off, or when the rail cannot also send a Kit 11 euro payout.
 */
export function replaceFailedHook(db: DB, rail: unknown, env: Record<string, string | undefined> = process.env, batches: BatchTransferRail | null = null): ((proposalId: string) => Promise<string>) | null {
  const r = rail as Partial<ReplaceRail>;
  if (env.KIT11_REPLACE_FAILED_PAYOUT !== "on" || typeof r.createTransfer !== "function" || typeof r.createPayoutTransfer !== "function") return null;
  return async (proposalId) => {
    // Asked once: a payout replaced already, or whose replacement stopped for a person, is not asked again.
    const t = db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(proposalId) as { r: string | null } | undefined;
    if (t?.r && (db.prepare("SELECT 1 FROM transfers WHERE replaces_request_id = ?").get(t.r) || db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.replace_stopped' AND subject = ?").get(t.r))) return "asked before";
    const out = await replaceFailedPayout(db, rail as ReplaceRail, null, proposalId, undefined, batches);
    return out.outcome === "replaced" ? `replaced: ${out.transfer.status}` : out.outcome;
  };
}
