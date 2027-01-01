// A question to a supplier about a stopped invoice (31 Dec 2026; docs/cloud.md): a person sends the mail from their own address
// and says here that they asked. Purser sends nothing and keeps no text of the mail, only a row of supplier_questions: for
// which findings, who, when, and the day to ask again.
//   GET  /v1/questions                the open ones
//   GET  /v1/invoices/{id}/question   one invoice's: whether there is a mail to send, what was asked, what may be the answer
//   POST /v1/invoices/{id}/question   a signed-in person says "I asked it", closes the question, or says that a later invoice is another bill
// Nothing here releases, rejects, corrects, proposes, approves or pays, and no check reads a row: the engine is only read.
// The rules, the mail and the matching are ../../src/ap/supplierQuestion.ts; the page is ./consoleQuestion.ts. A question
// ends by itself once its invoice is not held any more: said at once here, and written by the nightly run (closeEnded). That the
// corrected invoice may come after that, or came before the question, is ./sameBill.ts, which reads these rows too.
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi, InvoiceView } from "./engine/api.js";
import { answersTo, ASKABLE, askable, askAgainOn, draftOf, everyOther, fits, gapCents, goesOn, othersOf, overBecause, pointable, realDate, replacedBy, type AskView, type Lang, type Mail, type Same } from "../../src/ap/supplierQuestion.js";
import { businessDay } from "../../src/lib/businessDay.js";
import { fromCents } from "../../src/lib/money.js";
import { correctionViews } from "./a2aCorrections.js";
import { randomToken } from "./crypto.js";
import { namedFor, notSame, sameSupplier, withKin, type QuestionRow as Row } from "./sameBill.js";
import type { Sql } from "./store.js";
import { paidTwice, unsure } from "./stands.js";
import { TenantDb, WriteConflict } from "./tenant.js";

const Question = z.object({ act: z.enum(["asked", "close", "not_same", "no_other"]), other: z.string().min(1).max(64).optional(), lang: z.enum(["nl", "en"]).optional(), ask_again_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "is a day like 2026-12-31").optional() }).strict().refine((b) => (b.act === "not_same") === (b.other !== undefined), { message: "other goes with act not_same, and only with that", path: ["other"] });
export const QUESTION_BODIES: Record<string, z.ZodType> = { "POST /v1/invoices/{id}/question": Question };

/** What a route here is handed. The engine is three reads and no more: another call does not compile. */
export interface QuestionCtx { db: TenantDb | null; now: Date; params: string[]; caller: Caller | null; env: { sql: Sql; engine?: (tenantId: string) => Pick<EngineApi, "invoice" | "invoices" | "peers"> } }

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
const LISTED = 100, OPEN_MAX = 5000, DAYS_MAX = 60, NOT_SAME_MAX = 200;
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
interface Seen { v: AskView; rows: Row[]; all: AskView[] | null; same: Same }
const NO_ONE: Same = () => false;
/** One invoice, its questions, and the invoices of its supplier that may be the corrected one, where a question of it is open or `others` asks for them; null where the engine does not have it. */
async function see(c: QuestionCtx, others = false): Promise<Seen | null> {
  const engine = engineOf(c), db = c.db!, id = c.params[0]!, one = await engine?.invoice(id);
  if (!engine || !one) return null;
  const rows = await rowsOf(db, id), all = others || rows.some((r) => !r.closed_at) || (await db.count("a2a_corrections", { ended_at: null })) ? await withCorrections(db, await withKin(db, [id], engine)) : null;
  return { v: all?.find((x) => x.id === id) ?? one, rows, all, same: all && rows.length ? await sameSupplier() : NO_ONE };
}

/**
 * Whose turn an invoice is whose supplier was asked, while that question is open. The one place that says it: the invoice's own
 * page, who said what (./whoSaid.ts), the payment day (./payday.ts), the lists and Home all read this. The supplier's only while
 * there is something to wait for; a person's once an answer came in (`compare`), its day came (`again`, and after the second time
 * `call`), or no mail is right any more (`look`): it can put nothing right, or another later invoice of this supplier goes on to be
 * paid or was paid, which may be the corrected one under another number, and nobody said yet that it is another bill.
 */
export interface Turn { since: string; turn: "supplier" | "person"; next: "wait" | "compare" | "again" | "call" | "look" }
const wentOn = (v: AskView, rows: readonly Row[], all: readonly AskView[], same: Same): boolean => { const no = notSame(rows); return everyOther(v, all, same).some((x) => goesOn(x) && !no.has(x.id)); };
function turnOf(v: AskView, rows: readonly Row[], all: readonly AskView[], today: string, same: Same): Turn & { answer: string[] } {
  const last = rows.at(-1)!, answer = answersTo(v, all).slice(0, 10).map((x) => x.id), over = today >= last.ask_again_on, can = askable(v).ok;
  const next = answer.length ? "compare" : wentOn(v, rows, all, same) ? "look" : over && last.n === 2 ? "call" : !can ? "look" : over ? "again" : "wait";
  return { since: last.asked_at, turn: next === "wait" ? "supplier" : "person", next, answer };
}
interface Open extends Turn { v: AskView; row: Row; answer: string[] }
/** `ids`: only these invoices. `engine`: as it has them now, and not from the company's own copy. */
interface Asking { ids?: readonly string[]; engine?: Pick<EngineApi, "invoices" | "peers"> }
/** Every invoice of which a question is open, by its id. */
async function openTurns(db: TenantDb, now: Date, o: Asking = {}): Promise<Map<string, Open>> {
  const out = new Map<string, Open>(); if (o.ids?.length === 0) return out;
  const of = o.ids && new Set(o.ids), rows = (o.ids?.length === 1 ? (await rowsOf(db, o.ids[0]!)).filter((r) => !r.closed_at) : await openRows(db)).filter((r) => !of || of.has(r.invoice_id));
  if (!rows.length) return out;
  const all = await withCorrections(db, await withKin(db, [...new Set(rows.map((r) => r.invoice_id))], o.engine)), today = businessDay(now), by = new Map(all.map((v) => [v.id, v])), same = await sameSupplier();
  const each = new Map<string, Row[]>(); for (const r of rows) each.set(r.invoice_id, [...(each.get(r.invoice_id) ?? []), r]);
  for (const [id, mine] of each) { const v = by.get(id); if (v && !overBecause(v.status)) out.set(id, { v, row: mine.at(-1)!, ...turnOf(v, mine, all, today, same) }); }
  return out;
}
export const askedTurns = async (db: TenantDb, now: Date, o: Asking = {}): Promise<Map<string, Turn>> =>
  new Map([...await openTurns(db, now, o)].map(([id, { since, turn, next }]) => [id, { since, turn, next }]));
/** The invoices of a list with `asked` beside those of which a question is open. Only questions about invoices in the list are looked at, and a list never fails for it: without the answer it says nothing of a question. */
export async function withAsked<T>(db: TenantDb, items: readonly T[], now: Date): Promise<(T & { asked?: Turn })[]> {
  const ids = (items as readonly { id: string; status?: unknown }[]).filter((i) => !overBecause(String(i.status))).map((i) => i.id), at = await askedTurns(db, now, { ids }).catch(() => new Map<string, Turn>());
  return items.map((i): T & { asked?: Turn } => { const a = at.get((i as { id: string }).id); return a ? { ...i, asked: a } : i as T & { asked?: Turn }; });
}

/** Of these invoices as the engine has them, those of which a payment may be out and nobody knows, also one that was closed as paid another way (./stands.ts). */
async function outOf(db: TenantDb, views: readonly AskView[]): Promise<Set<string>> {
  const bills = views.filter((x) => x.status !== "paid").map((x) => ({ id: x.id, status: x.status, proposal_id: (x as unknown as InvoiceView).proposal?.id ?? null }));
  return new Set([...await unsure(db, bills), ...await paidTwice(db, bills)]);
}
/** An amount as it may stand in a sentence before a passkey: a plain amount in a currency of three letters, else nothing. */
const plainSum = (v: AskView, l: Lang): string => (/^\d{1,12}\.\d{2}$/.test(v.total) && /^[A-Z]{3}$/.test(v.currency) ? `${v.currency} ${l === "nl" ? v.total.replace(".", ",") : v.total}, ` : "");
/**
 * What an owner is told before they carry on with a stopped invoice: this supplier's other invoices that may be the corrected one, as it may be
 * the same bill twice. Whenever its supplier was asked, and also one a person called another bill. Null: there is none.
 */
export async function sentSince(db: TenantDb, engine: Pick<EngineApi, "invoices" | "peers">, v: InvoiceView): Promise<{ en: string; nl: string } | null> {
  if (!(await rowsOf(db, v.id)).length && !v.findings.some((f) => ASKABLE.has(f.code))) return null;
  const all = await withKin(db, [v.id], engine), me = all.find((x) => x.id === v.id) ?? v, some = [...othersOf(me, all, await sameSupplier()), ...answersTo(v, all)]; if (!some.length) return null;
  const out = await outOf(db, some);
  const list = (l: Lang) => some.slice(0, 3).map((x) => `${x.id} (${plainSum(x, l)}${STATES[l][out.has(x.id) ? x.status === "paid_elsewhere" ? "twice" : "maybe" : x.status] ?? STATES[l].other})`).join(", ") + (some.length > 3 ? (l === "nl" ? ` en nog ${some.length - 3}` : ` and ${some.length - 3} more`) : "");
  return { en: `There is another invoice of this supplier: ${list("en")}. If it is for the same thing, do not carry on with this one: it would be paid twice.`,
    nl: `Er is nog een factuur van deze leverancier: ${list("nl")}. Is die voor hetzelfde, ga dan niet door met deze: dan wordt het twee keer betaald.` };
}
const STATES: Record<Lang, Record<string, string>> = {
  en: { ready: "ready to pay", waiting_cfo: "waits for a signature or is on its way", bank_file: "in a file for your bank", paid: "paid", paid_elsewhere: "paid another way", twice: "paid another way, and a payment by Purser may be out as well: look at your bank", maybe: "may have been paid already: look at your bank first", other: "stopped" },
  nl: { ready: "klaar om te betalen", waiting_cfo: "wacht op een handtekening of is onderweg", bank_file: "in een bestand voor je bank", paid: "betaald", paid_elsewhere: "op een andere manier betaald", twice: "op een andere manier betaald, en er kan ook een betaling van Purser weg zijn: kijk bij je bank", maybe: "kan al betaald zijn: kijk eerst bij je bank", other: "tegengehouden" },
};

/** Why "I asked it" is refused now; null: it may be said. */
function refusal(s: Seen, today: string): "not_askable" | "already_asked" | "after_second" | "not_open" | "other_invoice" | null {
  const last = s.rows.at(-1);
  if (last?.closed_at) return "not_open";
  // "We do not have it yet" may be untrue: a person looks at that one first.
  if (last && s.all && wentOn(s.v, s.rows, s.all, s.same)) return "other_invoice";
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
  const no = notSame(rows), others = live ? othersOf(v, all ?? [], s.same) : [], answers = live ? answersTo(v, all ?? []).slice(0, 10) : [], out = await outOf(c.db!, [...others, ...answers]);
  // Without its parts (the subtotal and the tax, as the engine read them) no amount is said to fit.
  const side = (x: AskView) => ({ id: x.id, invoice_no: x.invoice_no, currency: x.currency, total: x.total, received_at: x.received_at ?? null, status: x.status, unsure: out.has(x.id), other_bill: no.has(x.id), points: (pointable(x) ? codes : []).map((code) => ({ code, fits: fits(code, x, v) })) });
  return {
    on: true as const, draft: why ? null : { nl: mail("nl"), en: mail("en") }, why_not: why === "not_askable" && !ask.ok ? ask.why : why, turn: live ? turnOf(v, rows, all ?? [], today, s.same).turn : null, gap: gap === null ? null : fromCents(gap),
    asked: rows.map((r) => ({ n: r.n, lang: r.lang, codes: codesOf(r), asked_at: r.asked_at, asked_by_name: name(r.asked_by), ask_again_on: r.ask_again_on, due: today >= r.ask_again_on,
      closed_at: r.closed_at, closed_why: r.closed_why ?? ended, answer_invoice_id: r.answer_invoice_id ?? (ended && all ? replacedBy(v.id, all) : null) })),
    candidates: answers.map(side), others: others.map(side),
  };
}

/** The open questions whose invoice is still held, those that are due first. Due: the day came, and there is a second mail to send or, after that, a call to make. */
async function openOnes(c: QuestionCtx) {
  const engine = engineOf(c); if (!engine || !(await c.db!.count("supplier_questions", { closed_at: null }))) return [];
  const items = [...(await openTurns(c.db!, c.now, { engine })).values()].sort((a, b) => a.row.ask_again_on.localeCompare(b.row.ask_again_on) || a.v.id.localeCompare(b.v.id)).slice(0, LISTED);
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
    if (why) n += await db.change(db.update("supplier_questions", { invoice_id: id, closed_at: null }, { closed_at: now.toISOString(), closed_why: why, answer_invoice_id: replacedBy(id, invoices) ?? (why === "not_paid" ? (await namedFor(db, [id])).get(id)?.by ?? null : null) }));
  }
  return n;
}

const SAID = {
  not_askable: "there is nothing on this invoice that only its supplier can put right; nothing was recorded", already_asked: "this supplier was asked already and the day to ask again has not come; nothing was recorded",
  other_invoice: "there is another invoice of this supplier, which goes on to be paid or was paid: look at that one first; nothing was recorded",
  changed: "somebody answered this at the same moment; nothing was recorded, press it once more",
  not_other: "that is no other invoice of this supplier that may be the corrected one; nothing was recorded",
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
    { method: "GET", path: "/v1/invoices/{id}/question", need: "read", summary: "What to ask the supplier of a stopped invoice, written by code: { on (false: this company has no engine), draft ({ nl, en }, each { subject, body }; null: there is none), why_not (a code), turn (supplier or person: who has to do something about an open question; null: none is open), gap (how much more the total says than its parts, or null), asked: each time a person said they asked, candidates: [{ id, invoice_no, currency, total, received_at, status, unsure, other_bill, points: [{ code, fits (true, false, or null: it could not be checked) }] }] (later invoices that may be the answer), others (this supplier's other invoices that may be the corrected one, in every state but refused: those that came in later, and those that were here already whose own date is not earlier; the same way with status, unsure: it may have been paid already, and other_bill: a person said that it is not the corrected one; never told as an answer) }. There is a draft only when the supplier alone can put it right; it never holds an account number, an address or a link. Purser sends nothing.",
      run: async (c) => ((await known(c)) ? kit.json(200, await answer(c)) : unknown()) },
    { method: "POST", path: "/v1/invoices/{id}/question", need: "ap", summary: "A signed-in person says that they asked the supplier, closes the question, says that an invoice of this supplier (other, its id) is another bill and not the corrected one, or that no other one is coming (no_other: nothing that comes in later is asked about), both also once the question is over (a key is refused, 403): { act: asked, close, not_same or no_other, other, lang, ask_again_on: a day 1 to 60 days ahead }. 409 with a code: not_askable, already_asked, other_invoice (another later invoice of this supplier goes on to be paid or was paid, and nobody said that it is another bill), after_second, not_open, not_other, changed. It records what a person did: it writes to nobody and changes no invoice, check or payment.",
      run: async (c) => {
        const by = person(c.caller!), b = await kit.body(c, Question, 500), db = c.db!, at = c.now.toISOString(), id = c.params[0]!, today = businessDay(c.now);
        if (!(await known(c))) return unknown();
        const s = await see(c, b.act === "not_same");
        // Not the corrected one: nobody is asked about it again, and the wait for the supplier goes on. It stays named where somebody signs.
        if (b.act === "not_same") {
          if (!s?.rows[0]) return no("not_open");
          const is = s.all!.find((x) => x.id === b.other); if (!is || !everyOther(s.v, s.all!, s.same).includes(is) && !answersTo(s.v, s.all!).includes(is)) return no("not_other");
          // Two answers at the same moment: the write holds only over the row as it was read, and one that came second is added to the first.
          for (let n = 0; ; n++) {
            const first = (await rowsOf(db, id))[0]!, had = notSame([first]); if (had.has(is.id)) break;
            try {
              await db.apply([db.callerGuard(c.caller!, at), db.sameAnswersGuard(id, first.n, first.not_same, at), db.update("supplier_questions", { invoice_id: id, n: first.n }, { not_same: JSON.stringify([...had, is.id].slice(-NOT_SAME_MAX)) }),
                db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind: "question.not_same", actor: by, detail_json: JSON.stringify({ invoice: id, other: is.id }) })]);
              break;
            } catch (e) { if (!(e instanceof WriteConflict) || n >= 4) throw e; }
          }
          return kit.json(200, await answer(c));
        }
        // No other one is coming: the asking ends, and an open question with it. No hold and no check reads this; the wrong one stays named where it can be paid or was.
        if (b.act === "no_other") {
          const first = s?.rows[0]; if (!s || !first) return no("not_open");
          const ended = overBecause(s.v.status);
          if (!first.no_other_at) try {
            await db.apply([db.callerGuard(c.caller!, at), db.sameAnswersGuard(id, first.n, first.not_same, at, true), db.update("supplier_questions", { invoice_id: id, n: first.n }, { no_other_at: at }),
              db.update("supplier_questions", { invoice_id: id, closed_at: null }, { closed_at: at, closed_by: by, closed_why: ended ?? "by_person", answer_invoice_id: ended ? (await namedFor(db, [id])).get(id)?.by ?? null : null }),
              db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind: "question.no_other", actor: by, detail_json: JSON.stringify({ invoice: id }) })]);
          } catch (e) {
            // Two people at the same moment: the first one's answer stands. Another answer came in between: it is asked once more.
            if (!(e instanceof WriteConflict)) throw e;
            if (!(await rowsOf(db, id))[0]!.no_other_at) return kit.json(409, { error: SAID.changed, code: "changed" });
          }
          return kit.json(200, await answer(c));
        }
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
