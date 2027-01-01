// The month-end clerk (1 January 2027; docs/month-end.md): what a bookkeeper wants to know on the third working day of the month. What is
// missing, what is odd, what the VAT will be: a few lines, each with the papers it rests on and one press, and then the month's package.
//
// Code makes the list from the ledger and the invoices, and works out every amount. The Controller agent (src/agents/controllerAgent.ts)
// may look at what remains; what it says is a reason to look and never an amount. Nothing is posted without a person's press
// (./monthEndPosts.ts), no VAT return is filed, and no month is closed here.
//
// The rules it follows, with their sources (read 1 January 2027):
//   - VAT claimed on a bill is paid back when the bill is still unpaid a year after its last day to pay, and may be claimed again once it
//     is paid (Belastingdienst, "Btw aftrekken bij niet-betaalde facturen"; the Dutch VAT Act, article 29).
//   - An obligation from before the end of the financial year belongs in that year, if it is known before the accounts are drawn up
//     (Dutch Civil Code, book 2, article 384, paragraph 2). So a bill that waits for its supplier may be booked as owed on 31 December,
//     by a person who says that it was delivered, and without its VAT.
import { creditUnverified } from "../ap/credits.js";
import { accrualVatCode, AP_ACCOUNTS, bookable, purchaseEntries, vatIdCountry, waitsForSupplier } from "../ap/books.js";
import { EU_COUNTRIES } from "../ap/coderCore.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import { controllerCaseFor, controllerProposals } from "../agents/controllerAgent.js";
import { fallbackReview, type Correction } from "../agents/controllerCore.js";
import { sha256Hex } from "../lib/terms.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Found } from "../finder/find.js";
import { addBankDays } from "../lib/bankDays.js";
import { toCents } from "../lib/money.js";
import { sameName, skeleton } from "../policy/fraudCore.js";
import { BILLS_TO_COME, INPUT_VAT, isProfitAndLoss, LEDGER_ACCOUNTS, PAYABLES, VAT_LATER } from "../ledger/accounts.js";
import { closedThrough, postingDay } from "../ledger/core.js";
import { monthBounds, quarterOfMonth } from "../ledger/pack.js";
import { postedLines, vatOverviewFrom, type PostedLine, type VatOverview } from "../ledger/reports.js";
import { VAT_CODES } from "../ledger/vat.js";
import { answerRows, type AnswerRow, type MonthEndBooking } from "./monthEndPosts.js";
import { billDay, centsOf, paperOf, sumsOf, waitingBills, type MonthEndPaper } from "./waitingBills.js";
export type { MonthEndPaper } from "./waitingBills.js";

/** In the order a person should look: a term of the tax office first, then what is not in the books, then what is odd. */
export const MONTH_END_KINDS = ["vat_back", "no_bill", "supplier", "held", "no_vat_code", "credit", "owed_back", "paid_open", "no_vat_id", "odd"] as const;
export type MonthEndKind = (typeof MONTH_END_KINDS)[number];

/** What a press would post: the lines as they stand in the ledger afterwards. */
export interface MonthEndPosting { date: string; back_on: string | null; posts_in: string; lines: { account: string; name: string; debit: number; credit: number }[] }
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
  /** Of those, the ones booked already. */
  booked: string[];
  /** vat_back: the last day to pay it was, and the day the VAT is owed. no_bill: the month without one. odd: what is odd. */
  facts: { due?: string; since?: string; month?: string; maybe?: boolean; what?: "twice" | "vat" | "amount"; other?: string; usual?: number; expected?: number; posted?: number };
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
/** A bill rounds its VAT line by line: a difference up to this is none (Controller, vat_mismatch). */
const ROUNDING = 5;
const MONEY = /^\d+\.\d{2}$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
/** The same day a year later; 29 February: the last day of that month. */
export function yearLater(day: string): string {
  const y = Number(day.slice(0, 4)) + 1, same = `${y}${day.slice(4)}`;
  return day.slice(5) === "02-29" ? `${y}-02-28` : same;
}
const nextDay = (day: string, n = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The month before the one this day lies in. */
export const monthBefore = (today: string): string => nextDay(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
/** The third bank day after a month. */
export const readyFrom = (month: string): string => addBankDays(monthBounds(month).to, 3);

interface Draft { kind: MonthEndKind; ref: string; vendor: string; papers: MonthEndPaper[]; sums?: Record<string, number>; booking?: MonthEndBooking | null; each?: Map<string, MonthEndBooking>; facts?: MonthEndLine["facts"]; by?: "code" | "model"; said?: string | null; /** Listed in every month until it is over. */ carried?: boolean }

/** The Dutch VAT a standing accrual claims, and its lines. */
interface Accrual { lines: PostedLine[]; claimed: number }
function accruals(db: DB): Map<string, Accrual> {
  const gone = new Set((db.prepare("SELECT reverses FROM ledger_entries WHERE reverses IS NOT NULL").all() as { reverses: number }[]).map((r) => r.reverses));
  const keys = new Map((db.prepare("SELECT entry_id, source_key FROM ledger_entries WHERE source_key LIKE 'ap-accrual|%'").all() as { entry_id: number; source_key: string }[])
    .filter((e) => !gone.has(e.entry_id)).map((e) => [e.entry_id, e.source_key.slice("ap-accrual|".length).replace(/@v\d+$/, "")]));
  const out = new Map<string, Accrual>();
  for (const l of postedLines(db)) {
    const id = keys.get(l.entry_id!);
    if (id === undefined) continue;
    const a = out.get(id) ?? { lines: [], claimed: 0 }, code = l.vat_code ? VAT_CODES[l.vat_code] : undefined;
    a.lines.push(l);
    if (code?.deductible && !code.reverse) a.claimed += l.vat_cents ?? 0;
    out.set(id, a);
  }
  return out;
}

/** VAT claimed on a bill that is unpaid a year after its last day to pay. Less what an accepted credit note took off it: its VAT went back with that. */
function vatBack(db: DB, bills: readonly ApInvoiceRow[], of: Map<string, Accrual>, to: string): Draft[] {
  const credited = (i: ApInvoiceRow): number => bills.filter((c) => c.doc_kind === "credit_note" && bookable(c) && c.credits_no && c.currency === i.currency && sameName(c.vendor, i.vendor) && c.credits_no === i.invoice_no).reduce((n, c) => n + (centsOf(c) ?? 0), 0);
  return bills.flatMap((i): Draft[] => {
    const a = of.get(i.id), total = centsOf(i);
    if (!a || !total || i.currency !== "EUR" || i.doc_kind !== "invoice" || a.claimed <= 0 || ["paid", "paid_elsewhere", "rejected"].includes(i.status)) return [];
    // No day on the bill: the legal term of 30 days after it came in.
    const due = DAY.test(i.due_date) ? i.due_date : nextDay(i.received_at.slice(0, 10), 30), since = yearLater(due), open = Math.max(0, total - credited(i));
    if (since > to || open === 0) return [];
    const back = Math.round((a.claimed * open) / total), code = a.lines.find((l) => l.vat_code && VAT_CODES[l.vat_code]?.deductible)!.vat_code!;
    if (back <= 0) return [];
    const ref = ledgerInvoiceNo(i.invoice_no, i.vendor), party = i.vendor;
    return [{ kind: "vat_back", ref: i.id, vendor: i.vendor, papers: [paperOf(i)], sums: { EUR: back }, facts: { due, since }, carried: true,
      booking: { why: "vat_back", date: since, back_on: null, description: `${i.vendor} invoice ${i.invoice_no}: VAT paid back, unpaid for a year`, vendor: i.vendor, doc_ref: ref, lines: [
        { account: VAT_LATER, debit: back, currency: "EUR", party, memo: "VAT to claim again once the bill is paid" }, { account: INPUT_VAT, credit: back, currency: "EUR", party, vat_code: code, vat_cents: -back, memo: "VAT claimed before" }] } }];
  });
}

/** A usual bill that did not come (the Finder says which), at what it usually costs when its last bills agree. */
function noBill(missing: readonly Found[], bills: readonly ApInvoiceRow[], of: Map<string, Accrual>, month: string, to: string): Draft[] {
  return missing.filter((f) => f.kind === "missing" && f.detail.month === month).map((f): Draft => {
    const named = new Set(f.invoices.map((e) => e.id));
    const before = bills.filter((i) => named.has(i.id) || (sameName(i.vendor, f.vendor) && i.currency === f.currency)).filter((i) => i.doc_kind === "invoice" && of.has(i.id) && billDay(i) < `${month}-01`).sort((a, b) => billDay(b).localeCompare(billDay(a))).slice(0, 3);
    const nets = before.map((i) => of.get(i.id)!.lines.filter((l) => l.debit_cents > 0 && ![INPUT_VAT, AP_ACCOUNTS.foreignVat].includes(l.account)).reduce((n, l) => n + l.debit_cents, 0));
    const usual = nets.length ? median(nets) : 0, same = nets.length === 3 && Math.max(...nets) - Math.min(...nets) <= usual / 10;
    const account = before[0] ? of.get(before[0].id)!.lines.find((l) => l.debit_cents > 0 && ![INPUT_VAT, AP_ACCOUNTS.foreignVat].includes(l.account))?.account : undefined;
    return { kind: "no_bill", ref: sha256Hex(f.key).slice(0, 16), vendor: f.vendor, papers: before.length ? before.map(paperOf) : f.invoices.slice(0, 3).map((e) => ({ id: e.id, vendor: f.vendor, no: e.no, date: e.date, currency: f.currency, cents: e.cents })),
      sums: same ? { [f.currency]: usual } : {}, facts: { month, ...(f.unsure.length ? { maybe: true } : {}) },
      booking: same && account ? { why: "no_bill", date: to, back_on: nextDay(to), description: `${f.vendor}: the bill of ${month} is still to come`, vendor: f.vendor, doc_ref: `${f.vendor} ${month}`,
        lines: [{ account, debit: usual, currency: f.currency, party: f.vendor, memo: "Usual amount, without VAT" }, { account: BILLS_TO_COME, credit: usual, currency: f.currency, party: f.vendor }] } : null };
  });
}

/** Bills of suppliers nobody accepted yet. At the year's end each may be booked as owed on the last day, without its VAT. */
function suppliers(bills: readonly ApInvoiceRow[], month: string, to: string): Draft[] {
  const wait = bills.filter((i) => waitsForSupplier(i) && billDay(i) <= to);
  if (!wait.length) return [];
  const each = new Map<string, MonthEndBooking>();
  if (month.endsWith("-12")) for (const i of wait) {
    if (i.unopened) continue;
    const es = purchaseEntries(i), party = i.vendor;
    const lines = es.map((e) => ({ account: e.account === AP_ACCOUNTS.payable ? BILLS_TO_COME : [AP_ACCOUNTS.inputVat, AP_ACCOUNTS.foreignVat].includes(e.account as never) ? VAT_LATER : e.account, ...(e.debit ? { debit: toCents(e.debit) } : { credit: toCents(e.credit) }), currency: e.currency, party, memo: "Supplier not accepted yet" }));
    each.set(i.id, { why: "supplier", date: to, back_on: null, description: `${i.vendor} invoice ${i.invoice_no}: owed on ${to}, supplier not accepted yet`, vendor: i.vendor, doc_ref: ledgerInvoiceNo(i.invoice_no, i.vendor), lines });
  }
  return [{ kind: "supplier", ref: month, vendor: wait.length === 1 ? wait[0]!.vendor : "", papers: wait.map(paperOf), ...(each.size ? { each } : {}) }];
}

const vatIdFits = (code: string, id: string | undefined): boolean => {
  const from = vatIdCountry(id);
  if (code === "PRC_NL") return from === "NL" && /^NL\d{9}B\d{2}$/.test((id ?? "").replace(/[\s.-]/g, "").toUpperCase());
  return code !== "PRC_EU" || (from !== null && from !== "NL" && EU_COUNTRIES.includes(from));
};

/** What the Controller, or code's own rules where it did not look, calls odd in the month's entries. */
function odd(db: DB, bills: readonly ApInvoiceRow[], of: Map<string, Accrual>, month: string): { drafts: Draft[]; looked: MonthEndView["looked"] } {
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
    if (!i || !bookable(i) || (k.action === "adjust_vat" && Math.abs(k.difference_cents) <= ROUNDING)) return [];
    const twin = k.action === "reverse_entry" ? bill.get(byEntry.get(k.duplicate_of) ?? "") : undefined;
    return [{ kind: "odd", ref: `${i.id}|${f.kind}`, vendor: i.vendor, papers: [i, twin].filter((x): x is ApInvoiceRow => !!x).map(paperOf), sums: sumsOf([paperOf(i)]), by: f.by, said: f.said,
      facts: k.action === "reverse_entry" ? { what: "twice", ...(twin ? { other: twin.id } : {}) } : k.action === "adjust_vat" ? { what: "vat", posted: k.posted_vat_cents, expected: k.expected_vat_cents } : { what: "amount", usual: k.median_cents } }];
  });
  return { drafts, looked: last && p ? { by: p.source === "claude" ? "model" : "code", at: last.ts, invoices: p.invoices ?? 0 } : null };
}

/** The month as the clerk sees it today. `missing`: what the Finder says did not come; null while it still reads. */
export function monthEnd(db: DB, month: string, missing: readonly Found[] | null): MonthEndView {
  const { from, to } = monthBounds(month), bills = apInvoices(db), of = accruals(db), lines = postedLines(db), closed = (closedThrough(db) ?? "") >= month;
  const upTo = (i: ApInvoiceRow): boolean => billDay(i) <= to, one = (kind: MonthEndKind, i: ApInvoiceRow, more: Partial<Draft> = {}): Draft => ({ kind, ref: i.id, vendor: i.vendor, papers: [paperOf(i)], ...more });
  const held = bills.filter((i) => i.status === "needs_review" && (i.doc_kind === "invoice" || i.doc_kind === "unread") && !bookable(i) && upTo(i)), strange = odd(db, bills, of, month);
  // What is still open on a bill's own number, to the last day of the month.
  const open = new Map<string, number>(), party = new Map<string, { vendor: string; currency: string; cents: number }>();
  for (const l of lines) if (l.account === PAYABLES && l.posting_date <= to) {
    const n = l.credit_cents - l.debit_cents, k = `${skeleton(l.party ?? "")}|${l.currency}`, p = party.get(k) ?? { vendor: l.party ?? "", currency: l.currency, cents: 0 };
    open.set(`${l.doc_ref}|${l.currency}`, (open.get(`${l.doc_ref}|${l.currency}`) ?? 0) + n); party.set(k, { ...p, cents: p.cents + n });
  }
  // VAT that stands in no box: a bill whose cost has no VAT code yet, mostly two rates on one line.
  const inMonth = (l: PostedLine): boolean => l.posting_date >= from && l.posting_date <= to;
  const uncoded = bills.filter((i) => MONEY.test(i.tax) && toCents(i.tax) > 0 && of.get(i.id)?.lines.some((l) => inMonth(l) && isProfitAndLoss(l.account) && !l.vat_code));
  const drafts: Draft[] = [
    ...vatBack(db, bills, of, to), ...noBill(missing ?? [], bills, of, month, to), ...suppliers(bills, month, to),
    ...(held.length ? [{ kind: "held" as const, ref: month, vendor: held.length === 1 ? held[0]!.vendor : "", papers: held.map(paperOf) }] : []),
    ...(uncoded.length ? [{ kind: "no_vat_code" as const, ref: month, vendor: uncoded.length === 1 ? uncoded[0]!.vendor : "", papers: uncoded.map(paperOf), sums: sumsOf(uncoded.map((i) => ({ ...paperOf(i), cents: toCents(i.tax) }))) }] : []),
    ...bills.filter((i) => creditUnverified(i) && upTo(i)).map((i) => one("credit", i, { carried: true })),
    ...[...party.values()].filter((p) => p.cents < 0 && p.vendor).map((p): Draft => ({ kind: "owed_back", ref: `${skeleton(p.vendor)}|${p.currency}`, vendor: p.vendor, sums: { [p.currency]: -p.cents }, carried: true,
      papers: bills.filter((i) => i.doc_kind === "credit_note" && bookable(i) && i.currency === p.currency && sameName(i.vendor, p.vendor)).map(paperOf) })),
    ...bills.filter((i) => i.doc_kind === "invoice" && (i.status === "paid" || i.status === "paid_elsewhere") && of.has(i.id) && i.paid_at && i.paid_at.slice(0, 10) <= to && (open.get(`${ledgerInvoiceNo(i.invoice_no, i.vendor)}|${i.currency}`) ?? 0) > 0).map((i) => one("paid_open", i)),
    ...bills.filter((i) => !i.unopened && of.get(i.id)?.lines.some((l) => inMonth(l) && l.vat_code && VAT_CODES[l.vat_code]?.reverse && !vatIdFits(l.vat_code, i.reading.vat_id))).map((i) => one("no_vat_id", i)),
    ...strange.drafts,
  ];
  const answers = new Map(answerRows(db).map((r) => [r.id, r]));
  const out = drafts.map((d) => shown(db, d, month, answers, closed)).sort((a, b) => MONTH_END_KINDS.indexOf(a.kind) - MONTH_END_KINDS.indexOf(b.kind) || (b.sums["EUR"] ?? 0) - (a.sums["EUR"] ?? 0) || a.id.localeCompare(b.id));
  const wait = waitingBills(bills, to), still = out.filter((l) => l.state === "open");
  const dutch = bills.filter((i) => waitsForSupplier(i) && upTo(i) && !i.unopened && i.currency === "EUR" && MONEY.test(i.tax) && ["P21", "P9"].includes(accrualVatCode(toCents(i.total) - toCents(i.tax), toCents(i.tax), i.reading.vat_id) ?? "")).reduce((n, i) => n + toCents(i.tax), 0);
  return { month, from, to, ready_from: readyFrom(month), closed, read: missing !== null, lines: out, open: still.length, worked_out: still.filter((l) => l.booking).length,
    vat: { ...vatOverviewFrom(lines.filter((l) => l.posting_date <= to), quarterOfMonth(month)), up_to: to, waiting_cents: dutch }, waiting: { n: wait.length, sums: sumsOf(wait) }, looked: strange.looked };
}

/** Which bills a person booked as owed on a line. */
const bookedFor = (answers: ReadonlyMap<string, AnswerRow>, line: string): string[] => [...answers.values()].filter((r) => r.answer === "book" && r.invoice_id && r.id.startsWith(`${line}|`)).map((r) => r.invoice_id!);
const lineId = (d: Draft, month: string): string => `${d.kind}|${d.carried ? "" : month}|${d.kind === "owed_back" ? sha256Hex(d.ref).slice(0, 16) : d.ref}`;
function shown(db: DB, d: Draft, month: string, answers: ReadonlyMap<string, AnswerRow>, closed: boolean): MonthEndLine {
  const id = lineId(d, month), sums = d.sums ?? sumsOf(d.papers), about = sha256Hex(JSON.stringify([id, sums, d.papers.map((p) => [p.id, p.cents]), d.booking ?? null])), a = answers.get(id);
  // A closed month takes no entry of its own any more; VAT to pay back is owed all the same, and lands in the first open month.
  const b = d.booking && (!closed || d.kind === "vat_back") ? d.booking : null, said = a && a.answer !== "open" && a.about === about ? a : null;
  const pick = !!d.each?.size && !closed;
  return { id, kind: d.kind, about, vendor: d.vendor, sums, n: d.papers.length, papers: d.papers.slice(0, LISTED), more: Math.max(0, d.papers.length - LISTED), pick, booked: d.each ? bookedFor(answers, id) : [],
    booking: b ? postingView(db, b) : null, facts: d.facts ?? {}, by: d.by ?? "code", said: d.said ?? null, state: said ? (said.answer === "book" ? "done" : "left") : "open", answered: said ? { by: said.by_person, at: said.at } : null };
}
const postingView = (db: DB, b: MonthEndBooking): MonthEndPosting => ({ date: b.date, back_on: b.back_on, posts_in: postingDay(db, b.date).slice(0, 7), lines: b.lines.map((l) => ({ account: l.account, name: LEDGER_ACCOUNTS[l.account] ?? "", debit: l.debit ?? 0, credit: l.credit ?? 0 })) });

/** A press that changes nothing, with why: said to the person. */
export class MonthEndRefused extends Error { constructor(readonly code: "not_found" | "changed" | "nothing_to_book" | "pick" | "not_a_person", message: string) { super(message); } }
export interface MonthEndPress { month: string; id: string; about: string; answer: "book" | "leave" | "open"; invoices?: readonly string[]; by: string; actor: Actor }

/**
 * A person's press on one line. Booked is what code works out now, and only when the line still says what the person saw (`about`); the
 * caller then lets the ledger follow (syncLedger). A second press of the same changes nothing.
 */
export function pressMonthEnd(db: DB, p: MonthEndPress, missing: readonly Found[] | null, now = new Date()): void {
  if (p.actor !== "human" || !p.by.trim()) throw new MonthEndRefused("not_a_person", "only a person answers a line of the month's end");
  db.transaction(() => {
    const put = (id: string, kind: string, invoice: string | null, about: string, booking: MonthEndBooking | null, answer = p.answer): void => {
      db.prepare(`INSERT INTO month_end_answers (id, month, kind, invoice_id, answer, about, booking_json, by_person, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET month = excluded.month, answer = excluded.answer, about = excluded.about, booking_json = excluded.booking_json, by_person = excluded.by_person, at = excluded.at`)
        .run(id, p.month, kind, invoice, answer, about, booking ? JSON.stringify(booking) : null, p.by, now.toISOString());
    };
    const log = (kind: string, more: Record<string, unknown>): void => void audit(db, "human", "month_end.answered", p.month, { month: p.month, line: p.id, kind, answer: p.answer, by: p.by, ...more }, now);
    const view = monthEnd(db, p.month, missing), line = view.lines.find((l) => l.id === p.id);
    if (p.answer === "open") {
      const rows = answerRows(db).filter((r) => (r.id === p.id || r.id.startsWith(`${p.id}|`)) && r.answer !== "open");
      if (!rows.length) return;
      for (const r of rows) db.prepare("UPDATE month_end_answers SET answer = 'open', by_person = ?, at = ? WHERE id = ?").run(p.by, now.toISOString(), r.id);
      log(rows[0]!.kind, { was: rows[0]!.answer });
      return;
    }
    if (!line) throw new MonthEndRefused("not_found", "this line is not there any more; nothing was changed");
    if (line.about !== p.about) throw new MonthEndRefused("changed", "this line changed since you opened the page: look at it again; nothing was changed");
    if (line.state === (p.answer === "book" ? "done" : "left") && !p.invoices) return;
    const bills = apInvoices(db), { to } = monthBounds(p.month);
    if (p.answer === "leave") { put(line.id, line.kind, null, line.about, null); log(line.kind, { by_model: line.by === "model", invoices: line.papers.map((x) => x.id) }); return; }
    if (line.pick) {
      const each = suppliers(bills, p.month, to)[0]?.each, want = [...new Set(p.invoices ?? [])];
      if (!want.length || want.some((id) => !each?.has(id))) throw new MonthEndRefused("pick", "say which of these bills were delivered before the year's end; nothing was changed");
      for (const id of want) put(`${line.id}|${id}`, line.kind, id, line.about, each!.get(id)!);
      put(line.id, line.kind, null, line.about, null);
      log(line.kind, { invoices: want, posts: "owed on the year's last day, without VAT" });
      return;
    }
    const drafts = line.kind === "vat_back" ? vatBack(db, bills, accruals(db), to) : line.kind === "no_bill" ? noBill(missing ?? [], bills, accruals(db), p.month, to) : [];
    const d = drafts.find((x) => lineId(x, p.month) === line.id);
    if (!line.booking || !d?.booking) throw new MonthEndRefused("nothing_to_book", "there is nothing to book on this line; nothing was changed");
    put(line.id, line.kind, d.kind === "vat_back" ? d.ref : null, line.about, d.booking);
    log(line.kind, { lines: d.booking.lines.map((l) => ({ account: l.account, debit_cents: l.debit ?? 0, credit_cents: l.credit ?? 0 })), posts_in: line.booking.posts_in });
  }).immediate();
}
