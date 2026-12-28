// One limit over every way of paying together (P19-003; docs/cfo-policy.md, "All ways of paying together"): bank payouts at
// Airwallex, the agents' cards and what they pull on Alta count against one amount in any 24 hours, limits.all_rails_day.
// Off until the CFO sets it. Each rail keeps its own limits; this is the one that holds when each stays within its own.
//
// What counts, now and in the last 24 hours, whatever its state, unless it is known not to have left:
//   payouts   every payout row not FAILED or CANCELLED (one with no answer too, however old), and a payment that is
//             executing and has no row yet. A file for the company's own bank is none: Purser sends nothing there;
//   Alta      every pull still held, every one made, and one let through without a hold;
//   cards     every hold still held, every charge approved, and every charge Purser said yes to that is not listed yet.
//   Between two of these a payment can stand in both for a moment: then it counts twice, never not at all.
// One currency: euros. A dollar, on a bank account or on chain, counts as a whole euro. Any other currency has no known
// value here, so it is more than any limit: such a payment is refused while the limit is set, and one of the last day
// fills it. Asked inside the same write as the hold or the row it lets through, so two at once never both fit in what is
// left for one (formal/PurserBudget.tla, Pot "all"). Lowering or setting it holds at once; the CFO's passkey raises it.
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { ALL_RAILS_KEY } from "./allRailsRule.js";
import { plainCents } from "./withinLimit.js";

export const ALL_RAILS_SPAN_MS = 24 * 3_600_000;
/** Counted as euros, one for one. */
const KNOWN: ReadonlySet<string> = new Set(["EUR", "USD", "USDC", "USDZ"]);
const PAYOUT_KINDS = "('invoice_payment', 'supplier_payment')";

const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
/** The limit in cents, or null: none is set. A value that cannot be read is no money at all, never no limit. */
export function allRailsLimit(db: DB): number | null {
  const v = (db.prepare("SELECT value FROM settings WHERE key = ?").get(ALL_RAILS_KEY) as { value: string } | undefined)?.value;
  return v === undefined || v === "" ? null : plainCents(v) ?? 0;
}

/** A payment about to be let through, and by which names it may stand in the count already. */
export interface Spending { rail: "bank" | "metal" | "card"; amount: unknown; currency: unknown; proposalId?: string; requestId?: string; ref?: string; card?: { agent: string; cents: number; transactionId: string } }

export interface AllRails { bank: number; metal: number; card: number; /** Something in a currency with no known value here. */ unknown: string | null }

/** What left, or may have left, over every rail in the last 24 hours; `self` aside. */
export function allRailsSpent(db: DB, now: Date, self: Partial<Spending> = {}): AllRails {
  const since = new Date(now.getTime() - ALL_RAILS_SPAN_MS).toISOString(), out: AllRails = { bank: 0, metal: 0, card: 0, unknown: null };
  const money = (amount: unknown, currency: unknown): number => {
    const cents = typeof amount === "string" ? plainCents(amount) : null;
    if (cents === null || !KNOWN.has(String(currency))) { out.unknown ??= String(currency).slice(0, 8); return 0; }
    return cents;
  };
  for (const r of db.prepare("SELECT request_id, amount, currency FROM transfers WHERE status NOT IN ('FAILED', 'CANCELLED') AND method <> 'BANK_FILE' AND (status <> 'PAID' OR updated_at > ?) AND request_id <> ?").all(since, self.requestId ?? "") as { amount: string; currency: string }[]) out.bank += money(r.amount, r.currency);
  for (const p of db.prepare(`SELECT terms_json FROM proposals WHERE status = 'EXECUTING' AND kind IN ${PAYOUT_KINDS} AND proposal_id <> ?`).all(self.proposalId ?? "") as { terms_json: string }[]) {
    const t = JSON.parse(p.terms_json) as { amount?: unknown; currency?: unknown; transfer_request_id?: unknown };
    if (!db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(String(t.transfer_request_id))) out.bank += money(t.amount, t.currency ?? "EUR");
  }
  const sum = (sql: string, ...v: unknown[]) => (db.prepare(sql).get(...v) as { c: number }).c;
  if (has(db, "holds")) {
    out.metal += sum("SELECT COALESCE(SUM(cents), 0) AS c FROM holds WHERE rail = 'metal' AND (status = 'HELD' OR (status = 'SETTLED' AND updated_at > ?)) AND ref <> ?", since, self.ref ?? "");
    // The hold of the very charge that is asked about: the same agent and amount, once.
    const own = self.card ? sum("SELECT COALESCE(MAX(cents), 0) AS c FROM holds WHERE rail = 'card' AND status = 'HELD' AND agent = ? AND cents = ?", self.card.agent, self.card.cents) : 0;
    out.card += sum("SELECT COALESCE(SUM(cents), 0) AS c FROM holds WHERE rail = 'card' AND status = 'HELD' AND ref <> ?", self.ref ?? "") - own;
  }
  // A pull let through without a hold of its own.
  if (has(db, "velocity_events")) out.metal += sum("SELECT COALESCE(SUM(v.cents), 0) AS c FROM velocity_events v WHERE v.rail = 'metal' AND v.approved = 1 AND v.at > ? AND COALESCE(v.payment_id, '') <> ? AND NOT EXISTS (SELECT 1 FROM holds h WHERE h.ref = v.payment_id)", since, self.ref ?? "");
  if (has(db, "card_transactions")) {
    for (const r of db.prepare("SELECT amount_cents, currency FROM card_transactions WHERE approved = 1 AND occurred_at > ? AND COALESCE(money_state, '') <> 'RELEASED' AND transaction_id <> ?").all(since, self.card?.transactionId ?? "") as { amount_cents: number; currency: string }[]) out.card += money(fromCents(r.amount_cents), r.currency);
    for (const r of db.prepare(`SELECT DISTINCT subject, json_extract(payload_json, '$.amount') AS amount, json_extract(payload_json, '$.currency') AS currency FROM audit_log a WHERE event = 'card.remote_auth' AND ts > ? AND json_extract(payload_json, '$.decision') = 'APPROVED'
      AND subject <> ? AND NOT EXISTS (SELECT 1 FROM card_transactions c WHERE c.transaction_id = a.subject)`).all(since, self.card?.transactionId ?? "") as { amount: string; currency: string }[]) out.card += money(r.amount, r.currency);
  }
  return out;
}

/** Why this payment would take all rails together over the CFO's limit, in words; null when it does not, or when none is set. */
export function allRailsRefusal(db: DB, s: Spending, now: Date): string | null {
  const limit = allRailsLimit(db);
  if (limit === null) return null;
  const cents = typeof s.amount === "string" ? plainCents(s.amount) : null, cur = String(s.currency ?? "");
  if (cents === null || !KNOWN.has(cur)) return `all_rails_day: what ${cur.slice(0, 8) || "this"} is worth is not known here, so it counts as more than the EUR ${fromCents(limit)} that may leave in 24 hours over every way of paying together; the CFO raises or takes off that limit with the passkey`;
  const was = allRailsSpent(db, now, s);
  if (was.unknown !== null) return `all_rails_day: a payment in ${was.unknown} left in the last 24 hours and its value is not known here, so the limit over every way of paying together is full`;
  const total = was.bank + was.metal + was.card + cents;
  if (total <= limit) return null;
  return `all_rails_day: with this EUR ${fromCents(total)} would leave in 24 hours over every way of paying together (bank ${fromCents(was.bank)}, cards ${fromCents(was.card)}, Alta ${fromCents(was.metal)}), above the company's EUR ${fromCents(limit)}`;
}

/** The same of a payment's terms, for the executors and the execution guard; null for terms that are no bank payout. */
export function allRailsTermsRefusal(db: DB, terms: unknown, now: Date): string | null {
  const t = terms as { kind?: unknown; amount?: unknown; currency?: unknown; proposal_id?: unknown; transfer_request_id?: unknown };
  if (t.kind !== "invoice_payment" && t.kind !== "supplier_payment") return null;
  return allRailsRefusal(db, { rail: "bank", amount: t.amount, currency: t.currency ?? "EUR", proposalId: String(t.proposal_id ?? ""), requestId: String(t.transfer_request_id ?? "") }, now);
}
