// The pilot's window (18 Dec 2026; the owner: "100 invoices, 30 days; after that the pilot can still be checked but no
// invoices will be sent or work unless you contact me and I approve"). A pilot company's window opens the first time it
// is read (or when the company is made a pilot) and runs 30 days, for 100 of the company's own invoices (upload, mail,
// typed in, written with Claude; the practice invoices Purser generates are not counted).
//
//   at 100 own invoices   no new invoice of the company's own is taken in (403 pilot_ended); everything else runs
//   after the 30 days     nothing new: no invoice taken in, no practice invoice released, no payment filed or sent
//                         (pilotPrecheck before filing; pilotOver before an approval, a release, a retry, the alarm and
//                         every create at either bank), so also not what was signed before the end
//   always                everything stays readable: invoices, payments, the books, the audit trail, the report
//
// Only the platform owner reopens it (POST /v1/admin/tenants/{id}/pilot/window: more days, more invoices), after the
// company asked. Nothing here moves money; every refusal here only stops something.
import type { Sql } from "./store.js";
import { PilotRefused } from "./pilot.js";

export const PILOT_WINDOW = { days: 30, invoices: 100 } as const;
const DAY_MS = 86_400_000;
/** The intake channels that count against the window's invoices: the company's own (generated is Purser's practice). */
export const OWN_CHANNELS = ["mail", "upload", "manual", "ai"] as const;

export const WINDOW_TABLE = `CREATE TABLE IF NOT EXISTS pilot_window (tenant_id TEXT NOT NULL PRIMARY KEY, started_at TEXT NOT NULL, ends_at TEXT NOT NULL,
  invoice_limit INTEGER NOT NULL CHECK (invoice_limit >= 0), extended_at TEXT, extended_by TEXT)`;

export interface PilotWindow {
  started_at: string; ends_at: string; invoice_limit: number; used: number;
  days_left: number; invoices_left: number;
  /** "days": the 30 days are over, nothing new runs; "invoices": the invoices are used, no new own invoice is taken in. */
  ended: "days" | "invoices" | null;
  extended_at: string | null; extended_by: string | null;
}

interface Row { started_at: string; ends_at: string; invoice_limit: number; extended_at: string | null; extended_by: string | null }

async function isPilot(sql: Sql, tenantId: string): Promise<boolean> {
  try {
    return (await sql.first<{ pilot: number }>("SELECT pilot FROM company_modes WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.pilot === 1;
  } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
}

/** The company's own invoices taken in since the window opened (by month: the count's own grain). */
async function ownUsed(sql: Sql, tenantId: string, startedAt: string): Promise<number> {
  try {
    const r = await sql.first<{ n: number | null }>(`SELECT SUM(n) AS n FROM intake_counts WHERE tenant_id = ? AND month >= ? AND channel IN (${OWN_CHANNELS.map(() => "?").join(", ")})`,
      [tenantId, startedAt.slice(0, 7), ...OWN_CHANNELS]);
    return Number(r?.n ?? 0);
  } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return 0;
    throw e;
  }
}

/** Opens the window if it is not open yet (idempotent: the first opening wins). */
export async function openPilotWindow(sql: Sql, tenantId: string, now: Date): Promise<void> {
  await sql.exec(WINDOW_TABLE);
  await sql.run("INSERT OR IGNORE INTO pilot_window (tenant_id, started_at, ends_at, invoice_limit) VALUES (?, ?, ?, ?)",
    [tenantId, now.toISOString(), new Date(now.getTime() + PILOT_WINDOW.days * DAY_MS).toISOString(), PILOT_WINDOW.invoices]);
}

/** A pilot company's window (opened on its first read); null for a company that is not a pilot. */
export async function pilotWindow(sql: Sql, tenantId: string, now: Date, o: { open?: boolean } = {}): Promise<PilotWindow | null> {
  if (!(await isPilot(sql, tenantId))) return null;
  // The platform's list only looks (open: false): looking never starts a company's 30 days.
  if (o.open !== false) await openPilotWindow(sql, tenantId, now);
  else await sql.exec(WINDOW_TABLE);
  const r = await sql.first<Row>("SELECT started_at, ends_at, invoice_limit, extended_at, extended_by FROM pilot_window WHERE tenant_id = ?", [tenantId]);
  if (!r) return null;
  const used = await ownUsed(sql, tenantId, r.started_at);
  const msLeft = Date.parse(r.ends_at) - now.getTime();
  const ended = msLeft <= 0 ? "days" : used >= r.invoice_limit ? "invoices" : null;
  return { started_at: r.started_at, ends_at: r.ends_at, invoice_limit: r.invoice_limit, used, days_left: Math.max(0, Math.ceil(msLeft / DAY_MS)),
    invoices_left: Math.max(0, r.invoice_limit - used), ended, extended_at: r.extended_at, extended_by: r.extended_by };
}

/** Where a pilot company asks to go on: the same places as for a higher quota. */
const ASK = "ask Purser to extend the pilot (the Feedback box on the Pilot programme page, or the e-mail agreed at the intro call)";

export function endedWords(w: PilotWindow, what: "intake" | "pay" | "practice"): string {
  const day = w.ends_at.slice(0, 10);
  const head = w.ended === "days" ? `this pilot ended on ${day} (its ${PILOT_WINDOW.days} days are over)` : `this pilot's ${w.invoice_limit} invoices are used`;
  const did = what === "intake" ? "no invoice was taken in" : what === "pay" ? "no payment was filed or sent" : "no practice invoice was released";
  return `${head}; ${did}. Everything stays readable: the invoices, the payments, the books and the audit trail. To go on, ${ASK}`;
}

/**
 * Why a pilot company pays nothing any more, or null: its last day is over (22 Dec 2026, the rule at the top of this
 * file). Asked before an approval and a release (../src/app.ts guard), before the engine's retry, resume and alarm, and
 * at the rail before every create at either bank, so what was signed before the end stays unpaid unless the platform
 * owner gives the pilot more days. What was already sent is still looked up and booked. Unreadable: nothing is paid.
 */
export async function pilotOver(sql: Sql, tenantId: string, now: Date): Promise<string | null> {
  try {
    const w = await pilotWindow(sql, tenantId, now);
    return w?.ended === "days" ? endedWords(w, "pay") : null;
  } catch { return "whether this pilot still runs could not be read; nothing is paid until it can"; }
}

/**
 * Before something new runs for a pilot company: refused (403 pilot_ended) when the window does not allow it. Intake of
 * the company's own invoices stops at the invoice limit or the end; practice invoices and payments stop at the end. A
 * company that is not a pilot: nothing. Unreadable: refused (fail closed).
 */
export async function requireOpenPilot(sql: Sql, tenantId: string, now: Date, what: "intake" | "pay" | "practice"): Promise<void> {
  const w = await pilotWindow(sql, tenantId, now);
  if (!w || !w.ended) return;
  if (w.ended === "invoices" && what !== "intake") return;
  throw new PilotRefused(403, "pilot_ended", endedWords(w, what));
}

/** The platform owner reopens or extends a pilot: more days from now (or from its end, whichever is later), more invoices. */
export async function extendPilotWindow(sql: Sql, tenantId: string, x: { days: number; invoices: number }, by: string, now: Date): Promise<PilotWindow> {
  await openPilotWindow(sql, tenantId, now);
  const r = (await sql.first<Row>("SELECT ends_at FROM pilot_window WHERE tenant_id = ?", [tenantId]))!;
  const from = Math.max(now.getTime(), Date.parse(r.ends_at));
  await sql.run("UPDATE pilot_window SET ends_at = ?, invoice_limit = invoice_limit + ?, extended_at = ?, extended_by = ? WHERE tenant_id = ?",
    [new Date(from + x.days * DAY_MS).toISOString(), x.invoices, now.toISOString(), by, tenantId]);
  return (await pilotWindow(sql, tenantId, now))!;
}
