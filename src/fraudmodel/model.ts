// The company's own anomaly model (docs/security/fraud-defense.md, "3. The anomaly model"). A small statistical model,
// not a language model: Purser cannot and does not fine-tune Claude, and nothing here is sent to one. It is fitted per
// tenant on that company's own paid history and asks one question of a payment: how surprising is it, for this company?
//
// Method: per-feature robust scores, combined. Each feature of a payment is turned into a tail probability under the
// company's own history (how often something at least this unusual happened), and its contribution is that
// probability's surprisal in bits, -log2(p), capped at CAP_BITS. The score is the sum: a payment that is a little unusual
// in four ways scores like one that is very unusual in one. Every contribution is a reason in words, so the CFO sees the
// top reasons, not a number. Features:
//
//   amount_vs_supplier   robust z-score of the amount against the supplier's own history in that currency: median and
//                        MAD (scale 1.4826 x MAD, at least 5% of the median), one-sided; p = 2(1 - Phi(z))
//   currency_change      a currency this supplier was never paid in                       (binary, the tenant's base rate)
//   new_account          an account this supplier was never paid to (a new supplier too)    (binary, base rate)
//   hour_of_day          the hour in the company's time (utc_offset_minutes)               (categorical, tail of rarer hours)
//   day_of_week          the weekday                                                       (categorical)
//   velocity_24h         payments in the 24 hours up to this one              (the share of history with at least as many)
//   new_payees_7d        new accounts paid in the 7 days up to this one       (the same)
//   due_gap_days         days from the invoice date to its due date, against the supplier's usual terms (else the
//                        company's): a short one is urgency (one-sided low; a quarter of the usual gap is one deviation)
//   round_amount         a whole multiple of 100.00                                         (binary, base rate)
//   split_near_limit     at 85-100% of the limit to pay alone, with another payment to the supplier in 7 days that
//                        is at half the limit or more, or that together pass the limit       (binary, base rate)
//
// Deterministic: the same history, seed and time fit to the same bytes. The seed draws the training sample when the
// history is longer than MAX_TRAIN (a seeded mulberry32), and is recorded in the model. The threshold is fitted too:
// the 99.5th percentile of the history's own scores, and never under MIN_THRESHOLD_BITS. Above it, the payment is held
// for the CFO with the reasons shown (src/fraudmodel/gate.ts). The model never approves: below the threshold it says
// nothing, and the rules that were there before decide.

import { createHash } from "node:crypto";

export const MODEL_SCHEMA = "purser.anomaly-model/v1";
export const CAP_BITS = 30;
export const MIN_THRESHOLD_BITS = 12;
export const MAX_TRAIN = 5000;
export const FEATURES = ["amount_vs_supplier", "currency_change", "new_account", "hour_of_day", "day_of_week", "velocity_24h", "new_payees_7d", "due_gap_days", "round_amount", "split_near_limit"] as const;
export type Feature = (typeof FEATURES)[number];

/** One paid (or proposed) payment, as the model reads it. Amounts in integer cents. */
export interface PaymentEvent {
  at: string;
  supplier: string;
  account: string;
  amount_cents: number;
  currency: string;
  /** Days from the invoice date to its due date, or null when unknown. */
  due_gap_days: number | null;
  /** The limit to pay alone in this payment's currency, in cents, or null. */
  limit_cents: number | null;
}

interface Rate { k: number; n: number }
interface Robust { median: number; scale: number; n: number }
export interface SupplierStats { currencies: Record<string, { n: number; median_cents: number; mad_cents: number }>; accounts: string[]; due_gap?: { n: number; median: number } }

/** The fitted model, without its signature (src/fraudmodel/file.ts signs it). */
export interface AnomalyModel {
  schema: typeof MODEL_SCHEMA;
  tenant: string;
  version: number;
  seed: number;
  fitted_at: string;
  utc_offset_minutes: number;
  training: { events: number; used: number; from: string | null; to: string | null; history_sha256: string };
  threshold_bits: number;
  base_rates: { currency_change: Rate; new_account: Rate; round_amount: Rate; split_near_limit: Rate };
  hour_counts: number[];
  weekday_counts: number[];
  /** How many past payments had each count (index = count, the last bucket: that many or more). */
  velocity_24h: number[];
  new_payees_7d: number[];
  due_gap_days: Robust;
  suppliers: Record<string, SupplierStats>;
}

export interface Contribution { feature: Feature; bits: number; words: string }
export interface Score { bits: number; threshold_bits: number; above: boolean; contributions: Contribution[]; reasons: string[] }

// --- small, exact helpers ------------------------------------------------------------------------------------------

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const tag = (kind: string, ...parts: string[]) => createHash("sha256").update(`purser/anomaly-model/v1/${kind}\0${parts.join("\0")}`).digest("hex").slice(0, 32);
/** A supplier's key in the model: a hash, so the model file names no supplier and no account. */
export const supplierKey = (supplier: string) => tag("supplier", supplier);
export const accountKey = (supplier: string, account: string) => tag("account", supplier, account);

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export const mad = (xs: number[], med = median(xs)) => median(xs.map((x) => Math.abs(x - med)));

/** erfc, Numerical Recipes' Chebyshev fit (fractional error under 1.2e-7): deterministic, no library. */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
/** Bits of surprise of a one-sided robust z: -log2 of 2(1 - Phi(z)) = erfc(z / sqrt 2); none at or below 0. */
export function zBits(z: number): number {
  if (!(z > 0)) return 0;
  const p = erfc(z / Math.SQRT2);
  return p <= 0 ? CAP_BITS : Math.min(CAP_BITS, -Math.log2(p));
}
const rateBits = (r: Rate) => Math.min(CAP_BITS, -Math.log2((r.k + 1) / (r.n + 2)));
/** Bits of a category: -log2 of the share of history in categories at most as common as this one (smoothed). */
function categoryBits(counts: number[], c: number): number {
  const total = counts.reduce((a, b) => a + b, 0) + 0.5 * counts.length;
  const p = counts.map((k) => (k + 0.5) / total);
  const tail = p.reduce((a, q) => (q <= p[c]! + 1e-12 ? a + q : a), 0);
  return Math.min(CAP_BITS, Math.max(0, -Math.log2(Math.min(1, tail))));
}
const robust = (xs: number[], floor: number): Robust => {
  const m = median(xs);
  return { median: r6(m), scale: r6(Math.max(1.4826 * mad(xs, m), floor)), n: xs.length };
};

const BUCKETS = 64;
const histogram = (xs: number[]): number[] => {
  const h = new Array<number>(BUCKETS).fill(0);
  for (const x of xs) h[Math.min(BUCKETS - 1, Math.max(0, Math.floor(x)))]!++;
  return h;
};
/**
 * Bits of a count against the history's own counts: the share of past payments with at least this count (smoothed),
 * doubled so the usual count is worth nothing: -log2(2 (k + 1) / (n + 2)), none below 0. A count the history never
 * reached is worth log2((n + 2) / 2): bounded by how much history there is, never more surprising than the data shows.
 */
function countBits(h: number[], x: number): number {
  const n = h.reduce((a, b) => a + b, 0);
  const k = h.slice(Math.min(BUCKETS - 1, Math.max(0, Math.floor(x)))).reduce((a, b) => a + b, 0);
  return Math.min(CAP_BITS, Math.max(0, -Math.log2((2 * (k + 1)) / (n + 2))));
}
const usualCount = (h: number[]) => {
  const n = h.reduce((a, b) => a + b, 0);
  let c = 0;
  for (let i = 0; i < h.length; i++) { c += h[i]!; if (2 * c >= n) return i; }
  return 0;
};

/** mulberry32: a 32-bit seeded generator, the same numbers everywhere. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- features ------------------------------------------------------------------------------------------------------

const DAY = 86_400_000;
/** What a payment is compared with: the supplier's history so far, and the payments of the 7 days before it. */
interface Context { supplier: SupplierStats | undefined; recent: (PaymentEvent & { new_account: boolean })[] }

interface Raw {
  amount_z: number | null; currency_change: boolean; new_account: boolean; hour: number; weekday: number;
  velocity_24h: number; new_payees_7d: number; due_gap_days: number | null; usual_gap: number | null; round_amount: boolean; split_near_limit: boolean;
}

function localTime(at: string, offsetMinutes: number): { hour: number; weekday: number } {
  const d = new Date(Date.parse(at) + offsetMinutes * 60_000);
  return { hour: d.getUTCHours(), weekday: d.getUTCDay() };
}

function rawOf(e: PaymentEvent, ctx: Context, offsetMinutes: number): Raw {
  const s = ctx.supplier;
  const cur = s?.currencies[e.currency];
  let amount_z: number | null = null;
  if (cur && cur.n >= 3) amount_z = (e.amount_cents - cur.median_cents) / Math.max(1.4826 * cur.mad_cents, 0.05 * cur.median_cents, 100);
  const isNew = !s || !s.accounts.includes(accountKey(e.supplier, e.account));
  const t = Date.parse(e.at);
  const recent = ctx.recent.filter((r) => Date.parse(r.at) <= t && Date.parse(r.at) > t - 7 * DAY);
  const sameSupplier = recent.filter((r) => r.supplier === e.supplier && r.currency === e.currency);
  let split = false;
  if (e.limit_cents && e.amount_cents <= e.limit_cents && e.amount_cents >= 0.85 * e.limit_cents) {
    const sum = sameSupplier.reduce((a, r) => a + r.amount_cents, 0);
    split = sameSupplier.some((r) => r.amount_cents >= 0.5 * e.limit_cents!) || sum + e.amount_cents > e.limit_cents;
  }
  const { hour, weekday } = localTime(e.at, offsetMinutes);
  return {
    amount_z, currency_change: !!s && Object.keys(s.currencies).length > 0 && !cur, new_account: isNew, hour, weekday,
    velocity_24h: recent.filter((r) => Date.parse(r.at) > t - DAY).length + 1,
    new_payees_7d: recent.filter((r) => r.new_account).length + (isNew ? 1 : 0),
    due_gap_days: e.due_gap_days, usual_gap: s?.due_gap && s.due_gap.n >= 3 ? s.due_gap.median : null, round_amount: e.amount_cents >= 10_000 && e.amount_cents % 10_000 === 0, split_near_limit: split,
  };
}

function addToSupplier(s: SupplierStats | undefined, e: PaymentEvent, amounts: Map<string, number[]>): SupplierStats {
  const out: SupplierStats = s ? { currencies: { ...s.currencies }, accounts: [...s.accounts] } : { currencies: {}, accounts: [] };
  const key = `${supplierKey(e.supplier)}|${e.currency}`;
  const xs = [...(amounts.get(key) ?? []), e.amount_cents];
  amounts.set(key, xs);
  const m = median(xs);
  out.currencies[e.currency] = { n: xs.length, median_cents: r6(m), mad_cents: r6(mad(xs, m)) };
  const a = accountKey(e.supplier, e.account);
  if (!out.accounts.includes(a)) out.accounts.push(a);
  if (e.due_gap_days !== null) {
    const gk = `${supplierKey(e.supplier)}|gap`;
    const gs = [...(amounts.get(gk) ?? []), e.due_gap_days];
    amounts.set(gk, gs);
    out.due_gap = { n: gs.length, median: r6(median(gs)) };
  }
  return out;
}

// --- fitting -------------------------------------------------------------------------------------------------------

const EVENT = (e: PaymentEvent) => [e.at, e.supplier, e.account, e.amount_cents, e.currency, e.due_gap_days ?? "", e.limit_cents ?? ""].join("\u001f");

/**
 * Fits the model on a company's history (any order; sorted here by time). `seed` draws the sample when the history is
 * longer than MAX_TRAIN; the fitted time and version are given, so the same inputs make the same bytes.
 */
export function fitModel(history: PaymentEvent[], o: { tenant: string; version: number; seed: number; fittedAt: string; utcOffsetMinutes?: number }): AnomalyModel {
  if (!Number.isInteger(o.seed) || o.seed < 0 || o.seed > 0xffffffff) throw new Error("the seed is a 32-bit unsigned integer");
  const offset = o.utcOffsetMinutes ?? 0;
  const all = [...history].filter((e) => Number.isInteger(e.amount_cents) && e.amount_cents > 0 && !Number.isNaN(Date.parse(e.at)))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : EVENT(a) < EVENT(b) ? -1 : 1));
  let used = all;
  if (all.length > MAX_TRAIN) {
    const rand = mulberry32(o.seed);
    const idx = all.map((_, i) => ({ i, r: rand() })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, MAX_TRAIN).map((x) => x.i).sort((a, b) => a - b);
    used = idx.map((i) => all[i]!);
  }
  const suppliers = new Map<string, SupplierStats>();
  const amounts = new Map<string, number[]>();
  const raws: Raw[] = [];
  const recent: (PaymentEvent & { new_account: boolean })[] = [];
  for (const e of used) {
    const t = Date.parse(e.at);
    while (recent.length && Date.parse(recent[0]!.at) <= t - 7 * DAY) recent.shift();
    const raw = rawOf(e, { supplier: suppliers.get(supplierKey(e.supplier)), recent }, offset);
    raws.push(raw);
    recent.push({ ...e, new_account: raw.new_account });
    suppliers.set(supplierKey(e.supplier), addToSupplier(suppliers.get(supplierKey(e.supplier)), e, amounts));
  }
  const rate = (f: (r: Raw) => boolean): Rate => ({ k: raws.filter(f).length, n: raws.length });
  const hour = new Array<number>(24).fill(0), weekday = new Array<number>(7).fill(0);
  for (const r of raws) { hour[r.hour]!++; weekday[r.weekday]!++; }
  const gaps = raws.map((r) => r.due_gap_days).filter((g): g is number => g !== null);
  const sorted = Object.fromEntries([...suppliers.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, { currencies: Object.fromEntries(Object.entries(v.currencies).sort(([a], [b]) => (a < b ? -1 : 1))), accounts: [...v.accounts].sort(), ...(v.due_gap ? { due_gap: v.due_gap } : {}) }]));
  const model: AnomalyModel = {
    schema: MODEL_SCHEMA, tenant: o.tenant, version: o.version, seed: o.seed, fitted_at: o.fittedAt, utc_offset_minutes: offset,
    training: { events: all.length, used: used.length, from: used[0]?.at ?? null, to: used[used.length - 1]?.at ?? null, history_sha256: createHash("sha256").update(used.map(EVENT).join("\n")).digest("hex") },
    threshold_bits: MIN_THRESHOLD_BITS,
    base_rates: { currency_change: rate((r) => r.currency_change), new_account: rate((r) => r.new_account), round_amount: rate((r) => r.round_amount), split_near_limit: rate((r) => r.split_near_limit) },
    hour_counts: hour, weekday_counts: weekday,
    velocity_24h: histogram(raws.map((r) => r.velocity_24h)), new_payees_7d: histogram(raws.map((r) => r.new_payees_7d)), due_gap_days: robust(gaps, 3),
    suppliers: sorted,
  };
  // The threshold: the 99.5th percentile of the history's own scores under the fitted model (each payment against its
  // supplier's fitted statistics, as a new payment will be), never under the floor. The base rates above come from the
  // history as it unfolded (a first payment was a new account then); the calibration does not, or a supplier's third
  // payment, against a median of two, would set the bar for every later one.
  const calibration: (PaymentEvent & { new_account: boolean })[] = [];
  const scores = used.map((e, i) => {
    const t = Date.parse(e.at);
    while (calibration.length && Date.parse(calibration[0]!.at) <= t - 7 * DAY) calibration.shift();
    const r = rawOf(e, { supplier: sorted[supplierKey(e.supplier)], recent: calibration }, offset);
    calibration.push({ ...e, new_account: raws[i]!.new_account });
    return contributions(model, { ...r, new_account: raws[i]!.new_account, new_payees_7d: raws[i]!.new_payees_7d }).reduce((a, c) => a + c.bits, 0);
  }).sort((a, b) => a - b);
  const q = scores.length ? scores[Math.min(scores.length - 1, Math.floor(0.995 * scores.length))]! : 0;
  model.threshold_bits = r6(Math.max(MIN_THRESHOLD_BITS, q));
  return model;
}

// --- scoring -------------------------------------------------------------------------------------------------------

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pct = (r: Rate) => `${((100 * r.k) / Math.max(1, r.n)).toFixed(1)}%`;

function contributions(m: AnomalyModel, r: Raw): Contribution[] {
  const out: Contribution[] = [];
  const add = (feature: Feature, bits: number, words: string) => { if (bits > 0.0001) out.push({ feature, bits: r6(bits), words }); };
  if (r.amount_z !== null) add("amount_vs_supplier", zBits(r.amount_z), `amount ${r.amount_z.toFixed(1)} robust deviations above this supplier's median`);
  if (r.currency_change) add("currency_change", rateBits(m.base_rates.currency_change), `a currency this supplier was never paid in (${pct(m.base_rates.currency_change)} of the history)`);
  if (r.new_account) add("new_account", rateBits(m.base_rates.new_account), `an account this supplier was never paid to (${pct(m.base_rates.new_account)} of the history)`);
  add("hour_of_day", categoryBits(m.hour_counts, r.hour), `at ${String(r.hour).padStart(2, "0")}:00 company time (${m.hour_counts[r.hour]} of ${m.training.used} past payments at that hour)`);
  add("day_of_week", categoryBits(m.weekday_counts, r.weekday), `on a ${DAYS[r.weekday]} (${m.weekday_counts[r.weekday]} of ${m.training.used} past payments)`);
  add("velocity_24h", countBits(m.velocity_24h, r.velocity_24h), `${r.velocity_24h} payments in 24 hours (usually ${usualCount(m.velocity_24h)})`);
  add("new_payees_7d", countBits(m.new_payees_7d, r.new_payees_7d), `${r.new_payees_7d} new accounts paid in 7 days (usually ${usualCount(m.new_payees_7d)})`);
  // Against the supplier's own usual terms when it has three or more, else the company's; a quarter of the usual gap
  // (at least 3 days) is one deviation, so a 30-day supplier's invoice due in 2 days stands out and 14 days does not.
  if (r.due_gap_days !== null && (r.usual_gap !== null || m.due_gap_days.n >= 3)) {
    const usual = r.usual_gap ?? m.due_gap_days.median;
    const scale = Math.max(3, 0.25 * usual, r.usual_gap === null ? m.due_gap_days.scale : 0);
    add("due_gap_days", zBits((usual - r.due_gap_days) / scale), `due ${r.due_gap_days} days after the invoice date (usually ${usual})`);
  }
  if (r.round_amount) add("round_amount", rateBits(m.base_rates.round_amount), `a round amount (${pct(m.base_rates.round_amount)} of the history)`);
  if (r.split_near_limit) add("split_near_limit", rateBits(m.base_rates.split_near_limit), "just under the limit to pay alone, with another large payment to the same supplier in 7 days (a split)");
  return out.map((c) => ({ ...c, bits: Math.min(CAP_BITS, c.bits) }));
}

/**
 * Scores a payment against the model: the bits, the threshold, whether it is above, every contribution and the top
 * three reasons in words. `recent`: the company's payments of the 7 days before it (from the ledger, not the model).
 */
export function scorePayment(m: AnomalyModel, e: PaymentEvent, recent: PaymentEvent[]): Score {
  const known = (x: PaymentEvent) => m.suppliers[supplierKey(x.supplier)]?.accounts.includes(accountKey(x.supplier, x.account)) ?? false;
  const seen = new Set<string>();
  const marked = [...recent].sort((a, b) => (a.at < b.at ? -1 : 1)).map((x) => {
    const k = accountKey(x.supplier, x.account);
    const isNew = !known(x) && !seen.has(k);
    seen.add(k);
    return { ...x, new_account: isNew };
  });
  // An account paid in the last days is no longer new for the payment after it, even before the model is refitted.
  const supplier = m.suppliers[supplierKey(e.supplier)];
  const withRecent: SupplierStats | undefined = supplier || marked.some((x) => x.supplier === e.supplier)
    ? { currencies: supplier?.currencies ?? {}, accounts: [...(supplier?.accounts ?? []), ...marked.filter((x) => x.supplier === e.supplier).map((x) => accountKey(x.supplier, x.account))], ...(supplier?.due_gap ? { due_gap: supplier.due_gap } : {}) }
    : undefined;
  const raw = rawOf(e, { supplier: withRecent, recent: marked }, m.utc_offset_minutes);
  const cs = contributions(m, raw).sort((a, b) => b.bits - a.bits || (a.feature < b.feature ? -1 : 1));
  const bits = r6(cs.reduce((a, c) => a + c.bits, 0));
  return { bits, threshold_bits: m.threshold_bits, above: bits >= m.threshold_bits, contributions: cs, reasons: cs.slice(0, 3).map((c) => `${c.words} (+${c.bits.toFixed(1)} bits)`) };
}
