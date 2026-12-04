// SYNTHETIC payment histories for the anomaly model's tests and its evaluation (scripts/anomaly-model-eval.ts). Every
// event here is made up from a seed: no company's data, no real supplier, no real account. Figures computed on them are
// synthetic and say how the model behaves on this generator, not how it would do on a real company's payments.

import { mulberry32, type PaymentEvent } from "./model.js";

export const SYNTHETIC_LIMIT_CENTS = 500_000;
const DAY = 86_400_000;

export interface SyntheticSupplier { name: string; account: string; currency: string; typical_cents: number; gap_days: number }

/** A company of `suppliers` suppliers, each paid about every `everyDays` days on weekday business hours, for `days` days up to `end`. */
export function syntheticHistory(seed: number, o: { suppliers?: number; days?: number; everyDays?: number; end?: string } = {}): { suppliers: SyntheticSupplier[]; events: PaymentEvent[] } {
  const rand = mulberry32(seed);
  const n = o.suppliers ?? 24;
  const days = o.days ?? 270;
  const every = o.everyDays ?? 14;
  const end = Date.parse(o.end ?? "2026-12-01T00:00:00Z");
  const suppliers: SyntheticSupplier[] = Array.from({ length: n }, (_, i) => ({
    name: `Synthetic Supplier ${String(i + 1).padStart(2, "0")} GmbH`,
    account: `ben_syn_${i + 1}`,
    currency: i % 8 === 7 ? "USD" : "EUR",
    // 80.00 to 4,000.00, a few odd cents so amounts are rarely round.
    typical_cents: Math.round(8_000 + rand() * 392_000) + 37,
    gap_days: [14, 30, 30, 45][i % 4]!,
  }));
  const events: PaymentEvent[] = [];
  for (const s of suppliers) {
    // A supplier starts being paid somewhere in the first third of the period.
    let t = end - days * DAY + Math.floor(rand() * (days / 3)) * DAY;
    while (t < end) {
      const d = new Date(t);
      const wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6) {
        const hour = 8 + Math.floor(rand() * 9);
        const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, Math.floor(rand() * 60)));
        const amount = Math.max(100, Math.round(s.typical_cents * (0.85 + rand() * 0.3)));
        events.push({ at: at.toISOString(), supplier: s.name, account: s.account, amount_cents: amount, currency: s.currency, due_gap_days: s.gap_days, limit_cents: s.currency === "EUR" ? SYNTHETIC_LIMIT_CENTS : null });
      }
      t += Math.max(1, Math.round(every * (0.6 + rand() * 0.8))) * DAY;
    }
  }
  events.sort((a, b) => (a.at < b.at ? -1 : 1));
  return { suppliers, events };
}

/** A normal payment to a known supplier on a weekday at 10:00, at its usual amount. */
export function normalPayment(s: SyntheticSupplier, at: string, factor = 1): PaymentEvent {
  return { at, supplier: s.name, account: s.account, amount_cents: Math.round(s.typical_cents * factor), currency: s.currency, due_gap_days: s.gap_days, limit_cents: s.currency === "EUR" ? SYNTHETIC_LIMIT_CENTS : null };
}

/** The kinds of fraud the evaluation plants. */
export const ANOMALY_KINDS = ["ten_times_amount", "new_account_night_weekend", "split_under_limit", "currency_change", "urgent_new_account", "new_payee_burst"] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

/** One planted anomaly against `s` at `at` (a weekday, business hours unless the kind says otherwise); `prior`: events it needs before it. */
export function plantAnomaly(kind: AnomalyKind, s: SyntheticSupplier, at: string, i: number): { event: PaymentEvent; prior: PaymentEvent[] } {
  const base = normalPayment(s, at);
  const t = Date.parse(at);
  switch (kind) {
    case "ten_times_amount": return { event: { ...base, amount_cents: s.typical_cents * 10 }, prior: [] };
    case "new_account_night_weekend": {
      // The Saturday after `at`, 02:00 UTC.
      const d = new Date(t);
      const sat = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7 || 7), 2, 13));
      return { event: { ...base, at: sat.toISOString(), account: `ben_new_${i}` }, prior: [] };
    }
    case "split_under_limit": {
      const part = SYNTHETIC_LIMIT_CENTS - 1_000 - (i % 7) * 1_000;
      const first = { ...base, at: new Date(t - 2 * 3_600_000).toISOString(), amount_cents: part, currency: "EUR", limit_cents: SYNTHETIC_LIMIT_CENTS };
      return { event: { ...base, amount_cents: part, currency: "EUR", limit_cents: SYNTHETIC_LIMIT_CENTS }, prior: [first] };
    }
    case "currency_change": return { event: { ...base, currency: s.currency === "EUR" ? "GBP" : "EUR", account: `ben_new_${i}` }, prior: [] };
    case "urgent_new_account": return { event: { ...base, account: `ben_new_${i}`, due_gap_days: 1 }, prior: [] };
    case "new_payee_burst": {
      const prior = [1, 2, 3, 4].map((k) => ({ ...base, supplier: `Synthetic Newcomer ${i}-${k} Ltd`, account: `ben_burst_${i}_${k}`, at: new Date(t - k * 3_600_000).toISOString(), amount_cents: 240_037 + k }));
      return { event: { ...base, supplier: `Synthetic Newcomer ${i}-0 Ltd`, account: `ben_burst_${i}_0`, amount_cents: 245_011 }, prior };
    }
  }
}
