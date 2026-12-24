// The monthly look at suppliers (docs/security/sentinel-lab.md): what a person should see once a month, because no rule
// can tell a patient fraud from an ordinary supplier. A pure function over the watch's facts: at most four rows, the most
// money first, each one plain sentence in Dutch and in English. It finds and says; it holds, pays and approves nothing.
//
// It compares whole calendar months (UTC): the last three, and the same three a year before. Where the company's history
// is too short for that, or the ledger does not say who did what, it says so instead of showing an empty figure.

import type { Fact, PayeeFact, PaymentFact } from "./facts.js";

/** A list that is always long is soon not read. These lines keep an honest company near three rows a month (docs/security/sentinel-lab.md). */
export const LOOK_ROWS = 4;
/** A known supplier is listed when it got over this much more than a year before, and the rise is worth it: per mille of all that was paid in the three months. */
export const GROWN_PERCENT = 50, GROWN_WORTH = 10;
/** The same for all a new supplier was paid. */
export const NEW_WORTH = 2;
export type Reason = "new" | "grown" | "more-small-bills" | "one-person";
export interface Words { nl: string; en: string }

/** "I know them", as it was recorded: until when, what the list said that day, and whether the person who said it may be the only one behind this supplier. */
export interface KnownAnswer { supplier: string; own: boolean; until: string; reasons: readonly Reason[]; paid_cents: number; /** Payments of unknown value then. */ unvalued: number }

export interface LookInput {
  /** Payments that were really paid, payees added, for one company. */
  facts: readonly Fact[];
  now: Date;
  /** How to call a supplier and a person on the page; a key or id without a name is shown as it is. */
  names?: ReadonlyMap<string, string>;
  people?: ReadonlyMap<string, string>;
  /** Suppliers an agent put on file. */
  byAgent?: ReadonlySet<string>;
  /** Who signed payments of a supplier (ids), one entry per payment. */
  signers?: ReadonlyMap<string, readonly string[]>;
  known?: readonly KnownAnswer[];
  /** Rows of the ledger that could not be read. */
  unread?: number;
}
export interface LookRow extends Words {
  supplier: string;
  reasons: Reason[];
  /** Paid in the three months; for a new supplier, all it was paid. In euro cents. */
  paid_cents: number;
  /** Its payments whose value in euros is unknown, which paid_cents leaves out. */
  unvalued: number;
  /** Who put it on file, and who alone ever did anything for it (ids), when several people work here: they do not clear it. */
  hands: string[];
}
export interface Look {
  /** The first day of the three months, and the day after the last. */
  from: string; to: string;
  rows: LookRow[];
  /** All of them, the rows beyond the four too: for checking an answer, not for the page. */
  every: LookRow[];
  /** Rows beyond the four, and rows somebody already knows. */
  more: number; known: number;
  /** What the list could not look at, and why. */
  notes: Words[];
}

const MONTHS = { nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
/** A name on the page is data: one line, no control or direction marks, not endless. */
const plain = (name: string) => { const s = name.normalize("NFKC").replace(/[\p{C}\p{Z}\s]+/gu, " ").trim(); return s.length > 60 ? `${s.slice(0, 59)}…` : s; };
const euro = (cents: number): Words => { const n = String(Math.round(cents / 100)), dot = (c: string) => n.replace(/\B(?=(\d{3})+$)/g, c); return { nl: `€ ${dot(".")}`, en: `EUR ${dot(",")}` }; };
const bills = (n: number): Words => ({ nl: n === 1 ? "1 rekening" : `${n} rekeningen`, en: n === 1 ? "1 bill" : `${n} bills` });
const sum = (xs: readonly PaymentFact[]) => xs.reduce((a, p) => a + (p.eur_cents ?? 0), 0);

export function supplierLook(o: LookInput): Look {
  const y = o.now.getUTCFullYear(), m = o.now.getUTCMonth(), month = (back: number) => Date.UTC(y, m - back, 1), from = month(3), to = month(0), now = o.now.getTime();
  const at = (f: Fact) => Date.parse(f.at), facts = o.facts.filter((f) => at(f) <= now);
  const pays = facts.filter((f): f is PaymentFact => f.t === "payment" && f.paid).sort((a, b) => at(a) - at(b)), notes: Words[] = [], rows: LookRow[] = [];
  if (o.unread) notes.push({ nl: `${o.unread} ${o.unread === 1 ? "regel" : "regels"} van uw administratie kon Purser niet lezen; die ${o.unread === 1 ? "telt" : "tellen"} hier niet mee.`, en: `Purser could not read ${o.unread} ${o.unread === 1 ? "row" : "rows"} of your books, so the list leaves ${o.unread === 1 ? "it" : "them"} out.` });
  const out = (known = 0): Look => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), rows: rows.slice(0, LOOK_ROWS), every: rows, more: Math.max(0, rows.length - LOOK_ROWS), known, notes });
  if (!pays.length) { notes.push({ nl: "Er is nog niets betaald, dus er is nog niets om naar te kijken.", en: "Nothing has been paid yet, so there is nothing to look at yet." }); return out(); }

  const start = at(pays[0]!), hasYear = start < month(14), hasHalf = start < month(5);
  if (!hasYear) {
    const months = Math.floor((now - start) / (30.44 * 86_400_000)), n = Math.max(1, months);
    notes.push({ nl: `Purser kent uw betalingen pas ${months < 1 ? "minder dan een maand" : n === 1 ? "1 maand" : `${n} maanden`}. Vergelijken met dezelfde maanden vorig jaar kan dus nog niet.`, en: `Purser has known your payments for ${months < 1 ? "less than a month" : n === 1 ? "1 month" : `${n} months`} only, so it cannot compare with the same months last year yet.` });
  }
  if (start >= from) notes.push({ nl: "Alle leveranciers zijn hier nog nieuw. Alleen wie later werd toegevoegd, staat hieronder.", en: "Every supplier is still new here. Only those added later are listed below." });

  const added = new Map<string, PayeeFact>(), by = new Map<string, PaymentFact[]>();
  for (const f of facts) if (f.t === "payee" && f.what === "added" && !added.has(f.supplier)) added.set(f.supplier, f);
  for (const p of pays) { const xs = by.get(p.supplier); if (xs) xs.push(p); else by.set(p.supplier, [p]); }

  // Who did something for a supplier: put it on file, typed a bill in, signed a payment. "somebody" is nobody's id.
  const touched = new Map<string, string[]>(), steps = new Map<string, number>(), id = (x: string | null | undefined) => (x && x !== "somebody" ? [x] : []);
  for (const [s, xs] of by) {
    const each = [id(added.get(s)?.by), xs.flatMap((p) => id(p.by)), [...(o.signers?.get(s) ?? [])]];
    touched.set(s, each.flat()); steps.set(s, each.filter((x) => x.length).length);
  }
  const everybody = new Set([...touched.values()].flat()), typed = [...by.keys()].some((s) => id(added.get(s)?.by).length || by.get(s)!.some((p) => id(p.by).length));
  if (!typed) notes.push({ nl: "Purser legt nog niet vast wie een leverancier toevoegt of een rekening invoert. Of maar één persoon eraan komt, is dus niet te zeggen.", en: "Purser does not record yet who adds a supplier or types in a bill, so it cannot say whether only one person touches one." });
  else if (everybody.size === 1) notes.push({ nl: "Bij u werkt maar één persoon met Purser. Of maar één persoon aan een leverancier komt, zegt hier dus niets.", en: "Only one person works with Purser at your company, so whether only one person touches a supplier says nothing here." });
  const blank = pays.filter((p) => p.eur_cents === null && at(p) >= from), unknown = blank.length, since = (s: string) => at(pays.find((p) => p.supplier === s)!), whose = [...new Set(blank.map((p) => p.supplier))].sort((a, b) => Number(since(a) >= from) - Number(since(b) >= from) || (a < b ? -1 : 1)), named = whose.slice(0, 5).map((s) => plain(o.names?.get(s) ?? s)).join(", ");
  // Named, those it knew before these months first: they are otherwise not listed, for nobody can say whether they were paid more than before.
  const more = whose.length > 5 ? { nl: ` en ${whose.length - 5} andere`, en: ` and ${whose.length - 5} more` } : { nl: "", en: "" };
  if (unknown) notes.push({ nl: `Van ${bills(unknown).nl} is de waarde in euro niet bekend (${named}${more.nl}); die ${unknown === 1 ? "telt" : "tellen"} niet mee in de bedragen.`, en: `The value in euros of ${bills(unknown).en} is not known (${named}${more.en}), so the amounts leave ${unknown === 1 ? "it" : "them"} out.` });

  const span = { nl: `${MONTHS.nl[(m + 9) % 12]} tot en met ${MONTHS.nl[(m + 11) % 12]}`, en: `${MONTHS.en[(m + 9) % 12]} to ${MONTHS.en[(m + 11) % 12]}` };
  const quarter = sum(pays.filter((p) => at(p) >= from && at(p) < to));
  let known = 0;
  for (const [supplier, all] of by) {
    const add = added.get(supplier), first = Math.min(at(all[0]!), add ? at(add) : Infinity), within = (a: number, b: number) => all.filter((p) => at(p) >= a && at(p) < b);
    const late = within(from, to), year = within(month(15), month(12)), unvalued = all.filter((p) => p.eur_cents === null).length, reasons: Reason[] = [], said: Words[] = [];
    // Everything is new in a company's first months: only what somebody put on file after its first month there.
    // And new for as long as it was paid too little to be listed: else a first bill of nothing would hide it for a year.
    // Not when a bill before had no known value: that says nothing about how little it was.
    const was = sum(year), later = start < from ? first > start + 31 * 86_400_000 : !!add && at(add) > start + 31 * 86_400_000;
    const isNew = first >= from ? start < from || later : later && was === 0 && all.every((p) => at(p) >= month(1) || p.eur_cents !== null) && sum(all.filter((p) => at(p) < month(1))) * 1000 < quarter * NEW_WORTH;
    let paid = sum(late);
    if (isNew) paid = sum(all);
    if (isNew && (paid * 1000 >= quarter * NEW_WORTH || unvalued)) {
      const who = o.people?.get(add?.by ?? "") ?? (add?.by && add.by !== "somebody" ? add.by : null), value = euro(paid), n = bills(all.length), blind: Words = unvalued ? { nl: ` (van ${unvalued} is de waarde in euro niet bekend)`, en: ` (the value in euros of ${unvalued} is not known)` } : { nl: "", en: "" }, d = new Date(first), day = d.getUTCDate(), mo = d.getUTCMonth();
      const door: Words = who ? { nl: `door ${plain(who)}`, en: `by ${plain(who)}` } : o.byAgent?.has(supplier) ? { nl: "door een agent van Purser", en: "by one of Purser's agents" } : { nl: "door wie, is niet vastgelegd", en: "by whom is not recorded" };
      reasons.push("new"); said.push({ nl: `is nieuw sinds ${day} ${MONTHS.nl[mo]} (toegevoegd ${door.nl}) en kreeg al ${value.nl} op ${n.nl}${blind.nl}`, en: `is new since ${day} ${MONTHS.en[mo]} (added ${door.en}) and was already paid ${value.en} on ${n.en}${blind.en}` });
    }
    if (!isNew && hasYear && was > 0 && sum(late) * 100 > was * (100 + GROWN_PERCENT) && (sum(late) - was) * 1000 >= quarter * GROWN_WORTH) {
      const a = euro(sum(late)), b = euro(was), pct = Math.floor((sum(late) / was - 1) * 100);
      reasons.push("grown"); said.push({ nl: `kreeg ${a.nl} van ${span.nl}, ${pct}% meer dan in dezelfde maanden vorig jaar (${b.nl})`, en: `was paid ${a.en} from ${span.en}, ${pct}% more than in the same months last year (${b.en})` });
    }
    // Against last year where there is one, else against the three months before.
    const before = hasYear && year.length ? year.length : hasHalf ? within(month(6), from).length : 0;
    if (!isNew && before && late.length >= before + 2 && late.length * 2 >= before * 3 && late.every((p) => p.alone_cents !== null && p.eur_cents !== null && p.eur_cents <= p.alone_cents) && paid > late[0]!.alone_cents!) {
      const e = euro(paid), then: Words = hasYear && year.length ? { nl: "een jaar eerder", en: "a year earlier" } : { nl: "in de drie maanden ervoor", en: "in the three months before" };
      reasons.push("more-small-bills"); said.push({ nl: `stuurde ${bills(late.length).nl} (${then.nl} ${before}), elk onder uw limiet, samen ${e.nl}`, en: `sent ${bills(late.length).en} (${then.en}: ${before}), each under your limit, ${e.en} together` });
    }
    // One person did two different steps, where another pair of eyes belongs, and nobody else did any.
    const hands = touched.get(supplier)!, one = new Set(hands);
    if (everybody.size > 1 && one.size === 1 && steps.get(supplier)! >= 2 && (late.length || isNew)) {
      const who = plain(o.people?.get(hands[0]!) ?? hands[0]!);
      reasons.push("one-person"); said.push({ nl: `gaat alleen door de handen van ${who}`, en: `only ever passes through the hands of ${who}` });
    }
    if (!reasons.length) continue;
    // Known and nothing new to say: left off until the answer ends. A new supplier is paid more every month, so only four
    // times what was known brings it back; any other, a quarter more. Nobody's own answer clears a supplier they alone handle or added.
    const alone = [...new Set([...id(add?.by), ...(one.size === 1 ? one : [])])];
    if ((o.known ?? []).some((k) => k.supplier === supplier && Date.parse(k.until) > now && !(k.own && everybody.size > 1 && alone.length) && unvalued <= k.unvalued && reasons.every((r) => k.reasons.includes(r)) && (isNew ? paid <= k.paid_cents * 4 : paid * 4 <= k.paid_cents * 5))) { known++; continue; }
    const name = plain(o.names?.get(supplier) ?? supplier);
    rows.push({ supplier, reasons, paid_cents: paid, unvalued, hands: alone, nl: `${name} ${said.map((x) => x.nl).join("; ")}.`, en: `${name} ${said.map((x) => x.en).join("; ")}.` });
  }
  rows.sort((a, b) => b.paid_cents - a.paid_cents || (a.supplier < b.supplier ? -1 : 1));
  // What nobody could value may be the most of all: those of these months first, but never more than half of the list.
  const blind = new Set(rows.filter((r) => by.get(r.supplier)!.some((p) => p.eur_cents === null && at(p) >= from)).slice(0, LOOK_ROWS / 2));
  rows.sort((a, b) => Number(blind.has(b)) - Number(blind.has(a)));
  return out(known);
}
