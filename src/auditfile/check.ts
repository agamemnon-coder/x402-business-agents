// "Check your last year", step 2: what a bookkeeper may want to look at, from the facts of an audit file.
//
// Every line says "kijk hiernaar" (look at this): what was seen, with date, amount and number to look it up. It never
// says why, never says fraud, and never adds up money "lost": a file cannot show that. What often has a good reason (a
// subscription, instalments, a credit note, a refund, one payment for several bills) is not named.
//
// No import: the page runs this very source in the visitor's browser (src/redesign/browserCode.ts). It opens nothing,
// sends nothing and keeps nothing.

import type { AuditSupplier, Bill, Both, Facts, Lang, Payment } from "./read.js";

export type Kind = "bill_twice" | "paid_twice" | "payment_no_bill" | "supplier_accounts" | "shared_account" | "alike_suppliers" | "round_once";
export type Group = "bills" | "suppliers" | "once";
/** One booking to look up: its date, amount and numbers, as the file has them. */
export interface Row { date: string; cents: number | null; number: string; booking: string; supplier: string }
export interface Finding { kind: Kind; also: Kind[]; group: Group; suppliers: string[]; say: Both; rows: Row[]; cents: number }
export interface Report { findings: Finding[]; notChecked: Both[]; counts: { suppliers: number; bills: number; payments: number } }

/** A round amount is a whole hundred of at least this much. */
export const ROUND_FROM_CENTS = 50_000;
/** Payments this soon after the start can be for last year's bills, when the file does not say what was open then. */
export const EARLY_DAYS = 90;

const MONTHS: Record<Lang, string[]> = {
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
export const dayText = (d: string, lang: Lang) => (d ? `${Number(d.slice(8))} ${MONTHS[lang][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : lang === "nl" ? "onbekende datum" : "unknown date");
export function moneyText(cents: number, currency: string, lang: Lang): string {
  const a = Math.abs(cents), whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, lang === "nl" ? "." : ",");
  return `${cents < 0 ? "-" : ""}${currency === "EUR" ? "€" : currency}${lang === "nl" || currency !== "EUR" ? " " : ""}${whole}${lang === "nl" ? "," : "."}${String(a % 100).padStart(2, "0")}`;
}

/** An invoice number without spaces, dashes, capitals or leading zeros; a letter O among digits is a zero. */
export const numberKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O(?=\d)/g, "0").replace(/(\d)O/g, (_m, d: string) => `${d}0`).replace(/(^|\D)0+(?=\d)/g, "$1");
const digitsOf = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");
/** A supplier's name without its legal form, accents, spaces and capitals. */
export const nameKey = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " en ").replace(/\b([a-z])\.(?=[a-z]\b)/g, "$1").replace(/[^a-z0-9]+/g, " ").trim()
  .replace(/( (bv|nv|vof|cv|gmbh|ltd|limited|llc|inc|bvba|srl|sa|ag|b v|n v|v o f|nederland|nl))+$/g, "").replace(/^(firma|fa) /, "").replace(/ /g, "");
/** An old Dutch account number and the IBAN made from it are the same account, when the file has exactly one such IBAN. */
function accountKeys(all: Iterable<string>): (a: string) => string {
  const ibans = new Map<string, Set<string>>();
  for (const a of all) if (/^NL\d\d[A-Z]{4}\d{10}$/.test(a)) { const k = a.slice(8).replace(/^0+/, ""); ibans.set(k, (ibans.get(k) ?? new Set()).add(a)); }
  return (a) => {
    if (!/^\d+$/.test(a)) return a;
    const bare = a.replace(/^0+/, ""), same = ibans.get(bare);
    return same?.size === 1 ? [...same][0]! : bare;
  };
}

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const groupBy = <T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x), l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return m;
};
const sum = (xs: readonly { cents: number }[]) => xs.reduce((s, x) => s + x.cents, 0);
const countBy = <T>(xs: readonly T[], key: (x: T) => string): Map<string, number> => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return m;
};
/** "Crediteuren", "Diverse leveranciers": one number for many firms, so its bills and accounts say nothing about one firm. */
const COLLECTIVE = /^(diversen?|algemene?|overige|losse|verzamel\w*|onbekende?|general|various|sundry|misc\w*)\b|^(crediteur(en)?|leveranciers?|creditors?|suppliers?)$|\b(diversen|various)$/i;
const byDate = <T extends { date: string }>(xs: readonly T[]) => [...xs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

/** Two numbers that a hand could have typed for one another: one inside the other, two digits swapped, one digit left out. */
function typedAlike(a: string, b: string): boolean {
  const x = digitsOf(a), y = digitsOf(b);
  if (x.length < 4 || y.length < 4) return false;
  if (x === y || x.endsWith(y) || y.endsWith(x)) return true;
  // One digit off is not enough: other bills of the same day are one digit off too.
  if (x.length === y.length) {
    const off = [...x].flatMap((c, i) => (c === y[i] ? [] : [i]));
    return off.length === 2 && off[1] === off[0]! + 1 && x[off[0]!] === y[off[1]!] && x[off[1]!] === y[off[0]!];
  }
  const [long, short] = x.length > y.length ? [x, y] : [y, x];
  return long.length === short.length + 1 && [...long].some((_c, i) => long.slice(0, i) + long.slice(i + 1) === short);
}

/** 4 March and 3 April: the same date with day and month swapped. */
const turned = (a: string, b: string) => a !== b && a.slice(0, 4) === b.slice(0, 4) && a.slice(5, 7) === b.slice(8) && a.slice(8) === b.slice(5, 7);

/** Pairs of names at most one letter apart, without comparing every name with every other. */
function alikeNames(names: string[]): [string, string][] {
  const seen = new Map<string, string[]>(), pairs = new Map<string, [string, string]>();
  for (const n of names) {
    const forms = new Set([n]);
    if (n.length >= 8) for (let i = 0; i < n.length; i++) forms.add(n.slice(0, i) + n.slice(i + 1));
    for (const f of forms) {
      const had = seen.get(f);
      if (!had) { seen.set(f, [n]); continue; }
      for (const o of had) if (o !== n && Math.abs(o.length - n.length) <= 1 && pairs.size < 5_000 && o.replace(/\D/g, "") === n.replace(/\D/g, "") && oneApart(o, n)) pairs.set([o, n].sort().join("\u0000"), [o, n]);
      if (had.length < 50) had.push(n);
    }
  }
  return [...pairs.values()];
}
function oneApart(a: string, b: string): boolean {
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [ra, rb] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return ra.length <= 1 && rb.length <= 1 || (ra.length === 2 && ra === [...rb].reverse().join(""));
}

/** Two names that share the start of a word that says something: "Klaassen & Zn" and "Claassen", "Bakker Transport" and "Tr. Bakker". */
function closeNames(a: string, b: string): boolean {
  const words = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/ck|c|q/g, "k").replace(/ij/g, "y").replace(/(.)\1/g, "$1").split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const x = words(a), y = words(b);
  return x.some((w) => y.some((v) => w === v || (Math.min(w.length, v.length) >= 5 && w.slice(0, 5) === v.slice(0, 5))));
}
/** A number that many firms use on the same day, such as 2025-0107, says little on its own. */
const telling = (n: string) => n.replace(/20\d\d/, "").replace(/[^0-9]/g, "").replace(/^0+/, "").length >= 5;

/** One bill, or what was open at the start, with what is still to pay on it. */
interface Item { cents: number; date: string; lump: boolean }
/** Whether some of these amounts together are exactly `target`; gives up (says no) after a bounded search. */
function together(xs: { cents: number }[], target: number, all: { left: number }): number[] | null {
  const pick = xs.map((x, i) => ({ c: x.cents, i })).filter((x) => x.c !== 0).slice(-24);
  // The most and the least that the first n amounts can still add: what cannot reach the target is not tried.
  const most = [0], least = [0], got: number[] = [];
  for (const x of pick) { most.push(most[most.length - 1]! + Math.max(x.c, 0)); least.push(least[least.length - 1]! + Math.min(x.c, 0)); }
  let left = 5_000;
  const go = (n: number, rest: number): boolean => {
    if (rest === 0 && got.length) return true;
    if (n === 0 || left-- <= 0 || all.left-- <= 0 || rest > most[n]! || rest < least[n]!) return false;
    got.push(pick[n - 1]!.i);
    if (go(n - 1, rest - pick[n - 1]!.c)) return true;
    got.pop();
    return go(n - 1, rest);
  };
  return go(pick.length, target) ? got : null;
}

export function check(f: Facts): Report {
  const cur = f.currency, findings: Finding[] = [];
  const supplier = new Map<string, AuditSupplier>(f.suppliers.map((s) => [s.id, s]));
  const name = (id: string) => supplier.get(id)?.name || id;
  const both = (say: (lang: Lang, money: (c: number) => string, day: (d: string) => string) => string): Both => ({
    nl: say("nl", (c) => moneyText(c, cur, "nl"), (d) => dayText(d, "nl")), en: say("en", (c) => moneyText(c, cur, "en"), (d) => dayText(d, "en")),
  });
  const row = (x: Bill | Payment): Row => ({ date: x.date, cents: x.cents, number: x.number || ("docRef" in x ? x.docRef : ""), booking: x.booking, supplier: name(x.supplier) });
  const collective = (id: string) => COLLECTIVE.test(name(id)) || (onlyOne && f.bills.length > 30);
  const onlyOne = new Set(f.bills.map((b) => b.supplier)).size === 1;
  const add = (kind: Kind, suppliers: string[], cents: number, rows: Row[], say: Both, also: Kind[] = []) =>
    findings.push({ kind, also, group: kind === "round_once" ? "once" : /account|alike/.test(kind) ? "suppliers" : "bills", suppliers, say, rows: rows.slice(0, 12), cents });

  const bills = f.bills.filter((b) => b.cents > 0), minus = f.bills.filter((b) => b.cents < 0);
  const paid = f.payments.filter((p) => p.cents > 0);
  const amountKey = (x: { supplier: string; cents: number }) => `${x.supplier}\u0000${Math.abs(x.cents)}`;
  const minusOf = groupBy(minus, amountKey);
  const sameDayBack = (x: { supplier: string; cents: number }) => (minusOf.get(amountKey(x))?.length ?? 0);

  const paidN = countBy(paid, amountKey), billsN = countBy(bills, (b) => b.supplier);

  // ── The same bill booked twice ──────────────────────────────────────────────────────────────────────────────────
  const twice = new Set<Bill>(), regular = new Set<Bill>();
  const nameTwice = (group: Bill[]) => {
    const g = byDate(group);
    for (const b of g) twice.add(b);
    const [a, b] = [g[0]!, g[g.length - 1]!];
    const ids = [...new Set(g.map((x) => x.supplier))];
    const nPaid = ids.reduce((n, id) => n + (paidN.get(amountKey({ supplier: id, cents: a.cents })) ?? 0), 0);
    const nrs = [...new Set(g.map((x) => x.number).filter(Boolean))];
    add("bill_twice", ids, a.cents, g.map(row), both((l, money, day) => (l === "nl"
      ? `Factuur ${nrs.join(" en ") || "zonder nummer"} van ${ids.map(name).join(" en ")}, ${money(a.cents)}, staat ${g.length === 2 ? "twee" : g.length} keer in de boeken (${a.date === b.date ? `${g.length === 2 ? "beide" : "alle"} van ${day(a.date)}` : `${day(a.date)} en ${day(b.date)}`})${nPaid >= 2 ? `, en dat bedrag is ${nPaid} keer betaald` : ""}.`
      : `Bill ${nrs.join(" and ") || "without a number"} from ${ids.map(name).join(" and ")}, ${money(a.cents)}, is in the books ${g.length === 2 ? "twice" : `${g.length} times`} (${a.date === b.date ? `${g.length === 2 ? "both" : "all"} dated ${day(a.date)}` : `${day(a.date)} and ${day(b.date)}`})${nPaid >= 2 ? `, and that amount was paid ${nPaid} times` : ""}.`)));
  };
  // A credit note or correction of the same amount undoes one of them.
  const left = (g: Bill[]) => g.length - sameDayBack(g[0]!);
  for (const same of groupBy(bills, amountKey).values()) {
    if (same.length < 2 || left(same) < 2) continue;
    for (const [k, g] of groupBy(same, (b) => numberKey(b.number))) {
      if (!k || g.length < 2 || left(g) < 2) continue;
      // A contract number on every month's bill is no invoice number.
      const d = byDate(g);
      const gaps = d.slice(1).map((b, i) => daysBetween(b.date, d[i]!.date));
      if (g.length > 2 ? gaps.every((n) => n >= 6) : g[0]!.number === g[1]!.number && (gaps[0]! % 7 === 0 && gaps[0]! > 0 && gaps[0]! <= 28 || (gaps[0]! >= 28 && gaps[0]! <= 92 && d[0]!.date.slice(8) === d[1]!.date.slice(8)))) { for (const b of g) regular.add(b); continue; }
      nameTwice(g);
    }
    for (const g of groupBy(same.filter((b) => !twice.has(b)), (b) => b.date).values()) {
      if (g.length < 2 || g.length > 40) continue;
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
        const [a, b] = [g[i]!, g[j]!];
        if (!twice.has(a) && !twice.has(b) && ((!a.number || !b.number) ? !collective(a.supplier) : typedAlike(a.number, b.number))) nameTwice([a, b]);
      }
    }
    // The same digits with other letters around them, on another date.
    for (const [k, g] of groupBy(same.filter((b) => !twice.has(b) && !regular.has(b)), (b) => digitsOf(b.number))) if (g.length === 2 && (k.length >= 5 || (k && turned(g[0]!.date, g[1]!.date)))) nameTwice(g);
  }

  // ── Suppliers that look alike, or share an account ──────────────────────────────────────────────────────────────
  const active = new Set([...f.bills, ...f.payments].map((x) => x.supplier));
  const inUse = f.suppliers.filter((s) => active.has(s.id));
  const accountKey = accountKeys([...f.suppliers.flatMap((s) => s.accounts), ...f.payments.map((p) => p.account)]);
  const own = new Set(f.ownAccounts.map(accountKey));
  const pair = (a: string, b: string) => [a, b].sort().join("\u0000");
  const alike = new Set<string>();
  const byName = groupBy(inUse.filter((s) => nameKey(s.name).length >= 3), (s) => nameKey(s.name));
  // Two different VAT or Chamber of Commerce numbers are two firms.
  const differ = (a: AuditSupplier, b: AuditSupplier) => !!(a.vat && b.vat && a.vat !== b.vat) || !!(a.kvk && b.kvk && a.kvk !== b.kvk);
  const addAlike = (xs: AuditSupplier[], ys: AuditSupplier[]) => { for (const a of xs.slice(0, 20)) for (const b of ys.slice(0, 20)) if (a.id !== b.id && !differ(a, b) && alike.size < 5_000) alike.add(pair(a.id, b.id)); };
  for (const g of byName.values()) addAlike(g, g);
  for (const [a, b] of alikeNames([...byName.keys()])) addAlike(byName.get(a)!, byName.get(b)!);
  // The same VAT or Chamber of Commerce number is one firm, whatever the name; at one address the names must be close too.
  for (const key of ["vat", "kvk"] as const) for (const [k, g] of groupBy(inUse, (s) => s[key])) if (k.length >= 8 && !/^[A-Z]*0+(B0\d)?$/.test(k)) for (const a of g.slice(0, 20)) for (const b of g.slice(0, 20)) if (a.id !== b.id) alike.add(pair(a.id, b.id));
  for (const [k, g] of groupBy(inUse, (s) => s.place)) if (k) for (const a of g.slice(0, 20)) for (const b of g.slice(0, 20)) if (a.id !== b.id && !differ(a, b) && closeNames(a.name, b.name)) alike.add(pair(a.id, b.id));

  const uses = new Map<string, Map<string, Payment[]>>(); // account → supplier → payments
  for (const p of paid) {
    const k = accountKey(p.account);
    if (k.length < 5 || own.has(k)) continue;
    const m = uses.get(k) ?? new Map<string, Payment[]>();
    uses.set(k, m);
    const l = m.get(p.supplier);
    if (l) l.push(p); else m.set(p.supplier, [p]);
  }
  const written = new Map<string, string>();
  for (const s of f.suppliers) for (const a of s.accounts) written.set(accountKey(a), a);
  for (const p of paid) if (p.account) written.set(accountKey(p.account), p.account);
  const holders = new Map<string, Set<string>>();
  for (const s of inUse) for (const a of s.accounts) { const k = accountKey(a); if (k.length >= 5 && !own.has(k)) holders.set(k, (holders.get(k) ?? new Set()).add(s.id)); }
  for (const [k, m] of uses) for (const id of m.keys()) holders.set(k, (holders.get(k) ?? new Set()).add(id));
  const sharing = new Set<string>();
  for (const [k, ids] of holders) {
    if (ids.size < 2) continue;
    const all = [...ids], first = all.flatMap((id) => byDate(uses.get(k)?.get(id) ?? []).slice(0, 1));
    let look = false;
    for (let i = 0; i < Math.min(all.length, 20); i++) for (let j = i + 1; j < Math.min(all.length, 20); j++) { const q = pair(all[i]!, all[j]!); sharing.add(q); if (alike.has(q)) look = true; }
    const more = all.length > 4 ? all.length - 4 : 0;
    add("shared_account", all, sum(first), first.map(row), both((l) => (l === "nl"
      ? `${all.slice(0, 4).map(name).join(" en ")}${more ? ` en nog ${more}` : ""} hebben hetzelfde rekeningnummer: ${written.get(k) ?? k}.${look ? " Hun namen lijken op elkaar." : ""}`
      : `${all.slice(0, 4).map(name).join(" and ")}${more ? ` and ${more} more` : ""} have the same account number: ${written.get(k) ?? k}.${look ? " Their names look alike." : ""}`)), look ? ["alike_suppliers"] : []);
  }
  for (const q of alike) {
    if (sharing.has(q)) continue;
    const [a, b] = q.split("\u0000") as [string, string];
    const n = (id: string, one: string, more: string) => { const c = billsN.get(id) ?? 0; return `${c} ${c === 1 ? one : more}`; };
    add("alike_suppliers", [a, b], 0, [], both((l) => (l === "nl"
      ? `${name(a)} (nummer ${a}, ${n(a, "factuur", "facturen")}) en ${name(b)} (nummer ${b}, ${n(b, "factuur", "facturen")}) lijken dezelfde leverancier.`
      : `${name(a)} (number ${a}, ${n(a, "bill", "bills")}) and ${name(b)} (number ${b}, ${n(b, "bill", "bills")}) look like the same supplier.`)));
  }

  // The same bill booked under two suppliers: the same number and amount, on the same date or with names or accounts alike.
  for (const g of groupBy(bills.filter((b) => !twice.has(b) && numberKey(b.number).length >= 4 && /\d{3}/.test(b.number)), (b) => `${numberKey(b.number)}\u0000${b.cents}`).values()) {
    if (g.length !== 2 || g[0]!.supplier === g[1]!.supplier) continue;
    const q = pair(g[0]!.supplier, g[1]!.supplier);
    if (((g[0]!.date === g[1]!.date && telling(g[0]!.number)) || alike.has(q) || sharing.has(q)) && !g.some((b) => sameDayBack(b))) nameTwice(g);
  }

  // ── One supplier, two accounts ──────────────────────────────────────────────────────────────────────────────────
  const paidTo = new Map<string, Map<string, Payment[]>>(); // supplier → account → payments
  for (const [k, m] of uses) for (const [id, ps] of m) { const t = paidTo.get(id) ?? new Map<string, Payment[]>(); paidTo.set(id, t.set(k, ps)); }
  for (const s of inUse) {
    if (collective(s.id)) continue;
    const used = [...(paidTo.get(s.id) ?? [])].map(([k, ps]) => ({ k, first: byDate(ps)[0]!, n: ps.length })).sort((a, b) => (a.first.date < b.first.date ? -1 : 1));
    const listed = [...new Set(s.accounts.map(accountKey))].filter((k) => k.length >= 5 && !used.some((u) => u.k === k));
    if (used.length + listed.length < 2) continue;
    const show = (k: string) => written.get(k) ?? k;
    add("supplier_accounts", [s.id], used.length > 1 ? used[used.length - 1]!.first.cents : 0, used.map((u) => ({ ...row(u.first), number: show(u.k) })), both((l, money, day) => {
      if (used.length > 1) {
        const extra = used.length > 5 ? (l === "nl" ? `, en nog ${used.length - 5}` : `, and ${used.length - 5} more`) : "";
        const later = used.slice(1, 5).map((u) => (l === "nl" ? `op ${day(u.first.date)} ${money(u.first.cents)} naar ${show(u.k)}` : `on ${day(u.first.date)} ${money(u.first.cents)} to ${show(u.k)}`)).join(", ") + extra;
        return l === "nl" ? `${name(s.id)} is op ${used.length} rekeningen betaald: eerst op ${show(used[0]!.k)}, en voor het eerst ${later}.` : `${name(s.id)} was paid on ${used.length} accounts: first on ${show(used[0]!.k)}, and for the first time ${later}.`;
      }
      const keys = [...used.map((u) => u.k), ...listed], all = keys.length > 5 ? [...keys.slice(0, 5).map(show), "…"] : keys.map(show);
      return l === "nl" ? `${name(s.id)} heeft ${keys.length} rekeningnummers: ${all.join(" en ")}. Het bestand zegt niet wanneer dat veranderde.` : `${name(s.id)} has ${keys.length} account numbers: ${all.join(" and ")}. The file does not say when that changed.`;
    }));
  }

  // ── Paid twice, and payments without a bill ─────────────────────────────────────────────────────────────────────
  const billsBy = groupBy(f.bills, (b) => b.supplier), paidBy = groupBy(f.payments, (p) => p.supplier), openBy = groupBy(f.opening.items, (o) => o.supplier);
  // What all searches for amounts that add up may take together, so a strange file cannot keep the page busy.
  const effort = { left: 10_000_000 };
  let lookups = 0;
  const noBill = new Set<string>(), startUnknown = new Set(f.opening.unknown);
  for (const [id, allPayments] of paidBy) {
    const mine = billsBy.get(id) ?? [], open = openBy.get(id) ?? [];
    // Every bill with what is still to pay on it: first the payments that name its number, then the others.
    const minePlus = mine.filter((b) => b.cents > 0);
    const byNumber = new Map<string, Item[]>(), items: Item[] = [], cents1 = new Set<number>();
    for (const b of [...mine, ...open.map((o) => ({ ...o, date: f.start }))]) {
      const k = numberKey(b.number), had = k ? byNumber.get(k) : undefined;
      if (b.cents > 0) cents1.add(b.cents);
      // Lines of one bill are one bill; a contract number on every month's bill is a bill a month.
      const same = had?.[had.length - 1];
      if (same && (daysBetween(same.date, b.date) < 6 || had!.length > 400)) { same.cents += b.cents; continue; }
      const item: Item = { cents: b.cents, date: b.date, lump: !k && b.date === f.start && open.length > 0 };
      items.push(item);
      if (had) had.push(item); else if (k) byNumber.set(k, [item]);
    }
    const lumps = items.filter((i) => i.lump);
    if (lumps.length > 50) { const [first, ...more] = lumps; for (const i of more) { first!.cents += i.cents; i.cents = 0; } }
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // The file may not say what was open at the start: then an early payment without a bill here can be last year's.
    const early = (p: Payment) => (!f.opening.known || startUnknown.has(id)) && daysBetween(p.date, f.start) <= EARLY_DAYS && !byNumber.has(numberKey(p.number));
    const count = byDate(allPayments).filter((p) => p.cents < 0 || !early(p));
    // What came back: money, whenever, or a credit note within two months. Each undoes one payment, not every one.
    const returns: { cents: number; date: string; credit: boolean }[] = mine.filter((b) => b.cents < 0).map((b) => ({ cents: -b.cents, date: b.date, credit: true }));
    const undone = (p: Payment): boolean => {
      const i = returns.findIndex((r) => r.cents === p.cents && (r.credit ? daysBetween(r.date, p.date) <= 62 : r.date >= p.date));
      if (i >= 0) returns.splice(i, 1);
      return i >= 0;
    };
    const doubles: { cents: number; name: () => void }[] = [];
    const namedCents = new Set<number>();
    /** `times`: how often this one bill was paid, as far as the file shows. */
    const nameDouble = (g: Payment[], nr: string, within?: Payment, times = 2) => {
      const d = byDate(g);
      let [a, b]: [Payment, Payment] = [d[0]!, d[1] ?? d[0]!];
      for (let i = 1; i < d.length; i++) if (daysBetween(d[i]!.date, d[i - 1]!.date) < daysBetween(a.date, b.date)) [a, b] = [d[i - 1]!, d[i]!];
      namedCents.add(b.cents);
      if (within) {
        doubles.push({ cents: a.cents, name: () => add("paid_twice", [id], a.cents, byDate([a, within]).map(row), both((l, money, day) => (l === "nl"
          ? `${nr ? `Factuur ${nr} van ${name(id)}` : `Een factuur van ${name(id)}`}, ${money(a.cents)}, lijkt twee keer betaald: apart op ${day(a.date)}, en samen met een andere factuur (${money(within.cents)}) op ${day(within.date)}.`
          : `${nr ? `Bill ${nr} from ${name(id)}` : `One bill from ${name(id)}`}, ${money(a.cents)}, seems paid twice: alone on ${day(a.date)}, and together with another bill (${money(within.cents)}) on ${day(within.date)}.`))) });
        return;
      }
      if (times > 2) {
        const all = d.slice(-times);
        doubles.push({ cents: b.cents * (times - 1), name: () => add("paid_twice", [id], b.cents, all.map(row), both((l, money, day) => (l === "nl"
          ? `${nr ? `Factuur ${nr} van ${name(id)}` : `Een factuur van ${name(id)}`} is ${times} keer betaald, elke keer ${money(b.cents)}: van ${day(all[0]!.date)} tot ${day(all[all.length - 1]!.date)}.`
          : `${nr ? `Bill ${nr} from ${name(id)}` : `One bill from ${name(id)}`} was paid ${times} times, ${money(b.cents)} each time: from ${day(all[0]!.date)} to ${day(all[all.length - 1]!.date)}.`))) });
        return;
      }
      doubles.push({ cents: b.cents, name: () => add("paid_twice", [id], b.cents, [a, b].map(row), both((l, money, day) => (l === "nl"
        ? `${nr ? `Factuur ${nr} van ${name(id)}` : `Een factuur van ${name(id)}`} is twee keer betaald: ${money(b.cents)} op ${day(a.date)} en ${a.date === b.date ? "nog eens, geboekt op dezelfde dag" : `op ${day(b.date)}`}.`
        : `${nr ? `Bill ${nr} from ${name(id)}` : `One bill from ${name(id)}`} was paid twice: ${money(b.cents)} on ${day(a.date)} and ${a.date === b.date ? "once more, booked on the same day" : `on ${day(b.date)}`}.`))) });
    };
    const rest: Payment[] = [];
    const onNumber = new Map<string, Payment[]>();
    for (const p of count) {
      const k = numberKey(p.number), on = k ? byNumber.get(k) : undefined;
      if (!on) { if (p.cents > 0) rest.push(p); else returns.push({ cents: -p.cents, date: p.date, credit: false }); continue; }
      (on.find((i) => i.cents === p.cents) ?? on.find((i) => i.cents > 0) ?? on[on.length - 1]!).cents -= p.cents;
      if (p.cents > 0) { const l = onNumber.get(k); if (l) l.push(p); else onNumber.set(k, [p]); }
    }
    for (const [k, g] of onNumber) {
      const over = -sum(byNumber.get(k)!);
      if (g.length < 2 || over <= 0) continue;
      const again = [...groupBy(g, (p) => String(p.cents)).values()].filter((x) => x.length > 1).sort((a, b) => b[0]!.cents - a[0]!.cents)[0];
      if (again) {
        const extra = byDate(again).slice(-Math.min(again.length - 1, Math.floor(over / again[0]!.cents))), stay = over >= again[0]!.cents ? extra.filter((p) => !undone(p)) : [];
        if (stay.length) nameDouble(again, again[0]!.number, undefined, stay.length + 1);
      }
      for (const i of byNumber.get(k)!) i.cents = 0;
    }
    const nameAll = () => {
      // One refund for more than one double payment.
      for (const r of returns.filter((x) => !x.credit)) { const some = together(doubles, r.cents, effort); if (some) for (const i of [...some].sort((a, b) => b - a)) doubles.splice(i, 1); }
      for (const x of doubles) x.name();
    };
    if (collective(id)) { nameAll(); continue; }
    // The latest first, so the earliest is taken from the end.
    const exact = groupBy(items.filter((i) => i.cents > 0).reverse(), (i) => String(i.cents));
    const lump = items.filter((i) => i.lump && i.cents > 0);
    const unmatched: Payment[] = [];
    for (const p of rest) {
      const list = exact.get(String(p.cents)) ?? [];
      while (list.length && list[list.length - 1]!.cents !== p.cents) list.pop();
      const same = list.pop();
      if (same) { same.cents = 0; continue; }
      const old = lump.find((i) => i.cents >= p.cents);
      if (old) { old.cents -= p.cents; continue; }
      if (++lookups > 20_000 || (items.length > 5_000 && lookups > 1_000)) { lookups = Math.max(lookups, 20_001); continue; }
      const before = items.filter((i) => i.cents !== 0 && i.date <= p.date).slice(-24), some = together(before, p.cents, effort);
      if (some) { for (const i of some) before[i]!.cents = 0; continue; }
      unmatched.push(p);
    }
    // A little more or less than one bill still open: a discount, or the bank's costs. Only after every exact match, and
    // not for the exact amount of another bill.
    if (unmatched.length < 200) for (const p of [...unmatched]) {
      const near = cents1.has(p.cents) ? undefined : items.find((i) => i.cents > 0 && Math.abs(i.cents - p.cents) <= i.cents * 0.03);
      if (near) { near.cents = 0; unmatched.splice(unmatched.indexOf(p), 1); }
    }
    // One bill in parts, or a deposit before it.
    if (unmatched.length < 200) for (const i of items.filter((x) => x.cents > 0).slice(0, 200)) { const parts = together(unmatched, i.cents, effort); if (parts) { i.cents = 0; for (const n of [...parts].sort((a, b) => b - a)) unmatched.splice(n, 1); } }
    const allBy = groupBy(count.filter((p) => p.cents > 0), (p) => String(p.cents)), loose: Payment[] = [];
    // Two or three recent bills that are together this payment, one of them already paid alone.
    const within = (p: Payment): Payment | null => {
      const bs = minePlus.filter((b) => b.date <= p.date && daysBetween(b.date, p.date) <= 120 && b.cents < p.cents).slice(-12);
      for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) for (let k = j; k < bs.length; k++) {
        const set = k === j ? [bs[i]!, bs[j]!] : [bs[i]!, bs[j]!, bs[k]!];
        if (sum(set) !== p.cents) continue;
        for (const b of set) { const alone = allBy.get(String(b.cents)); if (alone?.length === 1 && daysBetween(alone[0]!.date, p.date) <= 120) return alone[0]!; }
      }
      return null;
    };
    const still = unmatched.slice(0, 500).filter((p) => !undone(p)), stillN = countBy(still, (p) => String(p.cents));
    for (const p of still) {
      // Out of effort, nothing is certain enough to name.
      if (namedCents.has(p.cents) || effort.left <= 0) continue;
      const g = allBy.get(String(p.cents))!, inside = g.length === 1 ? within(p) : null;
      if (inside) { nameDouble([inside], inside.number, p); continue; }
      if (g.length > 1 && (cents1.has(p.cents) || (p.number && g.some((q) => q !== p && numberKey(q.number) === numberKey(p.number))))) nameDouble(g, [...g].reverse().find((q) => q.number)?.number ?? "", undefined, Math.min(g.length, stillN.get(String(p.cents))! + 1));
      // Unpaid bills of that day or before may be what this pays a part of.
      else if (items.reduce((s, i) => (i.cents > 0 && i.date <= p.date ? s + i.cents : s), 0) < p.cents) loose.push(p);
    }
    nameAll();
    if (!loose.length) continue;
    noBill.add(id);
    const g = byDate(loose), total = sum(g), a = g[0]!, b = g[g.length - 1]!;
    const round = g.length === 1 && isRound(a.cents) && allPayments.length === 1 && !mine.length;
    add("payment_no_bill", [id], total, g.map(row), both((l, money, day) => (l === "nl"
      ? `${name(id)}: ${g.length === 1 ? `de betaling van ${money(total)} op ${day(a.date)}` : `${g.length} betalingen, samen ${money(total)}, ${a.date === b.date ? `op ${day(a.date)}` : `van ${day(a.date)} tot ${day(b.date)}`}`}. Er is geen factuur bij gevonden in dit bestand.${round ? " Het is een rond bedrag, en de enige betaling aan deze leverancier." : ""}`
      : `${name(id)}: ${g.length === 1 ? `the payment of ${money(total)} on ${day(a.date)}` : `${g.length} payments, ${money(total)} together, ${a.date === b.date ? `on ${day(a.date)}` : `from ${day(a.date)} to ${day(b.date)}`}`}. No bill for it was found in this file.${round ? " It is a round amount, and the only payment to this supplier." : ""}`)), round ? ["round_once"] : []);
  }

  // ── A round amount to a supplier used once ──────────────────────────────────────────────────────────────────────
  for (const id of active) {
    const b = billsBy.get(id) ?? [], p = paidBy.get(id) ?? [], x = b[0] ?? p[0];
    if (noBill.has(id) || collective(id) || !x || b.length > 1 || p.length > 1 || openBy.has(id) || !isRound(x.cents)) continue;
    add("round_once", [id], x.cents, [...b, ...p].map(row), both((l, money, day) => (l === "nl"
      ? `${name(id)} komt één keer voor dit jaar, met een rond bedrag: ${money(x.cents)} op ${day(x.date)}.` : `${name(id)} appears once this year, with a round amount: ${money(x.cents)} on ${day(x.date)}.`)));
  }

  const limits = notChecked(f, bills, paid, inUse.filter((s) => collective(s.id)).map((s) => s.name || s.id));
  if (effort.left <= 0 || lookups > 20_000) limits.unshift({ nl: "Dit bestand is te ingewikkeld om elke betaling te vergelijken. Er kan iets ontbreken.", en: "This file is too complex to compare every payment. Something may be missing." });
  findings.sort((a, b) => b.cents - a.cents);
  return { findings, notChecked: limits, counts: { suppliers: inUse.length, bills: bills.length, payments: paid.length } };
}

const isRound = (cents: number) => cents >= ROUND_FROM_CENTS && cents % 10_000 === 0;

/** What this file does not hold, and what could not be checked because of it. */
function notChecked(f: Facts, bills: Bill[], paid: Payment[], collective: string[]): Both[] {
  const out: Both[] = [];
  const say = (nl: string, en: string) => { out.push({ nl, en }); };
  const listed = f.suppliers.some((s) => s.accounts.length), used = paid.filter((p) => p.account).length;
  if (!f.seen.creditorAccounts.length) say("Er is geen rekening voor crediteuren gevonden. De facturen en betalingen zijn niet gecontroleerd.", "No creditors' account was found. The bills and payments were not checked.");
  else if (f.seen.guessedAccounts) say(`Het bestand zegt niet welke rekening voor crediteuren is. We namen ${f.seen.creditorAccounts.join(", ")}.`, `The file does not say which account is for creditors. We took ${f.seen.creditorAccounts.join(", ")}.`);
  if (!listed && !used) say("Er staan geen rekeningnummers van leveranciers in. Of een rekening veranderde of gedeeld wordt, is niet te zien.", "It holds no account numbers of suppliers. Whether an account changed or is shared cannot be seen.");
  else if (!used) say("Bij de betalingen staat geen rekeningnummer, alleen bij de leveranciers.", "The payments have no account number, only the suppliers do.");
  else if (used < paid.length) say(`Betalingen zonder rekeningnummer: ${paid.length - used} van ${paid.length}.`, `Payments without an account number: ${paid.length - used} of ${paid.length}.`);
  if (collective.length) say(`Onder ${collective.slice(0, 3).join(", ")} staan meer bedrijven samen. Daar is niet per leverancier gekeken.`, `${collective.slice(0, 3).join(", ")} holds more than one firm. Nothing was compared per supplier there.`);
  const noNumber = bills.filter((b) => !b.number).length;
  if (noNumber) say(`Facturen zonder factuurnummer: ${noNumber} van ${bills.length}.`, `Bills without an invoice number: ${noNumber} of ${bills.length}.`);
  if (!f.opening.known) say(`Het bestand zegt niet welke facturen op 1 januari nog open stonden. Betalingen uit de eerste ${EARLY_DAYS} dagen zonder factuur zijn daarom niet genoemd.`.replace("1 januari", dayText(f.start, "nl")), `The file does not say which bills were still open on ${dayText(f.start, "en")}. Payments in the first ${EARLY_DAYS} days without a bill are therefore not named.`);
  else if (f.opening.unknown.length) say(`Niet bij elke leverancier staat wat er op ${dayText(f.start, "nl")} nog open stond (${f.opening.unknown.length} zonder). Hun betalingen uit de eerste ${EARLY_DAYS} dagen zonder factuur zijn niet genoemd.`, `Not every supplier has what was still open on ${dayText(f.start, "en")} (${f.opening.unknown.length} without). Their payments in the first ${EARLY_DAYS} days without a bill are not named.`);
  if (f.seen.withoutSupplier) say(`Boekingen op crediteuren zonder leverancier: ${f.seen.withoutSupplier}. Die zijn niet gecontroleerd.`, `Bookings on creditors without a supplier: ${f.seen.withoutSupplier}. Those were not checked.`);
  if (f.seen.unread) say(`Regels die niet te lezen waren: ${f.seen.unread}.`, `Lines that could not be read: ${f.seen.unread}.`);
  if (f.seen.saysLines !== null && f.seen.saysLines !== f.seen.lines) say(`Het bestand noemt ${f.seen.saysLines} regels, maar er staan er ${f.seen.lines} in. Misschien is het niet compleet.`, `The file says it has ${f.seen.saysLines} lines, but holds ${f.seen.lines}. It may not be complete.`);
  say("Een auditfile heeft geen scans van facturen. Wat er op de factuur zelf staat, is niet gecontroleerd.", "An audit file has no scans of bills. What the bill itself says was not checked.");
  say("Een verschil tussen een factuur en wat erop betaald is, is niet genoemd.", "A difference between a bill and what was paid on it is not named.");
  say("Een betaling die niet via crediteuren is geboekt, is niet gecontroleerd.", "A payment that was not booked through creditors was not checked.");
  return out;
}
