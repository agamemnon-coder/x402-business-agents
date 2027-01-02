// Executes an approved invoice_payment: the conversion (if any) on the approved quote, then the transfer on the signed
// rail (SWIFT, or SEPA for a payee on file with a local beneficiary: src/payouts/sepa.ts), both carrying the approval
// hash in metadata and built only from the approved terms.
// Transfer lifecycle: SUBMITTING (row written before the call) -> SENT -> PAID, or FAILED -> CANCELLED; or
// SUBMITTING -> CANCELLED when Airwallex refuses the first create outright (a documented 400: no transfer exists).
// A resend under the same request_id never closes the row on Airwallex's answer alone: Airwallex may hold an earlier
// send, whatever it answers. The fee retry's attempts 2 to 6 are such resends, so after them the row is closed only when
// a strict look-up by request_id finds nothing; a transfer found is adopted (if it is this payout), and a look-up that
// fails leaves the row SUBMITTING (transfer.left_open). A resend from a later run (a re-run, a resume) never closes it.
// A lost answer is resolved by looking the request_id up, never by a blind resend with a new id; a transfer found that
// way, or named by duplicate_request_id, is adopted only if it is exactly this payout (amount, currency, payee).

import { allRailsTermsRefusal } from "../policy/allRails.js";
import { heldUnopened, sameAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { releasedPayout } from "./releaseGate.js";
import { describeTransferStatus, inAirwallexApproval } from "../airwallex/approvals.js";
import { SWIFT_FEE_MAX_EUR_CENTS } from "../config/policy.js";
import { originJson } from "../provenance/origin.js";
import { corridorRefusalFor, counterpartyAllowed, paused } from "../policy/rules.js";
import { bankCountries } from "../policy/corridorRule.js";
import { closedPayoutWords, closeHeldRow, haltWords } from "../policy/emergencyStop.js";
import { HeldBeforeCreate } from "../airwallex/routedRail.js";
import { stopped } from "../policy/velocity.js";
import { AIRWALLEX_FEE_CODES, AirwallexAmbiguous, AirwallexError } from "../airwallex/client.js";
import type { AirwallexRail, NewTransfer, SandboxSim, Transfer } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import { NOT_THIS_THERE, heldUnderOwnId } from "../payouts/outside.js";
import { recordLedgerBehind, refuseIfLedgerBehind } from "../payouts/requestId.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { beginExecution, finishExecution } from "../policy/approvals.js";
import { checkPayingAccount } from "../airwallex/binding.js";
import { entityRefusal } from "../policy/entities.js";
import { applicationFeeOf, noteApplicationFee, takePlatformFee } from "./supplierPayment.js";
import type { PlatformFields, SupplierPaymentTerms } from "../payouts/plan.js";
import { negotiationOf, otherPayoutForBill, snapshot, treasuryState, type InvoicePaymentTerms } from "../agents/euroBill.js";
import { ibanSha } from "../agents/invoice.js";
import { eurInFlightCents } from "../policy/available.js";
import { exclusive, heldPayoutCents, holdPayout, releasePayout } from "../policy/payoutLock.js";
import { checkpoint, closedIfRefusedBeforeAnyStep, step } from "../policy/saga.js";
import { authorize } from "../policy/principals.js";
import { refuseIfInAwxBatch } from "../policy/awxBatchLink.js";
import { hashFirst } from "../policy/hashFirst.js";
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
import { leftOpen, refuseOtherTransfer } from "../payouts/atBank.js";
import { withRationale } from "../payouts/rationale.js";

export interface InvoicePaymentResult {
  conversionId: string | null;
  transfer: Transfer;
}

/**
 * What this payment takes from the EUR balance as signed: the amount, the fee reserve and Purser's fee (on this route
 * too since 9 November). Purser's fee is held from here until it is settled (src/policy/payoutLock.ts).
 */
const outCents = (t: InvoicePaymentTerms) => toCents(t.amount) + toCents(t.fee_max) + toCents((t as PlatformFields).platform_fee?.amount ?? "0.00");

/** The retry of a transfer create that Airwallex refused for its own fee configuration (see FEE_RETRY_CODES). */
export interface FeeRetry {
  /** The wait before each retry, in order: as many retries as entries. */
  delaysMs: readonly number[];
  sleep: (ms: number) => Promise<void>;
}

/**
 * Live: 15, 30, 60, 90 and 120 s, 5 min 15 s in all. Airwallex staff advised a retry with some backoff on these codes
 * (Slack, 2 November); the delays they measured before it worked were 33 s to 3.2 min. An invoice payment proposal lives 20 minutes (INVOICE_PROPOSAL_TTL_MS).
 */
export const FEE_RETRY: FeeRetry = { delaysMs: [15_000, 30_000, 60_000, 90_000, 120_000], sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/** Airwallex's fee configuration on its side, transient (agent run 1: the same payout paid 5 times that day). */
export const FEE_RETRY_CODES = AIRWALLEX_FEE_CODES;

/** The payment, then its rationale (src/payouts/rationale.ts), stored from the record whatever the outcome. */
export async function executeInvoicePayment(db: DB, rail: AirwallexRail, sim: SandboxSim | null, proposalId: string, now = () => new Date(), feeRetry: FeeRetry = FEE_RETRY): Promise<InvoicePaymentResult> {
  return withRationale(db, proposalId, now, () => runInvoicePayment(db, rail, sim, proposalId, now, feeRetry));
}

async function runInvoicePayment(db: DB, rail: AirwallexRail, sim: SandboxSim | null, proposalId: string, now: () => Date, feeRetry: FeeRetry): Promise<InvoicePaymentResult> {
  // Hash first (19 November): terms that no longer hash to what was signed reach nothing outside Purser, not even the
  // balance read below. beginExecution checks again inside its lock.
  hashFirst(db, proposalId);
  const sha = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;

  const begun = (name: string) => !!db.prepare("SELECT 1 FROM money_steps WHERE action_id = ? AND step = ?").get(proposalId, name);
  // The payout has begun once its row is written, always before it is sent, not when its step is: a run can end between the two,
  // while the host is asked (./beforeCreate.ts) above all. Without the row nothing went out, and the payment is judged anew.
  const payoutBegun = !!db.prepare("SELECT 1 FROM money_steps m JOIN transfers t ON t.request_id = m.key WHERE m.action_id = ? AND m.step = 'transfer'").get(proposalId);
  const resumedAfterConversion = begun("conversion") && !payoutBegun;
  // The balances are read and judged, and what this payment speaks for is held, under the one payout lock shared with
  // the supplier payments (src/policy/payoutLock.ts): a payment executed at the same time, by either executor, counts it.
  const terms = await exclusive(db, async () => {
    const pre = treasuryState(db, await snapshot(db, rail, `pre-exec:${proposalId}`));
    return closedIfRefusedBeforeAnyStep(db, proposalId, () => beginExecution<InvoicePaymentTerms>(db, proposalId, (t) => {
      // Its own kind only (zero-trust matrix, 12 November): this executor sends euros, so another kind's signed terms
      // (a supplier payment in lira, started here after its own first try failed) would leave as the same number of euros.
      if (t.kind !== "invoice_payment") throw new Error(`${proposalId} is not an invoice payment`);
      // A line of a batch sent to Airwallex as one batch transfer is paid by that batch only (also on a resume).
      refuseIfInAwxBatch(db, proposalId);
      // Purser as a platform (red team 6): only from the account the CFO signed for, the company's own in its binding.
      checkPayingAccount(db, t, rail as { payingAccount?: string | null }, now());
      // The CFO may block a payee after the approval: checked again here, before Airwallex is called (review L2).
      // 24 Dec 2026: with the company's key away the IBAN it lands in cannot be read. A payout written before (SUBMITTING, no
      // answer) goes on all the same: it is looked up by its request id first, which moves no money, and refuseIfHeld asks
      // this again right before anything is sent, where not known refuses. Any other hold stops it here, as before.
      const written = !!db.prepare("SELECT 1 FROM transfers WHERE request_id = ? AND status = 'SUBMITTING' AND transfer_id IS NULL").get(t.transfer_request_id);
      let held: string | null = null;
      try { held = holdReason(db, t, now()); } catch (e) { if (!written || !(e instanceof DocUnopenable)) throw e; }
      if (held) throw new Error(held);
      // The payee and its rail as signed (30 Nov, src/payouts/sepa.ts): a payee whose account on file is now for another
      // rail (a SWIFT payee given a local beneficiary since) is a change of terms; nothing is converted or paid.
      const payee = payeeReason(db, t);
      if (payee) throw new Error(payee);
      // And the release rules (src/executors/releaseGate.ts): the account and the amount through payoutInputs.
      releasedPayout(db, t, sha);
      // Another payout for the same invoice (an older proposal approved elsewhere): stop before any conversion.
      // The bill as issued and a negotiation's agreed invoice of it are one bill (red team, runner finding 2).
      const other = otherPayoutForBill(db, t, sha, { lookUp: !!db.prepare("SELECT 1 FROM transfers WHERE request_id = ? AND approval_sha256 = ?").get(t.transfer_request_id, sha) });
      if (other) throw new Error(`invoice ${t.invoice_no} ${other.status === "PAID" ? "is already paid" : `already has a payout (${other.status})`} by another proposal; nothing is converted or paid`);
      // One conversion per bill (src/policy/conversions.ts): another payment of it may have converted already.
      const converting = t.conversion && !db.prepare("SELECT 1 FROM fx_conversions WHERE request_id = ?").get(t.conversion.request_id) ? unansweredRefusal(db, billOf(db, t), proposalId) : null;
      if (converting) throw new Error(converting);
      // A resume after a crash (src/policy/saga.ts): a step already started was decided on when it started; it is now
      // finished, not judged again on balances it has itself changed. The euro check is then made fresh before step 2.
      if (payoutBegun) return;
      if (t.conversion && !begun("conversion")) {
        if (Date.parse(t.conversion.valid_to) - 30_000 <= now().getTime()) throw new Error(`quote ${t.conversion.quote_id} expired at ${t.conversion.valid_to}; approval void`);
        const q = db.prepare("SELECT used_by_conversion FROM fx_quotes WHERE quote_id = ?").get(t.conversion.quote_id) as { used_by_conversion: string | null } | undefined;
        if (!q) throw new Error(`unknown quote ${t.conversion.quote_id}`);
        if (q.used_by_conversion && q.used_by_conversion !== t.conversion.request_id) throw new Error(`quote ${t.conversion.quote_id} was already used`);
        if (pre.usdAvailableCents - toCents(t.conversion.sell_amount) - heldPayoutCents(db, "USD", proposalId) < pre.usdFloorCents) throw new Error("USD would now drop under its floor; a new proposal is needed");
      }
      if (begun("conversion")) return;
      const eurAfter = pre.eurAvailableCents + (t.conversion ? toCents(t.conversion.buy_amount) : 0);
      // Other payouts written but not yet at Airwallex are spoken for too (this one's own row, on a retry, is not).
      if (eurAfter - outCents(t) < pre.eurFloorCents + pre.eurObligationsCents + eurInFlightCents(db, t.transfer_request_id, proposalId)) {
        throw new Error("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
      }
      // Spoken for in the same transaction as the check: the USD a conversion sells, and the euros the payout needs beyond
      // what the conversion brings in, until the conversion is recorded and the payout row is written.
      if (t.conversion) holdPayout(db, proposalId, t.conversion.request_id, "USD", toCents(t.conversion.sell_amount));
      holdPayout(db, proposalId, t.transfer_request_id, "EUR", outCents(t) - (t.conversion ? toCents(t.conversion.buy_amount) : 0));
    }, now()), now());
  });

  let conversionId: string | null = null;
  try {
    // P07-023: before the first send of the payout's request id, and before any money step starts (the conversion too),
    // the bill's next attempts' ids are looked up at Airwallex; one there means this ledger is behind (a backup that
    // forgot an attempt Airwallex never recorded) and nothing is converted, written or sent. A refusal here starts no
    // step, so a retry is judged afresh on the EUR floor, commitments and holds (review of p1-a).
    const putBack = sentBeforeExchange(db, terms);
    await refuseIfLedgerBehind(db, rail, terms.transfer_request_id, sha, terms, putBack ? { again: true } : {});
    // And its own request id, where no host's record answers for it (src/payouts/outside.ts heldUnderOwnId): what is there is adopted or held in step 2, never sent again.
    const there = await heldUnderOwnId(db, rail, terms.transfer_request_id).then((t) => t && withPayee(rail, t));
    // It left without this payment's own conversion, as after an older copy planned the bill anew: nothing is converted for money that is out. Not this payout, live: a person.
    const unconverted = there && terms.conversion && !db.prepare("SELECT 1 FROM fx_conversions WHERE request_id = ?").get(terms.conversion.request_id) && !(await rail.findConversionByRequestId(terms.conversion.request_id)) ? terms.conversion.request_id : null;
    if (there && unconverted && !sameTransfer(there, req(terms, sha), true)) {
      recordLedgerBehind(db, terms.transfer_request_id, { requestId: terms.transfer_request_id, status: there.status }, sha);
      throw new Error(NOT_THIS_THERE(there));
    }
    if (unconverted) releasePayout(db, unconverted);
    if (terms.conversion && !unconverted) {
      const c = terms.conversion;
      // Step 1: the conversion. On a retry after a crash, Airwallex may already have converted under this request_id:
      // that conversion is adopted, never a second one made.
      const conv = await step(db, proposalId, 1, "conversion", c.request_id, async (retry) => {
        const done = db.prepare("SELECT conversion_id, buy_amount, sell_amount, status FROM fx_conversions WHERE request_id = ?").get(c.request_id) as { conversion_id: string; buy_amount: string; sell_amount: string; status: string } | undefined;
        if (done) return { conversionId: done.conversion_id, buyAmountCents: toCents(done.buy_amount), sellAmountCents: toCents(done.sell_amount), status: done.status, adopted: false };
        // Single use in code: Airwallex itself accepts a reused quote under a new request_id.
        db.prepare("UPDATE fx_quotes SET used_by_conversion = ? WHERE quote_id = ? AND (used_by_conversion IS NULL OR used_by_conversion = ?)").run(c.request_id, c.quote_id, c.request_id);
        return convertOnce(db, {
          proposalId, requestId: c.request_id, validTo: c.valid_to, retry: retry || putBack || !!there, now,
          find: () => rail.findConversionByRequestId(c.request_id),
          first: () => askedFirst(db, rail, "conversion", c.request_id, terms, now),
          before: async (again, kept) => {
            // Nothing under its request id on a re-run: it is made now, so its floor is checked again on fresh balances.
            if ((again || asksFirst(rail)) && !kept) await exclusive(db, async () => {
              const fresh = treasuryState(db, await snapshot(db, rail, `resume:${proposalId}`));
              if (fresh.usdAvailableCents - toCents(c.sell_amount) - heldPayoutCents(db, "USD", proposalId) < fresh.usdFloorCents) throw new Error("USD would now drop under its floor; a new proposal is needed");
              holdPayout(db, proposalId, c.request_id, "USD", toCents(c.sell_amount));
            });
            // Nothing converted yet: a hold set since the execution began (the emergency stop, a pause, a revocation) stops it.
            refuseIfHeld(db, terms, sha, "conversion", false, now(), kept);
          },
          create: () => rail.createConversion({
            requestId: c.request_id,
            quote: { quoteId: c.quote_id, buyCurrency: c.buy_currency, sellCurrency: c.sell_currency, buyAmountCents: toCents(c.buy_amount), sellAmountCents: toCents(c.sell_amount), clientRate: c.client_rate, validFrom: "", validTo: c.valid_to },
            approvalSha256: sha,
          }),
        });
      }, now);
      // Recorded, and the hold moved onto the balance it is now in, before any other payment reads the balances.
      await exclusive(db, () => db.transaction(() => {
        const added = db.prepare("INSERT OR IGNORE INTO fx_conversions (conversion_id, quote_id, request_id, buy_amount, sell_amount, status, approval_sha256) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(conv.conversionId, c.quote_id, c.request_id, fromCents(conv.buyAmountCents), fromCents(conv.sellAmountCents), conv.status, sha);
        if (added.changes === 1) {
          audit(db, "awx-executor", conv.adopted ? "fx.adopted" : "fx.converted", conv.conversionId, { quote_id: c.quote_id, request_id: c.request_id, buy: `EUR ${fromCents(conv.buyAmountCents)}`, sell: `USD ${fromCents(conv.sellAmountCents)}`, approval_sha256: sha });
        }
        releasePayout(db, c.request_id);
        answered(db, proposalId, now());
        if (!db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(terms.transfer_request_id)) holdPayout(db, proposalId, terms.transfer_request_id, "EUR", outCents(terms));
      }).immediate());
      conversionId = conv.conversionId;
    }

    if (resumedAfterConversion) {
      // Resumed between the conversion and the payout: the euro check on a fresh balance, now the conversion is in it.
      await exclusive(db, async () => {
        const fresh = treasuryState(db, await snapshot(db, rail, `resume:${proposalId}`));
        if (fresh.eurAvailableCents - outCents(terms) < fresh.eurFloorCents + fresh.eurObligationsCents + eurInFlightCents(db, terms.transfer_request_id, proposalId)) {
          throw new Error("EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed");
        }
        if (!db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(terms.transfer_request_id)) holdPayout(db, proposalId, terms.transfer_request_id, "EUR", outCents(terms));
      });
    }
    // Step 2: the payout, under its own request_id (the transfers row is its outbox entry). Step 3: its settlement.
    const transfer = await step(db, proposalId, 2, "transfer", terms.transfer_request_id, () => submitTransfer(db, rail, terms, sha, now, feeRetry, there), now);
    if (unconverted) noteExchangeMissing(db, terms, transfer.id, now());
    // The answer to the create, or to a look-up, is this payment and no other before anything is settled or booked. One that
    // waits for a person at Airwallex moves nothing; the follow-up (src/payouts/follow.ts) compares it each time it reads it.
    if (transfer.status !== "IN_APPROVAL") refuseOtherTransfer(db, proposalId, transfer);
    noteApplicationFee(db, terms as unknown as PlatformFields, transfer);
    // Airwallex's own approval workflow (docs/airwallex-approvals.md): the payout waits for a person at Airwallex. Purser's
    // part is done; it never simulates past that wait, and src/airwallex/approvals.ts follows the transfer from here.
    if (inAirwallexApproval(transfer.status)) {
      db.prepare("UPDATE transfers SET status = ?, updated_at = ? WHERE transfer_id = ?").run(transfer.status, new Date().toISOString(), transfer.id);
      audit(db, "awx-executor", "transfer.awaiting_airwallex_approval", transfer.id, { status: transfer.status, in_words: describeTransferStatus(transfer.status), approval_sha256: sha });
      await snapshot(db, rail, `post-exec:${proposalId}`);
      finishExecution(db, proposalId, "EXECUTED", { conversion_id: conversionId, transfer_id: transfer.id, status: transfer.status, waiting_for: "Airwallex approval" });
      return { conversionId, transfer };
    }
    const final = sim ? await step(db, proposalId, 3, "settle", transfer.id, () => settleInSandbox(db, rail, sim, transfer, proposalId), now) : transfer;
    recordFee(db, final, terms, sha);
    // Purser's fee, once the payment is PAID (never failing it); a live payment's is taken when the follow-up reads it PAID.
    if (final.status === "PAID") takePlatformFee(db, terms as unknown as SupplierPaymentTerms, sha, proposalId, final);
    await snapshot(db, rail, `post-exec:${proposalId}`);
    // Written at Airwallex and not failed (IN_APPROVAL, SCHEDULED, PROCESSING, SENT, PAID): EXECUTED, and a payout not
    // yet PAID is followed up (followPayouts) like a supplier payment's. Only a payout that failed fails the payment.
    const failed = final.status === "FAILED" || final.status === "CANCELLED";
    finishExecution(db, proposalId, failed ? "FAILED" : "EXECUTED", { conversion_id: conversionId, transfer_id: final.id, status: final.status });
    return { conversionId, transfer: final };
  } catch (err) {
    // The payout's hold goes (a payout written is counted by its own row); the conversion's too, unless
    // it was sent, by this run or an earlier one, and the bank has not answered: only an answer lets that money go.
    releasePayout(db, terms.transfer_request_id);
    if (terms.conversion && !conversionUnanswered(db, proposalId)) releasePayout(db, terms.conversion.request_id);
    // An error after the create (a status read, the simulation, the fee, the snapshot) is not a failed payment.
    const open = leftOpen(db, proposalId, terms.transfer_request_id, conversionId, sim !== null, err);
    if (open === "resume") throw err;
    if (open) return { conversionId, transfer: open };
    finishExecution(db, proposalId, err instanceof AirwallexError && err.code === "expired_quote" ? "NEEDS_REAPPROVAL" : "FAILED", { error: (err as Error).message, ...awxFacts(err) });
    throw err;
  }
}

/** Why nothing may be paid now (the holds and the agent's identity), or null: checked when the execution begins and again
 *  immediately before every create at Airwallex (refuseIfHeld), the conversion and the payout, and after each fee retry's wait. */
export function holdReason(db: DB, t: InvoicePaymentTerms, at: Date): string | null {
  if (!counterpartyAllowed(db, t.beneficiary_name)) return `${t.beneficiary_name} is blocked by the CFO policy; nothing is paid`;
  const halted = haltWords(db, at);
  if (halted) return halted;
  if (stopped(db, "treasury")) return "the treasury agent was stopped automatically (velocity limit); nothing is paid until the CFO lifts the stop";
  if (paused(db, "treasury")) return "the treasury agent is paused by the CFO; nothing is paid until the CFO resumes it with Face ID";
  // The treasury agent's identity (B5): still active, and allowed to pay a bank beneficiary in euros over Airwallex.
  const denied = authorize(db, "treasury", { tool: "invoice_payment", rail: "airwallex", currency: "EUR", payee: "beneficiaries" }, at);
  if (denied) return `${denied}; nothing is paid`;
  // The paying legal entity (src/policy/entities.ts): still one the CFO lets this agent pay from, funded from its own
  // account; a company without entities passes untouched.
  const entity = entityRefusal(db, t, "treasury");
  if (entity) return `${entity}; nothing is paid`;
  // Where payouts may go (P13-024): the countries of the account paid, the IBAN's (where the money lands, from the
  // invoice as read, when it hashes to the approved account) and the BIC's; terms from before the rail was named pay by SWIFT.
  const read = db.prepare("SELECT iban_sha256, extracted_json FROM invoices WHERE invoice_no = ?").get(t.invoice_no) as { iban_sha256: string; extracted_json: string | null } | undefined;
  // Opened outside the catch: a reading that does not open refuses the payment, it never reads as "no IBAN".
  const text = read?.extracted_json ? openColumn(db, "invoices.extracted_json", t.invoice_no, read.extracted_json) : "{}";
  let iban: string | null;
  try { const v = (JSON.parse(text) as { iban?: unknown }).iban; iban = typeof v === "string" && v.trim() ? v : null; } catch { iban = null; }
  // 24 Dec 2026: an IBAN that was read and is not the account of the invoice refuses. It counted as none read, and the
  // countries were then the BIC's alone.
  if (iban && !sameAccount(db, read!.iban_sha256, ibanSha(iban))) return `the IBAN read from invoice ${t.invoice_no} is not the account Purser holds for it; nothing is paid`;
  const corridor = corridorRefusalFor(db, bankCountries(iban, t.bic), t.currency, t.method ?? "SWIFT");
  return corridor ? `${corridor}; nothing is paid` : null;
}

/**
 * Refuses the next create when a hold is set now (holdReason): nothing is sent, and the refusal is audited
 * (transfer.held_before_create). A payout row this run wrote and never sent (`closeRow`) is closed as CANCELLED, so it
 * never counts as money under way; a row from an earlier run stays SUBMITTING (Airwallex may hold its first send). The
 * caller's catch releases the payment's holds and records the proposal FAILED.
 */
function refuseIfHeld(db: DB, t: InvoicePaymentTerms, sha: string, before: "conversion" | "transfer", closeRow: boolean, at: Date, atBank: string | null = null): void {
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
    audit(db, "awx-executor", "transfer.held_before_create", ref, { before, reason: held, proposal_id: t.proposal_id, request_id: ref, amount: `EUR ${t.amount}`, approval_sha256: sha, ...(sealed ? { code: SUBMIT_SEAL } : {}) }, at);
  })();
  throw new Error(held);
}

/** The approved payee must still be the supplier's active account (a bank-detail change applied meanwhile replaces it). */
export function payeeReason(db: DB, t: InvoicePaymentTerms): string | null {
  const b = db.prepare("SELECT status, method FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as { status: string; method: string } | undefined;
  if (b?.status !== "ACTIVE") return `the approved payee ${t.beneficiary_id} is no longer the active account of ${t.beneficiary_name} (${b?.status ?? "missing"}); nothing is paid, a new proposal is needed`;
  // The rail is signed (src/payouts/sepa.ts): the payee's beneficiary on file must still be one for that rail.
  const signed = t.method ?? "SWIFT";
  return b.method === signed ? null : `the approved rail ${signed} is not the rail of ${t.beneficiary_name}'s account on file (${b.method}); a change of rail is a change of terms, so nothing is paid and a new proposal is needed`;
}

/** The EUR floor, commitments and other payouts under way, on a fresh balance (as on a resume after the conversion). */
async function floorReason(db: DB, rail: AirwallexRail, t: InvoicePaymentTerms): Promise<string | null> {
  // Under the payout lock, like every other balance read a payment is judged on.
  return exclusive(db, () => floorReasonNow(db, rail, t));
}

/** The same, for a caller that already holds the payout lock (src/executors/replaceFailed.ts). */
export async function floorReasonNow(db: DB, rail: AirwallexRail, t: InvoicePaymentTerms): Promise<string | null> {
  let s: ReturnType<typeof treasuryState>;
  try {
    s = treasuryState(db, await snapshot(db, rail, `retry:${t.proposal_id}`));
  } catch (e) {
    return `the EUR balance could not be read (${(e as Error).message}); no attempt without the floor check`;
  }
  return s.eurAvailableCents - outCents(t) < s.eurFloorCents + s.eurObligationsCents + eurInFlightCents(db, t.transfer_request_id, t.proposal_id)
    ? "EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed" : null;
}

/** The payout's row, before anything is sent; its hold goes in the same transaction. */
function writeRow(db: DB, t: InvoicePaymentTerms, sha: string): void {
  db.transaction(() => {
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at, origin_json) VALUES (?, ?, ?, 'EUR', ?, ?, 'SUBMITTING', ?, ?, ?)")
      .run(t.transfer_request_id, t.invoice_no, t.amount, t.method ?? "SWIFT", t.fee_max, sha, new Date().toISOString(), originJson());
    // Purser's fee stays spoken for from here until it is settled, in the write that ends the hold (as a supplier payment's).
    const fee = (t as PlatformFields).platform_fee;
    if (fee) {
      db.prepare(`INSERT OR IGNORE INTO platform_fees (request_id, proposal_id, payout_request_id, amount, currency, destination, fee_transfer_id, status, approval_sha256, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 'DUE', ?, ?)`).run(fee.request_id, t.proposal_id, t.transfer_request_id, fee.amount, fee.currency, fee.to_account, sha, new Date().toISOString());
    }
    releasePayout(db, t.transfer_request_id);
  }).immediate();
}

async function submitTransfer(db: DB, rail: AirwallexRail, t: InvoicePaymentTerms, sha: string, now: () => Date, feeRetry: FeeRetry, there?: Transfer): Promise<Transfer> {
  const existing = db.prepare("SELECT transfer_id, status, failure_type FROM transfers WHERE request_id = ?").get(t.transfer_request_id) as { transfer_id: string | null; status: string; failure_type: string | null } | undefined;
  if (existing?.transfer_id) return rail.getTransfer(existing.transfer_id);
  // Closed as refused at create, or as held or never sent: never sent again under this request_id (a re-run of a FAILED proposal would also skip
  // the EUR floor check). A new proposal, with its own request_id and Face ID, pays the invoice.
  if (existing?.status === "CANCELLED") throw new Error(closedPayoutWords(t.transfer_request_id, existing.failure_type));
  // Written before the call but never answered (a crash in between): Airwallex may have it; adopt it, never resend blind.
  // Strict: a list that is not filtered, or not whole, is no answer, and "nothing there" is never read from it.
  const listed = existing ? await rail.findTransferByRequestIdStrict(t.transfer_request_id) : undefined;
  const found = listed && await withPayee(rail, listed);
  const made = found && sameTransfer(found, req(t, sha)) ? found : undefined;
  if (found && !made) throw new Error(`Airwallex holds a transfer under ${t.transfer_request_id} that is not this payout; nothing is sent, a person checks it`);
  if (made) {
    // Adopted once: a webhook's adoption (src/payouts/webhookAdopt.ts) that wrote the row first is not adopted again here.
    if (recordTransfer(db, t, made, sha)) auditAdopted(db, t, made, sha);
    return made;
  }
  // At Airwallex already, and not known here: the row is written as for a first send, and nothing is sent. Adopted only when it is exactly this payout, live.
  if (there && !existing) {
    await exclusive(db, () => writeRow(db, t, sha));
    if (!sameTransfer(there, req(t, sha), true)) { leftNotThis(db, t, there); throw new Error(`Airwallex holds a transfer under ${t.transfer_request_id} that is not this payout, live (${there.id}, ${there.status}); nothing is sent, a person checks it`); }
    if (recordTransfer(db, t, there, sha)) auditAdopted(db, t, there, sha);
    return there;
  }
  // Before the checks from here to the create, which its answer may outlast (./beforeCreate.ts). A no holds the payment as they do.
  const kept = await askedFirst(db, rail, "transfer", t.transfer_request_id, t, now);
  if (kept) refuseIfHeld(db, t, sha, "transfer", false, now(), kept);
  // A later run's resend (a re-run or a resume, nothing found under the request_id): money leaves now, so the EUR floor
  // is checked again on a fresh balance first, as a supplier payment's re-run does; the precondition skipped it because
  // the payout step had begun (outside audit 2.4, 20 November). Refused, the row stays SUBMITTING, its euros under way.
  if (existing) {
    // Should-fix 3 (2 Dec): a payout that may have gone out is adopted on the signatures it began on, never sent again on
    // them once a key behind them stopped (revoked, replaced, its person erased): the row stays SUBMITTING, looked up.
    const stopped = resendStopped(db, t.proposal_id, t.transfer_request_id);
    if (stopped) throw new Error(stopped);
    await refuseIfLedgerBehind(db, rail, t.transfer_request_id, sha, t, { again: true });
  }
  // A first send was judged when the payment began; after the wait for a host's answer that is too long ago.
  const floor = existing || asksFirst(rail) ? await floorReason(db, rail, t) : null;
  if (floor) throw new Error(floor);
  if (!existing) {
    // Written before the call: the partial unique index allows one live payout per invoice. Its hold goes in the same
    // transaction, under the payout lock: from now on the SUBMITTING row counts it. A hold set since the execution
    // began (the emergency stop, a pause, a revocation, a blocked payee) stops it before anything is written.
    await exclusive(db, () => {
      refuseIfHeld(db, t, sha, "transfer", false, now());
      writeRow(db, t, sha);
    });
  }
  // A crash here: the row is written, nothing was sent. The re-run is a resend (it may never close the row); a row left
  // SUBMITTING with nothing behind it is closed by the CFO's `npm run reconcile -- --close-unsent` (src/finance/closeUnsent.ts).
  await checkpoint("transfer:after-insert");
  // Only the call that wrote the row sends the first create; any other path here is a resend under the same request_id.
  const firstSend = !existing;
  // Immediately before the create, the holds once more (outside audit, 22 November: the runner executes approved
  // payments in the background, so the CFO's emergency stop or a revocation can land after beginExecution).
  // The payee as Airwallex has it now is read just before them (src/policy/payeeAtBank.ts).
  const atBank = await payeeAtBankRefusal(db, rail, t);
  refuseIfHeld(db, t, sha, "transfer", firstSend, now(), atBank);
  const create = req(t, sha);
  let tr: Transfer;
  let adopted: boolean;
  let attempts = 0;
  try {
    ({ transfer: tr, adopted } = await createWithFeeRetry(db, rail, t, sha, create, now, feeRetry, () => attempts++));
  } catch (err) {
    // Held back at the rail (the stop, the platform freeze): nothing was sent by THIS attempt. After one attempt only the
    // row is closed at once; after earlier attempts (a fee retry's resends) one of them may have landed, so the strict
    // look-up decides (review C1): what it finds is adopted, the row is closed only on "nothing there", and a look-up that
    // fails or is refused leaves the row SUBMITTING, to be looked up again.
    const heldFound = firstSend && err instanceof HeldBeforeCreate && attempts > 1 ? await lookUpAfterResends(db, rail, t, create, attempts, err) : null;
    if (firstSend && err instanceof HeldBeforeCreate && !heldFound) { closeHeldRow(db, t.transfer_request_id, err.reason, new Date()); throw err; }
    const refused = firstSend && err instanceof AirwallexError && err.status === 400 && REFUSED_AT_CREATE.has(err.code ?? "");
    // After the fee retry's resends (attempts > 1), Airwallex's refusal alone does not show that nothing exists.
    const afterResends = refused && attempts > 1 ? await lookUpAfterResends(db, rail, t, create, attempts, err) : null;
    if (heldFound) {
      ({ transfer: tr, adopted } = { transfer: heldFound, adopted: true });
    } else if (afterResends) {
      ({ transfer: tr, adopted } = { transfer: afterResends, adopted: true });
    } else if (refused && err instanceof AirwallexError) {
      // Airwallex refused the first create outright (contract tests), and any retries too, with nothing found under the
      // request_id: no transfer exists, so the row is closed, not left SUBMITTING, where it would count as money under
      // way and block the invoice for ever. On a resend from a later run the row stays SUBMITTING whatever the answer
      // (Airwallex may hold the first send; review of 2 November), and the reconciliation looks such rows up.
      const at = new Date().toISOString();
      db.transaction(() => {
        const closed = db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = ?, failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
          .run(err.code, `refused by Airwallex at create: ${err.code}`, at, t.transfer_request_id);
        if (closed.changes !== 1) return;
        audit(db, "awx-executor", "transfer.refused", t.transfer_request_id, {
          code: err.code ?? null, status: err.status, request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, approval_sha256: sha,
          trace_id: err.traceId, awx_request_id: err.awxRequestId, message: err.awxMessage, attempts,
        });
      }).immediate();
      throw err;
    } else {
      // 30 Nov: Airwallex already holds a transfer under this request_id that createOrAdopt would not take as this
      // payout (failed, cancelled, other terms). With derived request ids (src/payouts/requestId.ts) that is an attempt
      // this ledger does not know, as after a restore from a backup: nothing is sent, the row stays under way, and why.
      if (err instanceof AirwallexError && DUPLICATE_CODES.has(err.code ?? "")) {
        const held = heldUnderRequestId.get(err);
        leftNotThis(db, t, held);
      }
      if (err instanceof DuplicateUnread) leftUnread(db, t, err);
      if (!(err instanceof AirwallexAmbiguous)) throw err;
      // Strict: an unclear answer throws, so nothing is sent again and the row stays SUBMITTING, to be looked up again.
      let found: Transfer | undefined;
      try {
        const listed = await rail.findTransferByRequestIdStrict(t.transfer_request_id);
        found = listed && await withPayee(rail, listed);
      } catch (unread) {
        audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, { request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, transfer_id: null, status: null, reason: "Airwallex's answer was lost, and what it holds could not be read; nothing is sent again, a re-run looks it up first" });
        throw unread;
      }
      if (found && !sameTransfer(found, create)) throw new Error(`Airwallex holds a transfer under ${t.transfer_request_id} that is not this payout; nothing is sent, a person checks it`, { cause: err });
      if (found) ({ transfer: tr, adopted } = { transfer: found, adopted: true });
      else {
        // The resend after a lost answer: the submit seal first. Refused, nothing is sent and the row stays SUBMITTING
        // (the first send may be at Airwallex), to be looked up by its request id.
        const atBank = await askedFirst(db, rail, "transfer", t.transfer_request_id, t, now) ?? await payeeAtBankRefusal(db, rail, t);
        const sealed = submitSealRefusal(db, t, sha);
        // Sentinel Guard's hold or freeze set since the first send, or an approval whose key was stopped, the same way,
        // or its invoice held or let go meanwhile (src/policy/letGo.ts): the same list as before the first send (refuseIfHeld).
        const held = sealed ?? heldUnopened(() => holdReason(db, t, now()) ?? allRailsTermsRefusal(db, t, now()) ?? guardHoldRefusal(db, t.proposal_id, t) ?? invoiceRefusal(db, t.proposal_id) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, t.proposal_id, t, now()) ?? signerStopped(db, t.proposal_id)) ?? windowOver(db, t, now()) ?? atBank;
        if (held) {
          audit(db, "awx-executor", "transfer.held_before_create", t.transfer_request_id, { before: "resend", reason: held, ...(sealed ? { code: SUBMIT_SEAL } : {}), proposal_id: t.proposal_id, request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, approval_sha256: sha });
          throw new Error(held, { cause: err });
        }
        ({ transfer: tr, adopted } = await createOrAdopt(rail, create).catch((e: unknown) => { if (e instanceof DuplicateUnread) leftUnread(db, t, e); throw e; }));
      }
      audit(db, "awx-executor", "transfer.ambiguous", t.transfer_request_id, { resolved: adopted ? "adopted" : "resent with the same request_id" });
    }
  }
  // A crash here: Airwallex has the payout, the ledger only its SUBMITTING row. The retry adopts it by request_id.
  await checkpoint("transfer:after-create");
  const wrote = recordTransfer(db, t, tr, sha);
  if (adopted) { if (wrote) auditAdopted(db, t, tr, sha); }
  else audit(db, "awx-executor", "transfer.created", tr.id, { request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, beneficiary_id: t.beneficiary_id, status: tr.status, approval_sha256: sha });
  return tr;
}

/**
 * An adopted transfer names our payee as ours (our_beneficiary_id), never as if Airwallex had confirmed it, and records
 * whether Airwallex's answer stated it (payee_confirmed). Unconfirmed is an alarm (transfer.payee_unconfirmed): a red
 * line on the dashboard and a missed objective in System health, until a person checks the payee at Airwallex.
 */
export function auditAdopted(db: DB, t: InvoicePaymentTerms, tr: Transfer, sha: string, extra: { via?: "webhook" | "reconciliation" } = {}): void {
  const confirmed = tr.beneficiaryId != null;
  audit(db, "awx-executor", "transfer.adopted", tr.id, {
    request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, our_beneficiary_id: t.beneficiary_id, payee_confirmed: confirmed, status: tr.status, approval_sha256: sha, ...extra,
  });
  if (!confirmed) {
    audit(db, "awx-executor", "transfer.payee_unconfirmed", tr.id, {
      request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, our_beneficiary_id: t.beneficiary_id,
      reason: "Airwallex's answers did not state the payee; the transfer was adopted on its request_id, amount and currency",
    });
  }
}

/**
 * After a refusal that followed resends under the same request_id: a strict look-up by it. A transfer there that is this
 * payout is returned (adopted); one that is not is an error for a person; nothing there returns null (the row may be
 * closed). A failed look-up leaves the row SUBMITTING, under way, and records why (transfer.left_open), then rethrows.
 */
async function lookUpAfterResends(db: DB, rail: AirwallexRail, t: InvoicePaymentTerms, want: NewTransfer, attempts: number, refusal: unknown): Promise<Transfer | null> {
  let held: Transfer | undefined;
  try {
    held = await rail.findTransferByRequestIdStrict(t.transfer_request_id);
  } catch (e) {
    audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, {
      request_id: t.transfer_request_id, attempts, amount: `EUR ${t.amount}`, reason: `the look-up by request_id after ${attempts} attempts failed: ${(e as Error).message}`,
    });
    throw refusal;
  }
  if (!held) return null;
  const mine = await withPayee(rail, held);
  if (!sameTransfer(mine, want)) throw new Error(`Airwallex holds a transfer under ${t.transfer_request_id} that is not this payout; nothing is sent, a person checks it`, { cause: refusal });
  return mine;
}

/** What Airwallex said, for the audit and the CFO: its code, trace and request ids, and its own words (none on our side). */
function awxFacts(err: unknown): { code: string | null; trace_id: string | null; awx_request_id: string | null; awx_message: string | null } | Record<string, never> {
  const e = err instanceof AirwallexError ? err : err instanceof AirwallexAmbiguous && err.cause instanceof AirwallexError ? err.cause : null;
  return e ? { code: e.code ?? null, trace_id: e.traceId, awx_request_id: e.awxRequestId, awx_message: e.awxMessage } : {};
}

/**
 * Writes the transfer Airwallex holds into its own payout row, only while that row is still SUBMITTING with no id. A row
 * that changed meanwhile (closed, or holding another id) is never overwritten: money may have left while the ledger
 * says otherwise, so it is an alarm and a stop for a person, never a silent write. True when this call wrote it; false
 * when the row already held this very transfer (another path, such as a webhook's adoption, recorded it first).
 */
function recordTransfer(db: DB, t: InvoicePaymentTerms, tr: Transfer, sha: string): boolean {
  const r = db.prepare("UPDATE transfers SET transfer_id = ?, status = ?, updated_at = ? WHERE request_id = ? AND status = 'SUBMITTING' AND transfer_id IS NULL")
    .run(tr.id, tr.status, new Date().toISOString(), t.transfer_request_id);
  if (r.changes === 1) return true;
  const row = db.prepare("SELECT transfer_id, status FROM transfers WHERE request_id = ?").get(t.transfer_request_id) as { transfer_id: string | null; status: string } | undefined;
  if (row?.transfer_id === tr.id) return false; // the same transfer, already recorded by another path
  audit(db, "awx-executor", "transfer.row_conflict", tr.id, {
    request_id: t.transfer_request_id, row_status: row?.status ?? null, row_transfer_id: row?.transfer_id ?? null, status: tr.status, amount: `EUR ${t.amount}`, approval_sha256: sha,
  });
  throw new Error(`Airwallex holds transfer ${tr.id} (${tr.status}) under ${t.transfer_request_id}, but the ledger's payout row is ${row?.status ?? "missing"}; nothing more is sent, a person checks it now`);
}

const req = (t: InvoicePaymentTerms, sha: string): NewTransfer => ({
  requestId: t.transfer_request_id, beneficiaryId: t.beneficiary_id, amountCents: toCents(t.amount), currency: "EUR", sourceCurrency: "EUR",
  // The signed rail (SEPA terms say LOCAL); SWIFT terms send what they always sent.
  ...(t.method === "LOCAL" ? { method: "LOCAL" as const } : {}),
  reference: t.reference, reason: t.reason, approvalSha256: sha, ...applicationFeeOf(t as unknown as PlatformFields),
  ...(negotiationOf(t) ? { agreementSha256: negotiationOf(t)!.agreement_sha256 } : {}),
});

/**
 * A transfer Airwallex holds is this payout only if it carries its request_id, amount and currency, and no other payee.
 * Adopting it on duplicate_request_id also needs it live (`live`): a failed or cancelled one is not a payout made by
 * this resend.
 *
 * The payee: no recorded run shows `beneficiary_id` in Airwallex's GET or list answers (docs/runs/airwallex-readback.json
 * keeps only kind, status and amount; re-review of 2 November). So a stated payee must be ours, but adoption does not
 * depend on Airwallex stating one: withPayee first reads it back by id, and a transfer under our own request_id (a
 * random UUID only our key can send, and Airwallex keeps one transfer per request_id) with our amount and currency is
 * our own create. transfer.adopted records whether the payee was confirmed.
 */
export function sameTransfer(found: Transfer, want: NewTransfer, live = false): boolean {
  return found.requestId === want.requestId && found.amountCents === want.amountCents && found.currency === want.currency
    && (found.beneficiaryId == null || found.beneficiaryId === want.beneficiaryId) && (!live || (found.status !== "FAILED" && found.status !== "CANCELLED"));
}

/** Whether a transfer Airwallex holds is exactly this approved invoice payment's payout: sameTransfer on its own create. */
export const isThisInvoicePayout = (found: Transfer, t: InvoicePaymentTerms, sha: string): boolean => sameTransfer(found, req(t, sha));

/** A transfer from the list without its payee is read back by its id (GET /transfers/{id}, a UUID only), which is then judged. */
export async function withPayee(rail: Pick<AirwallexRail, "getTransfer">, found: Transfer): Promise<Transfer> {
  if (found.beneficiaryId != null || !UUID.test(found.id)) return found;
  return rail.getTransfer(found.id);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The create errors Airwallex documents for POST /transfers/create that mean no transfer was made
 * (https://www.airwallex.com/docs/payouts/errors/transfer-error-codes). Not here: duplicate_request_id (one exists) and
 * service_unavailable (the outcome is not stated); those keep the payout open as under way.
 */
export const REFUSED_AT_CREATE = new Set([
  "validation_failed", "amount_above_transfer_method_limit", "amount_below_transfer_method_limit", "amount_beneficiary_receives_below_limit",
  "amount_beneficiary_receives_above_cumulative_limit", "balance_insufficient", "beneficiary_type_unsupported", "currency_pair_invalid", "fee_unknown",
  "open_position_limit_exceeded", "transfer_currency_unsupported", "transfer_amount_above_account_limit", "transfer_amount_below_account_limit",
  "transfer_method_unsupported", "source_amount_above_account_limit", "source_amount_below_account_limit", "source_currency_unsupported",
  "quote_expired", "quote_id_invalid", "quote_id_required", "workflow_invalid", "transfer_date_invalid", "payer_unsupported",
  // The builder guide: FX on a newly activated account (https://airwallexdev.com/guide).
  "unconfigured_client_fee",
]);

/**
 * The create, retried while Airwallex refuses it for its own fee configuration (fee_unknown, unconfigured_client_fee):
 * after each such 400 it waits the next delay and sends the very same create again. Any other answer ends it at once
 * (a success, an adoption, or the error for the caller's existing paths: a lost answer is looked up, never retried blind).
 * It stops, with the last refusal, when no retry is left, when the next attempt would fall at or after the approved
 * terms' expiry, or when a hold is set during the wait. Each refused attempt is audited (transfer.retry).
 *
 * Why a retry under the same request_id cannot pay twice:
 * - Airwallex is idempotent on request_id: a create under a request_id that already made a transfer is answered
 *   duplicate_request_id naming that transfer, never with a second one ([TERR]; the contract tests "a lost answer, then
 *   duplicate_request_id on the resend" and "duplicate_request_id on a retry"). That answer goes through the existing
 *   adoption checks (createOrAdopt): this request_id, amount, currency, a payee that is ours, and live; else it stays an
 *   error and the payout stays open as under way.
 * - A retry follows only a documented 400 refusal, which made nothing; a lost answer (AirwallexAmbiguous) is never
 *   retried here but looked up by request_id first.
 * - Every attempt sends the same object (`want`): the approved request_id, payee, amount, currency and approval hash.
 * - Whatever is finally paid is still judged against the SWIFT fee ceiling (recordFee), as before.
 */
async function createWithFeeRetry(db: DB, rail: AirwallexRail, t: InvoicePaymentTerms, sha: string, want: NewTransfer, now: () => Date, retry: FeeRetry, attempted: () => void): Promise<{ transfer: Transfer; adopted: boolean }> {
  const expires = Date.parse(t.expires_at);
  for (let attempt = 1; ; attempt++) {
    try {
      attempted();
      return await createOrAdopt(rail, want);
    } catch (err) {
      if (!(err instanceof AirwallexError) || err.status !== 400 || !FEE_RETRY_CODES.has(err.code ?? "")) throw err;
      const wait = retry.delaysMs[attempt - 1];
      const stopped = wait === undefined ? `no attempts left (${attempt} made)`
        : now().getTime() + wait >= expires ? `the approved terms expire at ${t.expires_at}; no attempt after that`
          : null;
      const log = (extra: { next_attempt_in_s: number | null; stopped: string | null }) => audit(db, "awx-executor", "transfer.retry", t.transfer_request_id, {
        attempt, code: err.code ?? null, trace_id: err.traceId, awx_request_id: err.awxRequestId, message: err.awxMessage,
        request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, approval_sha256: sha, ...extra,
      });
      if (stopped !== null || wait === undefined) { log({ next_attempt_in_s: null, stopped }); throw err; }
      log({ next_attempt_in_s: wait / 1000, stopped: null });
      await retry.sleep(wait);
      // After the wait: still before the expiry, no hold set meanwhile (the emergency stop, a pause, a blocked payee),
      // the approved payee still the supplier's active account, and the EUR floor still kept on a fresh balance. Both reads at
      // Airwallex (the balance, the payee) come first, so nothing waits between the checks below and the resend.
      const kept = await askedFirst(db, rail, "transfer", t.transfer_request_id, t, now);
      const floor = kept ?? await floorReason(db, rail, t);
      const atBank = kept ?? await payeeAtBankRefusal(db, rail, t);
      const late = windowOver(db, t, now()) ? `the approved terms expired at ${t.expires_at} during the wait` : null;
      // The submit seal too (src/policy/submitSeal.ts): the terms, the approval and the signed payee, again before the resend.
      const sealed = submitSealRefusal(db, t, sha);
      const held = late ?? sealed ?? heldUnopened(() => holdReason(db, t, now()) ?? allRailsTermsRefusal(db, t, now()) ?? guardHoldRefusal(db, t.proposal_id, t) ?? invoiceRefusal(db, t.proposal_id) ?? payeeReason(db, t) ?? canaryHoldWords(db, t) ?? sanctionsCreateHold(db, t.proposal_id, t, now()) ?? signerStopped(db, t.proposal_id)) ?? floor ?? atBank;
      if (held) {
        audit(db, "awx-executor", "transfer.retry_stopped", t.transfer_request_id, { after_attempt: attempt, reason: held, request_id: t.transfer_request_id, approval_sha256: sha, ...(sealed && held === sealed ? { code: SUBMIT_SEAL, proposal_id: t.proposal_id } : {}) });
        throw err;
      }
    }
  }
}

/**
 * Creates the transfer; if Airwallex answers that this request_id already made one (duplicate_request_id, or the
 * legacy request_id_duplicate, with the transfer's id in details), that transfer is adopted, never a second one made.
 */
async function createOrAdopt(rail: AirwallexRail, want: NewTransfer): Promise<{ transfer: Transfer; adopted: boolean }> {
  try {
    return { transfer: await rail.createTransfer(want), adopted: false };
  } catch (err) {
    if (!(err instanceof AirwallexError) || !DUPLICATE_CODES.has(err.code ?? "")) throw err;
    // The id Airwallex names goes into a URL path only if it is a UUID; otherwise the transfer is looked up by request_id.
    const id = (err.body as { details?: { id?: unknown } } | null)?.details?.id;
    let existing: Transfer | undefined;
    try {
      const listed = typeof id === "string" && UUID.test(id) ? await rail.getTransfer(id) : await rail.findTransferByRequestIdStrict(want.requestId);
      existing = listed && await withPayee(rail, listed);
    } catch (cause) {
      // Used before, and unclear for what: never an answer to send on, so not an error any path above resends after.
      throw new DuplicateUnread(`Airwallex answered that ${want.requestId} was used, and what it holds could not be read; nothing is sent again, it is looked up later`, { cause });
    }
    // Adopted only when it is exactly this payout; anything else stays an error (the payout stays open, under way), and
    // what Airwallex holds goes with it for the record (submitTransfer, transfer.left_open).
    if (!existing || !sameTransfer(existing, want, true)) { heldUnderRequestId.set(err, existing); throw err; }
    return { transfer: existing, adopted: true };
  }
}

/** Airwallex answered that the request_id was used, and what it holds under it could not be read. */
class DuplicateUnread extends Error {}
/** The record of it: the payout stays under way, and why. */
function leftUnread(db: DB, t: InvoicePaymentTerms, err: DuplicateUnread): void {
  audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, { request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, transfer_id: null, status: null, reason: err.message });
}

/** The record of a payout that stays under way because Airwallex holds something else under its request id. */
function leftNotThis(db: DB, t: InvoicePaymentTerms, held: Transfer | undefined): void {
  audit(db, "awx-executor", "transfer.left_open", t.transfer_request_id, {
    request_id: t.transfer_request_id, amount: `EUR ${t.amount}`, transfer_id: held?.id ?? null, status: held?.status ?? null,
    reason: `${held ? `Airwallex already holds transfer ${held.id} under this request_id, ${held.status} (${held.currency} ${fromCents(held.amountCents)})` : "Airwallex answered that this request_id was used, and shows no transfer under it"}: not this payout, live. An attempt to pay this invoice that the ledger does not know (was it restored from a backup?), or other terms under the same id. Nothing is sent; the payout stays under way until a person compares the ledger with Airwallex (npm run reconcile)`,
  });
}

/** Airwallex's answers that a request_id already made a transfer. */
const DUPLICATE_CODES = new Set(["duplicate_request_id", "request_id_duplicate"]);
/** What Airwallex held under the request_id of a duplicate answer that was not adopted (none: it showed nothing). */
const heldUnderRequestId = new WeakMap<AirwallexError, Transfer | undefined>();

/**
 * A fee is within the ceiling only in EUR and at most both the fee the CFO's terms reserved and the EUR 20.00 policy
 * ceiling (review, 2 November: when the reserve rises after a high fee, the alarm must not rise with it).
 */
export function feeWithinCeiling(fee: { currency: string; cents: number }, feeMax: string): boolean {
  return fee.currency === "EUR" && fee.cents <= Math.min(toCents(feeMax), SWIFT_FEE_MAX_EUR_CENTS);
}

/** The fee is only known once Airwallex charges it: record it, and flag it if it broke the approved ceiling. */
export function recordFee(db: DB, tr: Transfer, t: InvoicePaymentTerms, sha: string): void {
  if (!tr.fee) return;
  const actual = `${tr.fee.currency} ${fromCents(tr.fee.cents)}`;
  db.prepare("UPDATE transfers SET fee_actual = ? WHERE transfer_id = ?").run(actual, tr.id);
  const withinMax = feeWithinCeiling(tr.fee, t.fee_max);
  audit(db, "awx-executor", withinMax ? "transfer.fee" : "transfer.fee_over_ceiling", tr.id, { fee: actual, fee_max: `EUR ${t.fee_max}`, approval_sha256: sha });
}

/** Sandbox only: the transfer goes SENT, then PAID. Status is read back, never assumed. */
async function settleInSandbox(db: DB, rail: AirwallexRail, sim: SandboxSim, tr: Transfer, proposalId: string): Promise<Transfer> {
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
