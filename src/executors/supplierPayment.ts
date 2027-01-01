// Executes an approved supplier_payment (src/payouts/plan.ts): the conversion on the approved quote, if any, then the
// payout in the invoice's currency on the approved method, both carrying the approval hash and built only from the
// approved terms. Each runs under its own request_id as a saga step (src/policy/saga.ts): after a crash a step that
// started is finished, never made twice. The transfer follows Kit 11's discipline (src/executors/invoicePayment.ts,
// submitTransfer; red team of 8 November): a row with a transfer id is fetched; a row closed as refused is never sent
// again; a written row is looked up strictly by request_id before anything is sent; a row is closed as refused only on
// its first send and only for Airwallex's documented 400 refusals; a duplicate_request answer resolves the transfer
// Airwallex already holds. Whenever nothing exists at Airwallex yet, the floors are checked again on fresh balances,
// whatever an earlier attempt began. What a payment speaks for while it runs (a conversion on its way, a payout not
// yet written) is held in payout_reservations from the moment its execution begins, so a second payment executed at
// the same time counts it.

import { allRailsTermsRefusal } from "../policy/allRails.js";
import { releasedPayout } from "./releaseGate.js";
import { AirwallexAmbiguous, AirwallexError } from "../airwallex/client.js";
import type { PayoutRail, SandboxSim, Transfer } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import { NOT_THIS_THERE, heldUnderOwnId } from "../payouts/outside.js";
import { recordLedgerBehind, refuseIfLedgerBehind } from "../payouts/requestId.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { otherPayoutForBill } from "../agents/euroBill.js";
import { beginExecution, finishExecution } from "../policy/approvals.js";
import { hashFirst } from "../policy/hashFirst.js";
import { heldUnopened } from "../db/accountMark.js";
import { canaryHoldWords } from "../policy/canary.js";
import { guardHoldRefusal } from "../policy/guardHold.js";
import { answered, billOf, conversionUnanswered, unansweredRefusal } from "../policy/conversions.js";
import { invoiceRefusal } from "../policy/letGo.js";
import { askedFirst, asksFirst } from "./beforeCreate.js";
import { convertOnce, noteExchangeMissing, sentBeforeExchange } from "./convertOnce.js";
import { sanctionsCreateHold } from "../compliance/sanctions/gate.js";
import { SUBMIT_SEAL, submitSealRefusal, windowOver } from "../policy/submitSeal.js";
import { payeeAtBankRefusal } from "../policy/payeeAtBank.js";
import { resendStopped, signerStopped } from "../policy/signedApproval.js";
import { authorize } from "../policy/principals.js";
import { corridorRefusalOf, counterpartyAllowed, paused } from "../policy/rules.js";
import { closedPayoutWords, closeHeldRow, haltWords } from "../policy/emergencyStop.js";
import { HeldBeforeCreate } from "../airwallex/routedRail.js";
import { exclusive, holdPayout, releasePayout } from "../policy/payoutLock.js";
import { closedIfRefusedBeforeAnyStep, step } from "../policy/saga.js";
import { stopped } from "../policy/velocity.js";
import { originJson } from "../provenance/origin.js";
import { freeCents, type PlatformFields, type SupplierPaymentTerms } from "../payouts/plan.js";
import { platformFeeOn } from "../lib/platformFee.js";
import { checkPayingAccount } from "../airwallex/binding.js";
import { exponentProblem } from "../lib/currencyExponent.js";
import { entityRefusal } from "../policy/entities.js";
import { REFUSED_AT_CREATE } from "./invoicePayment.js";
import { inAirwallexApproval } from "../airwallex/approvals.js";
import { leftOpen, refuseOtherTransfer } from "../payouts/atBank.js";
import { withRationale } from "../payouts/rationale.js";

const hold = holdPayout;
const release = releasePayout;

type Row = { transfer_id: string | null; status: string; failure_type: string | null };
const transferRow = (db: DB, t: SupplierPaymentTerms) => db.prepare("SELECT transfer_id, status, failure_type FROM transfers WHERE request_id = ?").get(t.transfer_request_id) as Row | undefined;
const converted = (db: DB, requestId: string) => db.prepare("SELECT conversion_id, buy_amount, sell_amount, status FROM fx_conversions WHERE request_id = ?").get(requestId) as
  { conversion_id: string; buy_amount: string; sell_amount: string; status: string } | undefined;
const payoutCents = (t: SupplierPaymentTerms) => toCents(t.amount) + toCents(t.fee_reserve) + toCents((t as PlatformFields).platform_fee?.amount ?? "0.00");
const closedError = (t: SupplierPaymentTerms, row: Row) => new Error(closedPayoutWords(t.transfer_request_id, row.failure_type));
const floorError = (t: SupplierPaymentTerms) => new Error(`${t.currency} would now drop under its floor, commitments and payouts under way; a new proposal is needed`);

/**
 * The payment, then its rationale (src/payouts/rationale.ts): why this account, currency and rail, under which rule and
 * approval, or why it was refused. Stored whatever the outcome, from the record only; it never changes the outcome.
 */
export async function executeSupplierPayment(db: DB, rail: PayoutRail, sim: SandboxSim | null, proposalId: string, now = () => new Date()): Promise<{ conversionId: string | null; transfer: Transfer }> {
  return withRationale(db, proposalId, now, () => runSupplierPayment(db, rail, sim, proposalId, now));
}

async function runSupplierPayment(db: DB, rail: PayoutRail, sim: SandboxSim | null, proposalId: string, now: () => Date): Promise<{ conversionId: string | null; transfer: Transfer }> {
  // Hash first (19 November): changed terms reach nothing outside Purser, not even the balance read below.
  hashFirst(db, proposalId);
  const sha = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
  const begun = (name: string) => !!db.prepare("SELECT 1 FROM money_steps WHERE action_id = ? AND step = ?").get(proposalId, name);

  // The balances are read and judged, and what this payment speaks for is held, before any other payment can read them.
  const terms = await exclusive(db, async () => {
    const pre = await rail.balancesAll();
    return closedIfRefusedBeforeAnyStep(db, proposalId, () => beginExecution<SupplierPaymentTerms>(db, proposalId, (t) => {
      if (t.kind !== "supplier_payment") throw new Error(`${proposalId} is not a supplier payment`);
      // P13-006: the payout and its conversion are exact amounts of their currencies (ISO 4217 minor units).
      const conv = t.conversion;
      const inexact = exponentProblem(toCents(t.amount), t.currency) ?? (conv ? exponentProblem(toCents(conv.buy_amount), conv.buy_currency) ?? exponentProblem(toCents(conv.sell_amount), conv.sell_currency) : null);
      if (inexact) throw new Error(`${proposalId}: ${inexact}`);
      // Purser as a platform: the payout leaves only the account the CFO signed for, the company's own in its binding,
      // and a fee only within the cap to Purser's account (docs/airwallex-platform.md, red team 6).
      checkPayingAccount(db, t as SupplierPaymentTerms & PlatformFields, rail, now());
      const held = holdReason(db, t, now());
      if (held) throw new Error(held);
      // And the release rules (src/executors/releaseGate.ts): the account and the amount through payoutInputs.
      releasedPayout(db, t, sha);
      // The bill as issued and a negotiation's agreed invoice of it are one bill (red team, runner finding 2).
      const other = otherPayoutForBill(db, t, sha, { lookUp: !!transferRow(db, t) });
      if (other) throw new Error(`invoice ${t.invoice_no} ${other.status === "PAID" ? "is already paid" : `already has a payout (${other.status})`} by another proposal; nothing is converted or paid`);
      const row = transferRow(db, t);
      if (row?.status === "CANCELLED") throw closedError(t, row);
      // Written: the transfer step resolves it at Airwallex first; anything it sends again is checked on fresh balances.
      if (row) return;
      const c = t.conversion;
      const pending = c && !converted(db, c.request_id);
      // One conversion per bill (src/policy/conversions.ts): another payment of it may have converted already.
      const converting = pending ? unansweredRefusal(db, billOf(db, t), proposalId) : null;
      if (converting) throw new Error(converting);
      if (c && pending && begun("conversion")) return; // its outcome is unknown: the step looks it up before anything else
      if (c && pending) {
        if (Date.parse(c.valid_to) - 30_000 <= now().getTime()) throw new Error(`quote ${c.quote_id} expired at ${c.valid_to}; approval void`);
        const q = db.prepare("SELECT used_by_conversion FROM fx_quotes WHERE quote_id = ?").get(c.quote_id) as { used_by_conversion: string | null } | undefined;
        if (!q) throw new Error(`unknown quote ${c.quote_id}`);
        if (q.used_by_conversion && q.used_by_conversion !== c.request_id) throw new Error(`quote ${c.quote_id} was already used`);
        if (freeCents(db, pre, c.sell_currency, undefined, proposalId) - toCents(c.sell_amount) < 0) throw new Error(`${c.sell_currency} would now drop under its floor; a new proposal is needed`);
      }
      const incoming = c && pending ? toCents(c.buy_amount) : 0;
      if (freeCents(db, pre, t.currency, t.transfer_request_id, proposalId) + incoming - payoutCents(t) < 0) throw floorError(t);
      // Spoken for in the same transaction as the check: a payment executed at the same time counts it.
      if (c && pending) hold(db, proposalId, c.request_id, c.sell_currency, toCents(c.sell_amount));
      hold(db, proposalId, t.transfer_request_id, t.currency, payoutCents(t) - incoming);
    }, now()), now());
  });

  let conversionId: string | null = null;
  try {
    // P07-023: before the first send of the payout's request id, and before any money step starts (the conversion too),
    // the bill's next attempts' ids are looked up at Airwallex; one there means this ledger is behind (a backup that
    // forgot an attempt Airwallex never recorded) and nothing is converted, written or sent; no step is started.
    const putBack = sentBeforeExchange(db, terms);
    await refuseIfLedgerBehind(db, rail, terms.transfer_request_id, sha, terms, putBack ? { again: true } : {});
    // And its own request id, where no host's record answers for it (src/payouts/outside.ts heldUnderOwnId): what is there is adopted or held in step 2, never sent again.
    const there = await heldUnderOwnId(db, rail, terms.transfer_request_id);
    // It left without this payment's own conversion, as after an older copy planned the bill anew: nothing is converted for money that is out. Not this payout, live: a person.
    const unconverted = there && terms.conversion && !converted(db, terms.conversion.request_id) && !(await rail.findConversionByRequestId(terms.conversion.request_id)) ? terms.conversion.request_id : null;
    if (there && unconverted && !isLive(there, terms)) {
      recordLedgerBehind(db, terms.transfer_request_id, { requestId: terms.transfer_request_id, status: there.status }, sha);
      throw new Error(NOT_THIS_THERE(there));
    }
    if (unconverted) release(db, unconverted);
    if (terms.conversion && !unconverted) {
      const c = terms.conversion;
      const conv = await step(db, proposalId, 1, "conversion", c.request_id, async (retry) => {
        const done = converted(db, c.request_id);
        if (done) return { conversionId: done.conversion_id, buyAmountCents: toCents(done.buy_amount), sellAmountCents: toCents(done.sell_amount), status: done.status, adopted: false };
        db.prepare("UPDATE fx_quotes SET used_by_conversion = ? WHERE quote_id = ? AND (used_by_conversion IS NULL OR used_by_conversion = ?)").run(c.request_id, c.quote_id, c.request_id);
        return convertOnce(db, {
          proposalId, requestId: c.request_id, validTo: c.valid_to, retry: retry || putBack || !!there, now,
          find: () => rail.findConversionByRequestId(c.request_id),
          first: () => askedFirst(db, rail, "conversion", c.request_id, terms, now),
          before: async (again, kept) => {
            // Nothing under its request_id: the conversion is made now, so its floor is checked again on fresh balances.
            if ((again || asksFirst(rail)) && !kept) await exclusive(db, async () => {
              const fresh = await rail.balancesAll();
              if (freeCents(db, fresh, c.sell_currency, undefined, proposalId) - toCents(c.sell_amount) < 0) throw new Error(`${c.sell_currency} would now drop under its floor; a new proposal is needed`);
              hold(db, proposalId, c.request_id, c.sell_currency, toCents(c.sell_amount));
            });
            // Nothing converted yet: a hold set since the execution began (the emergency stop, a pause, a revocation) stops it.
            refuseIfHeld(db, terms, sha, "conversion", false, now(), kept);
          },
          create: () => rail.createConversionAny({
            requestId: c.request_id, approvalSha256: sha,
            quote: { quoteId: c.quote_id, buyCurrency: c.buy_currency, sellCurrency: c.sell_currency, buyAmountCents: toCents(c.buy_amount), sellAmountCents: toCents(c.sell_amount), clientRate: c.client_rate, validFrom: "", validTo: c.valid_to },
          }),
        });
      }, now);
      // Recorded, and the hold moved onto the balance it is now in, before any other payment reads the balances.
      await exclusive(db, () => db.transaction(() => {
        const added = db.prepare("INSERT OR IGNORE INTO fx_conversions (conversion_id, quote_id, request_id, buy_amount, sell_amount, status, approval_sha256) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(conv.conversionId, c.quote_id, c.request_id, fromCents(conv.buyAmountCents), fromCents(conv.sellAmountCents), conv.status, sha);
        if (added.changes === 1) {
          audit(db, "awx-executor", conv.adopted ? "fx.adopted" : "fx.converted", conv.conversionId,
            { quote_id: c.quote_id, request_id: c.request_id, buy: `${c.buy_currency} ${fromCents(conv.buyAmountCents)}`, sell: `${c.sell_currency} ${fromCents(conv.sellAmountCents)}`, approval_sha256: sha });
        }
        release(db, c.request_id);
        answered(db, proposalId, now());
        if (!transferRow(db, terms)) hold(db, proposalId, terms.transfer_request_id, terms.currency, payoutCents(terms));
      }).immediate());
      conversionId = conv.conversionId;
    }

    const transfer = await step(db, proposalId, 2, "transfer", terms.transfer_request_id, () => submit(db, rail, terms, sha, proposalId, now, there), now);
    if (unconverted) noteExchangeMissing(db, terms, transfer.id, now());
    // The answer to the create, or to a look-up, is this payment and no other before anything is settled or booked. One that
    // waits for a person at Airwallex moves nothing; the follow-up (src/payouts/follow.ts) compares it each time it reads it.
    if (transfer.status !== "IN_APPROVAL") refuseOtherTransfer(db, proposalId, transfer);
    noteApplicationFee(db, terms as PlatformFields, transfer);
    const final = sim ? await step(db, proposalId, 3, "settle", transfer.id, () => settleInSandbox(db, rail, sim, transfer, proposalId), now) : transfer;
    recordFee(db, final, terms, sha);
    // Purser's fee once the payout is PAID, never before; a fee that cannot be taken stays open for a person and never
    // turns a paid payment into a failed one (red team 6). A payout not yet PAID gets its fee when it is (followPayouts).
    if (final.status === "PAID") takePlatformFee(db, terms, sha, proposalId, final);
    const failed = final.status === "FAILED" || final.status === "CANCELLED";
    finishExecution(db, proposalId, failed ? "FAILED" : "EXECUTED", { conversion_id: conversionId, transfer_id: final.id, status: final.status });
    return { conversionId, transfer: final };
  } catch (err) {
    // The payout's hold goes: a payout written is counted by its own row from then on; one never written moves nothing.
    release(db, terms.transfer_request_id);
    // An error after the create (a status read, the simulation, the fee) is not a failed payment.
    const open = leftOpen(db, proposalId, terms.transfer_request_id, conversionId, sim !== null, err);
    if (open === "resume") throw err;
    if (open) return { conversionId, transfer: open };
    // The conversion's hold too, unless it was sent and the bank has not answered (src/policy/conversions.ts).
    if (terms.conversion && !conversionUnanswered(db, proposalId)) release(db, terms.conversion.request_id);
    finishExecution(db, proposalId, (err as { code?: string }).code === "expired_quote" ? "NEEDS_REAPPROVAL" : "FAILED", { error: (err as Error).message });
    throw err;
  }
}

/** Why nothing may be paid now, or null: the CFO's holds, the treasury agent's stops, and the approved payee still on file.
 *  Checked when the execution begins and again immediately before every create at Airwallex (refuseIfHeld). */
export function holdReason(db: DB, t: SupplierPaymentTerms, at: Date): string | null {
  if (!counterpartyAllowed(db, t.beneficiary_name)) return `${t.beneficiary_name} is blocked by the CFO policy; nothing is paid`;
  const halted = haltWords(db, at);
  if (halted) return halted;
  if (stopped(db, "treasury")) return "the treasury agent was stopped automatically (velocity limit); nothing is paid until the CFO lifts the stop";
  if (paused(db, "treasury")) return "the treasury agent is paused by the CFO; nothing is paid until the CFO resumes it with Face ID";
  // The treasury agent's identity (B5), as for Kit 11's payments: still active, and allowed to pay a bank beneficiary in
  // this currency over Airwallex (red team round 3: a revoked agent still paid suppliers).
  const denied = authorize(db, "treasury", { tool: "supplier_payment", rail: "airwallex", currency: t.currency, payee: "beneficiaries" }, at);
  if (denied) return `${denied}; nothing is paid`;
  // The paying legal entity (src/policy/entities.ts), as for Kit 11's payments.
  const entity = entityRefusal(db, t, "treasury");
  if (entity) return `${entity}; nothing is paid`;
  const b = db.prepare("SELECT status, currency, details_json FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as { status: string; currency: string; details_json: string } | undefined;
  if (!b || b.status !== "ACTIVE") return `the approved account of ${t.beneficiary_name} is no longer the one on file; nothing is paid (a new proposal pays it)`;
  if (b.currency !== t.currency) return `the approved account receives ${b.currency}, not ${t.currency}; nothing is paid`;
  // Where payouts may go (P13-024), as the CFO policy says now: narrowed after the approval, it holds this payout too.
  let country = "";
  try { const d = JSON.parse(b.details_json) as { country?: unknown }; country = typeof d.country === "string" ? d.country : ""; } catch { /* unreadable: no country, refused below when countries are limited */ }
  const corridor = corridorRefusalOf(db, { country, currency: t.currency, method: t.method });
  if (corridor) return `${corridor}; nothing is paid`;
  return null;
}

/**
 * Refuses the next create at Airwallex when a hold is set now (holdReason), as the invoice payment's does: nothing is
 * sent, the refusal is audited (transfer.held_before_create), and a payout row this run wrote and never sent
 * (`closeRow`) is closed as CANCELLED. The caller's catch releases the holds and records the proposal FAILED.
 */
function refuseIfHeld(db: DB, t: SupplierPaymentTerms, sha: string, before: "conversion" | "transfer", closeRow: boolean, at: Date, atBank: string | null = null): void {
  // The canary tripwire (src/policy/canary.ts) last of all, right before the create: a restart that let a payout to a
  // canary through to look up what an earlier run sent (src/policy/approvals.ts beginExecution) sends nothing new.
  // Sanctions screening too (src/compliance/sanctions/gate.ts): a FAILED re-run after an ambiguous answer was let through the
  // execution guard to look up and adopt; if it must send anew, a hit, a close match approved by code or a stale list stops it here.
  // And the invoice it pays (src/policy/letGo.ts, 22 Dec): held as a possible copy, or let go, since the payment began.
  // The submit seal first (src/policy/submitSeal.ts, 21 Dec): the terms about to be sent, the ledger's proposal and
  // approval, and the signed payee on file, checked again independently of the execution guard.
  // The approval itself last (signerStopped): a restart that was let through to look up a payout converts and sends
  // nothing new on an approval that does not stand.
  const sealed = submitSealRefusal(db, t, sha);
  // Sentinel Guard (src/policy/guardHold.ts): a hold or a frozen payee set since the execution began.
  const held = sealed ?? heldUnopened(() => holdReason(db, t, at) ?? allRailsTermsRefusal(db, t, at) ?? guardHoldRefusal(db, t.proposal_id, t) ?? invoiceRefusal(db, t.proposal_id) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, t.proposal_id, t, at) ?? signerStopped(db, t.proposal_id)) ?? (before === "transfer" ? windowOver(db, t, at) : null) ?? atBank;
  if (!held) return;
  db.transaction(() => {
    if (closeRow) {
      db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'held_by_purser', failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
        .run(`not sent: ${held}`.slice(0, 300), at.toISOString(), t.transfer_request_id);
    }
    const ref = before === "transfer" ? t.transfer_request_id : t.conversion?.request_id ?? t.transfer_request_id;
    audit(db, "awx-executor", "transfer.held_before_create", ref, { before, reason: held, proposal_id: t.proposal_id, request_id: ref, amount: `${t.currency} ${t.amount}`, approval_sha256: sha, ...(sealed ? { code: SUBMIT_SEAL } : {}) }, at);
  })();
  throw new Error(held);
}

/** This payout's own transfer: our request_id, amount, currency and payee. */
export function isThis(found: Transfer, t: SupplierPaymentTerms): boolean {
  return found.requestId === t.transfer_request_id && found.amountCents === toCents(t.amount) && found.currency === t.currency
    && (found.beneficiaryId == null || found.beneficiaryId === t.beneficiary_id);
}

/** The same, and not one that ended with nothing paid: what a first send adopts. */
const isLive = (found: Transfer, t: SupplierPaymentTerms): boolean => isThis(found, t) && found.status !== "FAILED" && found.status !== "CANCELLED";

/** Airwallex's answer that this request_id already made a transfer (the stand-in's code included). */
const DUPLICATE = new Set(["duplicate_request_id", "request_id_duplicate", "duplicate_request"]);
const codeOf = (e: unknown) => (e instanceof AirwallexError ? e.code : (e as { code?: string }).code) ?? "";
/** A documented refusal at create (HTTP 400 at Airwallex; the stand-in throws the same codes without a status). */
const refusedAtCreate = (e: unknown) => REFUSED_AT_CREATE.has(codeOf(e)) && (!(e instanceof AirwallexError) || e.status === 400);

/** The payout's row, before anything is sent; its hold goes in the same transaction. */
function writeRow(db: DB, t: SupplierPaymentTerms, sha: string, proposalId: string): void {
  const at = new Date().toISOString();
  db.transaction(() => {
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at, origin_json) VALUES (?, ?, ?, ?, ?, ?, 'SUBMITTING', ?, ?, ?)")
      .run(t.transfer_request_id, t.invoice_no, t.amount, t.currency, t.method, t.fee_reserve, sha, at, originJson());
    // Purser's fee stays spoken for from here until it is settled (red team 6), in the write that ends the hold.
    const fee = (t as PlatformFields).platform_fee;
    if (fee) {
      db.prepare(`INSERT OR IGNORE INTO platform_fees (request_id, proposal_id, payout_request_id, amount, currency, destination, fee_transfer_id, status, approval_sha256, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 'DUE', ?, ?)`).run(fee.request_id, proposalId, t.transfer_request_id, fee.amount, fee.currency, fee.to_account, sha, at);
    }
    release(db, t.transfer_request_id);
  }).immediate();
}

async function submit(db: DB, rail: PayoutRail, t: SupplierPaymentTerms, sha: string, proposalId: string, now: () => Date, there?: Transfer): Promise<Transfer> {
  const at = () => new Date().toISOString();
  const existing = transferRow(db, t);
  if (existing?.transfer_id) return rail.getTransfer(existing.transfer_id);
  if (existing?.status === "CANCELLED") throw closedError(t, existing);
  const notThis = (found: Transfer, cause?: unknown) => new Error(`Airwallex holds transfer ${found.id} under this request_id, but not for this payout; nothing is sent, a person checks it (npm run reconcile)`, cause ? { cause } : undefined);
  const adopt = async (found: Transfer) => {
    // Adopted once: a webhook's adoption (src/payouts/webhookAdopt.ts) that wrote this transfer first is not adopted again.
    if (await record(db, t, found, sha)) audit(db, "awx-executor", "transfer.adopted", found.id, { request_id: t.transfer_request_id, amount: `${t.currency} ${t.amount}`, our_beneficiary_id: t.beneficiary_id, payee_confirmed: found.beneficiaryId != null, status: found.status, approval_sha256: sha });
    return found;
  };
  // Written before but never answered (a lost answer, a crash): Airwallex may hold it. Looked up, never resent blind.
  if (existing) {
    const found = await rail.findTransferByRequestIdStrict(t.transfer_request_id);
    if (found && !isThis(found, t)) throw notThis(found);
    if (found) return adopt(found);
  }
  // At Airwallex already, and not known here: the row is written as for a first send, and nothing is sent. Adopted only when it is exactly this payout, live.
  if (there && !existing) {
    await exclusive(db, () => writeRow(db, t, sha, proposalId));
    if (!isLive(there, t)) {
      audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, { request_id: t.transfer_request_id, amount: `${t.currency} ${t.amount}`, reason: `Airwallex holds transfer ${there.id} (${there.status}) under it, which is not this payout, live` });
      throw notThis(there);
    }
    return adopt(there);
  }
  // Before the checks from here to the create, which its answer may outlast (./beforeCreate.ts). A no holds the payment as they do.
  const kept = await askedFirst(db, rail, "transfer", t.transfer_request_id, t, now);
  if (kept) refuseIfHeld(db, t, sha, "transfer", false, now(), kept);
  if (existing) {
    // Should-fix 3 (2 Dec): adopted on the signatures it began on, never sent again on them once a key behind them stopped.
    const stopped = resendStopped(db, proposalId, t.transfer_request_id);
    if (stopped) throw new Error(stopped);
    await refuseIfLedgerBehind(db, rail, t.transfer_request_id, sha, t, { again: true });
  }
  // Nothing at Airwallex under this request_id: the floor on fresh balances, and the row written, as one step.
  await exclusive(db, async () => {
    const fresh = await rail.balancesAll();
    // After the fresh balance read: a hold set since the execution began (the emergency stop, a pause, a revocation, a
    // blocked payee) stops it before anything is written (outside audit, 22 November).
    refuseIfHeld(db, t, sha, "transfer", false, now());
    if (freeCents(db, fresh, t.currency, t.transfer_request_id, proposalId) - payoutCents(t) < 0) throw floorError(t);
    if (existing) release(db, t.transfer_request_id); else writeRow(db, t, sha, proposalId);
  });
  // Only the call that wrote the row sends the first create; any other is a resend under the same request_id.
  const firstSend = !existing;
  // Immediately before the create, the holds once more: the runner executes approved payments in the background, so
  // the CFO's emergency stop or a revocation can land at any point after beginExecution.
  // The payee as Airwallex has it now is read just before them (src/policy/payeeAtBank.ts).
  const atBank = await payeeAtBankRefusal(db, rail, t);
  refuseIfHeld(db, t, sha, "transfer", firstSend, now(), atBank);
  let tr: Transfer;
  try {
    tr = await rail.createPayoutTransfer({
      requestId: t.transfer_request_id, beneficiaryId: t.beneficiary_id, amountCents: toCents(t.amount), currency: t.currency, sourceCurrency: t.currency,
      method: t.method, reference: t.reference, reason: t.reason, approvalSha256: sha, ...applicationFeeOf(t as PlatformFields),
    });
  } catch (e) {
    // Held back at the rail (Purser Cloud's last ask of the emergency stop): nothing was sent, the row is closed.
    if (firstSend && e instanceof HeldBeforeCreate) { closeHeldRow(db, t.transfer_request_id, e.reason, new Date()); throw e; }
    if (firstSend && refusedAtCreate(e)) {
      // Refused outright at the first send: no transfer exists, so the row is closed, not left counting as under way.
      const closed = db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
        .run(codeOf(e), `refused by Airwallex at create: ${codeOf(e)}`, at(), t.transfer_request_id);
      if (closed.changes === 1) audit(db, "awx-executor", "transfer.refused", t.transfer_request_id, { request_id: t.transfer_request_id, code: codeOf(e), amount: `${t.currency} ${t.amount}`, approval_sha256: sha, error: (e as Error).message, fields: refusedFields(e) });
      throw e;
    }
    if (!(e instanceof AirwallexAmbiguous) && !DUPLICATE.has(codeOf(e))) throw e; // the row stays SUBMITTING: a re-run looks it up first
    // A lost answer, or Airwallex saying it has this request_id already: the transfer it holds is resolved, never a second.
    const leftOpen = (reason: string) => audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, { request_id: t.transfer_request_id, amount: `${t.currency} ${t.amount}`, reason });
    let found: Transfer | undefined;
    try { found = await rail.findTransferByRequestIdStrict(t.transfer_request_id); } catch (unread) {
      leftOpen(`${DUPLICATE.has(codeOf(e)) ? "Airwallex answered that this request_id was used" : "Airwallex's answer was lost"}, and what it holds could not be read; nothing is sent again, a re-run looks it up first`);
      throw unread;
    }
    if (found && !isThis(found, t)) throw notThis(found, e);
    if (!found || (!(e instanceof AirwallexAmbiguous) && (found.status === "FAILED" || found.status === "CANCELLED"))) {
      leftOpen(found ? `Airwallex holds it as ${found.status}` : "no transfer is found under the request_id yet; a re-run looks it up first");
      throw e;
    }
    return adopt(found);
  }
  await record(db, t, tr, sha);
  audit(db, "awx-executor", "transfer.created", tr.id, { request_id: t.transfer_request_id, amount: `${t.currency} ${t.amount}`, method: t.method, beneficiary_id: t.beneficiary_id, status: tr.status, approval_sha256: sha });
  return tr;
}

/**
 * The transfer id and status on the row, together with every other payment's reading of the balances it changed: a
 * compare-and-set, as invoicePayment's recordTransfer (2 Dec, money-path review). Written only while the row is still
 * SUBMITTING with no id. A row that changed meanwhile (closed, or holding another transfer) is never overwritten: money
 * may have left while the ledger says otherwise, so it is an alarm (transfer.row_conflict) and a stop for a person. True
 * when this call wrote it; false when the row already held this very transfer (another path, such as a webhook's
 * adoption, recorded it first).
 */
function record(db: DB, t: SupplierPaymentTerms, tr: Transfer, sha: string): Promise<boolean> {
  return exclusive(db, () => {
    const r = db.prepare("UPDATE transfers SET transfer_id = ?, status = ?, updated_at = ? WHERE request_id = ? AND status = 'SUBMITTING' AND transfer_id IS NULL")
      .run(tr.id, tr.status, new Date().toISOString(), t.transfer_request_id);
    if (r.changes === 1) return true;
    const row = transferRow(db, t);
    if (row?.transfer_id === tr.id) return false; // the same transfer, already recorded by another path
    audit(db, "awx-executor", "transfer.row_conflict", tr.id, {
      request_id: t.transfer_request_id, row_status: row?.status ?? null, row_transfer_id: row?.transfer_id ?? null, status: tr.status, amount: `${t.currency} ${t.amount}`, approval_sha256: sha,
    });
    throw new Error(`Airwallex holds transfer ${tr.id} (${tr.status}) under ${t.transfer_request_id}, but the ledger's payout row is ${row?.status ?? "missing"}; nothing more is sent, a person checks it now`);
  });
}

/** Sandbox only: Purser moves the transfer to SENT, then PAID, through Airwallex's simulation API (the settlement is simulated). */
export async function settleInSandbox(db: DB, rail: PayoutRail, sim: SandboxSim, tr: Transfer, proposalId: string): Promise<Transfer> {
  let cur = await rail.getTransfer(tr.id);
  // Over at the bank already (a resume after an error): nothing is simulated, and the follow-up writes how it ended.
  const over = () => cur.status === "PAID" || cur.status === "FAILED" || cur.status === "CANCELLED";
  // Airwallex's own approval workflow holds the transfer IN_APPROVAL until a person approves it in Airwallex's web app:
  // a second lock next to the CFO's Face ID. Purser never simulates past it; the payout is followed up once approved.
  // One a person rejected or recalled there stays so.
  if (inAirwallexApproval(cur.status)) return cur;
  refuseOtherTransfer(db, proposalId, cur);
  for (const to of ["SENT", "PAID"] as const) {
    if (over()) break;
    if (to === "SENT" && cur.status === "SENT") continue;
    await sim.transitionTransfer(tr.id, to);
    cur = await rail.getTransfer(tr.id);
    refuseOtherTransfer(db, proposalId, cur);
    db.prepare("UPDATE transfers SET status = ?, failure_type = ?, failure_reason = ?, updated_at = ? WHERE transfer_id = ?")
      .run(cur.status, cur.failureType ?? null, cur.failureReason ?? null, new Date().toISOString(), tr.id);
    audit(db, "awx-executor", "transfer.status", tr.id, { status: cur.status });
  }
  return cur;
}

/** The fee Airwallex charged, recorded; above the reserve the CFO approved, it is flagged for a person. */
export function recordFee(db: DB, tr: Transfer, t: SupplierPaymentTerms, sha: string): void {
  if (!tr.fee) return;
  const actual = `${tr.fee.currency} ${fromCents(tr.fee.cents)}`;
  db.prepare("UPDATE transfers SET fee_actual = ? WHERE transfer_id = ?").run(actual, tr.id);
  const within = tr.fee.currency === t.currency && tr.fee.cents <= toCents(t.fee_reserve);
  audit(db, "awx-executor", within ? "transfer.fee" : "transfer.fee_over_reserve", tr.id, { fee: actual, fee_reserve: `${t.currency} ${t.fee_reserve}`, approval_sha256: sha });
}

/**
 * Purser's fee goes with the payout itself: Airwallex's application_fee_options on the transfer (one FIXED fee, the amount
 * the CFO signed), sent only with AIRWALLEX_PLATFORM_FEE=on. Nothing else is called for it.
 */
/** The request fields Airwallex named in a validation refusal (body.details.errors[].source): field paths, never values. */
export function refusedFields(e: unknown): string[] {
  const errs = (e as { body?: { details?: { errors?: { source?: unknown; code?: unknown }[] } } }).body?.details?.errors;
  return Array.isArray(errs) ? errs.map((x) => `${typeof x.source === "string" ? x.source.slice(0, 120) : "?"}${typeof x.code === "string" ? ` (${x.code.slice(0, 20)})` : ""}`).slice(0, 10) : [];
}

export function applicationFeeOf(t: PlatformFields): { applicationFee?: { amountCents: number; currency: string } } {
  const fee = t.platform_fee;
  if (!fee || !platformFeeOn()) return {};
  return { applicationFee: { amountCents: toCents(fee.amount), currency: fee.currency } };
}

/**
 * The fee Airwallex accepted with the payout, as its create answered it (application_fees): when it is exactly the signed
 * fee, the payout's id is kept on the fee row, so the fee counts as taken once the payout is PAID even when the PAID
 * answer leaves application_fees out (the sandbox did, 10 Nov). Any other fee is noted for a person, never accepted.
 */
export function noteApplicationFee(db: DB, t: PlatformFields, tr: Transfer): void {
  const fee = t.platform_fee;
  if (!fee || !tr.applicationFee) return;
  if (tr.applicationFee.currency === fee.currency && tr.applicationFee.cents === toCents(fee.amount)) {
    db.prepare("UPDATE platform_fees SET fee_transfer_id = ?, updated_at = ? WHERE request_id = ? AND status = 'DUE' AND fee_transfer_id IS NULL").run(tr.id, new Date().toISOString(), fee.request_id);
  } else {
    audit(db, "awx-executor", "platform_fee.mismatch", fee.request_id, { signed: `${fee.currency} ${fee.amount}`, accepted: `${tr.applicationFee.currency} ${fromCents(tr.applicationFee.cents)}`, payout: tr.id });
  }
}

/**
 * Purser's fee for a payout that is PAID, as Airwallex reports it on that payout (application_fees): counted as taken and
 * booked only then, once per request id. A payout PAID without the signed fee on it leaves the fee OPEN for a person and
 * never fails the payment. With the fee flag off nothing was asked for: NOT_TAKEN.
 */
export function takePlatformFee(db: DB, t: SupplierPaymentTerms, sha: string, proposalId: string, paid: Transfer): string | null {
  const fee = (t as PlatformFields).platform_fee;
  if (!fee) return null;
  const done = db.prepare("SELECT status, fee_transfer_id FROM platform_fees WHERE request_id = ?").get(fee.request_id) as { status: string; fee_transfer_id: string | null } | undefined;
  if (done && ["SETTLED", "NOT_TAKEN", "VOID"].includes(done.status)) return done.status;
  if (paid.status !== "PAID") return done?.status ?? "DUE";
  const write = (status: string, id: string | null) => db.prepare(`INSERT INTO platform_fees (request_id, proposal_id, payout_request_id, amount, currency, destination, fee_transfer_id, status, approval_sha256, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(request_id) DO UPDATE SET fee_transfer_id = COALESCE(excluded.fee_transfer_id, platform_fees.fee_transfer_id), status = excluded.status, updated_at = excluded.updated_at`)
    .run(fee.request_id, proposalId, t.transfer_request_id, fee.amount, fee.currency, fee.to_account, id, status, sha, new Date().toISOString());
  if (!platformFeeOn()) {
    write("NOT_TAKEN", null);
    audit(db, "awx-executor", "platform_fee.not_taken", fee.request_id, { why: "AIRWALLEX_PLATFORM_FEE is off: the payout carried no Purser fee", amount: `${fee.currency} ${fee.amount}` });
    return "NOT_TAKEN";
  }
  // Reported on the PAID payout, or (left out there) accepted exactly at create for this same payout.
  const got = paid.applicationFee ?? (done?.fee_transfer_id === paid.id ? { cents: toCents(fee.amount), currency: fee.currency } : null);
  if (!got || got.currency !== fee.currency || got.cents !== toCents(fee.amount)) {
    write("OPEN", null);
    audit(db, "awx-executor", "platform_fee.open", fee.request_id, { amount: `${fee.currency} ${fee.amount}`, reported: got ? `${got.currency} ${fromCents(got.cents)}` : "none", payout: paid.id, note: "the payment is paid; Airwallex did not report the signed fee on it, so a person checks it", approval_sha256: sha });
    return "OPEN";
  }
  write("SETTLED", paid.id);
  audit(db, "awx-executor", "platform_fee.taken", fee.request_id, { amount: `${fee.currency} ${fee.amount}`, to: fee.to_account, with_payout: paid.id, how: "application_fee_options on the payout", approval_sha256: sha });
  return "SETTLED";
}
