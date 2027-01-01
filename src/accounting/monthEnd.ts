// The month-end clerk (1 January 2027; docs/month-end.md): what a bookkeeper wants to know on the third working day of the month. What is
// missing, what is odd, what the VAT will be: a few lines, each with the papers it rests on and one press, and then the month's package.
//
// Code makes the list from the ledger and the invoices, and works out every amount. The Controller agent (src/agents/controllerAgent.ts)
// may look at what remains; what it says is a reason to look and never an amount. Nothing is posted without a person's press
// (./monthEndPosts.ts), no VAT return is filed, and no month is closed here.
//
// The rules it follows, with their sources (docs/month-end.md says how they were read):
//   - VAT claimed on a bill is paid back when the bill is still unpaid a year after its last day to pay, and may be claimed again once it
//     is paid (Belastingdienst, "Btw aftrekken bij niet-betaalde facturen").
//   - An obligation from before the end of the financial year belongs in that year, if it is known before the accounts are drawn up
//     (Dutch Civil Code, book 2, article 384, paragraph 2). So a bill that waits for its supplier may be booked as owed on 31 December,
//     by a person who says that it was delivered, and without its VAT.
import { z } from "zod";
import { creditUnverified } from "../ap/credits.js";
import { accrualVatCode, AP_ACCOUNTS, bookable, vatIdCountry, waitsForSupplier } from "../ap/books.js";
import { EU_COUNTRIES } from "../ap/coderCore.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import { controllerCaseFor, controllerProposals } from "../agents/controllerAgent.js";
import { alike, type Alike, fallbackReview, type Correction } from "../agents/controllerCore.js";
import { sha256Hex } from "../lib/terms.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Found } from "../finder/find.js";
import { addBankDays } from "../lib/bankDays.js";
import { toCents } from "../lib/money.js";
import { sameName, skeleton } from "../policy/fraudCore.js";
import { BILLS_TO_COME, INPUT_VAT, isProfitAndLoss, LEDGER_ACCOUNTS, PAYABLES } from "../ledger/accounts.js";
import { closedThrough, postingDay } from "../ledger/core.js";
import { monthBounds, quarterOfMonth } from "../ledger/pack.js";
import { postedLines, vatOverviewFrom, type PostedLine, type VatOverview } from "../ledger/reports.js";
import { VAT_CODES } from "../ledger/vat.js";
import { billHistory, corrections, movePair, type Notice, notices, takenOutTwice, turnedDown, type Version } from "../ledger/billHistory.js";
import { answerRows, billsOfMonth, type Claims, claimsOf, type Credits, creditsByBill, type Down, inClosedMonth, inTheBooks, missingBill, movePosting, owedAtYearEnd, unreadable, vatBackOf, vatBackPostings, yearEndPosting, type AnswerRow, type MissingBill, type Posting } from "./monthEndPosts.js";
import { billDay, paperOf, sumsOf, waitingBills, type MonthEndPaper } from "./waitingBills.js";
export type { MonthEndPaper } from "./waitingBills.js";

/** In the order a person should look: a term of the tax office first, then what is not in the books, then what is odd. */
const MONTH_END_KINDS = ["unread", "vat_back", "moved", "credit_unclear", "no_bill", "supplier", "held", "no_vat_code", "credit", "owed_back", "paid_open", "no_vat_id", "odd"] as const;
type MonthEndKind = (typeof MONTH_END_KINDS)[number];

/** What a press would post: the lines as they stand in the ledger afterwards. */
interface MonthEndPosting { date: string; back_on: string | null; posts_in: string; lines: { account: string; name: string; debit: number; credit: number }[] }
/** VAT paid back that came back since: with a credit note, a payment or because the bill was turned down, each on its own day. */
interface ClaimedAgain { why: "credit" | "paid" | "down"; no: string; date: string; cents: number }
export interface MonthEndLine {
  id: string;
  kind: MonthEndKind;
  /** What the line says, as a hash: a press names it, so nobody answers a line that changed while it was open. */
  about: string;
  vendor: string;
  /** What it is worth, per currency, in cents. */
  sums: Record<string, number>;
  n: number;
  papers: MonthEndPaper[];
  /** Papers not listed. */
  more: number;
  /** Worked out by code; null: there is nothing to post, only to look at. */
  booking: MonthEndPosting | null;
  /** Which of its papers a person ticks before the press (a bill of a supplier not accepted, at the year's end). */
  pick: boolean;
  /** Of those, the ones booked already, and what they come to. `sums` is then the rest: what is not in the books. */
  booked: string[]; booked_sums: Record<string, number>;
  /** vat_back: the last day to pay it was, and the day the VAT is owed. no_bill: the month without one. odd: what is odd. moved: what happened (src/ledger/billHistory.ts Notice), the month that had it, the month it went to, and the VAT in box 5b. */
  facts: { how?: Notice["how"]; into?: string; vat?: number; due?: string; since?: string; again?: ClaimedAgain[]; month?: string; maybe?: boolean; what?: "twice" | "vat" | "amount"; /** twice: what the two have in common (src/agents/controllerCore.ts alike). */ alike?: Alike; other?: string; usual?: number; expected?: number; posted?: number };
  by: "code" | "model";
  /** The Controller's own words: data, never an instruction and never an amount that counts. */
  said: string | null;
  state: "open" | "done" | "left";
  answered: { by: string; at: string } | null;
}
export interface MonthEndView {
  month: string; from: string; to: string;
  /** The third bank day after the month: from then on it is asked for. */
  ready_from: string;
  closed: boolean;
  /** False while the documents are still being read: then a missing bill may not be listed yet. */
  read: boolean;
  lines: MonthEndLine[];
  /** Open lines; those with a booking worked out. */
  open: number; worked_out: number;
  vat: VatOverview & { up_to: string; waiting_cents: number };
  waiting: { n: number; sums: Record<string, number> };
  looked: { by: "code" | "model"; at: string; invoices: number } | null;
}

/** Papers a line lists. */
const LISTED = 20;
/** And on a line where each is ticked: all a press may name (cloud/src/monthEnd.ts). */
const PICKED = 200;
/** A bill rounds its VAT line by line: a difference up to this is none (Controller, vat_mismatch). */
const ROUNDING = 5;
const MONEY = /^\d+\.\d{2}$/;
const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The third bank day after a month. */
export const readyFrom = (month: string): string => addBankDays(monthBounds(month).to, 3);

interface Draft { /** A row's own name, where the line is about that row. */ id?: string; kind: MonthEndKind; ref: string; vendor: string; papers: MonthEndPaper[]; sums?: Record<string, number>; booking?: Posting | null; back_on?: string; /** What is kept with the press: a bill that did not come has no paper to work it out from again. */ kept?: MissingBill;
  /** At the year's end: each bill a person may tick, and those booked already. */ each?: Map<string, Posting>; booked?: string[]; facts?: MonthEndLine["facts"]; by?: "code" | "model"; said?: string | null; /** Listed in every month until it is over. */ carried?: boolean }

/** Each booked bill's entry as it stands. */
interface Accrual { lines: PostedLine[] }
function accruals(db: DB): Map<string, Accrual> {
  const gone = new Set((db.prepare("SELECT reverses FROM ledger_entries WHERE reverses IS NOT NULL").all() as { reverses: number }[]).map((r) => r.reverses));
  const keys = new Map((db.prepare("SELECT entry_id, source_key FROM ledger_entries WHERE source_key LIKE 'ap-accrual|%'").all() as { entry_id: number; source_key: string }[])
    .filter((e) => !gone.has(e.entry_id)).map((e) => [e.entry_id, e.source_key.slice("ap-accrual|".length).replace(/@v\d+$/, "")]));
  const out = new Map<string, Accrual>();
  for (const l of postedLines(db)) { const id = keys.get(l.entry_id!); if (id !== undefined) out.set(id, { lines: [...(out.get(id)?.lines ?? []), l] }); }
  return out;
}

/**
 * VAT claimed on a bill that was unpaid a year after its last day to pay (./monthEndPosts.ts vatBackOf). One that was paid or credited since is
 * still owed back over its own quarter, so it stays listed in that quarter's months; and a booked one in the month it was booked for.
 */
function vatBack(db: DB, bills: readonly ApInvoiceRow[], of: Books, month: string, to: string, answers: ReadonlyMap<string, AnswerRow>): Draft[] {
  const quarter = (day: string): string => quarterOfMonth(day.slice(0, 7));
  return bills.flatMap((i): Draft[] => {
    const v = vatBackOf(db, i, of.credits, of.claims, of.down);
    if (!v || v.since > to) return [];
    const row = answers.get(lineId({ kind: "vat_back", ref: i.id, carried: true }, month)), booked = row?.answer === "book";
    if (v.left === 0 && !(booked && row.month === month) && !(quarter(v.since) === quarterOfMonth(month) && (booked || v.again.some((a) => quarter(a.date) !== quarter(v.since))))) return [];
    return [{ kind: "vat_back", ref: i.id, vendor: i.vendor, papers: [paperOf(i)], sums: { EUR: v.cents }, carried: true, booking: vatBackPostings(i, v)[0]!.posting,
      facts: { due: v.due, since: v.since, ...(v.again.length ? { again: v.again.map(({ why, no, date, cents }) => ({ why, no, date, cents })) } : {}) } }];
  });
}

const usualBill = (b: MissingBill): Pick<Draft, "kept" | "booking" | "back_on"> => ({ kept: b, back_on: b.back_on, booking: { date: b.date, description: b.description, doc_ref: b.doc_ref, pair: b.lines as Posting["pair"] } });
/** A usual bill that did not come (the Finder says which), at what it usually costs when its last bills agree. */
function noBill(missing: readonly Found[], bills: readonly ApInvoiceRow[], all: Books, month: string, to: string): Draft[] {
  const of = all.standing;
  return missing.filter((f) => f.kind === "missing" && f.detail.month === month).map((f): Draft => {
    const named = new Set(f.invoices.map((e) => e.id));
    const before = bills.filter((i) => named.has(i.id) || (sameName(i.vendor, f.vendor) && i.currency === f.currency)).filter((i) => i.doc_kind === "invoice" && of.has(i.id) && billDay(i) < `${month}-01`).sort((a, b) => billDay(b).localeCompare(billDay(a))).slice(0, 3);
    const nets = before.map((i) => of.get(i.id)!.lines.filter((l) => l.debit_cents > 0 && ![INPUT_VAT, AP_ACCOUNTS.foreignVat].includes(l.account)).reduce((n, l) => n + l.debit_cents, 0));
    const usual = nets.length ? median(nets) : 0, same = nets.length === 3 && Math.max(...nets) - Math.min(...nets) <= usual / 10;
    const account = before[0] ? of.get(before[0].id)!.lines.find((l) => l.debit_cents > 0 && ![INPUT_VAT, AP_ACCOUNTS.foreignVat].includes(l.account))?.account : undefined;
    return { kind: "no_bill", ref: sha256Hex(f.key).slice(0, 16), vendor: f.vendor, papers: before.length ? before.map(paperOf) : f.invoices.slice(0, 3).map((e) => ({ id: e.id, vendor: f.vendor, no: e.no, date: e.date, currency: f.currency, cents: e.cents })),
      sums: same ? { [f.currency]: usual } : {}, facts: { month, ...(f.unsure.length ? { maybe: true } : {}) },
      ...(same && account ? usualBill({ date: to, back_on: nextDay(to), description: `${f.vendor}: the bill of ${month} is still to come`, vendor: f.vendor, doc_ref: `${f.vendor} ${month}`, besides: billsOfMonth(bills, f.vendor, month, all.down),
        lines: [{ account, debit: usual, currency: f.currency, party: f.vendor, memo: "Usual amount, without VAT" }, { account: BILLS_TO_COME, credit: usual, currency: f.currency, party: f.vendor, doc_ref: `${f.vendor} ${month}` }] }) : {}) };
  });
}

/** A usual bill booked as still to come that the Finder does not name now, while it reads or because it learned more: it stands in the books, so it is listed. */
const booked = (db: DB, answers: ReadonlyMap<string, AnswerRow>, listed: readonly Draft[], month: string): Draft[] => [...answers.values()].filter((r) => r.kind === "no_bill" && r.month === month && r.answer === "book" && !unreadable(r) && !listed.some((d) => lineId(d, month) === r.id) && inTheBooks(db, r)).map((r) => {
  const b = missingBill(r), cost = b.lines.find((l) => l.debit)!;
  return { kind: "no_bill", ref: r.id.split("|")[2]!, vendor: b.vendor, papers: [], sums: { [cost.currency]: cost.debit! }, facts: { month }, ...usualBill(b) };
});

/** A row whose booking cannot be read: what it booked is left as it stands, until a person takes it back. */
const unread = (answers: ReadonlyMap<string, AnswerRow>, month: string): Draft[] => [...answers.values()].filter((r) => unreadable(r) && (r.month === month || !/^\d{4}-\d{2}$/.test(r.month))).map((r) => ({ id: r.id, kind: "unread", ref: r.id, vendor: "", papers: [], sums: {} }));

/** Bills whose months changed since they were booked, or that an earlier Purser counted twice in one: said until a person has seen it. */
function moved(db: DB, bills: ReadonlyMap<string, ApInvoiceRow>, of: Books, month: string, answers: ReadonlyMap<string, AnswerRow>): Draft[] {
  const at = (bill: string): AnswerRow | undefined => answers.get(`moved||${bill}`), booked = new Set([...answers.values()].filter((r) => r.kind === "moved" && r.answer === "book").map((r) => r.invoice_id ?? ""));
  return notices(db, of.history, booked, of.down).flatMap((n): Draft[] => {
    const i = bills.get(n.bill), r = at(n.bill); if (!i || (n.month > month && n.into > month) || (r && r.answer !== "open" && r.month !== month)) return [];
    const m = n.moves[0], own = m && movePair(m)[0]!;
    return [{ kind: "moved", ref: i.id, vendor: i.vendor, papers: [paperOf(i)], sums: n.sums, carried: true, facts: { how: n.how, month: n.month, into: n.into, vat: n.vat }, ...(m ? { booking: movePosting(i, m, own!), back_on: m.back.doc_date } : {}) }];
  });
}
/** A credit note whose number could be two bills: it takes VAT off neither until a person writes which. Only where one of them is still to be paid. */
const unclear = (of: Books, to: string): Draft[] => of.credits.unclear.filter((u) => billDay(u.credit) <= to && u.bills.some((i) => of.standing.has(i.id) && i.status !== "paid" && i.status !== "paid_elsewhere"))
  .map((u) => ({ kind: "credit_unclear", ref: u.credit.id, vendor: u.credit.vendor, papers: [paperOf(u.credit), ...u.bills.map(paperOf)], sums: sumsOf([paperOf(u.credit)]), carried: true }));

/** Bills of suppliers nobody accepted yet. At the year's end each may be booked as owed on the last day, without its VAT. */
function suppliers(db: DB, bills: readonly ApInvoiceRow[], month: string, to: string): Draft[] {
  const wait = bills.filter((i) => waitsForSupplier(i) && billDay(i) <= to);
  if (!wait.length) return [];
  const owed = owedAtYearEnd(db, wait), booked = wait.filter((i) => (owed.get(i.id) ?? "9999") <= to).map((i) => i.id);
  const each = new Map(month.endsWith("-12") ? wait.filter((i) => !i.unopened).map((i) => [i.id, yearEndPosting(i, month)] as const) : []);
  return [{ kind: "supplier", ref: month, vendor: wait.length === 1 ? wait[0]!.vendor : "", papers: wait.map(paperOf), sums: sumsOf(wait.filter((i) => !booked.includes(i.id)).map(paperOf)), booked, ...(each.size ? { each } : {}) }];
}

const vatIdFits = (code: string, id: string | undefined): boolean => {
  const from = vatIdCountry(id);
  if (code === "PRC_NL") return from === "NL" && /^NL\d{9}B\d{2}$/.test((id ?? "").replace(/[\s.-]/g, "").toUpperCase());
  return code !== "PRC_EU" || (from !== null && from !== "NL" && EU_COUNTRIES.includes(from));
};

/** What the Controller, or code's own rules where it did not look, calls odd in the month's entries. */
function odd(db: DB, bills: readonly ApInvoiceRow[], of: Map<string, Accrual>, month: string, fixed: ReadonlySet<string>): { drafts: Draft[]; looked: MonthEndView["looked"] } {
  const byEntry = new Map([...of].map(([id, a]) => [a.lines[0]!.entry_id!, id])), bill = new Map(bills.map((i) => [i.id, i])), c = controllerCaseFor(db, month);
  const last = db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = 'controller.reviewed' AND subject = ? ORDER BY seq DESC LIMIT 1").get(month) as { ts: string; payload_json: string } | undefined;
  const p = last ? JSON.parse(last.payload_json) as { source?: string; invoices?: number } : null;
  const stored = controllerProposals(db, month), code = fallbackReview(c).filter((f) => !stored.some((s) => s.entry_id === f.entry_id && s.kind === f.kind));
  const all: { entry_id: number; kind: string; correction: Correction; by: "code" | "model"; said: string | null }[] = [
    ...stored.filter((s) => s.proposed_by === "claude").map((s) => ({ entry_id: s.entry_id, kind: s.kind, correction: s.correction, by: "model" as const, said: s.reason })),
    // What the model looked at and left alone is left alone; without its look code's strict rules speak.
    ...(p?.source === "claude" ? [] : [...stored.filter((s) => s.proposed_by === "code"), ...code].map((s) => ({ entry_id: s.entry_id, kind: s.kind, correction: s.correction, by: "code" as const, said: null })))];
  const drafts = all.flatMap((f): Draft[] => {
    const i = bill.get(byEntry.get(f.entry_id) ?? ""), k = f.correction;
    if (!i || !bookable(i) || (k.action === "adjust_vat" && (fixed.has(i.id) || Math.abs(k.difference_cents) <= ROUNDING))) return [];
    const twin = k.action === "reverse_entry" ? bill.get(byEntry.get(k.duplicate_of) ?? "") : undefined;
    // Said only with what is true of the two papers, whatever a review of before kept as its reason.
    const seen = (x: ApInvoiceRow) => ({ doc_ref: x.invoice_no, date: billDay(x), total_cents: paperOf(x).cents ?? 0 }), how = twin ? alike(seen(twin), seen(i)) : null;
    if (k.action === "reverse_entry" && !how) return [];
    return [{ kind: "odd", ref: `${i.id}|${f.kind}`, vendor: i.vendor, papers: [i, twin].filter((x): x is ApInvoiceRow => !!x).map(paperOf), sums: sumsOf([paperOf(i)]), by: f.by, said: f.said,
      facts: k.action === "reverse_entry" ? { what: "twice", alike: how!, other: twin!.id } : k.action === "adjust_vat" ? { what: "vat", posted: k.posted_vat_cents, expected: k.expected_vat_cents } : { what: "amount", usual: k.median_cents } }];
  });
  return { drafts, looked: last && p ? { by: p.source === "claude" ? "model" : "code", at: last.ts, invoices: p.invoices ?? 0 } : null };
}

/** What the ledger says of the bills, read once. */
interface Books { standing: Map<string, Accrual>; history: Map<string, Version[]>; down: Down; claims: Claims; credits: Credits; fixed: ReadonlySet<string> }
function booksOf(db: DB, bills: readonly ApInvoiceRow[]): Books {
  const standing = accruals(db), history = billHistory(db), fixes = corrections(db), down = turnedDown(bills, history, takenOutTwice(db), (i) => i.updated_at.slice(0, 10));
  return { standing, history, down, claims: claimsOf([...history].flatMap(([id, vs]) => { const v = vs.at(-1)!; return v.back ? [] : [[id, v.lines] as const]; }), down, fixes), credits: creditsByBill(bills), fixed: new Set(fixes.filter((c) => c.stands && c.bill).map((c) => c.bill!)) };
}

/** The month as the clerk sees it today. `missing`: what the Finder says did not come; null while it still reads. */
export function monthEnd(db: DB, month: string, missing: readonly Found[] | null): MonthEndView {
  const { from, to } = monthBounds(month), bills = apInvoices(db), books = booksOf(db, bills), of = books.standing, lines = postedLines(db), closed = (closedThrough(db) ?? "") >= month;
  const upTo = (i: ApInvoiceRow): boolean => billDay(i) <= to, one = (kind: MonthEndKind, i: ApInvoiceRow, more: Partial<Draft> = {}): Draft => ({ kind, ref: i.id, vendor: i.vendor, papers: [paperOf(i)], ...more });
  const held = bills.filter((i) => i.status === "needs_review" && (i.doc_kind === "invoice" || i.doc_kind === "unread") && !bookable(i) && upTo(i)), strange = odd(db, bills, of, month, books.fixed);
  // What is still open on a bill's own number, to the last day of the month.
  const open = new Map<string, number>(), party = new Map<string, { vendor: string; currency: string; cents: number }>();
  for (const l of lines) if (l.account === PAYABLES && l.posting_date <= to) {
    const n = l.credit_cents - l.debit_cents, k = `${skeleton(l.party ?? "")}|${l.currency}`, p = party.get(k) ?? { vendor: l.party ?? "", currency: l.currency, cents: 0 };
    open.set(`${l.doc_ref}|${l.currency}`, (open.get(`${l.doc_ref}|${l.currency}`) ?? 0) + n); party.set(k, { ...p, cents: p.cents + n });
  }
  // VAT that stands in no box: a bill whose cost has no VAT code yet, mostly two rates on one line.
  const inMonth = (l: PostedLine): boolean => l.posting_date >= from && l.posting_date <= to;
  const uncoded = bills.filter((i) => MONEY.test(i.tax) && toCents(i.tax) > 0 && of.get(i.id)?.lines.some((l) => inMonth(l) && isProfitAndLoss(l.account) && !l.vat_code));
  const answers = new Map(answerRows(db).map((r) => [r.id, r]));
  const lost = unread(answers, month), usual = noBill(missing ?? [], bills, books, month, to).filter((d) => !lost.some((x) => x.id === lineId(d, month)));
  const drafts: Draft[] = [
    ...lost, ...vatBack(db, bills, books, month, to, answers), ...moved(db, new Map(bills.map((i) => [i.id, i])), books, month, answers), ...unclear(books, to), ...usual, ...booked(db, answers, usual, month), ...suppliers(db, bills, month, to),
    ...(held.length ? [{ kind: "held" as const, ref: month, vendor: held.length === 1 ? held[0]!.vendor : "", papers: held.map(paperOf) }] : []),
    ...(uncoded.length ? [{ kind: "no_vat_code" as const, ref: month, vendor: uncoded.length === 1 ? uncoded[0]!.vendor : "", papers: uncoded.map(paperOf), sums: sumsOf(uncoded.map((i) => ({ ...paperOf(i), cents: toCents(i.tax) }))) }] : []),
    ...bills.filter((i) => creditUnverified(i) && upTo(i)).map((i) => one("credit", i, { carried: true })),
    ...[...party.values()].filter((p) => p.cents < 0 && p.vendor).map((p): Draft => ({ kind: "owed_back", ref: `${skeleton(p.vendor)}|${p.currency}`, vendor: p.vendor, sums: { [p.currency]: -p.cents }, carried: true,
      papers: bills.filter((i) => i.doc_kind === "credit_note" && bookable(i) && i.currency === p.currency && sameName(i.vendor, p.vendor)).map(paperOf) })),
    ...bills.filter((i) => i.doc_kind === "invoice" && (i.status === "paid" || i.status === "paid_elsewhere") && of.has(i.id) && i.paid_at && i.paid_at.slice(0, 10) <= to && (open.get(`${ledgerInvoiceNo(i.invoice_no, i.vendor)}|${i.currency}`) ?? 0) > 0).map((i) => one("paid_open", i)),
    ...bills.filter((i) => !i.unopened && of.get(i.id)?.lines.some((l) => inMonth(l) && l.vat_code && VAT_CODES[l.vat_code]?.reverse && !vatIdFits(l.vat_code, i.reading.vat_id))).map((i) => one("no_vat_id", i)),
    ...strange.drafts,
  ];
  const out = drafts.map((d) => shown(db, d, month, answers, closed)).sort((a, b) => MONTH_END_KINDS.indexOf(a.kind) - MONTH_END_KINDS.indexOf(b.kind) || (b.sums["EUR"] ?? 0) - (a.sums["EUR"] ?? 0) || a.id.localeCompare(b.id));
  const wait = waitingBills(db, bills, to), still = out.filter((l) => l.state === "open");
  const dutch = bills.filter((i) => waitsForSupplier(i) && upTo(i) && !i.unopened && i.currency === "EUR" && MONEY.test(i.tax) && ["P21", "P9"].includes(accrualVatCode(toCents(i.total) - toCents(i.tax), toCents(i.tax), i.reading.vat_id) ?? "")).reduce((n, i) => n + toCents(i.tax), 0);
  return { month, from, to, ready_from: readyFrom(month), closed, read: missing !== null, lines: out, open: still.length, worked_out: still.filter((l) => l.booking).length,
    vat: { ...vatOverviewFrom(lines.filter((l) => l.posting_date <= to), quarterOfMonth(month)), up_to: to, waiting_cents: dutch }, waiting: { n: wait.length, sums: sumsOf(wait) }, looked: strange.looked };
}

/** The bills that were on a line with more of them when a person answered it, each with its amount. */
const Seen = z.record(z.string(), z.number().nullable());
function seenBills(r: AnswerRow): Record<string, number | null> { try { return Seen.parse(JSON.parse(r.booking_json ?? "{}")); } catch { return {}; } }
const lineId = (d: Pick<Draft, "id" | "kind" | "ref" | "carried">, month: string): string => d.id ?? `${d.kind}|${d.carried ? "" : month}|${d.kind === "owed_back" ? sha256Hex(d.ref).slice(0, 16) : d.ref}`;
function shown(db: DB, d: Draft, month: string, answers: ReadonlyMap<string, AnswerRow>, closed: boolean): MonthEndLine {
  const id = lineId(d, month), sums = d.sums ?? sumsOf(d.papers), booked = d.booked ?? [], a = answers.get(id);
  const about = sha256Hex(JSON.stringify([id, sums, d.papers.map((p) => [p.id, p.cents]), booked, d.booking ?? null, d.facts?.again ?? null, ...(d.kind === "moved" ? [d.facts] : [])]));
  // A closed month takes no entry of its own any more; VAT to pay back is owed all the same, and lands in the first open month.
  const b = d.booking && (!closed || d.kind === "vat_back") ? d.booking : null, pick = !!d.each?.size && !closed;
  // What was booked follows its bills by itself (./monthEndPosts.ts), so it stays answered. An answer over more bills holds for the bills that
  // were there: one that was accepted since asks nothing, a new one or another amount does.
  const same = (r: AnswerRow): boolean => { if (d.kind !== "supplier") return r.answer === "book" || r.about === about; const seen = seenBills(r); return d.papers.every((p) => seen[p.id] === p.cents); };
  const said = a && a.answer !== "open" && d.kind !== "unread" && same(a) ? a : null;
  const most = pick ? PICKED : LISTED;
  return { id, kind: d.kind, about, vendor: d.vendor, sums, n: d.papers.length, papers: d.papers.slice(0, most), more: Math.max(0, d.papers.length - most), pick, booked, booked_sums: sumsOf(d.papers.filter((p) => booked.includes(p.id))),
    booking: b ? postingView(db, b, d.back_on) : null, facts: d.facts ?? {}, by: d.by ?? "code", said: d.said ?? null, state: said ? (said.answer === "book" ? "done" : "left") : "open", answered: said ? { by: said.by_person, at: said.at } : null };
}
const postingView = (db: DB, b: Posting, back_on: string | undefined): MonthEndPosting => ({ date: b.date, back_on: back_on ?? null, posts_in: postingDay(db, b.date).slice(0, 7), lines: b.pair.map((l) => ({ account: l.account, name: LEDGER_ACCOUNTS[l.account] ?? "", debit: l.debit ?? 0, credit: l.credit ?? 0 })) });

/** A press that changes nothing, with why: said to the person. */
export class MonthEndRefused extends Error { constructor(readonly code: "not_found" | "changed" | "nothing_to_book" | "pick" | "not_a_person" | "not_booked" | "month_closed", message: string) { super(message); } }
export interface MonthEndPress { month: string; id: string; about: string; answer: "book" | "leave" | "open"; invoices?: readonly string[]; by: string; actor: Actor }

/**
 * A person's press on one line, named as the person saw it (`about`). Kept is that it is booked; what it comes to is worked out from the bills
 * at every sync, this one's among them, which the caller makes in the same transaction (src/engine/monthEnd.ts). On a line with bills to tick
 * the ticks are the whole answer: one that is not ticked any more is taken back, and "leave" takes all of them back. Returns the rows that the
 * ledger has to hold now.
 */
export function pressMonthEnd(db: DB, p: MonthEndPress, missing: readonly Found[] | null, now = new Date()): Pick<AnswerRow, "kind" | "id">[] {
  if (p.actor !== "human" || !p.by.trim()) throw new MonthEndRefused("not_a_person", "only a person answers a line of the month's end");
  return db.transaction((): Pick<AnswerRow, "kind" | "id">[] => {
    const at = now.toISOString(), put = (id: string, kind: string, invoice: string | null, about: string, kept: MissingBill | Record<string, number | null> | null = null): void => {
      db.prepare(`INSERT INTO month_end_answers (id, month, kind, invoice_id, answer, about, booking_json, by_person, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET month = excluded.month, answer = excluded.answer, about = excluded.about, booking_json = excluded.booking_json, by_person = excluded.by_person, at = excluded.at`)
        .run(id, p.month, kind, invoice, p.answer, about, kept ? JSON.stringify(kept) : null, p.by, at);
    };
    const log = (kind: string, more: Record<string, unknown>): void => void audit(db, "human", "month_end.answered", p.month, { month: p.month, line: p.id, kind, answer: p.answer, by: p.by, ...more }, now);
    const open = (r: AnswerRow): void => void db.prepare("UPDATE month_end_answers SET answer = 'open', by_person = ?, at = ? WHERE id = ?").run(p.by, at, r.id);
    const standing = answerRows(db).filter((r) => r.answer !== "open" && (r.id === p.id || r.id.startsWith(`${p.id}|`)));
    // What put an earlier double count right is not undone in a month that was closed on it: that would be wrong again, and land in another month.
    if (p.answer !== "book" && standing.some((r) => r.kind === "moved" && r.answer === "book" && inClosedMonth(db, r))) throw new MonthEndRefused("month_closed", "this put a month right that was closed since, so it stays; nothing was changed");
    if (p.answer === "open") {
      standing.forEach(open);
      if (standing.length) log(standing[0]!.kind, { was: standing[0]!.answer });
      return [];
    }
    const line = monthEnd(db, p.month, missing).lines.find((l) => l.id === p.id);
    if (!line) throw new MonthEndRefused("not_found", "this line is not there any more; nothing was changed");
    if (line.about !== p.about) throw new MonthEndRefused("changed", "this line changed since you opened the page: look at it again; nothing was changed");
    const bills = apInvoices(db), { to } = monthBounds(p.month), ticked = standing.filter((r) => r.id !== p.id);
    // What an answer over several bills holds for: those bills, whatever is booked of them.
    const seen = line.kind === "supplier" ? Object.fromEntries(suppliers(db, bills, p.month, to)[0]!.papers.map((x) => [x.id, x.cents])) : null;
    if (p.answer === "leave") {
      if (line.state === "left") return [];
      ticked.forEach(open); put(line.id, line.kind, null, line.about, seen);
      log(line.kind, { by_model: line.by === "model", invoices: line.papers.map((x) => x.id), ...(ticked.length ? { taken_back: ticked.map((r) => r.invoice_id) } : {}) });
      return [];
    }
    if (line.pick) {
      const each = suppliers(db, bills, p.month, to)[0]?.each, want = [...new Set(p.invoices ?? [])];
      if (!want.length || want.some((id) => !each?.has(id))) throw new MonthEndRefused("pick", "say which of these bills were delivered before the year's end; nothing was changed");
      const gone = ticked.filter((r) => !want.includes(r.invoice_id!)), fresh = want.filter((id) => !ticked.some((r) => r.invoice_id === id));
      if (!gone.length && !fresh.length && line.state === "done") return [];
      gone.forEach(open);
      for (const id of fresh) put(`${line.id}|${id}`, line.kind, id, line.about);
      put(line.id, line.kind, null, line.about, seen);
      log(line.kind, { invoices: want, ...(gone.length ? { taken_back: gone.map((r) => r.invoice_id) } : {}), posts: "owed on the year's last day, without VAT" });
      return want.map((id) => ({ kind: line.kind, id: `${line.id}|${id}` }));
    }
    if (line.state === "done") return [];
    if (!line.booking) throw new MonthEndRefused("nothing_to_book", "there is nothing to book on this line; nothing was changed");
    const kept = line.kind === "no_bill" ? noBill(missing ?? [], bills, booksOf(db, bills), p.month, to).find((d) => lineId(d, p.month) === line.id)?.kept ?? null : null;
    put(line.id, line.kind, line.kind === "vat_back" || line.kind === "moved" ? line.papers[0]!.id : null, line.about, kept);
    log(line.kind, { lines: line.booking.lines.map((l) => ({ account: l.account, debit_cents: l.debit, credit_cents: l.credit })), posts_in: line.booking.posts_in });
    return [{ kind: line.kind, id: line.id }];
  }).immediate();
}
