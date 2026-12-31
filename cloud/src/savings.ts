// The time Purser saves a company in its pilot (23 Dec 2026, the owner: "it needs to save them time"): what the company
// says invoices cost it today (two questions), beside what happened to every invoice Purser finished. Read by the
// Welcome page, Home and the savings PDF (./savingsPdf.ts), so one figure means the same everywhere.
//
//   told      the company's own answer: invoices and hours, a week or a month. Never guessed: without it nothing is said.
//   alone     paid with nobody touching it (the audit log's proposal.within_limit): all of the company's minutes saved
//   signed    paid after a person signed: SIGN_MINUTES of theirs are taken off
//   unsaid    paid, and the log does not say who decided: said so, and no time saved is claimed
//   failed    sent, and then the payment failed or came back (./paymentLog.ts): no time saved is claimed
//   held      held for a person by Purser's checks, or turned down by one: no time saved is claimed, whatever happened next
//   checked   it passed every check and names a real account, which a pilot does not pay: no time saved is claimed
//   open      not finished: left out
//   aside     taken out by a reset, or replaced by negotiated terms: left out
//   credits   credit notes: no invoices, left out of everything
//
// Reads go through the tenant-scoped data layer (./tenant.ts; invariant 4). A supplier's name and number are data.
import { z } from "zod";
import { localDay } from "./localDay.js";
import { amountCents, billsOf, collectedBySupplier, heldByChecks, loadInvoices, newSupplierOnly, READ_MAX, realAccountOnly, stoppedAsFraud, withoutRule, type Invoice } from "./pilotFigures.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export interface SavedRow { date: string; supplier: string; invoice_no: string; amount: string; currency: string; how: "alone" | "signed" | "unsaid" | "failed" | "held" | "checked"; saved_minutes: number; ref: string | null }
export interface Savings {
  told: { invoices_per_month: number; minutes_per_month: number; minutes_per_invoice: number };
  sign_minutes: number;
  /** `total` is every invoice, so without `credits`. */
  seen: { alone: number; signed: number; unsaid: number; failed: number; held: number; checked: number; open: number; aside: number; credits: number; total: number };
  saved_minutes: number;
  /** Of the minutes the finished invoices would have taken by hand; null when nothing is finished. */
  share: number | null;
  /** The company's month, if every invoice went as these did; null under MIN_FINISHED finished ones of its own. */
  month: { before_minutes: number; after_minutes: number; saved_minutes: number } | null;
  stopped: { n: number; cents: Record<string, number> };
  /** partial: the newest calls only (claudeUse). */
  ai: { reads: number; tokens: number; partial?: boolean } | null;
  /** The finished invoices, oldest first; savings() keeps the newest ROWS_KEPT. */
  rows: SavedRow[];
  period: { from: string; to: string } | null;
  /** Whose invoices these are: its own, or, while it sent none, the practice ones; those say nothing about its month. */
  basis: "yours" | "practice";
  /** Practice invoices left out, beside its own. */ practice: number;
  /** True: the company has more than was read (READ_MAX), so these are the figures of its newest invoices only. */
  partial?: boolean;
}

/** A look at the amount and the payee, and Face ID: what a signed payment still costs a person. */
export const SIGN_MINUTES = 1;
/** Fewer finished invoices than this say too little: no month is projected, on any page or paper, and the closing page gives no verdict (24 Dec 2026). */
export const MIN_FINISHED = 5;
/** The most finished invoices the statement lists one by one; it says how many more there are. */
const ROWS_KEPT = 1000;
const WEEKS_A_MONTH = 52 / 12;

const count = (max: number) => z.number().positive().max(max);
/** The two questions. At most a full working month of ten people, so a typing mistake is caught here. */
export const TimeTold = z.object({ invoices: z.number().int().min(1).max(20_000), invoices_per: z.enum(["week", "month"]), hours: count(1_600), hours_per: z.enum(["week", "month"]) }).strict();
export type TimeTold = z.infer<typeof TimeTold>;

/** Down, never up; a figure that is whole but for the machine's own rounding stays whole. */
const down = (n: number) => Math.floor(n + 1e-6);
export function toldOf(t: TimeTold): Savings["told"] {
  const invoices = t.invoices * (t.invoices_per === "week" ? WEEKS_A_MONTH : 1), minutes = t.hours * 60 * (t.hours_per === "week" ? WEEKS_A_MONTH : 1);
  return { invoices_per_month: Math.round(invoices), minutes_per_month: down(minutes), minutes_per_invoice: down((minutes / invoices) * 10) / 10 };
}

export async function readTold(db: TenantDb): Promise<TimeTold | null> {
  const r = await db.one<{ invoices: number; invoices_per: string; hours: number; hours_per: string }>("time_told", { id: "main" });
  const p = r ? TimeTold.safeParse({ invoices: r.invoices, invoices_per: r.invoices_per, hours: r.hours, hours_per: r.hours_per }) : null;
  return p?.success ? p.data : null;
}
export async function saveTold(sql: Sql, tenantId: string, t: TimeTold, by: string, now: Date): Promise<void> {
  await sql.run(`INSERT INTO time_told (tenant_id, id, invoices, invoices_per, hours, hours_per, told_by, told_at) VALUES (?, 'main', ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, id) DO UPDATE SET invoices = excluded.invoices, invoices_per = excluded.invoices_per, hours = excluded.hours, hours_per = excluded.hours_per, told_by = excluded.told_by, told_at = excluded.told_at`,
  [tenantId, t.invoices, t.invoices_per, t.hours, t.hours_per, by, now.toISOString()]);
}

/** How one invoice ended; "open": not finished yet. */
function ended(i: Invoice): SavedRow["how"] | "open" | "aside" {
  // Sent, and no answer: nobody knows how it ended.
  if (i.unsure) return "open";
  if (i.failed) return "failed";
  // Taken out by Purser itself, unless a fraud or double-bill finding still stands on it.
  if (i.aside && !stoppedAsFraud(i)) return "aside";
  // Only the pilot's own rule stands on it: nothing was found.
  if (realAccountOnly(i)) return "checked";
  if (heldByChecks(i) || i.status === "rejected" || (i.let_go && i.status === "paid")) return "held";
  return i.status === "paid" ? i.decided ?? "unsaid" : "open";
}

/** An invoice paid with test money through its practice copy stands here once, under its own name, with what became of the copy. */
function once(bills: readonly Invoice[]): Invoice[] {
  const ids = new Set(bills.map((i) => i.row.id)), copies = bills.filter((c) => c.copy_of !== null && ids.has(c.copy_of));
  return bills.filter((i) => !copies.includes(i)).map((i) => {
    const made = i.status === "paid" ? [] : copies.filter((c) => c.copy_of === i.row.id), c = made.find((x) => x.status === "paid") ?? made.find((x) => x.status === "waiting_cfo" || x.status === "bank_file") ?? made.find((x) => x.bounced);
    return c ? { ...c, row: i.row, group: i.group, copy_of: null, let_go: i.let_go || c.let_go } : i;
  });
}

/** The figures over these invoices: pure. */
export function savingsOf(told: Savings["told"], all: readonly Invoice[], ai: Savings["ai"]): Savings {
  const each = told.minutes_per_invoice, bills = billsOf(all), apiece = once(bills), own = apiece.filter((i) => i.group === "yours"), basis = own.length ? "yours" as const : "practice" as const, invoices = own.length ? own : apiece, seen: Savings["seen"] = { alone: 0, signed: 0, unsaid: 0, failed: 0, held: 0, checked: 0, open: 0, aside: 0, credits: all.filter((i) => i.credit && (basis === "practice" || i.group === "yours")).length, total: invoices.length }, stopped: Savings["stopped"] = { n: 0, cents: {} }, rows: SavedRow[] = [];
  const saves = { alone: each, signed: Math.max(0, Math.round((each - SIGN_MINUTES) * 10) / 10), unsaid: 0, failed: 0, held: 0, checked: 0 };
  for (const i of [...invoices].sort((a, b) => (a.row.received_at < b.row.received_at ? -1 : a.row.received_at > b.row.received_at ? 1 : a.row.id < b.row.id ? -1 : 1))) {
    const how = ended(i), m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(i.row.total), cur = /^[A-Z]{3}$/.test(i.row.currency) ? i.row.currency : null;
    seen[how]++;
    if (how === "open" || how === "aside") continue;
    if (stoppedAsFraud(i)) { stopped.n++; if (m && cur) stopped.cents[cur] = (stopped.cents[cur] ?? 0) + Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")); }
    rows.push({ date: localDay(i.row.received_at), supplier: i.row.vendor, invoice_no: i.row.invoice_no, amount: i.row.total, currency: i.row.currency, how, saved_minutes: saves[how], ref: i.status === "paid" ? i.body?.proposal_id ?? null : null });
  }
  const done = rows.length, saved = Math.round((seen.alone * saves.alone + seen.signed * saves.signed) * 10) / 10, share = basis === "yours" && done && each > 0 ? saved / (done * each) : null;
  const before = told.minutes_per_month, monthly = share === null ? 0 : Math.floor(before * share);
  return {
    told, sign_minutes: SIGN_MINUTES, seen, saved_minutes: saved, share, month: share === null || done < MIN_FINISHED ? null : { before_minutes: before, after_minutes: before - monthly, saved_minutes: monthly }, stopped, ai, rows,
    period: rows.length ? { from: rows[0]!.date, to: rows.at(-1)!.date } : null, basis, practice: apiece.length - invoices.length,
  };
}

/** The company's savings, or null while it has not said what invoices cost it today. */
export async function savings(db: TenantDb, sql: Sql): Promise<Savings | null> {
  const told = await readTold(db);
  if (!told) return null;
  const { invoices, partial } = await loadInvoices(db, sql, { limit: READ_MAX }), use = await claudeUse(db);
  const s = savingsOf(toldOf(told), invoices, use.calls ? { reads: use.read.calls, tokens: use.tokens, ...(use.partial ? { partial: true } : {}) } : null);
  return { ...s, rows: s.rows.slice(-ROWS_KEPT), partial };
}

// ---- The end of the pilot (./pilotNext.ts) ------------------------------------------------------------------------------

/** The company's own invoices by what Purser found on them. clean: nothing wrong, only its real account kept the pilot from paying it; unknown: read and checked, its supplier not on file yet; collected: its supplier collects it itself. */
export interface OwnFound { total: number; clean: number; unknown: number; collected: number; stopped: number; held: number; paid: number; open: number; stopped_cents: Record<string, number> }
function foundOn(i: Invoice): Exclude<keyof OwnFound, "total" | "stopped_cents"> {
  if (i.status === "paid") return "paid";
  if (i.unsure) return "open";
  if (stoppedAsFraud(i)) return "stopped";
  if (i.failed) return "open";
  return i.status === "rejected" ? "held" : collectedBySupplier(i) ? "collected" : realAccountOnly(i) ? "clean" : newSupplierOnly(withoutRule(i)) ? "unknown" : heldByChecks(i) ? "held" : "open";
}
/** Its own invoices, each once (a practice copy stands under the invoice it copies), without the ones Purser itself took out. */
export function ownFound(all: readonly Invoice[]): OwnFound {
  const out: OwnFound = { total: 0, clean: 0, unknown: 0, collected: 0, stopped: 0, held: 0, paid: 0, open: 0, stopped_cents: {} };
  for (const i of once(billsOf(all))) {
    if (i.group !== "yours" || (i.aside && !stoppedAsFraud(i))) continue;
    const k = foundOn(i), c = k === "stopped" ? amountCents(i.row.total) : null;
    out.total++; out[k]++;
    if (c !== null && /^[A-Z]{3}$/.test(i.row.currency)) out.stopped_cents[i.row.currency] = (out.stopped_cents[i.row.currency] ?? 0) + c;
  }
  return out;
}

const NOT_TOLD: Savings["told"] = { invoices_per_month: 0, minutes_per_month: 0, minutes_per_invoice: 0 };
/** The practice invoices, without a copy of an own invoice: that one speaks for the invoice it copies (once, above), so nothing is counted twice. */
const practiceOf = (all: readonly Invoice[]) => { const own = new Set(all.filter((i) => i.group === "yours").map((i) => i.row.id)); return all.filter((i) => i.group === "practice" && !(i.copy_of !== null && own.has(i.copy_of))); };
/** The minutes saved on the practice invoices, by the company's own answer; null when none of them is finished. */
export function practiceMinutes(told: TimeTold, all: readonly Invoice[]): number | null {
  const s = savingsOf(toldOf(told), practiceOf(all), null);
  return s.rows.length ? Math.floor(s.saved_minutes) : null;
}
/** The minutes saved on its own invoices in the test itself, as the statement counts them and never a month; null while Purser paid none of them. */
export function ownMinutes(told: TimeTold, all: readonly Invoice[]): number | null {
  const s = savingsOf(toldOf(told), all, null);
  return s.basis === "yours" && s.seen.alone + s.seen.signed > 0 ? Math.floor(s.saved_minutes) : null;
}
/** What the closing page shows: the statement's own figures, its own invoices by what was found, and the practice ones apart. */
export async function closingSavings(db: TenantDb, sql: Sql): Promise<{ told: boolean; s: Savings; own: OwnFound; practice: Savings["seen"] & { stopped: number; finished: number } }> {
  const told = await readTold(db), { invoices } = await loadInvoices(db, sql, { limit: READ_MAX }), t = told ? toldOf(told) : NOT_TOLD, p = savingsOf(t, practiceOf(invoices), null);
  return { told: !!told, s: savingsOf(t, invoices, null), own: ownFound(invoices), practice: { ...p.seen, stopped: p.stopped.n, finished: p.rows.length } };
}

// ---- Claude at work ---------------------------------------------------------------------------------------------------
//
// What Claude did for this company, from its own audit log: each answered call's token usage as Anthropic returned it.
// "Reading" is the invoice reader's calls; "deciding" is the agents' runs (their own calls, never the reader's again).

const n = z.number().int().min(0).max(1e9).catch(0);
const Tokens = z.object({ input: n, output: n, cache_read: n, cache_write: n });
const UseRow = z.object({ usage: Tokens.optional().catch(undefined), tokens: Tokens.optional().catch(undefined), cost_usd_micros: n, latency_ms: n, claude_calls: z.array(z.unknown()).max(1000).optional().catch(undefined) });
interface Work { calls: number; tokens: number }
export interface ClaudeUse {
  calls: number; tokens: number; input: number; output: number; cost_usd_micros: number;
  read: Work; decide: Work;
  last_at: string | null;
  /** The newest calls, newest first: when, what for, tokens and how long; never what was read. */
  recent: { at: string; what: "read" | "decide"; tokens: number; ms: number }[];
  /** True: the log holds more than was read (READ_MAX), so this counts the newest calls only. */
  partial: boolean;
}
/** own_ai.read: a model on the person's own computer (scripts/local/ai/reader.ts), which no log of the live product has. */
export const USE_EVENTS = ["claude.read", "claude.fallback", "agent.run", "own_ai.read"] as const;
/** What one row of the log says Claude used; null when no call was answered (no key, a cap). Pure. */
export function callsOf(r: { event: string; payload_json: string }): { what: "read" | "decide"; calls: number; tokens: number; input: number; output: number; cost_usd_micros: number; ms: number } | null {
  let j: unknown; try { j = JSON.parse(r.payload_json); } catch { return null; }
  const p = UseRow.safeParse(j), u = p.success ? p.data.usage ?? p.data.tokens : undefined;
  if (!p.success || !u) return null;
  const input = u.input + u.cache_read + u.cache_write, tokens = input + u.output, what = r.event === "agent.run" ? "decide" : "read";
  if (!tokens) return null;
  return { what, calls: what === "decide" ? Math.max(1, p.data.claude_calls?.length ?? 1) : 1, tokens, input, output: u.output, cost_usd_micros: p.data.cost_usd_micros, ms: p.data.latency_ms };
}

export async function claudeUse(db: TenantDb): Promise<ClaudeUse> {
  const out: ClaudeUse = { calls: 0, tokens: 0, input: 0, output: 0, cost_usd_micros: 0, read: { calls: 0, tokens: 0 }, decide: { calls: 0, tokens: 0 }, last_at: null, recent: [], partial: false };
  const log = await db.upTo<{ ts: string; event: string; payload_json: string }>("audit_rows", { event: { in: [...USE_EVENTS] } }, { order: ["seq"], desc: true, max: READ_MAX });
  out.partial = log.cut;
  for (const r of log.rows) {
    const u = callsOf(r);
    if (!u) continue;
    const { what, calls, input, tokens } = u;
    out.calls += calls; out.tokens += tokens; out.input += input; out.output += u.output; out.cost_usd_micros += u.cost_usd_micros;
    out[what].calls += calls; out[what].tokens += tokens;
    out.last_at ??= r.ts;
    if (out.recent.length < 12) out.recent.push({ at: r.ts, what, tokens, ms: u.ms });
  }
  return out;
}

/** The saving in whole units, rounded down, never up: "20 hours", "2 h 20 min", "40 minutes". */
export function savedHeadline(minutes: number, lang: "en" | "nl"): { figure: string; unit: string } {
  const m = Math.max(0, Math.floor(minutes)), h = Math.floor(m / 60), nl = lang === "nl";
  if (h >= 10) return { figure: String(h), unit: nl ? "uur" : "hours" };
  if (h >= 1) return { figure: m % 60 ? `${h} ${nl ? "uur" : "h"} ${m % 60} min` : String(h), unit: m % 60 ? "" : nl ? "uur" : h === 1 ? "hour" : "hours" };
  return { figure: String(m), unit: nl ? (m === 1 ? "minuut" : "minuten") : m === 1 ? "minute" : "minutes" };
}
