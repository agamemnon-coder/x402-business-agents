// Cash & FX for a sandbox company (12 Dec 2026, the pilot programme): GET /v1/treasury shows what a runner last pushed,
// and a sandbox company has no runner, so its page was empty. Here it is built from the cloud's own records instead:
// the engine's stand-in bank (its balances per currency, test money) and the invoices on file not yet paid (each due
// date's outflow in the 13-week forecast). No floors (the CFO set none in the cloud), no receivables, no FX proposal:
// the FX advisor runs on a runner, so each currency's decision is "none" (nothing short) or "no_threshold" (short, and no
// threshold set to propose a conversion). Read only: nothing here converts, approves or pays.
import { z } from "zod";
import type { InvoiceView } from "../../src/engine/host.js";

const Balances = z.record(z.string().regex(/^[A-Z]{3}$/), z.string().regex(/^-?\d{1,13}\.\d{2}$/));
const centsOf = (amount: string): number | null => (/^-?\d{1,13}\.\d{2}$/.test(amount) ? Math.round(Number(amount) * 100) : null);
const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const WEEKS = 13;
// Held invoices (fraud, a real IBAN) are never paid: not an outflow, listed as excluded (money-path review note).
const OPEN = new Set(["received", "ready", "waiting_cfo", "bank_file", "needs_review", "needs_vendor"]);

/** The treasury the Cash & FX page reads (the runner's snapshot's shape), from the engine's balances and invoices. */
export function sandboxTreasury(balances: unknown, invoices: readonly InvoiceView[], now: Date): Record<string, unknown> | null {
  const b = Balances.safeParse(balances);
  if (!b.success) return null;
  const today = now.toISOString().slice(0, 10);
  const cash = Object.entries(b.data).map(([currency, amount]) => ({ currency, cents: centsOf(amount) ?? 0, floor_cents: 0 })).sort((x, y) => x.currency.localeCompare(y.currency));
  // Each unpaid invoice's total on its due date (an overdue one in week 1); a credit note or an unread total is left out.
  const out = new Map<string, number[]>();
  const excluded: { ref: string; currency: string; cents: number; why: string }[] = [];
  for (const inv of invoices) {
    if (inv.status === "blocked" && excluded.length < 100 && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,79}$/.test(inv.id) && /^[A-Z]{3}$/.test(inv.currency)) { const hc = centsOf(inv.total); if (hc !== null && hc > 0) excluded.push({ ref: inv.id, currency: inv.currency, cents: hc, why: "held by Purser's checks: not counted as a payment" }); continue; }
    if (!OPEN.has(inv.status) || !/^[A-Z]{3}$/.test(inv.currency)) continue;
    const c = centsOf(inv.total);
    if (c === null || c <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(inv.due_date)) continue;
    const week = Math.max(1, Math.ceil((Date.parse(`${inv.due_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) + 1) / (7 * DAY_MS)));
    if (week > WEEKS) { if (excluded.length < 100 && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,79}$/.test(inv.id)) excluded.push({ ref: inv.id, currency: inv.currency, cents: c, why: `payable due ${inv.due_date}, after week ${WEEKS}` }); continue; }
    if (!out.has(inv.currency)) out.set(inv.currency, Array.from({ length: WEEKS + 1 }, () => 0));
    out.get(inv.currency)![week]! += c;
  }
  for (const c of out.keys()) if (!cash.some((x) => x.currency === c)) cash.push({ currency: c, cents: 0, floor_cents: 0 });
  const weeks = Array.from({ length: WEEKS }, (_, k) => ({ week: k + 1, from: addDays(today, k * 7), to: addDays(today, k * 7 + 6), rows: [] as { currency: string; in_cents: number; out_cents: number; closing_cents: number; below_floor: boolean }[] }));
  const currencies = cash.map((c) => {
    let bal = c.cents, min = c.cents, minWeek = 0, outAll = 0;
    const below: number[] = [];
    for (const w of weeks) {
      const o = out.get(c.currency)?.[w.week] ?? 0;
      bal -= o; outAll += o;
      w.rows.push({ currency: c.currency, in_cents: 0, out_cents: o, closing_cents: bal, below_floor: bal < 0 });
      if (bal < 0) below.push(w.week);
      if (bal < min) { min = bal; minWeek = w.week; }
    }
    return { currency: c.currency, opening_cents: c.cents, in_cents: 0, out_cents: outAll, closing_cents: bal, min_closing_cents: min, min_week: minWeek, floor_cents: 0, below_floor_weeks: below };
  });
  return {
    generated_at: now.toISOString(), as_of: today, money: "test money (Airwallex sandbox)",
    cash,
    forecast: { opening_source: "the stand-in bank's balances per currency (test money; a payment made only at the Airwallex sandbox is not taken off them)", weeks, currencies, excluded },
    fx: {
      threshold_eur_cents: null,
      exposures: currencies.map((c) => ({ currency: c.currency, min_closing_cents: c.min_closing_cents, min_week: c.min_week, floor_cents: 0, shortfall_cents: Math.max(0, -c.min_closing_cents), spare_cents: Math.max(0, c.min_closing_cents), eur_cents: c.currency === "EUR" ? c.opening_cents : null, decision: c.min_closing_cents < 0 ? "no_threshold" : "none" })),
      proposals: [],
    },
    source: "Purser Cloud's own records: the engine's stand-in bank (test money) and the invoices on file not yet paid; no runner pushed",
    approval: "A conversion is approved with the CFO's passkey, through Purser's approval flow; this page approves nothing.",
  };
}
