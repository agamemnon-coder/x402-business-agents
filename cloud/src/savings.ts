// The time Purser saves a company in its pilot (23 Dec 2026, the owner: "it needs to save them time"): what the company
// says invoices cost it today (two questions), beside what happened to every invoice Purser finished. Read by the
// Welcome page, Home and the savings PDF (./savingsPdf.ts), so one figure means the same everywhere.
//
//   told      the company's own answer: invoices and hours, a week or a month. Never guessed: without it nothing is said.
//   alone     paid with nobody touching it (the audit log's proposal.within_limit): all of the company's minutes saved
//   signed    paid after a person signed: SIGN_MINUTES of theirs are taken off
//   held      held for a person by Purser's checks, or turned down: no time saved is claimed, whatever happened next
//   open      not finished: left out
//
// These are the practice invoices only (24 Dec 2026). What the company's own invoices cost it now is not measured yet: a
// pilot pays test accounts, so a real one is still paid by hand. They are counted apart (own), and never as time saved.
//
// Reads go through the tenant-scoped data layer (./tenant.ts; invariant 4). A supplier's name and number are data.
import { z } from "zod";
import { amountCents, collectedBySupplier, heldByChecks, loadInvoices, newSupplierOnly, realAccountOnly, stoppedAsFraud, type Invoice } from "./pilotFigures.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export interface SavedRow { date: string; supplier: string; invoice_no: string; amount: string; currency: string; how: "alone" | "signed" | "held"; saved_minutes: number; ref: string | null }
/** One of the company's own invoices and what Purser found; real_account: nothing wrong, but a pilot pays test accounts only; new_supplier: read and checked, its supplier not known yet; collected: its supplier collects it itself. */
export interface OwnRow { date: string; supplier: string; invoice_no: string; amount: string; currency: string; found: "paid" | "stopped" | "collected" | "real_account" | "new_supplier" | "held" | "rejected" | "open" }
export interface Savings {
  told: { invoices_per_month: number; minutes_per_month: number; minutes_per_invoice: number };
  sign_minutes: number;
  /** The practice invoices. */
  seen: { alone: number; signed: number; held: number; open: number; total: number };
  saved_minutes: number;
  /** Of the minutes the finished invoices would have taken by hand; null when nothing is finished. */
  share: number | null;
  /** The company's month, if every invoice went as these did; null under MIN_FINISHED finished ones. */
  month: { before_minutes: number; after_minutes: number; saved_minutes: number } | null;
  stopped: { n: number; cents: Record<string, number> };
  ai: { reads: number; tokens: number } | null;
  /** Every finished practice invoice, oldest first. */
  rows: SavedRow[];
  /** The company's own invoices, counted apart; clean: only its real bank account kept Purser from paying it; unknown: read and checked, its supplier not on file yet; collected: its supplier collects it itself. */
  own: { total: number; clean: number; unknown: number; collected: number; stopped: number; held: number; paid: number; open: number; stopped_cents: Record<string, number> };
  own_rows: OwnRow[];
  period: { from: string; to: string } | null;
}

/** A look at the amount and the payee, and Face ID: what a signed payment still costs a person. */
export const SIGN_MINUTES = 1;
/** Fewer finished practice invoices than this say too little to project a month from (24 Dec 2026): the pages and the PDF then say only what was counted. */
export const MIN_FINISHED = 5;
const WEEKS_A_MONTH = 52 / 12;

const count = (max: number) => z.number().positive().max(max);
/** The two questions. At most a full working month of ten people, so a typing mistake is caught here. */
export const TimeTold = z.object({ invoices: z.number().int().min(1).max(20_000), invoices_per: z.enum(["week", "month"]), hours: count(1_600), hours_per: z.enum(["week", "month"]) }).strict();
export type TimeTold = z.infer<typeof TimeTold>;

export function toldOf(t: TimeTold): Savings["told"] {
  const invoices = t.invoices * (t.invoices_per === "week" ? WEEKS_A_MONTH : 1), minutes = t.hours * 60 * (t.hours_per === "week" ? WEEKS_A_MONTH : 1);
  return { invoices_per_month: Math.round(invoices), minutes_per_month: Math.round(minutes), minutes_per_invoice: Math.round((minutes / invoices) * 10) / 10 };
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

/** How one invoice ended; null: not finished yet. `alone`: the proposals code approved within a limit. */
function ended(i: Invoice, alone: ReadonlySet<string>): SavedRow["how"] | null {
  if (heldByChecks(i) || i.status === "rejected") return "held";
  return i.status === "paid" ? (i.body?.proposal_id && alone.has(i.body.proposal_id) ? "alone" : "signed") : null;
}

/** What Purser found on one of the company's own invoices. */
function foundOf(i: Invoice): OwnRow["found"] {
  if (i.status === "paid") return "paid";
  if (stoppedAsFraud(i)) return "stopped";
  return i.status === "rejected" ? "rejected" : collectedBySupplier(i) ? "collected" : realAccountOnly(i) ? "real_account" : newSupplierOnly(i) ? "new_supplier" : heldByChecks(i) ? "held" : "open";
}
const OWN_COUNT = { paid: "paid", stopped: "stopped", collected: "collected", real_account: "clean", new_supplier: "unknown", held: "held", rejected: "held", open: "open" } as const;

function addCents(to: Record<string, number>, i: Invoice): void {
  const c = amountCents(i.row.total);
  if (c !== null && /^[A-Z]{3}$/.test(i.row.currency)) to[i.row.currency] = (to[i.row.currency] ?? 0) + c;
}

/** The figures over these invoices: pure. */
export function savingsOf(told: Savings["told"], invoices: readonly Invoice[], alone: ReadonlySet<string>, ai: Savings["ai"]): Savings {
  const oldest = [...invoices].sort((a, b) => (a.row.received_at < b.row.received_at ? -1 : a.row.received_at > b.row.received_at ? 1 : a.row.id < b.row.id ? -1 : 1));
  const practice = oldest.filter((i) => i.group === "practice"), mine = oldest.filter((i) => i.group === "yours");
  const each = told.minutes_per_invoice, seen = { alone: 0, signed: 0, held: 0, open: 0, total: practice.length }, stopped: Savings["stopped"] = { n: 0, cents: {} }, rows: SavedRow[] = [];
  const saves = { alone: each, signed: Math.max(0, Math.round((each - SIGN_MINUTES) * 10) / 10), held: 0 };
  for (const i of practice) {
    const how = ended(i, alone);
    if (!how) { seen.open++; continue; }
    seen[how]++;
    if (stoppedAsFraud(i)) { stopped.n++; addCents(stopped.cents, i); }
    rows.push({ ...lineOf(i), how, saved_minutes: saves[how], ref: i.status === "paid" ? i.body?.proposal_id ?? null : null });
  }
  const own: Savings["own"] = { total: mine.length, clean: 0, unknown: 0, collected: 0, stopped: 0, held: 0, paid: 0, open: 0, stopped_cents: {} };
  const own_rows = mine.map((i): OwnRow => { const found = foundOf(i); own[OWN_COUNT[found]]++; if (found === "stopped") addCents(own.stopped_cents, i); return { ...lineOf(i), found }; });
  const done = seen.alone + seen.signed + seen.held, saved = Math.round((seen.alone * saves.alone + seen.signed * saves.signed) * 10) / 10, share = done && each > 0 ? saved / (done * each) : null;
  const before = told.minutes_per_month, monthly = share === null ? 0 : Math.floor(before * share), dates = [...rows, ...own_rows].map((r) => r.date).sort();
  return {
    told, sign_minutes: SIGN_MINUTES, seen, saved_minutes: saved, share, month: share === null || done < MIN_FINISHED ? null : { before_minutes: before, after_minutes: before - monthly, saved_minutes: monthly }, stopped, ai, rows, own, own_rows,
    period: dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null,
  };
}
const lineOf = (i: Invoice) => ({ date: i.row.received_at.slice(0, 10), supplier: i.row.vendor, invoice_no: i.row.invoice_no, amount: i.row.total, currency: i.row.currency });

/** The proposals code approved within a limit: paid with nobody touching them. */
async function aloneIds(db: TenantDb): Promise<Set<string>> {
  return new Set((await db.select<{ subject: string | null }>("audit_rows", { event: "proposal.within_limit" }, { order: ["seq"], desc: true, limit: 1000 })).map((r) => r.subject ?? ""));
}
/** The minutes saved on the practice invoices already read, by the company's own answer; null when nothing is finished. */
export async function practiceMinutes(db: TenantDb, told: TimeTold, invoices: readonly Invoice[]): Promise<number | null> {
  const s = savingsOf(toldOf(told), invoices, await aloneIds(db), null);
  return s.share === null ? null : Math.floor(s.saved_minutes);
}

const NOT_TOLD: Savings["told"] = { invoices_per_month: 0, minutes_per_month: 0, minutes_per_invoice: 0 };
/** The same figures for the closing page (./pilotNext.ts), also when the company never said what invoices cost it: then only the counts mean something. */
export async function closingSavings(db: TenantDb, sql: Sql): Promise<{ told: boolean; s: Savings }> {
  const told = await readTold(db), { invoices } = await loadInvoices(db, sql);
  return { told: !!told, s: savingsOf(told ? toldOf(told) : NOT_TOLD, invoices, await aloneIds(db), null) };
}

/** The company's savings, or null while it has not said what invoices cost it today. */
export async function savings(db: TenantDb, sql: Sql): Promise<Savings | null> {
  const told = await readTold(db);
  if (!told) return null;
  const { invoices } = await loadInvoices(db, sql), use = await claudeUse(db), alone = await aloneIds(db);
  return savingsOf(toldOf(told), invoices, alone, use.calls ? { reads: use.read.calls, tokens: use.tokens } : null);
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
}
const USE_EVENTS = ["claude.read", "claude.fallback", "agent.run"] as const;

export async function claudeUse(db: TenantDb): Promise<ClaudeUse> {
  const out: ClaudeUse = { calls: 0, tokens: 0, input: 0, output: 0, cost_usd_micros: 0, read: { calls: 0, tokens: 0 }, decide: { calls: 0, tokens: 0 }, last_at: null, recent: [] };
  for (const r of await db.select<{ ts: string; event: string; payload_json: string }>("audit_rows", { event: { in: [...USE_EVENTS] } }, { order: ["seq"], desc: true, limit: 1000 })) {
    let j: unknown; try { j = JSON.parse(r.payload_json); } catch { continue; }
    const p = UseRow.safeParse(j), u = p.success ? p.data.usage ?? p.data.tokens : undefined;
    if (!p.success || !u) continue;
    const input = u.input + u.cache_read + u.cache_write, tokens = input + u.output, what = r.event === "agent.run" ? "decide" : "read";
    // A run with no answered call (no key, a cap): Claude did nothing.
    if (!tokens) continue;
    const calls = what === "decide" ? Math.max(1, p.data.claude_calls?.length ?? 1) : 1;
    out.calls += calls; out.tokens += tokens; out.input += input; out.output += u.output; out.cost_usd_micros += p.data.cost_usd_micros;
    out[what].calls += calls; out[what].tokens += tokens;
    out.last_at ??= r.ts;
    if (out.recent.length < 12) out.recent.push({ at: r.ts, what, tokens, ms: p.data.latency_ms });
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
