// The Finder, part 2: what the invoices of one company say together (docs/finder.md). Plain code over the facts of each
// document (./facts.ts), in integer cents, each finding with the exact invoices it rests on. When a finding is not
// certain it says so and why (`unsure`), and when a figure rests on fewer than three invoices it says that too. A wrong
// finding costs trust, so where the invoices leave a doubt that a person could not settle at a glance, nothing is found.
//
// It finds and nothing else: no status, no proposal and no check reads what comes out of here, and it is never given a
// bank account. An invoice Purser's checks stopped is not evidence of anything but that it arrived. Pure: no clock, no
// database, no model.

import { addDays, addMonths, thingOf, type Facts, type LineFact } from "./facts.js";

export type Kind = "price_up" | "twice" | "early_discount" | "credit" | "missing" | "renewal";
export interface Doc {
  id: string;
  /** The supplier as printed, for a person to read; `supplier`: its name folded, to compare by. */
  vendor: string;
  supplier: string;
  no: string;
  kind: "invoice" | "credit_note";
  /** The invoice's own date, or the day it came in where it has none that reads. */
  issue: string;
  received: string;
  currency: string;
  total: number;
  subtotal: number;
  /** out: stopped by the checks, or turned down: it arrived, and nothing else is taken from it. */
  state: "open" | "paid" | "out";
  /** Purser's own check asks a person whether it is a copy: it is not asked a second time here. */
  asked?: boolean;
  /** On a credit note: the number of the invoice it credits; "": it names none. */
  credits: string;
  /** Invoices a person already said this one is no copy of. */
  cleared: readonly string[];
  facts: Facts;
}

/** Why it says "looks like". */
export type Unsure = "words_changed" | "two_contracts" | "two_suppliers" | "no_period" | "no_invoice_named" | "big_step" | "maybe_ended" | "irregular_use" | "not_filed";
export interface Evidence { id: string; no: string; date: string; words: string; cents: number | null }
export interface Found {
  kind: Kind;
  /** What makes this finding this one, whatever day it is looked at: an answer is kept by it. */
  key: string;
  /** The kind and the supplier: two times "not this one" and the Finder stops asking (cloud/src/finder.ts). */
  scope: string;
  vendor: string;
  /** The other supplier, where two sell the same thing. */
  other?: string;
  currency: string;
  /** null: no euros belong to it (a missing invoice, a renewal). */
  cents: number | null;
  basis: "once" | "year" | null;
  unsure: Unsure[];
  /** How many invoices the figure rests on; under three the page says so. */
  rests_on: number;
  /** What it is about, as the invoice prints it. */
  what: string;
  /** The last day to act, where there is one. */
  by: string | null;
  /** The euros it counts, by what they are paid for, so two findings about the same euro count it once. */
  claims: { id: string; cents: number }[];
  detail: { from?: number; to?: number; since?: string; unit?: boolean; indexed?: boolean; variant?: "period" | "line" | "overlap" | "unused" | "promised"; month?: string; step?: number; on?: string | null; notice?: string | null; quote?: string; credited?: string; seen?: number };
  invoices: Evidence[];
  /** The paper that raises the doubt "not_filed": one that was not taken for an invoice, and the day it came. */
  paper?: { id: string; date: string };
}

/** A rise that costs less than this a year is not worth a person's time. */
export const MIN_YEAR_CENTS = 1000;
/** The same for something paid twice, or a credit. */
export const MIN_ONCE_CENTS = 500;
/** How far ahead a renewal or its notice day is told. */
export const RENEWAL_DAYS = 95;
/** A credit younger than this may still be on its way into the next invoice. */
const CREDIT_DAYS = 21;
const DAY = 86_400_000;
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const month = (d: string) => d.slice(0, 7);
const nth = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const ofNth = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
const median = (xs: readonly number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const group = <T>(xs: readonly T[], by: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) { const k = by(x), had = m.get(k); if (had) had.push(x); else m.set(k, [x]); } return m; };
const bare = (no: string) => { let b = work.bare.get(no); if (b === undefined) work.bare.set(no, b = no.toUpperCase().replace(/[^A-Z0-9]/g, "")); return b; };
const ev = (d: Doc, l?: Pick<LineFact, "words" | "cents"> | null, cents?: number | null): Evidence => ({ id: d.id, no: d.no, date: d.issue, words: l?.words ?? "", cents: cents !== undefined ? cents : l?.cents ?? d.total });

/** How often something is billed a year, from the days between its invoices; null: no steady rhythm. */
function perYear(days: readonly string[]): number | null {
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, i) => between(days[i]!, d)).filter((g) => g > 0);
  if (gaps.length < 2) return null;
  const g = median(gaps), steady = gaps.filter((x) => Math.abs(x - g) <= Math.max(4, g * 0.25)).length >= gaps.length * 0.7;
  if (!steady) return null;
  if (gaps.every((x) => x >= 27 && x <= 29) && gaps.length >= 4) return 13;
  for (const [lo, hi, n] of [[6, 8, 52], [13, 15, 26], [25, 36, 12], [55, 67, 6], [82, 100, 4], [170, 195, 2], [350, 380, 1]] as const) if (g >= lo && g <= hi) return n;
  return null;
}

interface Point { doc: Doc; line: LineFact; months: string[]; price: number; qty: number }

/**
 * What one run may cost, whatever a sender printed: every loop over pairs (of invoices, lines, credits, rows) pays here
 * for each step before it takes it. Too much for one part (one supplier, one kind of finding) and that part is left out
 * whole, never half; the run says so (`cut`), and the other suppliers are still compared, until the whole run is spent.
 */
const STEPS = { part: 6_000_000, all: 30_000_000 } as const, FOUND = { part: 200, claims: 1000, all: 10_000 } as const;
class TooMuch extends Error {}
const fresh = () => ({ steps: 0, limit: STEPS.all as number, claims: 0, most: FOUND.all as number, cut: false, words: new Map<string, readonly [Set<string>, string]>(), bare: new Map<string, string>() });
// One run's own count: compare() is one piece of plain code from start to end, and begins with a new one.
let work = fresh();
const spend = (n: number) => { work.steps += n; if (work.steps > work.limit) throw new TooMuch(); };
function within<T>(part: () => T[]): T[] {
  const before = work.claims;
  work.limit = Math.min(work.steps + STEPS.part, STEPS.all); work.most = Math.min(before + FOUND.claims, FOUND.all);
  // What is left out takes no room from the next one.
  try { return part(); } catch (e) { if (!(e instanceof TooMuch)) throw e; work.cut = true; work.claims = before; return []; }
}
/** One more finding: a part that finds hundreds found a sender's trick, not money. */
function tell(out: Found[], f: Found): void {
  work.claims += f.claims.length + 1;
  if (out.length >= FOUND.part || work.claims > work.most) throw new TooMuch();
  out.push(f);
}

/** The words two keys share; numbers and sizes must be the same in both. */
function alike(a: string, b: string): number {
  const [x, nx] = wordsOf(a), [y, ny] = wordsOf(b);
  spend(1 + x.size);
  if (nx !== ny) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both >= 1 ? both / (x.size + y.size - both) : 0;
}
function wordsOf(k: string): readonly [Set<string>, string] {
  const had = work.words.get(k);
  if (had) return had;
  const s = new Set(k.split(" ")), made = [s, [...s].filter((t) => /\d/.test(t)).sort().join(" ")] as const;
  work.words.set(k, made);
  return made;
}

/** Each thing a supplier bills, over time: one series per key (and per contract, where one supplier has several side by side). */
function seriesOf(docs: readonly Doc[]): { key: string; name: string; points: Point[]; linked: boolean }[] {
  const raw = new Map<string, Point[]>();
  for (const doc of docs) for (const line of doc.facts.lines) {
    if (line.cents <= 0) continue;
    const months = line.months.length ? line.months : doc.facts.months, k = `${line.key}|${doc.facts.place}`;
    // Without a price per piece the line's amount is its price, by the month where it says how many months it bills.
    const price = line.unit ?? Math.round(line.cents / Math.max(1, line.unit === null && line.fixed ? months.length : 1));
    const p = { doc, line, months, price, qty: line.unit === null ? 1000 * (line.fixed ? Math.max(1, months.length) : 1) : line.qty ?? 1000 }, had = raw.get(k);
    if (had) had.push(p); else raw.set(k, [p]);
  }
  const out: { key: string; name: string; points: Point[]; linked: boolean }[] = [];
  for (const [key, points] of raw) {
    // The same words more than once on one invoice, or on contracts side by side: told apart by the contract, or left alone.
    const contracts = group(points, (p) => p.line.ref || p.doc.facts.contract), steady = [...contracts.values()].every((c) => new Set(c.map((p) => p.doc.id)).size >= 2);
    const split = contracts.size > 1 && steady ? [...contracts].map(([c, ps]) => [`${key}|${c}`, ps] as const) : [[key, points] as const];
    for (const [k, ps] of split) out.push({ key: k, name: key.split("|")[0]!, points: ps, linked: false });
  }
  // A description that changed a little when the price did: the new words begin right after the old ones stopped.
  const first = (s: { points: Point[] }) => s.points[0]!.doc.issue, last = (s: { points: Point[] }) => s.points.at(-1)!.doc.issue;
  out.sort((a, b) => first(a).localeCompare(first(b)));
  // Other words altogether count only where nearly each invoice bills that one thing, in a steady rhythm, at nearly the same price.
  const alone = (s: { points: Point[] }) => s.points.filter((p) => p.doc.facts.lines.length === 1).length >= s.points.length * 0.6, near = (a: Point, b: Point) => b.price >= a.price && b.price <= a.price * 1.15;
  const rhythm = (a: { points: Point[] }, b: { points: Point[] }) => { spend(10 * (a.points.length + b.points.length)); return alone(a) && alone(b) && perYear([...a.points, ...b.points].map((p) => p.doc.issue)) !== null; };
  // Every row against every later one: only where there are few enough to compare.
  if (out.length > SERIES_CAP) work.cut = true;
  else for (let i = 0; i < out.length; i++) for (;;) {
    const a = out[i]!, from = a.points.at(-1)!, rows = out.length - i;
    spend(rows);
    const next = out.slice(i + 1).filter((b) => first(b) > last(a) && b.name !== a.name && (b.points[0]!.line.unit === null) === (a.points[0]!.line.unit === null) && a.key.split("|")[1] === b.key.split("|")[1]
      && (alike(a.name, b.name) >= 0.5 || (a.points.length >= 3 && near(from, b.points[0]!) && rhythm(a, b))));
    const docsBetween = (b: { points: Point[] }) => (spend(docs.length), docs).filter((d) => d.issue > last(a) && d.issue < first(b)).length;
    if (next.length !== 1 || a.points.length < 2 || docsBetween(next[0]!) > 0) break;
    out[i] = { ...a, points: [...a.points, ...next[0]!.points], linked: true };
    out.splice(out.indexOf(next[0]!), 1);
  }
  return out;
}

const claim = (kind: "y" | "o", ...parts: string[]) => [kind, ...parts].join("|");

function priceUps(docs: readonly Doc[]): Found[] {
  const out: Found[] = [];
  for (const s of seriesOf(docs)) {
    const perDoc = [...group(s.points, (p) => p.doc.id).values()];
    // Two prices for the same words on one invoice: not one price that went up.
    if (perDoc.some((ps) => new Set(ps.map((p) => p.price)).size > 1)) continue;
    const pts = perDoc.map((ps) => ({ ...ps[0]!, qty: ps.reduce((n, p) => n + p.qty, 0) }));
    const runs: { price: number; pts: typeof pts }[] = [];
    for (const p of pts) { const r = runs.at(-1); if (r && r.price === p.price) r.pts.push(p); else runs.push({ price: p.price, pts: [p] }); }
    if (runs.length < 2 || runs.length > 4) continue;
    // A price that also went down, or a new one each time, is a market price or a use, not a rise.
    if (runs.some((r, i) => i > 0 && r.price <= runs[i - 1]!.price)) continue;
    const from = runs[0]!, to = runs.at(-1)!, counted = pts[0]!.line.unit !== null, fixed = pts.some((p) => p.line.fixed);
    if (runs.slice(0, -1).some((r) => r.pts.length < 2) && !(counted && (fixed || runs.length === 2))) continue;
    if (!counted && (from.pts.length < 2 || (to.pts.length < 2 && !fixed && !to.pts[0]!.doc.facts.indexed))) continue;
    const ratio = to.price / from.price;
    if (ratio < 1.004 || ratio > 2) continue;
    const delta = to.price - from.price, days = pts.map((p) => p.doc.issue), rate = perYear(days), latest = to.pts.slice(-3).map((p) => p.qty), end = days.at(-1)!;
    const recent = pts.filter((p) => p.doc.issue > addMonths(end, -12)), lastYear = recent.reduce((n, p) => n + p.qty, 0), usual = new Set(latest).size === 1 ? latest[0]! : recent.reduce((n, p) => n + p.qty, 0) / recent.length;
    const steadyUse = rate !== null && Math.max(...latest) <= Math.min(...latest) * 1.5;
    // Goods bought over (nearly) a whole year: what was really bought. A subscription, or a shorter time: its rhythm.
    const wholeYear = !fixed && between(days[0]!, end) >= 320, cents = Math.round(((steadyUse && !(wholeYear && new Set(pts.map((p) => p.qty)).size > 1) ? usual * rate : lastYear) * delta) / 1000);
    if (cents < MIN_YEAR_CENTS) continue;
    const last = to.pts[0]!, before = runs.at(-2)!.pts.at(-1)!, d = last.doc;
    tell(out, {
      kind: "price_up", key: `price_up|${d.supplier}|${s.name}|${s.key.split("|").slice(1).join("|")}|${to.price}`, scope: `price_up|${d.supplier}`, vendor: d.vendor, currency: d.currency, cents, basis: "year",
      unsure: [...(s.linked ? ["words_changed" as const] : []), ...(ratio > 1.4 ? ["big_step" as const] : []), ...(steadyUse ? [] : ["irregular_use" as const])],
      rests_on: pts.length, what: to.pts.at(-1)!.line.words, by: null, claims: [{ id: claim("y", d.supplier, s.name), cents }],
      detail: { from: from.price, to: to.price, since: runs[1]!.pts[0]!.doc.issue, unit: counted && pts.some((p) => p.qty !== 1000), indexed: runs.slice(1).some((r) => r.pts[0]!.doc.facts.indexed) },
      invoices: [ev(before.doc, before.line, before.price), ...runs.slice(1).map((r) => ev(r.pts[0]!.doc, r.pts[0]!.line, r.price))].slice(0, 5),
    });
  }
  return [...out, ...onTop(docs)];
}

/** An indexation billed on a line of its own beside the old price, from one invoice on. */
function onTop(docs: readonly Doc[]): Found[] {
  const at = docs.findIndex((d) => d.facts.lines.some((l) => l.key === "indexering" && l.cents > 0)), since = docs.slice(at), rate = perYear(docs.map((d) => d.issue));
  const base = since[0]?.facts.lines.find((l) => l.fixed && l.key !== "indexering"), lines = since.map((d) => d.facts.lines.find((l) => l.key === "indexering"));
  const add = lines[0]?.cents ?? 0;
  // The same amount on every invoice since, and at least two before without it: not a settlement of one time.
  if (at < 2 || since.length < 2 || rate === null || !base || add <= 0 || lines.some((l) => l?.cents !== add) || add * rate < MIN_YEAR_CENTS) return [];
  const d = since[0]!, before = docs[at - 1]!, cents = add * rate, to = base.cents + add;
  return [{
    kind: "price_up", key: `price_up|${d.supplier}|${base.key}|on top|${to}`, scope: `price_up|${d.supplier}`, vendor: d.vendor, currency: d.currency, cents, basis: "year", unsure: [], rests_on: docs.length, what: since.at(-1)!.facts.lines.find((l) => l.key === base.key)?.words ?? base.words, by: null,
    claims: [{ id: claim("y", d.supplier, base.key), cents }], detail: { from: base.cents, to, since: d.issue, unit: false, indexed: true }, invoices: [ev(before, before.facts.lines.find((l) => l.key === base.key) ?? base), ev(d, lines[0])],
  }];
}

/** Whether a credit note of this supplier already puts an invoice, or this amount on it, right. */
function putRight(credits: readonly Doc[], d: Doc, cents: number): boolean {
  spend(credits.length);
  const since = addDays(d.issue, -3);
  return credits.some((c) => c.issue >= since && ((!!c.credits && bare(c.credits) === bare(d.no)) || (!c.credits && [c.total, c.subtotal].some((x) => Math.abs(x - cents) <= 1 || Math.abs(x - d.total) <= 1))));
}

function twice(docs: readonly Doc[], credits: readonly Doc[], today: string): Found[] {
  const out: Found[] = [];
  interface Hit { a: Doc; b: Doc; lines: LineFact[]; variant: "period" | "line"; unsure: Unsure[]; months: string[] }
  const hits = new Map<string, Hit>();
  const add = (a: Doc, b: Doc, line: LineFact, variant: "period" | "line", unsure: Unsure[], months: string[]) => {
    const k = `${a.id}|${b.id}`, h = hits.get(k) ?? { a, b, lines: [], variant, unsure: [], months: [] };
    spend(10 + h.lines.length + 4 * months.length);
    if (hits.size > FOUND.part) throw new TooMuch();
    hits.set(k, { ...h, lines: [...h.lines, line], unsure: [...new Set([...h.unsure, ...unsure])], months: [...new Set([...h.months, ...months])].sort() });
  };
  const streams = new Map<string, { a: LineFact; b: LineFact; ca: string; cb: string; pairs: [Doc, Doc][] }>();
  // Most pairs share no amount and no price: they are passed over before their lines are laid side by side.
  const marks = new Map(docs.map((d) => [d.id, new Set(d.facts.lines.flatMap((l) => [`c${l.cents}`, ...(l.unit === null ? [] : [`u${l.unit}`])]))]));
  // Each line's months and days as one text, made once.
  const texts = new Map<readonly string[], string>(), text = (xs: readonly string[]) => { let t = texts.get(xs); if (t === undefined) texts.set(xs, t = xs.join()); return t; };
  for (const [i, a] of docs.entries()) for (const b of docs.slice(i + 1)) {
    spend(1);
    if (![...marks.get(a.id)!].some((m) => marks.get(b.id)!.has(m))) continue;
    if (a.asked || b.asked || a.cleared.includes(b.id) || b.cleared.includes(a.id)) continue;
    // Another place, car or meter is another thing; so is another participant or policy.
    if (a.facts.place !== b.facts.place || a.facts.who !== b.facts.who) continue;
    spend(a.facts.jobs.length * b.facts.jobs.length + a.facts.lines.length + b.facts.lines.length);
    const taken = new Set<LineFact>(), slip = a.facts.jobs.some((j) => b.facts.jobs.includes(j));
    /** Of several lines with the same words, the one for the same months or day. */
    const best = (x: LineFact, of: LineFact[], d: Doc) => of.find((l) => l.job === x.job && text(l.months.length ? l.months : d.facts.months) === text(x.months.length ? x.months : a.facts.months) && text(l.days) === text(x.days)) ?? of.find((l) => !!x.job && l.job === x.job) ?? of[0];
    // The whole invoice again for the same printed stretch: the same lines, amounts and months.
    const said = (d: Doc) => d.facts.lines.map((l) => `${l.key}|${l.cents}|${l.job}`).sort().join("\n"), stretch = a.facts.months.length > 0 && text(a.facts.months) === text(b.facts.months) && (a.facts.span === b.facts.span || !a.facts.span || !b.facts.span);
    if (stretch && a.facts.lines.length > 1 && a.total === b.total && a.facts.lines.length === b.facts.lines.length && (spend(20 * a.facts.lines.length), true) && (a.facts.contract === b.facts.contract) && said(a) === said(b) && a.facts.jobs.join() === b.facts.jobs.join()) { for (const x of a.facts.lines) if (x.cents > 0) add(a, b, x, "period", [], a.facts.months); continue; }
    for (const x of a.facts.lines) {
      if (x.cents <= 0) continue;
      spend(b.facts.lines.length);
      // A month of its own, and again inside a quarter: the same price, for exactly as many more months.
      const mine = x.months.length ? x.months : a.facts.months, longer = x.fixed && x.unit !== null && mine.length ? b.facts.lines.find((l) => !taken.has(l) && l.key === x.key && l.unit === x.unit && l.fixed && (l.ref || b.facts.contract) === (x.ref || a.facts.contract)
        && ((m) => m.length > mine.length && (spend(mine.length * m.length), true) && mine.every((k) => m.includes(k)) && l.cents * mine.length === x.cents * m.length)(l.months.length ? l.months : b.facts.months)) : undefined;
      if (longer) { taken.add(longer); add(a, b, x, "period", [], mine); continue; }
      const both = b.facts.lines.filter((l) => !taken.has(l) && l.cents === x.cents), y = best(x, both.filter((l) => l.key === x.key), b)
        // The same job or stretch of days in nearly the same words.
        ?? both.find((l) => ((!!x.job && x.job === l.job) || (x.days.length > 1 && text(x.days) === text(l.days))) && alike(l.key, x.key) >= 0.6);
      if (!y) continue;
      if (slip && y.key === x.key && !x.job && !y.job) { taken.add(y); add(a, b, x, "line", [], []); continue; }
      const other = y.key === x.key ? [] : ["words_changed" as const];
      const ma = x.months.length ? x.months : a.facts.months, mb = y.months.length ? y.months : b.facts.months;
      spend(ma.length * mb.length + x.days.length * y.days.length);
      const same = ma.filter((m) => mb.includes(m));
      const days = x.days.filter((d) => y.days.includes(d)), otherDay = x.days.length > 0 && y.days.length > 0 && !days.length;
      const ra = x.ref || a.facts.contract, rb = y.ref || b.facts.contract, job = !!x.job && x.job === y.job, days2 = days.length > 0 && text(x.days) === text(y.days);
      if (!job && !days2 && (x.fixed || (same.length && x.months.length && y.months.length))) {
        if (!same.length || otherDay) continue;
        if (ra && rb && ra !== rb) { const k = `${a.supplier}|${x.key}|${[ra, rb].sort().join("|")}`, s = streams.get(k) ?? { a: x, b: y, ca: ra, cb: rb, pairs: [] }; s.pairs.push([a, b]); streams.set(k, s); continue; }
        // All its months again, not a longer period that takes in a shorter one at another price.
        if (same.length !== Math.max(ma.length, mb.length)) continue;
        taken.add(y); add(a, b, x, "period", [...other, ...(x.months.length || a.facts.months.length ? [] : ["no_period" as const])], same);
      } else if ((job || days2) && !otherDay && !(x.job && y.job && !job)) { taken.add(y); add(a, b, x, "line", other, []); }
    }
  }
  for (const h of hits.values()) {
    spend(h.a.facts.lines.length * h.b.facts.lines.length);
    // What was paid too much is paid with its VAT.
    const vat = h.b.subtotal > 0 ? h.b.total / h.b.subtotal : 1, part = h.lines.map((l) => Math.round(l.cents * vat));
    // All of one invoice stands on the other: that invoice was paid for nothing, deposits and two rates of VAT included.
    const whole = [h.a, h.b].find((d) => d.total > 0 && d.facts.lines.filter((l) => l.cents > 0).length === h.lines.length && d.facts.lines.every((l) => (d === h.a ? h.b : h.a).facts.lines.some((o) => o.key === l.key && o.cents === l.cents && o.job === l.job)));
    const plain = part.reduce((n, c) => n + c, 0), cents = whole ? whole.total : plain, gross = whole && plain > 0 ? part.map((c, i) => (i ? Math.round((c * cents) / plain) : cents - part.slice(1).reduce((n, x) => n + Math.round((x * cents) / plain), 0))) : part;
    if (cents < MIN_ONCE_CENTS || putRight(credits, h.a, cents) || putRight(credits, h.b, cents)) continue;
    if (h.b.facts.deducted.some((d) => Math.abs(d.cents - cents) <= 1)) continue;
    tell(out, {
      kind: "twice", key: `twice|${h.a.supplier}|${h.a.id}|${h.b.id}`, scope: `twice|${h.a.supplier}`, vendor: h.a.vendor, currency: h.a.currency, cents, basis: "once", unsure: h.unsure, rests_on: 2,
      what: h.lines[0]!.words, by: null, claims: h.lines.map((l, i) => ({ id: claim("o", h.a.supplier, l.key, l.ref, h.variant === "period" ? h.months.join(",") : `${l.job}${l.days.join(",")}`), cents: gross[i]! })),
      detail: { variant: h.variant, ...(h.months[0] ? { month: h.months[0] } : {}), seen: h.lines.length }, invoices: [ev(h.a, h.lines[0], cents), ev(h.b, h.lines[0], cents)],
    });
  }
  // Two contracts for the same words, side by side for months.
  for (const [k, s] of streams) {
    spend(s.pairs.length + docs.length);
    const seen = [...new Set(s.pairs.map(([x, y]) => month(x.issue < y.issue ? y.issue : x.issue)))], last = s.pairs.at(-1)!;
    const days = [...new Set(s.pairs.flat().filter((d) => d.facts.lines.some((l) => l.key === s.a.key && (l.ref || d.facts.contract) === s.ca)).map((d) => d.issue))].sort(), rate = perYear(days);
    if (seen.length < 2 || rate === null || between(last[1].issue, today) > 370 / rate + 30) continue;
    const cents = s.a.cents * rate;
    tell(out, {
      kind: "twice", key: `twice|${k}`, scope: `twice|${last[0].supplier}`, vendor: last[0].vendor, currency: last[0].currency, cents, basis: "year", unsure: ["two_contracts"], rests_on: s.pairs.length * 2, what: s.a.words, by: null,
      claims: [{ id: claim("y", last[0].supplier, s.a.key), cents }], detail: { variant: "overlap", seen: seen.length }, invoices: [...last].map((d) => ev(d, s.a)),
    });
  }
  return out;
}

/** Words that say what kind of thing it is, not which one: two suppliers may well both sell one. */
const GENERIC = new Set(("abonnement subscription licentie licenties license licence licenses software hosting onderhoud onderhoudscontract service servicecontract contract kantoor office huur rent lease leasing pro plus basic basis business zakelijk standard standaard premium team teams "
  + "gebruiker gebruikers user users seat seats online cloud data support pakket package plan vast vaste kosten bedrag toeslag materiaal arbeid uren reiniging schoonmaak transport levering dienst diensten beheer advies verzekering premie bundel bedrijf auto wagen full operational mobiel telefonie internet via app web server portal platform suite").split(" "));

/** Rows of one supplier compared for changed words, and running subscriptions compared between suppliers. */
const SERIES_CAP = 300, RUNS_CAP = 1000;

interface Run { doc: Doc; name: string; words: string; tokens: string[]; year: number; docs: Doc[] }
/** The same product from two suppliers, both still running. */
function sameFromTwo(all: readonly Doc[], today: string): Found[] {
  const runs: Run[] = [];
  for (const docs of group(all, (d) => `${d.supplier}|${d.currency}`).values()) for (const s of within(() => seriesOf(docs))) {
    const last = s.points.at(-1)!;
    const n = new Set(s.points.map((p) => p.doc.id)).size;
    // A subscription by its words, or by its amount: the same every time.
    if (n < 2 || (!last.line.fixed && (n < 3 || new Set(s.points.slice(-3).map((p) => p.line.cents)).size > 1))) continue;
    const days = [...new Set(s.points.map((p) => p.doc.issue))], rate = perYear(days) ?? (days.length === 2 && between(days[0]!, days[1]!) <= 36 ? 12 : null);
    if (rate === null || between(last.doc.issue, today) > 370 / rate + 30) continue;
    runs.push({ doc: last.doc, name: s.name, words: last.line.words, tokens: s.name.split(" ").filter((t) => t.length >= 4 && !GENERIC.has(t) && !/^\d+$/.test(t)).slice(0, 8), year: last.line.cents * rate, docs: s.points.slice(-2).map((p) => p.doc) });
  }
  if (runs.length > RUNS_CAP) work.cut = true;
  runs.sort((a, b) => b.year - a.year || a.name.localeCompare(b.name)).splice(RUNS_CAP);
  return within(() => pairsOf(runs));
}

function pairsOf(runs: readonly Run[]): Found[] {
  const out: Found[] = [];
  for (const [i, a] of runs.entries()) for (const b of runs.slice(i + 1)) {
    spend(1);
    if (a.doc.supplier === b.doc.supplier || a.doc.currency !== b.doc.currency || a.doc.facts.place !== b.doc.facts.place) continue;
    spend(a.tokens.length);
    const both = a.tokens.filter((t) => b.tokens.includes(t));
    if (!both.length || both.length / Math.min(a.tokens.length, b.tokens.length) < 0.6) continue;
    const less = a.year <= b.year ? a : b, more = less === a ? b : a;
    tell(out, {
      kind: "twice", key: `twice|${[`${a.doc.supplier}|${a.name}`, `${b.doc.supplier}|${b.name}`].sort().join("|")}`, scope: `twice|${less.doc.supplier}`, vendor: less.doc.vendor, other: more.doc.vendor, currency: less.doc.currency, cents: less.year, basis: "year",
      unsure: ["two_suppliers"], rests_on: less.docs.length + more.docs.length, what: less.words, by: null, claims: [{ id: claim("y", less.doc.supplier, less.name), cents: less.year }],
      detail: { variant: "overlap" }, invoices: [less, more].map((r) => ev(r.doc, r.doc.facts.lines.find((l) => l.words === r.words))),
    });
  }
  return out;
}

function discounts(docs: readonly Doc[], today: string): Found[] {
  return docs.flatMap((d) => {
    const x = d.facts.discount;
    if (d.state !== "open" || !x || x.by < today || between(today, x.by) > 45) return [];
    return [{ kind: "early_discount" as const, key: `early_discount|${d.id}`, scope: `early_discount|${d.supplier}`, vendor: d.vendor, currency: d.currency, cents: x.cents, basis: "once" as const, unsure: [], rests_on: 3, what: "", by: x.by, claims: [{ id: claim("o", d.id, "discount"), cents: x.cents }], detail: { to: d.total - x.cents, from: d.total }, invoices: [ev(d)] }];
  });
}

function unusedCredits(docs: readonly Doc[], credits: readonly Doc[], gone: readonly Doc[], today: string): Found[] {
  const out: Found[] = [];
  const near = (a: number, ...bs: number[]) => bs.some((b) => Math.abs(a - b) <= 1);
  /** A later invoice takes it off: by its number, or by exactly its amount with or without VAT. */
  const takenOff = (no: string, amounts: number[], since: string) => [...docs, ...gone.filter((d) => d.kind === "invoice")].some((d) => (spend(1 + d.facts.deducted.length + d.facts.lines.length), d.issue >= since) && (d.facts.deducted.some((x) => (no.length > 2 && bare(x.words).includes(bare(no))) || near(x.cents, ...amounts)) || d.facts.lines.some((l) => l.cents < 0 && near(-l.cents, ...amounts))));
  for (const c of credits) {
    spend(docs.length + gone.length);
    if (c.total < MIN_ONCE_CENTS || between(c.received, today) < CREDIT_DAYS || takenOff(c.no, [c.total, c.subtotal], c.issue)) continue;
    const of = c.credits ? docs.find((d) => bare(d.no) === bare(c.credits)) : undefined;
    // The invoice it credits was never paid (still open, or turned down): the two cancel out, nobody owes anything.
    if (of ? of.state !== "paid" : c.credits && gone.some((d) => bare(d.no) === bare(c.credits))) continue;
    // Without a named invoice: one that was turned down for the same amount is the likely one.
    if (!of && gone.some((d) => d.kind === "invoice" && near(d.total, c.total))) continue;
    tell(out, {
      kind: "credit", key: `credit|${c.id}`, scope: `credit|${c.supplier}`, vendor: c.vendor, currency: c.currency, cents: c.total, basis: "once", unsure: of ? [] : ["no_invoice_named"], rests_on: 3, what: c.facts.lines[0]?.words ?? "", by: null,
      claims: [{ id: claim("o", c.id, "credit"), cents: c.total }], detail: { variant: "unused", credited: of?.no ?? c.credits }, invoices: [ev(c, c.facts.lines[0], c.total), ...(of ? [ev(of)] : [])],
    });
  }
  for (const d of docs) {
    const p = d.facts.promised;
    spend(credits.length);
    if (!p || p.cents < MIN_ONCE_CENTS || between(d.received, today) < CREDIT_DAYS) continue;
    const vat = [p.cents, Math.round(p.cents * 1.21), Math.round(p.cents / 1.21), Math.round(p.cents * 1.09), Math.round(p.cents / 1.09)];
    if (credits.some((c) => c.issue >= d.issue && (near(c.total, ...vat) || near(c.subtotal, ...vat) || (!!c.credits && bare(c.credits) === bare(d.no)))) || takenOff("", vat, addDays(d.issue, 1))) continue;
    tell(out, {
      kind: "credit", key: `credit|promised|${d.id}`, scope: `credit|${d.supplier}`, vendor: d.vendor, currency: d.currency, cents: p.cents, basis: "once", unsure: [], rests_on: 3, what: "", by: null,
      claims: [{ id: claim("o", d.id, "promised"), cents: p.cents }], detail: { variant: "promised", quote: p.words }, invoices: [ev(d)],
    });
  }
  return out;
}

/** The invoices of one supplier that belong together: one contract, place or subscription, or all of them. */
function streamsOf(docs: readonly Doc[]): Doc[][] {
  const months = new Set(docs.map((d) => month(d.issue)));
  if (docs.length <= months.size + 1) return [[...docs]];
  return [...group(docs, (d) => [d.facts.place, d.facts.contract, d.facts.lines.find((l) => l.fixed)?.key ?? ""].join("|"))].filter(([k]) => k !== "||").map(([, ds]) => ds);
}

function missing(every: readonly Doc[], today: string): Found[] {
  const out: Found[] = [];
  for (const docs of streamsOf(every)) {
    if (docs.length < 3) continue;
    const printed = docs.filter((d) => d.facts.months.length).length >= docs.length * 0.8;
    const covers = docs.map((d) => ({ d, months: printed && d.facts.months.length ? d.facts.months.map(nth) : [nth(month(d.issue))] }));
    const at = [...new Set(covers.map((c) => c.months[0]!))].sort((a, b) => a - b), all = new Set(covers.flatMap((c) => c.months)), width = median(covers.map((c) => c.months.length));
    const gaps = at.slice(1).map((m, i) => m - at[i]!);
    // A printed quarter says the rhythm itself, with one gap in it.
    const step = [1, 2, 3].find((n) => gaps.filter((g) => g === n).length >= gaps.length * 0.7) ?? (printed && width === 3 && gaps.filter((g) => g !== 3).length === 1 && gaps.every((g) => g === 3 || g === 6) ? 3 : undefined);
    if (!step || at.length < (step === 1 ? 4 : 3) || at.length < docs.length * 0.75) continue;
    // A yearly settlement or a job beside the subscription does not make its rhythm; a supplier who sends whenever there is something has none.
    if (!docs.some((d) => d.facts.lines.some((l) => l.fixed) || d.facts.months.length) && gaps.some((g) => g !== step) && gaps.filter((g) => g !== step).length > 1) continue;
    const usual = median(docs.map((d) => d.total)), last = docs.reduce((a, b) => (a.issue > b.issue ? a : b));
    // How long after its month starts an invoice comes in: the longest wait, but one odd one among many does not count.
    const waits = covers.map((c) => between(`${ofNth(c.months[0]!)}-01`, c.d.received > c.d.issue ? c.d.received : c.d.issue)).sort((a, b) => b - a), lag = waits[waits.length >= 8 ? 1 : 0]!;
    const found: { m: number; end: boolean }[] = [];
    for (const [i, g] of gaps.entries()) if (g === step * 2 && !all.has(at[i]! + step)) found.push({ m: at[i]! + step, end: false });
    if (found.length > 2) continue;
    const next = Math.max(...all) + 1 + (width < step ? step - 1 : 0);
    // Late by more than it ever was, and not so long gone that it simply stopped.
    const late = (m: number) => between(`${ofNth(m)}-01`, today) > lag + 6;
    // The newest bills a longer stretch than before: it changed its rhythm. Nothing on it says it comes back (no month, no subscription): only a long and unbroken row makes it one that should be here.
    const bound = printed || docs.filter((d) => d.facts.lines.some((l) => l.fixed)).length >= docs.length * 0.8 || (at.length >= 8 && gaps.every((g) => g === step));
    if (bound && covers.reduce((a, b) => (a.d.issue > b.d.issue ? a : b)).months.length <= width && late(next) && !late(next + 2 * step) && !docs.some((d) => d.facts.last) && !ended(last, ofNth(next))) found.push({ m: next, end: true });
    for (const f of found) {
      // The one before or after bills both: about twice the usual amount.
      const beside = covers.filter((c) => Math.abs(c.months[0]! - f.m) <= step).map((c) => c.d);
      if (!printed && beside.some((d) => d.total >= usual * 1.8 && d.total <= usual * 2.2)) continue;
      const m = ofNth(f.m), about = last.facts.lines.find((l) => l.fixed) ?? last.facts.lines[0];
      tell(out, {
        kind: "missing", key: `missing|${last.supplier}|${last.facts.place}|${docs.length === every.length ? "" : about?.key ?? ""}|${m}`, scope: `missing|${last.supplier}`, vendor: last.vendor, currency: last.currency, cents: null, basis: null,
        unsure: f.end ? ["maybe_ended"] : [], rests_on: docs.length, what: about?.words ?? "", by: null, claims: [], detail: { month: m, step, seen: at.length }, invoices: [...docs].sort((a, b) => Math.abs(nth(month(a.issue)) - f.m) - Math.abs(nth(month(b.issue)) - f.m)).slice(0, 3).sort((a, b) => a.issue.localeCompare(b.issue)).map((d) => ev(d)),
      });
    }
  }
  return out;
}
/** Its last invoice said until when the contract runs, and that is over. */
const ended = (d: Doc, m: string) => { const r = d.facts.renewal; return !!r?.on && month(r.on) <= m && /\b(eindigt|loopt (?:af|tot)|t\/m|einddatum|ends?|expires?|endet)\b/i.test(r.words) && !/verleng|renew|verl[aä]nger/i.test(r.words); };

function renewals(docs: readonly Doc[], today: string): Found[] {
  const out: Found[] = [], seen = new Set<string>();
  for (const d of [...docs].sort((a, b) => b.issue.localeCompare(a.issue))) {
    const r = d.facts.renewal, what = d.facts.lines.find((l) => l.fixed) ?? d.facts.lines[0], k = `${d.facts.place}|${d.facts.contract || (what?.key ?? "")}`;
    // The newest invoice that names a day speaks for its contract.
    if (!r || seen.has(k)) continue;
    seen.add(k);
    const by = r.notice && r.notice >= today ? r.notice : r.on;
    if (!by || by < today || between(today, by) > RENEWAL_DAYS || docs.some((x) => x.facts.last && x.issue >= d.issue)) continue;
    tell(out, { kind: "renewal", key: `renewal|${d.supplier}|${k}|${r.on ?? r.notice}`, scope: `renewal|${d.supplier}`, vendor: d.vendor, currency: d.currency, cents: null, basis: null, unsure: [], rests_on: 3, what: what?.words ?? "", by, claims: [], detail: { on: r.on, notice: r.notice, quote: r.words }, invoices: [ev(d)] });
  }
  return out;
}

/** Everything the company's invoices say, as of `today` (YYYY-MM-DD): what has a last day first, then the most euros. */
/** The most that is compared: documents and lines of one supplier, and lines in all. */
export const COMPARE = { docs: 400, lines: 3000, all: 30_000 } as const;
/** The newest documents within those bounds, and how many older ones are left out: the page says so. */
export function newest(docs: readonly Doc[], cap: { docs: number; lines: number; all: number } = COMPARE): { docs: Doc[]; left: number } {
  const of = new Map<string, { docs: number; lines: number }>(), kept: Doc[] = [];
  let all = 0;
  for (const d of [...docs].sort((a, b) => b.issue.localeCompare(a.issue) || b.id.localeCompare(a.id))) {
    // A stopped one only says that it arrived: its lines are not compared, and take no one's place.
    const n = d.state === "out" ? 0 : d.facts.lines.length, had = of.get(d.supplier) ?? { docs: 0, lines: 0 };
    if (had.docs >= cap.docs || had.lines + n > cap.lines || all + n > cap.all) { of.set(d.supplier, { docs: cap.docs, lines: had.lines }); continue; }
    of.set(d.supplier, { docs: had.docs + 1, lines: had.lines + n }); all += n; kept.push(d);
  }
  return { docs: kept, left: docs.length - kept.length };
}

export function find(docs: readonly Doc[], today: string): Found[] { return compare(docs, today).found; }
/** The same, and whether there was too much for some part of it, which is then left out. */
export function compare(docs: readonly Doc[], today: string): { found: Found[]; cut: boolean } {
  work = fresh();
  try { const found = findAll(docs, today); return { found, cut: work.cut }; } finally { work = fresh(); }
}

function findAll(docs: readonly Doc[], today: string): Found[] {
  const all = docs.filter((d) => d.issue && d.issue <= today && d.supplier && d.total >= 0).sort((a, b) => a.issue.localeCompare(b.issue) || a.id.localeCompare(b.id));
  const out: Found[] = sameFromTwo(all.filter((d) => d.kind === "invoice" && d.state !== "out"), today);
  for (const mine of group(all, (d) => `${d.supplier}|${d.currency}`).values()) {
    const invoices = mine.filter((d) => d.kind === "invoice" && d.state !== "out"), credits = mine.filter((d) => d.kind === "credit_note" && d.state !== "out"), gone = mine.filter((d) => d.state === "out");
    // An invoice that a credit note takes back whole is no price and no month of its own.
    const stands = invoices.filter((d) => !credits.some((c) => !!c.credits && bare(c.credits) === bare(d.no) && c.total >= d.total - 1));
    for (const part of [() => priceUps(stands), () => twice(stands, credits, today), () => discounts(invoices, today), () => unusedCredits(invoices, credits, gone, today), () => missing(mine.filter((d) => d.kind === "invoice"), today), () => renewals(stands, today)]) out.push(...within(part));
  }
  return out.map((f) => ({ ...f, what: thingOf(f.what) })).sort((a, b) => (a.by ?? "9999").localeCompare(b.by ?? "9999") || (b.cents ?? 0) - (a.cents ?? 0) || a.key.localeCompare(b.key));
}
