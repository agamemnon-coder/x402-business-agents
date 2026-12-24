// One run of the laboratory over a set of firms, and its sums. Pure apart from the time it takes: scripts/sentinel-lab/main.ts
// shares the firms out over the machine's cores and writes the record.

import type { Fact } from "../../src/guard/watch/facts.js";
import { ATTACKS, type AttackKind } from "./attacks.js";
import { attacked, casesOf, quietToday, quietWatch, type Attacked, type Guard } from "./measure.js";
import { END, MEASURED, makeFirm, START, type FirmKind } from "./world.js";

export const SEED = 20261224;
export const FIRMS = 1400;
export const ATTACKS_PER_FIRM = 4;
export const GUARDS: readonly Guard[] = ["rows", "whole", "watch", "joined"];

export interface FirmResult { firm: string; kind: FirmKind; facts: number; quiet: Record<Guard | "first_year", { alarms: number; stops: number }>; leads: Record<string, number>; attacks: Record<Guard, Attacked[]> }

export function runFirm(i: number, o: { seed?: number; messy?: number; guards?: readonly Guard[]; attacks?: number; split?: "tune" | "held-out" | "all"; /** As a ledger that does not say who typed a payment in. */ nobody?: boolean } = {}): FirmResult | null {
  const seed = o.seed ?? SEED, guards = o.guards ?? GUARDS, made = makeFirm(seed, i, o.messy ?? 1), hide = (xs: Fact[]) => (o.nobody ? xs.map((x) => (x.t === "payment" ? { ...x, by: null, agent: x.agent ?? "payer" } : x)) : xs), f = { ...made, facts: hide(made.facts) };
  if (o.split && o.split !== "all" && f.heldOut !== (o.split === "held-out")) return null;
  const none = { alarms: 0, stops: 0 }, quiet: FirmResult["quiet"] = { rows: none, whole: none, watch: none, joined: none, first_year: none }, leads: Record<string, number> = {};
  const count = (xs: readonly { stop: boolean }[]) => ({ alarms: xs.length, stops: xs.filter((a) => a.stop).length });
  for (const g of guards) {
    if (g === "joined") continue;
    if (g !== "watch") { quiet[g] = count(quietToday(f, g).alarms); continue; }
    const all = quietWatch(f, START).alarms, second = all.filter((a) => a.at >= MEASURED);
    quiet.watch = count(second); quiet.first_year = count(all.filter((a) => a.at < MEASURED));
    for (const a of second) leads[a.lead] = (leads[a.lead] ?? 0) + 1;
  }
  if (guards.includes("joined")) { const rest = count(quietToday(f, "rows", MEASURED, END, true).alarms); quiet.joined = { alarms: quiet.watch.alarms + rest.alarms, stops: quiet.watch.stops + rest.stops }; }
  return { firm: f.id, kind: f.kind, facts: f.facts.length, quiet, leads, attacks: attacked(casesOf(f, i, seed, o.attacks ?? ATTACKS_PER_FIRM).map((c) => ({ ...c, laid: { ...c.laid, facts: hide(c.laid.facts) } })), guards) };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; };

export interface Caught { attacks: number; told: number; stopped: number; median_hours_to_first_word: number | null; money_at_risk_eur: number; paid_with_stops_only: number; paid_when_told_people_act_in_a_day: number }
/** Shares, but for the count and the money. */
export function caught(xs: readonly Attacked[]): Caught {
  const total = xs.reduce((a, x) => a + x.total, 0), share = (n: number, of: number) => (of ? r3(n / of) : 0), hours = mid(xs.flatMap((x) => (x.hours === null ? [] : [x.hours])));
  return { attacks: xs.length, told: share(xs.filter((x) => x.told).length, xs.length), stopped: share(xs.filter((x) => x.stopped).length, xs.length), median_hours_to_first_word: hours === null ? null : r3(hours), money_at_risk_eur: Math.round(total / 100), paid_with_stops_only: share(xs.reduce((a, x) => a + x.lostStops, 0), total), paid_when_told_people_act_in_a_day: share(xs.reduce((a, x) => a + x.lostTold, 0), total) };
}

export interface Quietness { false_alarms_per_firm_per_month: number; false_stops_per_firm_per_month: number; firms_over_one_a_month: number; worst_firm_per_month: number }
export function quietness(rs: readonly FirmResult[], g: Guard | "first_year"): Quietness {
  const per = rs.map((r) => r.quiet[g].alarms / 12);
  return { false_alarms_per_firm_per_month: r3(per.reduce((a, b) => a + b, 0) / rs.length), false_stops_per_firm_per_month: r3(rs.reduce((a, r) => a + r.quiet[g].stops, 0) / 12 / rs.length), firms_over_one_a_month: r3(per.filter((x) => x > 1).length / rs.length), worst_firm_per_month: r3(Math.max(...per)) };
}
export const byKind = (rs: readonly FirmResult[], g: Guard): Partial<Record<AttackKind, Caught>> => Object.fromEntries(ATTACKS.map((k) => [k, caught(rs.flatMap((r) => r.attacks[g].filter((a) => a.kind === k)))]).filter(([, c]) => (c as Caught).attacks > 0));
