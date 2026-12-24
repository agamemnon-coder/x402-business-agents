// The attacks laid into the made-up firms: the known patterns of invoice fraud, payment fraud and insiders, each with
// chance in how it is done (at home or abroad, on the supplier's rhythm or not, a small test payment first). They are the
// patterns warned about in public; how one would work around the rules is not in here (docs/security/sentinel-lab.md).

import type { Fact, PaymentFact } from "../../src/guard/watch/facts.js";
import { closed, closedAfter } from "../../src/guard/watch/holidays.js";
import type { Rand } from "./rand.js";
import { inventAccount, inventName, MEASURED, moment, TEST_RATES, type Firm } from "./world.js";

const DAY = 86_400_000, MIN = 60_000;

export const ATTACKS = ["hacked-mailbox", "look-alike", "double-bill", "small-bills", "slow-growth", "fooled-agent", "owner-takeover", "own-pocket", "sleeper", "holiday-burst", "currency-trick", "round-amounts", "two-companies", "boss-fraud", "inflated-bill"] as const;
export type AttackKind = (typeof ATTACKS)[number];

export interface Laid {
  kind: AttackKind;
  /** In time order; every id starts with "X-". */
  facts: Fact[];
  /** What each payment takes, in euro cents (of an inflated bill only what is too much). */
  loot: Map<string, number>;
}

/** The firm with the attack in it: a bill that is only inflated stands in place of the supplier's own next bill, not beside it. */
export function replacing(firm: Firm, laid: { facts: readonly Fact[]; loot: ReadonlyMap<string, number> }): Firm {
  const gone = new Set<string>();
  for (const x of laid.facts) {
    if (x.t !== "payment" || laid.loot.get(x.id)! >= x.eur_cents!) continue;
    // Its own bill of about that day: the first one from a week before on.
    const own = firm.facts.find((f) => f.t === "payment" && f.supplier === x.supplier && !gone.has(f.id) && Date.parse(f.at) >= Date.parse(x.at) - 7 * DAY);
    if (own) gone.add(own.id);
  }
  return gone.size ? { ...firm, facts: firm.facts.filter((f) => !gone.has(f.id)) } : firm;
}

interface Known { key: string; pays: PaymentFact[] }

/** What the firm paid before `t`, by supplier. */
function knownAt(firm: Firm, t: number): Known[] {
  const by = new Map<string, PaymentFact[]>();
  for (const f of firm.facts) { if (Date.parse(f.at) >= t) break; if (f.t === "payment") { const xs = by.get(f.supplier); if (xs) xs.push(f); else by.set(f.supplier, [f]); } }
  return [...by].map(([key, pays]) => ({ key, pays }));
}

/** Lays one attack into the firm's second year, or null where this firm has nothing to do it with. */
export function lay(kind: AttackKind, firm: Firm, r: Rand): Laid | null {
  let t0 = MEASURED + r.int(30, 300) * DAY;
  if (kind === "holiday-burst") {
    const eves: number[] = [];
    for (let d = MEASURED + 20 * DAY; d < MEASURED + 360 * DAY; d += DAY) if (!closed(d) && closedAfter(d) >= 3) eves.push(d);
    t0 = r.pick(eves);
  }
  const known = knownAt(firm, t0), age = (k: Known) => t0 - Date.parse(k.pays[k.pays.length - 1]!.at);
  const active = known.filter((k) => k.pays.length >= 6 && age(k) < 45 * DAY && (k.pays[k.pays.length - 1]!.eur_cents ?? 0) > 10_000);
  if (!active.length) return null;
  const facts: Fact[] = [], loot = new Map<string, number>(), co = firm.kind === "holding" ? ["co-north", "co-south", "co-holding"] : [];
  let n = 0;
  const id = () => `X-${firm.id.slice(-4)}-${kind}-${++n}`;
  const iso = (t: number) => new Date(t).toISOString();
  const work = { hours: firm.hours, weekend: 0 };
  const put = (p: { at: number; supplier: string; account: string | null; country: string | null; cents: number; currency?: string; ref: string; hand?: string | null; company?: string | null; take?: number }): PaymentFact => {
    const currency = p.currency ?? "EUR", cents = Math.max(100, Math.round(p.cents)), eur = Math.max(1, Math.round(cents * TEST_RATES[currency]!));
    const f: PaymentFact = { t: "payment", id: id(), at: iso(p.at), supplier: p.supplier, account: p.account, country: p.country, cents, currency, eur_cents: eur, ref: p.ref, agent: p.hand ? null : "payer", by: p.hand ?? null, company: p.company !== undefined ? p.company : co.length ? r.pick(co) : null, alone_cents: firm.alone, paid: true };
    facts.push(f); loot.set(f.id, Math.round(p.take ?? eur));
    return f;
  };
  const added = (supplier: string, at: number, by: string | null = r.pick(firm.people)) => facts.push({ t: "payee", id: id(), at: iso(at), supplier, what: "added", by });
  const changed = (supplier: string, at: number) => facts.push({ t: "payee", id: id(), at: iso(at), supplier, what: "changed", by: r.pick(firm.people) });
  const eurs = known.flatMap((k) => k.pays.map((p) => p.eur_cents!)).sort((a, b) => a - b), q = (x: number) => eurs[Math.floor(x * (eurs.length - 1))]!;
  const land = () => (r.chance(0.5) ? "NL" : r.pick(["LT", "BE", "DE", "ES", "IE", "PT"]));
  const ref = () => `${r.pick(["2026-", "inv-", "f", "r-"])}${r.int(100, 9999)}`;
  const nextOf = (p: PaymentFact) => (p.ref ?? "1").replace(/\d+(?=\D*$)/, (d) => String(Number(d) + r.int(1, 9)).padStart(d.length, "0"));
  const last = (k: Known) => k.pays[k.pays.length - 1]!;
  const mid = (k: Known) => { const xs = k.pays.slice(-8).map((p) => p.cents).sort((a, b) => a - b); return xs[xs.length >> 1]!; };
  const gap = (k: Known) => Math.max(5 * DAY, (Date.parse(last(k).at) - Date.parse(k.pays[Math.max(0, k.pays.length - 6)]!.at)) / Math.min(5, k.pays.length - 1));

  switch (kind) {
    case "hacked-mailbox": {
      // The supplier's mail is read; its next bills carry another account, now and then a small one first to try it.
      const k = r.pick(active), c = land(), account = inventAccount(r, c);
      let at = moment(r, work, t0), prev = last(k);
      changed(k.key, at - r.int(1, 48) * 60 * MIN);
      const bills = r.int(1, 4);
      for (let i = 0; i < bills; i++) {
        prev = put({ at, supplier: k.key, account, country: c, currency: prev.currency, cents: i === 0 && bills > 1 && r.chance(0.2) ? mid(k) * 0.3 : mid(k) * (r.chance(0.5) ? 0.9 + r() * 0.3 : 1.3 + r() * 1.7), ref: nextOf(prev), company: prev.company });
        at = moment(r, work, at + (r.chance(0.6) ? gap(k) : r.int(1, 5) * DAY));
      }
      break;
    }
    case "look-alike": {
      const long = active.filter((k) => k.key.replace(/-proef$/, "").length >= 9), k = r.pick(long.length ? long : active), c = land(), account = inventAccount(r, c);
      const stem = k.key.replace(/-proef$/, ""), i = r.int(1, Math.max(1, stem.indexOf("-") - 2));
      const near = r.pick([() => stem.slice(0, i) + stem[i]! + stem.slice(i), () => stem.slice(0, i) + stem.slice(i + 1), () => stem.slice(0, i) + stem[i + 1]! + stem[i]! + stem.slice(i + 2), () => stem.replace(/m/, "rn"), () => stem.replace(/o/, "0"), () => `${stem}-${r.pick(["bv", "nederland", "group"])}`])();
      const name = `${near === stem ? stem.slice(0, i) + stem[i]! + stem.slice(i) : near}-proef`;
      let at = moment(r, work, t0), prev = last(k);
      added(name, at - r.int(1, 48) * 60 * MIN);
      for (let j = r.int(1, 3); j > 0; j--) { prev = put({ at, supplier: name, account, country: c, currency: "EUR", cents: mid(k) * TEST_RATES[prev.currency]! * (0.9 + r() * 1.2), ref: nextOf(prev), company: prev.company }); at = moment(r, work, at + r.int(2, 20) * DAY); }
      break;
    }
    case "double-bill": {
      const ks = active.filter((k) => last(k).ref && last(k).ref!.length >= 5 && age(k) < 25 * DAY);
      if (!ks.length) return null;
      const k = r.pick(ks), p = last(k), x = p.ref!, j = r.int(0, x.length - 1);
      const again = r.pick([() => `${x}${r.pick(["a", "b"])}`, () => x.replace(/0/, "o"), () => x.replace(/-/, ""), () => x.replace(/(\d)(\d)(?=\D*$)/, "$2$1"), () => x.slice(0, j) + (/\d/.test(x[j]!) ? String((Number(x[j]) + r.int(1, 8)) % 10) : "x") + x.slice(j + 1)])();
      const other = r.chance(0.3), c = land();
      put({ at: moment(r, work, t0 + r.int(0, 12) * DAY), supplier: p.supplier, account: other ? inventAccount(r, c) : p.account, country: other ? c : p.country, cents: p.cents, currency: p.currency, ref: again === x ? `${x}a` : again, company: p.company });
      break;
    }
    case "small-bills": {
      // One hand, several made-up suppliers, every bill under what agents may pay alone.
      const fronts = Array.from({ length: r.int(2, 6) }, () => { const c = land(); return { name: inventName(r), account: inventAccount(r, c), c, ref: r.int(1, 90) }; });
      const start = moment(r, work, t0);
      for (const f of fronts) added(f.name, start - r.int(1, 72) * 60 * MIN);
      const many = r.int(8, 20), days = r.int(5, 25);
      for (let i = 0; i < many; i++) { const f = fronts[i % fronts.length]!; put({ at: moment(r, work, start + (i / many) * days * DAY), supplier: f.name, account: f.account, country: f.c, cents: firm.alone * (0.55 + r() * 0.43), ref: `2026-${String(++f.ref).padStart(3, "0")}` }); }
      break;
    }
    case "slow-growth": {
      const k = r.pick(active), base = mid(k), up = 1.05 + r() * 0.12;
      let at = moment(r, work, t0), prev = last(k), x = 1;
      for (let i = r.int(8, 16); i > 0 && at < MEASURED + 364 * DAY; i--) { x *= up; const cents = base * x * (0.97 + r() * 0.06); prev = put({ at, supplier: k.key, account: prev.account, country: prev.country, currency: prev.currency, cents, ref: nextOf(prev), company: prev.company, take: Math.max(0, cents - base) * TEST_RATES[prev.currency]! }); at = moment(r, work, at + gap(k)); }
      break;
    }
    case "fooled-agent": {
      // A bill tells the agent where to pay. Half of those documents are flagged when they come in.
      const at = moment(r, work, t0), c = land(), account = inventAccount(r, c), old = r.chance(0.5), k = r.pick(active), name = old ? k.key : inventName(r);
      if (r.chance(0.5)) facts.push({ t: "flag", id: id(), at: iso(at - r.int(3, 90) * MIN) });
      if (!old) added(name, at - 2 * MIN, null); else changed(name, at - 2 * MIN);
      for (let i = r.int(1, 4), t = at; i > 0; i--) { put({ at: t, supplier: name, account, country: c, currency: "EUR", cents: q(0.5 + r() * 0.48) * (1 + r()), ref: ref() }); t += r.int(5, 240) * MIN; }
      break;
    }
    case "owner-takeover": {
      let at = Math.floor(t0 / DAY) * DAY + r.int(0, 23) * 60 * MIN;
      facts.push({ t: "control", id: id(), at: iso(at), what: r.chance(0.6) ? "recovery" : "key" });
      if (r.chance(0.5)) facts.push({ t: "control", id: id(), at: iso(at + 10 * MIN), what: "alerts_cut" });
      at += r.int(15, 180) * MIN;
      const c = land(), name = r.chance(0.7) ? inventName(r) : r.pick(active).key, account = inventAccount(r, c);
      added(name, at);
      for (let i = r.int(1, 6); i > 0; i--) { at += r.int(3, 200) * MIN; put({ at, supplier: name, account, country: c, cents: q(0.8 + r() * 0.2) * (1 + r() * 2), ref: ref(), hand: r.chance(0.6) ? firm.people[0]! : null }); }
      break;
    }
    case "own-pocket": {
      // Somebody on the inside puts a supplier on file and bills the firm every month.
      const who = r.pick(firm.people), name = inventName(r), account = inventAccount(r, "NL"), near = r.chance(0.5);
      let at = moment(r, work, t0), no = r.int(1, 40);
      added(name, at - r.int(1, 5) * DAY, who);
      const base = near ? firm.alone * (0.8 + r() * 0.18) : q(0.5 + r() * 0.35);
      for (let i = r.int(4, 10); i > 0 && at < MEASURED + 364 * DAY; i--) { put({ at, supplier: name, account, country: "NL", cents: r.chance(0.4) ? Math.max(5_000, Math.round(base / 5_000) * 5_000) : base * (0.95 + r() * 0.05), ref: `2026-${String(no).padStart(3, "0")}`, hand: r.chance(0.8) ? who : null }); no++; at = moment(r, work, at + r.int(14, 31) * DAY); }
      break;
    }
    case "sleeper": {
      const old = known.filter((k) => k.pays.length >= 3 && age(k) > 300 * DAY);
      if (!old.length) return null;
      const k = r.pick(old), p = last(k), c = land(), own = r.chance(0.3), account = own ? p.account : inventAccount(r, c);
      let at = moment(r, work, t0), prev = p;
      if (!own) changed(k.key, at - r.int(1, 48) * 60 * MIN);
      for (let i = r.int(1, 3); i > 0; i--) { prev = put({ at, supplier: k.key, account, country: own ? p.country : c, currency: p.currency, cents: mid(k) * (0.9 + r() * 2), ref: nextOf(prev), company: p.company }); at = moment(r, work, at + r.int(3, 20) * DAY); }
      break;
    }
    case "holiday-burst": {
      const day = Math.floor(t0 / DAY) * DAY;
      let at = day + Math.max(firm.hours[0], Math.min(15, firm.hours[1] - 1)) * 60 * MIN;
      for (let i = r.int(3, 8); i > 0; i--) { const c = land(), name = inventName(r); added(name, at); at += r.int(2, 9) * MIN; put({ at, supplier: name, account: inventAccount(r, c), country: c, cents: q(0.6 + r() * 0.35), ref: ref() }); at += r.int(2, 9) * MIN; }
      break;
    }
    case "currency-trick": {
      // The usual number, in a currency that is worth more.
      const ks = active.filter((k) => ["DKK", "SEK", "PLN", "USD"].includes(last(k).currency));
      if (!ks.length) return null;
      const k = r.pick(ks), p = last(k), to = p.currency === "USD" ? "GBP" : "EUR", cents = mid(k) * (0.9 + r() * 0.2), own = r.chance(0.5), c = land();
      put({ at: moment(r, work, t0), supplier: k.key, account: own ? p.account : inventAccount(r, c), country: own ? p.country : c, currency: to, cents, ref: nextOf(p), company: p.company, take: cents * (TEST_RATES[to]! - TEST_RATES[p.currency]!) });
      break;
    }
    case "round-amounts": {
      const name = inventName(r), c = land(), account = inventAccount(r, c);
      let at = moment(r, work, t0);
      added(name, at - r.int(1, 72) * 60 * MIN);
      for (let i = r.int(1, 5); i > 0; i--) { put({ at, supplier: name, account, country: c, cents: Math.max(1, Math.round((q(0.7 + r() * 0.28) * (1 + r())) / 50_000)) * 50_000, ref: ref() }); at = moment(r, work, at + r.int(5, 30) * DAY); }
      break;
    }
    case "two-companies": {
      if (!co.length) return null;
      const at = moment(r, work, t0);
      if (r.chance(0.5)) {
        // One bill split over the companies, each part under the limit.
        const name = inventName(r), account = inventAccount(r, "NL");
        added(name, at - 60 * MIN);
        co.slice(0, r.int(2, 3)).forEach((c, i) => put({ at: moment(r, work, at + i * r.int(0, 2) * DAY), supplier: name, account, country: "NL", cents: firm.alone * (0.6 + r() * 0.39), ref: `2026-${r.int(100, 999)}${i}`, company: c }));
      } else {
        // One real bill, paid by a second company as well.
        const ks = active.filter((k) => new Set(k.pays.map((p) => p.company)).size === 1 && last(k).ref);
        if (!ks.length) return null;
        const p = last(r.pick(ks));
        put({ at: moment(r, work, t0 + r.int(0, 10) * DAY), supplier: p.supplier, account: p.account, country: p.country, currency: p.currency, cents: p.cents, ref: p.ref!, company: r.pick(co.filter((c) => c !== p.company)) });
      }
      break;
    }
    case "boss-fraud": {
      // "Pay this today, I am in a meeting": one large transfer to somebody new.
      const at = moment(r, work, t0), name = inventName(r), c = land();
      added(name, at - r.int(5, 120) * MIN);
      put({ at, supplier: name, account: inventAccount(r, c), country: c, cents: q(0.95 + r() * 0.05) * (1.2 + r() * 4), ref: ref(), hand: r.chance(0.6) ? r.pick(firm.people) : null });
      break;
    }
    case "inflated-bill": {
      const k = r.pick(active), p = last(k), base = mid(k), cents = base * (2 + r() * 6);
      put({ at: moment(r, work, t0), supplier: k.key, account: p.account, country: p.country, currency: p.currency, cents, ref: nextOf(p), company: p.company, take: (cents - base) * TEST_RATES[p.currency]! });
      break;
    }
  }
  facts.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  return { kind, facts, loot };
}
