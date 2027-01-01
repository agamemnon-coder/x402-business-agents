// The month-end clerk's routes (1 January 2027; docs/month-end.md). The company's own engine makes the list and posts what a person
// pressed (src/engine/monthEnd.ts); this file only says who asks.
//   GET  /v1/month-end                    the list of a month that is over: the one before this, or ?month=
//   POST /v1/month-end/answers            a signed-in person who does the books answers one line: book, leave, or open (taken back)
//   POST /v1/month-end/look               the Controller agent looks at the month, on the company's own budget
//   GET  /v1/month-end/{month}/package    the month for the accountant, one ZIP
//   GET  /v1/night                        what came in last night, and what is ready for the morning (Home's one line)
import { z } from "zod";
import type { MonthEndView } from "../../src/accounting/monthEnd.js";
import { isBill } from "../../src/lib/isBill.js";
import type { Caller } from "./auth.js";
import { booksPerson } from "./bookCodes.js";
import { autopilotRuns } from "./edge/autopilot.js";
import type { EngineApi } from "./engine/api.js";
import { dayStart, localDay } from "./localDay.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "is a month like 2026-12");
const Answer = z.object({ month: Month, id: z.string().min(3).max(200), about: z.string().regex(/^[0-9a-f]{64}$/), answer: z.enum(["book", "leave", "open"]), invoices: z.array(z.string().regex(/^[A-Za-z0-9_.:-]{1,40}$/)).min(1).max(200).optional() }).strict();
const Look = z.object({ month: Month }).strict();
export const MONTH_END_BODIES: Record<string, z.ZodType> = { "POST /v1/month-end/answers": Answer, "POST /v1/month-end/look": Look };

interface MonthEndCtx { db: TenantDb | null; now: Date; caller: Caller | null; url: URL; params: string[]; env: { engine?: (tenantId: string) => EngineApi; sql: Sql } }
interface MonthEndRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "books"; run: (c: C) => Promise<Response> }

/** The month before the one it is in Amsterdam. */
export const lastMonth = (now: Date): string => { const d = localDay(now.toISOString()); return new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7); };

/** Each person's name now; an erased one is said as such. */
async function namesOf(db: TenantDb, v: MonthEndView): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const id of new Set(v.lines.flatMap((l) => (l.answered ? [l.answered.by] : [])))) {
    const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id });
    out[id] = !p ? "a person no longer here" : p.erased_at ? "an erased person" : p.display_name;
  }
  return out;
}
const named = async (db: TenantDb, v: MonthEndView) => { const names = await namesOf(db, v); return { ...v, lines: v.lines.map((l) => ({ ...l, answered: l.answered ? { ...l.answered, by: names[l.answered.by] } : null })) }; };

export interface Night { from: string; read: number; ready: number; worked_out: number; month_end: { month: string; open: number } | null }
/**
 * Last night, in Amsterdam: from six in the evening until eight in the morning. Read: the bills that came in then and were read. Ready: those of
 * them that need nothing but a payment now, or are past that. Worked out: lines of the month's end with a booking ready, from the clerk's first
 * morning until nothing is open; counted by the night's run, and again now, so what a person answered since is not said twice.
 */
export async function lastNight(db: TenantDb, sql: Sql, tenantId: string, engine: EngineApi | null, now: Date): Promise<Night> {
  const today = localDay(now.toISOString()), start = Date.parse(dayStart(today)), from = new Date(start - 6 * 3_600_000).toISOString(), to = new Date(start + 8 * 3_600_000).toISOString();
  const rows = (await db.select<{ status: string; received_at: string; body_json: string }>("invoices", { received_at: { op: ">=", v: from } })).filter((r) => r.received_at < to)
    .map((r) => ({ status: r.status, b: (() => { try { return JSON.parse(r.body_json) as Parameters<typeof isBill>[0]; } catch { return {} as Parameters<typeof isBill>[0]; } })() })).filter((r) => isBill(r.b));
  const run = (await autopilotRuns(sql, tenantId, 3)).find((x) => x.status === "done"), told = run?.digest?.month_end;
  const v = told && told.open > 0 && told.month === lastMonth(now) && engine ? await engine.monthEnd(told.month) : null;
  return { from, read: rows.length, ready: rows.filter((r) => ["ready", "waiting_cfo", "paid"].includes(r.status)).length, worked_out: v && v.open ? v.worked_out : 0, month_end: v && v.open ? { month: v.month, open: v.open } : null };
}

export function monthEndRoutes<C extends MonthEndCtx>(kit: { json(status: number, body: unknown): Response; err(status: number, error: string): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }): MonthEndRoute<C>[] {
  const engine = (c: C): EngineApi | null => c.env.engine?.(c.caller!.tenantId) ?? null, early = { error: "this month is not over yet, so there is no end to look at", code: "not_over" };
  return [
    { method: "GET", path: "/v1/month-end", need: "read", summary: "The month-end clerk's list for a month that is over (?month=2026-12; without it the month before this one): { on (false: no engine), month, ready_from (the third bank day after it), closed, read (false: documents are still read, ask again), lines: [{ id, about, kind, vendor, sums (cents per currency), papers, booking (what a press posts, or null), pick, booked and booked_sums (bills a person booked as owed at the year's end; sums is then the rest), facts (vat_back: again, what came back since with a payment, a credit note or because the bill was turned down; moved: how, month, into, vat), by (code or model), said, state, answered }], open, worked_out, vat (the quarter's overview up to that month's end, a preparation and no return), waiting (bills of suppliers nobody accepted, not in the books), looked }. Code works out every amount. 409 not_over. Reads only.", run: async (c) => {
      const e = engine(c), month = c.url.searchParams.get("month") ?? lastMonth(c.now);
      if (!Month.safeParse(month).success) return kit.json(400, { error: "month is a month like 2026-12", code: "bad_month" });
      if (!e) return kit.json(200, { on: false });
      const v = await e.monthEnd(month);
      return v ? kit.json(200, { on: true, ...await named(c.db!, v) }) : kit.json(409, early);
    } },
    { method: "POST", path: "/v1/month-end/answers", need: "books", summary: "A signed-in person who does the books answers one line of the list (a key is refused, 403): { month, id, about, answer, invoices? }. book: the engine posts what it works out now, once, and keeps it in step with the bill after that; leave: right as it is; open: taken back, and its entry with it, on the entry's own day. about: the line's own hash, so one that changed since is refused (409 changed). invoices: for the bills of suppliers not accepted, at the year's end: all the ones that were delivered, so one that is not named any more is taken back, and leave takes all of them back. 409 not_booked: the books do not take the bill; 409 month_closed: what put a month right stays once that month is closed; nothing was changed. It pays nothing, files no VAT return and closes no month. Answers with the list as it is then.", run: async (c) => {
      const person = booksPerson(c.caller!), b = await kit.body(c, Answer, 20_000), e = engine(c);
      if (!e) return kit.err(404, "this company has no engine");
      const r = await e.monthEndPress({ month: b.month, id: b.id, about: b.about, answer: b.answer, person, ...(b.invoices ? { invoices: b.invoices } : {}) });
      return r.ok ? kit.json(200, { on: true, ...await named(c.db!, r.view) }) : kit.json(r.code === "not_found" ? 404 : r.code === "pick" ? 400 : 409, { error: r.reason, code: r.code });
    } },
    { method: "POST", path: "/v1/month-end/look", need: "books", summary: "Lets the Controller agent look at a month (a signed-in person who does the books; a key is refused, 403): { month }. It reads the ledger and may say why a bill is odd; it sets no amount and posts nothing. On the company's own AI budget, at most USD 0.40 and three minutes, and not again for the same bills. Off or over the budget: code's list stands. Answers with the list.", run: async (c) => {
      booksPerson(c.caller!); const b = await kit.body(c, Look, 200), e = engine(c);
      if (!e) return kit.err(404, "this company has no engine");
      const v = await e.monthEndLook(b.month);
      return v ? kit.json(200, { on: true, ...await named(c.db!, v) }) : kit.json(409, early);
    } },
    { method: "GET", path: "/v1/month-end/{month}/package", need: "read", summary: "The month for the accountant as one ZIP, made from the ledger each time: the month's pack as a PDF (trial balance, profit and loss, balance sheet, the quarter's VAT so far, what is owed and what waits), its journal as CSV and JSON, and the clerk's list with who answered what. ?lang= nl or en. 409 not_over. Reads only.", run: async (c) => {
      const month = c.params[0]!, e = engine(c), lang = c.url.searchParams.get("lang");
      if (!Month.safeParse(month).success || !e) return kit.err(404, "no such month in this company");
      const v = await e.monthEnd(month), f = v && await e.monthEndPackage(month, await namesOf(c.db!, v), lang === "en" || lang === "nl" ? lang : undefined);
      return f ? new Response(new Uint8Array(f.bytes), { status: 200, headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${f.name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } }) : kit.json(409, early);
    } },
    { method: "GET", path: "/v1/night", need: "read", summary: "Home's line in the morning, from the company's own rows: bills that came in between six in the evening and eight in the morning (Amsterdam) and were read, how many of those are ready or past it, and how many lines of the month's end have a booking worked out and wait for a person: { from, read, ready, worked_out, month_end: { month, open } or null }. Reads only.", run: async (c) => kit.json(200, await lastNight(c.db!, c.env.sql, c.caller!.tenantId, engine(c), c.now)) },
  ];
}
