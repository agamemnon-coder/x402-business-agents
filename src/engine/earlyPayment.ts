// A supplier's early-payment offer, worked out by code ("2% off if paid by Friday"; 24 Dec 2026, cloud/src/a2a/offers.ts). The
// supplier names a percentage and a day; everything else is read from the invoice on the company's record: the amounts,
// the tax, the supplier and its bank account. So an offer cannot name an amount, another payee or another account.
//
// A plan changes nothing. Accepted by a person, the engine files the agreed invoice it describes (src/engine/host.ts
// earlyPaymentAgreed) through the inbox and its checks, as a negotiation's agreed invoice is, and the CFO signs its payment
// as any other: the terms signed name this agreement by its hash (src/ap/pay.ts negotiatedFacts).
import type { ApInvoiceRow } from "../ap/store.js";
import type { CashView } from "../ap/cashCheck.js";
import { vatRegime } from "../ap/coderCore.js";
import { NEAR_TWIN_CENTS, NEAR_TWIN_PERCENT } from "../config/checkNumbers.js";
import { ibanValid } from "../lib/iban.js";
import { offerSha256, type Offer } from "../negotiate/offers.js";
import { agreedInvoiceNo, agreementOf, agreementSha256, canonicalAgreement, cents, money, savingOf, type Scene } from "../negotiate/rails.js";
import type { SandboxInvoice } from "../sandbox/generator.js";

export interface EarlyOffer { offer_id: string; percent_bps: number; pay_by: string }
/** What a person reads before deciding: the invoice's amount, the lower one, the saving, and whether the cash is there. */
export interface EarlyView {
  invoice_id: string; invoice_no: string; vendor: string; currency: "EUR"; original: string; amount: string; saving: string; due_date: string; pay_by: string; days_early: number; yearly_pct: string | null;
  /** The euro position with this payment made: enough when what is left is not below the company's floor. */
  cash: Pick<CashView, "available" | "need" | "after" | "floor"> & { enough: boolean };
  /** Null when it may be accepted now, or why not. */
  not_now: string | null;
}
export interface EarlyPlan { original: string; amount: string; saving: string; days_early: number; yearly_pct: string | null; agreed_no: string; agreement: string; agreement_sha256: string; offer_sha256: string; doc: SandboxInvoice }

const MONEY = /^\d{1,9}\.\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The whole VAT percentage these amounts carry, or null when they carry none that fits to the cent (two rates, say). */
export function oneRate(net: number, tax: number): number | null {
  for (let p = 0; p <= 30; p++) if (Math.round((net * p) / 100) === tax) return p;
  return null;
}

/** The agreed invoice of this offer on this invoice, whose document reads `text`, or why there is none. The same offer always gives the same plan. */
export function earlyPlan(o: ApInvoiceRow, x: EarlyOffer, today: string, text: string): { ok: true; plan: EarlyPlan } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const r = o.reading;
  if (o.currency !== "EUR") return no("an early-payment offer is taken on an invoice in euros only");
  if (o.doc_kind === "credit_note" || !o.vendor || !o.invoice_no || !ibanValid(r.iban)) return no("this invoice is not one that can be agreed for less: its supplier, number or account does not read");
  if (![o.total, o.subtotal, o.tax].every((m) => MONEY.test(m)) || cents(o.subtotal) + cents(o.tax) !== cents(o.total)) return no("this invoice's amounts do not add up, so nothing can be worked out from them");
  if (!Number.isInteger(x.percent_bps) || x.percent_bps < 1 || x.percent_bps > 5_000 || !DAY.test(x.pay_by) || !DAY.test(o.issue_date) || !DAY.test(o.due_date)) return no("the offer does not read");
  if (x.pay_by < today) return no(`the offer was for payment by ${x.pay_by}, which has passed`);
  if (x.pay_by >= o.due_date || x.pay_by < o.issue_date) return no("the offer's day is not before the invoice's due date");
  const rate = oneRate(cents(o.subtotal), cents(o.tax));
  if (rate === null) return no("this invoice has more than one VAT rate: ask the supplier for a new invoice at the lower amount");
  // Without VAT, what the original says about it goes along: a reverse charge stays one, and none is made up.
  if (rate === 0 && !text.trim()) return no("this invoice has no VAT and no text that says why: ask the supplier for a new invoice at the lower amount");
  const reversed = rate === 0 && vatRegime({ supplierVatId: r.vat_id, supplierCountry: "", companyCountry: "", tax: o.tax, text }).states_reverse_charge;
  // The discount is on the net, and the tax follows it: rounded against the discount, never over the percentage offered.
  const net = cents(o.subtotal) - Math.floor((cents(o.subtotal) * x.percent_bps) / 10_000), total = net + Math.round((net * rate) / 100);
  if (!(total > 0 && total < cents(o.total))) return no("the offer saves less than a cent");
  // So near the bill as issued, the checks hold the agreed invoice as a possible copy of it (src/ap/checkerCore.ts).
  const less = cents(o.total) - total;
  if (less <= NEAR_TWIN_CENTS && less * 100 <= cents(o.total) * NEAR_TWIN_PERCENT) return no("the saving is too small to tell the agreed invoice from a copy of this one: pay it as issued");

  const scene: Scene = { supplier: { name: o.vendor, iban: r.iban, bic: r.bic }, invoice_no: o.invoice_no, currency: "EUR", amount_cents: cents(o.total), issue_date: o.issue_date, due_date: o.due_date };
  const amount = money(total), saving = money(cents(o.total) - total), pct = (x.percent_bps / 100).toFixed(2);
  // The offer in the negotiation's own form (src/negotiate/offers.ts), the offer's id inside: the agreement, and so the
  // terms the CFO signs, name this one offer. The words are the offer's facts; the supplier's agent sends none.
  const offer: Offer = {
    schema: "purser.offer/v1", negotiation: x.offer_id, n: "1", from: "supplier", invoice_no: o.invoice_no, currency: "EUR", invoice_amount: o.total, amount, discount: saving, pay_by: x.pay_by,
    payee: "account on file", accept: false, message_sha256: "", prev: null,
  };
  const offer_sha256 = offerSha256(offer);
  const agreement = agreementOf(scene, { amount, pay_by: x.pay_by }, today, { outside: true, transcript_sha256: offer_sha256 }), sha = agreementSha256(agreement), s = savingOf(agreement);
  const agreed_no = agreedInvoiceNo(scene, sha);
  const doc: SandboxInvoice = {
    key: `early-${x.offer_id}`, scenario: "submitted", fraud: false,
    supplier: { name: o.vendor, street: "Address as on the invoice this replaces", city: "", country: r.iban.slice(0, 2), vatId: r.vat_id || "not given", iban: r.iban, bic: r.bic || "not given", lang: "en" },
    doc: "invoice", invoiceNo: agreed_no, issueDate: o.issue_date, dueDate: x.pay_by, currency: "EUR",
    lines: [{ description: `As invoiced, less ${pct}% for early payment`, qty: 1, unitCents: net }], vat: { case: reversed ? "reverse_charge" : "standard", pct: rate }, printedTotalCents: null, note: null, email: null,
    expect: { held: false, why: "an invoice that passed the checks, for less, to the same account: the checks decide, as for any invoice" },
  };
  return { ok: true, plan: { original: o.total, amount, saving, days_early: s.days_early, yearly_pct: s.yearly_pct, agreed_no, agreement: canonicalAgreement(agreement), agreement_sha256: sha, offer_sha256, doc } };
}
