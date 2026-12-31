// The pilot programme (12 Dec 2026; docs/pilot/sandbox.md): a pilot company sees Purser work end to end on 100 invoices.
//
//   the drip      when a person of the company starts it, 100 generated invoices (src/sandbox/generator.ts: a mixed week,
//                 a month end, and a fraud week's cases mixed in) are scheduled across 30 days, deterministic from the
//                 company's id. Each is released into the normal intake path when its time comes (counted against the
//                 monthly quota, rendered to its stamped PDF and e-mail, filed through the engine's inbox and
//                 checked like any invoice) by the Worker's scheduled job (runPilotDrip), at most RELEASE_PER_TICK a
//                 company a run. Each one is claimed first (compare-and-set on `released`), so two runs never release
//                 the same one; a release that fails before it is filed is given back and tried on the next run.
//   the pace      real time (30 days), 10x (3 days) or now (the rest at once); the drip's clock is virtual and a change
//                 of pace never goes back in time. Only a signed-in owner or CFO of the company sets it.
//   the counter   every invoice Claude reads for the company counts (./pilotReads.ts); at 100 the drip stops too.
//   time saved    invoices handled (the cloud's intake count), Purser's measured time per invoice (its own clock: each
//                 release's filing, and each Claude read with its checks), against a manual baseline that is an
//                 editable assumption, labelled as one: never presented as measured.
//
// Every query names the company (tenant_id), as every Purser Cloud query does (invariant 4). Nothing here approves or
// pays: an invoice the drip releases is checked like any other, and above the limit it waits for the CFO's passkey over
// its exact terms. Invoice text is data: the engine parses what it reads; this file only reads back counts and codes.
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi } from "./engine/api.js";
import { inboxRefusal } from "./engine/inboxRefusal.js";
import { companyMode, PilotRefused, reserveIntake } from "./pilot.js";
import { ownInvoicesState } from "./pilotAgreement.js";
import { billsOf, checkFigures, fraudFigures, loadInvoices, measuredTime, minutesSaved, moneyFigures, periodOf, type Invoice } from "./pilotFigures.js";
import { claudeReadsUsed, claudeReadsView, companyClaudeOff, mayChooseClaude, PILOT_CLAUDE_READS } from "./pilotReads.js";
import { ownMinutes, practiceMinutes, readTold, toldOf } from "./savings.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import { toCents } from "./valueRoutes.js";
import { generateBatch, rng, type SandboxInvoice } from "../../src/sandbox/generator.js";
import { pilotWindow } from "./pilotWindow.js";

export const PILOT_INVOICES = 100;
export const PILOT_DAYS = 30;
const DAY_MS = 86_400_000;
const SPAN_MS = PILOT_DAYS * DAY_MS;
export const PACES = ["realtime", "10x", "now"] as const;
export type Pace = (typeof PACES)[number];
const SPEED: Record<Exclude<Pace, "now">, number> = { realtime: 1, "10x": 10 };
/** The most a company's drip releases in one scheduled run, and in one request (a Worker's time is short). */
export const RELEASE_PER_TICK = 20;
export const RELEASE_IN_REQUEST = 5;
/** The manual baseline's default, in minutes per invoice: an assumption (entry, matching, approval prep), never measured. */
export const MANUAL_MINUTES_DEFAULT = 12;
export const ASSUMPTION_LABEL = "assumption, change it";
/** The baseline when the company answered the two questions itself (./savings.ts): the statement uses the same. */
export const TOLD_LABEL = "your own answer";
/** The roles that start the programme, set its pace and its baseline: a person who runs the company's money. */
export const PILOT_ROLES = ["owner", "cfo"] as const;

const STOPPED_WORDS: Record<string, string> = {
  claude_allowance: "Claude's pilot allowance of 100 reads is used: the drip stopped",
  invoice_quota: "this month's invoice quota is used: the drip waits for the next month or a higher quota",
  engine_off: "the engine is not on for this cloud: nothing can be filed",
  failed: "the last release failed before it was filed: it is tried again on the next run",
  not_pilot: "this company is no longer a pilot company: the drip stopped",
};

// ---- The schedule -------------------------------------------------------------------------------------------------

/** When each of the 100 is due, in ms of pilot time after the start: the first at once, then spread over 30 days. */
export function scheduleOf(tenantId: string, total = PILOT_INVOICES): number[] {
  const r = rng(`pilot-schedule|${tenantId}`);
  return Array.from({ length: total }, (_, i) => (i === 0 ? 0 : Math.floor(((i + r()) / total) * SPAN_MS)));
}

interface ProgramRow { started_at: string | null; started_by: string | null; pace: Pace; clock_ms: number; clock_at: string | null; total: number; released: number; stopped: string | null; manual_minutes: number; updated_at: string }

/** Pilot time passed at `now` (capped at the 30 days). */
export function pilotClock(p: Pick<ProgramRow, "started_at" | "pace" | "clock_ms" | "clock_at">, now: Date): number {
  if (!p.started_at || !p.clock_at) return 0;
  if (p.pace === "now") return SPAN_MS;
  const ran = Math.max(0, now.getTime() - Date.parse(p.clock_at)) * SPEED[p.pace];
  return Math.min(SPAN_MS, p.clock_ms + ran);
}

export const dueCount = (offsets: readonly number[], clock: number): number => offsets.filter((o) => o <= clock).length;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const tag = (s: string): string => { const r = rng(s); return Math.floor(r() * 0xffffffff).toString(16).padStart(8, "0"); };

/**
 * The 100 invoices, in release order: a mixed week and a month end (45 each) with a fraud week's 10 cases set at every
 * tenth place; each one's dates moved by the day it is due, so it arrives as fresh as an invoice would. A duplicate
 * keeps the dates of the invoice it copies. Deterministic from the company id and the day the programme started.
 */
export function planOf(tenantId: string, startDay: string, billTo: string): SandboxInvoice[] {
  const seed = `pilot-${tag(tenantId)}`;
  const list = [
    ...generateBatch({ seed: `${seed}a`, pack: "mixed", n: 45, today: startDay, billTo }),
    ...generateBatch({ seed: `${seed}b`, pack: "month_end", n: 45, today: startDay, billTo }),
  ];
  const fraud = generateBatch({ seed: `${seed}f`, pack: "fraud_week", n: 10, today: startDay, billTo });
  fraud.forEach((f, k) => list.splice(9 + k * 10, 0, f));
  const days = scheduleOf(tenantId, list.length).map((o) => Math.floor(o / DAY_MS));
  const shift: number[] = [];
  return list.map((inv, i) => {
    const original = inv.scenario === "duplicate" ? list.slice(0, i).findIndex((x) => `${x.invoiceNo}A` === inv.invoiceNo) : -1;
    shift[i] = original >= 0 ? shift[original]! : days[i]!;
    return { ...inv, issueDate: addDays(inv.issueDate, shift[i]!), dueDate: addDays(inv.dueDate, shift[i]!) };
  });
}

// ---- The programme's row --------------------------------------------------------------------------------------------

async function programOf(sql: Sql, tenantId: string): Promise<ProgramRow | null> {
  return sql.first<ProgramRow>("SELECT started_at, started_by, pace, clock_ms, clock_at, total, released, stopped, manual_minutes, updated_at FROM pilot_program WHERE tenant_id = ? AND id = 'main'", [tenantId]);
}

async function requirePilot(sql: Sql, tenantId: string): Promise<void> {
  if (!(await mayChooseClaude(sql, tenantId))) throw new PilotRefused(403, "not_pilot", "this is not a pilot company: the pilot programme's 100 invoices are for a pilot company only (made by the platform with pilot)");
}

/** A signed-in owner or CFO of the company; anyone else (another role, a key) is refused. */
export function requirePilotPerson(caller: Caller): string {
  if (caller.kind !== "session" || !caller.user || !(PILOT_ROLES as readonly string[]).includes(caller.role ?? "")) {
    throw new PilotRefused(403, "pilot_role", "only a signed-in owner or CFO of the company starts the pilot programme, sets its pace or its baseline; nothing was changed");
  }
  return caller.user;
}

export async function startProgram(sql: Sql, tenantId: string, by: string, pace: Exclude<Pace, "now">, now: Date): Promise<void> {
  await requirePilot(sql, tenantId);
  const at = now.toISOString();
  await sql.run("INSERT OR IGNORE INTO pilot_program (tenant_id, id, pace, total, released, manual_minutes, updated_at) VALUES (?, 'main', ?, ?, 0, ?, ?)", [tenantId, pace, PILOT_INVOICES, MANUAL_MINUTES_DEFAULT, at]);
  const done = await sql.run("UPDATE pilot_program SET started_at = ?, started_by = ?, pace = ?, clock_ms = 0, clock_at = ?, released = 0, stopped = NULL, updated_at = ? WHERE tenant_id = ? AND id = 'main' AND started_at IS NULL",
    [at, by, pace, at, at, tenantId]);
  if (done.changes !== 1) throw new PilotRefused(409, "pilot_started", "the pilot programme has started already: set its pace instead");
}

export async function setPace(sql: Sql, tenantId: string, pace: Pace, now: Date): Promise<void> {
  await requirePilot(sql, tenantId);
  const p = await programOf(sql, tenantId);
  if (!p?.started_at) throw new PilotRefused(409, "pilot_not_started", "the pilot programme has not started: start it first");
  // The clock as it stands under the old pace, and from now on at the new one: never back in time.
  const clock = pilotClock(p, now);
  await sql.run("UPDATE pilot_program SET pace = ?, clock_ms = ?, clock_at = ?, updated_at = ? WHERE tenant_id = ? AND id = 'main' AND started_at IS NOT NULL", [pace, Math.round(clock), now.toISOString(), now.toISOString(), tenantId]);
}

/**
 * 17 Dec 2026: the company's own say over Claude. Off: no invoice text of the company goes to Anthropic; the parser and
 * Purser's checks read every invoice (cloud/src/pilotReads.ts withPilotAllowance refuses each reservation, company_off).
 * Only a signed-in owner or CFO of a pilot company sets it (the route checks the person); on again is the same call.
 */
export async function setClaude(sql: Sql, tenantId: string, by: string, claude: "on" | "off", now: Date): Promise<void> {
  await requirePilot(sql, tenantId);
  await sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET claude = excluded.claude, set_by = excluded.set_by, set_at = excluded.set_at", [tenantId, claude, by, now.toISOString()]);
}

export async function setAssumption(sql: Sql, tenantId: string, minutes: number, now: Date): Promise<void> {
  await requirePilot(sql, tenantId);
  await sql.run("INSERT OR IGNORE INTO pilot_program (tenant_id, id, pace, total, released, manual_minutes, updated_at) VALUES (?, 'main', 'realtime', ?, 0, ?, ?)", [tenantId, PILOT_INVOICES, MANUAL_MINUTES_DEFAULT, now.toISOString()]);
  await sql.run("UPDATE pilot_program SET manual_minutes = ?, updated_at = ? WHERE tenant_id = ? AND id = 'main'", [minutes, now.toISOString(), tenantId]);
}

// ---- The drip -----------------------------------------------------------------------------------------------------

export interface DripDeps { sql: Sql; engine?: (tenantId: string) => EngineApi; mailDomain?: string }

async function stop(sql: Sql, tenantId: string, why: string | null, now: Date): Promise<void> {
  await sql.run("UPDATE pilot_program SET stopped = ?, updated_at = ? WHERE tenant_id = ? AND id = 'main'", [why, now.toISOString(), tenantId]);
}

/** What the engine's answer says, in codes only (never the invoice's own words). */
const codesOf = (out: { invoice: { findings: { code: string }[] } | null }): string => (out.invoice?.findings ?? []).map((f) => f.code).filter((c) => /^[a-z_]{1,40}$/.test(c)).slice(0, 12).join(",");

/**
 * The company's invoices that are due, released into its inbox: at most `max`, in order, each claimed before it is filed.
 * Stops at Claude's allowance (100 reads), at the monthly quota, and when the company is no longer a pilot.
 */
export async function releaseDue(d: DripDeps, tenantId: string, now: Date, max = RELEASE_PER_TICK): Promise<{ released: number; stopped: string | null }> {
  const p = await programOf(d.sql, tenantId);
  if (!p?.started_at || p.released >= p.total) return { released: 0, stopped: p?.stopped ?? null };
  const mode = await companyMode(d.sql, tenantId);
  if (!mode?.pilot || !mode.sandbox) { await stop(d.sql, tenantId, "not_pilot", now); return { released: 0, stopped: "not_pilot" }; }
  const engine = d.engine?.(tenantId);
  if (!engine) { await stop(d.sql, tenantId, "engine_off", now); return { released: 0, stopped: "engine_off" }; }
  const due = Math.min(p.total, dueCount(scheduleOf(tenantId, p.total), pilotClock(p, now)));
  if (due <= p.released) return { released: 0, stopped: p.stopped };
  const company = (await d.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [tenantId]))?.name ?? "Your company";
  const plan = planOf(tenantId, p.started_at.slice(0, 10), company);
  let released = 0, stopped: string | null = null;
  for (let seq = p.released; seq < due && released < max; seq++) {
    if ((await claudeReadsUsed(d.sql, tenantId)) >= PILOT_CLAUDE_READS) { stopped = "claude_allowance"; break; }
    // Claimed first: only the run that moves `released` from seq to seq + 1 files this one.
    const claim = await d.sql.run("UPDATE pilot_program SET released = released + 1, updated_at = ? WHERE tenant_id = ? AND id = 'main' AND released = ?", [now.toISOString(), tenantId, seq]);
    if (claim.changes !== 1) break;
    const unclaim = () => d.sql.run("UPDATE pilot_program SET released = released - 1 WHERE tenant_id = ? AND id = 'main' AND released = ?", [tenantId, seq + 1]);
    const inv = plan[seq]!;
    let give: () => Promise<void>;
    try {
      give = await reserveIntake(d.sql, tenantId, "generated", now);
    } catch (e) {
      await unclaim();
      if (e instanceof PilotRefused && e.code === "invoice_quota") { stopped = "invoice_quota"; break; }
      // 18 Dec 2026: the pilot's 30 days are over (../pilotWindow.ts); nothing is released until it is extended.
      if (e instanceof PilotRefused && e.code === "pilot_ended") break;
      throw e;
    }
    const t0 = Date.now();
    let row: { filed: string; invoice_id: string | null; status: string | null; payable: number | null; findings: string; doc: string | null };
    try {
      const out = await engine.fileSandbox(inv, d.mailDomain ? `ap@${d.mailDomain}` : undefined, undefined, true);
      if (out.kind === "duplicate_document" || !out.invoice) await give();
      row = { filed: out.kind, invoice_id: out.invoice?.id ?? null, status: out.invoice?.status ?? null, payable: out.invoice ? (out.invoice.payable ? 1 : 0) : null, findings: codesOf(out), doc: /^[0-9a-f]{64}$/.test(out.sha256) ? out.sha256.slice(0, 16) : null };
    } catch (e) {
      await give().catch(() => undefined);
      // The inbox refused it: recorded and passed, never retried forever (only a virus check that does not answer is asked again).
      const refused = inboxRefusal(e);
      if (refused && refused.status !== 503) row = { filed: "refused", invoice_id: null, status: null, payable: null, findings: "", doc: null };
      else { await unclaim(); stopped = "failed"; break; }
    }
    await d.sql.run("INSERT OR REPLACE INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id, status, payable, findings, doc, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenantId, seq, now.toISOString(), inv.scenario, inv.fraud ? 1 : 0, row.filed, row.invoice_id, row.status, row.payable, row.findings, row.doc, Math.max(0, Date.now() - t0)]);
    released++;
  }
  if (!stopped && released > 0 && (await claudeReadsUsed(d.sql, tenantId)) >= PILOT_CLAUDE_READS) stopped = "claude_allowance";
  await stop(d.sql, tenantId, stopped, now);
  // The read model fed once for what was filed (the books, VAT, the console).
  if (released) await engine.sync().catch(() => undefined);
  return { released, stopped };
}

/** The scheduled job: each pilot company whose drip has invoices left, released as they come due; one that fails is skipped. */
export async function runPilotDrip(d: DripDeps, now: Date, log: (event: string, detail: Record<string, unknown>) => void = () => {}): Promise<{ companies: number; released: number }> {
  // One stopped by the month's quota is asked again: the quota itself refuses it until the new month (or a higher quota).
  // The one query across companies: which have a programme running. Every query after it names its company.
  const rows = await d.sql.all<{ tenant_id: string }>("SELECT tenant_id FROM pilot_program WHERE id = 'main' AND started_at IS NOT NULL AND released < total AND (stopped IS NULL OR stopped <> 'claude_allowance') ORDER BY updated_at LIMIT 200");
  // A month's quota is no end: the next month has its own, and the intake refuses again until then.
  let released = 0;
  for (const r of rows) {
    try {
      // Behind the others next time, whether something was due or not: the quiet ones never keep the rest waiting.
      await d.sql.run("UPDATE pilot_program SET updated_at = ? WHERE tenant_id = ? AND id = 'main'", [now.toISOString(), r.tenant_id]);
      released += (await releaseDue(d, r.tenant_id, now)).released; } catch (e) {
      log("pilot_drip_failed", { tenant: r.tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  return { companies: rows.length, released };
}

// ---- What the pilot page shows --------------------------------------------------------------------------------------

/** Whether Claude reads for a pilot company here, and what the operator sets when it does not (names only, never a value). */
export interface ClaudeOn { engine_claude: boolean; key: boolean; engine: boolean }
function claudeState(d: ClaudeOn | undefined, switchOff: boolean): { on: boolean; why: string | null; operator_sets: string[] } {
  const sets: string[] = [];
  if (!d?.engine) sets.push("ENGINE_MODE=test_money with the ENGINE Durable Object binding (the engine)");
  if (!d?.engine_claude) sets.push("ENGINE_CLAUDE=on (a Worker var)");
  if (!d?.key) sets.push("KIT11_ANTHROPIC_API_KEY (a Worker secret: wrangler secret put KIT11_ANTHROPIC_API_KEY)");
  if (switchOff) sets.push("the platform's switch claude, set to off: set it on again (POST /v1/try/admin)");
  const on = sets.length === 0;
  return { on, why: on ? null : "Claude does not read on this deployment: the parser and Purser's checks read every invoice until the operator sets what is listed", operator_sets: sets };
}

/**
 * The guided step of the pilot: the payment the CFO signs first. An invoice already waiting for the CFO's passkey, the
 * newest first; else one ready to be filed for it (payable now), a practice invoice first: test money on the sandbox
 * engine either way. It is a link to the invoice's own page, where the CFO signs the exact terms with the passkey: there
 * is no other way to approve it.
 */
function signNext(invoices: readonly Invoice[]): { invoice_id: string; invoice_no: string; vendor: string; currency: string; total_cents: number | null; status: string; group: string; step: "sign" | "file_then_sign" } | null {
  const pick = invoices.find((i) => i.status === "waiting_cfo" && !i.unsure)
    ?? invoices.find((i) => i.status === "ready" && i.body?.payable === true && i.group === "practice")
    ?? invoices.find((i) => i.status === "ready" && i.body?.payable === true);
  if (!pick) return null;
  const r = pick.row;
  const clean = (s: string, max: number) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max);
  return { invoice_id: r.id, invoice_no: clean(r.invoice_no, 120), vendor: clean(r.vendor, 200), currency: /^[A-Z]{3}$/.test(r.currency) ? r.currency : "", total_cents: toCents(r.total), status: r.status, group: pick.group, step: pick.status === "waiting_cfo" ? "sign" : "file_then_sign" };
}

export async function programView(d: DripDeps & { claude?: ClaudeOn; switchOff?: boolean }, tenantId: string, now: Date) {
  const mode = await companyMode(d.sql, tenantId);
  const pilot = !!(mode?.pilot && mode.sandbox);
  const p = await programOf(d.sql, tenantId);
  const total = p?.total ?? PILOT_INVOICES;
  const offsets = scheduleOf(tenantId, total);
  const clock = p ? pilotClock(p, now) : 0;
  const released = p?.released ?? 0;
  const pilotDay = p?.started_at ? Math.min(PILOT_DAYS, Math.floor(clock / DAY_MS) + 1) : null;
  // The drip's 30 days: how many are scheduled each pilot day, and how many of those went out.
  const timeline = Array.from({ length: PILOT_DAYS }, (_, day) => ({ day: day + 1, scheduled: 0, released: 0 }));
  offsets.forEach((o, i) => { const t = timeline[Math.min(PILOT_DAYS - 1, Math.floor(o / DAY_MS))]!; t.scheduled++; if (i < released) t.released++; });
  const releases = await d.sql.all<{ seq: number; released_at: string; scenario: string; fraud: number; filed: string; invoice_id: string | null; status: string | null; payable: number | null; findings: string; ms: number | null }>(
    "SELECT seq, released_at, scenario, fraud, filed, invoice_id, status, payable, findings, ms FROM pilot_releases WHERE tenant_id = ? ORDER BY seq DESC LIMIT 200", [tenantId]);
  const reads = await claudeReadsView(d.sql, tenantId);
  // Every figure from the company's own records, defined once (./pilotFigures.ts): Shadow mode shows the same counts.
  const db = new TenantDb(d.sql, tenantId);
  const { invoices, partial } = await loadInvoices(db, d.sql);
  const checks = checkFigures(invoices);
  const plannedFraud = p?.started_at ? planOf(tenantId, p.started_at.slice(0, 10), "-").slice(0, total).filter((x) => x.fraud).length : null;
  const fraud = await fraudFigures(d.sql, tenantId, invoices, plannedFraud);
  const measured = await measuredTime(d.sql, tenantId);
  // The company's own two answers when it gave them, as the statement (./savings.ts) reckons; else the assumption.
  const told = await readTold(db), manual = told ? toldOf(told).minutes_per_invoice : p?.manual_minutes ?? MANUAL_MINUTES_DEFAULT;
  // Invoices handled: every invoice in the company's records, its own and the practice ones apart.
  const handled = { all: checks.all.invoices, yours: checks.yours.invoices, practice: checks.practice.invoices };
  // The company's own invoices as the statement counts them (./savings.ts): not measured while it told no hours or none was paid here.
  const ownSaved = told ? ownMinutes(told, invoices) : null;
  const practiceSaved = told ? practiceMinutes(told, invoices) : minutesSaved(handled.practice, manual, measured.practice.mean_ms);
  const signed = await db.count("audit_rows", { event: "proposal.approved" });
  const releasedFiled = Number((await d.sql.first<{ n: number }>("SELECT COUNT(DISTINCT invoice_id) AS n FROM pilot_releases WHERE tenant_id = ? AND invoice_id IS NOT NULL AND filed <> 'duplicate_document'", [tenantId]))?.n ?? 0);
  const listed = await db.count("supplier_list");
  const onFile = await db.count("vendors");
  // 18 Dec 2026: the pilot's window (./pilotWindow.ts): 30 days and 100 of the company's own invoices, then read only.
  const window = pilot ? await pilotWindow(d.sql, tenantId, now) : null;
  return {
    pilot, test_money: true, window,
    started: !!p?.started_at, started_at: p?.started_at ?? null, pace: p?.pace ?? null, paces: PACES,
    pace_words: { realtime: "real time: 100 invoices over 30 days", "10x": "10x: over 3 days", now: "now: the rest at once (a few minutes)" },
    total, released,
    // The practice invoices released and how many became invoices (a release can file none: the same document again,
    // or refused by the inbox), so a page never shows "released" and "invoices" as if they were one figure.
    practice_released: { released, filed: releasedFiled, not_filed: released - releasedFiled },
    due_now: Math.min(total, dueCount(offsets, clock)), pilot_day: pilotDay,
    // The pilot's period, the same on every page: its start, the calendar day it is on, the schedule's own day.
    period: p?.started_at ? periodOf(p.started_at, now, pilotDay ?? 1, PILOT_DAYS, p.pace) : null,
    stopped: p?.stopped ?? null, stopped_words: p?.stopped ? STOPPED_WORDS[p.stopped] ?? p.stopped : null,
    timeline,
    claude: { ...claudeState(d.claude, !!d.switchOff), company: (await companyClaudeOff(d.sql, tenantId)) ? "off" : "on", reads },
    time_saved: {
      invoices_handled: handled.all,
      measured: { ...measured.all, how: "Purser's own clock: from the moment an invoice went into the inbox until it was filed, read and checked" },
      assumption: { manual_minutes_per_invoice: manual, label: told ? TOLD_LABEL : ASSUMPTION_LABEL, source: told ? "told" : "assumption",
        what: told ? "Minutes a person takes per invoice by hand, from the invoices and hours you told us. Your answer, not a measurement" : "Minutes a person takes per invoice by hand: entry, matching, approval prep. An assumption you set, not a measurement" },
      // On the practice invoices only.
      minutes_saved: practiceSaved,
      // Your invoices and the practice ones apart: a buyer trusts its own numbers.
      groups: {
        yours: { invoices_handled: handled.yours, measured: measured.yours, minutes_saved: ownSaved },
        practice: { invoices_handled: handled.practice, measured: measured.practice, minutes_saved: practiceSaved },
      },
      how: (told ? `${ownSaved === null ? "a practice" : "an"} invoice Purser paid saves all of its minutes, one a person signed all but one minute, one held for a person nothing` : "practice invoices handled × the assumption − Purser's measured time; invoices held for a person still take that person's time")
        + (ownSaved === null ? "; the time saved on your own invoices is not measured yet, because a pilot pays test accounts only" : ""),
    },
    // The checks' figures (./pilotFigures.ts): held for review, of those stopped as fraud or duplicate, new supplier, other.
    checks,
    // The amounts (./pilotFigures.ts moneyFigures): invoiced, stopped as fraud or duplicate, paid, failed or back, credit notes; per currency, in cents.
    money: moneyFigures(invoices),
    // The company's own invoices paid through a practice copy: the copy is under practice here, and the papers count it as the company's own.
    copies_paid: invoices.filter((i) => i.copy_of && i.status === "paid" && invoices.some((o) => o.row.id === i.copy_of && o.group === "yours")).length,
    // Every invoice in the records by its status now (the page's picture of where invoices went).
    statuses: billsOf(invoices).reduce<Record<string, number>>((m, i) => { const k = /^[a-z_]{1,30}$/.test(i.status) ? i.status : "other"; m[k] = (m[k] ?? 0) + 1; return m; }, {}),
    read_rows: { invoices: invoices.length, partial },
    // Each fraud case the programme sent, followed to where it stands now; the ones not released yet are counted apart.
    fraud,
    stopped_cases: { total: checks.all.stopped, by_code: checks.all.by_code, held_for_a_person: checks.all.held_for_review, fraud_sent: fraud.sent, fraud_held: fraud.outcomes.stopped + fraud.outcomes.held_other },
    // The pilot's steps for a real company: its suppliers, its invoices, Purser's checks, the CFO's first signature, the report.
    steps: {
      // Whether the company's own invoices and files are taken in yet (./pilotAgreement.ts); until then the page says practice.
      own_open: (await ownInvoicesState(d.sql, tenantId, now)) === "open",
      suppliers: { listed, on_file: onFile },
      invoices: { yours: handled.yours, practice: handled.practice },
      checks: { checked: handled.all, held_for_review: checks.all.held_for_review, stopped: checks.all.stopped },
      sign: { signed, next: signNext(invoices) },
    },
    releases: releases.slice(0, 30).map((r) => ({ ...r, fraud: r.fraud === 1, payable: r.payable === null ? null : r.payable === 1, findings: r.findings ? r.findings.split(",") : [] })),
    links: { invoices: "#/invoices", books: "#/books", vat: "#/books", payments: "#/invoices", transactions: "#/transactions", cash: "#/cash", suppliers: "#/suppliers", shadow: "#/shadow", report: "#/exit", register: "#/register" },
    approval: "Above the company's limit a payment waits for the CFO's passkey over its exact terms; the pilot changes nothing of that.",
  };
}

// ---- The routes ---------------------------------------------------------------------------------------------------

export interface PilotCtx {
  env: { sql: Sql; engine?: (tenantId: string) => EngineApi; mailDomain?: string; pilotClaude?: { engine_claude: boolean; key: boolean } };
  req: Request; url: URL; now: Date; params: string[]; caller: Caller | null;
}
export interface PilotKit<C extends PilotCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The platform's switch claude explicitly off (cloud/src/try/switches.ts), read by the route table. */
  switchOff(c: C): Promise<boolean>;
}
export interface PilotRoute<C extends PilotCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }

export const Start = z.object({ pace: z.enum(["realtime", "10x"]).optional() }).strict();
export const PaceBody = z.object({ pace: z.enum(PACES) }).strict();
export const ClaudeChoice = z.object({ claude: z.enum(["on", "off"]) }).strict();
export const Assumption = z.object({ manual_minutes: z.number().int().min(1).max(240) }).strict();

export function pilotProgramRoutes<C extends PilotCtx>(kit: PilotKit<C>): PilotRoute<C>[] {
  const view = async (c: C) => programView({ sql: c.env.sql, ...(c.env.engine ? { engine: c.env.engine } : {}), ...(c.env.mailDomain ? { mailDomain: c.env.mailDomain } : {}),
    claude: { engine_claude: !!c.env.pilotClaude?.engine_claude, key: !!c.env.pilotClaude?.key, engine: !!c.env.engine }, switchOff: await kit.switchOff(c) }, c.caller!.tenantId, c.now);
  const drip = (c: C): DripDeps => ({ sql: c.env.sql, ...(c.env.engine ? { engine: c.env.engine } : {}), ...(c.env.mailDomain ? { mailDomain: c.env.mailDomain } : {}) });
  const person = (c: C): string => {
    if (!c.caller) throw new AuthError(401, "sign in");
    return requirePilotPerson(c.caller);
  };
  return [
    { method: "GET", path: "/v1/pilot/program", summary: "The pilot programme of a pilot company: { pilot, started, pace (realtime, 10x, now), total (100), released, due_now, pilot_day, stopped, timeline (per pilot day: scheduled, released), claude ({ on, why, operator_sets (names of what the operator sets, never a value), reads: { used, allowance (100), remaining, parser_only, after_allowance } }), period ({ started_at, as_of, day (calendar days since the start), schedule_day, schedule_days, pace }: the same on every page), time_saved ({ invoices_handled, measured (Purser's own clock), assumption ({ manual_minutes_per_invoice, label: \"assumption, change it\" }), minutes_saved, groups: the company's own invoices and the practice ones apart }), checks (held for review, stopped as fraud or duplicate, new supplier, other; all, yours and practice: the same figures as GET /v1/shadow/decisions), fraud (each fraud case sent and where it stands now: stopped, held by another check, not filed again, passed the checks, paid; those not released yet), steps (the supplier list, the invoices, the checks, the CFO's signatures and the invoice to sign first: a link, signed only with the CFO's passkey on its own page), stopped_cases, releases, links }. Reads only. Test money.", need: "read", run: async (c) =>
      kit.json(200, await view(c)) },
    { method: "POST", path: "/v1/pilot/program/start", summary: "A pilot company only; a signed-in owner or CFO: { pace? (realtime, the default, or 10x) }. 100 generated invoices are scheduled over 30 days (deterministic from the company's id), each released into the company's inbox when it is due and checked like any invoice; the first goes in now. 409 pilot_started when it runs already. Nothing is paid by it: above the limit every payment waits for the CFO's passkey. The route's own check: a signed-in person, owner or CFO (a CFO holds no admin or ap scope, so the table asks for read only); a key, another role or another company is refused (403 pilot_role, not_pilot).", need: "read", run: async (c) => {
      const by = person(c);
      const b = await kit.body(c, Start, 500);
      await startProgram(c.env.sql, c.caller!.tenantId, by, b.pace ?? "realtime", c.now);
      await releaseDue(drip(c), c.caller!.tenantId, c.now, RELEASE_IN_REQUEST);
      return kit.json(201, await view(c));
    } },
    { method: "POST", path: "/v1/pilot/program/pace", summary: "A pilot company only; a signed-in owner or CFO: { pace: realtime (30 days), 10x (3 days) or now (the rest at once; the first few now, the others on the next scheduled runs) }. The drip's clock never goes back. 409 pilot_not_started before the start; 403 pilot_role for anyone but a signed-in owner or CFO.", need: "read", run: async (c) => {
      person(c);
      const b = await kit.body(c, PaceBody, 500);
      await setPace(c.env.sql, c.caller!.tenantId, b.pace, c.now);
      await releaseDue(drip(c), c.caller!.tenantId, c.now, RELEASE_IN_REQUEST);
      return kit.json(200, await view(c));
    } },
    { method: "POST", path: "/v1/pilot/program/claude", summary: "A pilot company only; a signed-in owner or CFO: { claude: on or off }: the company's own say over Claude. Off: no invoice text of the company goes to Anthropic; Purser's parser and checks read every invoice, each marked as read by the parser with the reason. 403 pilot_role for anyone but a signed-in owner or CFO; nothing else changes (limits, signatures, the checks).", need: "read", run: async (c) => {
      const by = person(c);
      const b = await kit.body(c, ClaudeChoice, 100);
      await setClaude(c.env.sql, c.caller!.tenantId, by, b.claude, c.now);
      return kit.json(200, await view(c));
    } },
    { method: "POST", path: "/v1/pilot/program/assumption", summary: "A pilot company only; a signed-in owner or CFO: { manual_minutes (1 to 240) }: the manual baseline the time saved is reckoned against, minutes a person takes per invoice by hand. An assumption, shown as one; 403 pilot_role for anyone but a signed-in owner or CFO.", need: "read", run: async (c) => {
      person(c);
      const b = await kit.body(c, Assumption, 200);
      await setAssumption(c.env.sql, c.caller!.tenantId, b.manual_minutes, c.now);
      return kit.json(200, await view(c));
    } },
  ];
}
