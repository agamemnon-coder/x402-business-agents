// The Finder, part 3: over one company's own ledger (docs/finder.md). Reads each invoice's document once, some at a time,
// keeps what the comparison needs beside it (ap_finder_facts, encrypted where the ledger has a key for it) and compares.
// It writes to that table only: no status, no proposal, no hold, no supplier, and no check reads it back.

import { MAYBE_A_BILL } from "../ap/billWords.js";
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
import { legalName, skeleton } from "../policy/fraudCore.js";
import { addDays, amountsOf, billed, DAYS_CAP, DEDUCTED_CAP, FACTS_VERSION, MONTHS_CAP, readFacts, REF_CAP, supplierName, type Facts } from "./facts.js";
import { compare, newest, type Doc, type Found } from "./find.js";

/** Documents read in one call; the page asks again until all are. */
export const READ_AT_ONCE = 40;
export interface FinderResult {
  /** The invoices and credit notes on file, how many of them are read, and how many could not be opened, how many older ones were too many to compare, and whether the words were (cut). */
  reading: { of: number; done: number; unopened: number; older: number; cut: boolean };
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
  if (i.status === "paid" || i.status === "paid_elsewhere" || paid.has(i.id)) return "paid";
  // Code found what the check missed: the paper calls itself an invoice, or its amounts prove each other.
  const settled = (code: string) => HARMLESS.has(code) || (code === "not_an_invoice" && facts.self === "invoice") || (code === "ambiguous_total" && facts.sums !== null);
  return i.status === "needs_review" && !i.findings.every((f) => settled(f.code)) ? "out" : "open";
}

/** Nothing that asks for a person first: only then may a sentence say "pay". The engine adds its own holds (EngineHost.mayPay). */
const readyToPay = (i: ApInvoiceRow) => (i.status === "ready" || i.status === "waiting_cfo") && !i.findings.some((f) => f.code !== "new_supplier" && (f.level === "block" || f.level === "review" || f.code === "instructions_in_document" || f.code === "direct_debit"));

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
  // A paper the inbox filed as "other" is opened too, only to know whether it is a bill and whose: see `papers` below. So
  // is one held as "is this a bill?" (src/ap/billWords.ts), until a person said yes: it makes and hides no finding.
  const today = now.toISOString().slice(0, 10), every = apInvoices(db).map((i) => (i.findings.some((x) => x.code === MAYBE_A_BILL && !x.cleared) ? { ...i, doc_kind: "other" as const } : i)), opened = every.filter((i) => i.doc_kind === "invoice" || i.doc_kind === "credit_note" || i.doc_kind === "other");
  const kept = new Map((db.prepare("SELECT doc_sha256, basis, facts FROM ap_finder_facts").all() as { doc_sha256: string; basis: string; facts: string }[]).map((r) => [r.doc_sha256, r]));
  const facts = new Map<string, Facts>(), me = seenOf(db), start = performance.now();
  const keep = db.prepare("INSERT INTO ap_finder_facts (doc_sha256, basis, facts, read_at) VALUES (?, ?, ?, ?) ON CONFLICT (doc_sha256) DO UPDATE SET basis = excluded.basis, facts = excluded.facts, read_at = excluded.read_at");
  const busy = (sha: string) => { const b = me.later.get(sha); if (b && now.getTime() - b.at > LATER_MS) me.later.delete(sha); return (me.later.get(sha)?.n ?? 0) >= TRIES; };
  let read = 0;
  for (const i of opened) {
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
  const shut = opened.filter((i) => !facts.has(i.id) && (me.shut.has(i.doc_sha256) || busy(i.doc_sha256)));
  if (facts.size + shut.length < opened.length) return { reading: { of: opened.length, done: facts.size, unopened: shut.length, older: 0, cut: false }, found: [] };
  // One rule: what is found, its euros and its currency come from the invoices the inbox filed, and from nothing else. A
  // paper it filed otherwise, or that names itself another paper, only raises a doubt about a finding (doubt, below).
  const rows = opened.filter((i) => i.doc_kind !== "other" && facts.get(i.id)?.self !== "other"), filed = new Set(rows.map((i) => i.id)), papers = every.filter((i) => !filed.has(i.id));
  const unopened = shut.filter((i) => filed.has(i.id)).length, reading = { of: rows.length, done: rows.length - unopened, unopened, older: 0, cut: false };

  const twins = new Map<string, string[]>();
  for (const t of db.prepare("SELECT invoice_id AS a, twin_id AS b FROM ap_duplicate_clearances").all() as { a: string; b: string }[]) twins.set(t.a, [...(twins.get(t.a) ?? []), t.b]);
  // The same invoices on the same day say the same: compared once. What may be paid is asked each time.
  const same = createHash("sha256").update(JSON.stringify([today, own, [...paidElsewhere].sort(), papers.map((i) => [i.id, i.vendor, i.currency, i.status, i.issue_date, i.received_at, facts.has(i.id)]), unopened, [...twins], rows.map((i) => [i.id, i.vendor, i.invoice_no, i.currency, i.status, i.doc_kind, i.credits_no, i.received_at, basisOf(i), i.findings.map((f) => f.code)])])).digest("hex");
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
  // The papers left, by the names on them. One that is a bill by its own words and sums (`bill`) may belong to a row.
  // By the name as it is and without its legal form ("Testlijn", "Testlijn B. V." for "Testlijn B.V."): it may only raise a doubt.
  interface Paper { id: string; came: string; printed: string; bill: string; other: boolean; total: number }
  const left = new Map<string, Paper[]>(), spelt = (name: string) => [...new Set([skeleton(name), legalName(name)])].filter(Boolean);
  for (const i of papers) {
    const f = facts.get(i.id), came = i.received_at.slice(0, 10), printed = /^\d{4}-\d{2}-\d{2}$/.test(i.issue_date) ? i.issue_date : "", dated = printed || came, called = ["", f?.head ?? ""].map((h) => supplierName(i.vendor, h, own)), ns = new Set(called.flatMap(spelt));
    const money = i.currency || called.map((x) => said.get(skeleton(x))).find(Boolean) || (f?.euro ? "EUR" : ""), bill = f && billed(i.doc_kind, f) && dated <= today && i.status !== "rejected" && i.status !== "blocked" ? money : "";
    for (const x of ns) left.set(x, [...(left.get(x) ?? []), { id: i.id, came, printed, bill, other: i.doc_kind === "other" && !(f && billed(i.doc_kind, f)), total: cents(i.total) }]);
  }
  for (const ps of left.values()) ps.sort((a, b) => b.came.localeCompare(a.came) || b.id.localeCompare(a.id));
  // Which paper makes a finding a maybe: for a missing month one printed or received
  // around it (a year may be uploaded in one go; with no day printed, any that came later), for a bill paid twice one
  // from the first bill on that is no bill, or is one for that very amount (it may be the credit, naming its invoice), for an unused credit one from 120
  // days before it, for a renewal any that came since (it may be the cancellation), for a rise or an overlap a bill in the
  // same money, for those rest on the supplier's whole row. The rest rests on the invoices it lists, and on nothing else.
  const doubt = (f: Found) => {
    const since = f.invoices[0]?.date ?? "", month1 = `${f.detail.month}-01`, row = f.kind === "price_up" || (f.kind === "twice" && f.basis === "year");
    const first = f.invoices.map((i) => i.date).sort()[0] ?? "";
    const near = (d: string) => d >= addDays(month1, -45), around = (d: string) => near(d) && d <= addDays(month1, 31 * (f.detail.step ?? 1) + 62);
    const fits = (p: Paper) => (row ? p.bill === f.currency : f.kind === "missing" ? (p.printed ? around(p.printed) || around(p.came) : near(p.came)) : f.kind === "twice" ? (p.other || (p.total > 0 && p.total === f.cents)) && (p.printed >= first || p.came >= first) : f.kind === "credit" ? p.came >= addDays(since, -120) : f.kind === "renewal" && p.came >= since);
    return [f.vendor, f.other ?? ""].flatMap((v) => (v ? spelt(v).flatMap((x) => left.get(x) ?? []) : [])).find(fits);
  };
  result.found = all.found.map((f): Found => { const p = doubt(f); return p ? { ...f, unsure: [...f.unsure, "not_filed"], paper: { id: p.id, date: p.came } } : f; });
  db.prepare("DELETE FROM ap_finder_facts WHERE doc_sha256 = ?").run(COMPARING);
  me.last = { of: same, result };
  return told(result);
}
