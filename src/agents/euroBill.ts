// The treasury agent's euro-bill work (scenario S3) against the Airwallex port.
// Seeding calibrates floors so the demo shows a shortfall whatever the sandbox starts with; planning
// converts only the shortfall, fee included, on a locked quote, and never below either floor.

import { accountMark, storeAccount } from "../db/accountMark.js";
import { sealColumn } from "../db/sealedColumns.js";
import { platformFeeCents, platformPlan } from "../airwallex/binding.js";
import { batchReservedCents } from "../payouts/planContext.js";
import { randomUUID } from "node:crypto";
import type { AirwallexRail, Currency, MarketRate, Quote, SandboxSim } from "../airwallex/port.js";
import { AirwallexAmbiguous, AirwallexError } from "../airwallex/client.js";
import { audit } from "../audit/log.js";
import { EUR_FLOOR_CENTS, INVOICE_PROPOSAL_TTL_MS, QUOTE_SAFETY_MS, TARGET_FREE_EUR_CENTS } from "../config/policy.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { sha256Hex, type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { createProposal, ProposalRefused, type ProposalRow } from "../policy/approvals.js";
import { filedRefusal, outsideOf, sentRefusal } from "../payouts/outside.js";
import { closedUnsent, planRequestId, recordFoundAfterClose, type PayoutBill } from "../payouts/requestId.js";
import { CONFLICT_EVENTS, rowConflict } from "../payouts/rowConflict.js";
import { checkQuoteAgainstFloor, feeReserveCents, feeReserveOverCap, SWIFT_FEE_RESERVE_CAP_CENTS, proposalExpiry, type TreasuryState } from "../policy/treasury.js";
import { fxMarkupLimitBps, getSetting, setSetting } from "../world/settings.js";
import { freeEurTargetCents } from "../world/options.js";
import type { FraudFinding } from "../policy/fraud.js";
import { checkInvoice, ibanSha, type Invoice } from "./invoice.js";
import { bankCountries } from "../policy/corridorRule.js";
import { corridorRefusalFor } from "../policy/rules.js";
import { eurInFlightCents } from "../policy/available.js";
import { billOf, convertRefusal, unansweredRefusal } from "../policy/conversions.js";
import { checkpoint } from "../policy/saga.js";
import { referenceProblem } from "../payouts/routes.js";
import { invoiceFeeReserveCents, invoiceRail, planInvoiceOnRail } from "../payouts/sepa.js";
import type { PlanGate } from "../payouts/planGate.js";
import { withOrigin, type Origin } from "../provenance/origin.js";
import { planEntity, refusalCode } from "../policy/entities.js";

export const SEED_REFERENCE = "kit11-seed-funding";
/** The proposal number of invoice terms before createProposal assigns the real one (assignId); never stored. */
export const PROPOSAL_ID_PENDING = "P-PENDING";
export const SEED_USD_CENTS = 2_500_000;
/** The USD floor sits this far below the seeded balance. */
export const USD_HEADROOM_CENTS = 500_000;

// The payees as data (src/config/payees.ts), so the cloud Worker's pages can show the try sample without the engine.
export { ALLOWLISTED_PAYEES, LICENSOR, MANUFACTURER } from "../config/payees.js";
import { ALLOWLISTED_PAYEES } from "../config/payees.js";
import { cooldownMinutes, planningFor } from "../policy/cooldownRule.js";

/** A payee on the allowlist as code compares an invoice with it: the name, the IBAN's hash, the BIC. */
export interface AllowlistedPayee { name: string; ibanSha256: string; bic: string }

/**
 * The allowlist as it stands, for the agents' facts: the ledger's active beneficiaries, and each code payee
 * (ALLOWLISTED_PAYEES) the ledger holds no account for yet, exactly as seedTreasury will record it (holdout H6,
 * dry-177: before the first Treasury flow ran, the facts called the licensor "an unlisted vendor"). Once the ledger
 * holds any account under that name (active, or REPLACED by a person's payee change), only the ledger's is used.
 * It reads only; it never writes a payee, and paying still checks the ledger's own beneficiaries (checkInvoice).
 */
export function payeeAllowlist(db: DB): AllowlistedPayee[] {
  const rows = db.prepare("SELECT name, iban_sha256, bic, status FROM beneficiaries").all() as { name: string; iban_sha256: string; bic: string; status: string }[];
  const out: AllowlistedPayee[] = rows.filter((r) => r.status === "ACTIVE").map((r) => ({ name: r.name.trim(), ibanSha256: r.iban_sha256, bic: r.bic }));
  // Once the ledger holds any account under a payee's name (active or replaced), the ledger alone speaks for it.
  for (const p of ALLOWLISTED_PAYEES) {
    if (!rows.some((r) => r.name.trim() === p.name)) out.push({ name: p.name, ibanSha256: accountMark(db, ibanSha(p.iban)), bic: p.bic });
  }
  return out;
}

export async function snapshot(db: DB, rail: AirwallexRail, label: string) {
  const b = await rail.balances();
  db.prepare("INSERT INTO balance_snapshots (taken_at, label, json) VALUES (?, ?, ?)").run(new Date().toISOString(), label, JSON.stringify(b));
  return b;
}

/** Idempotent: seed USD once, calibrate floors and obligations, allowlist the manufacturer. payeeMethod: the way both suppliers are paid from then on (LOCAL: SEPA). freeEurCents: the free EUR the first calibration leaves (a sandbox company's, src/config/practice.ts); absent: the world's own, or the default. */
export async function seedTreasury(db: DB, rail: AirwallexRail, sim: SandboxSim, freeEurCents?: number, payeeMethod: "SWIFT" | "LOCAL" = "SWIFT"): Promise<TreasuryState> {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  if ((await rail.findDepositsByReference(SEED_REFERENCE, since)).length === 0) {
    const d = await sim.simulateDeposit({ globalAccountId: await rail.usdGlobalAccountId(), amountCents: SEED_USD_CENTS, reference: SEED_REFERENCE, payerName: "Seed funding" });
    audit(db, "awx-executor", "treasury.seeded", d.id, { amount: fromCents(SEED_USD_CENTS), currency: "USD", reference: SEED_REFERENCE, origin: { actor: "code", rule: "seed the sandbox treasury with test money (once per world)", agent: "treasury" } });
  }
  const b = await snapshot(db, rail, "seed");
  const usd = b.USD?.availableCents ?? 0;
  const eur = b.EUR?.availableCents ?? 0;
  if (getSetting(db, "usd_floor", "") === "") setSetting(db, "treasury", "usd_floor", fromCents(Math.max(0, usd - USD_HEADROOM_CENTS)));
  if (getSetting(db, "eur_floor", "") === "") setSetting(db, "treasury", "eur_floor", fromCents(EUR_FLOOR_CENTS));
  if (getSetting(db, "eur_obligations", "") === "") {
    // A world may ask for less free EUR (world.free_eur_target, the main run): the licence then needs FX for its shortfall.
    setSetting(db, "treasury", "eur_obligations", fromCents(Math.max(0, eur - EUR_FLOOR_CENTS - (freeEurCents ?? freeEurTargetCents(db) ?? TARGET_FREE_EUR_CENTS))));
  }

  // The allowlisted payees: the manufacturer and Kit 11's licensor, each created once at Airwallex.
  for (const payee of ALLOWLISTED_PAYEES) {
    let ben = await rail.findBeneficiaryByIban(payee.iban);
    ben ??= await rail.createBeneficiary(payeeMethod === "LOCAL" ? { ...payee, method: "LOCAL" } : payee);
    db.prepare("INSERT OR IGNORE INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, ?, 'EUR', ?)")
      .run(ben.id, payee.name, payee.iban.slice(-4), storeAccount(db, ibanSha(payee.iban)), payee.bic, payeeMethod);
  }
  return treasuryState(db, b);
}

export function treasuryState(db: DB, b: Awaited<ReturnType<AirwallexRail["balances"]>>): TreasuryState {
  return {
    // Less what earlier payments planned for the same batch will draw (0 outside a batch's planning, src/payouts/planContext.ts).
    eurAvailableCents: (b.EUR?.availableCents ?? 0) - batchReservedCents("EUR"),
    eurFloorCents: toCents(getSetting(db, "eur_floor", fromCents(EUR_FLOOR_CENTS))),
    eurObligationsCents: toCents(getSetting(db, "eur_obligations", "0.00")),
    usdAvailableCents: (b.USD?.availableCents ?? 0) - batchReservedCents("USD"),
    usdFloorCents: toCents(getSetting(db, "usd_floor", "0.00")),
    eurInFlightCents: eurInFlightCents(db),
  };
}

export interface InvoicePaymentTerms extends Terms {
  kind: "invoice_payment";
  invoice_no: string;
  vendor: string;
  amount: string;
  currency: "EUR";
  /** The most the payout's fee may be (SWIFT's reserve, or SEPA's); the real fee is read from the transfer and recorded. */
  fee_max: string;
  beneficiary_id: string;
  beneficiary_name: string;
  iban_last4: string;
  bic: string;
  /**
   * The rail, as the payee on file gives it (src/payouts/sepa.ts invoiceRail): SWIFT, or LOCAL (SEPA) for a payee whose
   * account on file is a local beneficiary. Signed: a change of rail is a change of terms.
   */
  method: "SWIFT" | "LOCAL";
  // LOCAL terms add clearing ("SEPA"), the clearing system the route names; SWIFT terms carry no such field (hash unchanged).
  reference: string;
  reason: string;
  transfer_request_id: string;
  conversion: null | {
    request_id: string;
    quote_id: string;
    client_rate: string;
    valid_to: string;
    buy_currency: Currency;
    buy_amount: string;
    sell_currency: Currency;
    sell_amount: string;
  };
  balances_before: { eur_available: string; usd_available: string };
  floors: { eur_floor: string; eur_obligations: string; usd_floor: string };
  after: { eur_free: string; usd_available: string };
  evidence: { type: string; ref: string; sha256: string }[];
  // A company with several legal entities adds paying_entity and funding_account (EntityFields, src/policy/entities.ts).
  // Purser as a platform adds paying_account and, with its fee on, platform_fee (PlatformFields in src/payouts/plan.ts;
  // absent otherwise, hash unchanged).
  // The payables inbox adds document_total_line and document_currency, and document_corrected where a person corrected
  // what was read (see proposeInvoicePayment's `document`).
  // A payment of terms Purser's Sourcing agent negotiated (src/negotiate) adds `negotiation` (NegotiatedPayment): the
  // agreement's SHA-256 and what it changed, signed with the rest, and sent to Airwallex in the transfer's metadata
  // beside approval_sha256 (negotiationOf). Absent otherwise (hash unchanged).
}

/** What a person changed in an invoice before it was filed (src/ap/correct.ts): as it was read and as it is now, in the signed terms. */
export type CorrectedTerm = { field: string; read: string; now: string };

/** The negotiated terms a payment pays (src/negotiate/rails.ts Agreement): the invoice as issued and the agreed deal. */
export type NegotiatedPayment = {
  agreement_sha256: string;
  /** The last signed offer's SHA-256, the head of the offers chain inside the agreement. */
  transcript_sha256: string;
  original_invoice_no: string;
  original_amount: string;
  agreed_amount: string;
  discount: string;
  pay_by: string;
};

/** The negotiated terms signed payment terms carry, or null (src/negotiate). */
export const negotiationOf = (t: object): NegotiatedPayment | null => {
  const n = (t as { negotiation?: unknown }).negotiation;
  return n && typeof n === "object" && typeof (n as NegotiatedPayment).agreement_sha256 === "string" ? (n as NegotiatedPayment) : null;
};

/**
 * Why a negotiated payment's invoice is not the agreement, or null: the invoice must carry the agreement's reference
 * (its number and the first 8 hex of the hash), exactly the agreed amount in EUR, and a due date no later than the
 * agreed pay-by day; the discount must be what the invoice as issued less the agreed amount leaves.
 */
export function negotiationProblem(inv: Pick<Invoice, "invoice_no" | "amount" | "currency" | "due_date" | "reference">, n: NegotiatedPayment): string | null {
  if (!/^[0-9a-f]{64}$/.test(n.agreement_sha256) || !/^[0-9a-f]{64}$/.test(n.transcript_sha256)) return "the negotiated terms carry no agreement hash";
  const ref = `${n.original_invoice_no}-${n.agreement_sha256.slice(0, 8)}`;
  if (inv.invoice_no !== ref && inv.reference !== ref) return `the invoice ${inv.invoice_no} does not carry the agreement's reference ${ref}`;
  if (inv.currency !== "EUR") return `the agreement is in EUR, the invoice in ${inv.currency}`;
  if (inv.amount !== n.agreed_amount) return `the invoice asks EUR ${inv.amount}, the agreement EUR ${n.agreed_amount}; only the agreed amount is paid`;
  let off: number;
  try { off = toCents(n.original_amount) - toCents(n.agreed_amount); } catch { return "the negotiated amounts are not money"; }
  if (!(off > 0) || fromCents(off) !== n.discount) return `the agreement's discount ${n.discount} is not the invoice as issued (EUR ${n.original_amount}) less the agreed EUR ${n.agreed_amount}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(n.pay_by) || inv.due_date > n.pay_by) return `the invoice is due ${inv.due_date}, after the agreed pay-by day ${n.pay_by}`;
  return null;
}

/** The payout of this bill that is not closed, however its number is written and however it was filed, or undefined: there is at most one. */
export function livePayoutOfBill(db: DB, invoiceNo: string, who: LedgerParty = {}): { request_id: string; invoice_no: string; status: string; transfer_id: string | null } | undefined {
  const self = { ...partyOf(db, invoiceNo), ...Object.fromEntries(Object.entries(who).filter(([, v]) => v)) } as LedgerParty;
  if (self.accountSha256) self.accountSha256 = accountMark(db, self.accountSha256);
  const mine = { no: invoiceNo, party: self, original: negotiatedOriginal(db, invoiceNo) }, originalOf = negotiatedOriginals(db);
  return (db.prepare("SELECT request_id, invoice_no, status, transfer_id FROM transfers WHERE status <> 'CANCELLED' ORDER BY updated_at DESC").all() as { request_id: string; invoice_no: string; status: string; transfer_id: string | null }[])
    .find((r) => sameBill(mine, { no: r.invoice_no, party: partyOf(db, r.invoice_no), original: originalOf(r.invoice_no) }));
}

/**
 * Why this invoice may not get another payment proposal, or null. A payout counts unless it was cancelled (the same
 * rule as the one_live_transfer_per_invoice index); a proposal counts while it can still be approved or is running,
 * and once it was executed (the payment went out; review, 2 November: the Treasury agent's plan and the CFO's own
 * `npm run licence` both pass through this guard). A payment from the company's own bank counts like the others (22 Dec:
 * two open bank file proposals of one bill were only refused at the second one's execution), but for a file an owner gave
 * back, which the bank has nothing of (src/payouts/ownBank.ts givesBack).
 */
export function invoiceAlreadyHandled(db: DB, invoiceNo: string, now = new Date(), label?: string, who: LedgerParty = {}): string | null {
  // `label`: the number to name the invoice by in the answer (the agent's facts pass a vouched one, never a row's own).
  // The same invoice with a cosmetically different number ("btx-dup ", another dash) is still the same invoice.
  // However punctuated ("BTX-2026-021", "BTX/2026/21", a zero-width space): the guard before money moves is the loose one.
  // And however filed: the inbox's "NUM · Supplier" and Kit 11's bare "NUM" for the same supplier are one invoice, in
  // both orders (red team round 3); the supplier of a bare number is the one its invoices row names.
  // 27 Nov (red team, runner finding 2): a negotiation's agreed invoice ("<original>-<sha8>") and the bill as issued are
  // one bill: a payout or proposal whose signed terms name this number as negotiation.original_invoice_no counts too.
  const self = { ...partyOf(db, invoiceNo), ...Object.fromEntries(Object.entries(who).filter(([, v]) => v)) } as LedgerParty;
  if (self.accountSha256) self.accountSha256 = accountMark(db, self.accountSha256);
  const mine = { no: invoiceNo, party: self, original: negotiatedOriginal(db, invoiceNo) }, originalOf = negotiatedOriginals(db);
  const same = (no: string, vendor?: string | null, original?: string | null) =>
    sameBill(mine, { no, party: { ...partyOf(db, no), ...(vendor ? { vendor } : {}) }, original: original === undefined ? originalOf(no) : original });
  const t = livePayoutOfBill(db, invoiceNo, who);
  if (t) { const n = label ?? t.invoice_no; return t.status === "PAID" ? `invoice ${n} is already paid` : t.status === "FILED" ? `invoice ${n} already has a bank file (made, not paid yet as far as Purser knows)` : `invoice ${n} already has a payout (${t.status})`; }
  // A file an owner threw away (src/payouts/thrownAway.ts) stands for nothing.
  const p = (db.prepare(`SELECT proposal_id, status, json_extract(terms_json, '$.invoice_no') AS invoice_no, json_extract(terms_json, '$.vendor') AS vendor,
    json_extract(terms_json, '$.negotiation.original_invoice_no') AS original, kind FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment')
    AND (status IN ('APPROVED', 'EXECUTING', 'EXECUTED') OR (status = 'PENDING_APPROVAL' AND expires_at > @now)) AND NOT EXISTS (SELECT 1 FROM bank_files b JOIN transfers x ON x.request_id = b.request_id
      WHERE b.proposal_id = proposals.proposal_id AND x.status = 'CANCELLED' AND x.failure_type = @given)
    AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.request_id = json_extract(terms_json, '$.transfer_request_id') AND t.status = 'CANCELLED' AND t.failure_type = 'file_thrown_away') ORDER BY created_at DESC`)
    .all({ now: now.toISOString(), given: FILE_GIVEN_BACK }) as { proposal_id: string; invoice_no: string | null; vendor: string | null; original: string | null; status: string; kind: string }[])
    .find((r) => same(r.invoice_no ?? "", r.vendor, typeof r.original === "string" ? r.original : null));
  if (!p) return null;
  const n = label ?? p.invoice_no;
  switch (p.status) {
    // A bank file that was made is not a payment that arrived: it is said as what it is.
    case "EXECUTED": return p.kind === "bank_file_payment" ? `invoice ${n} already has a bank file (${p.proposal_id})` : `invoice ${n} is already paid (${p.proposal_id} was executed)`;
    case "EXECUTING": return `invoice ${n} is being paid under ${p.proposal_id} (executing)`;
    case "APPROVED": return `invoice ${n} is already approved as ${p.proposal_id} and waits to be executed`;
    default: return `invoice ${n} already waits for approval as ${p.proposal_id}`;
  }
}

// The duplicate check's invoice key lives in src/lib/invoiceKey.ts (the hub gate needs it without this module's imports).
import { invoiceKey, negotiatedOriginal, negotiatedOriginals, partyOf, sameBill, type LedgerParty } from "../lib/invoiceKey.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
export { invoiceKey, partyOf };

/**
 * Another live payout (not cancelled) for the same bill as these terms, or undefined: the same invoice however written or
 * filed, or the bill as issued and a negotiation's agreed invoice of it (27 Nov, red team, runner finding 2). The
 * executors ask it before any money moves, so at most one payout per bill is live, original or negotiated.
 * 30 Nov: two plans of one bill's attempt carry the same derived request id (src/payouts/requestId.ts), so a row under
 * this very request id that another approval wrote (`approvalSha256`: this payment's signed terms hash) is another
 * payout too; never taken as this payment's own.
 * `lookUp`: this payment's own payout may be at the bank already. A closed one, whatever it turned out to be, does not stop
 * that from being looked up; what stops anything new is asked right before the create (src/policy/letGo.ts).
 */
export function otherPayoutForBill(db: DB, t: { transfer_request_id: string; invoice_no: string; vendor?: string; negotiation?: unknown }, approvalSha256: string, o: { lookUp?: boolean } = {}): { invoice_no: string; status: string } | undefined {
  const mine = { no: t.invoice_no, party: { ...partyOf(db, t.invoice_no), ...(t.vendor ? { vendor: t.vendor } : {}) }, original: negotiationOf(t)?.original_invoice_no ?? negotiatedOriginal(db, t.invoice_no) };
  const originalOf = negotiatedOriginals(db);
  return (db.prepare("SELECT invoice_no, status, request_id FROM transfers WHERE request_id <> ? OR approval_sha256 <> ?").all(t.transfer_request_id, approvalSha256) as { invoice_no: string; status: string; request_id: string }[])
    // A closed row stands for nothing, unless the bank held a transfer under it all the same.
    .filter((r) => r.status !== "CANCELLED" || !o.lookUp && rowConflict(db, r.request_id))
    .find((r) => r.request_id === t.transfer_request_id || sameBill({ no: r.invoice_no, party: partyOf(db, r.invoice_no), original: originalOf(r.invoice_no) }, mine));
}

/** The payout of this bill under which the bank held a transfer that is not on record (src/payouts/rowConflict.ts), or undefined. */
export function conflictForBill(db: DB, invoiceNo: string, vendor: string, except?: string): string | undefined {
  // `except`: a payment asking for itself. Its own payout, or the one that replaced it, is the executor's to look up.
  const rows = db.prepare(`SELECT DISTINCT t.request_id, t.invoice_no FROM audit_log a JOIN transfers t ON t.request_id = json_extract(a.payload_json, '$.request_id')
    WHERE a.event IN ${CONFLICT_EVENTS} AND (@own IS NULL OR (t.request_id <> @own AND t.replaces_request_id IS NOT @own))`).all({ own: except ?? null }) as { request_id: string; invoice_no: string }[];
  const original = negotiatedOriginals(db);
  const mine = { no: invoiceNo, party: { ...partyOf(db, invoiceNo), ...(vendor ? { vendor } : {}) }, original: original(invoiceNo) };
  return rows.find((r) => sameBill({ no: r.invoice_no, party: partyOf(db, r.invoice_no), original: original(r.invoice_no) }, mine))?.request_id;
}

/**
 * An earlier payout of this invoice closed with no transfer id (refused at its first create, or closed by the CFO's
 * --close-unsent): before it is planned again, Airwallex is asked by that request_id (re-review, 2 November). A
 * transfer there means money may have left: no plan, an alarm. No answer: no plan either, until Airwallex answers.
 * Null: nothing stands in the way. A payment from the company's own bank asks it too (src/payouts/ownBank.ts).
 */
export async function closedPayoutRefusal(db: DB, rail: AirwallexRail, bill: PayoutBill, now: Date): Promise<string | null> {
  // This bill's, however its number is written, and any other under this very number.
  const mine = new Set(closedUnsent(db, bill).map((r) => r.request_id));
  const closed = (db.prepare("SELECT request_id, invoice_no FROM transfers WHERE status = 'CANCELLED' AND transfer_id IS NULL").all() as { request_id: string; invoice_no: string }[])
    .filter((r) => mine.has(r.request_id) || invoiceKey(r.invoice_no) === invoiceKey(bill.invoice_no));
  for (const c of closed) {
    let held: Awaited<ReturnType<AirwallexRail["findTransferByRequestIdStrict"]>>;
    try {
      // Strict: a list that ignored the filter is an error here, never "nothing" (else the invoice could be paid twice).
      held = await rail.findTransferByRequestIdStrict(c.request_id);
    } catch (e) {
      return `Airwallex could not be asked whether the closed payout ${c.request_id} of invoice ${c.invoice_no} exists after all (${(e as Error).message}); nothing is planned until it answers`;
    }
    if (held) {
      recordFoundAfterClose(db, c, held, now);
      return `Airwallex holds transfer ${held.id} (${held.currency} ${fromCents(held.amountCents)}, ${held.status}) under the payout ${c.request_id} that the ledger closed for invoice ${c.invoice_no}; it is not planned again. A person checks it now (npm run reconcile)`;
    }
  }
  return null;
}

export type InvoiceOutcome =
  | { kind: "proposed"; proposal: ProposalRow; terms: InvoicePaymentTerms }
  | { kind: "escalated"; reason: string; fraud?: FraudFinding };

/**
 * Plans the payment of an invoice and puts it up for approval. Any reason not to pay (unknown or changed
 * bank details, a floor that would break) becomes an escalation with no money moved.
 */
export async function proposeInvoicePayment(
  db: DB, rail: AirwallexRail, inv: Invoice, invoiceText: string, now = new Date(),
  quoteValidity: "MIN_1" | "MIN_15" = "MIN_15",
  document?: { total_line: string; currency: string; reason?: string; corrected?: CorrectedTerm[] },
  /** Shown the plan just before it is filed (src/payouts/planGate.ts); absent: the plan is filed as always. */
  gate?: PlanGate,
  /** The legal entity that pays (src/policy/entities.ts), when the company holds several; `rail` acts for its account. */
  payFrom?: string,
  /** The negotiated terms this invoice pays (src/negotiate), checked against it before any Airwallex call and signed. */
  negotiated?: NegotiatedPayment,
): Promise<InvoiceOutcome> {
  // 30 Nov: with the CFO's cancel window set (src/policy/cooldown.ts), the terms live that much longer and an FX quote is
  // asked for that long, so the approved payment can still run when its window ends. Off: as before.
  const windowPlan = planningFor(cooldownMinutes(db), INVOICE_PROPOSAL_TTL_MS);
  const refWrong = referenceProblem(inv.reference) ?? (negotiated ? negotiationProblem(inv, negotiated) : null);
  if (refWrong) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: refWrong }, now);
    return { kind: "escalated", reason: refWrong };
  }
  const check = checkInvoice(db, inv, invoiceText);
  if (!check.ok) {
    // Blocked before any Airwallex call: no balance read, no quote, no proposal.
    if (check.fraud?.suspicious) {
      audit(db, "treasury", "invoice.fraud_suspected", inv.invoice_no, {
        reason: check.reason, vendor: inv.vendor, amount: inv.amount, currency: inv.currency, iban_last4: inv.iban.replace(/\s+/g, "").slice(-4), bic: inv.bic,
        doc_sha256: sha256Hex(invoiceText), signals: check.fraud.signals.map((s) => ({ code: s.code, blocks: s.blocks, detail: s.detail })),
      }, now);
    } else {
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: check.reason }, now);
    }
    return { kind: "escalated", reason: check.reason, ...(check.fraud ? { fraud: check.fraud } : {}) };
  }
  // A second copy of an invoice (a reminder, a resend) is never paid twice: not after a payout, not while one waits.
  // A negotiation's agreed invoice is the bill as issued, paid for less (27 Nov, red team, runner finding 2): the guard
  // runs on the original's number too, so the bill is paid once, as issued or as agreed, and never negotiated twice.
  const who = { vendor: inv.vendor, accountSha256: ibanSha(inv.iban) };
  const dup = invoiceAlreadyHandled(db, inv.invoice_no, now, undefined, who) ?? (negotiated ? invoiceAlreadyHandled(db, negotiated.original_invoice_no, now, undefined, who) : null);
  if (dup) {
    const reason = `${dup}; a second copy is not paid again. Options: check with ${check.name} whether this is a reminder, or reject the open proposal first if this copy replaces it`;
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason }, now);
    return { kind: "escalated", reason };
  }
  // The rail (30 Nov, src/payouts/sepa.ts): the payee on file decides it. A SWIFT beneficiary stays SWIFT until a local
  // one is added for it through the payee-add flow (the CFO's passkey); a local beneficiary in EUR is paid by SEPA.
  // Before any call to Airwallex.
  const onFile = db.prepare("SELECT method FROM beneficiaries WHERE beneficiary_id = ?").get(check.beneficiaryId) as { method: string } | undefined;
  const route = invoiceRail(onFile?.method, inv.iban, inv.currency);
  if (!route.ok) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: route.reason }, now);
    return { kind: "escalated", reason: route.reason };
  }
  // Where payouts may go (P13-024): the account's countries (the IBAN's and the BIC's), the currency and the rail.
  const corridor = corridorRefusalFor(db, bankCountries(inv.iban, inv.bic), inv.currency, route.method);
  if (corridor) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: corridor }, now);
    return { kind: "escalated", reason: corridor };
  }
  // Which legal entity pays, and from which account (src/policy/entities.ts): named, open to this agent by the CFO's
  // signed policy, and funded from its own account, the one this rail acts for. Checked before any call to Airwallex; a
  // company without entities passes untouched and its terms carry neither field.
  const entity = planEntity(db, "treasury", payFrom, (rail as { payingAccount?: string | null }).payingAccount ?? null);
  if (!entity.ok) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: entity.reason, code: refusalCode(entity.reason) }, now);
    return { kind: "escalated", reason: entity.reason };
  }
  // The payout's request id (30 Nov): derived from the company's key, the bill and its attempt, never drawn at random,
  // so a ledger restored from a backup plans this payment under the same id and Airwallex refuses or adopts the repeat
  // (src/payouts/requestId.ts). Before any call to Airwallex.
  const rid = planRequestId(db, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null });
  if (!rid.ok) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: rid.reason }, now);
    return { kind: "escalated", reason: rid.reason };
  }
  // A file made for the company's own bank, or a transfer sent to Airwallex, that a restored ledger forgot (src/payouts/outside.ts), then a
  // payout this ledger closed that Airwallex may hold after all.
  const still = (await filedRefusal(outsideOf(rail), rid.requestId))?.words ?? (await sentRefusal(outsideOf(rail), rid.requestId))?.words ?? await closedPayoutRefusal(db, rail, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null }, now);
  if (still) {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: still }, now);
    return { kind: "escalated", reason: still };
  }
  db.prepare("INSERT OR IGNORE INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, storeAccount(db, ibanSha(inv.iban)), inv.bic, check.beneficiaryId, sha256Hex(invoiceText), sealColumn(db, "invoices.extracted_json", inv.invoice_no, JSON.stringify(inv)));

  // Purser as a platform (red team 6): the account it pays from is the company's own in the binding Purser Cloud signed,
  // named in the signed terms like a supplier payment's; the executor checks it again before anything moves.
  const pp = platformPlan(db, now);
  if (!pp.ok) {
    const reason = `${pp.reason}; nothing is planned`;
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason }, now);
    return { kind: "escalated", reason };
  }
  const b = await snapshot(db, rail, `plan:${inv.invoice_no}`);
  const s = treasuryState(db, b);
  // Max, 2 November: the fee reserve follows what Airwallex really charged, plus a buffer, never under the ceiling.
  // SEPA holds back its own measured fee (src/payouts/sepa.ts); SWIFT's reserve and its alarm are SWIFT's alone.
  const fees = measuredSwiftFeesCents(db);
  if (route.method === "SWIFT" && feeReserveOverCap(fees)) {
    const reason = `a SWIFT fee of EUR ${fromCents(Math.max(...fees))} is on record, far above the usual; a person checks it before the reserve for the next fee is set (it would be over EUR ${fromCents(SWIFT_FEE_RESERVE_CAP_CENTS)})`;
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason }, now);
    return { kind: "escalated", reason };
  }
  const feeReserve = invoiceFeeReserveCents(db, route.method, feeReserveCents(fees));
  // Purser's fee on this route as on a supplier payment's (screenshot pass, 9 November: a batch line of a supplier on
  // file had none): CFO policy within the cap, in EUR, to Purser's account in the binding. It counts toward what must
  // be free, or be bought, like the fee reserve.
  const platformFee = pp.feeBps > 0 ? platformFeeCents(check.amountCents, pp.feeBps) : 0;
  const plan = planInvoiceOnRail(check.amountCents + platformFee, s, feeReserve, route.method);
  if (plan.kind === "underfunded") {
    const reason = `EUR is already ${fromCents(-plan.freeEurCents)} below its floor plus commitments (available ${fromCents(s.eurAvailableCents)}, floor ${fromCents(s.eurFloorCents)}, committed ${fromCents(s.eurObligationsCents)}); options: restore the EUR reserve first, review the commitments, or pay later`;
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason }, now);
    return { kind: "escalated", reason };
  }
  let quote: Quote | null = null;
  let usdAfter = s.usdAvailableCents;
  const bill = billOf(db, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null }, who.accountSha256);
  if (plan.kind === "convert_shortfall") {
    // One conversion per bill (src/policy/conversions.ts): what an earlier payment of it converted, or may have, first.
    const converting = await convertRefusal(db, rail, bill, now);
    if (converting) {
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: converting }, now);
      return { kind: "escalated", reason: converting };
    }
    // The market's current rate first: context for judging the binding quote, which is what the CFO approves.
    // A rate or quote Airwallex refuses (unconfigured_client_fee on a newly activated account, forbidden before it is
    // ACTIVE, a lost answer: a quote moves nothing) is an escalation with nothing moved, not a crash (contract tests).
    let market: MarketRate;
    try {
      market = await rail.currentRate({ buyCurrency: "EUR", sellCurrency: "USD", buyAmountCents: plan.buyEurCents });
      quote = await rail.createQuote({ buyCurrency: "EUR", sellCurrency: "USD", buyAmountCents: plan.buyEurCents, validity: quoteValidity === "MIN_1" ? quoteValidity : windowPlan.quoteValidity ?? quoteValidity });
    } catch (e) {
      if (!(e instanceof AirwallexError) && !(e instanceof AirwallexAmbiguous)) throw e;
      const what = e instanceof AirwallexError ? `${e.status} ${e.code ?? "no code"}` : "no answer";
      const reason = `Airwallex refused the FX rate or quote (${what} on ${e.path}); nothing was converted or paid. Options: try again in a few minutes (a newly activated account answers unconfigured_client_fee at first), pay from EUR on the due date, or pay later`;
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason }, now);
      return { kind: "escalated", reason };
    }
    await checkpoint("quote:after");
    const markupBps = Math.round(((quote.sellAmountCents - market.sellAmountCents) / market.sellAmountCents) * 10_000);
    audit(db, "treasury", "fx.rate_checked", inv.invoice_no, {
      pair: "USD/EUR", buy: `EUR ${fromCents(plan.buyEurCents)}`, market_rate: market.rate, market_cost: `USD ${fromCents(market.sellAmountCents)}`,
      quote_id: quote.quoteId, quote_rate: quote.clientRate, quote_cost: `USD ${fromCents(quote.sellAmountCents)}`, markup_bps: markupBps, limit_bps: fxMarkupLimitBps(db),
    }, now);
    if (markupBps > fxMarkupLimitBps(db)) {
      const reason = `the locked quote costs USD ${fromCents(quote.sellAmountCents)}, ${(markupBps / 100).toFixed(2)}% above the market's current rate (USD ${fromCents(market.sellAmountCents)}); options: ask for a new quote later, pay in EUR on the due date, or approve the dearer quote as an exception`;
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason, quote_id: quote.quoteId }, now);
      return { kind: "escalated", reason };
    }
    const floor = checkQuoteAgainstFloor(quote.sellAmountCents, s);
    if (!floor.ok) {
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: floor.reason, quote_id: quote.quoteId }, now);
      return { kind: "escalated", reason: `${floor.reason}; options: pay on the due date, ask for a floor exception, or pay later` };
    }
    usdAfter = floor.usdAfterCents;
    db.prepare("INSERT OR IGNORE INTO fx_quotes (quote_id, pair, buy_amount, sell_amount, client_rate, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(quote.quoteId, "USD/EUR", fromCents(quote.buyAmountCents), fromCents(quote.sellAmountCents), quote.clientRate, quote.validFrom, quote.validTo);
  }

  // The gate (the Payer agent, src/ap/pay.ts with KIT11_AP_AGENTS=on) sees the plan on the very numbers that would be
  // signed. What is spoken for in EUR is what the plan already takes out (commitments, payouts under way), with
  // Purser's own fee on this payment.
  let origin: Origin | null | undefined;
  if (gate) {
    const answer = await gate({
      invoice_no: inv.invoice_no, vendor: inv.vendor, payee: check.name, account: `IBAN ending ${check.ibanLast4}`, amount: fromCents(check.amountCents), currency: "EUR", due_date: inv.due_date,
      method: route.method, clearing: route.clearing, fee_reserve: fromCents(feeReserve),
      balances: { ...(quote ? { USD: fromCents(s.usdAvailableCents) } : {}), EUR: fromCents(s.eurAvailableCents) },
      spoken_for: { EUR: fromCents(s.eurObligationsCents + (s.eurInFlightCents ?? 0) + platformFee) },
      floors: { ...(quote ? { USD: fromCents(s.usdFloorCents) } : {}), EUR: fromCents(s.eurFloorCents) },
      quote: quote && { quote_id: quote.quoteId, sell_currency: "USD", sell_amount: fromCents(quote.sellAmountCents), buy_currency: "EUR", buy_amount: fromCents(quote.buyAmountCents), client_rate: quote.clientRate, valid_to: quote.validTo },
    });
    if (!answer.go) {
      audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason: answer.reason, ...(quote ? { quote_id: quote.quoteId } : {}) }, now);
      return { kind: "escalated", reason: answer.reason };
    }
    origin = answer.origin;
  }

  // No number yet: createProposal takes the real one inside its write lock (assignId), and the terms stored, hashed
  // and returned carry it (re-review: a count taken here could be stale; a placeholder can never be filed).
  const id = PROPOSAL_ID_PENDING;
  const expires = proposalExpiry(now.getTime(), windowPlan.ttlMs, quote ? Date.parse(quote.validTo) : undefined, QUOTE_SAFETY_MS);
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const terms: InvoicePaymentTerms = {
    ...termsEnvelopeV3(db), kind: "invoice_payment", proposal_id: id, expires_at: iso(expires),
    invoice_no: inv.invoice_no, vendor: inv.vendor, amount: inv.amount, currency: "EUR", fee_max: fromCents(feeReserve),
    beneficiary_id: check.beneficiaryId, beneficiary_name: check.name, iban_last4: check.ibanLast4, bic: check.bic, method: route.method,
    // SEPA terms name their clearing; SWIFT terms carry no field more (their hash as before).
    ...(route.method === "LOCAL" ? { clearing: route.clearing ?? "SEPA" } : {}),
    reference: inv.reference, reason: document?.reason ?? "professional_business_services", transfer_request_id: rid.requestId, attempt: rid.attempt,
    // A conversion's request id stays one per plan (why: src/payouts/requestId.ts).
    conversion: quote && {
      request_id: randomUUID(), quote_id: quote.quoteId, client_rate: quote.clientRate, valid_to: quote.validTo,
      buy_currency: "EUR", buy_amount: fromCents(quote.buyAmountCents), sell_currency: "USD", sell_amount: fromCents(quote.sellAmountCents),
    },
    balances_before: { eur_available: fromCents(s.eurAvailableCents), usd_available: fromCents(s.usdAvailableCents) },
    floors: { eur_floor: fromCents(s.eurFloorCents), eur_obligations: fromCents(s.eurObligationsCents), usd_floor: fromCents(s.usdFloorCents) },
    after: { eur_free: fromCents(Math.max(0, plan.freeEurCents + (quote?.buyAmountCents ?? 0) - plan.needEurCents)), usd_available: fromCents(usdAfter) },
    evidence: [{ type: "invoice", ref: inv.invoice_no, sha256: sha256Hex(invoiceText) }, ...(negotiated ? [{ type: "negotiated_terms", ref: negotiated.original_invoice_no, sha256: negotiated.agreement_sha256 }] : [])],
    ...(negotiated ? { negotiation: { ...negotiated } } : {}),
    ...(pp.paying ? { paying_account: pp.paying } : {}),
    // The paying legal entity and its own funding account, signed with the rest (absent for a single-entity company).
    ...(entity.fields ?? {}),
    ...(platformFee > 0 ? { platform_fee: { amount: fromCents(platformFee), currency: "EUR", bps: String(pp.feeBps), to_account: pp.feeTo!, request_id: randomUUID() } } : {}),
    // The payables inbox only: the document's own total line, verbatim (sanitised, at most 120 characters), and the
    // currency as read from that line ("" when it names none, or one code does not know), so the CFO sees what the
    // supplier wrote beside the amount signed for (red team round 2). Kit 11's invoices pass none: their terms are unchanged.
    // The payables inbox: the supplier's own total line, and that this is test money (this build only talks to the
    // Airwallex sandbox, src/airwallex/client.ts), both in the signed terms so the phone shows them first (S6).
    ...(document ? { document_total_line: document.total_line.slice(0, 120), document_currency: document.currency, ...(document.corrected?.length ? { document_corrected: document.corrected } : {}), test_money: true, source: "payables_inbox" } : {}),
  };
  // The duplicate guard again, inside the transaction that files the proposal (Opus review, 2 November): a plan filed by
  // another run (the CFO's `npm run licence`, the agent's plan_invoice) while this one waited for Airwallex is seen here.
  let proposal: ProposalRow;
  try {
    const file = () => createProposal(db, { terms, createdBy: "treasury", evidence: terms.evidence, guard: (tx) => invoiceAlreadyHandled(tx, inv.invoice_no, now, undefined, { vendor: inv.vendor, accountSha256: ibanSha(inv.iban) }) ?? (quote ? unansweredRefusal(tx, bill) : null), assignId: true }, now);
    // The proposal records who started it (proposal.created): the gate's origin when it gave one.
    proposal = origin ? withOrigin(origin, file) : file();
  } catch (e) {
    if (!(e instanceof ProposalRefused)) throw e;
    const reason = e.byGuard ? `${e.reason}; a second copy is not paid again (another plan was filed while this one was being prepared)` : e.reason;
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason, ...(quote ? { quote_id: quote.quoteId } : {}) }, now);
    return { kind: "escalated", reason };
  }
  // The terms as filed: with their number, and a second person's requirement when createProposal added one (30 Nov).
  return { kind: "proposed", proposal, terms: JSON.parse(proposal.terms_json) as InvoicePaymentTerms };
}

/** The SWIFT fees Airwallex really charged, from the ledger (EUR only; a transfer without a recorded fee is skipped). */
export function measuredSwiftFeesCents(db: DB): number[] {
  // Only PAID transfers (review: a failed one's fee says less about the next), and a malformed row is skipped, not fatal.
  return (db.prepare("SELECT fee_actual FROM transfers WHERE method = 'SWIFT' AND status = 'PAID' AND fee_actual LIKE 'EUR %'").all() as { fee_actual: string }[])
    .flatMap((r) => { try { return [toCents(r.fee_actual.slice(4))]; } catch { return []; } });
}
