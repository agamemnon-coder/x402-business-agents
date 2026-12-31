// A supplier's statement of account, part 4: over one company's own ledger (docs/statement.md). It reads the document again
// each time it is asked, lays it beside that supplier's invoices and answers. It writes nothing at all: no invoice, no
// payment, no hold, no supplier, no note of its own.
import { sameName } from "../policy/fraudCore.js";
import { accountsPrinted, accountToPay } from "../ap/accountPrinted.js";
import { readDoc } from "../ap/docStore.js";
import { documentText } from "../ap/docText.js";
import { apInvoice, apInvoices, type ApInvoiceRow } from "../ap/store.js";
import { accountOnFile } from "../ap/vendors.js";
import type { ApReading } from "../ap/reading.js";
import type { DB } from "../db/open.js";
import { REAL_IBAN_FINDING } from "../lib/holdClear.js";
import { ibanSha } from "../lib/ibanSha.js";
import { invoiceKey } from "../lib/invoiceKey.js";
import { toCents } from "../lib/money.js";
import { notYetABill } from "../lib/statementMark.js";
import { ownBankState } from "../payouts/ownBank.js";
import { compareStatement, type Booked, type Compared } from "./compare.js";
import { statementDraft, type StatementDraft } from "./draft.js";
import { isStatement, letterhead, proven, readStatement, type StatementLine } from "./read.js";

/** Why nothing was compared: said in plain words on the page, and nothing is guessed. */
export type StatementStop = "not_statement" | "no_text" | "not_opened" | "unknown_supplier" | "mixed_currency" | "no_currency";
export interface StatementView {
  id: string; received: string;
  /** "" : it was compared. */
  stop: StatementStop | "";
  supplier: string; as_of: string;
  /** "books": it prints no currency, so this supplier's own invoices say which. */
  currency: string; currency_from: "statement" | "books";
  total: { cents: number } | null; check: "fits" | "differs" | "no_total" | "unclear";
  /** Lines compared, and lines left out because they could not be read or did not stand in the text. */
  read: number; left_out: number; loose_payments: number;
  /** A newer statement of this supplier: then this one is history, and no question is written. */
  newer: { id: string; as_of: string } | null;
  /** It names another bank account than the one on file; "unknown": that could not be looked up now. */
  other_account: "no" | "yes" | "unknown";
  lists: Compared; draft: StatementDraft | null;
}

const NONE: Compared = { missing: [], paid_here: [], not_there: [], credits: [], questions: [] };
const suppliers = (db: DB): string[] => (db.prepare("SELECT DISTINCT name FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY name").all() as { name: string }[]).map((r) => r.name);

/** The supplier on file whose letterhead this is, by its whole name; null: none, or more than one. */
function supplierOf(db: DB, text: string, own: string): string | null {
  const heads = letterhead(text).filter((h) => !own || !sameName(h, own)), hit = suppliers(db).filter((n) => heads.some((h) => sameName(h, n)));
  return hit.length > 0 && hit.every((n) => sameName(n, hit[0]!)) ? hit[0]! : null;
}

/**
 * What is kept of a statement as it comes in: whose it is and its day. No number, amount or account: none of them is this
 * company's to pay, and an account that is not kept can never be put on file or paid to.
 */
export function statementFiled(db: DB, text: string, reading: ApReading, own: string, now: Date): ApReading {
  return {
    ...reading, vendor: supplierOf(db, text, own) ?? (reading.vendor && !(own && sameName(reading.vendor, own)) ? reading.vendor : ""), issue_date: readStatement(text, undefined, now).asOf,
    invoice_no: "", due_date: "", currency: "", subtotal: "", tax: "", total: "", iban: "", bic: "", account_number: "", routing_type: "", routing_value: "", reference: "",
  };
}

const cents = (a: string): number | null => (/^\d{1,13}\.\d{2}$/.test(a) ? toCents(a) : null);
/** A test company's bill that is blocked only because its account is a real one came in like any other. */
const refused = (i: ApInvoiceRow) => i.status === "rejected" || (i.status === "blocked" && i.findings.some((f) => f.level === "block" && f.code !== REAL_IBAN_FINDING));

function booked(db: DB, i: ApInvoiceRow, ask: StatementAsk): Booked {
  const bank = i.proposal_id ? ownBankState(db, i.proposal_id) : null, elsewhere = ask.paid?.find((p) => p.id === i.id), paid = i.status === "paid" || i.status === "paid_elsewhere" || bank?.state === "booked" || bank?.state === "confirmed" || !!elsewhere;
  const unsure = !paid && !!ask.unsure?.includes(i.id);
  return {
    id: i.id, no: i.invoice_no, ...(unsure ? { unsure } : {}), kind: i.doc_kind === "credit_note" ? "credit" : "invoice", date: i.issue_date || i.received_at.slice(0, 10), cents: cents(i.total), currency: i.currency,
    state: paid ? "paid" : unsure && i.status !== "rejected" ? "open" : refused(i) || ask.refused?.includes(i.id) ? "refused" : "open", paidOn: (paid && (i.paid_at ?? bank?.on ?? elsewhere?.on ?? "").slice(0, 10)) || "",
  };
}

export interface StatementAsk {
  /** The company's own name: never the supplier, and the name under the question. */
  own: string;
  /** What the company says it paid (and when), or turned down, in its own process. */
  paid?: readonly { id: string; on: string | null }[]; refused?: readonly string[];
  /** Those of which a payment may already be out, and nobody knows. */ unsure?: readonly string[];
}

/** One statement beside the books; null: no such document in this ledger. */
export async function statementView(db: DB, id: string, ask: StatementAsk, now: Date): Promise<StatementView | null> {
  const inv = apInvoice(db, id);
  if (!inv) return null;
  const out: StatementView = { id, received: inv.received_at.slice(0, 10), stop: "", supplier: inv.vendor, as_of: "", currency: "", currency_from: "statement", total: null, check: "no_total", read: 0, left_out: 0, loose_payments: 0, newer: null, other_account: "no", lists: NONE, draft: null };
  const doc = db.prepare("SELECT path, text_chars FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256) as { path: string; text_chars: number } | undefined;
  if (!doc?.text_chars) return { ...out, stop: "no_text" };
  let text: string;
  try { text = (await documentText(readDoc(db, doc.path), db)).text; } catch { return { ...out, stop: "not_opened" }; }
  return beside(db, out, text, ask, now).view;
}

/** What one line of a statement came to beside the books. `at`: which line of the text it stands on. */
export interface StatementMark { at: number; no: string; is: "same" | "missing" | "paid_here" | "other_amount" | "credit" | "question" }
export interface SheetView extends StatementView { marks: StatementMark[] }
/**
 * A statement that is no document of the company's: the text of a sheet somebody has open (31 Dec 2026, cloud/node-host/azure/officeExcel.ts), a
 * row of it a line. Compared as any other, and nothing of it is kept.
 */
export function statementTextView(db: DB, text: string, ask: StatementAsk, now: Date): SheetView {
  const r = beside(db, { id: "", received: now.toISOString().slice(0, 10), stop: "", supplier: "", as_of: "", currency: "", currency_from: "statement", total: null, check: "no_total", read: 0, left_out: 0, loose_payments: 0, newer: null, other_account: "no", lists: NONE, draft: null }, text, ask, now);
  const key = (x: { kind: string; no: string; date: string; cents: number | null }) => `${x.kind} ${x.no} ${x.date} ${x.cents}`, at = new Map<string, StatementMark["is"]>(), l = r.view.lists;
  // The gravest last, for a line can be in two lists.
  for (const x of l.credits) at.set(key(x), "credit");
  for (const x of l.paid_here) at.set(key(x), "paid_here");
  for (const x of l.not_there) if (x.why === "other_amount") at.set(key(x), "other_amount");
  for (const x of l.questions) at.set(`invoice ${x.no} ${x.date} ${x.cents}`, "question").set(`credit ${x.no} ${x.date} ${x.cents}`, "question");
  for (const x of l.missing) at.set(key(x), "missing");
  return { ...r.view, marks: r.view.stop ? [] : r.lines.map((x) => ({ at: x.at, no: x.no, is: at.get(key(x)) ?? "same" })) };
}

/** The text of a statement beside this ledger. `out`: what is known of it before it is read. */
function beside(db: DB, out: StatementView, text: string, ask: StatementAsk, now: Date): { view: StatementView; lines: readonly StatementLine[] } {
  const { id } = out, stop = (more: Partial<StatementView>) => ({ view: { ...out, ...more }, lines: [] });
  if (!isStatement(text)) return stop({ stop: "not_statement" });
  const supplier = supplierOf(db, text, ask.own);
  if (!supplier) return stop({ as_of: readStatement(text, undefined, now).asOf, stop: "unknown_supplier" });
  out.supplier = supplier;

  const books = apInvoices(db).filter((i) => (i.doc_kind === "invoice" || i.doc_kind === "credit_note") && i.id !== id && !notYetABill(i) && sameName(i.vendor, supplier)).map((i) => booked(db, i, ask));
  const numbers = new Set(books.map((b) => invoiceKey(b.no)).filter(Boolean)), read = readStatement(text, (no) => numbers.has(invoiceKey(no)), now), stands = proven(read.lines, text);
  Object.assign(out, { as_of: read.asOf, total: read.total && { cents: read.total.cents }, check: read.check, left_out: read.leftOut + stands.dropped, loose_payments: read.loosePayments, read: stands.lines.length });
  out.other_account = otherAccount(db, text, supplier);
  const later = apInvoices(db).filter((i) => i.id !== id && notYetABill(i) && i.status !== "rejected" && sameName(i.vendor, supplier) && read.asOf && i.issue_date > read.asOf).sort((a, b) => b.issue_date.localeCompare(a.issue_date))[0];
  if (later) out.newer = { id: later.id, as_of: later.issue_date };

  if (read.currencies.length > 1) return stop({ stop: "mixed_currency" });
  const ours = [...new Set(books.map((b) => b.currency).filter(Boolean))], currency = read.currencies[0] ?? (ours.length === 1 ? ours[0]! : "");
  if (!currency) return stop({ stop: "no_currency" });
  const lists = compareStatement(read, stands.lines, books, currency, read.asOf || out.received);
  return { lines: stands.lines, view: {
    ...out, currency, currency_from: read.currencies.length ? "statement" : "books", lists,
    draft: later ? null : statementDraft(lists, { lang: read.lang, asOf: read.asOf, total: read.total?.cents ?? null, differs: read.check === "differs", currency, company: ask.own }),
  } };
}

/** Whether it prints an account that is not on file for this supplier. The account itself goes nowhere. */
function otherAccount(db: DB, text: string, supplier: string): StatementView["other_account"] {
  const theirs = text.split(/\r?\n/).filter((l) => !/\b(?:uw|your) (?:bank ?)?(?:rekening|account)/i.test(l)).join("\n"), printed = new Set([...accountsPrinted(theirs), accountToPay(theirs)].filter(Boolean));
  try { return [...printed].some((a) => { const on = accountOnFile(db, ibanSha(a)); return !on || !sameName(on, supplier); }) ? "yes" : "no"; } catch { return "unknown"; }
}
