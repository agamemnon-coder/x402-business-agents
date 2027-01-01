// What becomes of a card charge after its authorisation, as Airwallex tells it (docs read 25 December 2026:
// issuing/transactions/transaction-lifecycle, …/transaction-events-and-categories, api/issuing/card_transaction_events,
// api/issuing/transaction_disputes). One card transaction has several events: the authorisation, a clearing (whole or
// PARTIAL_CLEARING), a reversal of what was not taken. Money back is always a card transaction of its own: a refund
// (MERCHANT_CREDIT), a chargeback (DISPUTE_CREDIT), a clearing reversed. The answers are outside data: parsed here with
// zod, and an event Purser has no meaning for is `unknown`, which books nothing and is shown to a person.

import { z } from "zod";
import { useCardReader } from "./cardReader.js";

export type CardMoneyKind = "authorised" | "raised" | "part_settled" | "settled" | "released" | "refund" | "chargeback" | "payment_reversed" | "credit_taken_back" | "unknown";

export interface CardEvent {
  eventId: string;
  /** Airwallex's card transaction id. */
  transactionId: string;
  lifecycleId: string | null;
  cardId: string;
  /** Null: it moves and frees no money (declined, a check of the card, a credit announced but not paid). */
  kind: CardMoneyKind | null;
  amountCents: number;
  currency: string;
  merchant: string;
  mcc: string | null;
  occurredAt: string;
}

const DISPUTE_STATUS = ["DRAFT", "EXPIRED", "SUBMITTED", "REJECTED", "CANCELED", "IN_PROGRESS", "WON", "LOST"] as const;
export interface CardDispute {
  id: string;
  /** The card transaction event it is about. */
  eventId: string;
  status: (typeof DISPUTE_STATUS)[number];
  detailedStatus: string | null;
  reason: string;
  amountCents: number;
}

// Exactly cents: 19.004 is refused, never rounded. The sign is the card's side of it and says nothing the kind does not.
const cents = z.union([z.number().finite(), z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/).transform(Number)])
  .refine((n) => Math.abs(n) < 1e12 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "not an exact amount in cents")
  .transform((n) => Math.round(Math.abs(n) * 100));
const id = z.string().min(1).max(128);
const when = z.string().max(40, { abort: true }).refine((s) => !Number.isNaN(Date.parse(s)), "not a date").transform((s) => new Date(s).toISOString());

const Event = z.object({
  id, card_transaction_id: id, lifecycle_id: id.nullish(), card_id: id.nullish(),
  type: z.string().max(60), subtype: z.string().max(60).nullish(), transaction_category: z.string().max(60).nullish(), process_result: z.string().max(40).nullish(),
  transaction_amount: cents, transaction_currency: z.string().regex(/^[A-Z]{3}$/),
  merchant: z.object({ name: z.string().max(300).nullish(), category_code: z.string().max(8).nullish() }).nullish(),
  transacted_at: when.nullish(), created_at: when,
});
const Page = z.object({ items: z.array(Event).max(1000), page_after: z.string().max(500).nullish() });

const CREDIT = new Set(["MERCHANT_CREDIT", "ORIGINAL_CREDIT", "DISPUTE_CREDIT"]);
const PAYMENT = new Set(["PURCHASE", "CASH_DISBURSEMENT", "ACCOUNT_FUNDING", "QUASI_CASH", "BILL_PAYMENT"]);

/** What one event does to the card's money, by Airwallex's own table of types, subtypes and categories. */
export function cardMoneyKind(e: { type: string; subtype?: string | null | undefined; category?: string | null | undefined; result?: string | null | undefined }): CardMoneyKind | null {
  if (e.result === "DECLINED") return null;
  if (e.result && e.result !== "APPROVED") return "unknown";
  const sub = e.subtype ?? e.type, cat = e.category ?? "PURCHASE";
  if (sub === "VERIFICATION" || cat === "ELIGIBILITY_INQUIRY") return null;
  if (CREDIT.has(cat)) {
    if (e.type !== "CLEARING") return e.type === "AUTHORIZATION" || e.type === "REVERSAL_AUTH" ? null : "unknown";
    // Airwallex documents no reversal of a chargeback's credit: one that comes is for a person.
    if (sub === "CLEARING_REVERSAL") return cat === "DISPUTE_CREDIT" ? "unknown" : "credit_taken_back";
    return sub === "CLEARING" ? (cat === "DISPUTE_CREDIT" ? "chargeback" : "refund") : "unknown";
  }
  if (!PAYMENT.has(cat)) return "unknown";
  if (e.type === "AUTHORIZATION") return sub === "AUTHORIZATION" ? "authorised" : sub === "INCREMENTAL_AUTHORIZATION" ? "raised" : "unknown";
  if (e.type === "CLEARING") return sub === "CLEARING" ? "settled" : sub === "PARTIAL_CLEARING" ? "part_settled" : sub === "CLEARING_REVERSAL" ? "payment_reversed" : "unknown";
  if (e.type === "REVERSAL_AUTH") return ["REVERSAL_AUTH", "REVERSAL", "PARTIAL_REVERSAL", "EXPIRED_AUTHORIZATION"].includes(sub) ? "released" : "unknown";
  return "unknown";
}

/** One page of a card's events; an answer about another card, or one that does not parse, is refused whole. */
export function parseCardEvents(raw: unknown, cardId: string): { events: CardEvent[]; next: string | null } {
  const p = Page.safeParse(raw);
  if (!p.success) throw new Error(`Airwallex's card transaction events do not read: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}`);
  const events = p.data.items.map((e): CardEvent => {
    if (e.card_id && e.card_id !== cardId) throw new Error("Airwallex answered with events of another card; nothing is taken from it");
    return {
      eventId: e.id, transactionId: e.card_transaction_id, lifecycleId: e.lifecycle_id ?? null, cardId,
      kind: cardMoneyKind({ type: e.type, subtype: e.subtype, category: e.transaction_category, result: e.process_result }),
      amountCents: e.transaction_amount, currency: e.transaction_currency,
      merchant: (e.merchant?.name ?? "").replace(/_+$/, "").trim().slice(0, 120), mcc: e.merchant?.category_code ?? null, occurredAt: e.transacted_at ?? e.created_at,
    };
  });
  return { events, next: p.data.page_after || null };
}

const Dispute = z.object({ id, card_transaction_event_id: id, status: z.enum(DISPUTE_STATUS), detailed_status: z.string().max(60).nullish(), reason: z.string().max(80), amount: cents });

export function parseCardDispute(raw: unknown, disputeId: string): CardDispute {
  const p = Dispute.safeParse(raw);
  if (!p.success) throw new Error(`Airwallex's dispute does not read: ${p.error.issues[0]?.path.join(".")} ${p.error.issues[0]?.message}`);
  if (p.data.id !== disputeId) throw new Error("Airwallex answered with another dispute; nothing is taken from it");
  return { id: p.data.id, eventId: p.data.card_transaction_event_id, status: p.data.status, detailedStatus: p.data.detailed_status ?? null, reason: p.data.reason, amountCents: p.data.amount };
}

useCardReader({
  async events(api, cardId) {
    const out: CardEvent[] = [];
    let page: string | undefined;
    for (let n = 0; n < 50; n++) {
      const r = parseCardEvents(await api.call("GET", "/issuing/card_transaction_events", undefined, { card_id: cardId, page_size: "100", ...(page ? { page } : {}) }), cardId);
      out.push(...r.events);
      if (!r.next || !r.events.length) return out;
      page = r.next;
    }
    // Half a list would settle a charge on half its events.
    throw new Error("Airwallex lists more card transaction events than Purser reads at once; nothing is taken from it");
  },
  async dispute(api, disputeId) {
    return parseCardDispute(await api.call("GET", `/issuing/transaction_disputes/${encodeURIComponent(disputeId)}`), disputeId);
  },
});
