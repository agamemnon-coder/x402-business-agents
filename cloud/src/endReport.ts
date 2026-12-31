// What a company sees when it has seen enough (28 Dec 2026, the owner: "a stop button when you have seen enough after five
// invoices, with an end report: what it cost for so many, how long one took from begin to end"). Open to every sandbox
// company on any day, the ones made with a pilot key too; nothing is stopped by it.
//
//   GET  /v1/sandbox/end      the figures of the page (./consoleReport.ts)
//   GET  /v1/sandbox/end.pdf  the same figures on one or two pages (./endReportPdf.ts)
//   seenEnough()              the one note that says so to the platform's owner (POST /v1/feedback, kind enough)
//
// Every figure is counted here from the company's own rows; one that no row holds is null, and the page shows a dash for it:
//
//   how it ended   ./keepsFacts.ts keepRows, the rule of the pilot's other papers. A credit note is no invoice.
//   checked        from coming in until its state was known, by a clock that runs: ap.received's own `ms`, or claude_reads.ms
//                  where that is not there. Never from the times of the rows: ap.received carries the moment it began.
//   to paid        what Purser itself worked on it: that, then the run of its Payer, then from the decision to the payment.
//                  Everything else between its arrival and its payment is `waited`: nobody had pressed or signed yet.
//                  A payment that lay still after the decision (a cancel window, a stop) lay `held`, and is told apart.
//   Claude         the answered calls in the log, as ./savings.ts counts them, tied to an invoice by its document or its id.
//                  US dollars at list price, as each call was counted when it was made. No euro: no rate is on record.
//   time saved     only from the company's own two answers; a month only from its own finished invoices (./savings.ts).
//
// Cents of two currencies are never added. Every read names the company (./tenant.ts) and stops at a fixed number of rows.
import { z } from "zod";
import { PRICES_READ } from "../../src/claude/pricing.js";
import { AuthError, withinRate, type Caller } from "./auth.js";
import { heldReason } from "./consoleToday.js";
import { apart, HOWS, KEEP_EVENTS, keepRows, PAID, sumOf, type How, type KeepRow, type Sum } from "./keepsFacts.js";
import type { LogRow } from "./paymentLog.js";
import { withOwn, type OwnAnswer } from "./ownInvoice.js";
import { companyMode, PilotRefused } from "./pilot.js";
import { HELD_STATUSES, loadInvoices, parseJson, READ_MAX } from "./pilotFigures.js";
import { callsOf, ownMinutes, practiceMinutes, readTold, savingsOf, toldOf, USE_EVENTS, type TimeTold } from "./savings.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** The newest invoices the report reads, and the ones it lists one by one. */
export const END_INVOICES = 1_000, END_ROWS = 200;
/** How many reports one company can have counted a minute, on the page and as a PDF together. */
export const ENDS_PER_MINUTE = 30;
/** A payment that does not begin within this long after its decision lies still: that is no work of Purser's. */
const LIES_STILL_MS = 30_000;

export interface Used { calls: number; input: number; output: number; cost_usd_micros: number }
export interface EndRow {
  id: string; supplier: string; invoice_no: string; currency: string; cents: number | null;
  own: boolean;
  /** How it ended (./keepsFacts.ts), with two of them said as Home says them (./consoleToday.ts homeCount), so the two never give another number: held by a check is "stopped", and one that can be paid now is "ready". */
  how: How | "ready";
  /** Why it was held, as a key of the portal's own words (./consoleToday.ts TODAY_WORDS), and the invoice it is about. */
  why: string | null; of: string;
  received_at: string;
  /** How long Claude read it; null when Purser's own parser did, or the log does not say. */
  read_ms: number | null;
  /** From coming in until it was checked. */ checked_ms: number | null;
  /** When a person signed for it. */ signed_at: string | null;
  paid_at: string | null;
  /** The last part of Purser's work: from the decision until it was paid. */ pay_ms: number | null;
  /** All of Purser's own work on it, once it is paid. */ work_ms: number | null;
  /** How long it waited for a person, and how long it lay still after the decision: never counted as Purser's. */
  waited_ms: number | null; held_ms: number;
  claude: Used;
}
export interface Took { n: number; middle_ms: number; quickest_ms: number }
export interface EndFacts {
  company: string; as_of: string; from: string | null;
  invoices: { total: number; own: number; practice: number; credits: number; /** Only the newest were read. */ partial: boolean };
  ended: { alone: number; signed: number; stopped: number; waiting: number; ready: number; /** Sent, and no answer: it may have been paid. */ unsure: number; other: number };
  by: Record<How | "ready", number>;
  paid: Sum; stopped: Sum;
  time: { checked: Took | null; paid: Took | null; waited: Took | null; /** Invoices without a duration on record. */ unknown: number };
  claude: Used & { /** Invoices Claude worked on. */ invoices: number; /** On average, of those; null when none. */ each_usd_micros: number | null; /** Calls that belong to no invoice in the list. */ rest: Used; models: string[]; prices_read: string; partial: boolean };
  saved: { told: TimeTold | null; by_hand_minutes: number | null; own_minutes: number | null; practice_minutes: number | null; month_minutes: number | null };
  rows: EndRow[]; more: number;
}

const nothing = (): Used => ({ calls: 0, input: 0, output: 0, cost_usd_micros: 0 });
const add = (a: Used, b: Used): void => { a.calls += b.calls; a.input += b.input; a.output += b.output; a.cost_usd_micros += b.cost_usd_micros; };
/** The middle one and the quickest; null when nothing was measured. */
export function tookOf(ms: readonly (number | null)[]): Took | null {
  const xs = ms.filter((x): x is number => x !== null).sort((a, b) => a - b), m = xs.length >> 1;
  return xs.length ? { n: xs.length, middle_ms: Math.round(xs.length % 2 ? xs[m]! : (xs[m - 1]! + xs[m]!) / 2), quickest_ms: xs[0]! } : null;
}
/** A moment, only when the record holds its time and not just its day. */
const instant = (s: string | null | undefined): number | null => { const t = s && /T\d{2}:\d{2}/.test(s) ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };
const between = (a: number | null, b: number | null): number | null => (a !== null && b !== null && b >= a ? b - a : null);

const Ms = z.object({ ms: z.number().int().min(0).max(86_400_000) });
const Findings = z.object({ doc_kind: z.string().max(40).nullish().catch(null), findings: z.array(z.object({ code: z.string().max(40), level: z.string().max(20).optional().catch(undefined), of: z.string().max(80).optional().catch(undefined), signals: z.array(z.object({ code: z.string().max(40) })).max(20).optional().catch(undefined) }).catch({ code: "" })).max(200).catch([]) });
const Model = z.object({ model: z.string().regex(/^[a-z0-9.-]{3,60}$/i) });

/** The document or the invoice a row of Claude's is about (ap.read:<16>, ap.scan:second:<16>, ap.check.<16>, ap.code.AP-1, ap.review:AP-1). */
export function subjectOf(subject: string | null): string | null {
  const s = /^ap\.[a-z]+[.:](.+)$/.exec(subject ?? "")?.[1];
  return s ? /(?:^|:)([0-9a-f]{16})(?=:|$)/.exec(s)?.[1] ?? s : null;
}

/** What the times on record say of one invoice. `payer`: its Payer's runs. Pure. */
export function timesOf(r: Pick<KeepRow, "how" | "received_at" | "asked_at" | "paid_at" | "decided">, checked: number | null, executing: string | null, payer: readonly { ts: string; ms: number }[]): Pick<EndRow, "checked_ms" | "pay_ms" | "work_ms" | "waited_ms" | "held_ms"> {
  const none = { checked_ms: checked, pay_ms: null, work_ms: null, waited_ms: null, held_ms: 0 };
  if (!PAID.has(r.how) || !r.decided) return none;
  const came = instant(r.received_at), asked = instant(r.asked_at), said = instant(r.decided.at), begun = instant(executing), paid = instant(r.paid_at), out = between(said, paid), all = between(came, paid);
  if (out === null || all === null) return none;
  const still = between(said, begun) ?? 0, held = still > LIES_STILL_MS && still <= out ? still : 0;
  // Purser's code decides at once when it is asked; a person takes the time a person takes.
  const code = r.decided.by === "code" ? between(asked, said) : 0;
  if (checked === null || code === null) return { ...none, pay_ms: out - held };
  // A Payer that ran before the checks were done is in their time already.
  const plan = payer.filter((x) => (instant(x.ts) ?? 0) > came! + checked).reduce((n, x) => n + x.ms, 0), work = checked + plan + code + out - held;
  return { checked_ms: checked, pay_ms: out - held, work_ms: work, waited_ms: Math.max(0, all - work - held), held_ms: held };
}

export async function endFacts(db: TenantDb, sql: Sql, now: Date): Promise<EndFacts> {
  const newest = (events: readonly string[]) => db.upTo<LogRow & Record<string, unknown>>("audit_rows", { event: { in: [...events] } }, { order: ["seq"], desc: true, max: READ_MAX });
  const [kept, use, reads, told, tenant] = await Promise.all([newest([...KEEP_EVENTS, "ap.received", "proposal.executing"]), newest(USE_EVENTS),
    db.upTo<{ doc: string; ms: number | null }>("claude_reads", { reader: "claude" }, { order: ["started_at"], desc: true, max: READ_MAX }), readTold(db), sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [db.tenantId])]);
  const log = kept.rows.reverse(), { invoices: all, partial } = await loadInvoices(db, sql, { limit: END_INVOICES, audit: log }), { own, practice } = apart(all), mine = new Set(own.map((i) => i.row.id));
  const says = new Map((await withOwn(db, all.map((i) => ({ ...(parseJson(i.row.body_json) as object | null ?? {}), id: i.row.id, status: i.status, vendor: i.row.vendor })))).map((i) => [i.id, i.own]));
  // An invoice that is held itself stands beside its copy that can still be paid, as on Home: two lines, not one.
  const heldItself = (id: string | null | undefined) => says.get(id ?? "")?.say === "hold";
  practice.push(...all.filter((i) => i.copy_of && i.status === "ready" && heldItself(i.copy_of) && !practice.includes(i)));
  const rows = await keepRows(db, all, [...own, ...practice], log), at = new Map(all.map((i) => [i.row.id, i]));
  const docOf = (id: string): string | null => { const d = (at.get(id)?.row as { doc_sha256?: string } | undefined)?.doc_sha256; return d && /^[0-9a-f]{64}$/.test(d) ? d.slice(0, 16) : null; };

  const took = new Map(reads.rows.flatMap((x) => (typeof x.ms === "number" && x.ms >= 0 ? [[x.doc, x.ms] as const] : []))), measured = new Map<string, number>(), begun = new Map<string, string>();
  for (const a of log) {
    if (a.event === "proposal.executing" && a.subject) begun.set(a.subject, a.ts);
    // The first row of an invoice is its arrival; one read again later came in once.
    if (a.event === "ap.received" && a.subject && !measured.has(a.subject)) { const p = Ms.safeParse(parseJson(a.payload_json)); if (p.success) measured.set(a.subject, p.data.ms); }
  }

  const byKey = new Map<string, { used: Used; read: number | null; payer: { ts: string; ms: number }[] }>(), rest = nothing(), sum = nothing(), models = new Map<string, number>();
  for (const r of rows) for (const id of r.copy ? [r.id, r.copy.id] : [r.id]) for (const k of [id, docOf(id)]) if (k) byKey.set(k, { used: nothing(), read: null, payer: [] });
  for (const a of use.rows) {
    const u = callsOf(a);
    if (!u) continue;
    const of = byKey.get(subjectOf(a.subject) ?? ""), m = Model.safeParse(parseJson(a.payload_json));
    add(sum, u); add(of?.used ?? rest, u);
    if (m.success) models.set(m.data.model, (models.get(m.data.model) ?? 0) + u.calls);
    if (of && a.event === "claude.read" && /^ap\.(?:read|reread|scan):/.test(a.subject ?? "")) of.read = /^ap\.scan:/.test(a.subject!) ? Math.max(of.read ?? 0, u.ms) : (of.read ?? 0) + u.ms;
    if (of && /^ap\.pay\./.test(a.subject ?? "")) of.payer.push({ ts: a.ts, ms: u.ms });
  }

  // What stands still now, by Home's own rule: a practice copy speaks for the invoice it was made of unless that one is held itself, a bill to pay at one's own bank and a new supplier are not stopped.
  const copyOf = new Map(all.filter((i) => i.copy_of && i.status !== "rejected").map((i) => [i.copy_of!, i]));
  const howOf = (r: KeepRow): EndRow["how"] => {
    const i = (heldItself(r.id) ? null : copyOf.get(r.id)) ?? at.get(r.id)!;
    if (!["waiting", "checked", "open"].includes(r.how)) return r.how;
    if (i.status === "ready") return "ready";
    const fresh = i.status === "needs_vendor" && i.findings.every((f) => f.code === "new_supplier" || f.level === "warn" || f.level === "info");
    return HELD_STATUSES.has(i.status) && says.get(i.row.id)?.say !== "pay" && !fresh ? "stopped" : r.how;
  };
  /** A bill of the company's own: its own answer first, as the page's heldOf has it. */
  const ownWhy = (o: OwnAnswer | undefined): string => (o?.say === "check" ? "w_own_check" : o?.say === "hold" ? { not_checked: "w_not_checked", direct_debit: "w_debit" }[o.code ?? ""] ?? "" : "");
  const list = rows.map((r): EndRow => {
    const how = howOf(r);
    const ids = r.copy ? [r.id, r.copy.id] : [r.id], doc = docOf(r.id), claude = nothing(), payer: { ts: string; ms: number }[] = [];
    for (const k of ids.flatMap((id) => [id, docOf(id)])) { const x = k ? byKey.get(k) : undefined; if (x) { add(claude, x.used); payer.push(...x.payer); } }
    const held = ["stopped", "waiting", "refused"].includes(how) ? heldReason({ status: at.get(r.id)!.status, ...Findings.parse(parseJson(at.get(r.id)!.row.body_json) ?? {}) } as Parameters<typeof heldReason>[0]) : null;
    return { id: r.id, supplier: r.supplier, invoice_no: r.invoice_no, currency: r.currency, cents: r.cents, own: mine.has(r.id), how, why: !held || !(r.held || how === "stopped") ? null : (how === "stopped" && ownWhy(says.get(r.id))) || held.key, of: held && r.held ? held.of : "",
      received_at: r.received_at, read_ms: doc ? byKey.get(doc)?.read ?? null : null, signed_at: r.decided?.by === "person" ? r.decided.at : null, paid_at: r.paid_at,
      ...timesOf(r, measured.get(r.id) ?? (doc ? took.get(doc) : undefined) ?? null, (r.proposal && begun.get(r.proposal)) || null, payer), claude };
  });

  const n = Object.fromEntries([...HOWS, "ready" as const].map((h) => [h, list.filter((r) => r.how === h).length])) as Record<How | "ready", number>;
  // One a person let go and Purser's code then paid was not signed for: it stands with the rest, by its own name.
  const signed = rows.filter((r) => r.how === "signed" || (r.how === "cleared" && r.decided?.by === "person")).length, worked = list.filter((r) => r.claude.calls > 0), tied = worked.reduce((c, r) => c + r.claude.cost_usd_micros, 0);
  const s = told ? savingsOf(toldOf(told), all, null) : null;
  return {
    company: tenant?.name ?? "", as_of: now.toISOString(), from: rows[0]?.received_at ?? null,
    invoices: { total: rows.length, own: own.length, practice: practice.length, credits: all.filter((i) => i.credit).length, partial: partial || kept.cut },
    ended: { alone: n.alone, signed, stopped: n.stopped, waiting: n.waiting, ready: n.ready, unsure: n.unsure, other: rows.length - n.alone - signed - n.stopped - n.waiting - n.ready - n.unsure }, by: n,
    paid: sumOf(rows.filter((r) => PAID.has(r.how))), stopped: sumOf(list.filter((r) => r.how === "stopped")),
    time: { checked: tookOf(list.map((r) => r.checked_ms)), paid: tookOf(list.map((r) => r.work_ms)), waited: tookOf(list.filter((r) => r.signed_at !== null).map((r) => r.waited_ms)), unknown: list.filter((r) => r.checked_ms === null).length },
    claude: { ...sum, invoices: worked.length, each_usd_micros: worked.length ? Math.ceil(tied / worked.length) : null, rest, models: [...models].sort((a, b) => b[1] - a[1]).map(([m]) => m), prices_read: PRICES_READ, partial: use.cut },
    saved: { told, by_hand_minutes: told ? toldOf(told).minutes_per_invoice : null, own_minutes: told ? ownMinutes(told, all) : null, practice_minutes: told ? practiceMinutes(told, all) : null, month_minutes: s?.month?.saved_minutes ?? null },
    rows: list.slice(-END_ROWS), more: Math.max(0, list.length - END_ROWS),
  };
}

// ---- "I have seen enough" ---------------------------------------------------------------------------------------------

/** The one note of a company that says so: its id, so that a second press writes nothing. */
export const ENOUGH_ID = "fb_enough", ENOUGH_TEXT = "[enough] seen";
/** Keeps that this company has seen enough; true the first time only. It ends, closes and changes nothing. */
export async function seenEnough(sql: Sql, tenantId: string, by: string, now: Date): Promise<boolean> {
  if (!(await companyMode(sql, tenantId))?.sandbox) throw new PilotRefused(403, "not_sandbox", "this is not a sandbox company: only a sandbox or pilot company says it has seen enough");
  return (await sql.run("INSERT OR IGNORE INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, ?, ?, ?, ?)", [tenantId, ENOUGH_ID, by, ENOUGH_TEXT, now.toISOString()])).changes === 1;
}

// ---- The routes -------------------------------------------------------------------------------------------------------

interface Ctx { env: { sql: Sql }; url: URL; now: Date; caller: Caller | null }
export function endReportRoutes<C extends Ctx>(kit: { json(status: number, body: unknown): Response }): { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }[] {
  const facts = async (c: C): Promise<{ f: EndFacts; pilot: boolean }> => {
    const t = c.caller!.tenantId, mode = await companyMode(c.env.sql, t);
    if (!mode?.sandbox) throw new PilotRefused(403, "not_sandbox", "this is not a sandbox company: the end report is for a sandbox or pilot company only");
    if (!(await withinRate(c.env.sql, `end:${t}`, c.now, { windowSec: 60, max: ENDS_PER_MINUTE }))) throw new AuthError(429, `at most ${ENDS_PER_MINUTE} of these reports a minute for one company; try again in a minute`);
    return { f: await endFacts(new TenantDb(c.env.sql, t), c.env.sql, c.now), pilot: mode.pilot };
  };
  return [
    { method: "GET", path: "/v1/sandbox/end", need: "read", summary: `A sandbox company only: its end report, on any day; nothing is stopped by it. From its own records: { invoices (own and practice, credit notes apart), ended (alone, signed, stopped, waiting, other), paid and stopped (cents per currency, never added together), time (checked: from coming in until its state was known; paid: all of Purser's own work on a paid one; waited: for a person's signature, never counted as Purser's; each the middle one and the quickest), claude (answered calls, tokens in and out, US dollars at Anthropic's list price read on prices_read, per invoice), saved (minutes, only from the company's own two answers; a month only from its own finished invoices), rows (the newest ${END_ROWS}, each with its times, tokens and cost), more, pilot }. A figure no record holds is null. The newest ${END_INVOICES} invoices are read, at most ${ENDS_PER_MINUTE} times a minute.`, run: async (c) => { const { f, pilot } = await facts(c); return kit.json(200, { ...f, pilot }); } },
    { method: "GET", path: "/v1/sandbox/end.pdf", need: "read", summary: "A sandbox company only: its end report as a PDF of one or two pages, with the figures of GET /v1/sandbox/end. ?lang= en or nl, else the company's language.", run: async (c) => {
      const { f } = await facts(c), asked = c.url.searchParams.get("lang"), lang = asked === "en" || asked === "nl" ? asked : (await c.env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.language === "en" ? "en" : "nl";
      const { endReportPdf } = await import("./endReportPdf.js");
      return new Response(new Uint8Array(await endReportPdf(f, lang)), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="purser-end-report-${c.now.toISOString().slice(0, 10)}.pdf"`, "cache-control": "no-store" } });
    } },
  ];
}
