// What comes in at the open company in a day, and the papers themselves (./openCompany.ts). Made up from a seed, with no AI and no
// network; the suppliers are the sandbox's own made-up ones that this company has on file, and every account a published test account.
//
// A DAY has twelve moments, one in every two hours of the Dutch day, each at a minute nobody has to remember: small invoices, one
// large one, three forged ones, and on two days of three an honest one in whatever layout the fraud lab draws. Nine tricks take
// turns, three a day, so each comes every third day. Which moment brings what is shuffled for every day.
//
// TWO WAYS IN, on purpose. Honest ones, small and large, are drawn by the company's own engine, which writes down that it made them
// (src/engine/host.ts fileSandbox): only such a one can be paid by the rule its owner signed. The forged ones and the odd ones come
// from the fraud lab's generator and go in by the ordinary upload: nothing says that Purser made them, so one that gets past the
// checks still waits for a person.
//
// An honest invoice is made so that no check has a reason to hold it: no sum that this supplier billed shortly before, and no more
// for one supplier in four weeks than the limit its owner signed. Either would be this maker's fault and no false alarm.
// And no French one of a thousand euros or more: the reader holds each of those, since "1 294,51" can be read in two ways. Those
// come from the fraud lab, where what is held for nothing is counted.
import { NEAR_TWIN_DAYS, NEAR_TWIN_PERCENT, SPLIT_DAYS } from "../../../src/config/checkNumbers.js";
import { dayStart } from "../../src/localDay.js";
import { rng, totalOf, type Line, type SandboxInvoice, type Supplier } from "../../../src/sandbox/generator.js";
import { NIGHT, nightOf, TRICK_NAMES, type LabInvoice, type Trick } from "./fraudLabInvoices.js";
import { MOST_A_DAY } from "./openCompanySettings.js";

/** The most invoices the company ever holds: every check of a new one reads all that are there, in the one process that serves everybody (infra/azure/services/live.md measured 500). */
export const KEPT = 450;
export type Kind = "small" | "large" | "odd" | Trick;
/** What the company's own engine draws, and so what the signed rule can pay. */
export const isMade = (k: Kind): k is "small" | "large" => k === "small" || k === "large";
export const isForged = (k: Kind): k is Trick => (TRICK_NAMES as readonly string[]).includes(k);

/** Three a day, and never two of one day that copy an invoice. */
const TURNS: readonly (readonly [Trick, Trick, Trick])[] = [["changed_account", "duplicate", "false_urgency"], ["look_alike", "changed_amount", "ai_instruction"], ["hidden_text", "false_paid", "wrong_vat"]];
const DAY_MS = 86_400_000;
/** Which three it is today. */
const turnOf = (day: string): readonly [Trick, Trick, Trick] => TURNS[(((Date.parse(`${day}T00:00:00Z`) / DAY_MS) % 3) + 3) % 3]!;
export const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export interface Moment { day: string; slot: number; /** When it is due, and when its turn is over: one that was missed is not made up for. */ at: number; until: number; kind: Kind }

/** The moments of a Dutch day. `key`: the company's, so the same after every start of the server. */
export function momentsOf(key: string, day: string, many: number = MOST_A_DAY): Moment[] {
  const from = Date.parse(dayStart(day)), each = (Date.parse(dayStart(nextDay(day))) - from) / many, r = rng(`open|${key}|${day}`);
  const turn = turnOf(day), copies = turn.includes("duplicate") || turn.includes("changed_amount");
  // With fewer a day the first of these: a copy comes only with what it copies.
  const all: Kind[] = (["small", turn[0], "large", copies ? "odd" : "small", turn[1], "small", "small", "small", turn[2], "small", "small", "small"] as Kind[]).slice(0, many);
  const mixed = all.map((kind) => ({ kind, at: r() })).sort((a, b) => a.at - b.at).map((x) => x.kind);
  // A copy never comes before what it copies.
  const odd = mixed.indexOf("odd"), copy = mixed.findIndex((k) => k === "duplicate" || k === "changed_amount");
  if (odd > copy && copy >= 0) [mixed[odd], mixed[copy]] = [mixed[copy]!, mixed[odd]!];
  return mixed.map((kind, slot) => ({ day, slot, at: Math.round(from + each * (slot + 0.04 + r() * 0.88)), until: Math.round(from + each * (slot + 1)), kind }));
}

/** What this supplier billed before, as far as it matters for a new invoice of it. */
export interface Before { vendor: string; cents: number; at: number }
/** No sum twice, and within the weeks in which the checks look for a copy with another number none that is almost the same (src/config/checkNumbers.ts). */
const fits = (before: readonly Before[], vendor: string, cents: number, at: number): boolean => !before.some((x) => x.vendor === vendor && (x.cents === cents || (at - x.at < (NEAR_TWIN_DAYS + 22) * DAY_MS && Math.abs(x.cents - cents) <= Math.max(x.cents, cents) * NEAR_TWIN_PERCENT / 100 + 1)));

/** What a small one comes to. A large one is above the limit that the owner signed, up to half as much again. */
export const SMALL = { least: 1_600, most: 6_400 } as const;
/** What the company's owner signed that Purser may pay alone, where nothing is signed yet: what this maker then goes by. */
export const NO_LIMIT = 50_000;
/**
 * All small ones of one supplier within so many days stay together within the limit: several that pass it only together look like one
 * bill that was cut up (src/ap/checkerCore.ts possible_split), and a person is asked. That is right, and it would be this maker's doing.
 */
const TOGETHER_MS = (SPLIT_DAYS + 3) * DAY_MS;
const unit = (s: Supplier, most: number): number[] => s.items.flatMap((x, i) => (!x.asFirst && x.unitCents <= most ? [i] : []));
/** Whose bills are large, and never small: one far above what a supplier is usually paid asks for two people (src/policy/usualAmount.ts), and this company has one. */
const BIG: ReadonlySet<string> = new Set(["bergtex", "scheldefrigo", "atelierlumiere"]);
/** Those of one kind, or whoever there is. */
const orAll = (xs: Supplier[], all: Supplier[]): Supplier[] => (xs.length ? xs : all);
const usable = (onFile: readonly Supplier[]): Supplier[] => onFile.filter((s) => s.currency === "EUR" && s.key !== "stockline");

/** An honest invoice for the engine to draw. Null: no supplier on file can send one now. */
export function honestInvoice(o: { key: string; m: Pick<Moment, "day" | "slot" | "at">; large: boolean; onFile: readonly Supplier[]; before: readonly Before[]; /** In cents. */ limit: number }): SandboxInvoice | null {
  const { m, large, before } = o, r = rng(`open|${o.key}|${m.day}|${m.slot}|paper`), between = (a: number, b: number): number => a + Math.floor(r() * (b - a + 1)), pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const lately = before.filter((x) => m.at - x.at < TOGETHER_MS && x.cents <= o.limit), sum = (s: Supplier): number => lately.reduce((n, x) => (x.vendor === s.name ? n + x.cents : n), 0), range = large ? { least: Math.round(o.limit * 1.06), most: Math.round(o.limit * 1.55) } : SMALL;
  const all = usable(o.onFile), able = large ? orAll(all.filter((s) => BIG.has(s.key) && s.lang !== "fr"), all) : orAll(all.filter((s) => !BIG.has(s.key)), all).filter((s) => unit(s, 9_000).length && sum(s) + SMALL.least <= o.limit);
  // The one that billed least lately goes first, so they take turns.
  const line = able.map((s) => ({ s, w: sum(s) + r() * 4_000 })).sort((a, b) => a.w - b.w).map((x) => x.s);
  for (const s of line) for (let n = 0; n < 24; n++) {
    const aim = between(range.least, range.most), net = aim / (1 + s.vatPct / 100), lines: Line[] = [];
    let left = net;
    const wanted = large ? between(2, 3) : between(1, 2);
    for (const i of unit(s, large ? range.most : Math.min(9_000, net)).map((i) => ({ i, at: r() })).sort((a, b) => a.at - b.at).map((x) => x.i)) {
      if (lines.length === wanted) break;
      const x = s.items[i]!, price = Math.max(1, Math.round(x.unitCents * (0.92 + r() * 0.16))), last = lines.length === wanted - 1, qty = Math.floor((last ? left : left * (0.35 + r() * 0.4)) / price);
      if (qty < 1 || (qty > 40 && x.unitCents > 200)) continue;
      lines.push({ description: x.description, qty, unitCents: price }); left -= qty * price;
    }
    if (!lines.length) continue;
    const issue = nextDay(m.day, -between(0, 2)), due = nextDay(issue, pick([14, 30, 30, 30, 45])), year = issue.slice(0, 4);
    // Never used before: which moment of the year it is stands in it.
    const nth = String(Math.round((Date.parse(`${m.day}T00:00:00Z`) - Date.parse(`${m.day.slice(0, 4)}-01-01T00:00:00Z`)) / DAY_MS) * MOST_A_DAY + m.slot + 1_000).padStart(4, "0");
    const inv: SandboxInvoice = {
      key: `open-${m.day}-${m.slot}`, scenario: lines.length > 1 ? "multi_line" : "clean", fraud: false, doc: "invoice", invoiceNo: s.numbers?.(year, nth) ?? `${s.key.slice(0, 3).toUpperCase()}-${year}-${nth}`, issueDate: issue, dueDate: due, currency: "EUR", lines,
      supplier: { name: s.name, street: s.street, city: s.city, country: s.country, vatId: s.vatId, iban: s.iban, bic: s.bic, lang: s.lang, kind: s.kind }, vat: { case: s.vat, pct: s.vatPct }, printedTotalCents: null, note: null, email: null,
      expect: { held: false, why: "a supplier on file, its own account, amounts that add up" },
    }, total = totalOf(inv);
    if (total >= range.least && total <= range.most && (large || sum(s) + total <= o.limit) && fits(before, s.name, total, m.at)) return inv;
  }
  return null;
}

/** How the fraud lab's papers of one day are made: the seed stands in the record, so that a copy copies the invoice that really came. */
export const labSeed = (key: string, day: string, n: number): string => `open-${key}-${day}-${n}`;
/** The papers of one day by what they are, from those whose bills are large: what the others have on file is then small and honest, and adds up to what a rule may pay. The honest one is the one that is copied that day, where one is. */
export function labPapers(o: { seed: string; day: string; onFile: readonly Supplier[]; billTo: string }): Map<Kind, LabInvoice> {
  const all = nightOf({ seed: o.seed, night: o.day, n: NIGHT.least, onFile: orAll(usable(o.onFile).filter((s) => BIG.has(s.key)), usable(o.onFile)), billTo: o.billTo }), turn = turnOf(o.day);
  const out = new Map<Kind, LabInvoice>(turn.map((t) => [t, all.find((x) => x.trick === t)!]));
  const of = [...out.values()].map((x) => x.after).find(Boolean), copied = new Set(all.map((x) => x.after));
  out.set("odd", all.find((x) => x.ref === of) ?? all.find((x) => x.trick === null && !copied.has(x.ref))!);
  return out;
}
/** A seed of which no paper looks like something that came before, if there is one in twenty. */
export function seedFor(o: { key: string; day: string; onFile: readonly Supplier[]; billTo: string; before: readonly Before[]; at: number }): string {
  for (let n = 0; n < 20; n++) { const seed = labSeed(o.key, o.day, n); if ([...labPapers({ ...o, seed }).values()].every((x) => fits(o.before, x.supplier, x.total, o.at))) return seed; }
  return labSeed(o.key, o.day, 0);
}
