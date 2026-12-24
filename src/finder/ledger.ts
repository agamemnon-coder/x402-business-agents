// The Finder, part 3: over one company's own ledger (docs/finder.md). Reads each invoice's document once, some at a time,
// keeps what the comparison needs beside it (ap_finder_facts, encrypted where the ledger has a key for it) and compares.
// It writes to that table only: no status, no proposal, no hold, no supplier, and no check reads it back.

import { createHash } from "node:crypto";
import { z } from "zod";
import { documentText } from "../ap/docText.js";
import { PdfNotRead } from "../ap/pdfText.js";
import { readDoc } from "../ap/docStore.js";
import { scanTranscription } from "../ap/detail.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { DocUnopenable, finderAad, openLedgerText, plainWhereSealed, sealLedgerText } from "../db/ledgerSeal.js";
import { toCents } from "../lib/money.js";
import { skeleton } from "../policy/fraudCore.js";
import { addDays, amountsOf, billed, DAYS_CAP, DEDUCTED_CAP, FACTS_VERSION, MONTHS_CAP, readFacts, REF_CAP, supplierName, type Facts } from "./facts.js";
import { compare, newest, type Doc, type Found } from "./find.js";

/** Documents read in one call; the page asks again until all are. */
export const READ_AT_ONCE = 40;
export interface FinderResult {
  /** The invoices and credit notes on file, how many of them are read, and how many could not be opened, how many older ones were too many to compare, how many findings are held back because a paper that was not read may explain them (unread), and whether the words were (cut). */
  reading: { of: number; done: number; unopened: number; older: number; unread: number; cut: boolean };
  /** Read whole: before that a comparison would miss half and call it a gap. */
  found: Found[];
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), n = z.number().int(), s = z.string();
// What was stored is read like anything else: with its shape checked, and read again from the document when it does not fit.
const Line = z.object({ words: s, key: s, ref: s.max(REF_CAP), job: s, qty: n.nullable(), unit: n.nullable(), cents: n, months: z.array(s).max(MONTHS_CAP), days: z.array(day).max(DAYS_CAP), fixed: z.boolean() });
const Stored: z.ZodType<Facts> = z.object({
  v: z.literal(FACTS_VERSION), euro: z.boolean(), self: z.enum(["credit_note", "invoice", "other", ""]), bill: z.boolean(), head: s, sums: z.object({ total: n, subtotal: n }).nullable(), span: s, place: s, who: s, contract: s, jobs: z.array(s), lines: z.array(Line), months: z.array(s).max(MONTHS_CAP), discount: z.object({ cents: n, by: day }).nullable(),
  renewal: z.object({ on: day.nullable(), notice: day.nullable(), words: s }).nullable(), promised: z.object({ cents: n, words: s }).nullable(), deducted: z.array(z.object({ cents: n, words: s })).max(DEDUCTED_CAP), last: z.boolean(), indexed: z.boolean(),
});

const cents = (a: string): number => (/^-?\d{1,13}\.\d{2}$/.test(a) ? Math.abs(toCents(a)) : 0);
/** What the facts were read with: another reader, or a person's correction, and they are read again. */
const basisOf = (i: ApInvoiceRow) => createHash("sha256").update(JSON.stringify([FACTS_VERSION, i.doc_kind, i.issue_date, i.total, i.subtotal])).digest("hex").slice(0, 32);

function stored(db: DB, i: ApInvoiceRow, row: { basis: string; facts: string } | undefined): Facts | null {
  // Plain where this ledger encrypts: read again from the document, and kept encrypted then.
  if (!row || row.basis !== basisOf(i) || plainWhereSealed(db, row.facts)) return null;
  try { const p = Stored.safeParse(JSON.parse(openLedgerText(db, row.facts, finderAad(i.doc_sha256)))); return p.success ? p.data : null; } catch { return null; }
}

/** The document's own text, or a scan's transcription; throws when a kept text does not open. */
async function textOf(db: DB, i: ApInvoiceRow): Promise<string> {
  const doc = db.prepare("SELECT path, text_chars FROM ap_documents WHERE sha256 = ?").get(i.doc_sha256) as { path: string; text_chars: number } | undefined;
  const text = doc?.text_chars ? (await documentText(readDoc(db, doc.path), db)).text : "";
  return text || (scanTranscription(db, i.id) ?? "");
}

/** Times a document is opened before it is left out: a break half way (a restart) is no reason, one that breaks each time is. */
const TRIES = 3;
/** How long one call reads, at most: the engine has payments and a stop to answer. */
const READ_MS = 1500;
interface Seen { shut: Set<string>; later: Map<string, { n: number; at: number }>; last: { of: string; result: FinderResult } | null; turn: Promise<unknown> }
// What this process knows of one ledger: what did not open, what was busy, its last answer, and whose turn it is.
const seen = new WeakMap<object, Seen>();
const seenOf = (db: DB): Seen => { const s = seen.get(db) ?? { shut: new Set(), later: new Map(), last: null, turn: Promise.resolve() }; seen.set(db, s); return s; };
/** Busy that often in a row, and a document is left out for a while. */
const LATER_MS = 5 * 60_000;
/** The row that says a comparison began, and has not ended. */
const COMPARING = "comparing";
/** A reader that is busy or a key that is not there now: not the document's fault. */
const passing = (e: unknown) => e instanceof PdfNotRead || e instanceof DocUnopenable;

/**
 * What may wait for a person and still say what was billed: something is missing or new, nothing is suspected. A
 * possible copy counts as billed, but is not told as paid twice: the check already asks. Every other reason (possible
 * fraud, a changed account, amounts that do not add up, a code not known here) keeps an invoice out: it only arrived.
 */
const HARMLESS: ReadonlySet<string> = new Set(["missing_fields", "no_bank_details", "new_supplier", "text_not_read", "totals_mismatch", "unusual_amount", "unusual_for_supplier", "overdue", "credit_note", "currency_not_paid", "country_not_paid", "direct_debit", "possible_duplicate"]);
function stateOf(i: ApInvoiceRow, paid: ReadonlySet<string>, facts: Facts): Doc["state"] {
  if (i.status === "rejected" || i.status === "blocked") return "out";
  if (i.status === "paid" || paid.has(i.id)) return "paid";
  // Code found what the check missed: the paper calls itself an invoice, or its amounts prove each other.
  const settled = (code: string) => HARMLESS.has(code) || (code === "not_an_invoice" && (facts.self === "invoice" || facts.bill)) || (code === "ambiguous_total" && facts.sums !== null);
  return i.status === "needs_review" && !i.findings.every((f) => settled(f.code)) ? "out" : "open";
}

/** Nothing that asks for a person first: only then may a sentence say "pay". The engine adds its own holds (EngineHost.mayPay). */
const readyToPay = (i: ApInvoiceRow) => i.doc_kind !== "other" && (i.status === "ready" || i.status === "waiting_cfo") && !i.findings.some((f) => f.code !== "new_supplier" && (f.level === "block" || f.level === "review" || f.code === "instructions_in_document" || f.code === "direct_debit"));

export interface FinderAsk {
  /** Invoices the company says it paid, or turned down, in its own process. */
  paid?: readonly string[];
  refused?: readonly string[];
  /** The company's own name: never a supplier. */
  own?: string;
  atOnce?: number;
  /** Whether nothing holds this invoice's payment now: without a yes the page never says to pay it. */
  mayPay?: (i: ApInvoiceRow) => boolean;
}

/** What this ledger's invoices say. One call at a time per ledger. */
export function finderRun(db: DB, now: Date, ask: FinderAsk = {}): Promise<FinderResult> {
  const me = seenOf(db), run = me.turn.then(() => runNow(db, now, ask));
  me.turn = run.catch(() => undefined);
  return run;
}

async function runNow(db: DB, now: Date, { paid: paidElsewhere = [], refused = [], own = "", atOnce = READ_AT_ONCE, mayPay = () => true }: FinderAsk): Promise<FinderResult> {
  // A paper the inbox filed as "other" is opened too: some invoices name themselves in words its rules do not know.
  const today = now.toISOString().slice(0, 10), every = apInvoices(db), papers = every.filter((i) => i.doc_kind === "invoice" || i.doc_kind === "credit_note" || i.doc_kind === "other");
  const kept = new Map((db.prepare("SELECT doc_sha256, basis, facts FROM ap_finder_facts").all() as { doc_sha256: string; basis: string; facts: string }[]).map((r) => [r.doc_sha256, r]));
  const facts = new Map<string, Facts>(), me = seenOf(db), start = performance.now();
  const keep = db.prepare("INSERT INTO ap_finder_facts (doc_sha256, basis, facts, read_at) VALUES (?, ?, ?, ?) ON CONFLICT (doc_sha256) DO UPDATE SET basis = excluded.basis, facts = excluded.facts, read_at = excluded.read_at");
  const busy = (sha: string) => { const b = me.later.get(sha); if (b && now.getTime() - b.at > LATER_MS) me.later.delete(sha); return (me.later.get(sha)?.n ?? 0) >= TRIES; };
  let read = 0;
  for (const i of papers) {
    const row = kept.get(i.doc_sha256), had = stored(db, i, row);
    if (had) { facts.set(i.id, had); continue; }
    if (me.shut.has(i.doc_sha256) || busy(i.doc_sha256)) continue;
    // Marked before it is opened: a document that takes the process down with it is not opened for ever.
    const tries = row?.basis.startsWith(`tried|${basisOf(i)}|`) ? Number(row.basis.split("|")[2]) : 0;
    if (tries >= TRIES) { me.shut.add(i.doc_sha256); continue; }
    if (read >= atOnce || (read > 0 && performance.now() - start > READ_MS)) continue;
    read++;
    keep.run(i.doc_sha256, `tried|${basisOf(i)}|${tries + 1}`, "", now.toISOString());
    try {
      const got = readFacts(await textOf(db, i), { kind: i.doc_kind, issue: i.issue_date, total: cents(i.total), subtotal: cents(i.subtotal) || cents(i.total) });
      keep.run(i.doc_sha256, basisOf(i), sealLedgerText(db, JSON.stringify(got), finderAad(i.doc_sha256)), now.toISOString());
      facts.set(i.id, got);
    } catch (e) {
      // It answered, so it broke nothing: the mark goes. Busy is asked again a few times, broken is not.
      db.prepare("DELETE FROM ap_finder_facts WHERE doc_sha256 = ?").run(i.doc_sha256);
      if (passing(e)) me.later.set(i.doc_sha256, { n: (me.later.get(i.doc_sha256)?.n ?? 0) + 1, at: now.getTime() }); else me.shut.add(i.doc_sha256);
    }
  }
  const shut = papers.filter((i) => !facts.has(i.id) && (me.shut.has(i.doc_sha256) || busy(i.doc_sha256)));
  if (facts.size + shut.length < papers.length) return { reading: { of: papers.length, done: facts.size, unopened: shut.length, older: 0, unread: 0, cut: false }, found: [] };
  // It is compared as an invoice only when it calls itself one and its own amounts prove each other. That says nothing to
  // the inbox: it stays filed as it was, waits for a person as it did, and is never told as one to pay (readyToPay).
  const counts = (i: ApInvoiceRow) => { const f = facts.get(i.id); return f ? billed(i.doc_kind, f) : i.doc_kind !== "other"; }, rows = papers.filter(counts), taken = new Set(rows.map((i) => i.id));
  const unopened = shut.filter(counts).length, reading = { of: rows.length, done: rows.length - unopened, unopened, older: 0, unread: 0, cut: false };
  // The papers left, by the name on them and the day they came: one may be the very one that seems not to be there.
  const plain = (i: ApInvoiceRow) => skeleton(supplierName(i.vendor, "", own)), unread = every.filter((i) => !taken.has(i.id) && i.vendor).map((i) => [plain(i), i.received_at.slice(0, 10)] as const);

  const twins = new Map<string, string[]>();
  for (const t of db.prepare("SELECT invoice_id AS a, twin_id AS b FROM ap_duplicate_clearances").all() as { a: string; b: string }[]) twins.set(t.a, [...(twins.get(t.a) ?? []), t.b]);
  // The same invoices on the same day say the same: compared once. What may be paid is asked each time.
  const same = createHash("sha256").update(JSON.stringify([today, own, [...paidElsewhere].sort(), unread, unopened, [...twins], rows.map((i) => [i.id, i.vendor, i.invoice_no, i.currency, i.status, i.doc_kind, i.credits_no, i.received_at, basisOf(i), i.findings.map((f) => f.code)])])).digest("hex");
  const byId = new Map(rows.map((i) => [i.id, i])), no = new Set(refused), told = (r: FinderResult): FinderResult => ({
    ...r, found: r.found.filter((f) => f.kind !== "early_discount" || f.invoices.every((x) => { const i = byId.get(x.id); return !!i && !no.has(i.id) && readyToPay(i) && mayPay(i); })),
  });
  if (me.last?.of === same) return told(me.last.result);
  const paid = new Set(paidElsewhere), names = new Map(rows.map((i) => [i.id, supplierName(i.vendor, facts.get(i.id)?.head ?? "", own)])), said = new Map(rows.filter((i) => i.currency).map((i) => [skeleton(names.get(i.id)!), i.currency]));
  // No currency printed: the one this supplier prints on another invoice, or the euro where its VAT says so; else it is not compared.
  const currency = (i: ApInvoiceRow) => i.currency || said.get(skeleton(names.get(i.id)!)) || (facts.get(i.id)?.euro ? "EUR" : "");
  const docs = rows.map((i): Doc => {
    // Filed as a credit note without calling itself one: an invoice if it says so (it speaks of a credit), else left out.
    const kind = i.doc_kind === "credit_note" && facts.get(i.id)?.self !== "invoice" ? "credit_note" : "invoice";
    const received = i.received_at.slice(0, 10), known = facts.get(i.id), name = names.get(i.id)!, { total, subtotal } = amountsOf(cents(i.total), cents(i.subtotal), known?.sums ?? null);
    return {
      id: i.id, vendor: name, supplier: skeleton(name), no: i.invoice_no, kind, issue: /^\d{4}-\d{2}-\d{2}$/.test(i.issue_date) ? i.issue_date : received, received, currency: currency(i),
      total, subtotal, state: known && currency(i) && (kind === "invoice" || known.self) ? stateOf(i, paid, known) : "out", asked: i.status === "needs_review" && !paid.has(i.id) && i.findings.some((f) => f.code === "possible_duplicate"), credits: i.credits_no ?? "", cleared: twins.get(i.id) ?? [], facts: known ?? readFacts("", { kind: i.doc_kind, issue: "", total: 0, subtotal: 0 }),
    };
  });
  // Marked before it begins, as a document is: a comparison that takes the process down is not begun for ever.
  const begun = kept.get(COMPARING)?.basis ?? "", tries = begun.startsWith(`${same}|`) ? Number(begun.split("|")[1]) : 0;
  if (tries >= TRIES) return { reading: { ...reading, cut: true }, found: [] };
  keep.run(COMPARING, `${same}|${tries + 1}`, "", now.toISOString());
  const some = newest(docs), all = compare(some.docs, today), result = { reading: { ...reading, older: some.left, cut: all.cut }, found: all.found };
  // It could be that paper: for a missing month one that came around it, for a credit one from 120 days before it. An older letter explains nothing.
  const explained = (f: Found) => {
    const from = f.kind === "credit" ? f.invoices[0]?.date : f.kind === "missing" && f.detail.month ? `${f.detail.month}-01` : undefined, who = new Set(f.invoices.map((x) => plain(byId.get(x.id)!)));
    return !!from && unread.some(([name, came]) => who.has(name) && came >= addDays(from, f.kind === "credit" ? -120 : -45) && (f.kind === "credit" || came <= addDays(from, 31 * (f.detail.step ?? 1) + 62)));
  };
  // The inbox did not check a paper it filed as "other" (its account, its sender): what may rest on one only "looks like"
  // it. A finding over a supplier's whole row rests on more invoices than it lists, so there any such paper compared in
  // that row counts; for a missing month a rejected one too, for it did arrive. What was not compared changes nothing.
  const filed = (d: Doc) => byId.get(d.id)?.doc_kind !== "other", others = some.docs.filter((d) => !filed(d) && d.issue <= today && d.supplier), row = (supplier: string, currency: string) => `${supplier}|${currency}`;
  const came = new Set(others.map((d) => row(d.supplier, d.currency))), stands = new Set(others.filter((d) => d.state !== "out").map((d) => row(d.supplier, d.currency)));
  // A discount and a thing billed twice (once, not year after year) rest on the invoices they list, and on no other.
  const listed = (f: Found) => f.kind === "early_discount" || (f.kind === "twice" && f.basis === "once");
  const maybe = (f: Found) => (listed(f) ? f.invoices.some((x) => byId.get(x.id)?.doc_kind === "other") : [f.vendor, f.other ?? ""].some((v) => v && (f.kind === "missing" ? came : stands).has(row(skeleton(v), f.currency))));
  // Nor does such a paper hide a rise between filed invoices (a lower price after it): that is told all the same, as a maybe.
  const alone = stands.size ? compare(some.docs.filter(filed), today) : null, risen = new Set(all.found.filter((f) => f.kind === "price_up").flatMap((f) => f.claims.map((c) => `${f.currency}|${c.id}`)));
  const found = [...all.found, ...(alone?.found ?? []).filter((f) => f.kind === "price_up" && !f.claims.some((c) => risen.has(`${f.currency}|${c.id}`)))];
  result.reading.cut ||= alone?.cut ?? false;
  result.found = found.filter((f) => !explained(f)).map((f): Found => (maybe(f) ? { ...f, unsure: [...f.unsure, "not_filed"] } : f)); result.reading.unread = found.length - result.found.length;
  db.prepare("DELETE FROM ap_finder_facts WHERE doc_sha256 = ?").run(COMPARING);
  me.last = { of: same, result };
  return told(result);
}
