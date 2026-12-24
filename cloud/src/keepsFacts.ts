// What a pilot leaves on the desk of a director who never opened the portal (24 Dec 2026): the facts behind the report
// (./keepsReport.ts) and the accountant's page (./keepsAccountant.ts). Every figure is counted here, from the company's
// own rows, and nowhere else; a figure no row holds is null, and the pages leave it out.
//
//   alone     paid with nobody touching it (the audit log's proposal.within_limit)
//   signed    paid after a person signed, and never held
//   cleared   paid after Purser held it and a person let it go: held, and it was fine
//   stopped   held with a fraud or double-bill finding, and not paid (./pilotFigures.ts stoppedAsFraud)
//   refused   turned down by a person, with no such finding
//   waiting   waits for a person: a held invoice, or a payment that waits for its signature
//   checked   read, and nothing found: not paid, because it names a real account and a pilot pays test accounts only
//             (finding sandbox_real_iban, which is a rule of the test and never counted as fraud)
//   unsaid    paid, and the log read here does not say who decided: said so, never credited to anybody
//   open      not finished, and nobody has to do anything now
//
// A practice copy is how a company pays its own invoice with test money (src/lib/practiceCopy.ts): the invoice then
// stands here once, with what happened to its copy.
//
// Each invoice is in exactly one of them, so the lines add up to what came in. The company's own invoices only; when it
// sent none, the practice ones Purser made, and the pages say so. Reads only, through the tenant-scoped data layer
// (./tenant.ts; invariant 4). What a supplier or a model wrote is data, parsed with zod (invariant 6).
import { z } from "zod";
import { bookingsOf } from "./consoleData.js";
import { amountCents, fraudFigures, heldByChecks, holdingFindings, loadInvoices, parseJson, STOP_CODES, stopCodesOf, stoppedAsFraud, type Invoice } from "./pilotFigures.js";
import { readTold, type TimeTold } from "./savings.js";
import type { Sql } from "./store.js";
import type { TenantDb, Where } from "./tenant.js";

export const HOWS = ["alone", "signed", "cleared", "stopped", "refused", "waiting", "checked", "unsaid", "open"] as const;
export type How = (typeof HOWS)[number];
/** Paid, whatever came before. */
export const PAID: ReadonlySet<How> = new Set(["alone", "signed", "cleared", "unsaid"]);

export interface KeepRow {
  id: string; supplier: string; invoice_no: string; currency: string;
  /** Integer cents; null when the amount or the currency does not read: then it is in no sum. */
  cents: number | null;
  received_at: string; due_date: string | null; paid_at: string | null;
  how: How;
  /** The finding that held it, the gravest first; null when nothing did. */
  code: string | null;
  /** The last four of the account it asked for and of the one on file, when the finding names both. */
  account: { asked: string; on_file: string } | null;
  /** The invoice it is a copy of, when the finding names one that is among these. */
  copy_of: { invoice_no: string; paid_at: string | null } | null;
  /** Who let it go, when a person did. */ let_go_by: string | null;
  /** When a person ended the hold; null when none did, or it was held again. */
  let_go_at: string | null;
  /** The date on the invoice itself, when it was read. */
  issue_date: string | null;
  turned_down: boolean;
  /** The practice copy that was paid in its place; null for an invoice of its own. */
  copy: { id: string; invoice_no: string } | null;
  proposal: string | null; asked_at: string | null;
  /** Who decided on the payment: Purser's code within a limit, or a person by the method on record. */
  decided: { by: "code" | "person"; name: string; method: string; at: string; limit: string | null } | null;
  /** SHA-256 of the exact terms that were approved. */
  terms_sha256: string | null;
}
export interface Sum { n: number; cents: Record<string, number>; /** Of n: an amount that does not read. */ unread: number }
export interface KeepFacts {
  company: string; as_of: string;
  period: { from: string; to: string };
  pilot_ends: string | null;
  basis: "yours" | "practice"; /** Practice invoices, when the figures are about the company's own. */ practice: number;
  /** The newest rows only: there are more than one read takes. */ partial: boolean;
  told: TimeTold | null;
  rows: KeepRow[];
  all: Sum; by: Record<How, Sum>;
  /** Held, and let go by a person, paid or not. */ for_nothing: KeepRow[];
  corrected: number; late: number;
  /** The fraud cases Purser planted among the practice invoices, and which passed its checks, by scenario, and how many of those it paid. */ planted: { sent: number; missed: string[]; paid: number } | null;
}

const opt = <T extends z.ZodTypeAny>(t: T) => t.nullish().catch(null);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}/), Id = z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Body = z.object({
  paid_at: opt(Day), due_date: opt(Day), issue_date: opt(Day), subtotal: opt(z.string().max(20)), tax: opt(z.string().max(20)), gl_account: opt(z.string().regex(/^\d{3,8}$/)),
  findings: z.array(z.object({ code: z.string().max(40), level: opt(z.string().max(20)), of: opt(Id), twin_of: opt(Id), signals: opt(z.array(z.object({ asked: opt(z.string().max(80)), on_file: opt(z.string().max(80)) })).max(20)) }).catch({ code: "" })).max(200).catch([]),
});
const Limit = z.object({ limit: opt(z.string().regex(/^[A-Z]{3} \d{1,13}(\.\d{2})?$/)) });
const Why = z.object({ approval: opt(z.object({ at: Day, by: z.string().max(200), method: z.string().max(40), decision: opt(z.string().max(20)), terms_sha256: opt(Hash) })) });
const By = z.object({ by: z.string().max(200) });
const Codes = z.object({ codes: opt(z.array(z.string().max(40)).max(50)), findings: opt(z.array(z.string().max(40)).max(50)) });

/** The gravest reason first: what a director should hear about. */
const GRAVE: readonly string[] = ["bank_details_changed", "possible_fraud", "duplicate", "possible_duplicate", ...STOP_CODES];
const gravest = (codes: readonly string[]): string | null => GRAVE.find((c) => codes.includes(c)) ?? codes.find(Boolean) ?? null;
const four = (s: string | null | undefined) => /\.\.\.\s?([A-Z0-9]{4})\b/.exec(s ?? "")?.[1] ?? null;

interface Audit { seq: number; ts: string; event: string; subject: string | null; payload_json: string }
const LET_GO = ["ap.hold_cleared", "ap.duplicate_cleared", "ap.clone_released", "ap.words_released"] as const;
const READ = [...LET_GO, "ap.hold_clearance_ended", "ap.corrected", "proposal.created", "proposal.within_limit", "proposal.approved", "payment.rationale", "ap.practice_copy"] as const;
/** A read takes 1,000 rows at most (./tenant.ts): the logs are read to their end, a page at a time. */
const PAGE = 1000;
async function allRows<T>(db: TenantDb, table: "audit_rows", key: "seq", where: Where): Promise<T[]> {
  const out: T[] = [];
  for (let after = -1; ;) {
    const rows = await db.select<T & Record<string, unknown>>(table, { ...where, [key]: { op: ">", v: after } }, { order: [key], limit: PAGE });
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = Number(rows[rows.length - 1]![key]);
  }
}

const none = (): Sum => ({ n: 0, cents: {}, unread: 0 });
export function sumOf(rows: readonly KeepRow[]): Sum {
  const s = none();
  for (const r of rows) { s.n++; if (r.cents === null) s.unread++; else s.cents[r.currency] = (s.cents[r.currency] ?? 0) + r.cents; }
  return s;
}

/** The pilot's own rule, not something wrong with the invoice: it names an account that is not a test account. */
const REAL = "sandbox_real_iban";
/** The invoice as its checks see it without that rule: ready when nothing else held it. */
function withoutRule(i: Invoice): Invoice {
  if (i.status === "paid" || i.status === "rejected" || !i.findings.some((f) => f.code === REAL)) return i;
  const rest = { ...i, status: "ready", findings: i.findings.filter((f) => f.code !== REAL) };
  return holdingFindings(rest).length ? { ...rest, status: "needs_review" } : rest;
}
function howOf(i: Invoice, real: boolean, said: { alone: boolean; person: boolean; letGo: boolean }): How {
  if (i.status === "paid") return said.letGo || heldByChecks(i) ? "cleared" : said.alone ? "alone" : said.person ? "signed" : "unsaid";
  if (stoppedAsFraud(i) && !said.letGo) return "stopped";
  if (i.status === "rejected") return "refused";
  return heldByChecks(i) || i.status === "waiting_cfo" ? "waiting" : real ? "checked" : "open";
}

export async function keepFacts(db: TenantDb, sql: Sql, now: Date): Promise<KeepFacts> {
  const { invoices: all, partial } = await loadInvoices(db, sql);
  const own = all.filter((i) => i.group === "yours"), basis = own.length ? "yours" : "practice", invoices = own.length ? own : all;
  const audit = await allRows<Audit>(db, "audit_rows", "seq", { event: { in: [...READ] } });
  /** The last row of an event about a subject. */
  const last = new Map<string, Audit>();
  for (const a of audit) if (a.subject) last.set(`${a.event} ${a.subject}`, a);
  const of = (event: string, subject: string | null | undefined) => (subject ? last.get(`${event} ${subject}`) : undefined);
  /** An invoice's practice copy, and what it was made of. */
  const byId = new Map(all.map((i) => [i.row.id, i])), copies = new Map<string, Invoice>();
  for (const a of audit) if (a.event === "ap.practice_copy" && a.subject) { const x = z.object({ of: Id }).safeParse(parseJson(a.payload_json)), c = byId.get(a.subject); if (x.success && c) copies.set(x.data.of, c); }
  const bodies = new Map(all.map((i) => [i.row.id, Body.safeParse(parseJson(i.row.body_json)).data ?? null]));
  const known = new Map(invoices.map((i) => [i.row.id, i]));

  const rows = invoices.map((i): KeepRow => {
    const copy = copies.get(i.row.id), done = copy?.status === "paid" ? copy : null, seen = done ?? withoutRule(i), p = seen.body?.proposal_id ?? null;
    const b = bodies.get(i.row.id), at = bodies.get(seen.row.id);
    const go = LET_GO.map((e) => of(e, i.row.id)).filter((x) => x !== undefined).sort((x, y) => y.seq - x.seq)[0], again = of("ap.hold_clearance_ended", i.row.id);
    const letGo = go && !(again && again.seq > go.seq) ? go : null, limitRow = of("proposal.within_limit", p), real = i.findings.some((f) => f.code === REAL);
    const approval = seen.status === "paid" ? Why.safeParse(parseJson(of("payment.rationale", p)?.payload_json ?? "")).data?.approval : null;
    const how = howOf(seen, real, { alone: Boolean(limitRow), person: Boolean(of("proposal.approved", p)) || (approval ? approval.method !== "policy" : false), letGo: Boolean(letGo) });
    const found = b?.findings ?? [], signal = found.flatMap((f) => f.signals ?? []).find((s) => four(s.asked) && four(s.on_file));
    const was = letGo ? Codes.safeParse(parseJson(letGo.payload_json)).data : null;
    const code = was?.codes?.length || was?.findings?.length ? gravest(was.codes ?? was.findings ?? []) : letGo?.event === "ap.duplicate_cleared" || letGo?.event === "ap.clone_released" ? "possible_duplicate" : signal ? "bank_details_changed" : gravest([...stopCodesOf(seen), ...holdingFindings(seen).map((f) => f.code)]);
    const twin = known.get(found.map((f) => f.of ?? f.twin_of).find((x) => x && x !== i.row.id && known.has(x)) ?? "");
    const said = PAID.has(how) ? approval : null;
    const cents = /^[A-Z]{3}$/.test(i.row.currency) ? amountCents(i.row.total) : null;
    return {
      id: i.row.id, supplier: i.row.vendor, invoice_no: i.row.invoice_no, currency: i.row.currency, cents, received_at: i.row.received_at, due_date: b?.due_date ?? null, issue_date: b?.issue_date?.slice(0, 10) ?? null,
      paid_at: PAID.has(how) ? at?.paid_at ?? null : null, how, code, account: signal ? { asked: four(signal.asked)!, on_file: four(signal.on_file)! } : null,
      copy_of: twin ? { invoice_no: twin.row.invoice_no, paid_at: twin.status === "paid" ? bodies.get(twin.row.id)?.paid_at ?? null : null } : null,
      let_go_at: letGo?.ts ?? null, let_go_by: letGo ? By.safeParse(parseJson(letGo.payload_json)).data?.by ?? null : null, turned_down: i.status === "rejected", copy: done ? { id: done.row.id, invoice_no: done.row.invoice_no } : null, proposal: p, asked_at: of("proposal.created", p)?.ts ?? null,
      decided: said ? { by: said.method === "policy" ? "code" : "person", name: said.by, method: said.method, at: said.at, limit: said.method === "policy" && limitRow ? Limit.safeParse(parseJson(limitRow.payload_json)).data?.limit ?? null : null } : null,
      terms_sha256: said?.terms_sha256 ?? null,
    };
  }).sort((a, b) => (a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : a.id < b.id ? -1 : 1));

  const window = await sql.first<{ started_at: string; ends_at: string }>("SELECT started_at, ends_at FROM pilot_window WHERE tenant_id = ?", [db.tenantId]).catch(() => null);
  const iso = now.toISOString(), starts = [window?.started_at, rows[0]?.received_at].filter((x) => x !== undefined).sort();
  const fraud = basis === "yours" || all.length ? await fraudFigures(sql, db.tenantId, all, null) : null;
  return {
    company: (await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [db.tenantId]))?.name ?? "", as_of: iso,
    period: { from: starts[0] ?? iso, to: window && window.ends_at < iso ? window.ends_at : iso }, pilot_ends: window?.ends_at ?? null,
    basis, practice: basis === "yours" ? all.length - own.length - [...copies.keys()].filter((id) => byId.get(id)?.group === "yours").length : 0, partial, told: await readTold(db), rows, all: sumOf(rows),
    by: Object.fromEntries(HOWS.map((h) => [h, sumOf(rows.filter((r) => r.how === h))])) as Record<How, Sum>,
    for_nothing: rows.filter((r) => r.how === "cleared" || (r.let_go_at !== null && !r.turned_down && r.how !== "stopped")),
    corrected: new Set(audit.filter((a) => a.event === "ap.corrected" && a.subject && known.has(a.subject)).map((a) => a.subject)).size,
    late: rows.filter((r) => r.paid_at && r.due_date && r.paid_at.slice(0, 10) > r.due_date.slice(0, 10)).length,
    planted: fraud?.sent ? { sent: fraud.sent, missed: fraud.cases.filter((x) => x.outcome === "passed" || x.outcome === "paid").map((x) => x.scenario), paid: fraud.paid } : null,
  };
}

// ---- The moments ------------------------------------------------------------------------------------------------------

export type Moment = { kind: "stopped" | "signed" | "for_nothing"; row: KeepRow } | { kind: "busy"; day: string; rows: KeepRow[] };
const largest = (rows: readonly KeepRow[]): KeepRow | undefined => [...rows].sort((a, b) => (b.cents ?? -1) - (a.cents ?? -1))[0];
const ms = (a: string | null, b: string | null) => (a && b ? Date.parse(b) - Date.parse(a) : 0);
/** The longest hold for nothing, first. */
export const heldLongest = (f: KeepFacts): KeepRow[] => [...f.for_nothing].sort((a, b) => ms(b.received_at, b.let_go_at) - ms(a.received_at, a.let_go_at));

/** At most three, in the order they happened: only what the rows hold, so a quiet month has fewer. */
export function momentsOf(f: KeepFacts): Moment[] {
  const out: Moment[] = [], stops = f.rows.filter((r) => r.how === "stopped"), first = stops.find((r) => r.account) ?? largest(stops);
  if (first) out.push({ kind: "stopped", row: first });
  const signed = largest(f.rows.filter((r) => PAID.has(r.how) && r.decided?.by === "person"));
  if (signed) out.push({ kind: "signed", row: signed });
  // Hidden text is meant for a machine that reads, so it is told before a double bill, however small.
  const others = stops.filter((r) => r !== first && r.code !== first?.code), second = others.find((r) => r.code === "hidden_text") ?? largest(others);
  if (second) out.push({ kind: "stopped", row: second });
  const many = f.for_nothing.length * 4 >= f.all.n, days = new Map<string, KeepRow[]>();
  const wrong = heldLongest(f)[0];
  if (wrong && many && wrong !== signed) out.splice(2, 0, { kind: "for_nothing", row: wrong });
  for (const r of f.rows) if (r.how === "alone" && r.paid_at) days.set(r.paid_at.slice(0, 10), [...(days.get(r.paid_at.slice(0, 10)) ?? []), r]);
  const busy = [...days].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
  if (busy && busy[1].length >= 3) out.push({ kind: "busy", day: busy[0], rows: busy[1] });
  const at = (m: Moment) => (m.kind === "busy" ? m.day : m.row.received_at);
  return out.slice(0, 3).sort((a, b) => (at(a) < at(b) ? -1 : 1));
}

// ---- One bill in the books --------------------------------------------------------------------------------------------

export interface BookLine { account: string; currency: string; debit: number; credit: number; vat_code: string | null }
export interface Booked { row: KeepRow; entries: { id: number; date: string; hash: string; lines: BookLine[] }[] }

export interface Books { entries: number; example: Booked | null; /** Not paid and in no entry, and how many of those a person turned down: what an accountant has to ask for. Null when the ledger is longer than one read. */ unbooked: (Sum & { down: number }) | null; /** Paid, with both entries in the ledger: what an import has to come to. Null as above. */ settled: Sum | null; /** In the ledger and not paid yet: what is still owed. Null as above. */ unpaid: Sum | null }

/**
 * How many entries the ledger holds; the largest paid invoice that is booked twice in it (the bill, then its payment),
 * one with more than two lines before one without; and what is not in it yet.
 */
export async function bookedExample(db: TenantDb, f: KeepFacts): Promise<Books> {
  const entries = await db.count("ledger_entries"), booked = await bookingsOf(db), of = (r: KeepRow) => booked[r.copy?.id ?? r.id] ?? [];
  const open = f.rows.filter((r) => !PAID.has(r.how) && !of(r).length), unbooked = entries > PAGE ? null : { ...sumOf(open), down: open.filter((r) => r.turned_down).length };
  const unpaid = entries > PAGE ? null : sumOf(f.rows.filter((r) => !PAID.has(r.how) && of(r).length));
  const settled = entries > PAGE ? null : sumOf(f.rows.filter((r) => PAID.has(r.how) && of(r).length >= 2));
  const twice = f.rows.filter((r) => PAID.has(r.how) && r.cents !== null && of(r).length >= 2).sort((a, b) => b.cents! - a.cents!).slice(0, 20);
  if (!twice.length) return { entries, example: null, unbooked, settled, unpaid };
  const all = await db.select<{ entry_id: number; account: string; currency: string; debit_cents: number; credit_cents: number; vat_code: string | null }>("ledger_lines", { entry_id: { in: twice.flatMap((r) => of(r).slice(0, 2)) } }, { order: ["entry_id", "line_no"] });
  const row = twice.find((r) => all.filter((l) => l.entry_id === of(r)[0]).length > 2) ?? twice[0]!, ids = of(row).slice(0, 2);
  const heads = await db.select<{ entry_id: number; posting_date: string; entry_hash: string }>("ledger_entries", { entry_id: { in: ids } }, { order: ["entry_id"] });
  return { entries, unbooked, settled, unpaid, example: { row, entries: heads.map((e) => ({ id: e.entry_id, date: e.posting_date, hash: e.entry_hash, lines: all.filter((l) => l.entry_id === e.entry_id).map((l) => ({ account: l.account, currency: l.currency, debit: l.debit_cents, credit: l.credit_cents, vat_code: l.vat_code || null })) })) } };
}
