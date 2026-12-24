// The question "would a small model do better than the points?", asked fairly: the same signs (src/guard/watch/watch.ts),
// but with weights learned by logistic regression on the tuning firms instead of points a person can read. Both are then
// set to the same number of false alarms on the tuning firms and compared on the held-out ones. The model is only
// measured here: the watch does not use it (docs/security/sentinel-lab.md says why).

import { Watch, type Seen } from "../../src/guard/watch/watch.js";
import { casesOf } from "./measure.js";
import { ATTACKS_PER_FIRM } from "./run.js";
import { MEASURED, type Firm } from "./world.js";

/** One payment as the model reads it: which signs it showed, each at its points. */
export interface Row { x: string[]; points: number; /** Which attack it belongs to, or null for an honest one. */ attack: string | null }
const DAY = 86_400_000;
const row = (seen: readonly Seen[], attack: string | null): Row => ({ x: seen.map((s) => `${s.sign}@${s.points}`).sort(), points: seen.reduce((a, s) => a + s.points, 0), attack });

/** Every payment of the firm's second year with a sign on it, and every payment of its attacks (one without a sign can be seen by neither side). */
export function rowsOfFirm(f: Firm, index: number, seed: number): { rows: Row[]; months: number } {
  const w = new Watch(), rows: Row[] = [];
  for (const x of f.facts) { if (x.t === "payment" && Date.parse(x.at) >= MEASURED) { const s = w.signs(x).seen; if (s.length) rows.push(row(s, null)); } w.see(x); }
  for (const c of casesOf(f, index, seed, ATTACKS_PER_FIRM)) {
    const a = new Watch(), first = Date.parse(c.laid.facts[0]!.at), last = Date.parse(c.laid.facts[c.laid.facts.length - 1]!.at) + DAY;
    for (const x of f.facts) { if (Date.parse(x.at) >= first) break; a.see(x); }
    const during = [...f.facts.filter((x) => { const t = Date.parse(x.at); return t >= first && t < last; }), ...c.laid.facts].sort((p, q) => (p.at < q.at ? -1 : p.at > q.at ? 1 : p.id < q.id ? -1 : 1));
    for (const x of during) { if (x.t === "payment" && x.id.startsWith("X-")) rows.push(row(a.signs(x).seen, `${f.id}:${c.laid.kind}`)); a.see(x); }
  }
  return { rows, months: 12 };
}

/** Same rows once, with how often: honest life repeats itself. */
function weighed(rows: readonly Row[]): { x: string[]; honest: number; attack: number }[] {
  const m = new Map<string, { x: string[]; honest: number; attack: number }>();
  for (const r of rows) { const k = r.x.join(), e = m.get(k) ?? { x: r.x, honest: 0, attack: 0 }; if (r.attack) e.attack++; else e.honest++; m.set(k, e); }
  return [...m.values()];
}

/** Logistic regression by plain gradient steps with a little shrinking; deterministic. */
export function fit(rows: readonly Row[], steps = 1500): { bias: number; w: Map<string, number> } {
  const data = weighed(rows.filter((r) => r.x.length)), n = data.reduce((a, d) => a + d.honest + d.attack, 0), w = new Map<string, number>(), g2 = new Map<string, number>();
  let bias = -3, b2 = 0;
  for (let s = 0; s < steps; s++) {
    const g = new Map<string, number>();
    let gb = 0;
    for (const d of data) {
      const z = d.x.reduce((a, k) => a + (w.get(k) ?? 0), bias), p = 1 / (1 + Math.exp(-z)), e = (p * (d.honest + d.attack) - d.attack) / n;
      gb += e;
      for (const k of d.x) g.set(k, (g.get(k) ?? 0) + e);
    }
    b2 += gb * gb; bias -= (0.3 * gb) / Math.sqrt(b2 + 1e-12);
    for (const [k, v] of g) { const d = v + 1e-5 * (w.get(k) ?? 0), q = (g2.get(k) ?? 0) + d * d; g2.set(k, q); w.set(k, (w.get(k) ?? 0) - (0.3 * d) / Math.sqrt(q + 1e-12)); }
  }
  return { bias, w };
}
export const score = (m: { bias: number; w: Map<string, number> }, r: Row) => (r.x.length ? r.x.reduce((a, k) => a + (m.w.get(k) ?? 0), m.bias) : -Infinity);

/** The lowest score at which honest payments pass at most `perMonth` a firm-month. */
export function cut(rows: readonly Row[], value: (r: Row) => number, months: number, perMonth: number): number {
  const s = rows.filter((r) => !r.attack).map(value).sort((a, b) => b - a), k = Math.floor(perMonth * months);
  return k >= s.length ? -Infinity : s[k]! + 1e-9;
}
/** False alarms a firm-month, and the share of attacks with at least one payment at or over the cut. */
export function judge(rows: readonly Row[], value: (r: Row) => number, at: number, months: number): { false_alarms: number; attacks_seen: number } {
  const all = new Set<string>(), seen = new Set<string>();
  let wrong = 0;
  for (const r of rows) { const hit = value(r) >= at; if (!r.attack) { if (hit) wrong++; } else { all.add(r.attack); if (hit) seen.add(r.attack); } }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { false_alarms: r3(wrong / months), attacks_seen: r3(seen.size / all.size) };
}
