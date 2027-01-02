// The nightly autopilot: the Worker's Cron Trigger (cloud/wrangler.jsonc triggers.crons, the scheduled job in
// cloud/src/worker.ts) runs each company's engine once a day (UTC), on the trigger's first firing that day (a daily or
// an hourly trigger alike), without anyone asking. For every open company that used its engine it follows the
// payments, books, archives and feeds the read model again (the engine's own sync, safe to
// repeat), then writes the day's digest: the invoices by status, the overdue ones (unpaid past their due date), the
// payments waiting for an approval, and whether the audit and ledger hash chains still verify. GET /v1/autopilot shows
// the company its digests.
//
// It also measures what a payment system must get right (P20-032, docs/ops/slo.md 4 to 6), from the company's own ledger:
// a payment whose approval did not sign exactly what was paid, a bill paid twice, a reconciliation with a difference. Each
// is an alarm in the company's security log that night, not a figure somebody may open one day (GET /v1/engine/slo).
//
// It never pays: no approval is made or used here, and the engine pays only with a passkey's signature over a
// proposal's exact terms. Test money only, like the engine itself.
//
// Once per company per day: the day's row is claimed before the run (an INSERT that only a first, failed or stale
// run can take), so a Cron Trigger that fires twice, or two isolates at once, run it once. A run that failed or
// never finished (stale after 30 minutes) is taken again by a later firing that day: with an hourly trigger, the next
// hour; with a daily one, not before the next day (that day then has no digest, and its row says why).
//
// A firing starts no company after 10 minutes (Cloudflare stops a Cron run at 15), and takes the companies whose last
// finished run is oldest first, so with more companies than one firing can take, none is left out for good.
//
// Its tables (cloud/src/edge/schema.ts) are scoped by the caller's company in every read here, as the tenant layer
// does: the route takes the company from the caller only.
import { ENGINE_MS, within } from "../within.js";
import type { EngineApi, EngineStatus, InvoiceView, Settled } from "../engine/api.js";
import { logEvent, redact } from "../log.js";
import { localDay } from "../localDay.js";
import { addBankDays } from "../../../src/lib/bankDays.js";
import { closeEnded } from "../questions.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";
import { edgeSql } from "./schema.js";

/** The month to close on this day, from its third bank day on; null before that. */
export function monthToClose(now: Date): string | null {
  const today = localDay(now.toISOString()), last = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return today >= addBankDays(last, 3) ? last.slice(0, 7) : null;
}

/** An invoice past its due date and not paid (nor rejected). */
export interface OverdueLine { id: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string; days_overdue: number; status: string }

export interface Digest {
  day: string;
  /** Always test money: the engine pays on a stand-in bank. */
  mode: "test_money";
  invoices: {
    total: number;
    by_status: Record<string, number>;
    /** The most overdue first, at most OVERDUE_LISTED; overdue_count counts them all. */
    overdue: OverdueLine[];
    overdue_count: number;
    /** Unpaid, due today or within the next seven days. */
    due_within_7_days: number;
    /** Payments filed and waiting for a person's passkey. */
    awaiting_approval: number;
  };
  /** What the engine's sync did: the ledger's entries now, the archive's new files, whether the read model was fed. */
  sync: { ledger_entries: number; archived: number; fed: boolean; error: string | null };
  /** Both hash chains recomputed tonight. */
  chains: { audit: boolean; ledger: boolean };
  /** The money SLIs measured tonight (checkMoneySlo): all met or not; null when they could not be measured, absent before 26 Dec 2026. */
  money_ok?: boolean | null;
  /** From the third bank day of a month: what the month-end clerk found in the month before, by code (src/accounting/monthEnd.ts). Absent before that day, and when there is nothing. */
  month_end?: { month: string; open: number; worked_out: number };
}

export const OVERDUE_LISTED = 20;
const DAY_MS = 86_400_000;
const CLOSED = new Set(["paid", "rejected", "paid_elsewhere"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The day's digest from what the engine answered. Pure: the tests hold it to its numbers. */
export function digestOf(day: string, invoices: InvoiceView[], settled: Settled, status: EngineStatus): Digest {
  const by_status: Record<string, number> = {};
  const overdue: OverdueLine[] = [];
  let soon = 0, waiting = 0;
  for (const inv of invoices) {
    by_status[inv.status] = (by_status[inv.status] ?? 0) + 1;
    if (inv.proposal?.status === "PENDING_APPROVAL") waiting++;
    if (CLOSED.has(inv.status) || !ISO_DAY.test(inv.due_date)) continue;
    const late = daysBetween(inv.due_date, day);
    if (late > 0) overdue.push({ id: inv.id, vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date, days_overdue: late, status: inv.status });
    else if (late >= -7) soon++;
  }
  overdue.sort((a, b) => b.days_overdue - a.days_overdue || a.id.localeCompare(b.id));
  return {
    day, mode: "test_money",
    invoices: { total: invoices.length, by_status, overdue: overdue.slice(0, OVERDUE_LISTED), overdue_count: overdue.length, due_within_7_days: soon, awaiting_approval: waiting },
    sync: { ledger_entries: settled.ledger_entries, archived: settled.vault_added.length, fed: settled.fed, error: settled.error ? redact(settled.error).slice(0, 500) : null },
    chains: { audit: status.chains.audit, ledger: status.chains.ledger },
  };
}

/** A write to the company's engine: every POST under /v1/engine/. */
export const isEngineWrite = (method: string, route: string): boolean => method === "POST" && route.startsWith("/v1/engine/");

/**
 * A company used its engine (a write to /v1/engine): the autopilot runs for it from tonight. Safe to repeat. A
 * hands-on visitor's company (t_try_) is not: it lives a day and is swept by its own job, and its sync is not allowed.
 */
export async function noteEngineCompany(sql: Sql, tenantId: string, now: Date): Promise<void> {
  if (tenantId.startsWith("t_try_")) return;
  // Never at the cost of the write it follows: a database that does not answer here is logged, and the next write notes it.
  try {
    await edgeSql(sql).run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, ?)", [tenantId, now.toISOString()]);
  } catch (e) {
    logEvent("warn", "autopilot_not_noted", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
  }
}

export interface AutopilotOptions {
  now: Date;
  /** Companies per firing (default 100); those left are first in line the next firing. */
  maxCompanies?: number;
  /** No company is started after this long into the firing (default 10 minutes; Cloudflare stops a Cron run at 15). */
  budgetMs?: number;
  /** One company's run is given up after this long (default 60 s) and marked failed; the next firing takes it again. */
  timeoutMs?: number;
  /** A run still marked running after this long is taken again (default 30 minutes). */
  staleAfterMs?: number;
}

export interface AutopilotReport { day: string; done: string[]; failed: string[]; skipped: number; left: number }

/** The daily job's clean-up, whether the autopilot runs or not: a purged company's rows, and runs older than `keepDays`. */
export async function pruneAutopilot(sql: Sql, now: Date, keepDays = 90): Promise<void> {
  await edgeSql(sql).batch([
    { sql: "DELETE FROM autopilot_runs WHERE tenant_id IN (SELECT id FROM tenants WHERE name = '[purged]')" },
    { sql: "DELETE FROM engine_companies WHERE tenant_id IN (SELECT id FROM tenants WHERE name = '[purged]')" },
    { sql: "DELETE FROM autopilot_runs WHERE day < ?", params: [dayOf(new Date(now.getTime() - keepDays * DAY_MS))] },
  ]);
}

/**
 * The money SLIs of one company, measured tonight; each kind that was missed is a finding: raised at once when it is new,
 * then once a day while it stands (../securityLog.ts recordFinding). Counts only: the ids are read in the company's books.
 * A company without a reconciliation in the window is not a miss here: nothing was wrong, nothing was measured.
 */
export async function checkMoneySlo(sql: Sql, tenantId: string, e: Pick<EngineApi, "moneySlo">, now: Date): Promise<string[]> {
  const s = await e.moneySlo();
  const missed: [string, string[]][] = [["approval", s.approval_correctness.misses], ["paid_twice", s.pay_once.paid_twice], ["reconciliation", s.reconciliation.with_differences]];
  const out = missed.filter(([, ids]) => ids.length > 0);
  for (const [which, ids] of out) await recordFinding(sql, { tenant: tenantId, what: `money_slo_${which}`, key: { ids: [...ids].sort().join(" ") },
    event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: `money_slo_${which}`, count: ids.length, window_days: s.window.days } } }, now);
  return out.map(([which]) => which);
}

/**
 * A difference with the bank whose day passed (P25-027; ../../../src/finance/exceptions.ts): one alarm for each, told to the
 * engine only once it is raised, so a night that failed says it the next. How many, never what: that stands under Payments.
 */
export async function checkOverdue(sql: Sql, tenantId: string, e: Pick<EngineApi, "exceptionsOverdue">, now: Date): Promise<number> {
  const late = await e.exceptionsOverdue();
  if (!late.length) return 0;
  const ids = late.map((x) => x.id).sort();
  await recordFinding(sql, { tenant: tenantId, what: "bank_difference_late", key: { ids: ids.join(" ") },
    event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "bank_difference_late", count: ids.length, high: late.filter((x) => x.severity === "high").length } } }, now);
  await e.exceptionsOverdue(ids);
  return ids.length;
}

/** A company that used its engine is measured each night; two nights without a measurement are said. */
const MEASURED_WITHIN_MS = 48 * 3_600_000;

/**
 * For the platform's own health (GET /v1/health, P20-032): whether every company that used its engine had its money SLIs
 * measured in the last two nights, and met. ok: null while there is none. Yes or no and nothing else: anyone may read it,
 * and neither a company nor how many there are is anyone's business. Which one missed stands in its own security log.
 */
export async function moneyHealth(sql: Sql, now: Date): Promise<{ ok: boolean | null; measured: boolean | null }> {
  const since = new Date(now.getTime() - MEASURED_WITHIN_MS).toISOString();
  const r = await edgeSql(sql).first<{ n: number; unmeasured: number; missed: number }>(
    `SELECT COUNT(*) AS n, SUM(last IS NULL) AS unmeasured, SUM(last = 0) AS missed FROM (SELECT
       (SELECT json_extract(r.digest_json, '$.money_ok') FROM autopilot_runs r WHERE r.tenant_id = e.tenant_id AND r.status = 'done' AND r.finished_at >= ? ORDER BY r.day DESC LIMIT 1) AS last
     FROM engine_companies e JOIN tenants t ON t.id = e.tenant_id WHERE t.closed_at IS NULL AND e.first_at < ?)`, [since, since]);
  if (!r || !r.n) return { ok: null, measured: null };
  return { ok: r.unmeasured === 0 && r.missed === 0, measured: r.unmeasured === 0 };
}

/** Tonight's runs: every open company that used its engine and has no finished run today. */
export async function runAutopilot(sql: Sql, engine: (tenantId: string) => EngineApi, o: AutopilotOptions): Promise<AutopilotReport> {
  sql = edgeSql(sql);
  const day = dayOf(o.now);
  const staleBefore = new Date(o.now.getTime() - (o.staleAfterMs ?? 30 * 60_000)).toISOString();
  // The companies whose last finished run is oldest (never: first), then the oldest users of the engine.
  const due = await sql.all<{ tenant_id: string }>(
    `SELECT e.tenant_id FROM engine_companies e JOIN tenants t ON t.id = e.tenant_id
     WHERE t.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM autopilot_runs r WHERE r.tenant_id = e.tenant_id AND r.day = ? AND r.status = 'done')
     ORDER BY COALESCE((SELECT MAX(r.day) FROM autopilot_runs r WHERE r.tenant_id = e.tenant_id AND r.status = 'done'), '') , e.first_at, e.tenant_id LIMIT ?`, [day, o.maxCompanies ?? 100]);
  const report: AutopilotReport = { day, done: [], failed: [], skipped: 0, left: 0 };
  // The firing's time, moved on by the time this run has taken (so a test's clock and the Worker's agree).
  const t0 = Date.now();
  const clock = () => new Date(o.now.getTime() + (Date.now() - t0)).toISOString();
  for (const { tenant_id } of due) {
    if (Date.now() - t0 >= (o.budgetMs ?? 10 * 60_000)) { report.left++; continue; }
    const startedAt = clock();
    const claim = await sql.run(
      `INSERT INTO autopilot_runs (tenant_id, day, status, started_at) VALUES (?, ?, 'running', ?)
       ON CONFLICT (tenant_id, day) DO UPDATE SET status = 'running', started_at = excluded.started_at, finished_at = NULL, digest_json = NULL, error = NULL
       WHERE autopilot_runs.status = 'failed' OR (autopilot_runs.status = 'running' AND autopilot_runs.started_at < ?)`,
      [tenant_id, day, startedAt, staleBefore]);
    if (claim.changes !== 1) { report.skipped++; continue; }
    const finish = (status: "done" | "failed", digest: Digest | null, error: string | null) => sql.run(
      "UPDATE autopilot_runs SET status = ?, finished_at = ?, digest_json = ?, error = ? WHERE tenant_id = ? AND day = ? AND status = 'running' AND started_at = ?",
      [status, clock(), digest ? JSON.stringify(digest) : null, error, tenant_id, day, startedAt]);
    try {
      const digest = await within(o.timeoutMs ?? ENGINE_MS, async () => {
        const e = engine(tenant_id);
        const settled = await e.sync();
        const all = await e.invoices(), d = digestOf(day, all, settled, await e.status());
        // A question to a supplier whose invoice is no longer held is over (../questions.ts): never at the cost of the digest, also when the database does not answer.
        try { await within(Math.min(5_000, (o.timeoutMs ?? ENGINE_MS) / 4), () => closeEnded(sql, tenant_id, all, o.now)); } catch (x) { logEvent("error", "supplier_questions_not_closed", { tenant: tenant_id, error: redact(x instanceof Error ? x.message : "unknown").slice(0, 200) }, o.now); }
        // A measurement that could not be made is said, and does not cost the company its digest.
        d.money_ok = null;
        try { d.money_ok = (await checkMoneySlo(sql, tenant_id, e, o.now)).length === 0; } catch (x) { logEvent("error", "money_slo_not_measured", { tenant: tenant_id, error: redact(x instanceof Error ? x.message : "unknown").slice(0, 200) }, o.now); }
        // The month-end clerk's list, by code alone: it asks no model and posts nothing.
        const month = monthToClose(o.now);
        if (month) try { const v = await e.monthEnd(month); if (v?.open) d.month_end = { month, open: v.open, worked_out: v.worked_out }; } catch (x) { logEvent("error", "month_end_not_looked", { tenant: tenant_id, error: redact(x instanceof Error ? x.message : "unknown").slice(0, 200) }, o.now); }
        try { await checkOverdue(sql, tenant_id, e, o.now); } catch (x) { logEvent("error", "bank_difference_not_told", { tenant: tenant_id, error: redact(x instanceof Error ? x.message : "unknown").slice(0, 200) }, o.now); }
        return d;
      });
      await finish("done", digest, null);
      report.done.push(tenant_id);
    } catch (x) {
      report.failed.push(tenant_id);
      // A row that cannot be marked stays running and is taken again once stale; the other companies go on.
      await finish("failed", null, redact(x instanceof Error ? x.message : String(x)).slice(0, 500)).catch(() => undefined);
    }
  }
  logEvent(report.failed.length ? "warn" : "info", "autopilot", { day, done: report.done.length, failed: report.failed, skipped: report.skipped, left: report.left }, o.now);
  return report;
}

export interface AutopilotRun { day: string; status: string; started_at: string; finished_at: string | null; digest: Digest | null; error: string | null }

/** The company's nightly runs, newest first. */
export async function autopilotRuns(sql: Sql, tenantId: string, limit: number): Promise<AutopilotRun[]> {
  sql = edgeSql(sql);
  const rows = await sql.all<{ day: string; status: string; started_at: string; finished_at: string | null; digest_json: string | null; error: string | null }>(
    "SELECT day, status, started_at, finished_at, digest_json, error FROM autopilot_runs WHERE tenant_id = ? ORDER BY day DESC LIMIT ?", [tenantId, limit]);
  return rows.map((r) => ({ day: r.day, status: r.status, started_at: r.started_at, finished_at: r.finished_at, digest: r.digest_json ? JSON.parse(r.digest_json) as Digest : null, error: r.error }));
}
