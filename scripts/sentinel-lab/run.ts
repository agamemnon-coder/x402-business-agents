// One run of the laboratory over a set of firms, and its sums. Pure apart from the time it takes: scripts/sentinel-lab/main.ts
// shares the firms out over the machine's cores and writes the record.

import type { Fact } from "../../src/guard/watch/facts.js";
import { ATTACKS, type AttackKind } from "./attacks.js";
import { attacked, casesOf, quietToday, quietWatch, waits, type Attacked, type Guard, type Waits } from "./measure.js";
import { honestRows, listed, type Listed } from "./look.js";
import { END, MEASURED, makeFirm, START, type FirmKind } from "./world.js";

/** The firms the rules were tuned on, and once measured on (docs/evidence/sentinel-lab-first.json). The seed after it was measured once too (sentinel-lab-second.json), and the one after that (sentinel-lab-third.json). */
export const TUNE_SEED = 20261224;
/** Firms nobody had looked at when the rules were fixed again. */
export const SEED = 20261227;
export const FIRMS = 1400;
export const ATTACKS_PER_FIRM = 4;
export const GUARDS: readonly Guard[] = ["rows", "whole", "watch", "joined"];

export interface FirmResult { firm: string; kind: FirmKind; facts: number; quiet: Record<Guard | "first_year", { alarms: number; stops: number; /** Messages when a person lifts every calm stop before the next morning. */ lifted?: number }>; leads: Record<string, number>; waits: Partial<Record<Guard, Waits>>; attacks: Record<Guard, Attacked[]>; look?: { shown: number[]; more: number; listed: Listed[] } }

/** The facts of a ledger that does not say who typed a bill in: every payment is an agent's. */
export const unsigned = (xs: readonly Fact[]): Fact[] => xs.map((x) => (x.t === "payment" ? { ...x, by: null, agent: x.agent ?? "payer" } : x));

export function runFirm(i: number, o: { seed?: number; messy?: number; guards?: readonly Guard[]; attacks?: number; split?: "tune" | "held-out" | "all"; /** As a ledger that does not say who typed a payment in. */ nobody?: boolean; /** The monthly list too. */ look?: boolean } = {}): FirmResult | null {
  const seed = o.seed ?? SEED, guards = o.guards ?? GUARDS, made = makeFirm(seed, i, o.messy ?? 1), hide = (xs: Fact[]) => (o.nobody ? unsigned(xs) : xs), f = { ...made, facts: hide(made.facts) };
  if (o.split && o.split !== "all" && f.heldOut !== (o.split === "held-out")) return null;
  const none = { alarms: 0, stops: 0 }, waited: FirmResult["waits"] = {}, quiet: FirmResult["quiet"] = { rows: none, whole: none, watch: none, joined: none, first_year: none }, leads: Record<string, number> = {};
  const count = (xs: readonly { stop: boolean }[]) => ({ alarms: xs.length, stops: xs.filter((a) => a.stop).length });
  for (const g of guards) {
    if (g === "joined") continue;
    if (g !== "watch") { const xs = quietToday(f, g).alarms; quiet[g] = count(xs); waited[g] = waits(f, xs); continue; }
    const all = quietWatch(f, START).alarms, second = all.filter((a) => a.at >= MEASURED);
    quiet.watch = count(second); quiet.first_year = count(all.filter((a) => a.at < MEASURED));
    for (const a of second) leads[a.lead] = (leads[a.lead] ?? 0) + 1;
  }
  if (guards.includes("joined")) {
    // One message to the owners in a pass, whatever it found (src/guard/plan.ts playbook).
    const w = quietWatch(f, MEASURED), both = [...w.alarms, ...quietToday(f, "rows", MEASURED, END, w.ordinary).alarms], at = (xs: typeof both) => new Set(xs.map((a) => a.at)).size;
    quiet.joined = { alarms: at(both.filter((a) => a.message)), stops: at(both.filter((a) => a.stop)), lifted: at(both.filter((a) => a.message && !a.morning)) };
    waited.joined = waits(f, both);
  }
  const cases = casesOf(f, i, seed, o.attacks ?? ATTACKS_PER_FIRM).map((c) => ({ ...c, laid: { ...c.laid, facts: hide(c.laid.facts) } }));
  return { firm: f.id, kind: f.kind, facts: f.facts.length, quiet, leads, waits: waited, attacks: attacked(cases, guards), ...(o.look ? { look: { ...honestRows(f), listed: cases.map((c) => listed(c.firm, c.laid)) } } : {}) };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; };

export interface Caught { attacks: number; told: number; stopped: number; median_hours_to_first_word: number | null; money_at_risk_eur: number; paid_with_stops_only: number; paid_if_a_pause_never_ended: number; paid_when_told_people_act_in_a_day: number }
/** Shares, but for the count and the money. */
export function caught(xs: readonly Attacked[]): Caught {
  const total = xs.reduce((a, x) => a + x.total, 0), share = (n: number, of: number) => (of ? r3(n / of) : 0), hours = mid(xs.flatMap((x) => (x.hours === null ? [] : [x.hours])));
  return { attacks: xs.length, told: share(xs.filter((x) => x.told).length, xs.length), stopped: share(xs.filter((x) => x.stopped).length, xs.length), median_hours_to_first_word: hours === null ? null : r3(hours), money_at_risk_eur: Math.round(total / 100), paid_with_stops_only: share(xs.reduce((a, x) => a + x.lostStops, 0), total), paid_if_a_pause_never_ended: share(xs.reduce((a, x) => a + x.lostPaused, 0), total), paid_when_told_people_act_in_a_day: share(xs.reduce((a, x) => a + x.lostTold, 0), total) };
}

export interface Quietness { false_alarms_per_firm_per_month: number; false_stops_per_firm_per_month: number; firms_over_one_a_month: number; worst_firm_per_month: number; if_calm_stops_are_lifted_the_same_day?: { false_alarms_per_firm_per_month: number; firms_over_one_a_month: number } }
export function quietness(rs: readonly FirmResult[], g: Guard | "first_year"): Quietness {
  const per = rs.map((r) => r.quiet[g].alarms / 12), lifted = rs.map((r) => (r.quiet[g].lifted ?? r.quiet[g].alarms) / 12);
  return { false_alarms_per_firm_per_month: r3(per.reduce((a, b) => a + b, 0) / rs.length), false_stops_per_firm_per_month: r3(rs.reduce((a, r) => a + r.quiet[g].stops, 0) / 12 / rs.length), firms_over_one_a_month: r3(per.filter((x) => x > 1).length / rs.length), worst_firm_per_month: r3(Math.max(...per)), ...(g === "joined" ? { if_calm_stops_are_lifted_the_same_day: { false_alarms_per_firm_per_month: r3(lifted.reduce((a, b) => a + b, 0) / rs.length), firms_over_one_a_month: r3(lifted.filter((x) => x > 1).length / rs.length) } } : {}) };
}
/** What honest payments wait for the guard's stops, when a person lifts each at noon the next working day, and when nobody ever lifts a pause. */
export function waiting(rs: readonly FirmResult[], g: Guard): Record<string, number | null> {
  const ws = rs.flatMap((r) => r.waits[g] ?? []), hours = ws.flatMap((w) => w.hours), n = ws.reduce((a, w) => a + w.payments, 0);
  return { pauses_of_an_agent_per_firm_per_month: r3(ws.reduce((a, w) => a + w.pauses, 0) / 12 / ws.length), of_which_told_only_the_next_morning: r3(ws.reduce((a, w) => a + w.unsaid, 0) / 12 / ws.length), honest_payments_that_wait: r3(hours.length / n), median_hours_they_wait: mid(hours), hours_waited_per_honest_payment: r3(hours.reduce((a, b) => a + b, 0) / n), honest_payments_stuck_if_a_pause_never_ended: r3(ws.reduce((a, w) => a + w.stuck, 0) / n) };
}
export const byKind = (rs: readonly FirmResult[], g: Guard): Partial<Record<AttackKind, Caught>> => Object.fromEntries(ATTACKS.map((k) => [k, caught(rs.flatMap((r) => r.attacks[g].filter((a) => a.kind === k)))]).filter(([, c]) => (c as Caught).attacks > 0));

/** In how many attack kinds `a` lets more of the money be paid than `b`, counting stops only. The kinds are not named. */
export const worseKinds = (rs: readonly FirmResult[], a: Guard, b: Guard, how: "lostStops" | "lostPaused" = "lostStops"): number => {
  const paid = (g: Guard, k: AttackKind) => rs.reduce((n, r) => n + r.attacks[g].reduce((m, x) => m + (x.kind === k ? x[how] : 0), 0), 0);
  return ATTACKS.filter((k) => paid(a, k) > paid(b, k)).length;
};
