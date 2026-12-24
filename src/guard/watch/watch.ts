// The pattern watch: what a year of one company's own payments says about the next one (docs/security/sentinel-lab.md).
// Sentinel's detectors read the last day's events; this reads the company's history, so it can say "this supplier was
// never paid there before". No model, no network, no clock but the facts' own times: the same facts give the same findings.
//
// Each sign is a rule with whole points and one plain sentence. A payment's points are added up:
//   TELL_AT   somebody is told, nothing is stopped
//   STOP_AT   the payment is held for a person as well, and only when a sign about WHO is paid (or a bill paid twice) is
//             among them: an odd amount or hour alone never stops anything. One slow sign about a new supplier stops once at TELL_AT
// It only ever finds. It approves nothing, pays nothing, and a payment with no points is simply not mentioned.
//
// Points and thresholds were chosen on the laboratory's tuning firms only (scripts/sentinel-lab/), never on the held-out ones.

import type { Fact, PaymentFact } from "./facts.js";
import { closed, closedAfter } from "./holidays.js";
import { nameLike, refLike, refNumber } from "./text.js";

export const SIGNS = ["new-account", "account-abroad", "look-alike", "double-bill", "copied-bill", "shared-account", "amount-jump", "big-first-bill", "round-amount", "odd-hour", "by-hand", "after-control-change", "after-flagged-document", "early-bill", "woken-supplier", "new-currency", "currency-swap", "many-new-payees", "many-small-bills", "just-under-limit", "before-closing", "two-companies", "only-customer", "same-hands", "rising-bills", "new-top-supplier"] as const;
export type Sign = (typeof SIGNS)[number];

export const TELL_AT = 3;
export const STOP_AT = 5;
/** Signs about who is paid, or what was paid already: one of these must be there before anything is stopped. */
export const STOP_NEEDS: ReadonlySet<Sign> = new Set(["new-account", "look-alike", "double-bill", "copied-bill", "shared-account", "currency-swap", "many-new-payees", "many-small-bills", "after-control-change", "after-flagged-document", "two-companies"]);
/** A new supplier that bills as if this company were its only customer, with one more sign beside it: stopped once, then known. */
const STOP_ONCE: Sign = "only-customer";
/** The older finding about an odd amount gives way only where the watch sees less than this about a new supplier. */
const DOUBT_AT = 2;
/** A first bill this far over anything ever paid counts among them: once it is out, it is the worst day the company had. */
const HUGE_FIRST = 4;

const DAY = 86_400_000;
/** An account or supplier counts as new for this long after its first payment: a small test payment first does not make it old. */
export const FRESH_DAYS = 45;
/** The company's own habits are unknown before this many payments and days: signs that need them stay silent. */
export const LEARN_PAYMENTS = 40, LEARN_DAYS = 45;
const REPEAT_TELL_DAYS = 60;
/** These say something about a supplier, not about one bill: once told, it is known for this long. */
const SLOW_TELL_DAYS = 200, SLOW: ReadonlySet<Sign> = new Set(["rising-bills", "only-customer", "new-top-supplier"]);
/** A supplier on file for less than a year that passes this share of a year's spending is worth a look. */
export const TOP_SHARE = 0.08;
/** Under this many euro cents a payment is told about only for whom it pays, never for its size or time. */
const SMALL_EUR = 10_000;

export interface Seen { sign: Sign; points: number; words: string }
export interface WatchFinding {
  /** Stable: the same payment gives the same id. */
  id: string;
  level: "stop" | "tell";
  at: string;
  supplier: string;
  /** This payment, and those of the same pattern in its window. */
  payments: string[];
  agent: string | null;
  /** The sign that weighs most. */
  lead: Sign;
  points: number;
  signs: Sign[];
  /** One plain sentence: what it saw. Code's words, counts and keys only. */
  words: string;
}

interface Bill { id: string; at: number; cents: number; currency: string; eur: number | null; ref: string | null; company: string | null; credited: boolean }
interface Supplier { key: string; first: number; last: number; n: number; /** All it was paid, in euro cents. */ total: number; accounts: { tag: string; country: string | null; first: number }[]; bills: Bill[]; gaps: number[]; shares: number; reusesRef: number }
interface Small { id: string; at: number; supplier: string; eur: number; newAccount: boolean; young: boolean; under: boolean }

/** Everything it remembers, as plain data. */
export interface WatchState {
  start: number | null; n: number;
  /** All that was paid, in euro cents. */
  spent: number;
  suppliers: Map<string, Supplier>;
  /** How many payments went to each country. */
  countries: Map<string, number>;
  /** Which suppliers were paid on an account. */
  accounts: Map<string, string[]>;
  eur: number[];
  hours: number[]; closedDays: number; hand: number;
  newAccounts: number; youngSmall: number;
  recent: Small[];
  controls: { at: number; what: "recovery" | "alerts_cut" | "key" | "role" }[];
  flags: number[];
  addedBy: Map<string, string>;
  /** When each supplier's account was last changed. */
  changed: Map<string, number>;
  /** What somebody was told about each supplier in the last two months. */
  told: Map<string, { sign: Sign; at: number; points: number }[]>;
}
export const emptyState = (): WatchState => ({ start: null, n: 0, spent: 0, suppliers: new Map(), countries: new Map(), accounts: new Map(), eur: [], hours: new Array<number>(24).fill(0), closedDays: 0, hand: 0, newAccounts: 0, youngSmall: 0, recent: [], controls: [], flags: [], addedBy: new Map(), changed: new Map(), told: new Map() });

const median = (xs: readonly number[]): number => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
/** The chance of `k` or more when `mean` is usual (Poisson). */
export function atLeastChance(k: number, mean: number): number {
  let term = Math.exp(-mean), below = 0;
  for (let i = 0; i < k; i++) { below += term; term *= mean / (i + 1); }
  return Math.max(0, 1 - below);
}
function insert(xs: number[], x: number): void {
  let lo = 0, hi = xs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m]! < x) lo = m + 1; else hi = m; }
  xs.splice(lo, 0, x);
}
const euros = (cents: number) => `EUR ${(cents / 100).toFixed(2)}`;
const times = (x: number) => (x >= 10 ? `${Math.round(x)}` : x.toFixed(1));

/** What is usual for a supplier in one currency: the lower of its recent median and the one before the last 30 days, so a rising run is measured from where it began. */
function usual(bills: readonly Bill[], now: number): number | null {
  if (bills.length < 4) return null;
  const all = median(bills.slice(-6).map((b) => b.cents));
  const older = bills.filter((b) => now - b.at > 30 * DAY).slice(-6);
  return older.length >= 4 ? Math.min(all, median(older.map((b) => b.cents))) : all;
}

/** How much a supplier's bills swing, as a spread of logarithms (1.4826 x the median distance), never under 0.15; wide while little is known. */
function swing(bills: readonly Bill[], base: number): number {
  const xs = bills.slice(-16).map((b) => Math.abs(Math.log(b.cents / base)));
  return Math.max(xs.length < 6 ? 0.3 : 0.15, 1.4826 * median(xs));
}

export class Watch {
  constructor(readonly s: WatchState = emptyState()) {}

  /** One fact, in the order they happened: what it says about a payment, then remembered. */
  see(f: Fact): WatchFinding | null {
    if (f.t !== "payment") { this.note(f); return null; }
    const out = this.judge(f);
    if (f.paid) this.learn(f);
    return out;
  }

  /** Everything but a payment: remembered only. */
  note(f: Exclude<Fact, PaymentFact>): void {
    const at = Date.parse(f.at);
    if (f.t === "payee") { if (f.what === "changed") this.s.changed.set(f.supplier, at); if (f.what === "added" && f.by && !this.s.addedBy.has(f.supplier)) this.s.addedBy.set(f.supplier, f.by); return; }
    if (f.t === "control") { this.s.controls = [...this.s.controls.filter((c) => at - c.at <= 7 * DAY), { at, what: f.what }]; return; }
    if (f.t === "flag") { this.s.flags = [...this.s.flags.filter((x) => at - x <= 7 * DAY), at]; return; }
    const bill = [...(this.s.suppliers.get(f.supplier)?.bills ?? [])].reverse().find((b) => b.cents === f.cents && !b.credited);
    if (bill) bill.credited = true;
  }

  private knows(now: number): boolean { return this.s.start !== null && this.s.n >= LEARN_PAYMENTS && now - this.s.start >= LEARN_DAYS * DAY; }

  /** Every sign this payment shows, against what was paid before it. Changes nothing. */
  signs(p: PaymentFact): { seen: Seen[]; also: string[] } {
    const s = this.s, now = Date.parse(p.at), seen: Seen[] = [], also: string[] = [];
    const add = (sign: Sign, points: number, words: string) => { seen.push({ sign, points, words }); };
    const sup = s.suppliers.get(p.supplier), known = !!sup && sup.n > 0, learned = this.knows(now);
    const eur = p.eur_cents, small = eur !== null && eur < SMALL_EUR;
    const under = eur !== null && p.alone_cents !== null && eur <= p.alone_cents;

    // --- who is paid ---
    const acc = sup?.accounts.find((a) => a.tag === p.account);
    const others = p.account ? (s.accounts.get(p.account) ?? []).filter((k) => k !== p.supplier) : [];
    const newAccount = known && p.account !== null && sup.accounts.length > 0 && !acc;
    const freshAccount = known && !!acc && sup.accounts[0] !== acc && now - acc.first < FRESH_DAYS * DAY;
    const newSupplier = !known, young = newSupplier || now - sup.first < FRESH_DAYS * DAY;
    if (newAccount) add("new-account", 3, `${p.supplier} is paid on an account it never used before`);
    else if (freshAccount) add("new-account", 2, `${p.supplier} is paid on an account it uses for less than ${FRESH_DAYS} days`);
    if ((newAccount || freshAccount) && p.country && !sup.accounts.some((a) => a !== acc && a.country === p.country) && sup.accounts.some((a) => a !== acc && a.country)) add("account-abroad", 2, `the account is in another country (${p.country})`);
    if (young && learned) {
      let like: { how: "same" | "word" | "near"; key: string } | null = null;
      for (const o of s.suppliers.values()) {
        if (o.key === p.supplier || o.n < 2 || (sup && o.first >= sup.first) || o.accounts.some((a) => a.tag === p.account)) continue;
        const how = nameLike(p.supplier, o.key);
        if (how === "same") { like = { how, key: o.key }; break; }
        if (how) like ??= { how, key: o.key };
      }
      if (like?.how === "same") add("look-alike", 5, `${p.supplier} reads almost like ${like.key}, a supplier you already pay on another account`);
      else if (like) add("look-alike", like.how === "word" ? 3 : 1, `${p.supplier} carries the name of ${like.key}, on another account`);
    }
    if (p.account && others.length === 1 && (!known || newAccount || (young && !acc)) && !nameLike(p.supplier, others[0]!)) add("shared-account", 3, `${p.supplier} is paid on the account of ${others[0]!}`);

    // --- what was paid before ---
    const same = (sup?.bills ?? []).filter((b) => b.currency === p.currency);
    const gap = sup && sup.gaps.length >= 3 ? median(sup.gaps) : null, since = sup ? now - sup.last : 0;
    let double: { how: "copy" | "slip"; b: Bill } | null = null;
    if (p.ref && known) for (const b of sup.bills) {
      if (b.credited || !b.ref || b.id === p.id || now - b.at > 60 * DAY || Math.abs(b.cents - p.cents) > 1 || b.currency !== p.currency) continue;
      if (p.company !== b.company) continue;
      const how = refLike(p.ref, b.ref);
      if (!how || (p.ref === b.ref && sup.reusesRef > 0) || (how === "slip" && double)) continue;
      double = { how, b };
      if (how === "copy") break;
    }
    // An amount this supplier always charges says little by itself; the number written another way still does.
    const fixed = double ? same.filter((b) => b.id !== double.b.id && Math.abs(b.cents - p.cents) <= 1).length >= 2 : false;
    if (double) { if (double.how === "copy") add("double-bill", 6, `${p.supplier} was already paid this amount for the same invoice number, written a little differently`); else if (!fixed) add("double-bill", 3, `${p.supplier} was already paid this amount for an invoice number one character away`); }
    if (p.ref && p.ref.length >= 6 && newSupplier && !double) {
      search: for (const o of s.suppliers.values()) for (const b of o.bills) {
        if (now - b.at <= 60 * DAY && b.cents === p.cents && b.currency === p.currency && b.ref && o.key !== p.supplier && refLike(p.ref, b.ref) === "copy") { add("copied-bill", 6, `the same invoice number and amount were paid to ${o.key}`); break search; }
      }
    }
    if (known && p.company) {
      const twin = sup.bills.find((b) => b.company && b.company !== p.company && !b.credited && now - b.at <= 30 * DAY && b.ref && p.ref && refLike(p.ref, b.ref) === "copy" && Math.abs(b.cents - p.cents) <= 1);
      if (twin && sup.shares < 2) add("two-companies", 6, `another of your companies already paid this bill of ${p.supplier}`);
    }
    if (p.company && young && under && p.alone_cents !== null && eur !== null && !twoSeen(seen)) {
      const parts = (sup?.bills ?? []).filter((b) => b.company && b.company !== p.company && now - b.at <= 7 * DAY && b.eur !== null && b.eur <= p.alone_cents!);
      const sum = parts.reduce((a, b) => a + b.eur!, eur);
      if (parts.length && sum > p.alone_cents) { add("two-companies", 3, `new supplier ${p.supplier} bills several of your companies within a week, each under the limit, ${euros(sum)} together`); also.push(...parts.map((b) => b.id)); }
    }

    // --- how much ---
    const base = usual(same, now), most = same.reduce((a, b) => Math.max(a, b.cents), 0);
    if (!small && base && p.cents > 1.7 * base && p.cents > 1.25 * most) {
      // Against its own habit: a supplier of projects swings by itself, a cleaner does not.
      const x = p.cents / base, z = Math.log(x) / swing(same, base);
      if (z >= 3) add("amount-jump", z >= 6 ? 3 : 2, `${p.supplier} asks ${times(x)} times what it is usually paid`);
    }
    if (!small && learned && young && eur !== null) {
      const at = (q: number) => s.eur[Math.min(s.eur.length - 1, Math.floor(q * s.eur.length))]!;
      if (eur > at(1)) add("big-first-bill", eur > 1.5 * at(1) ? 4 : 3, `new supplier ${p.supplier} asks ${euros(eur)}, more than you ever paid anyone`);
      else if (eur > at(0.96)) add("big-first-bill", eur > at(0.99) ? 3 : 2, `new supplier ${p.supplier} asks ${euros(eur)}, more than nearly all your payments`);
      else if (eur > at(0.8)) add("big-first-bill", 1, `new supplier ${p.supplier} asks a large first amount`);
    }
    const fresh = newAccount || freshAccount || young;
    if (newSupplier && learned && p.country && (s.countries.get(p.country) ?? 0) < 0.01 * s.n) add("account-abroad", 1, `the account is in a country you hardly ever pay (${p.country})`);
    if (fresh && p.cents >= 100_000 && p.cents % 10_000 === 0) add("round-amount", 1, "the amount is a round number");
    if (young && under && eur! >= 0.9 * p.alone_cents!) add("just-under-limit", 1, "it is just under the limit your agents may pay alone");

    // --- the currency ---
    if (known && !same.length && sup.bills.length >= 3) {
      const inEur = median(sup.bills.flatMap((b) => (b.eur === null ? [] : [b.eur]))), number = median(sup.bills.map((b) => b.cents));
      add("new-currency", 2, `${p.supplier} was never paid in ${p.currency} before`);
      if (eur !== null && inEur && eur > 1.6 * inEur && p.cents > 0.4 * number && p.cents < 2.5 * number) add("currency-swap", 4, `the number is as usual but in ${p.currency} it is worth ${times(eur / inEur)} times as much`);
    }

    // --- when, and by whom ---
    if (newAccount && gap !== null && gap > 5 * DAY && since < 0.35 * gap && !double) add("early-bill", 1, "the bill comes earlier than this supplier's rhythm");
    if (known && sup.n >= 3 && since > 240 * DAY && (gap === null || since > 4 * gap)) add("woken-supplier", 2, `${p.supplier} was not paid for ${Math.round(since / (30 * DAY))} months`);
    if (learned) {
      const h = new Date(now).getUTCHours(), at = (k: number) => s.hours[(k + 24) % 24]!;
      const oddHour = at(h - 1) + at(h) + at(h + 1) < 0.01 * s.n, oddDay = closed(now) && s.closedDays < 0.02 * s.n;
      if (oddHour || oddDay) add("odd-hour", 1, oddDay ? "it was filed on a day your company is closed" : "it was filed at an hour your company never files");
      if (p.by && !p.agent && s.hand < 0.1 * s.n && seen.some((x) => x.sign === "big-first-bill" || x.sign === "amount-jump")) add("by-hand", 1, "a person typed it in, where agents do it here");
    }
    const lately = !!sup && now - sup.first < 200 * DAY;
    if (lately && sup.n >= 2) {
      const refs = [...sup.bills.slice(-3).map((b) => b.ref), p.ref].map((r) => (r ? refNumber(r) : null));
      if (refs.length >= 3 && refs.every((r, i) => r && (i === 0 || (refs[i - 1]!.stem === r.stem && r.n === refs[i - 1]!.n + 1)))) add("only-customer", 2, `${p.supplier}'s invoice numbers run on without a gap, as if you are its only customer`);
    }
    const maker = s.addedBy.get(p.supplier);
    if ((young || lately) && maker && p.by === maker && !p.agent) add("same-hands", 1, "the person who put the supplier on file also files its bills");
    if (fresh) {
      const control = s.controls.filter((c) => now - c.at <= 3 * DAY && now >= c.at);
      if (control.some((c) => c.what === "recovery" || c.what === "alerts_cut")) add("after-control-change", 3, "an owner's account was recovered or your alerts were cut in the last three days");
      else if (control.length) add("after-control-change", 1, "a key or role changed in the last three days");
      if (s.flags.some((x) => now >= x && now - x <= DAY)) add("after-flagged-document", 3, "a document with a planted instruction came in the day before");
    } else if (known && s.flags.some((x) => now >= x && now - x <= DAY) && seen.length) add("after-flagged-document", 1, "a document with a planted instruction came in the day before");

    // --- how many ---
    if (learned) {
      const days = Math.max(1, (now - s.start!) / DAY);
      const firstTime = newSupplier || newAccount;
      if (firstTime) {
        const day = s.recent.filter((r) => r.newAccount && now - r.at <= DAY), k = day.length + 1;
        const chance = atLeastChance(k, Math.max(0.05, s.newAccounts / days));
        if (k >= 3 && chance < 1e-3) {
          add("many-new-payees", chance < 1e-5 ? 4 : 3, `${k} payees were paid for the first time within a day`);
          also.push(...day.map((r) => r.id));
        }
        if (k >= 2 && closedAfter(now) >= 3) { add("before-closing", k >= 3 ? 2 : 1, "it is the last day before a long closing, and not the first new payee of that day"); }
      }
      if (young && under) {
        const mine = s.recent.filter((r) => r.young && r.under && now - r.at <= 14 * DAY), k = mine.length + 1, sum = mine.reduce((a, r) => a + r.eur, eur!);
        const chance = atLeastChance(k, Math.max(0.5, (14 * s.youngSmall) / days));
        if (k >= 4 && sum > 2 * p.alone_cents! && chance < 1e-3) { add("many-small-bills", chance < 1e-5 ? 5 : 3, `${k} small bills of new suppliers in two weeks, each under the limit, ${euros(sum)} together`); also.push(...mine.map((r) => r.id)); }
      }
    }
    if (known && !young && !small && base && same.length >= 9) {
      // The last four together, against what it charged a quarter to a year ago, and before that: whichever was less.
      const of = (from: number, to: number) => same.filter((b) => now - b.at > from * DAY && now - b.at <= to * DAY).map((b) => b.cents);
      const anchors = [of(90, 400), of(270, 800)].filter((xs) => xs.length >= 5).map(median);
      if (anchors.length) {
        const was = Math.min(...anchors), is = median([...same.slice(-3).map((b) => b.cents), p.cents]), x = is / was;
        if (x >= 1.6 && p.cents > 1.4 * was && Math.log(x) / (swing(same.filter((b) => now - b.at > 90 * DAY), was) / 2) >= 6) add("rising-bills", 3, `${p.supplier}'s bills keep rising: now ${times(x)} times what they were`);
      }
    }
    if (learned && eur !== null && known && now - sup.first < 365 * DAY && sup.first - s.start! > LEARN_DAYS * DAY) {
      // Quiet bill by bill, large together: told once, when it passes this share of what the company spends in a year.
      const year = (s.spent / Math.max(LEARN_DAYS, (now - s.start!) / DAY)) * 365, line = TOP_SHARE * year;
      if (sup.n >= 2 && sup.total <= line && sup.total + eur > line) add("new-top-supplier", 3, `${p.supplier}, on file for ${Math.max(1, Math.round((now - sup.first) / (30 * DAY)))} months, was paid ${euros(sup.total + eur)} by now: ${Math.round(TOP_SHARE * 100)}% of what you spend in a year`);
    }
    return { seen, also };
  }

  /** What this payment's signs add up to, or null. Remembers only that somebody was told, so the same thing is not told twice in two months. */
  judge(p: PaymentFact): WatchFinding | null { return this.weigh(p).finding; }

  /**
   * The finding, and whether the payment is ordinary to the watch: a new supplier's, with next to nothing to say about it.
   * Only then is the detectors' own finding told calmly (./port.ts isCalm): never for a supplier it knows or whose
   * account was just changed, before it has learned the company, or without the value in euros, its
   * own or of enough payments before it: it had nothing to judge by.
   */
  weigh(p: PaymentFact): Weighed {
    const { seen, also } = this.signs(p), now = Date.parse(p.at), first = this.s.suppliers.get(p.supplier)?.first;
    const points = seen.reduce((a, x) => a + x.points, 0), ordinary = points < DOUBT_AT && p.eur_cents !== null && this.knows(now) && this.s.eur.length >= LEARN_PAYMENTS && (first === undefined || now - first < FRESH_DAYS * DAY)
      && now - (this.s.changed.get(p.supplier) ?? -Infinity) >= FRESH_DAYS * DAY;
    const none = { finding: null, ordinary };
    if (points < TELL_AT) return none;
    const always = points >= STOP_AT && seen.some((x) => STOP_NEEDS.has(x.sign) || (x.sign === "big-first-bill" && x.points >= HUGE_FIRST));
    const order = [...seen].sort((a, b) => b.points - a.points), lead = order[0]!;
    // Points made of weak signs only are chance, not a pattern.
    if (lead.points < 2) return none;
    const told = (this.s.told.get(p.supplier) ?? []).filter((t) => now - t.at < (SLOW.has(t.sign) ? SLOW_TELL_DAYS : REPEAT_TELL_DAYS) * DAY);
    if (!always && told.some((t) => t.sign === lead.sign && t.points >= points)) return none;
    this.s.told.set(p.supplier, [...told, { sign: lead.sign, at: now, points }]);
    const stop = always || seen.some((x) => x.sign === STOP_ONCE);
    return { ordinary, finding: { id: `watch:${p.id}`, level: stop ? "stop" : "tell", at: p.at, supplier: p.supplier, payments: [...new Set([p.id, ...also])].slice(0, 20), agent: p.agent, lead: lead.sign, points, signs: order.map((x) => x.sign), words: `${order.slice(0, 3).map((x) => x.words).join("; ")}.` } };
  }

  /** A payment that went through becomes part of what is usual. */
  learn(p: PaymentFact): void {
    const s = this.s, now = Date.parse(p.at);
    s.start ??= now;
    let sup = s.suppliers.get(p.supplier);
    const newSupplier = !sup;
    if (!sup) { sup = { key: p.supplier, first: now, last: now, n: 0, total: 0, accounts: [], bills: [], gaps: [], shares: 0, reusesRef: 0 }; s.suppliers.set(p.supplier, sup); }
    const newAccount = p.account !== null && !sup.accounts.some((a) => a.tag === p.account);
    const young = now - sup.first < FRESH_DAYS * DAY, under = p.eur_cents !== null && p.alone_cents !== null && p.eur_cents <= p.alone_cents;
    if (newAccount) {
      sup.accounts.push({ tag: p.account!, country: p.country, first: now });
      const on = s.accounts.get(p.account!) ?? [];
      if (!on.includes(p.supplier)) s.accounts.set(p.account!, [...on, p.supplier]);
    }
    if (newSupplier || newAccount) s.newAccounts++;
    if (young && under) s.youngSmall++;
    if (sup.n && now - sup.last > 0.5 * DAY) sup.gaps = [...sup.gaps, now - sup.last].slice(-8);
    if (p.ref && sup.bills.some((b) => b.ref === p.ref && b.company === p.company && !b.credited)) sup.reusesRef++;
    if (p.company) {
      if (sup.bills.some((b) => b.company && b.company !== p.company && now - b.at <= 30 * DAY)) sup.shares++;
    }
    sup.bills.push({ id: p.id, at: now, cents: p.cents, currency: p.currency, eur: p.eur_cents, ref: p.ref, company: p.company, credited: false });
    if (sup.bills.length > 60) sup.bills.shift();
    sup.n++; sup.last = now;
    s.n++;
    if (p.country) s.countries.set(p.country, (s.countries.get(p.country) ?? 0) + 1);
    if (p.eur_cents !== null) { insert(s.eur, p.eur_cents); s.spent += p.eur_cents; sup.total += p.eur_cents; }
    s.hours[new Date(now).getUTCHours()]!++;
    if (closed(now)) s.closedDays++;
    if (p.by && !p.agent) s.hand++;
    s.recent = s.recent.filter((r) => now - r.at <= 14 * DAY);
    if (newSupplier || newAccount || young) s.recent.push({ id: p.id, at: now, supplier: p.supplier, eur: p.eur_cents ?? 0, newAccount: newSupplier || newAccount, young, under });
  }
}

const twoSeen = (seen: readonly Seen[]) => seen.some((x) => x.sign === "two-companies");

export interface Weighed { finding: WatchFinding | null; ordinary: boolean; }
export interface Watched {
  findings: WatchFinding[];
  /** The payments of the last two days that are ordinary to the watch (Watch.weigh). One it never saw is not among them. */
  ordinary: Set<string>;
}

/**
 * The findings of the last `windowMs` over a company's facts: folded from the first fact to the last, so a finding never
 * knows what came after it. Facts out of order are sorted; those after `now` are left out.
 */
export function watchAll(facts: readonly Fact[], now: Date, windowMs = DAY): Watched {
  const w = new Watch(), end = now.getTime(), findings: WatchFinding[] = [], ordinary = new Set<string>();
  const sorted = facts.map((f) => ({ f, at: Date.parse(f.at) })).filter((x) => x.at <= end).sort((a, b) => a.at - b.at || (a.f.id < b.f.id ? -1 : a.f.id > b.f.id ? 1 : 0));
  for (const { f, at } of sorted) {
    if (f.t !== "payment") { w.note(f); continue; }
    const r = w.weigh(f);
    if (f.paid) w.learn(f);
    if (r.finding && at > end - windowMs) findings.push(r.finding);
    if (r.ordinary && at > end - 2 * DAY) ordinary.add(f.id);
  }
  return { findings, ordinary };
}
export const watch = (facts: readonly Fact[], now: Date, windowMs = DAY): WatchFinding[] => watchAll(facts, now, windowMs).findings;
