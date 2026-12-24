// Seeded chance for the laboratory: the same seed gives the same firms, everywhere.
import { mulberry32 } from "../../src/fraudmodel/model.js";

export interface Rand { (): number; int(a: number, b: number): number; pick<T>(xs: readonly T[]): T; chance(p: number): boolean; normal(): number; log(median: number, sigma: number): number; poisson(mean: number): number }

/** A stream of its own for each name, so adding a draw in one place moves no other. */
export function rand(...name: (string | number)[]): Rand {
  let h = 0x811c9dc5;
  for (const c of name.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  const f = mulberry32((h ^ (h >>> 15)) >>> 0);
  f();
  const r = (() => f()) as Rand;
  r.int = (a, b) => a + Math.floor(f() * (b - a + 1));
  r.pick = (xs) => xs[Math.floor(f() * xs.length)]!;
  r.chance = (p) => f() < p;
  r.normal = () => Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(2 * Math.PI * f());
  r.log = (median, sigma) => median * Math.exp(sigma * r.normal());
  r.poisson = (mean) => { const l = Math.exp(-mean); let k = 0, p = f(); while (p > l) { k++; p *= f(); } return k; };
  return r;
}
