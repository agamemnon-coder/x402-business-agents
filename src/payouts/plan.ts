// Paying a supplier in the invoice's own currency (supplier_payment). Planned from the balances Airwallex holds: the
// invoice and the fee reserve for the method come out of that currency's free balance; if it is short, only the
// shortfall is bought from the funding currency the CFO policy names, on a locked quote checked against the market's
// rate and the funding currency's own floor. Nothing moves here: the plan becomes terms the CFO signs with Face ID, and
// src/executors/supplierPayment.ts carries them out. The Kit 11 invoice_payment path (src/agents/euroBill.ts) is not
// changed by this file.

import { storeAccount } from "../db/accountMark.js";
import { sealColumn } from "../db/sealedColumns.js";
import { ap2Hook } from "../ap2/hook.js";
import { batchReservedCents } from "./planContext.js";
import { randomUUID } from "node:crypto";
import type { AnyQuote, Balance, MarketRate, PayoutRail } from "../airwallex/port.js";
import { AirwallexAmbiguous, AirwallexError } from "../airwallex/client.js";
import { audit } from "../audit/log.js";
import { INVOICE_PROPOSAL_TTL_MS, QUOTE_SAFETY_MS } from "../config/policy.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { sha256Hex, type Terms } from "../lib/terms.js";
import { termsEnvelopeV3 } from "../policy/termsV3.js";
import { invoiceAlreadyHandled, negotiationProblem, PROPOSAL_ID_PENDING, type CorrectedTerm, type NegotiatedPayment } from "../agents/euroBill.js";
import { createProposal, ProposalRefused, type ProposalRow } from "../policy/approvals.js";
import { corridorRefusalOf, counterpartyAllowed, feeReserveDefaultCents, halt, policyValue } from "../policy/rules.js";
import { billOf, convertRefusal, unansweredRefusal } from "../policy/conversions.js";
import { heldPayoutCents, owedPlatformFeeCents } from "../policy/payoutLock.js";
import { proposalExpiry } from "../policy/treasury.js";
import { fxMarkupLimitBps, getSetting } from "../world/settings.js";
import { referenceProblem, routeLimitReason, type Method } from "./routes.js";
import { platformFeeCents, platformPlan } from "../airwallex/binding.js";
import { withOrigin, type Origin } from "../provenance/origin.js";
import type { PlanGate } from "./planGate.js";
import { cooldownMinutes, planningFor } from "../policy/cooldownRule.js";
import { planEntity, refusalCode } from "../policy/entities.js";
import { filedRefusal, outsideOf, sentRefusal } from "./outside.js";
import { closedButHeld, planRequestId } from "./requestId.js";
import { sepaFeeReserveCents } from "./sepa.js";

export interface SupplierPaymentTerms extends Terms {
  kind: "supplier_payment";
  invoice_no: string;
  vendor: string;
  amount: string;
  currency: string;
  method: Method;
  clearing: string | null;
  beneficiary_id: string;
  beneficiary_name: string;
  /** The supplier's account as the CFO sees it (masked). */
  account: string;
  /** What is held back for Airwallex's fee on this method, in the invoice currency. */
  fee_reserve: string;
  reference: string;
  reason: string;
  transfer_request_id: string;
  conversion: null | {
    request_id: string;
    quote_id: string;
    client_rate: string;
    valid_to: string;
    buy_currency: string;
    buy_amount: string;
    sell_currency: string;
    sell_amount: string;
  };
  balances_before: Record<string, string>;
  floors: Record<string, string>;
  evidence: { type: string; ref: string; sha256: string }[];
  // The payables inbox adds document_total_line and document_currency, and document_corrected where a person corrected
  // what was read (see proposeSupplierPayment's `document`).
}

/** Purser as a platform: what the terms add when it is on (absent otherwise, so terms without it hash as before). */
export interface PlatformFields {
  /** The company's own connected account the payout is made from (AIRWALLEX_PLATFORM=on). */
  paying_account?: { id: string; name: string };
  /** Purser's fee for this payout (AIRWALLEX_PLATFORM_FEE=on), shown before Face ID; taken only once the payout is paid. */
  platform_fee?: { amount: string; currency: string; bps: string; to_account: string; request_id: string } | null;
}

export type SupplierPaymentOutcome =
  | { kind: "proposed"; proposal: ProposalRow; terms: SupplierPaymentTerms }
  | { kind: "escalated"; reason: string };

/** The supplier's account on file for this payment: added through payee_add (a route recorded with it). */
export interface PayoutBeneficiaryRow { beneficiary_id: string; name: string; currency: string; method: string; details_json: string; status: string }
export interface PayoutDetails { country: string; method: Method; clearing: string | null; account: string; account_key_sha256: string }

export function payoutBeneficiary(db: DB, vendor: string): (PayoutBeneficiaryRow & { details: PayoutDetails }) | null {
  const r = db.prepare("SELECT beneficiary_id, name, currency, method, details_json, status FROM beneficiaries WHERE name = ? AND status = 'ACTIVE' AND details_json IS NOT NULL ORDER BY rowid DESC").get(vendor.trim()) as PayoutBeneficiaryRow | undefined;
  return r ? { ...r, details: JSON.parse(r.details_json) as PayoutDetails } : null;
}

/** The currency a shortfall is bought with (CFO policy `payout.funding_currency`; EUR for a Dutch company by default). */
export function fundingCurrency(db: DB): string {
  return policyValue(db, "payout.funding_currency") || "EUR";
}

/** The policy key of a currency's reserve floor: EUR and USD keep the Kit 11 keys; any other is `floor.<CUR>`. */
export function floorKey(currency: string): string {
  return currency === "EUR" ? "eur_floor" : currency === "USD" ? "usd_floor" : `floor.${currency}`;
}

/** A currency's reserve floor (CFO policy, src/policy/rules.ts), 0.00 until set. */
export function floorCents(db: DB, currency: string): number {
  if (currency === "EUR" || currency === "USD") return toCents(getSetting(db, floorKey(currency) as "eur_floor" | "usd_floor", "") || "0.00");
  return toCents(policyValue(db, floorKey(currency)) || "0.00");
}

/** EUR already committed to other bills (Kit 11's treasury setting); no other currency carries commitments yet. */
export function commitmentsCents(db: DB, currency: string): number {
  return currency === "EUR" ? toCents(getSetting(db, "eur_obligations", "0.00")) : 0;
}

/**
 * The fee reserve per method and currency (CFO policy `fee_reserve.<METHOD>.<CUR>`, src/policy/rules.ts). The defaults
 * are safety margins, not Airwallex's prices (it does not quote a payout fee in advance): SWIFT as the Kit 11 EUR
 * ceiling and an equivalent elsewhere, LOCAL none, except LOCAL EUR (SEPA), which holds back the EUR 2.69 the sandbox
 * charged on 10 November (./sepa.ts). To confirm against the sandbox's recorded fees before going live.
 */
export function feeReserveFor(db: DB, method: Method, currency: string): number {
  // LOCAL EUR is SEPA: what the sandbox charged (./sepa.ts), not rules.ts's 0.00, unless the CFO set the key.
  if (method === "LOCAL" && currency === "EUR") return sepaFeeReserveCents(db);
  return toCents(policyValue(db, `fee_reserve.${method}.${currency}`) || fromCents(feeReserveDefaultCents(method, currency)));
}

/**
 * Money in this currency spoken for but not yet out of its available balance: payouts written but not yet at Airwallex,
 * and what executing supplier payments hold (payout_reservations: a conversion on its way, a payout not yet written).
 * A payment's own row and holds are left out of its own checks (`exceptRequestId`, `exceptProposalId`).
 */
export function inFlightCents(db: DB, currency: string, exceptRequestId?: string, exceptProposalId?: string): number {
  const rows = db.prepare("SELECT amount, fee_estimate FROM transfers WHERE status = 'SUBMITTING' AND currency = ? AND request_id <> ?").all(currency, exceptRequestId ?? "") as { amount: string; fee_estimate: string }[];
  return rows.reduce((s, r) => s + toCents(r.amount) + toCents(r.fee_estimate), 0) + heldPayoutCents(db, currency, exceptProposalId) + owedPlatformFeeCents(db, currency, exceptProposalId);
}

/** What this currency can still pay: available, less its floor, commitments and money under way. */
export function freeCents(db: DB, balances: Record<string, Balance>, currency: string, exceptRequestId?: string, exceptProposalId?: string): number {
  // batchReservedCents: what earlier payments planned for the same batch will draw (0 outside a batch's planning).
  return (balances[currency]?.availableCents ?? 0) - floorCents(db, currency) - commitmentsCents(db, currency) - inFlightCents(db, currency, exceptRequestId, exceptProposalId) - batchReservedCents(currency);
}

/**
 * What this supplier account was paid, or has on its way, today (UTC) in this currency on this method: supplier payments
 * filed today that can still be approved, are approved, running or executed, or whose payout is still live.
 */
export function sameDayCents(db: DB, beneficiaryId: string, currency: string, method: string, now: Date): number {
  const day = now.toISOString().slice(0, 10);
  const rows = db.prepare("SELECT status, expires_at, terms_json FROM proposals WHERE kind = 'supplier_payment' AND substr(created_at, 1, 10) = ?").all(day) as { status: string; expires_at: string; terms_json: string }[];
  const live = db.prepare("SELECT 1 FROM transfers WHERE request_id = ? AND status <> 'CANCELLED'");
  return rows.reduce((sum, r) => {
    const t = JSON.parse(r.terms_json) as Partial<SupplierPaymentTerms>;
    if (t.beneficiary_id !== beneficiaryId || t.currency !== currency || t.method !== method || typeof t.amount !== "string") return sum;
    const counts = ["APPROVED", "EXECUTING", "EXECUTED"].includes(r.status) || (r.status === "PENDING_APPROVAL" && r.expires_at > now.toISOString()) || !!live.get(t.transfer_request_id ?? "");
    return counts ? sum + toCents(t.amount) : sum;
  }, 0);
}

export interface SupplierInvoice {
  /** The payment ledger's number (src/ap/ledgerKey.ts: the supplier's number with its name). */
  invoice_no: string;
  vendor: string;
  amount: string;
  currency: string;
  due_date: string;
  reference: string;
  reason?: string;
}

/** Plans the payment and files it for the CFO's Face ID; any reason not to pay is an escalation with nothing moved. */
export async function proposeSupplierPayment(
  db: DB, rail: PayoutRail, inv: SupplierInvoice, documentText: string, now = new Date(),
  document?: { total_line: string; currency: string; corrected?: CorrectedTerm[] },
  /** Shown the plan just before it is filed (src/payouts/planGate.ts); absent: the plan is filed as always. */
  gate?: PlanGate,
  /** The legal entity that pays (src/policy/entities.ts), when the company holds several; `rail` acts for its account. */
  payFrom?: string,
  /** The negotiated terms this invoice pays (src/negotiate), as for proposeInvoicePayment: checked, guarded on the bill as issued, and signed. */
  negotiated?: NegotiatedPayment,
): Promise<SupplierPaymentOutcome> {
  // 30 Nov: with the CFO's cancel window set (src/policy/cooldown.ts), the terms and their FX quote outlive the wait.
  const windowPlan = planningFor(cooldownMinutes(db), INVOICE_PROPOSAL_TTL_MS);
  const escalate = (reason: string, extra: Record<string, string> = {}): SupplierPaymentOutcome => {
    audit(db, "treasury", "invoice.escalated", inv.invoice_no, { reason, ...extra }, now);
    return { kind: "escalated", reason };
  };
  const refWrong = referenceProblem(inv.reference) ?? (negotiated ? negotiationProblem(inv, negotiated) : null);
  if (refWrong) return escalate(refWrong);
  const ben = payoutBeneficiary(db, inv.vendor);
  if (!ben) return escalate(`${inv.vendor} has no account on file to pay in ${inv.currency}; it is added through a verified new-supplier request first`);
  if (ben.currency !== inv.currency) return escalate(`${inv.vendor}'s account on file receives ${ben.currency}, but the invoice is in ${inv.currency}: a person checks which account to pay`);
  if (!counterpartyAllowed(db, ben.name)) return escalate(`${ben.name} is blocked by the CFO policy`);
  const corridor = corridorRefusalOf(db, { country: ben.details.country, currency: inv.currency, method: ben.details.method });
  if (corridor) return escalate(corridor);
  const h = halt(db);
  if (h) return escalate(h.by === "freeze" ? "the CFO pulled the emergency stop" : h.words);
  const who = { vendor: inv.vendor, accountSha256: ben.details.account_key_sha256 };
  // A negotiated invoice's bill as issued is the same bill (red team round 2, finding D): paid once, as issued or as agreed.
  const dup = invoiceAlreadyHandled(db, inv.invoice_no, now, undefined, who) ?? (negotiated ? invoiceAlreadyHandled(db, negotiated.original_invoice_no, now, undefined, who) : null);
  if (dup) return escalate(`${dup}; a second copy is not paid again`);

  const amount = toCents(inv.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return escalate(`the amount ${inv.amount} is not a payable amount`);
  const method = ben.details.method;
  // The route's own per-payout limit (Airwallex's payout guide), before anything is quoted or converted.
  const limit = routeLimitReason({ country: ben.details.country, currency: inv.currency, method, clearing: ben.details.clearing }, amount);
  if (limit) return escalate(`${limit}: Airwallex would refuse it, so nothing is converted or paid; a person agrees a split with ${inv.vendor} or pays it another way`);
  // The same limit over the day: one supplier's payments on this route today, paid or on their way, count together, so a
  // payment split in two never passes the limit unseen (red team round 3: TRY 249,999.99 and then TRY 2.00).
  const today = sameDayCents(db, ben.beneficiary_id, inv.currency, method, now);
  const daily = today > 0 ? routeLimitReason({ country: ben.details.country, currency: inv.currency, method, clearing: ben.details.clearing }, today + amount) : null;
  if (daily && /above the most/.test(daily)) {
    return escalate(`together with ${inv.currency} ${fromCents(today)} already paid or on its way to ${inv.vendor} today, ${daily}: a person decides whether it goes another day or another way; nothing is converted or paid`);
  }
  const reserve = feeReserveFor(db, method, inv.currency);
  // Which legal entity pays, and from which account (src/policy/entities.ts), before any call to Airwallex.
  const entity = planEntity(db, "treasury", payFrom, rail.payingAccount ?? null);
  if (!entity.ok) return escalate(entity.reason, { code: refusalCode(entity.reason) });
  // Purser as a platform: the paying account is the company's own connected account in the binding Purser Cloud signed
  // (never a local setting, red team 6), and Purser's fee is CFO policy within the cap, to Purser's account in that
  // binding. Both go in the signed terms; the fee counts toward what must be free, like Airwallex's fee reserve.
  const pp = platformPlan(db, now);
  if (!pp.ok) return escalate(`${pp.reason}; nothing is planned`);
  // The payout's request id (30 Nov): derived from the company's key, the bill and its attempt, never drawn at random,
  // so a ledger restored from a backup plans this payment under the same id and Airwallex refuses or adopts the repeat
  // (src/payouts/requestId.ts). Before any call to Airwallex.
  const rid = planRequestId(db, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null });
  if (!rid.ok) return escalate(rid.reason);
  // A file made for the company's own bank under this id that a restored ledger forgot (./outside.ts).
  const filed = await filedRefusal(outsideOf(rail), rid.requestId);
  if (filed) return escalate(filed.words);
  // And a transfer under it that went to Airwallex, which that ledger forgot too.
  const went = await sentRefusal(outsideOf(rail), rid.requestId);
  if (went) return escalate(went.words);
  // A payout of this bill that the ledger closed with no transfer, and that the bank may hold after all.
  let held: string | null;
  try { held = await closedButHeld(db, rail, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null }, now); } catch (e) {
    return escalate(`Airwallex could not be asked whether an earlier payout of this bill exists after all (${(e as Error).message}); nothing is planned until it answers`);
  }
  if (held) return escalate(held);
  const paying = pp.paying;
  const feeBps = pp.feeBps;
  const feeTo = pp.feeTo;
  const platformFee = feeBps > 0 ? platformFeeCents(amount, feeBps) : 0;
  db.prepare("INSERT OR IGNORE INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, storeAccount(db, ben.details.account_key_sha256), ben.beneficiary_id, sha256Hex(documentText), sealColumn(db, "invoices.extracted_json", inv.invoice_no, JSON.stringify(inv)));

  let balances: Record<string, Balance>;
  try {
    balances = await rail.balancesAll();
  } catch (e) {
    return escalate(`Airwallex's balances could not be read (${(e as Error).message}); nothing is planned without them`);
  }
  db.prepare("INSERT INTO balance_snapshots (taken_at, label, json) VALUES (?, ?, ?)").run(now.toISOString(), `plan:${inv.invoice_no}`, JSON.stringify(balances));
  const cur = inv.currency;
  const need = amount + reserve + platformFee;
  const free = freeCents(db, balances, cur);
  const funding = fundingCurrency(db);
  if (free < 0) return escalate(`${cur} is already ${fromCents(-free)} below its floor and payouts under way; restore the ${cur} reserve first, or pay later`);

  let quote: AnyQuote | null = null;
  const bill = billOf(db, { invoice_no: inv.invoice_no, vendor: inv.vendor, negotiation: negotiated ?? null }, who.accountSha256);
  if (free < need) {
    if (funding === cur) return escalate(`${cur} ${fromCents(need)} is needed (fee reserve included) and ${fromCents(free)} is free; the funding currency is ${cur} itself, so nothing can be converted. Add funds, change the funding currency (policy payout.funding_currency) with Face ID, or pay later`);
    // One conversion per bill (src/policy/conversions.ts): what an earlier payment of it converted, or may have, first.
    const converting = await convertRefusal(db, rail, bill, now);
    if (converting) return escalate(converting);
    const buy = need - free;
    let market: MarketRate;
    try {
      market = await rail.currentRateAny({ buyCurrency: cur, sellCurrency: funding, buyAmountCents: buy });
      quote = await rail.createQuoteAny({ buyCurrency: cur, sellCurrency: funding, buyAmountCents: buy, validity: windowPlan.quoteValidity ?? "MIN_15" });
    } catch (e) {
      if (!(e instanceof AirwallexError) && !(e instanceof AirwallexAmbiguous) && !(e as { code?: string }).code) throw e;
      return escalate(`Airwallex refused the ${funding} to ${cur} rate or quote (${(e as Error).message}); nothing was converted or paid`);
    }
    const markupBps = Math.round(((quote.sellAmountCents - market.sellAmountCents) / market.sellAmountCents) * 10_000);
    audit(db, "treasury", "fx.rate_checked", inv.invoice_no, {
      pair: `${funding}/${cur}`, buy: `${cur} ${fromCents(buy)}`, market_rate: market.rate, market_cost: `${funding} ${fromCents(market.sellAmountCents)}`,
      quote_id: quote.quoteId, quote_rate: quote.clientRate, quote_cost: `${funding} ${fromCents(quote.sellAmountCents)}`, markup_bps: markupBps, limit_bps: fxMarkupLimitBps(db),
    }, now);
    if (markupBps > fxMarkupLimitBps(db)) {
      return escalate(`the locked quote costs ${funding} ${fromCents(quote.sellAmountCents)}, ${(markupBps / 100).toFixed(2)}% above the market's current rate (${funding} ${fromCents(market.sellAmountCents)}); options: ask for a new quote later, or approve the dearer quote as an exception`, { quote_id: quote.quoteId });
    }
    const fundingFree = freeCents(db, balances, funding);
    if (fundingFree - quote.sellAmountCents < 0) {
      return escalate(`buying ${cur} ${fromCents(buy)} costs ${funding} ${fromCents(quote.sellAmountCents)}, and ${funding} has ${fromCents(Math.max(0, fundingFree))} free above its floor and commitments; options: add ${funding}, lower its floor (policy ${floorKey(funding)}) with Face ID, or pay later`, { quote_id: quote.quoteId });
    }
    db.prepare("INSERT OR IGNORE INTO fx_quotes (quote_id, pair, buy_amount, sell_amount, client_rate, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(quote.quoteId, `${funding}/${cur}`, fromCents(quote.buyAmountCents), fromCents(quote.sellAmountCents), quote.clientRate, quote.validFrom, quote.validTo);
  }

  const touched = [...new Set([cur, ...(quote ? [funding] : [])])];
  // The gate (the Payer agent, src/ap/pay.ts with KIT11_AP_AGENTS=on) sees the plan on the very numbers that would be
  // signed. What is spoken for is what freeCents already takes out (commitments, payouts under way, the batch), with
  // Purser's own fee on this payment in the invoice's currency.
  let origin: Origin | null | undefined;
  if (gate) {
    const spoken = (c: string) => (balances[c]?.availableCents ?? 0) - floorCents(db, c) - freeCents(db, balances, c) + (c === cur ? platformFee : 0);
    const answer = await gate({
      invoice_no: inv.invoice_no, vendor: inv.vendor, payee: ben.name, account: ben.details.account, amount: fromCents(amount), currency: cur, due_date: inv.due_date,
      method, clearing: ben.details.clearing, fee_reserve: fromCents(reserve),
      balances: Object.fromEntries(touched.map((c) => [c, fromCents(balances[c]?.availableCents ?? 0)])),
      spoken_for: Object.fromEntries(touched.map((c) => [c, fromCents(spoken(c))])),
      floors: Object.fromEntries(touched.map((c) => [c, fromCents(floorCents(db, c))])),
      quote: quote && { quote_id: quote.quoteId, sell_currency: quote.sellCurrency, sell_amount: fromCents(quote.sellAmountCents), buy_currency: quote.buyCurrency, buy_amount: fromCents(quote.buyAmountCents), client_rate: quote.clientRate, valid_to: quote.validTo },
    });
    if (!answer.go) return escalate(answer.reason, quote ? { quote_id: quote.quoteId } : {});
    origin = answer.origin;
  }

  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const expires = proposalExpiry(now.getTime(), windowPlan.ttlMs, quote ? Date.parse(quote.validTo) : undefined, QUOTE_SAFETY_MS);
  const terms: SupplierPaymentTerms = {
    ...termsEnvelopeV3(db), kind: "supplier_payment", proposal_id: PROPOSAL_ID_PENDING, expires_at: iso(expires),
    invoice_no: inv.invoice_no, vendor: inv.vendor, amount: fromCents(amount), currency: cur, method, clearing: ben.details.clearing,
    beneficiary_id: ben.beneficiary_id, beneficiary_name: ben.name, account: ben.details.account, fee_reserve: fromCents(reserve),
    reference: inv.reference, reason: inv.reason ?? "goods_purchased", transfer_request_id: rid.requestId, attempt: rid.attempt,
    // A conversion's request id stays one per plan (why: src/payouts/requestId.ts).
    conversion: quote && {
      request_id: randomUUID(), quote_id: quote.quoteId, client_rate: quote.clientRate, valid_to: quote.validTo,
      buy_currency: quote.buyCurrency, buy_amount: fromCents(quote.buyAmountCents), sell_currency: quote.sellCurrency, sell_amount: fromCents(quote.sellAmountCents),
    },
    balances_before: Object.fromEntries(touched.map((c) => [c, fromCents(balances[c]?.availableCents ?? 0)])),
    floors: Object.fromEntries(touched.map((c) => [c, fromCents(floorCents(db, c))])),
    evidence: [{ type: "invoice", ref: inv.invoice_no, sha256: sha256Hex(documentText) }, ...(negotiated ? [{ type: "negotiated_terms", ref: negotiated.original_invoice_no, sha256: negotiated.agreement_sha256 }] : [])],
    ...(negotiated ? { negotiation: { ...negotiated } } : {}),
    ...(paying ? { paying_account: paying } : {}),
    // The paying legal entity and its own funding account, signed with the rest (absent for a single-entity company).
    ...(entity.fields ?? {}),
    ...(platformFee > 0 ? { platform_fee: { amount: fromCents(platformFee), currency: cur, bps: String(feeBps), to_account: feeTo!, request_id: randomUUID() } } : { platform_fee: null }),
    // The payables inbox: the supplier's own total line, and that this is test money (this build only talks to the
    // Airwallex sandbox, src/airwallex/client.ts), both in the signed terms so the phone shows them first (S6).
    ...(document ? { document_total_line: document.total_line.slice(0, 120), document_currency: document.currency, ...(document.corrected?.length ? { document_corrected: document.corrected } : {}), test_money: true, source: "payables_inbox" } : {}),
  };
  let proposal: ProposalRow;
  try {
    const file = () => createProposal(db, { terms, createdBy: "treasury", evidence: terms.evidence, guard: (tx) => invoiceAlreadyHandled(tx, inv.invoice_no, now, undefined, who) ?? (negotiated ? invoiceAlreadyHandled(tx, negotiated.original_invoice_no, now, undefined, who) : null) ?? (quote ? unansweredRefusal(tx, bill) : null), assignId: true }, now);
    // The proposal records who started it (proposal.created): the gate's origin when it gave one.
    proposal = origin ? withOrigin(origin, file) : file();
  } catch (e) {
    if (!(e instanceof ProposalRefused)) throw e;
    return escalate(e.byGuard ? `${e.reason}; a second copy is not paid again (another plan was filed while this one was being prepared)` : e.reason);
  }
  // AP2 (docs/security/agent-attestation.md): the payment's mandate chain, when the runner holds the proposing agent's
  // key and the company's issuer key (src/ap2/ledger.ts). Never stops the filing: a missing chain is refused at
  // execution only where the company requires one (approval.mandate_chain).
  try { ap2Hook.filed?.(db as never, proposal.proposal_id, origin && origin.actor === "agent" ? { agent: origin.agent, model: origin.model } : null, now); } catch { /* recorded by the hook */ }
  // The terms as filed: with their number, and a second person's requirement when createProposal added one (30 Nov).
  return { kind: "proposed", proposal, terms: JSON.parse(proposal.terms_json) as SupplierPaymentTerms };
}
