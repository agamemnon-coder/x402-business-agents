// E1, four eyes: which proposals need the Face ID of two different people. Set by the CFO policy
// (approval.four_eyes_eur); off until the CFO sets it. Above the threshold: an invoice payment, a supplier payment (in
// euros: supplierPaymentEur), an FX conversion (in euros: fxConversionEur), and an outside
// agent's card whose monthly limit is above it (a conversion with the others to its currency one person approved within
// the split window: fxPartsEurCents); at any amount, a supplier's new bank details and a change of the
// agents' on-chain mandates (Kit 11's rebalance within the 20.00 total). Since 30 Nov also, threshold or not, an
// invoice or supplier payment far above what its payee is usually paid (src/policy/usualAmount.ts); since 2 Dec the same
// for a bank file payment and a payment held by the MCP approval firewall, which also meets the threshold by its amount,
// and a payee change held by the firewall as a payee_change. Since 24 Dec a payment is weighed with the earlier payments
// to the same payee that one person approved within the split window (payeeTotals): one bill cut into parts is one bill.

import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import type { ProposalRow } from "./approvals.js";
import { legalName } from "./fraudCore.js";
import { payeeAccountsOf, payeeNamesOf } from "./payeeNames.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { sodChanges } from "./policySod.js";
import { policyValue } from "./rules.js";
import { checkWindows } from "../world/settings.js";
import { SPLIT_DAYS } from "../config/checkNumbers.js";
import { twoPeopleReason } from "./usualAmount.js";

export const FOUR_EYES_KEY = "approval.four_eyes_eur";

/**
 * A supplier payment in euros, for the threshold (red team round 3: four eyes never applied to supplier payments): what
 * it takes out, its amount and Purser's fee (red team 6: a fee doubled the outflow under the threshold), when it is in
 * EUR; when EUR buys part of it, that outflow at the locked quote's rate (sell / buy), and never less than the EUR the
 * quote sells; null when nothing in the terms states a euro value (another currency, paid from its own balance), which
 * counts as over.
 */
export function supplierPaymentEur(termsJson: string): string | null {
  const c = paymentEurCents(JSON.parse(termsJson) as PaymentTerms);
  return c === null ? null : (c / 100).toFixed(2);
}

/**
 * An FX conversion in euros, for the thresholds (27 Nov, red team, runner finding 3: four eyes and the second key never
 * applied to one, so one person sold USD 300,000 for EUR 250,000): what it buys when it buys EUR, the most it may sell
 * when it sells EUR; null for a pair without EUR or an amount that is not money, which counts as over.
 */
export function fxConversionEur(termsJson: string): string | null {
  const t = JSON.parse(termsJson) as { buy_currency?: string; buy_amount?: string; sell_currency?: string; sell_max?: string };
  const eur = t.buy_currency === "EUR" ? t.buy_amount : t.sell_currency === "EUR" ? t.sell_max : undefined;
  return money(eur) ? eur! : null;
}

/**
 * The other FX conversions to the same currency as these terms that were approved within the split window (the company's
 * ap.split_days, else SPLIT_DAYS) without what a rule asks (`signedAsAsked` reads the approval's approver), in euro
 * cents; null when one of them states no euro value (counted as over). Red team round 2 (FX split): one EUR 250,000
 * conversion cut into three under the thresholds was bought by one person. On Purser's clock, as approveWithinLimit's
 * total to a payee (src/policy/approvals.ts aloneToPayee): when these terms are approved, the window ends at that
 * approval and only parts approved before it count, so an executor asking again judges it as it was approved.
 */
export function fxPartsEurCents(db: DB, termsJson: string, now: Date, signedAsAsked: (approver: string) => boolean): number | null {
  const t = JSON.parse(termsJson) as { buy_currency?: string };
  let cents = 0;
  for (const r of approvedParts(db, termsJson, now, ["fx_conversion"]).rows) {
    if (signedAsAsked(r.approver)) continue;
    let other: { buy_currency?: string };
    try { other = JSON.parse(r.terms_json) as typeof other; } catch { return null; }
    if (other.buy_currency !== t.buy_currency) continue;
    const eur = fxConversionEur(r.terms_json);
    if (eur === null) return null;
    cents += toCents(eur);
  }
  return cents;
}

/** An approved proposal that may be a part of the one asked about. */
export interface Part { proposal_id: string; kind: string; terms_json: string; approver: string }

/**
 * The proposals of these kinds approved within the split window before the one these terms are, in the order they were
 * approved (see fxPartsEurCents for the clock). A line of a batch is approved under its own id, so it is here itself.
 */
function approvedParts(db: DB, termsJson: string, now: Date, kinds: readonly string[]): { rows: Part[]; days: number } {
  const id = (JSON.parse(termsJson) as { proposal_id?: unknown }).proposal_id, self = typeof id === "string" ? id : "";
  const mine = db.prepare("SELECT rowid AS r, created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(self) as { r: number; created_at: string } | undefined;
  const until = mine ? mine.created_at : now.toISOString();
  const days = checkWindows(db).splitDays ?? SPLIT_DAYS;
  const since = new Date(Date.parse(until) - days * 86_400_000).toISOString();
  const rows = db.prepare(`SELECT p.proposal_id, p.kind, p.terms_json, a.approver FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id
    WHERE p.kind IN (${kinds.map(() => "?").join(", ")}) AND a.decision = 'APPROVED' AND a.created_at >= ? AND a.created_at <= ? AND p.proposal_id != ?
      AND p.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED') AND (? IS NULL OR a.rowid < ?) ORDER BY a.rowid`)
    .all(...kinds, since, until, self, mine?.r ?? null, mine?.r ?? null) as Part[];
  return { rows, days };
}

/** One payee of a proposal: what the proposal pays it, and what was paid to it before without what a rule asks (euro cents; null: a part states no euro value). */
export interface PayeeTotal { payee: string; own: number | null; earlier: { ref: string; cents: number | null }[]; days: number }

/** Whom one payment pays, on every signal its terms and the payees on file give: the beneficiary, its accounts, its names. */
function payeeSignals(db: DB, t: Record<string, unknown>): Set<string> {
  const accounts = payeeAccountsOf(db, t);
  return new Set([
    ...(typeof t.beneficiary_id === "string" ? [`id:${t.beneficiary_id}`] : []),
    ...accounts.map((a) => `account:${a}`),
    // Terms whose payee is not on file show the end of its account only: with the bank, that is what there is to compare.
    ...(accounts.length === 0 && typeof t.iban_last4 === "string" && typeof t.bic === "string" ? [`account:${t.iban_last4}|${t.bic}`] : []),
    ...payeeNamesOf(db, t).map(legalName).filter(Boolean).map((n) => `name:${n}`),
  ]);
}

/**
 * For each payee a payment or a batch pays: its own euros, and the earlier payments to that payee within the split window
 * that were approved without what a rule asks (`signedAsAsked`: two people, two keys, a second confirmation). The same
 * payee is the same beneficiary OR the same account OR the same name, on any rail: too much is asked, never too little.
 * Nothing for a kind that pays no supplier.
 */
export function payeeTotals(db: DB, p: { kind: string; terms_json: string }, now: Date, signedAsAsked: (part: Part) => boolean): PayeeTotal[] {
  const lines = p.kind === "payment_batch" ? (JSON.parse(p.terms_json) as { lines?: { kind: string; terms: Record<string, unknown> }[] }).lines ?? [] : [{ kind: p.kind, terms: JSON.parse(p.terms_json) as Record<string, unknown> }];
  const read = (kind: string, terms: Record<string, unknown>) => {
    const t = PAYMENT_KINDS.has(kind) ? paymentOf(kind, terms) : null;
    return t ? { t, who: payeeSignals(db, t), cents: supplierEurCents(kind, t) } : null;
  };
  const mine = lines.flatMap((l) => read(l.kind, l.terms) ?? []);
  if (!mine.length) return [];
  const { rows, days } = approvedParts(db, p.terms_json, now, [...PAYMENT_KINDS]);
  const parts = rows.filter((r) => !signedAsAsked(r)).flatMap((r) => {
    try {
      const x = read(r.kind, JSON.parse(r.terms_json) as Record<string, unknown>);
      return x ? [{ who: x.who, ref: String(x.t.invoice_no ?? r.proposal_id).replace(/\s+/g, " ").slice(0, 40), cents: x.cents }] : [];
    } catch { return []; /* unreadable terms never run: their hash check refuses them */ }
  });
  const same = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));
  return mine.map((m) => {
    const own = mine.filter((x) => x === m || same(x.who, m.who)).map((x) => x.cents);
    return {
      payee: String(m.t.beneficiary_name || m.t.vendor || "").slice(0, 80), own: own.some((c) => c === null) ? null : own.reduce<number>((s, c) => s + c!, 0),
      earlier: parts.filter((x) => same(x.who, m.who)).map(({ ref, cents }) => ({ ref, cents })), days,
    };
  });
}

/** All of a payee's total in euro cents, or null when a part of it states no euro value (which counts as over). */
export function totalCents(x: PayeeTotal): number | null {
  return x.own === null || x.earlier.some((e) => e.cents === null) ? null : x.own + x.earlier.reduce((s, e) => s + e.cents!, 0);
}

/** The payee whose earlier payments take this one above the four-eyes threshold, or null (also with the threshold off). */
function splitOver(db: DB, p: { kind: string; terms_json: string }, threshold: string, now: Date): PayeeTotal | null {
  if (threshold === "") return null;
  return payeeTotals(db, p, now, (r) => cosigned(r.approver)).find((x) => {
    const sum = totalCents(x);
    return x.earlier.length > 0 && (sum === null || sum > toCents(threshold));
  }) ?? null;
}

const WORDS = {
  en: { some: (n: number) => (n === 1 ? "1 earlier payment" : `${n} earlier payments`), money: (c: number) => `EUR ${fromCents(c).replace(/\B(?=(\d{3})+\.)/g, ",")}`, none: "no amount in euros" },
  nl: { some: (n: number) => (n === 1 ? "1 eerdere betaling" : `${n} eerdere betalingen`), money: (c: number) => `EUR ${fromCents(c).replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".")}`, none: "geen bedrag in euro" },
} as const;
/** At most this many earlier payments are named; the count is always whole. */
const NAMED = 5;
const listed = (x: PayeeTotal, lang: "en" | "nl") => x.earlier.slice(0, NAMED).map((e) => `${e.ref} ${e.cents === null ? WORDS[lang].none : WORDS[lang].money(e.cents)}`).join(", ") + (x.earlier.length > NAMED ? ", …" : "");

/** Why a payment needs two people because of the earlier ones to its payee, in words for a refusal; null when that is not why. */
export function splitWhy(db: DB, p: { kind: string; terms_json: string }, value: (key: string) => string = (key) => policyValue(db, key), now = new Date()): string | null {
  const v = value(FOUR_EYES_KEY), x = splitOver(db, p, v, now);
  if (!x) return null;
  const w = WORDS.en, sum = totalCents(x);
  return `with ${w.some(x.earlier.length)} to ${x.payee} in the last ${x.days} days (${listed(x, "en")}) it ${sum === null ? "has no total in euros, so it counts as" : `comes to ${w.money(sum)},`} above the ${w.money(toCents(v))} one person may approve`;
}

/** The same for the screen the payment is signed on, in the reader's language: the earlier payments, the total, and what is asked. */
export function splitWarning(db: DB, p: { kind: string; terms_json: string }, lang: "en" | "nl", now = new Date()): string | null {
  if (lang === "en") return ((why) => (why ? `${why[0]!.toUpperCase()}${why.slice(1)}. Two people must sign.` : null))(splitWhy(db, p, undefined, now));
  const v = policyValue(db, FOUR_EYES_KEY), x = splitOver(db, p, v, now);
  if (!x) return null;
  const w = WORDS.nl, sum = totalCents(x), most = `de ${w.money(toCents(v))} die één persoon mag goedkeuren`;
  return `Samen met ${w.some(x.earlier.length)} aan ${x.payee} in de laatste ${x.days} dagen (${listed(x, "nl")}) ${sum === null ? `is er geen totaal in euro; dat telt als meer dan ${most}` : `is dit ${w.money(sum)}, meer dan ${most}`}. Twee mensen moeten tekenen.`;
}

/** An approval two different people gave (decide() joins their approvals with " + "). */
export const cosigned = (approver: string): boolean => approver.includes(" + ");

interface PaymentTerms { amount?: string; currency?: string; platform_fee?: { amount?: string; currency?: string } | null; conversion?: { sell_currency?: string; sell_amount?: string; buy_amount?: string } | null }
const money = (s: string | undefined) => typeof s === "string" && /^\d+\.\d{2}$/.test(s);

/** One payment's outflow in euro cents (amount and Purser's fee), or null when the terms state no euro value. */
function paymentEurCents(t: PaymentTerms): number | null {
  if (!money(t.amount)) return null;
  const fee = t.platform_fee ? (money(t.platform_fee.amount) && t.platform_fee.currency === t.currency ? toCents(t.platform_fee.amount!) : null) : 0;
  if (fee === null) return null;
  const out = toCents(t.amount!) + fee;
  if (t.currency === "EUR") return out;
  const c = t.conversion;
  if (c?.sell_currency !== "EUR" || !money(c.sell_amount) || !money(c.buy_amount) || toCents(c.buy_amount!) <= 0) return null;
  return Math.max(toCents(c.sell_amount!), Math.ceil((toCents(c.sell_amount!) * out) / toCents(c.buy_amount!)));
}

/** One supplier payment in euro cents on any rail, or null when its terms state no euro value (which counts as over). */
export function supplierEurCents(kind: string, t: Record<string, unknown>): number | null {
  if (kind === "invoice_payment" || kind === "supplier_payment") return paymentEurCents(t as PaymentTerms);
  const amount = typeof t.amount === "string" && money(t.amount) ? toCents(t.amount) : null;
  if (kind === "bank_file_payment") return amount;
  return kind === "mcp_firewall_call" && t.currency === "EUR" ? amount : null;
}

/** A payment line in euro cents for the threshold: an invoice payment's or a supplier payment's outflow; null: unknown. */
function lineEurCents(kind: string, terms: PaymentTerms): number | null {
  // Purser's fee counts on this route too (9 November): what leaves the EUR balance.
  if (kind === "invoice_payment") return paymentEurCents(terms);
  if (kind === "supplier_payment") return paymentEurCents(terms);
  return null;
}

/** `value`: the policy to read the threshold from; the one in force unless the simulator replays a proposed one (src/policy/simulate.ts). */
export function fourEyes(db: DB, p: Pick<ProposalRow, "kind" | "terms_json">, value: (key: string) => string = (key) => policyValue(db, key), now = new Date()): boolean {
  // Block 1: the account's owners are two passkeys with a threshold of two; Purser asks for both as the chain will.
  if (p.kind === "owners_execute") return true;
  // Segregation of duties (src/policy/policySod.ts): a policy change that loosens above the CFO's threshold for it.
  if (p.kind === "policy_change" && sodChanges(db, p.terms_json, now).length > 0) return true;
  const v = value(FOUR_EYES_KEY);
  // With the earlier payments to a payee of it that one person approved (24 Dec 2026: a bill cut into parts).
  if (splitOver(db, p, v, now)) return true;
  // A batch needs two people when any of its lines would on its own (one Face ID never approves what needs two), and
  // when its lines together are above the threshold (red team 6: three lines under it, EUR 4,617.20 in all, one person).
  if (p.kind === "payment_batch") {
    const lines = (JSON.parse(p.terms_json) as { lines?: { kind: string; terms: PaymentTerms }[] }).lines ?? [];
    if (lines.some((l) => fourEyes(db, { kind: l.kind, terms_json: JSON.stringify(l.terms) }, value, now))) return true;
    if (v === "") return false;
    let sum = 0;
    for (const l of lines) {
      const c = lineEurCents(l.kind, l.terms);
      if (c === null) return true;
      sum += c;
    }
    return sum > toCents(v);
  }
  // 30 Nov (src/policy/usualAmount.ts): a supplier payment far above what its payee is usually paid, whatever the
  // threshold: from its signed terms (two_people), else read live from the policy and the payee's paid history.
  if (twoPeopleReason(db, p, value, now)) return true;
  if (v === "") return false;
  const threshold = toCents(v);
  const t = JSON.parse(p.terms_json) as { amount?: string; card?: { monthly?: string } };
  const over = (s: string | undefined) => (s !== undefined && /^\d+\.\d{2}$/.test(s) ? toCents(s) > threshold : false);
  if (p.kind === "invoice_payment") {
    const eur = supplierPaymentEur(p.terms_json);
    return eur === null ? over(t.amount) : over(eur);
  }
  if (p.kind === "supplier_payment") {
    const eur = supplierPaymentEur(p.terms_json);
    return eur === null || over(eur);
  }
  if (p.kind === "fx_conversion") {
    const eur = fxConversionEur(p.terms_json);
    if (eur === null || over(eur)) return true;
    // With the parts one person approved within the split window (red team round 2, FX split).
    const parts = fxPartsEurCents(db, p.terms_json, now, cosigned);
    return parts === null || toCents(eur) + parts > threshold;
  }
  if (p.kind === "agent_onboard") return over(t.card?.monthly);
  if (p.kind === "task_card") return over(t.amount);
  // v1.7.0: a bank file payment (src/payouts/bankFile.ts) is in EUR: its amount against the threshold.
  if (p.kind === "bank_file_payment") return over(t.amount);
  // 2 Dec: a call the MCP approval firewall holds (src/mcpFirewall/firewall.ts). One that pays, by the amount and
  // currency the call shows, as a supplier payment: in EUR against the threshold, in any other currency (no euro value
  // in the terms) always. One that changes a payee, as a payee_change: at any amount.
  if (p.kind === "mcp_firewall_call") {
    const f = JSON.parse(p.terms_json) as { action?: unknown; currency?: unknown };
    if (f.action !== "money_out") return true;
    return f.currency !== "EUR" || over(t.amount) || !/^\d+\.\d{2}$/.test(String(t.amount));
  }
  // 4.2 Resuming a paused agent binds a mandate again: a change of its mandate, so two people. Pausing only takes away.
  if (p.kind === "policy_change") return ((JSON.parse(p.terms_json) as { changes?: { key: string; from: string; to: string }[] }).changes ?? []).some((c) => c.key.startsWith("pause.") && c.from === "on" && c.to !== "on");
  return p.kind === "payee_change" || p.kind === "payee_add" || p.kind === "mandate_replace";
}
