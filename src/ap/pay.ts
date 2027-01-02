// Payables, part 3: paying a ready invoice. A supplier added through the inbox (payee_add, any country and currency)
// is paid in the invoice's own currency on its route (supplier_payment, src/payouts/plan.ts); a Kit 11 payee on file
// in EUR still goes through the existing invoice payment (src/agents/euroBill.ts). Either way the plan keeps the reserve
// floors, buys only the shortfall, holds a fee reserve and guards against paying twice, and the CFO approves the terms
// with Face ID before an executor pays. Nothing here moves money or approves anything. syncPayments follows each
// proposal: paid once the ledger's transfer is PAID.

import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import type Anthropic from "@anthropic-ai/sdk";
import { apAgentsOn } from "../config/agents.js";
import { bicOnFile } from "../policy/fraud.js";
import { bookingProblem, changedAtBank, type PaidPayout } from "../payouts/atBank.js";
import { anyConflict, rowConflict } from "../payouts/rowConflict.js";
import { thrownAway } from "../payouts/thrownAway.js";
import { copyLinks, familyConflict, familyFileThrown, thrownFileLike } from "./billFamily.js";
import { relinkLost } from "./lostLink.js";
import { sentUnread } from "../payouts/sentBeforeRestore.js";
import { openBatchOf } from "../policy/batchLines.js";
import { payoutUnderWay } from "../policy/signedApproval.js";
import { followPayouts, liveRequestId, type FollowOptions } from "../payouts/follow.js";
import type { AirwallexRail, PayoutRail } from "../airwallex/port.js";
import type { BillsRail } from "../airwallex/bills.js";
import { proposeInvoicePayment, type InvoiceOutcome, type NegotiatedPayment } from "../agents/euroBill.js";
import type { DB } from "../db/open.js";
import { afterCloneRejected, recheck, type InboxDeps, withDebit } from "./inbox.js";
import { holdsNaming, openCloneHolds } from "../policy/cloneHold.js";
import { collectsOf, copyRefusal, debitHeld, debitRelease } from "../policy/debitHold.js";
import { debitDetail, DIRECT_DEBIT, directDebitClaim } from "../policy/directDebit.js";
import { accrualEntries, accrualPushed, paymentEntries, pushOnce, returnedPayout, returnEntries, reversalEntries, SINK_TOOK, type BookkeepingSink } from "./books.js";
import { audit } from "../audit/log.js";
import { ensureCoded } from "./coderAgent.js";
import { approveWithinLimit, closeAsStale, expireDue, lapseWaiting } from "../policy/approvals.js";
import { vopBeforePaying, vopOn, vopProviderFromEnv, type VopProvider } from "../policy/vop.js";
import { eurInFlightCents } from "../policy/available.js";
import { answerConversions, conversionUnanswered } from "../policy/conversions.js";
import { fromCents } from "../lib/money.js";
import { cashCheck } from "./cashCheck.js";
import { CHECKER_ENDED } from "../lib/holdClear.js";
import { cashRailOf } from "../payouts/sepa.js";
import { aloneLimit } from "../world/settings.js";
import { planPracticeAlone, practiceLimitInForce } from "../policy/practiceAlone.js";
import { aloneAgentPaused, halt } from "../policy/rules.js";
import { NO_DECISION, NO_PROPOSAL } from "../lib/noProposal.js";
import { billWordsFinding, MAYBE_A_BILL } from "./billWords.js";
import { invoiceCase } from "./checks.js";
import { cloneFinding, codeRequires, limitRule } from "./checkerCore.js";
import { CHECKER_DECISION, lastChecked } from "./checkerAgent.js";
import { readDoc } from "./docStore.js";
import { PAY_LATER, paymentCase, payerGate, runPayer, type EarlyPayer } from "./payerAgent.js";
import { documentText } from "./docText.js";
import { NOT_READ_IN_FULL, notReadInFull, TextNotInFull } from "./textBounds.js";
import { opinionOwed } from "./textOpinion.js";
import type { Asker } from "./read.js";
import { readByCodeToo } from "./ownReading.js";
import { reviewNoteBehind, writeReviewNote, type NoteBehind } from "./review.js";
import { ledgerInvoiceNo } from "./ledgerKey.js";
import { cleanText, totalLine, totalLineCurrency } from "./reading.js";
import { scanTotalLine, scanTranscription, scanView } from "./detail.js";
import { comparedWithCorrected, correctionOf, correctionView } from "./correct.js";
import { openCredits, withCredits } from "./fraudFacts.js";
import { asHeld } from "./holdClearance.js";
import { payeeAtBankFinding } from "../policy/payeeAtBank.js";
import { apInvoice, apInvoices, setStatus, type ApInvoiceRow, type Finding } from "./store.js";
import { agreedHold } from "../policy/agreedStart.js";
import { commitmentsCents, inFlightCents, payoutBeneficiary, proposeSupplierPayment, type SupplierPaymentOutcome } from "../payouts/plan.js";
import type { PlanGate, PlannedPayment } from "../payouts/planGate.js";
import { readOnlyLedger, quoteFreeRail } from "../payouts/probe.js";
import { unmatchedLines } from "../payouts/unmatchedLines.js";
import { planFromOwnBank, type OwnBankOutcome } from "../payouts/ownBank.js";
import { MAX_REFERENCE, payableCurrency, referenceProblem } from "../payouts/routes.js";
import { modelIn, readByModel } from "../lib/readBy.js";
import { reviewIsAi } from "../lib/aiMark.js";

export type PayOutcome = InvoiceOutcome | SupplierPaymentOutcome | OwnBankOutcome;

/**
 * The payout's reason code, from the invoice's expense account (screenshot pass S6: goods were sent as professional
 * services): goods bought (6200 Goods from the manufacturer) go as goods_purchased, anything else as
 * professional_business_services, the code Kit 11's recorded sandbox payouts were accepted with. goods_purchased is the
 * code the supplier payments already sent. Both values were accepted by the Airwallex sandbox's transfer validation
 * (POST /api/v1/transfers/validate, 200) on 9 November 2026.
 */
export function transferReason(glAccount: string): string {
  return glAccount === "6200" ? "goods_purchased" : "professional_business_services";
}

/** The longest payment reference Purser sends (src/payouts/routes.ts). */
export { MAX_REFERENCE };

/**
 * The Payer agent's client (null: no key, so code's plan stands; default: the runner's own), and whether it runs (the
 * cloud engine says so, task A6; absent: KIT11_AP_AGENTS decides). `early`: what the Payer already proposed on this
 * invoice while it was filed (earlyPayer), used only when the plan at Pay is the same case.
 */
export interface PayAgents {
  claude?: Anthropic | null; on?: boolean; planStands?: boolean; early?: EarlyPayer;
  /** The note beside a filed proposal is written behind the answer (the cloud engine). Absent: it is waited for. */
  notes?: NoteBehind;
  /** Why a person looks at this bill first, whatever the limit, from whoever knows more of it than the ledger does (payAlone). It only ever keeps code from paying alone. */
  personFirst?: string;
  /** The agent's task token (src/policy/taskTokens.ts): paid alone, the payment stands on that token's task mandate only. */
  taskToken?: string;
  /**
   * Shared fraud intelligence (src/fraudintel/ledger.ts checkProposal with payeeFromReading), run on the payment just
   * filed, before code decides whether it is paid alone. It records its outcome and can only hold the payment
   * (approveWithinLimit asks fraudIntelHold); a failure here is no "no match": with the check on, it holds too.
   */
  fraudIntel?: (db: DB, proposalId: string, reading: ApInvoiceRow["reading"], now: Date) => Promise<unknown>;
  /**
   * Verification of Payee (src/policy/vop.ts vopBeforePaying, round 7): with payee.vop on, the first payment to an
   * account (or the first since it changed) is checked with the payee's bank before code decides whether it is paid
   * alone, with the invoice's IBAN. Undefined: Airwallex's verification when its keys are set (vopProviderFromEnv);
   * null: nothing is asked. It only records an answer, which can only hold (vopHold) or refuse (vopRefusal); no answer
   * (a provider that fails, an IBAN that is not the beneficiary's) holds the payment for the CFO.
   */
  vop?: VopProvider | null;
  /**
   * "own_bank" (22 Dec): the payment is planned as a file for the company's own bank (src/payouts/ownBank.ts), because a
   * person chose that. It is always filed for a person's Face ID: no agent proposes it and code never pays it alone.
   */
  from?: "own_bank";
  /**
   * Never paid alone, whatever the limit: always filed for the CFO's Face ID (22 Dec 2026, claims review). Set when
   * someone outside asked for it (an AI through MCP, a key on the API, an AI's ask: src/engine/requestedBy.ts) and for
   * every line of a batch (./batchPay.ts).
   */
  neverAlone?: boolean;
  /**
   * A person pressed Pay, in the console or the demo (src/engine/host.ts, where the cloud's route says so and the button sent the word) or on the runner's page
   * (src/servers/payables.ts): said by those two and by nobody else. Without it, as for the runner that nobody watches (./autopilot.ts) or
   * a caller that forgets it, code approves a payment alone only where its own rules read the same as what is filed (./ownReading.ts): what
   * only a model says never pays. An agent's task token is no person's press.
   */
  pressed?: true;
  /**
   * Nobody pressed Pay (src/engine/selfPay.ts): written in the very transaction in which code approves the payment, so a stop
   * or an error after it never leaves an approved payment of which nobody knows who started it. It decides nothing.
   */
  startedItself?: (proposalId: string) => void;
  /** The bank the filed terms are planned at, asked for the practice limit only (src/policy/practiceAlone.ts); absent: it covers nothing. */
  practiceBank?: (termsJson: string) => string | null;
}

/** Whether one line of the document has this value, however it is spaced or punctuated. */
function printedIn(text: string, value: string): boolean {
  const plain = (x: string) => x.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  const v = plain(value);
  return !!v && text.split("\n").some((line) => plain(line).includes(v));
}

/**
 * An invoice checked for payment, and how its payment is planned: the supplier's route (supplier_payment) or the EUR
 * invoice payment, on the given ledger and rails, with the gate shown the plan before it is filed. Throws what keeps it
 * from being paid at all (not ready, a credit note, a currency Purser does not pay, a reference the rails refuse).
 */
async function preparePayment(db: DB, id: string, now: Date, from?: "own_bank"): Promise<{ inv: ApInvoiceRow; text: string; plan(on: DB, rail: AirwallexRail & PayoutRail, gate?: PlanGate): Promise<PayOutcome> }> {
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no payables invoice ${id}`);
  // A credit note is money the supplier owes back: it is set against its invoices, never paid out (whatever its status).
  if (inv.doc_kind === "credit_note") throw new Error(`${id} is a credit note: it is never paid; it lowers what is open to ${inv.vendor || "the supplier"}`);
  if (inv.status !== "ready") {
    const why = inv.findings.filter((f) => f.level !== "warn").map((f) => f.detail).join("; ");
    throw new Error(`${id} is ${inv.status.replace(/_/g, " ")}, not ready to pay${why ? `: ${why}` : ""}`);
  }
  if (familyConflict(db, [inv.id])) {
    throw new Error(`${id}: the bank held a transfer for this bill that is not on record, so it is not paid again; a person checks it at the bank`);
  }
  // Filed on a bill's heading alone (./billWords.ts): only a person's clearance of exactly that makes it payable, however it became ready.
  if (billWordsFinding(inv.classified_by) && !inv.findings.some((f) => f.code === MAYBE_A_BILL && f.cleared)) throw new Error(`${id} may be a bill and no person has said it is: nothing of it is paid`);
  const held = openCloneHolds(db, id)[0];
  if (held) throw new Error(`${id} is held as a possible copy of another supplier's invoice ${held.other_invoice_id} (${held.hold_id}): a person rejects one or releases the pair first`);
  const agreed = agreedHold(db, inv);
  if (agreed) throw new Error(agreed);
  // 24 Dec 2026: nor is a reminder, or an invoice on which anything still stands, whatever its row says.
  if (inv.doc_kind !== "invoice") throw new Error(`${id} is a ${inv.doc_kind.replace(/_/g, " ")}, not an invoice: it is never paid on its own`);
  const stands = inv.findings.filter((f) => f.level !== "warn");
  if (stands.length) throw new Error(`${id} is still held: ${stands.map((f) => f.detail).join("; ")}`);
  // Whatever a check left out, a bill that a credit note names is not paid before an owner carried on with that note.
  const credits = openCredits(db, inv);
  if (credits.length) {
    setStatus(db, id, "needs_review", "system", { findings: withCredits(inv.findings, credits), reason: "a credit note names this bill" }, now);
    throw new Error(`${id} is held: ${credits.map((f) => f.detail).join("; ")}`);
  }
  // Its PDF could not be read when it was to be checked again (recheck, just before this).
  if (opinionOwed(db, id)) throw new Error(`${id} waits: a second check of its text is switched on and was not made yet; try again in a minute`);
  if (!payableCurrency(inv.currency)) throw new Error(`${id} is in ${inv.currency}; Purser does not pay that currency (pays EUR only in two-decimal currencies SWIFT carries), so a person pays it`);
  const doc = db.prepare("SELECT path FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256) as { path: string } | undefined;
  if (!doc) throw new Error(`${id}: its document is missing`);
  // Its text is far longer than what Purser reads (./textBounds.ts): it has none here, or an e-invoice's without its notes.
  let long: string | null = null;
  const text = await documentText(readDoc(db, doc.path), db).then((d) => { long = d.long ?? null; return d.text; }, (e: unknown) => { if (!(e instanceof TextNotInFull)) throw e; long = e.why; return ""; });
  // Then only one a person typed, or one of which they said with their passkey that they read the rest, is paid.
  if (long && !correctionOf(db, id)?.unread && !inv.findings.some((f) => f.code === NOT_READ_IN_FULL && f.cleared)) {
    const finding = notReadInFull(long);
    setStatus(db, id, "needs_review", "system", { findings: [...inv.findings.filter((f) => f.code !== NOT_READ_IN_FULL), finding], reason: "its text was not read in full" }, now);
    throw new Error(`${id}: ${finding.detail}`);
  }
  // A scan has only its transcription; one that is kept encrypted and does not open throws here, and nothing is filed.
  const printed = text || (scanTranscription(db, id) ?? "");
  // 22 Dec 2026: the document is read once more for the words that say the supplier collects it itself, so a bill checked
  // before that rule existed, or one whose mail said so since, goes to a person here instead of being paid twice.
  if (!debitRelease(db, id)) {
    const words = directDebitClaim(printed);
    const says = collectsOf(db, inv.doc_sha256) ?? (words ? { from: "bill" as const, says: words } : null);
    if (says) {
      const detail = debitDetail(says);
      setStatus(db, id, "needs_review", "system", { findings: [...inv.findings.filter((f) => f.code !== DIRECT_DEBIT), { code: DIRECT_DEBIT, level: "review", detail: `${detail}; a person reads it before anything is paid` }], reason: "the supplier collects it itself" }, now);
      throw new Error(`${id}: ${detail}`);
    }
  }
  // The same where another copy of this bill says it, however that copy writes the supplier's name (src/policy/debitHold.ts):
  // the invoice stays as it is, and is filed once an owner released that copy.
  const copy = copyRefusal(db, inv);
  if (copy) throw new Error(`${id}: ${copy}`);
  const r = inv.reading;
  const invoiceNo = ledgerInvoiceNo(r.invoice_no, r.vendor);
  const due = r.due_date || now.toISOString().slice(0, 10);
  // 22 Dec 2026 (second money-path review): a reference a model read goes to the bank only when a line of the document
  // has it (a scan: a line of its transcription, and the CFO sees it); else the invoice number does.
  // One a person typed goes as they typed it.
  const fixed = correctionOf(db, id);
  const reference = r.reference && (!readByModel(inv.read_by) || fixed?.typedReference || printedIn(printed, r.reference)) ? r.reference : r.invoice_no;
  const refWrong = referenceProblem(reference);
  if (refWrong) throw new Error(`${id}: ${refWrong}`);
  // The supplier's own total line and its currency go with the terms, so the CFO sees them beside the amount.
  // A scan has no text line: the terms carry what was read from it, and say so (the phone shows it beside the amount).
  const scan = text ? null : scanView(db, id);
  // 22 Dec 2026 (src/ap/correct.ts): typed for a document nobody could read, or changed by a person: the terms say so,
  // with what the document's own line says beside it, so the CFO signs knowing whose figure it is.
  const money = `${inv.currency} ${inv.total}`;
  const own = scan ? scanTotalLine(fixed?.first.reading ?? inv, scan) : totalLine(text);
  const line = fixed?.unread
    ? { total_line: `typed by a person: ${money}`, currency: inv.currency, reason: transferReason(inv.gl_account) }
    : fixed && (fixed.changed.includes("total") || fixed.changed.includes("currency"))
    ? { total_line: `changed by a person to ${money}; the document: ${own || "no total line"}`.slice(0, 120), currency: inv.currency, reason: transferReason(inv.gl_account) }
    : long && !text
    ? { total_line: `a person read the document; not read in full: ${money}`, currency: inv.currency, reason: transferReason(inv.gl_account) }
    : scan
    ? { total_line: scanTotalLine(inv, scan), currency: inv.currency, reason: transferReason(inv.gl_account) }
    : { total_line: totalLine(text), currency: totalLineCurrency(text), reason: transferReason(inv.gl_account) };
  // Every field a person changed goes into the terms as it was read and as it is now: the CFO sees each beside the payment.
  const document = { ...line, ...(fixed ? { corrected: correctionView(fixed).fields.map((x) => ({ field: x.field, read: x.read.slice(0, 140), now: x.now.slice(0, 140) })) } : {}) };
  // An invoice agreed by negotiation carries what was agreed into the signed terms (red team round 2, finding D: on /try
  // the bill as issued was paid again, as no guard could link its number to the agreed invoice's).
  const negotiated = negotiatedFacts(db, id);
  // 27 Dec 2026 (a pilot's first own invoice): no BIC printed is no changed account. The IBAN alone names it (within SEPA a
  // BIC is not asked for), so the one on file for exactly this IBAN goes with it. One that is printed, in a
  // text or in a scan's transcription, is never replaced; a document not read in full may print one nobody saw, so it gets none; and
  // the supplier's name is still compared with that account below (src/policy/fraud.ts).
  const bic = r.bic || (long && !text ? "" : bicOnFile(db, r.iban, printed));
  if (from === "own_bank") return { inv, text, plan: (on, rail) => planFromOwnBank(on, rail, { invoice_no: invoiceNo, vendor: r.vendor, amount: r.total, currency: r.currency, due_date: due, iban: r.iban, bic, reference }, text, negotiated, now, document) };
  // A supplier added through the inbox carries its route; a Kit 11 payee on file is paid in EUR as before.
  const plan = (on: DB, rail: AirwallexRail & PayoutRail, gate?: PlanGate): Promise<PayOutcome> => payoutBeneficiary(on, r.vendor) || r.currency !== "EUR"
    ? proposeSupplierPayment(on, rail, { invoice_no: invoiceNo, vendor: r.vendor, amount: r.total, currency: r.currency, due_date: due, reference, reason: document.reason }, text, now, document, gate, undefined, negotiated)
    : proposeInvoicePayment(on, rail, { invoice_no: invoiceNo, vendor: r.vendor, amount: r.total, currency: r.currency, due_date: due, iban: r.iban, bic, reference }, text, now, "MIN_15", document, gate, undefined, negotiated);
  return { inv, text, plan };
}

/**
 * What a negotiation agreed for this inbox invoice, as its ap.negotiated record holds it (src/engine/host.ts
 * recordNegotiated), in the form the payment's signed terms carry (terms.negotiation, src/agents/euroBill.ts); undefined
 * when the invoice was not agreed by negotiation. The pay-by day and the offers chain's head are the agreement's own; an
 * agreement kept without a transcript names its last signed offer, or else itself.
 */
export function negotiatedFacts(db: DB, invoiceId: string): NegotiatedPayment | undefined {
  const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.negotiated' AND subject = ? ORDER BY seq DESC LIMIT 1").get(invoiceId) as { payload_json: string } | undefined;
  if (!row) return undefined;
  const f = JSON.parse(row.payload_json) as { original_invoice_no?: unknown; original_amount?: unknown; agreed_amount?: unknown; discount?: unknown; agreement_sha256?: unknown; agreement?: unknown; offers?: unknown };
  let agreement: { pay_by?: unknown; transcript_sha256?: unknown } = {};
  try { if (typeof f.agreement === "string") agreement = JSON.parse(f.agreement) as typeof agreement; } catch { /* below: no pay-by day, so the payment is refused */ }
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const offers = Array.isArray(f.offers) ? f.offers.filter((x): x is string => typeof x === "string") : [];
  return {
    agreement_sha256: str(f.agreement_sha256), transcript_sha256: str(agreement.transcript_sha256) || offers.at(-1) || str(f.agreement_sha256),
    original_invoice_no: str(f.original_invoice_no), original_amount: str(f.original_amount), agreed_amount: str(f.agreed_amount), discount: str(f.discount), pay_by: str(agreement.pay_by),
  };
}

/** A payment approved by code within the CFO's limit to pay alone (payAlone): who decided, and code's rule in words. */
export interface PaidAlone { limit: string; by: "agents" | "code"; why: string }
/**
 * Why a payment within the company's limit to pay alone was left for the CFO instead (21 Nov: walk 2 of
 * docs/runs/2026-11-21-phone-try had its EUR 120.00 invoice, within the limit, sent to the CFO, and neither the answer
 * nor the record could say which of the deciders had not said pay). `by` is who did not: code's own checks, the Checker
 * agent, the Payer agent, the cash check, or code's last check of the filed terms; `why` in words. Written to the audit
 * log as ap.alone_declined and returned with the proposal, so the page and a recorded walk can say it.
 */
export interface AloneDeclined { by: "code" | "checker" | "payer" | "cash" | "limit" | "mandate" | "token" | "anomaly" | "cap" | "structuring" | "canary" | "fraud_intel" | "vop" | "anomaly_model" | "clone" | "direct_debit" | "sanctions" | "guard"; why: string }
export const ALONE_DECLINED = "ap.alone_declined";
const ONLY_A_MODEL = "an AI read this invoice, and Purser's own rules did not read all of it the same, so a person looks at it first";

/**
 * Whether the payment just filed for this invoice is one the agent pays alone, and if so approves it (owner, 16 Nov).
 * Only when the company sets a limit to pay alone (src/world/settings.ts aloneLimit: a test company of /try), and every
 * one who decides says pay: code's own requirement on the invoice now (codeRequires: no finding that stops it, within
 * the limit, the amount its contract says); where the agents ran, the Checker's enforced decision on the invoice and
 * the Payer's enforced proposal, filed as proposed; no text in the document that tries to steer its reader; then code
 * checks the filed terms against the limit once more (approveWithinLimit). Anything short of that leaves the payment waiting for the CFO's Face ID, as before.
 */
function payAlone(db: DB, inv: ApInvoiceRow, text: string, proposalId: string, payer: { alone(): boolean; last?(): { next: string; source: string; enforced: { outcome: string; why: string }; run?: { down?: true } } | null } | null, now: Date, taskToken?: string, practiceBank?: PayAgents["practiceBank"], personFirst?: string, pressed?: boolean): PaidAlone | AloneDeclined | null {
  // 23 Dec 2026: in a sandbox company whose owner switched the practice limit on, a small invoice Purser made itself; for
  // every other invoice of that company there is no limit, so the CFO signs it.
  const set = aloneLimit(db), practice = !set && practiceBank ? practiceLimitFor(db, inv, proposalId, practiceBank, now) : null;
  const limit = set ?? practice;
  if (!limit) return null;
  const top = `${limit.currency} ${limit.amount}`;
  // Over the limit, the CFO signs as for every company: nothing was declined.
  if (limitRule(limit, inv.currency, inv.total).rule !== null) return null;
  // 1 Jan 2027: who keeps the questions to suppliers found another invoice that may be this very bill (cloud/src/sameBill.ts): a person decides that, never code.
  if (personFirst) return { by: "code", why: personFirst };
  // The CFO's emergency stop (src/policy/emergencyStop.ts): code approves nothing to be paid alone while it is on. The
  // proposal is filed and waits; the executor would refuse it anyway, this way nothing is approved in the first place.
  const h = halt(db, now);
  if (h) return { by: "code", why: h.by === "freeze" ? "the CFO's emergency stop is on, so nothing is paid until the CFO lifts it with the passkey" : h.words };
  // A paused agent proposes nothing, and code's own plan stands in for it: a pause of the Payer or the Checker (by the CFO,
  // or by Sentinel Guard) would stop the agent and not the money. So nothing is paid alone until it is lifted.
  const resting = aloneAgentPaused(db);
  if (resting) return { by: "code", why: `the ${resting === "payer" ? "Payer" : "Checker"} agent is paused, so nothing is paid alone until the pause is lifted: the CFO signs it` };
  // Text in the document that tries to steer its reader is only a warning to code's checks (src/ap/checkerCore.ts), but an
  // invoice that carries it is never paid without a person: the CFO signs it, whatever the agents said.
  if (inv.findings.some((f) => f.code === "instructions_in_document")) return { by: "code", why: "the document carries text that tries to steer its reader, so a person signs it" };
  // What the Checker said against it ended by its own later answer, not by a person's look: a person signs, with that note.
  if (inv.findings.some((f) => f.code === CHECKER_ENDED)) return { by: "checker", why: "the Checker agent held or refused this invoice earlier, so a person signs it" };
  // The bank may show this bill paid already, outside Purser (src/payouts/unmatchedLines.ts): a person decides that, never code.
  if (unmatchedLines(db, { ...inv, iban: inv.reading.iban }, { settled: false }).length) return { by: "code", why: "your bank statement shows a payment of this amount to this supplier without Purser's reference, so a person checks it first" };
  // A file of this bill was thrown away as never uploaded (src/payouts/thrownAway.ts) or given back: only a person pays it after that.
  if (familyFileThrown(db, inv.id) || thrownFileLike(db, { ...inv, iban: inv.reading.iban })) return { by: "code", why: "a file for your own bank was made for this bill, or for one of the same amount to the same account, and is not used, so a person signs it" };
  // 22 Dec 2026: a document with no text (a person typed it) is a scan too: nothing in it was read by code.
  const c = invoiceCase(db, inv.reading, text, { docSha: inv.doc_sha256, now, selfId: inv.id, ...(text.trim() ? {} : { scan: true as const }) });
  const need = codeRequires(practice ? { ...c, policy: { ...c.policy, aloneLimit: practice } } : c, inv.findings);
  if (need.action !== "pay") return { by: "code", why: need.by === "scan_needs_person" ? need.why : `code's checks require ${need.action.replace(/_/g, " ")}` };
  // A Checker that was asked and gave no usable answer is a check that was lost, whatever Pay runs with now: a person
  // decides. Only a model that was down leaves it to code's checks (a row without model_down is read as asked), and a
  // later check during an outage does not take back what the Checker answered before it. With agents on, its newest
  // decision is weighed below.
  const [newest, asked] = checkerRows(db, inv.id), checked = lastChecked(db, inv.id);
  const passed = (o: string | null) => o === "pay" || (!!practice && o === "ask_cfo");
  if (asked && asked.source !== "claude" && (asked !== newest || asked.outcome === "pay" || asked.outcome === "ask_cfo")) return { by: "checker", why: NO_DECISION };
  const against = asked && (asked !== newest || !payer) ? [asked, checked].find((r) => r && !passed(r.outcome)) : undefined;
  if (against) return { by: "checker", why: `the Checker agent's decision, as code enforced it, is ${String(against.outcome).replace(/_/g, " ")}` };
  // The same for the Payer, which may have run before Pay (earlyPayer): its proposal is used now, or it was down each
  // time it was asked about this invoice; else it answered, and what it answered is not a proposal code can use.
  if (payer?.last?.()?.source !== "claude" && payerAnswered(db, inv.id)) return { by: "payer", why: NO_PROPOSAL };
  // The agents know of no limit in a company with the practice one only (it is not theirs to use), so on a practice
  // invoice they say "the CFO approves it": nothing is wrong. A hold, a refusal or a later day is theirs as ever.
  if (payer && practice) {
    if (checked && checked.outcome !== "pay" && checked.outcome !== "ask_cfo") return { by: "checker", why: `the Checker agent's decision, as code enforced it, is ${String(checked.outcome).replace(/_/g, " ")}` };
    const last = payer.last?.() ?? null;
    if (silent(last)) return { by: "payer", why: NO_PROPOSAL };
    if (!last || last.next !== "file_for_cfo" || (last.enforced.outcome !== "pay" && last.enforced.outcome !== "ask_cfo")) return { by: "payer", why: "the Payer agent did not propose to pay it today" };
  } else if (payer) {
    if (checked?.outcome !== "pay") return { by: "checker", why: checked?.outcome ? `the Checker agent's decision, as code enforced it, is ${checked.outcome.replace(/_/g, " ")}, not pay` : "no Checker agent decision is on record for this invoice" };
    if (silent(payer.last?.() ?? null)) return { by: "payer", why: NO_PROPOSAL };
    if (!payer.alone()) {
      const last = payer.last?.() ?? null;
      // Whose plan it was: the agent's, or code's own when the agent gave none. The record names the one that is so.
      const own = last?.source === "fallback";
      const said = !last ? "the Payer agent's plan did not reach code" : own ? (last.next === "hold" ? `code held its own plan (the Payer agent gave no proposal): ${last.enforced.why}` : "code's own plan (the Payer agent gave no proposal) was not one to pay today within the limit") : last.next === "pay_later" ? "the Payer agent proposed a later day, so code's own plan was filed today" : last.next === "hold" ? `code held the Payer agent's proposal: ${last.enforced.why}` : "the Payer agent's proposal was off the engine's plan, so code's own plan was filed";
      return { by: own ? "code" : "payer", why: `${said}; paid alone is only what code's checks passed as "pay today": the Payer agent's proposal, or code's own plan when the agent gives none (recorded as "code")` };
    }
  }
  // The cash check (src/ap/cashCheck.ts): the agent pays alone only from the invoice's own currency, and only when that
  // balance stays at or above its floor once this payment and what is spoken for are out. The filed terms carry the
  // plan's own figures; a plan that converts another currency is the CFO's to sign, never the agent's alone.
  if (cashHoldsFiled(db, proposalId, inv, now, limit)) return { by: "cash", why: "code's cash check holds it: paying it alone would take a balance below its floor, or it needs a conversion" };
  // No person pressed Pay, or nobody said so (`pressed`): what only a model says of the bill never pays it (./ownReading.ts).
  if (!pressed && !readByCodeToo(db, inv.doc_sha256, inv)) return { by: "code", why: ONLY_A_MODEL };
  // Who proposed it: the Payer agent, or code's own plan when the agent gave no proposal (src/ap/payerAgent.ts fallback).
  const byAgent = !!payer && payer.last?.()?.source === "claude";
  const byChecker = newest?.source === "claude";
  const why = practice ? `a practice invoice Purser made itself, within the ${top} practice limit: code's checks found nothing that stops it` : `within the ${top} the CFO lets the agent pay alone: ${byAgent ? `${byChecker ? "the Checker agent decided pay and" : "the Checker agent gave no answer, so code's checks decided, and"} the Payer agent proposed it, and code's checks agree` : payer ? "the Payer agent gave no proposal, so code's own plan was used, and code's checks agree" : "code's checks found nothing that stops it"}`;
  // For a task mandate that covers one month (22 Dec 2026, money-path review): the date is the one Purser's own parser
  // read in the document, never the model's, which only goes beside it; both must fall in the month. The parser's is kept
  // apart from the invoice's row (src/ap/store.ts takes it out), so it is asked for here; NULL (an older row) is not
  // known, and neither is a scan's: what the parser read there is the model's own transcription.
  const own = (db.prepare("SELECT own_issue_date AS d FROM ap_invoices i WHERE id = ? AND NOT EXISTS (SELECT 1 FROM ap_scan_readings s WHERE s.invoice_id = i.id)").get(inv.id) as { d: string | null } | undefined)?.d ?? null;
  const ok = approveWithinLimit(db, { proposalId, limit, rule: why, agent: "payer", proposedBy: byAgent ? "payer" : "code", invoice: { issueDate: own, alsoRead: [inv.issue_date, inv.reading.issue_date] }, ...(taskToken !== undefined ? { taskToken } : {}) }, now);
  if (ok.ok) return { limit: top, by: byAgent ? "agents" : "code", why };
  // A task mandate, a task token or the anomaly hold (src/policy/approvals.ts): said as such, so the page names the rule.
  return ok.code ? { by: ok.code, why: ok.reason } : { by: "limit", why: `code's last check of the filed terms against the ${top} limit did not pass: ${ok.reason}` };
}
/** The practice limit, when it covers the payment just filed for this invoice; null: this company has no limit for it. */
function practiceLimitFor(db: DB, inv: ApInvoiceRow, proposalId: string, bankOf: NonNullable<PayAgents["practiceBank"]>, now: Date): { currency: string; amount: string } | null {
  const l = practiceLimitInForce(db);
  if (!l || limitRule(l, inv.currency, inv.total).rule !== null) return null;
  const filed = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined;
  return filed && planPracticeAlone(db, proposalId, inv.id, bankOf(filed.terms_json), now) ? { currency: l.currency, amount: l.amount } : null;
}
type CheckerRow = { outcome: string | null; source: string | null; down: number | null };
/** The Checker's newest decision row for this invoice, and its newest one where the model was not down: often the same. */
function checkerRows(db: DB, invoiceId: string): [CheckerRow | undefined, CheckerRow | undefined] {
  const rows = db.prepare("SELECT json_extract(payload_json, '$.outcome') AS outcome, json_extract(payload_json, '$.source') AS source, json_extract(payload_json, '$.model_down') AS down FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC").all(CHECKER_DECISION, invoiceId) as CheckerRow[];
  return [rows[0], rows.find((r) => r.source === "claude" || !r.down)];
}
/** Whether any Payer run on this invoice was more than an outage (a run row without `down` is read as answered). */
const payerAnswered = (db: DB, invoiceId: string): boolean =>
  db.prepare("SELECT 1 FROM audit_log WHERE event = 'agent.run' AND subject = ? AND json_extract(payload_json, '$.down') IS NULL LIMIT 1").get(`ap.pay.${invoiceId}`) !== undefined;
/** The Payer was reached and gave no proposal code can use. Code's own plan stands in only for a model that is down. */
const silent = (last: { source: string; run?: { down?: true } } | null): boolean => last?.source === "fallback" && last.run?.down !== true;
const isPaidAlone = (x: PaidAlone | AloneDeclined | null): x is PaidAlone => !!x && "limit" in x;

/**
 * Whether the cash check holds the payment just filed: true when paying it from its own currency alone would take that
 * balance below its floor (its terms' balances before, floor and commitments, its fee reserve, with the payouts in flight
 * now), for an invoice payment and a supplier payment alike. 27 Nov (red team, runner finding 7): terms that convert
 * another currency are the CFO's to sign, never the agent's alone; and terms of any other kind, or terms code cannot
 * read, are held too (a supplier payment used to skip this check, its conversion included).
 */
function cashHoldsFiled(db: DB, proposalId: string, inv: ApInvoiceRow, now: Date, limit: { currency: string; amount: string }): boolean {
  const row = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!row || (row.kind !== "invoice_payment" && row.kind !== "supplier_payment")) return true;
  let t: { amount?: unknown; currency?: unknown; method?: unknown; fee_max?: unknown; fee_reserve?: unknown; transfer_request_id?: unknown; conversion?: unknown; balances_before?: Record<string, unknown>; floors?: Record<string, unknown> };
  try { t = JSON.parse(row.terms_json) as typeof t; } catch { return true; }
  if (t.conversion) return true;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const cur = str(t.currency);
  const position = row.kind === "invoice_payment"
    ? { currency: cur, balance: str(t.balances_before?.eur_available), committed: str(t.floors?.eur_obligations), inFlight: fromCents(eurInFlightCents(db, undefined, proposalId)), floor: str(t.floors?.eur_floor) }
    : { currency: cur, balance: str(t.balances_before?.[cur]), committed: fromCents(commitmentsCents(db, cur)), inFlight: fromCents(inFlightCents(db, cur, str(t.transfer_request_id), proposalId)), floor: str(t.floors?.[cur]) };
  const view = cashCheck({
    invoice: { id: inv.id, invoiceNo: inv.invoice_no, payee: inv.vendor, iban: "", amount: str(t.amount), currency: cur, dueDate: inv.due_date ?? "" },
    position, feeReserve: str(row.kind === "invoice_payment" ? t.fee_max : t.fee_reserve), rail: cashRailOf(t.method), aloneLimit: limit, today: now.toISOString().slice(0, 10),
  });
  return view.outcome === "hold";
}

/**
 * The bill's own request that nobody signed in time is closed first, and the bill given back as the sync does it (every hold
 * asked again): it answered "waiting" until somebody synced. Never one that is approved, sent or filed, and never one whose
 * money may be out: unsigned here, but sent before this ledger was restored.
 */
async function lapseOwnRequest(db: DB, id: string, now: Date): Promise<void> {
  const inv = apInvoice(db, id), own = inv?.status === "waiting_cfo" ? inv.proposal_id : null;
  if (!own || payoutUnderWay(db, own) || sentUnread(db, own)) return;
  // The batch it waits in runs out no later than it does (src/policy/batch.ts), so it is closed with it.
  const batch = openBatchOf(db, own);
  if (!lapseWaiting(db, own, now)) return;
  if (batch) lapseWaiting(db, batch, now);
  await syncPayments(db, { now: () => now, only: id });
}

export async function payApInvoice(db: DB, rail: AirwallexRail & PayoutRail, id: string, now = new Date(), reader?: Asker, agents: PayAgents = {}): Promise<PayOutcome & { alone?: PaidAlone; declined?: AloneDeclined }> {
  const own = agents.from === "own_bank";
  // First of all: a check would take the bill's own lost payment for another bill's.
  await relinkLost(db, now, [id]);
  await lapseOwnRequest(db, id, now);
  // An invoice filed before 22 Dec 2026 (its parser's date was not kept) passed the checks as they were: it is checked
  // once more here, before anything is planned on it. What holds it now holds it, and the refusal below says why.
  const older = db.prepare("SELECT 1 FROM ap_invoices WHERE id = ? AND status = 'ready' AND own_issue_date IS NULL").get(id);
  // Nor was one that was ready before a second opinion on its words was switched on (./textOpinion.ts; the live product has none).
  // Nor one that a credit note names since: the note came while an earlier request for its payment waited.
  const bill = apInvoice(db, id), credited = bill?.status === "ready" && openCredits(db, bill).length > 0;
  if (older || credited || opinionOwed(db, id)) await recheck(db, { now: () => now }, [id]);
  const { inv, text, plan } = await preparePayment(db, id, now, agents.from);
  // KIT11_AP_AGENTS=on: the engine plans as always, then the Payer agent proposes the rail, the day and the currency on
  // that plan, and code enforces it (src/ap/payerAgent.ts). The plan is filed only when the enforced proposal pays today
  // on the plan's own terms; the CFO signs those exact terms as before. Off: no gate, and nothing here changes.
  const payer = !own && (agents.on ?? apAgentsOn()) ? payerGate(db, {
    invoiceId: id, invoiceNo: inv.reading.invoice_no, now, ...(agents.claude !== undefined ? { claude: agents.claude } : {}), ...(agents.planStands ? { planStands: true } : {}), ...(agents.early ? { early: agents.early } : {}),
  }) : null;
  const out = await plan(db, rail, payer?.gate);
  if (out.kind === "proposed") {
    // An earlier "planned for a later day" no longer describes it once it is filed.
    const later = inv.findings.some((f) => f.code === PAY_LATER);
    if (agents.fraudIntel) {
      try { await agents.fraudIntel(db, out.proposal.proposal_id, inv.reading, now); } catch { /* nothing recorded as checked: with the check on, it holds */ }
    }
    // From the own bank the payee check is in the signed terms already (planFromOwnBank): an answer asked for now could not be.
    if (!own && vopOn(db) && agents.vop !== null) {
      try {
        const provider = agents.vop ?? (await vopProviderFromEnv());
        if (provider && inv.reading.iban) await vopBeforePaying(db, provider, { proposalId: out.proposal.proposal_id, iban: inv.reading.iban, bic: inv.reading.bic || null }, "treasury", now);
      } catch (e) {
        // Nothing recorded as checked: with payee.vop on, a first payment with no answer holds (vopHold).
        audit(db, "treasury", "vop.not_asked", out.proposal.proposal_id, { proposal_id: out.proposal.proposal_id, why: (e as Error).message.slice(0, 300) }, now);
      }
    }
    // Third review F4: the invoice is read again here, in the same synchronous step as code's decision and the link to
    // the proposal below (no await between them). Another invoice may have come in while this payment was planned (the
    // quote, the agents, the payee checks): a status or a finding that changed, or a hold, stops it. The proposal is
    // closed (it can never be signed), nothing is approved, and the invoice stays as the new check left it.
    const fresh = apInvoice(db, id);
    if (!fresh || fresh.status !== inv.status || JSON.stringify(fresh.findings) !== JSON.stringify(inv.findings) || openCloneHolds(db, id).length) {
      const reason = `${id} changed while its payment was planned (${fresh ? fresh.status.replace(/_/g, " ") : "gone"}): nothing was approved; it is checked as it stands now`;
      closeAsStale(db, out.proposal.proposal_id, { error: reason }, {}, now);
      audit(db, "treasury", "ap.plan_stopped", id, { invoice_id: id, proposal_id: out.proposal.proposal_id, reason }, now);
      // Checked again now that its proposal is closed, so what it shows is what holds it (not the closed proposal).
      await recheck(db, { now: () => now }, [id]);
      return { kind: "escalated", reason };
    }
    // Within the CFO's limit, approved by code for the agent to pay alone (the caller runs it); else filed for the CFO.
    const decide = () => payAlone(db, inv, text, out.proposal.proposal_id, payer, now, agents.taskToken, agents.practiceBank, agents.personFirst, agents.pressed && agents.taskToken === undefined);
    const decided = own || agents.neverAlone ? null : agents.startedItself ? db.transaction(() => { const d = decide(); if (isPaidAlone(d)) agents.startedItself!(out.proposal.proposal_id); return d; }).immediate() : decide();
    const alone = isPaidAlone(decided) ? decided : null;
    const declined = decided && !alone ? (decided as AloneDeclined) : null;
    if (declined) audit(db, "treasury", ALONE_DECLINED, id, { invoice_id: id, proposal_id: out.proposal.proposal_id, by: declined.by, why: declined.why.slice(0, 600) }, now);
    setStatus(db, id, "waiting_cfo", "treasury", { proposal_id: out.proposal.proposal_id, reason: alone ? `approved by code ${alone.why}; the agent pays it, no signature` : declined ? `within the limit to pay alone, filed for the CFO's Face ID: ${declined.why}`.slice(0, 600) : "payment filed for the CFO's Face ID", ...(later ? { findings: inv.findings.filter((f) => f.code !== PAY_LATER) } : {}) }, now);
    if (alone) return { ...out, alone };
    // Opus's advisory note goes with the proposal the CFO sees (its explanation; never part of the signed terms).
    // Stored as every review is ("[model] RECOMMENDATION: text"), so the phone names its real source: the model, or
    // Purser's code when no model wrote it (screenshot pass S3).
    const words = (n: ApInvoiceRow): string => `[${reviewIsAi(n.review_by) ? modelIn(n.review_by!) : "no model"}] NOTE: ${n.review_note ?? ""}`;
    // Behind the answer (28 Dec 2026), code's words stand here at once; the model's take their place only while exactly
    // these terms still wait for the signature. The terms, and what is signed of them, never hold either.
    const { proposal_id: pid, terms_sha256: terms } = out.proposal;
    const noted: ApInvoiceRow = agents.notes && reader
      ? reviewNoteBehind(db, reader, id, agents.notes, now, (n) => { db.prepare("UPDATE proposals SET explanation = ? WHERE proposal_id = ? AND explanation = ? AND terms_sha256 = ? AND status = 'PENDING_APPROVAL'").run(words(n), pid, words(noted), terms); })
      : await writeReviewNote(db, reader, id, now);
    db.prepare("UPDATE proposals SET explanation = ? WHERE proposal_id = ? AND explanation IS NULL").run(words(noted), pid);
    return declined ? { ...out, declined } : out;
  }
  // Not planned (the reserve is short, a quote refused, a duplicate found late): the invoice stays as it is, with the reason.
  // Only over the status this call read (red team round 4: of two "pay" calls at once, the loser wrote its stale "ready"
  // over the winner's "waiting_cfo", and the paid invoice stayed open for good).
  // From the own bank, a "no" is that route's alone: the bill stays payable on the usual one, so nothing is noted on it
  // (the audit log holds the reason), except a fraud signal, which blocks the invoice as on any route.
  if (own && !("fraud" in out && out.fraud?.suspicious)) return out;
  const now_ = apInvoice(db, id);
  if (!now_ || now_.status !== inv.status || now_.proposal_id !== inv.proposal_id) return out;
  // The Payer agent named a later day within the due date: nothing is wrong, it is simply not filed today.
  const waits = payer?.last()?.next === "pay_later";
  const findings: Finding[] = [...inv.findings.filter((f) => f.code !== "payment_not_planned" && f.code !== PAY_LATER),
    waits ? { code: PAY_LATER, level: "warn", detail: out.reason } : { code: "payment_not_planned", level: "warn", detail: `the payment could not be planned: ${out.reason}` }];
  setStatus(db, id, "fraud" in out && out.fraud?.suspicious ? "blocked" : inv.status, "treasury", { findings, reason: out.reason }, now);
  return out;
}

/**
 * The Payer, early (speed, 13 Nov): once an invoice is ready, the engine works out its payment plan without filing or
 * locking anything (a read-only ledger and rails that only read: no audit row, no balance snapshot, no quote locked;
 * the quote is the market's current rate, src/payouts/probe.ts), and the Payer proposes on that case. Pay then reads
 * the finished answer, and uses it only when its own plan is the same case (payerGate: the locked quote's id and
 * expiry aside); code enforces the proposal on Pay's own plan, as always. null: nothing to propose on (not payable, the
 * plan stopped), no client, or the agent did not propose; Pay then runs the Payer as before. Moves nothing.
 */
export async function earlyPayer(db: DB, rail: AirwallexRail & PayoutRail, id: string, now: Date, claude: Anthropic | null, log: (line: string) => void = (l) => console.warn(l)): Promise<EarlyPayer | null> {
  if (!claude) return null;
  let planned: PlannedPayment | null = null;
  let invoiceNo: string;
  try {
    const p = await preparePayment(db, id, now);
    invoiceNo = p.inv.reading.invoice_no;
    await p.plan(readOnlyLedger(db), quoteFreeRail(rail), async (plan) => {
      planned = plan;
      return { go: false, reason: "only the plan was read (the Payer, early)" };
    });
  } catch (e) {
    // Pay runs the Payer as before; why the early plan stopped is said, never dropped (code review 13 Nov).
    log(`early Payer for ${id}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
  if (!planned) return null;
  const c = paymentCase(planned, { invoiceId: id, invoiceNo, today: now.toISOString().slice(0, 10) }, aloneLimit(db));
  const out = await runPayer(db, c, { task: `ap.pay.${id}`, claude });
  return out.source === "claude" ? { case: c, out, at: now.toISOString() } : null;
}

/**
 * The note written while the invoice waited for the CFO no longer describes it once paid, rejected or ready again
 * (screenshot pass S3: a paid invoice still said "Waits for the CFO's Face ID"): it is taken away; the audit log keeps it.
 */
function clearStaleNote(db: DB, id: string): void {
  db.prepare("UPDATE ap_invoices SET review_note = NULL, review_by = NULL WHERE id = ?").run(id);
}

/**
 * Follows each invoice waiting for the CFO: paid when its transfer is PAID; rejected; or ready again when its terms ran out.
 * `bills`: Airwallex Spend Bills (src/ap/billSync.ts). Left out, it follows AIRWALLEX_BILLS (off by default: nothing is
 * called); null turns it off for this sync. `only`: this one waiting invoice and nothing else (lapseOwnRequest).
 */
export async function syncPayments(db: DB, opts: { now?: () => Date; sink?: BookkeepingSink; rail?: PayoutRail; bills?: BillsRail | null; replaceFailed?: FollowOptions["replaceFailed"]; only?: string } = {}): Promise<ApInvoiceRow[]> {
  const now = (opts.now ?? (() => new Date()))();
  // With Airwallex at hand: each sent supplier payout is read again, and a PAID one's Purser fee taken (red team 6).
  // A payout Airwallex failed for good is replaced once only with the runner's hook (src/executors/replaceFailed.ts).
  if (opts.rail) await followPayouts(db, opts.rail, now, opts.replaceFailed ? { replaceFailed: opts.replaceFailed } : {});
  // A conversion whose answer was lost, of a payment that can no longer be tried again itself: the bank is asked, read only.
  if (opts.rail) await answerConversions(db, opts.rail, now);
  // A proposal past its time that nothing has marked yet is expired first, so its invoice is not left waiting forever.
  if (!opts.only) {
    expireDue(db, now);
    await relinkLost(db, now);
  }
  const changed: ApInvoiceRow[] = [];
  for (const inv of apInvoices(db, { status: "waiting_cfo" }).filter((x) => !opts.only || x.id === opts.only)) {
    const p = inv.proposal_id ? db.prepare("SELECT status, expires_at, json_extract(terms_json, '$.transfer_request_id') AS request_id FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { status: string; expires_at: string; request_id: string | null } | undefined : undefined;
    if (!p) continue;
    // A failed payout replaced once on the same approved terms (src/executors/replaceFailed.ts): its replacement stands for it.
    if (p.request_id) p.request_id = liveRequestId(db, p.request_id);
    // A proposal that failed with its payout still open at Airwallex (a lost answer, not resolved yet) or already paid
    // is not over: the invoice is never offered for payment again while that payout may be live (red team, 8 November).
    const payout = p.request_id ? db.prepare("SELECT status, transfer_id, failure_type FROM transfers WHERE request_id = ?").get(p.request_id) as { status: string; transfer_id: string | null; failure_type: string | null } | undefined : undefined;
    // An owner threw the file away: the bill can be filed again, unless the bank's statement names the file after all.
    if (p.status === "EXECUTED" && thrownAway(db, inv.proposal_id!) && !rowConflict(db, p.request_id!)) p.status = "FILE THROWN AWAY";
    // One the bank had (a transfer id) that ended FAILED or CANCELLED goes to a person below, never back to ready by itself.
    // Nor does a closed row under which the bank held a transfer all the same (transfer.row_conflict).
    if (payout && (payout.transfer_id || rowConflict(db, p.request_id!)) && (payout.status === "FAILED" || payout.status === "CANCELLED")) p.status = "EXECUTED";
    // What the bank has under it is not what was signed (src/payouts/atBank.ts): nothing is booked, a person looks. The payout
    // on record stays as it is, so nothing is paid a second time while that transfer lives.
    if (payout?.transfer_id && payout.status !== "FAILED" && payout.status !== "CANCELLED" && changedAtBank(db, payout.transfer_id)) {
      changed.push(setStatus(db, inv.id, "needs_review", "awx-executor", { reason: `the bank's transfer under ${inv.proposal_id} is not the payment that was signed: it is not booked as paid and nothing is sent again; a person looks at it at the bank` }, now));
      clearStaleNote(db, inv.id);
      continue;
    }
    if (p.status !== "EXECUTED" && payout && payout.status !== "CANCELLED" && payout.status !== "PAID") continue;
    if (p.status !== "EXECUTED" && payout?.status === "PAID") p.status = "EXECUTED";
    if (p.status === "REJECTED") {
      const next = setStatus(db, inv.id, "rejected", "human", { reason: `the CFO rejected ${inv.proposal_id}` }, now);
      clearStaleNote(db, inv.id);
      // The accrual a sink already holds is taken back there, so the payable is closed in the books too.
      if (opts.sink && !next.unopened && accrualPushed(db, next, opts.sink)) await pushOnce(db, opts.sink, "reversal", reversalEntries(next, now.toISOString().slice(0, 10)), next, now);
      await afterCloneRejected(db, { now: () => now, ...(opts.sink ? { sink: opts.sink } : {}) }, inv.id, "the CFO's rejection");
      changed.push(next);
    } else if (["EXPIRED", "FAILED", "NEEDS_REAPPROVAL", "SUPERSEDED", "FILE THROWN AWAY"].includes(p.status)) {
      // Held as a possible copy of another supplier's invoice (src/policy/cloneHold.ts): back to a person, not to ready.
      const holds = openCloneHolds(db, inv.id), held = holds[0];
      const [was, pid] = [p.status, inv.proposal_id!];
      const moved = payeeAtBankFinding(db, pid);
      // Its conversion was sent and the bank has not answered (src/policy/conversions.ts), whatever closed it: the invoice
      // is not offered again before the look-up above, or the payment's own re-run, has the answer.
      if (conversionUnanswered(db, pid)) continue;
      // Finding 18 (22 Dec): given back, the failed payment is closed with it. Its signature would else stay good for
      // "try again" until it expired, whatever a person decided about the invoice since. Paying it is a new signature.
      const close = () => { if (was === "FAILED") closeAsStale(db, pid, { error: `${inv.id} was given back after this payment failed: paying it is a new proposal and a new signature` }, {}, now); };
      // 22 Dec 2026 (src/ap/correct.ts): the invoice it was compared with was corrected meanwhile, and what a person said of
      // the pair ended with that: checked again before it can be ready. What the Checker said of it stands (src/ap/inbox.ts recheck).
      const other = held ? null : comparedWithCorrected(db, inv.id);
      // 30 Dec 2026: the same for a credit note that came while this request waited: it holds the bill from the moment the request is over.
      const credits = openCredits(db, apInvoice(db, inv.id) ?? inv);
      if (other || (credits.length && !held)) {
        const back = db.transaction(() => {
          close();
          return setStatus(db, inv.id, "needs_review", "system", { proposal_id: null, findings: withCredits([...asHeld(apInvoice(db, inv.id)?.findings ?? inv.findings).filter((f) => !moved || f.code !== moved.code), ...(moved ? [moved] : [])], credits), reason: `${pid} ${was.toLowerCase()}; ${other ? `${other}, the invoice it was compared with, was corrected` : `credit note ${credits[0]!.of} names this bill`}: checked again` }, now);
        }).immediate();
        clearStaleNote(db, inv.id);
        const [next] = await recheck(db, { now: () => now, agents: false, ...(opts.sink ? { sink: opts.sink } : {}) }, [inv.id]);
        changed.push(next ?? back);
        continue;
      }
      changed.push(db.transaction(() => {
        close();
        // Each match goes with it as a finding (22 Dec, finding 49): a person reads why it is held, and a check that has to
        // wait for its PDF has a finding to be kept on (./notRead.ts keepCheckAgain), so it is never held for good.
        // Not sent because the payee at Airwallex was another account, or could not be read (src/policy/payeeAtBank.ts): a
        // person looks, and that finding goes with the bill whatever else holds it.
        const mine: ApInvoiceRow["findings"] = withCredits([...(apInvoice(db, inv.id)?.findings ?? inv.findings).filter((f) => !moved || f.code !== moved.code), ...(moved ? [moved] : [])], credits);
        const matches = holds.filter((h) => !mine.some((f) => f.other_supplier && f.of === h.other_invoice_id)).map((h) => apInvoice(db, h.other_invoice_id)).filter((x): x is ApInvoiceRow => !!x);
        // The same for a bill its supplier collects itself, where the notice came after it was filed (src/policy/debitHold.ts):
        // it goes back with that as its finding, so a person reads why and can release it.
        if (!held && debitHeld(db, inv.id)) return setStatus(db, inv.id, "needs_review", "system", { proposal_id: null, findings: withDebit(db, { ...inv, findings: mine }), reason: `${pid} ${was.toLowerCase()}; the supplier collects it itself, so a person decides` }, now);
        if (!held && moved) return setStatus(db, inv.id, "needs_review", "system", { proposal_id: null, findings: mine, reason: `${pid} ${was.toLowerCase()}; ${moved.detail}`.slice(0, 500) }, now);
        return held
          ? setStatus(db, inv.id, "needs_review", "system", { proposal_id: null, findings: [...mine, ...matches.map((x) => cloneFinding({ id: x.id, vendor: x.vendor, invoiceNo: x.invoice_no }, inv))], reason: `${pid} ${was.toLowerCase()}; it is held as a possible copy of ${held.other_invoice_id} (${held.hold_id}) until a person decides` }, now)
          : setStatus(db, inv.id, "ready", "system", { proposal_id: null, reason: `${pid} ${was.toLowerCase()}; it can be filed again` }, now);
      }).immediate());
      clearStaleNote(db, inv.id);
    } else if (p.status === "EXECUTED") {
      // The payout the signed proposal names, by its request id: never another payout under the same invoice number.
      const paid = p.request_id ? db.prepare("SELECT amount, currency, approval_sha256 FROM transfers WHERE request_id = ? AND status = 'PAID'").get(p.request_id) as PaidPayout | undefined : undefined;
      if (!paid) {
        // Sent, then failed at Airwallex before it was paid (a follow-up read it: src/payouts/follow.ts). The invoice
        // was waiting for good; it goes to a person, and nothing is sent again under this approval.
        // An own-bank file an owner gave back (src/payouts/ownBank.ts givesBack): the bank has nothing of it, so the bill
        // leaves that payment. It waits for a person's own passkey (src/lib/holdClear.ts), then for a new signature.
        if (payout?.status === "CANCELLED" && payout.failure_type === FILE_GIVEN_BACK) {
          const why = failedPayoutReason(db, p.request_id!, inv.proposal_id!, "");
          changed.push(setStatus(db, inv.id, "needs_review", "system", { proposal_id: null, findings: [...asHeld(inv.findings).filter((f) => f.code !== FILE_GIVEN_BACK), { code: FILE_GIVEN_BACK, level: "review", detail: why.slice(0, 500) }], reason: why.slice(0, 500) }, now));
          clearStaleNote(db, inv.id);
          continue;
        }
        if (payout && (payout.status === "FAILED" || payout.status === "CANCELLED")) {
          // Its replacement was not sent because the payee at Airwallex was another account (src/policy/payeeAtBank.ts): the
          // bill says so, and a second look by code does not make it ready.
          const moved = payout.failure_type === "held_by_purser" ? payeeAtBankFinding(db, inv.proposal_id!) : null;
          changed.push(setStatus(db, inv.id, "needs_review", "awx-executor", { ...(moved ? { findings: [...inv.findings.filter((f) => f.code !== moved.code), moved] } : {}), reason: `${failedPayoutReason(db, p.request_id!, inv.proposal_id!, "failed at Airwallex after it was sent")}${moved ? `; ${moved.detail}` : ""}`.slice(0, 500) }, now));
          clearStaleNote(db, inv.id);
        }
        continue;
      }
      // Booked only as the CFO signed it: the same hash the executor checked before the payment is checked again here.
      const wrong = bookingProblem(db, inv.proposal_id!, paid);
      if (wrong) {
        if (!db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.booking_refused' AND subject = ? AND json_extract(payload_json, '$.reason') = ?").get(inv.id, wrong)) {
          audit(db, "system", "ap.booking_refused", inv.id, { proposal_id: inv.proposal_id, reason: wrong, note: "not booked as paid; a person checks the payout against what the CFO signed" }, now);
        }
        continue;
      }
      const next = setStatus(db, inv.id, "paid", "awx-executor", { paid_at: now.toISOString(), reason: `paid under ${inv.proposal_id}` }, now);
      clearStaleNote(db, inv.id);
      // The accrual first if the sink never got it (a supplier added by the executor, a sink that was down), then the payment.
      // With KIT11_AP_AGENTS=on an accrual nothing has booked yet is coded by the Coder agent first (src/ap/coderAgent.ts).
      // One whose reading does not open now is booked by the autopilot once it does (src/ap/autopilot.ts "book the payment").
      if (next.unopened) { changed.push(next); continue; }
      const coded = await ensureCoded(db, next, { now: () => now });
      await pushOnce(db, opts.sink, "accrual", accrualEntries(coded), coded, now);
      await pushOnce(db, opts.sink, "payment", paymentEntries(db, next), next, now);
      changed.push(next);
    }
  }
  if (opts.only) return changed;
  // Ready again after its payout was closed as never sent, and then the bank turned out to have it: to a person, not payable.
  const links = anyConflict(db) ? copyLinks(db) : null;
  for (const inv of links ? apInvoices(db, { status: "ready" }) : []) {
    if (!familyConflict(db, [inv.id], undefined, links!)) continue;
    changed.push(setStatus(db, inv.id, "needs_review", "awx-executor", { reason: "the bank held a transfer for this bill that is not on record: it is not paid again, a person checks it at the bank" }, now));
    clearStaleNote(db, inv.id);
  }
  // A paid invoice whose payout came back after PAID (Airwallex: PAID is not always final): it goes to a person, the
  // books take the payment back, and the payable is open again. Nothing is sent again under the old approval: paying
  // it again is a new proposal, which the CFO signs again.
  for (const inv of apInvoices(db, { status: "paid" })) {
    const back = returnedPayout(db, inv);
    if (!back) continue;
    changed.push(setStatus(db, inv.id, "needs_review", "awx-executor", { reason: failedPayoutReason(db, null, inv.proposal_id!, "came back after Airwallex had it PAID", back.failure_type) }, now));
    clearStaleNote(db, inv.id);
  }
  // The sink holds the payment only if it took it; then the return goes too, so its books match. Tried on every sync
  // until the sink takes it (independent review, 17 Nov: a sink down at that moment never got it).
  if (opts.sink) {
    for (const inv of apInvoices(db, { status: "needs_review" })) {
      const back = returnedPayout(db, inv);
      if (!back) continue;
      const took = (event: string) => !!db.prepare(`SELECT 1 FROM ap_sink_events WHERE invoice_id = ? AND event = ? AND sink = ? AND ${SINK_TOOK}`).get(inv.id, event, opts.sink!.name);
      if (took("payment") && !took("return")) await pushOnce(db, opts.sink, "return", returnEntries(inv, back), inv, now);
    }
  }
  // Each invoice paid as a bill in Airwallex's own accounts payable, marked paid once its transfer is PAID (off by
  // default). It never fails the sync: an error is recorded per invoice and tried again on the next one.
  const bills = opts.bills !== undefined ? opts.bills : await (await import("../airwallex/bills.js")).billsFromEnv();
  if (bills) await (await import("./billSync.js")).syncBills(db, bills, { now: () => now });
  return changed;
}

/** Why a payout that was sent did not stay paid: Airwallex's own failure type when it gave one. */
function failedPayoutReason(db: DB, requestId: string | null, proposalId: string, what: string, failureType: string | null = null): string {
  const given = requestId ? db.prepare("SELECT failure_reason FROM transfers WHERE request_id = ? AND failure_type = ?").get(requestId, FILE_GIVEN_BACK) as { failure_reason: string | null } | undefined : undefined;
  if (given) return `the file under ${proposalId} for your own bank was given back: an owner recorded that the bank has nothing of it (${given.failure_reason ?? "it could not be handed out again"}); check this bill, then it can be paid with a new signature`;
  const type = failureType ?? (requestId ? (db.prepare("SELECT failure_type FROM transfers WHERE request_id = ?").get(requestId) as { failure_type: string | null } | undefined)?.failure_type ?? null : null);
  return `the payout under ${proposalId} ${what}${type ? ` (${type})` : ""}; Purser sends nothing again for this invoice: a person checks the supplier's bank details with the supplier and decides what happens next`;
}

/** The states a person may reject an invoice from on the page: never one filed for the CFO, paid or rejected. */
const REJECTABLE = new Set(["blocked", "needs_review", "needs_vendor", "ready"]);

/**
 * A person rejects an invoice on the payables page: it is never paid, with the reason in the audit log. One filed for
 * the CFO is approved or rejected on the phone only; a paid one is never undone here. The accrual a sink already holds
 * is taken back there, as when the CFO rejects (the stored ledger reverses it on its next sync, src/ledger/feed.ts).
 */
/** The invoices whose clone finding names this one (another supplier's invoice with the same number and total). */
export function namingInvoices(db: DB, id: string): string[] {
  return namingIndex(apInvoices(db)).get(id) ?? [];
}

/** The same for every invoice of one reading of the inbox at once: for a whole list, never kept after it. */
export function namingIndex(all: readonly ApInvoiceRow[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const x of all) {
    if (x.status === "rejected") continue;
    for (const of of new Set(x.findings.flatMap((f) => (f.other_supplier && f.of !== undefined && f.of !== x.id ? [f.of] : [])))) {
      const named = index.get(of);
      if (named) named.push(x.id); else index.set(of, [x.id]);
    }
  }
  return index;
}

export async function rejectApInvoice(db: DB, id: string, reason: string, deps: Pick<InboxDeps, "sink">, now = new Date(), by?: { person: string; stepUp: () => void }): Promise<ApInvoiceRow> {
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no payables invoice ${id}`);
  const why = cleanText(reason, 300);
  if (!why) throw new Error("say why it is rejected: the reason is kept with the invoice");
  if (inv.status === "waiting_cfo") throw new Error(`${id} waits for the CFO's Face ID: approve or reject it on the phone`);
  if (!REJECTABLE.has(inv.status)) throw new Error(`${id} is ${inv.status.replace(/_/g, " ")} already; it cannot be rejected`);
  // Third review F2: a rejection that would end a hold on another supplier's invoice (held as a possible copy of this
  // one) loosens the execution guard, so it takes a named person and the code shown in the terminal that runs the
  // payables page (X-PLAN-001, as accepting a credit note does): a local process cannot do it on its own.
  // Also when no hold stands but another invoice's finding names this one (P2): the rejection clears that finding on
  // the next check, so it ends a hold just the same.
  const ends = [...new Set([...holdsNaming(db, id).map((h) => h.invoice_id), ...namingInvoices(db, id)])];
  if (ends.length) {
    if (!by || !by.person.trim()) throw new Error(`rejecting ${id} ends the hold on ${ends.join(", ")}, held as a possible copy of it: a person confirms it with the code shown in the terminal that runs the payables page`);
    by.stepUp();
  }
  const next = setStatus(db, id, "rejected", "human", { reason: `rejected on the payables page: ${why}` }, now);
  clearStaleNote(db, id);
  if (deps.sink && !next.unopened && accrualPushed(db, next, deps.sink)) await pushOnce(db, deps.sink, "reversal", reversalEntries(next, now.toISOString().slice(0, 10), "a person rejected the invoice"), next, now);
  // Round 7 (second review B2): an invoice another supplier's was held as a copy of is released by this rejection.
  await afterCloneRejected(db, { now: () => now, ...(deps.sink ? { sink: deps.sink } : {}) }, id, by?.person.trim().slice(0, 100) || "a person");
  return apInvoice(db, id) ?? next;
}
