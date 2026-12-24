// What the monthly look at suppliers (src/guard/watch/look.ts) puts in front of a person who really looks, on the first
// of every month. It measures being ON the list, never being caught: whether the person sees it is not measured. As if
// every payment was paid, so that no stop helps the list.

import type { Fact } from "../../src/guard/watch/facts.js";
import { supplierLook, type KnownAnswer, type LookRow } from "../../src/guard/watch/look.js";
import { replacing } from "./attacks.js";
import { END, MEASURED, type Firm } from "./world.js";

const DAY = 86_400_000;
export const LOOKS: readonly number[] = Array.from({ length: 12 }, (_, i) => (i === 11 ? END : Date.UTC(new Date(MEASURED).getUTCFullYear(), i + 1, 1)));
const at = (f: Fact) => Date.parse(f.at);

/** What an owner sees who looks every month and says "I know them" to every supplier of `mine`: those rows then stay off as the answer says. */
function year(facts: readonly Fact[], mine: (supplier: string, t: number) => boolean): { at: number; rows: LookRow[]; more: number }[] {
  const known = new Map<string, KnownAnswer>();
  return LOOKS.map((t) => {
    const l = supplierLook({ facts, now: new Date(t), known: [...known.values()] });
    for (const r of l.rows) if (mine(r.supplier, t)) known.set(r.supplier, { supplier: r.supplier, own: false, unvalued: r.unvalued, until: new Date(t + 365 * DAY).toISOString(), reasons: r.reasons, paid_cents: r.paid_cents });
    return { at: t, rows: l.rows, more: l.more };
  });
}

/** The rows an honest firm gets per look, and the rows that did not fit in the list. */
export const honestRows = (firm: Firm): { shown: number[]; more: number } => { const ls = year(firm.facts, () => true); return { shown: ls.map((l) => l.rows.length), more: ls.reduce((a, l) => a + l.more, 0) }; };

export interface Listed {
  /** Looks after the first payment of the fraud: with none, the list had no chance. */
  looks: number;
  /** Days from the first payment to the first look with one of its suppliers on the list; null when never. */
  days: number | null;
  /** The first look with it on the list where, without the fraud, it would not have been. */
  because: number | null;
}
export function listed(firm: Firm, laid: { facts: readonly Fact[]; loot: ReadonlyMap<string, number> }): Listed {
  const bad = laid.facts.filter((f) => laid.loot.has(f.id)), start = Math.min(...bad.map(at)), whose = new Set(bad.flatMap((f) => (f.t === "payment" ? [f.supplier] : [])));
  const all = [...replacing(firm, laid).facts, ...laid.facts].sort((a, b) => at(a) - at(b)), days = (t: number) => Math.round(((t - start) / DAY) * 10) / 10;
  const hit = (ls: ReturnType<typeof year>) => ls.filter((l) => l.at > start && l.rows.some((r) => whose.has(r.supplier))).map((l) => l.at);
  // The owner knows every supplier, and those of the fraud until it starts.
  const mine = (s: string, t: number) => !whose.has(s) || t <= start, seen = hit(year(all, mine)), anyway = new Set(hit(year(firm.facts, mine))), because = seen.find((t) => !anyway.has(t));
  return { looks: LOOKS.filter((t) => t > start).length, days: seen.length ? days(seen[0]!) : null, because: because === undefined ? null : days(because) };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; };
export interface OnList { attacks: number; with_a_look_after_the_start: number; on_the_list: number; on_the_list_because_of_it: number; median_days_to_the_list: number | null }
/** Shares of the attacks that had at least one look after their start. */
export function onList(xs: readonly Listed[]): OnList {
  const had = xs.filter((x) => x.looks > 0), share = (n: number) => (had.length ? r3(n / had.length) : 0);
  return { attacks: xs.length, with_a_look_after_the_start: had.length, on_the_list: share(had.filter((x) => x.days !== null).length), on_the_list_because_of_it: share(had.filter((x) => x.because !== null).length), median_days_to_the_list: mid(had.flatMap((x) => (x.because === null ? [] : [x.because]))) };
}
