// MADE-UP firms for Sentinel's laboratory (docs/security/sentinel-lab.md): seven kinds of Dutch and EU firms with two years
// of believable bills. The first year is only history; the second is measured. Every name is put together from invented
// syllables and ends in "proef" (test), every account is a tag and no account number: nothing here is a real firm.
//
// The honest life in it is what makes a guard cry wolf: rent on the first, energy that doubles in winter, fees once a year,
// a machine bought once, new suppliers, accounts honestly changed (some to another country), a supplier that changes its
// currency, a corrected bill after a credit note, three sites billed the same amount on one day, collectors that several
// suppliers are paid through, people who leave, night workers, and everybody paying before a holiday.

import type { ControlFact, Fact, PayeeFact, PaymentFact } from "../../src/guard/watch/facts.js";
import { closed, closedAfter } from "../../src/guard/watch/holidays.js";
import { rand, type Rand } from "./rand.js";

const DAY = 86_400_000, HOUR = 3_600_000;
export const START = Date.UTC(2025, 0, 1), MEASURED = Date.UTC(2026, 0, 1), END = Date.UTC(2027, 0, 1);

export const FIRM_KINDS = ["bakery", "builder", "web shop", "agency", "care home", "wholesaler", "holding"] as const;
export type FirmKind = (typeof FIRM_KINDS)[number];

/** Fixed test rates to EUR: made up, near the real ones, never a quote. */
export const TEST_RATES: Readonly<Record<string, number>> = { EUR: 1, USD: 0.92, GBP: 1.17, DKK: 0.134, SEK: 0.088, PLN: 0.23 };

interface KindShape { suppliers: [number, number]; size: number; fresh: number; oneOff: number; mix: Rhythm[]; hours: [number, number]; weekend: number; byHand: number; abroad: number; limits: number[]; companies: string[] }
type Rhythm = "weekly" | "biweekly" | "monthly" | "project" | "yearly" | "freelance";
const SHAPE: Readonly<Record<FirmKind, KindShape>> = {
  bakery: { suppliers: [10, 22], size: 380, fresh: 0.4, oneOff: 1.2, mix: ["weekly", "weekly", "biweekly", "monthly", "yearly"], hours: [3, 11], weekend: 0.12, byHand: 0.15, abroad: 0.03, limits: [250, 500], companies: [] },
  builder: { suppliers: [18, 45], size: 1500, fresh: 1.8, oneOff: 3, mix: ["project", "project", "biweekly", "monthly", "freelance", "yearly"], hours: [6, 16], weekend: 0.03, byHand: 0.12, abroad: 0.05, limits: [500, 1000, 2500], companies: [] },
  "web shop": { suppliers: [15, 40], size: 900, fresh: 1.2, oneOff: 2, mix: ["weekly", "biweekly", "monthly", "monthly", "project", "yearly"], hours: [8, 22], weekend: 0.08, byHand: 0.03, abroad: 0.35, limits: [500, 1000], companies: [] },
  agency: { suppliers: [12, 35], size: 1100, fresh: 1.5, oneOff: 1.5, mix: ["freelance", "freelance", "monthly", "monthly", "project", "yearly"], hours: [8, 18], weekend: 0.01, byHand: 0.08, abroad: 0.15, limits: [500, 1000], companies: [] },
  "care home": { suppliers: [20, 45], size: 1300, fresh: 0.7, oneOff: 2, mix: ["weekly", "biweekly", "monthly", "monthly", "freelance", "yearly"], hours: [0, 23], weekend: 0.2, byHand: 0.2, abroad: 0.02, limits: [500, 1000, 2500], companies: [] },
  wholesaler: { suppliers: [35, 80], size: 3200, fresh: 1.6, oneOff: 3, mix: ["weekly", "biweekly", "biweekly", "monthly", "project", "yearly"], hours: [7, 18], weekend: 0.02, byHand: 0.05, abroad: 0.3, limits: [1000, 2500, 5000], companies: [] },
  holding: { suppliers: [30, 60], size: 1800, fresh: 1.5, oneOff: 2.5, mix: ["biweekly", "monthly", "monthly", "project", "freelance", "yearly"], hours: [8, 18], weekend: 0.01, byHand: 0.06, abroad: 0.12, limits: [1000, 2500], companies: ["co-north", "co-south", "co-holding"] },
};

export interface LabSupplier {
  key: string; rhythm: Rhythm | "rent" | "energy" | "oneoff"; account: string; country: string; currency: string;
  /** Its usual amount in cents of its currency, and how much it swings. */
  cents: number; swing: number; from: number; companies: string[]; ref: { stem: string; n: number; jump: number; width: number }; vat: boolean;
}
export interface Firm { id: string; kind: FirmKind; heldOut: boolean; alone: number; suppliers: LabSupplier[]; facts: Fact[]; people: string[]; hours: [number, number] }

const SYL = ["va", "ro", "mel", "du", "kor", "ti", "sen", "bra", "lo", "wi", "nek", "ga", "fur", "zo", "pel", "ha", "rin", "mo", "dra", "ke", "lun", "sta", "bo", "ver", "qui", "tam", "ol", "xe", "jor", "ni", "fle", "cu"];
const TRADE = ["bouw", "techniek", "foods", "logistiek", "media", "zorg", "schoonmaak", "metaal", "hout", "software", "advies", "energie", "groen", "textiel", "papier", "vastgoed", "drukwerk", "transport", "installatie", "horeca"];
const word = (r: Rand) => Array.from({ length: r.int(2, 4) }, () => r.pick(SYL)).join("");
/** An invented supplier name as the guard's key. */
export const inventName = (r: Rand) => `${word(r)}-${r.chance(0.35) ? `${word(r)}-` : ""}${r.pick(TRADE)}-proef`;
export const inventAccount = (r: Rand, country: string) => `acct_${country.toLowerCase()}_${Math.floor(r() * 2 ** 48).toString(36)}`;
const ABROAD: [string, string][] = [["BE", "EUR"], ["DE", "EUR"], ["DE", "EUR"], ["FR", "EUR"], ["PL", "PLN"], ["DK", "DKK"], ["GB", "GBP"], ["US", "USD"], ["SE", "SEK"], ["IE", "EUR"]];

const toEur = (cents: number, currency: string) => Math.max(1, Math.round(cents * TEST_RATES[currency]!));
export function nextRef(s: LabSupplier, r: Rand): string {
  s.ref.n += 1 + (s.ref.jump ? r.int(0, s.ref.jump) : 0);
  return `${s.ref.stem}${String(s.ref.n).padStart(s.ref.width, "0")}`;
}

function supplier(r: Rand, f: { kind: FirmKind; size: number; shape: KindShape }, rhythm: LabSupplier["rhythm"], from: number): LabSupplier {
  const far = rhythm !== "rent" && rhythm !== "energy" && r.chance(f.shape.abroad), [country, currency] = far ? r.pick(ABROAD) : ["NL", "EUR"];
  const scale: Record<LabSupplier["rhythm"], number> = { weekly: 0.7, biweekly: 1, monthly: 0.8, project: 1.6, yearly: 1.8, freelance: 1.5, rent: 3, energy: 1.6, oneoff: 1.2 };
  const swing: Record<LabSupplier["rhythm"], number> = { weekly: 0.25, biweekly: 0.3, monthly: 0.12, project: 0.75, yearly: 0.08, freelance: 0.3, rent: 0, energy: 0.1, oneoff: 0 };
  let cents = Math.round(r.log(f.size * scale[rhythm], rhythm === "rent" ? 0.3 : 0.8) * 100 / TEST_RATES[currency]!);
  // Fees and hourly work are often round.
  if ((rhythm === "freelance" || rhythm === "rent" || rhythm === "yearly") && r.chance(0.4)) cents = Math.max(5_000, Math.round(cents / 5_000) * 5_000);
  // So are quotes: a builder's or a dealer's price is often a whole hundred.
  if ((rhythm === "project" || rhythm === "oneoff" || rhythm === "monthly") && r.chance(0.25)) cents = Math.max(5_000, Math.round(cents / 10_000) * 10_000);
  const year = r.chance(0.5) ? "2025-" : r.pick(["inv-", "f", "", "r-", "fac"]);
  return {
    key: inventName(r), rhythm, account: inventAccount(r, country), country, currency, cents: Math.max(1_500, cents), swing: rhythm === "monthly" && r.chance(0.4) ? 0 : swing[rhythm], from,
    companies: f.shape.companies.length ? (r.chance(0.25) ? [...f.shape.companies] : [r.pick(f.shape.companies)]) : [],
    // How many other customers it has shows in the jumps between its numbers; some freelancers have none.
    ref: { stem: year, n: r.int(1, 4000), jump: rhythm === "freelance" ? r.pick([0, 0, 1, 3]) : r.pick([1, 4, 20, 90, 400]), width: r.int(3, 6) }, vat: r.chance(0.8),
  };
}

/** A working moment of the firm on or after `day`. */
export function moment(r: Rand, f: { hours: [number, number]; weekend: number }, day: number): number {
  let d = Math.floor(day / DAY) * DAY;
  if (!r.chance(f.weekend)) while (closed(d)) d += DAY;
  return d + Math.round((r.int(f.hours[0], f.hours[1]) + r()) * HOUR);
}
const iso = (t: number) => new Date(t).toISOString();

/** One made-up firm and its two honest years. `messy` makes honest life rougher than the firms the rules were tuned on. */
export function makeFirm(seed: number, i: number, messy = 1): Firm {
  const id = `t_lab_${String(i).padStart(4, "0")}`, r = rand(seed, "firm", i), kind = FIRM_KINDS[i % FIRM_KINDS.length]!, shape = SHAPE[kind];
  const size = r.log(shape.size, 0.45), hours = shape.hours;
  const firm: Firm = { id, kind, heldOut: rand(seed, "split", i)() < 0.5, alone: r.pick(shape.limits) * 100, suppliers: [], facts: [], people: ["person_1", "person_2", ...(r.chance(0.6) ? ["person_3"] : [])], hours };
  const facts: Fact[] = [];
  let n = 0;
  const fid = (k: string) => `${k}-${String(i).padStart(4, "0")}-${++n}`;
  const f = { kind, size, shape }, when = { hours, weekend: shape.weekend };

  // Before a long closing half of what falls in it is paid on the last day.
  const early = (day: number): number => {
    let d = Math.floor(day / DAY) * DAY;
    if (!closed(d) || !r.chance(0.5)) return day;
    while (closed(d)) d -= DAY;
    return closedAfter(d) >= 3 ? d : day;
  };
  const pay = (s: LabSupplier, day: number, cents: number, o: { ref?: string; company?: string | null; exact?: number } = {}): PaymentFact => {
    const at = o.exact ?? moment(r, when, early(day)), hand = r.chance(shape.byHand);
    const p: PaymentFact = {
      t: "payment", id: fid("P"), at: iso(at), supplier: s.key, account: s.account, country: s.country, cents: Math.max(100, Math.round(cents)), currency: s.currency, eur_cents: toEur(Math.max(100, Math.round(cents)), s.currency),
      ref: o.ref ?? nextRef(s, r), agent: hand ? null : "payer", by: hand ? r.pick(firm.people) : null, company: o.company !== undefined ? o.company : s.companies[0] ?? null, alone_cents: firm.alone, paid: true,
    };
    facts.push(p);
    return p;
  };
  const addPayee = (s: LabSupplier, day: number) => { firm.suppliers.push(s); const p: PayeeFact = { t: "payee", id: fid("A"), at: iso(day), supplier: s.key, what: "added", by: r.pick(firm.people) }; facts.push(p); };

  const live = (s: LabSupplier) => {
    const year = 365 * DAY;
    const leaves = r.chance(0.12 * messy) ? s.from + r() * (END - s.from) : END;
    // Some that left are asked again much later, for one more job.
    const back = leaves < END && r.chance(0.25) ? leaves + (240 + r() * 200) * DAY : END;
    const step = r.chance(0.12 * messy) ? { at: s.from + r() * (END - s.from), by: 1.1 + r() * 0.3 } : null;
    const grows = r.chance(0.04 * messy) ? 1 + r() * 0.04 : 1;
    const moves = r.chance(0.08 * messy) ? s.from + 60 * DAY + r() * (END - s.from) : null;
    const turnsEur = s.currency !== "EUR" && r.chance(0.04) ? s.from + r() * (END - s.from) : null;
    const sites = s.rhythm === "monthly" && s.swing === 0 && r.chance(0.12) ? r.int(2, 4) : 1;
    let moved = false, turned = false, filed = false;
    const every: Record<LabSupplier["rhythm"], number> = { weekly: 7, biweekly: 14, monthly: 30.4, project: 34, yearly: 365, freelance: 30.4, rent: 30.4, energy: 30.4, oneoff: 0 };
    let t = s.from + (s.rhythm === "yearly" ? r() * 330 * DAY : r() * every[s.rhythm] * DAY), k = 0;
    while (t < END) {
      if (t >= leaves && t < back) { if (back >= END) break; t = back; }
      // A supplier is put on file because its first bill came: the same day, or the day before.
      if (!filed) { filed = true; addPayee(s, t - r() * DAY); }
      if (moves && !moved && t > moves) {
        moved = true;
        const abroad = r.chance(0.12), c = abroad ? r.pick(["BE", "DE", "LT", "IE"]) : s.country;
        facts.push({ t: "payee", id: fid("C"), at: iso(t - r.int(1, 9) * DAY), supplier: s.key, what: "changed", by: r.pick(firm.people) });
        s.account = inventAccount(r, c); s.country = c;
      }
      if (turnsEur && !turned && t > turnsEur) { turned = true; s.cents = toEur(s.cents, s.currency); s.currency = "EUR"; }
      const d = new Date(t), winter = 1 + 0.6 * Math.cos((2 * Math.PI * (d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 15))) / year);
      const quoted = s.rhythm === "project" && r.chance(0.25);
      let cents = s.cents * (s.swing ? r.log(1, s.swing) : 1) * (step && t > step.at ? step.by : 1) * grows ** ((t - s.from) / (30 * DAY));
      if (s.rhythm === "energy") cents *= winter;
      if (s.rhythm === "rent") cents *= 1.03 ** (d.getUTCFullYear() - 2025);
      if (s.rhythm !== "rent" && r.chance(0.004 * messy)) cents *= 2 + r() * 4; // one large order at a supplier you know
      if (s.rhythm === "energy" && k % 12 === 11 && r.chance(0.5)) cents *= 2.2; // the yearly settlement
      if (quoted) cents = Math.max(10_000, Math.round(cents / 10_000) * 10_000);
      const company = s.companies.length ? r.pick(s.companies) : null;
      const day = s.rhythm === "rent" ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : t;
      if (s.companies.length > 1 && s.swing === 0) for (const c of s.companies) pay(s, day, cents, { company: c });
      else if (sites > 1) { const at = moment(r, when, day); for (let q = 0; q < sites; q++) { s.ref.jump = 0; pay(s, day, cents, { company, exact: at + q * 60_000 }); } }
      else {
        const p = pay(s, day, cents, { company });
        if (r.chance(0.004 * messy)) {
          // A wrong bill: credited, then sent again with a letter behind its number.
          const back = Date.parse(p.at) + r.int(1, 6) * DAY;
          facts.push({ t: "credit", id: fid("N"), at: iso(back), supplier: s.key, cents: p.cents });
          pay(s, back + DAY, p.cents, { ref: `${p.ref}a`, company });
        }
      }
      k++;
      if (t >= back) break;
      t += every[s.rhythm] * DAY * (s.rhythm === "project" ? 0.2 + r() * 1.6 : s.rhythm === "rent" || s.rhythm === "yearly" ? 1 : 0.85 + r() * 0.3);
    }
  };

  // The suppliers it starts with, always a landlord and energy among them.
  live(supplier(r, f, "rent", START)); live(supplier(r, f, "energy", START));
  const many = r.int(...shape.suppliers);
  for (let q = 0; q < many; q++) live(supplier(r, f, r.pick(shape.mix), START + (r.chance(0.8) ? 0 : r() * 90 * DAY)));
  // Suppliers that come later, and buys that happen once.
  for (let m = 0; m < 24; m++) {
    const at = START + m * 30.4 * DAY;
    for (let q = r.poisson(shape.fresh * messy); q > 0; q--) {
      const s = supplier(r, f, r.pick(shape.mix), at + r() * 30 * DAY);
      const old = firm.suppliers.length ? r.pick(firm.suppliers) : null;
      // A sister company of one it knows: the same name with a word more, an account of its own.
      if (old && r.chance(0.03 * messy)) s.key = old.key.replace(/-proef$/, `-${r.pick(["holding", "noord", "service", "zuid"])}-proef`);
      // Paid through a collector other suppliers use as well.
      if (r.chance(0.04)) { s.account = `acct_nl_collector_${i}`; s.country = "NL"; }
      live(s);
    }
    for (let q = r.poisson((shape.oneOff * messy) / 6); q > 0; q--) {
      const s = supplier(r, f, "oneoff", at + r() * 30 * DAY);
      addPayee(s, s.from);
      // Mostly something small, now and then a machine, a van or a kitchen.
      pay(s, s.from + r() * 2 * DAY, s.cents * (r.chance(0.2) ? r.int(5, 20) : 1));
    }
  }
  // A sister name of an old supplier that was renamed keeps its account; a care home's temp agency works at night: both above.
  const control = (what: ControlFact["what"], at: number) => facts.push({ t: "control", id: fid("K"), at: iso(at), what });
  for (let y = 0; y < 2; y++) {
    const at = START + y * 365 * DAY;
    // People leave and join.
    for (let q = r.poisson(1.4 * messy); q > 0; q--) { const d = moment(r, when, at + r() * 360 * DAY); control("key", d); control("role", d + 20 * 60_000); if (r.chance(0.15)) control("alerts_cut", d + 30 * 60_000); }
    for (let q = r.poisson(0.12 * messy); q > 0; q--) control("recovery", moment(r, when, at + r() * 360 * DAY));
    // A document flagged that was harmless.
    for (let q = r.poisson(0.4 * messy); q > 0; q--) facts.push({ t: "flag", id: fid("F"), at: iso(moment(r, when, at + r() * 360 * DAY)) });
  }
  firm.facts = facts.filter((x) => { const t = Date.parse(x.at); return t >= START && t < END; }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  return firm;
}
