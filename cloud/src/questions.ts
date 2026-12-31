// A question to a supplier about a stopped invoice (31 Dec 2026; docs/cloud.md): a person sends the mail from their own address
// and says here that they asked. Purser sends nothing and keeps no text of the mail, only a row of supplier_questions: for
// which findings, who, when, and the day to ask again.
//   GET  /v1/questions                the open ones
//   GET  /v1/invoices/{id}/question   one invoice's: whether there is a mail to send, what was asked, what may be the answer
//   POST /v1/invoices/{id}/question   a signed-in person says "I asked it", or closes the question
// Nothing here releases, rejects, corrects, proposes, approves or pays, and no check reads a row: the engine is only read.
// The rules, the mail and the matching are ../../src/ap/supplierQuestion.ts; the page is ./consoleQuestion.ts. A question
// ends by itself once its invoice is not held any more: said at once here, and written by the nightly run (closeEnded).
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { answersTo, ASKABLE, askable, askAgainOn, draftOf, fits, gapCents, goesOn, othersOf, overBecause, pointable, realDate, replacedBy, type AskView, type ClosedWhy, type Lang, type Mail } from "../../src/ap/supplierQuestion.js";
import { businessDay } from "../../src/lib/businessDay.js";
import { fromCents } from "../../src/lib/money.js";
import { correctionViews } from "./a2aCorrections.js";
import { maybePaid } from "./billState.js";
import { ofMany } from "./flow.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

const Question = z.object({ act: z.enum(["asked", "close"]), lang: z.enum(["nl", "en"]).optional(), ask_again_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "is a day like 2026-12-31").optional() }).strict();
export const QUESTION_BODIES: Record<string, z.ZodType> = { "POST /v1/invoices/{id}/question": Question };

/** What a route here is handed. The engine is two reads and no more: another call does not compile. */
export interface QuestionCtx { db: TenantDb | null; now: Date; params: string[]; caller: Caller | null; env: { sql: Sql; engine?: (tenantId: string) => Pick<EngineApi, "invoice" | "invoices"> } }

/** The signed-in person who asked; a key, an agent and a sign-in that only reads are refused. */
function person(c: Caller): string {
  if (c.kind !== "session" || !c.user || c.via) throw new AuthError(403, "only a signed-in person says that a supplier was asked; a key or an agent cannot");
  return c.user;
}

/** Whether the caller's own company has this invoice: in its books here, or in its engine only, before the next sync. */
async function known(c: QuestionCtx): Promise<boolean> {
  const id = c.params[0]!;
  return !!(await c.db!.one("invoices", { id })) || !!(await c.env.engine?.(c.caller!.tenantId).invoice(id));
}

/** The most the list gives, and the most open rows one company is read for (two an invoice). */
const LISTED = 100, OPEN_MAX = 5000, DAYS_MAX = 60;
interface Row { invoice_id: string; n: 1 | 2; codes: string; lang: Lang; asked_by: string; asked_at: string; ask_again_on: string; closed_at: string | null; closed_by: string | null; closed_why: ClosedWhy | null; answer_invoice_id: string | null }
const codesOf = (r: Row): string[] => { try { const p = z.array(z.string()).safeParse(JSON.parse(r.codes)); return p.success ? p.data : []; } catch { return []; } };
const engineOf = (c: QuestionCtx) => c.env.engine?.(c.caller!.tenantId) ?? null;
const rowsOf = (db: TenantDb, id: string) => db.select<Row>("supplier_questions", { invoice_id: id }, { order: ["n"] });
const openRows = async (db: TenantDb) => (await db.upTo<Row>("supplier_questions", { closed_at: null }, { order: ["invoice_id", "n"], max: OPEN_MAX })).rows;
/** Whose name stands beside a question; null for a person who is no longer here. */
async function namesOf(db: TenantDb, ids: readonly string[]): Promise<(id: string) => string | null> {
  const names = new Map<string, string | null>();
  for (const id of new Set(ids)) { const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id }); names.set(id, p && !p.erased_at ? p.display_name : null); }
  return (id) => names.get(id) ?? null;
}

/** The engine's view with the supplier's own open correction beside it (./a2aCorrections.ts), which is decided on its own card. The list is read only where there is one. */
async function withCorrections(db: TenantDb, items: readonly AskView[]): Promise<AskView[]> {
  if (!(await db.count("a2a_corrections", { ended_at: null }))) return [...items];
  const open = await correctionViews(db, items as readonly InvoiceView[], { reason: false });
  return items.map((v) => (open.has(v.id) ? { ...v, correction: true } : v));
}
interface Seen { v: AskView; rows: Row[]; all: AskView[] | null }
/** One invoice, its questions, and the company's other invoices where a question of it is open; null where the engine does not have it. */
async function see(c: QuestionCtx): Promise<Seen | null> {
  const engine = engineOf(c), db = c.db!, id = c.params[0]!, one = await engine?.invoice(id);
  if (!engine || !one) return null;
  const rows = await rowsOf(db, id), all = rows.some((r) => !r.closed_at) || (await db.count("a2a_corrections", { ended_at: null })) ? await withCorrections(db, await engine.invoices()) : null;
  return { v: all?.find((x) => x.id === id) ?? one, rows, all };
}

/**
 * Whose turn an invoice is whose supplier was asked, while that question is open. The one place that says it: the invoice's own
 * page, who said what (./whoSaid.ts), the payment day (./payday.ts), the lists and Home all read this. The supplier's only while
 * there is something to wait for; a person's once an answer came in (`compare`), its day came (`again`, and after the second time
 * `call`), or no mail is right any more (`look`): it can put nothing right, or another later invoice of this supplier goes on to be
 * paid or was paid, which may be the corrected one under another number.
 */
export interface Turn { since: string; turn: "supplier" | "person"; next: "wait" | "compare" | "again" | "call" | "look" }
const wentOn = (v: AskView, first: Row, all: readonly AskView[]): boolean => { const x = othersOf(v, first.asked_at, all)[0]; return !!x && goesOn(x); };
function turnOf(v: AskView, first: Row, last: Row, all: readonly AskView[], today: string): Turn & { answer: string[] } {
  const answer = answersTo(v.id, first.asked_at, all).slice(0, 10).map((x) => x.id), over = today >= last.ask_again_on, can = askable(v).ok;
  const next = answer.length ? "compare" : wentOn(v, first, all) ? "look" : over && last.n === 2 ? "call" : !can ? "look" : over ? "again" : "wait";
  return { since: last.asked_at, turn: next === "wait" ? "supplier" : "person", next, answer };
}
interface Open extends Turn { v: AskView; row: Row; answer: string[] }
/** `ids`: only these invoices. `all`: the company's invoices as its engine has them, where the caller read those already. */
interface Asking { ids?: readonly string[]; all?: readonly InvoiceView[] }
interface CopyRow { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; received_at: string; doc_sha256: string | null; body_json: string }
interface CopyFinding { code: string; level: string; detail?: string; of?: string; twin_of?: string; replaced_by?: string; other_supplier?: true }
/** An invoice of the company's own copy of the record, as the rules read the engine's view of it (../../src/engine/host.ts): the lists, Home and every last line are read from that copy, so whose turn it is comes from the very same rows, and no engine is asked for it. */
function copyView(r: CopyRow): AskView {
  let b: Record<string, unknown> = {}; try { b = JSON.parse(r.body_json) as Record<string, unknown> ?? {}; } catch { /* nothing is known of its checks: below */ }
  const found = Array.isArray(b["findings"]) ? (b["findings"] as CopyFinding[]).filter((f) => !!f && typeof f.code === "string") : [{ code: "unreadable", level: "review" } as CopyFinding], text = (x: unknown) => (typeof x === "string" ? x : "");
  const findings = found.map((f) => ({ level: text(f.level), code: f.code, message: text(f.detail), ...(f.twin_of ? { twin_of: f.twin_of } : {}), ...(f.replaced_by ? { replaced_by: f.replaced_by } : {}), ...(f.of ? { earlier: { id: f.of } } : {}) }));
  // doc_sha256: what a correction by the supplier's own agent is known by (./a2aCorrections.ts).
  return { ...{ doc_sha256: r.doc_sha256 }, id: r.id, status: r.status, vendor: r.vendor, invoice_no: r.invoice_no, currency: r.currency, total: r.total, due_date: r.due_date, received_at: r.received_at, read_by: text(b["read_by"]), findings,
    hold: { reasons: found.filter((f) => f.level !== "warn" && f.level !== "info").map((f) => ({ code: f.code, detail: text(f.detail), of: f.of ?? f.twin_of ?? null })), next: null },
    ...(b["doc_kind"] === "credit_note" || b["credit_note"] ? { credit_note: true } : {}), ...(found.some((f) => f.other_supplier) ? { same_invoice: { others: [] } } : {}) };
}
/** The invoices with an open question, and all that came in since the first of those questions: what `turnOf` looks at. */
async function ofCopy(db: TenantDb, rows: readonly Row[]): Promise<AskView[]> {
  const since = rows.reduce((m, r) => (r.asked_at < m ? r.asked_at : m), rows[0]!.asked_at), ids = [...new Set(rows.map((r) => r.invoice_id))], out = new Map<string, AskView>();
  for (const r of await db.select<CopyRow>("invoices", { received_at: { op: ">", v: since } })) out.set(r.id, copyView(r));
  for (const r of await ofMany(ids.filter((id) => !out.has(id)), (id) => db.select<CopyRow>("invoices", { id }))) out.set(r.id, copyView(r));
  return [...out.values()];
}
/** Every invoice of which a question is open, by its id. */
async function openTurns(db: TenantDb, now: Date, o: Asking = {}): Promise<Map<string, Open>> {
  const out = new Map<string, Open>(); if (o.ids?.length === 0) return out;
  const of = o.ids && new Set(o.ids), rows = (o.ids?.length === 1 ? (await rowsOf(db, o.ids[0]!)).filter((r) => !r.closed_at) : await openRows(db)).filter((r) => !of || of.has(r.invoice_id));
  if (!rows.length) return out;
  const all = await withCorrections(db, o.all ?? await ofCopy(db, rows)), today = businessDay(now), by = new Map(all.map((v) => [v.id, v]));
  const last = new Map(rows.map((r) => [r.invoice_id, r])), first = new Map([...rows].reverse().map((r) => [r.invoice_id, r]));
  for (const [id, row] of last) { const v = by.get(id); if (v && !overBecause(v.status)) out.set(id, { v, row, ...turnOf(v, first.get(id)!, row, all, today) }); }
  return out;
}
export const askedTurns = async (db: TenantDb, now: Date, o: Asking = {}): Promise<Map<string, Turn>> =>
  new Map([...await openTurns(db, now, o)].map(([id, { since, turn, next }]) => [id, { since, turn, next }]));
/** The invoices of a list with `asked` beside those of which a question is open. Only questions about invoices in the list are looked at, and a list never fails for it: without the answer it says nothing of a question. */
export async function withAsked<T>(db: TenantDb, items: readonly T[], now: Date): Promise<(T & { asked?: Turn })[]> {
  const ids = (items as readonly { id: string; status?: unknown }[]).filter((i) => !overBecause(String(i.status))).map((i) => i.id), at = await askedTurns(db, now, { ids }).catch(() => new Map<string, Turn>());
  return items.map((i): T & { asked?: Turn } => { const a = at.get((i as { id: string }).id); return a ? { ...i, asked: a } : i as T & { asked?: Turn }; });
}

/** What an owner is told before they carry on with a stopped invoice: this supplier's later invoices, as it may be the same bill twice. Empty: there is none. */
export async function sentSince(db: TenantDb, engine: Pick<EngineApi, "invoices">, v: InvoiceView): Promise<{ en: string; nl: string } | null> {
  const first = (await rowsOf(db, v.id))[0], since = first?.asked_at ?? v.received_at; if (!since || !first && !v.findings.some((f) => ASKABLE.has(f.code))) return null;
  const all = await engine.invoices(), some = [...othersOf(v, since, all), ...answersTo(v.id, since, all)]; if (!some.length) return null;
  const out = await maybePaid(db, some.map((x) => ({ id: x.id, status: x.status, proposal_id: (x as InvoiceView).proposal?.id ?? null })));
  const list = (l: Lang) => some.slice(0, 3).map((x) => `${x.id} (${x.currency} ${x.total}, ${STATES[l][x.status === "ready" && out.has(x.id) ? "maybe" : x.status] ?? STATES[l].other})`).join(", ") + (some.length > 3 ? (l === "nl" ? ` en nog ${some.length - 3}` : ` and ${some.length - 3} more`) : "");
  return { en: `This supplier sent another invoice since: ${list("en")}. If it is for the same thing, do not carry on with this one: it would be paid twice.`,
    nl: `Deze leverancier stuurde daarna nog een factuur: ${list("nl")}. Is die voor hetzelfde, ga dan niet door met deze: dan wordt het twee keer betaald.` };
}
const STATES: Record<Lang, Record<string, string>> = {
  en: { ready: "ready to pay", waiting_cfo: "waits for a signature or is on its way", bank_file: "in a file for your bank", paid: "paid", paid_elsewhere: "paid another way", maybe: "may have been paid already: look at your bank first", other: "stopped" },
  nl: { ready: "klaar om te betalen", waiting_cfo: "wacht op een handtekening of is onderweg", bank_file: "in een bestand voor je bank", paid: "betaald", paid_elsewhere: "op een andere manier betaald", maybe: "kan al betaald zijn: kijk eerst bij je bank", other: "tegengehouden" },
};

/** Why "I asked it" is refused now; null: it may be said. */
function refusal(s: Seen, today: string): "not_askable" | "already_asked" | "after_second" | "not_open" | "other_invoice" | null {
  const last = s.rows.at(-1);
  if (last?.closed_at) return "not_open";
  // "We do not have it yet" may be untrue: a person looks at that one first.
  if (last && s.all && wentOn(s.v, s.rows[0]!, s.all)) return "other_invoice";
  if (last?.n === 2) return "after_second";
  if (last && today < last.ask_again_on) return "already_asked";
  return askable(s.v).ok ? null : "not_askable";
}

const NONE = { on: false as const, draft: null, why_not: null, turn: null, gap: null, asked: [], candidates: [], others: [] };
async function answer(c: QuestionCtx, had?: Seen) {
  const s = had ?? await see(c);
  if (!s) return NONE;
  const today = businessDay(c.now), { v, rows, all } = s, first = rows[0], ask = askable(v), why = refusal(s, today), ended = overBecause(v.status), name = await namesOf(c.db!, rows.map((r) => r.asked_by));
  const company = why ? "" : (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [c.db!.tenantId]))?.name ?? "";
  const mail = (l: Lang): Mail => draftOf(v, company, l, first ? businessDay(first.asked_at) : null)!;
  const codes = [...new Set(rows.flatMap(codesOf))], live = !!first && !first.closed_at && !ended, gap = gapCents(v);
  const others = live ? othersOf(v, first.asked_at, all ?? []) : [], out = await maybePaid(c.db!, others.filter((x) => x.status !== "paid").map((x) => ({ id: x.id, status: x.status, proposal_id: (x as unknown as InvoiceView).proposal?.id ?? null })));
  // Its parts stand on the one invoice, not in the list: without them no amount is said to fit.
  const side = async (x: AskView) => {
    const reading = codes.some((k) => k !== "missing_fields") ? (await engineOf(c)!.invoice(x.id))?.reading : undefined;
    return { id: x.id, invoice_no: x.invoice_no, currency: x.currency, total: x.total, received_at: x.received_at ?? null, status: x.status, unsure: out.has(x.id), points: (pointable(x) ? codes : []).map((code) => ({ code, fits: fits(code, { ...x, reading }, v) })) };
  };
  return {
    on: true as const, draft: why ? null : { nl: mail("nl"), en: mail("en") }, why_not: why === "not_askable" && !ask.ok ? ask.why : why, turn: live ? turnOf(v, first, rows.at(-1)!, all ?? [], today).turn : null, gap: gap === null ? null : fromCents(gap),
    asked: rows.map((r) => ({ n: r.n, lang: r.lang, codes: codesOf(r), asked_at: r.asked_at, asked_by_name: name(r.asked_by), ask_again_on: r.ask_again_on, due: today >= r.ask_again_on,
      closed_at: r.closed_at, closed_why: r.closed_why ?? ended, answer_invoice_id: r.answer_invoice_id ?? (ended && all ? replacedBy(v.id, all) : null) })),
    candidates: live ? await Promise.all(answersTo(v.id, first.asked_at, all ?? []).slice(0, 10).map(side)) : [], others: await Promise.all(others.map(side)),
  };
}

/** The open questions whose invoice is still held, those that are due first. Due: the day came, and there is a second mail to send or, after that, a call to make. */
async function openOnes(c: QuestionCtx) {
  const engine = engineOf(c); if (!engine || !(await c.db!.count("supplier_questions", { closed_at: null }))) return [];
  const items = [...(await openTurns(c.db!, c.now, { all: await engine.invoices() })).values()].sort((a, b) => a.row.ask_again_on.localeCompare(b.row.ask_again_on) || a.v.id.localeCompare(b.v.id)).slice(0, LISTED);
  const name = await namesOf(c.db!, items.map((i) => i.row.asked_by)), today = businessDay(c.now);
  return items.map(({ row: r, v, answer, turn }) => ({ invoice_id: v.id, vendor: v.vendor, invoice_no: v.invoice_no, n: r.n, asked_at: r.asked_at, asked_by_name: name(r.asked_by), ask_again_on: r.ask_again_on, due: today >= r.ask_again_on && (r.n === 2 || askable(v).ok), turn, answer }));
}

/**
 * Closes the questions whose invoice is not held any more, by nobody: released, paid or not paid, with the invoice a person
 * took in its place where the engine wrote that down. An invoice that is not in the list keeps its question. Called by the
 * nightly run (./edge/autopilot.ts) with the invoices it read; it writes to supplier_questions alone.
 */
export async function closeEnded(sql: Sql, tenantId: string, invoices: readonly InvoiceView[], now: Date): Promise<number> {
  const db = new TenantDb(sql, tenantId), by = new Map(invoices.map((v) => [v.id, v]));
  let n = 0;
  for (const id of new Set((await openRows(db)).map((r) => r.invoice_id))) {
    const v = by.get(id), why = v ? overBecause(v.status) : null;
    if (why) n += await db.change(db.update("supplier_questions", { invoice_id: id, closed_at: null }, { closed_at: now.toISOString(), closed_why: why, answer_invoice_id: replacedBy(id, invoices) }));
  }
  return n;
}

const SAID = {
  not_askable: "there is nothing on this invoice that only its supplier can put right; nothing was recorded", already_asked: "this supplier was asked already and the day to ask again has not come; nothing was recorded",
  other_invoice: "this supplier sent another invoice since, which goes on to be paid or was paid: look at that one first; nothing was recorded",
  after_second: "this supplier was asked twice: call them; nothing was recorded", not_open: "no question about this invoice is open; nothing was recorded",
} as const;

interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface QuestionRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "ap"; run: (c: C) => Promise<Response> }
export function questionRoutes<C extends QuestionCtx>(kit: Kit<C>): QuestionRoute<C>[] {
  const no = (code: keyof typeof SAID) => kit.json(409, { error: SAID[code], code });
  const unknown = () => kit.json(404, { error: "no such invoice in this company", code: "not_found" });
  return [
    { method: "GET", path: "/v1/questions", need: "read", summary: "The questions to suppliers that are still open, at most 100: { items: [{ invoice_id, vendor, invoice_no, n (the first or second time), asked_at, asked_by_name, ask_again_on, due (that day has come, and there is a second mail to send or it was asked twice), turn (supplier: wait for them; person: an answer came in, the day came, another later invoice of theirs goes on or was paid, or a mail can put nothing right any more), answer (ids of invoices that may be the answer) }] }.",
      run: async (c) => kit.json(200, { items: await openOnes(c) }) },
    { method: "GET", path: "/v1/invoices/{id}/question", need: "read", summary: "What to ask the supplier of a stopped invoice, written by code: { on (false: this company has no engine), draft ({ nl, en }, each { subject, body }; null: there is none), why_not (a code), turn (supplier or person: who has to do something about an open question; null: none is open), gap (how much more the total says than its parts, or null), asked: each time a person said they asked, candidates: [{ id, invoice_no, currency, total, received_at, status, unsure, points: [{ code, fits (true, false, or null: it could not be checked) }] }] (later invoices that may be the answer), others (this supplier's other later invoices in every state but refused, the same way with status, and unsure: it may have been paid already; never told as an answer) }. There is a draft only when the supplier alone can put it right; it never holds an account number, an address or a link. Purser sends nothing.",
      run: async (c) => ((await known(c)) ? kit.json(200, await answer(c)) : unknown()) },
    { method: "POST", path: "/v1/invoices/{id}/question", need: "ap", summary: "A signed-in person says that they asked the supplier, or closes the question (a key is refused, 403): { act: asked or close, lang, ask_again_on: a day 1 to 60 days ahead }. 409 with a code: not_askable, already_asked, other_invoice (another later invoice of this supplier goes on to be paid or was paid), after_second, not_open. It records what a person did: it writes to nobody and changes no invoice, check or payment.",
      run: async (c) => {
        const by = person(c.caller!), b = await kit.body(c, Question, 500), db = c.db!, at = c.now.toISOString(), id = c.params[0]!, today = businessDay(c.now);
        if (!(await known(c))) return unknown();
        const s = await see(c);
        if (b.act === "close") {
          if (!s || !s.rows.some((r) => !r.closed_at)) return no("not_open");
          const ended = overBecause(s.v.status);
          await db.apply([db.callerGuard(c.caller!, at), db.update("supplier_questions", { invoice_id: id, closed_at: null }, { closed_at: at, closed_by: by, closed_why: ended ?? "by_person", answer_invoice_id: ended && s.all ? replacedBy(id, s.all) : null })]);
          return kit.json(200, await answer(c));
        }
        const on = b.ask_again_on ?? null;
        if (on && (!realDate(on) || on <= today || Date.parse(on) - Date.parse(today) > DAYS_MAX * 86_400_000)) return kit.json(400, { error: `ask_again_on is a day from 1 to ${DAYS_MAX} days ahead; nothing was recorded`, code: "bad_day" });
        const why = s ? refusal(s, today) : "not_askable", ask = s ? askable(s.v) : null;
        if (why || !s || !ask?.ok) return no(why ?? "not_askable");
        const n = s.rows.length ? 2 : 1;
        try {
          await db.apply([db.callerGuard(c.caller!, at), db.insert("supplier_questions", { invoice_id: id, n, codes: JSON.stringify(ask.codes), lang: b.lang ?? "nl", asked_by: by, asked_at: at, ask_again_on: on ?? askAgainOn(today, s.v.due_date) })]);
        } catch (e) {
          // Pressed twice at once: the table's key lets one of the two in.
          if (e instanceof WriteConflict && (await rowsOf(db, id)).some((r) => r.n === n)) return no(n === 1 ? "already_asked" : "after_second");
          throw e;
        }
        return kit.json(200, await answer(c));
      } },
  ];
}
