// Sentinel Guard in Purser Cloud (src/guard/, docs/security/sentinel-guard.md): the Worker's cron runs it every five
// minutes (cloud/wrangler.jsonc, cloud/src/worker.ts). It reads each active company's own rows (the security log,
// security events and synced audit rows, each query with the company's id: invariant 4), runs the detectors, the
// optional triage (Claude through the Worker's existing Messages client, ./ask/model.ts, on the pinned model), and acts
// through a port that can only tighten:
//   - hold a payment, pause an agent, freeze a payee, require a step-up: an active row of guard_actions, which
//     guardGate() reads on the routes that approve, release or pay (cloud/src/engine/routes.ts): refused while it stands.
//     A policy change (the CFO's emergency stop, a pause) is never gated: a person's own stop must work in an incident.
//     A held payment and a frozen payee are also set inside the company's engine, before the row here: no payment of
//     theirs begins on any route, at a retry, for an agent paying alone or after a window (src/policy/guardHold.ts).
//     A payee the engine holds frozen without a row here gets one, so that an owner can always undo it (rowsForFrozen);
//   - alert the owners on the company's live alert targets (e-mail, Slack, Teams, WhatsApp; ./alerts.ts);
//   - open an incident; PROPOSE the emergency stop (a row an owner sees on #/security, confirmed with the passkey
//     through the existing stop, POST /v1/engine/emergency-stop and the CFO's signature; the guard never pulls it).
// Every action, refusal and proposal is a row in the company's guard log (a SHA-256 chain per company) and a security
// event (forwarded to its outside copies, ./evidenceSink.ts). Undoing one is POST /v1/security/guard/{id}/undo: a
// signed-in owner with a fresh passkey assertion (./stepUp.ts ASSERTION_ROUTES), never a key, never the guard.
//
// It holds no bank credential and no approval power: of the engine it reaches a hold, a freeze (and the
// list of those) and the alarm pause (GuardEngine below), no rail and no executor.

import { oncePerDb } from "./oncePerDb.js";
import { canaryDue, canaryMissed, CANARY_TENANT, guardCanaryMissed, runCanary, type CanaryResult } from "../../src/guard/canary.js";
import { securityEventEvent, securityLogEvent, auditRowEvents } from "../../src/guard/events.js";
import { FIRST_WEEK_MS, FOLLOW_MS, runDetectors, SIGNALS } from "../../src/guard/detectors.js";
import { allAnswered, supportFor } from "../../src/guard/plan.js";
import { CAP_ALERT, guardPass, ofTheLastDay, type ActionRecord, type GuardLogEntry, type GuardPort, type PassReport } from "../../src/guard/guard.js";
import { guardModel, type TriageAsk } from "../../src/guard/triage.js";
import { undo, type PasskeyProof, type UndoResult } from "../../src/guard/undo.js";
import { isAloneAgent } from "../../src/lib/aloneAgents.js";
import { atLeast, GUARD_TRIAGE_PER_HOUR, payeeKey, type GuardAction, type GuardEvent, type GuardFinding, type GuardSeverity } from "../../src/guard/types.js";
import type { Alarm } from "../../src/sentinel/alarms.js";
import { dispatchGuardAlert, noLinks, type AlertProviders } from "./alerts.js";
import type { AskModel } from "./ask/model.js";
import type { EngineApi, ProposalView } from "./engine/api.js";
import { companyMode } from "./pilot.js";
import { isDemoTenant } from "./guest/guest.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { amountsOf, baselinesOf } from "./guardBaselines.js";
import { casesOf, factsOf, timeOf, type GuardCase } from "./guardFacts.js";
import { ENGINE_FROZEN, liftWaitMail, liftWords, ownerMessage, type Lang } from "./guardWords.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { companyClaudeOff } from "./pilotReads.js";
import { missedEvents, recordFinding } from "./securityLog.js";
import { NOTICE_WORDS, tellEveryOwner } from "./ownerNotice.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** Every five minutes (cloud/wrangler.jsonc triggers.crons). */
export const GUARD_CRON = "*/5 * * * *";
export const GUARD_WINDOW_HOURS = 24;
/** Companies looked at per pass at most; with more, each pass goes on where the last one stopped (nextTurn). */
export const GUARD_TENANTS_MAX = 200;
/** Rows of one company's day one pass reads at most, per log, the newest first; a larger day is written to the log. */
export const GUARD_ROWS_MAX = 5000;
/** Of one minute's counted events of one kind and passkey, how many a detector is given: the most any burst threshold asks (src/guard/detectors.ts). */
export const GUARD_MISSED_PER_COUNT = 25;

/** The guard's tables: every row carries its company's id, and every statement below names it. */
export const GUARD_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS guard_actions (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, finding TEXT NOT NULL, why TEXT NOT NULL, origin TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'done', 'undone')), undone_by TEXT, undone_at TEXT, severity TEXT, since TEXT, told INTEGER, tries INTEGER, missed TEXT, PRIMARY KEY (tenant_id, id))",
  "CREATE INDEX IF NOT EXISTS guard_actions_active ON guard_actions (tenant_id, status, action)",
  "CREATE TABLE IF NOT EXISTS guard_incidents (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, finding TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL, source TEXT NOT NULL, last_at TEXT, PRIMARY KEY (tenant_id, id))",
  "CREATE TABLE IF NOT EXISTS guard_proposals (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, finding TEXT NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting', 'dismissed')), decided_by TEXT, decided_at TEXT, alarms TEXT, PRIMARY KEY (tenant_id, id))",
  "CREATE TABLE IF NOT EXISTS guard_log (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, action TEXT, target TEXT, finding TEXT, why TEXT NOT NULL, origin TEXT, prev_hash TEXT NOT NULL, row_hash TEXT NOT NULL, PRIMARY KEY (tenant_id, seq))",
  "CREATE TABLE IF NOT EXISTS guard_runs (tenant_id TEXT NOT NULL, at TEXT NOT NULL, findings_hash TEXT NOT NULL, triaged INTEGER NOT NULL, PRIMARY KEY (tenant_id, at))",
  "CREATE TABLE IF NOT EXISTS guard_canaries (tenant_id TEXT NOT NULL, at TEXT NOT NULL, detected INTEGER NOT NULL, note TEXT NOT NULL, PRIMARY KEY (tenant_id, at))",
];

/** Columns added after the tables were first made (24 Dec): a database from before gets them here, once. */
const ADDED: Readonly<Record<string, readonly string[]>> = { guard_actions: ["severity TEXT", "since TEXT", "told INTEGER", "tries INTEGER", "missed TEXT", "first_at TEXT"], guard_incidents: ["last_at TEXT"], guard_proposals: ["alarms TEXT"] };
const createTables = oncePerDb(GUARD_SCHEMA), upToDate = new WeakSet<Sql>();
export async function guardTables(sql: Sql): Promise<void> {
  await createTables(sql);
  if (upToDate.has(sql)) return;
  for (const [table, cols] of Object.entries(ADDED)) {
    try { await sql.first(`SELECT ${cols.map((c) => c.split(" ")[0]).join(", ")} FROM ${table} LIMIT 1`); } catch {
      // Two isolates at once: the second finds the column there.
      for (const c of cols) try { await sql.run(`ALTER TABLE ${table} ADD COLUMN ${c}`); } catch (e) { if (!/duplicate column/i.test(String((e as Error)?.message))) throw e; }
    }
  }
  upToDate.add(sql);
}

const GENESIS = "0".repeat(64);
const newId = (p: string) => `${p}_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;

// --- What it reads: one company at a time ----------------------------------------------------------------------------

/** The companies with something in the window (ids only), then each one's own rows. */
export async function activeTenants(sql: Sql, now: Date, hours = GUARD_WINDOW_HOURS): Promise<string[]> {
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const ids = new Set<string>();
  const add = async (q: string) => { try { for (const r of await sql.all<{ tenant_id: string | null }>(q, [since])) if (r.tenant_id) ids.add(r.tenant_id); } catch { /* table not there yet */ } };
  await add("SELECT DISTINCT tenant_id FROM security_log WHERE at >= ? AND tenant_id IS NOT NULL");
  await add("SELECT DISTINCT tenant_id FROM security_events WHERE at >= ?");
  await add("SELECT DISTINCT tenant_id FROM audit_rows WHERE ts >= ?");
  // The demo company has no engine and nothing to guard (./guest/guest.ts). Looking at it opened an empty engine, which refused to
  // stand for the demo's seeded payments, and that alarm made the demo active again: one alarm every five minutes (27 Dec 2026).
  return [...ids].filter((t) => /^t_[A-Za-z0-9_-]{6,64}$/.test(t) && !t.startsWith("t_try_") && !isDemoTenant(t)).sort();
}

/**
 * Three rows of guard_runs that are no company's: the last company looked at (written as the pass goes, so one the Worker
 * is stopped in does not start again at the same company), the time the last pass finished well enough, and for how many
 * companies the last pass failed (./monitor.ts cloudHealth).
 */
export const TURN_ROW = "t_guard_turn", HEARTBEAT_ROW = "t_guard_pass", FAILED_ROW = "t_guard_failed";
const keep = (sql: Sql, id: string, value: string) => sql.run("INSERT OR REPLACE INTO guard_runs (tenant_id, at, findings_hash, triaged) VALUES (?, 'last', ?, 0)", [id, value]);
const kept = async (sql: Sql, id: string) => (await sql.first<{ v: string }>("SELECT findings_hash AS v FROM guard_runs WHERE tenant_id = ? AND at = 'last'", [id]))?.v ?? null;

/** This pass's companies: those after the last one looked at, then from the start again, at most `max`. */
export function nextTurn(all: readonly string[], after: string | null, max = GUARD_TENANTS_MAX): string[] {
  const i = after === null ? 0 : all.findIndex((t) => t > after), from = i < 0 ? 0 : i;
  return [...all.slice(from), ...all.slice(0, from)].slice(0, max);
}

/** One company's events of the window, from its own rows only. */
export async function tenantEvents(sql: Sql, tenantId: string, now: Date, hours = GUARD_WINDOW_HOURS): Promise<GuardEvent[]> {
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const db = new TenantDb(sql, tenantId);
  const out: GuardEvent[] = [];
  const whole = <T>(from: string, r: { rows: T[]; cut: boolean }): T[] => { if (r.cut) logEvent("warn", "guard_rows_cut", { tenant: tenantId, from, read: r.rows.length }, now); return r.rows; };
  try {
    const log = await sql.all<{ seq: number; at: string; kind: string; detail_json: string; route: string | null; status: number | null; actor: string | null }>("SELECT seq, at, kind, detail_json, route, status, actor FROM security_log WHERE tenant_id = ? AND at >= ? ORDER BY seq DESC LIMIT ?", [tenantId, since, GUARD_ROWS_MAX + 1]);
    for (const r of whole("security_log", { rows: log.slice(0, GUARD_ROWS_MAX), cut: log.length > GUARD_ROWS_MAX })) {
      const e = securityLogEvent(tenantId, r); if (e) out.push(e);
    }
    // Those past the log's cap on strangers, from their counters: a full log never blinds a detector (./securityLog.ts).
    let left = GUARD_ROWS_MAX;
    for (const m of await missedEvents(sql, tenantId, since)) {
      for (let i = 0; i < Math.min(m.n, GUARD_MISSED_PER_COUNT) && left > 0; i++, left--) {
        const e = securityLogEvent(tenantId, { seq: 0, at: m.at, kind: m.kind, detail_json: JSON.stringify({ credential_id: m.credential }) });
        if (e) out.push({ ...e, id: `seclog-missed:${Date.parse(m.at) / 60_000}:${m.kind}:${m.credential ?? "none"}:${i}` });
      }
    }
  } catch { /* no security log yet */ }
  for (const r of whole("security_events", await db.upTo<{ id: string; at: string; kind: string; detail_json: string }>("security_events", { at: { op: ">=", v: since } }, { order: ["at", "id"], desc: true, max: GUARD_ROWS_MAX }))) {
    const e = securityEventEvent(tenantId, r); if (e) out.push(e);
  }
  try {
    for (const r of whole("audit_rows", await db.upTo<{ seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { ts: { op: ">=", v: since } }, { order: ["seq"], desc: true, max: GUARD_ROWS_MAX }))) {
      // A person's own acts are the security log's, under their id: the passkey in the ledger is that same person again.
      for (const e of auditRowEvents(tenantId, r)) { if (e.who?.startsWith("passkey:")) { delete e.who; delete e.act; } out.push(e); }
    }
  } catch { /* no synced rows */ }
  // What a person approved, in euros: the amount stands in the row of the payment, not in the log of the signature.
  const signed = out.filter((e) => e.act === "approve" && e.proposal), eur = await amountsOf(sql, tenantId, signed.map((e) => e.proposal!));
  for (const e of signed) { const x = eur.get(e.proposal!); if (x !== undefined) e.eur = x; }
  return out.filter((e) => e.tenant === tenantId);
}

// --- What it does: the port, tighten-only ----------------------------------------------------------------------------

/**
 * The guard's reach into a company's engine: its own hold on one payment (src/engine/host.ts guardHold), its freeze of one
 * payee (guardFreeze) and pause of one agent (guardPause), the lists of those (guardFrozen, guardPaused) and the alarm pause (alarmPause: armed on a critical alarm for at most an hour, lifted only on an owner's undo with the passkey), nothing else.
 * With it, a held payment does not run even when it was approved before the hold and waits out its cancel window: the
 * engine's beginExecution refuses it at the window's end, at a retry or a release.
 */
export type GuardEngine = (tenantId: string) => Pick<EngineApi, "guardHold" | "guardFreeze" | "guardFrozen" | "guardPause" | "guardPaused" | "alarmPause" | "status"> | undefined;
export interface GuardCloudEnv { sql: Sql; outbound?: Outbound | undefined; alerts?: AlertProviders | undefined; retryDelayMs?: number | undefined; origin?: string; engine?: GuardEngine | undefined }

/** What the engine holds until an owner's undo: a payee frozen, an agent paused. */
type Held = "freeze_payee" | "pause_agent";
/** Freezes a payee or pauses an agent in the company's engine, or ends that; throws unless the engine did. */
async function inEngine(env: GuardCloudEnv, tenant: string, held: Held, target: string, on: boolean, by: string): Promise<void> {
  const freeze = held === "freeze_payee", e = env.engine?.(tenant), what = freeze ? `${on ? "freeze" : "free"} the payee` : `${on ? "pause" : "resume"} the agent`;
  if (!e) throw new Error(`the engine is not reachable: it did not ${what}`);
  const r = freeze ? await e.guardFreeze({ payee: target, on, by }) : await e.guardPause({ agent: target, on, by });
  if (!r.ok) throw new Error(`the engine did not ${what}: ${r.reason}`);
}

/**
 * An active row for every payee the engine holds frozen (`frozen`, its keys) that has none (22 Dec): undone and then the
 * engine restored to before the undo, a restart between the undo's two steps, or a row that could not be written after the
 * freeze. Without one no owner could undo it. Asked when the engine opens (./engine/freezesKept.ts) and in every pass;
 * it only adds rows, once each, and frees nobody. `action` pause_agent: the same for the agents the engine holds paused.
 */
export async function rowsForFrozen(sql: Sql, tenantId: string, frozen: readonly string[], now: Date, action: Held = "freeze_payee", still?: () => Promise<readonly string[]>): Promise<string[]> {
  if (!frozen.length) return [];
  await guardTables(sql);
  const made: string[] = [];
  for (const payee of frozen) {
    const why = action === "freeze_payee" ? "frozen in the engine, with no freeze here to undo: this is the freeze an owner undoes" : "paused in the engine, with no pause here to undo: this is the pause an owner undoes";
    const r = await sql.run(`INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) SELECT ?, ?, ?, '${action}', ?, '${ENGINE_FROZEN}', ?, 'detector', 'active'
      WHERE NOT EXISTS (SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = '${action}' AND target = ? AND status = 'active')`, [tenantId, newId("ga"), now.toISOString(), payee, why, tenantId, payee]);
    if (r.changes) made.push(payee);
  }
  // An owner's undo may have finished since `frozen` was read: the engine is asked again, and a row it no longer holds is
  // closed at once, or the next pass would set again what the owner ended.
  if (made.length && still) {
    const holds = await still();
    for (const t of made.filter((x) => !holds.includes(x))) await sql.run(`UPDATE guard_actions SET status = 'done' WHERE tenant_id = ? AND action = '${action}' AND target = ? AND finding = '${ENGINE_FROZEN}' AND status = 'active'`, [tenantId, t]);
  }
  if (made.length) logEvent("warn", "guard_freeze_row_restored", { tenant: tenantId, payees: made.length });
  return made;
}

async function appendLog(sql: Sql, e: GuardLogEntry, now: Date): Promise<string> {
  // Two entries at once (a pass and an undo, two undos) both read the same last row: the second to write reads again.
  for (let left = 4; ; left--) {
    try { return await appendOnce(sql, e, now); } catch (x) { if (!left || !/unique|constraint/i.test(String((x as Error)?.message))) throw x; }
  }
}

async function appendOnce(sql: Sql, e: GuardLogEntry, now: Date): Promise<string> {
  const last = await sql.first<{ seq: number; row_hash: string }>("SELECT seq, row_hash FROM guard_log WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1", [e.tenant]);
  const seq = (last?.seq ?? 0) + 1, prev = last?.row_hash ?? GENESIS, at = now.toISOString();
  const row = { tenant: e.tenant, seq, at, kind: e.kind, action: e.action, target: e.target, finding: e.finding, why: e.why.slice(0, 500), origin: e.from ?? null };
  const hash = await sha256Hex(`${prev}|${JSON.stringify(row)}`);
  await sql.run("INSERT INTO guard_log (tenant_id, seq, at, kind, action, target, finding, why, origin, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [e.tenant, seq, at, e.kind, e.action, e.target, e.finding, row.why, row.origin, prev, hash]);
  return hash;
}

/** Whether a company's guard log still chains (each row's hash over the one before). */
export async function guardLogIntact(sql: Sql, tenantId: string): Promise<boolean> {
  await guardTables(sql);
  let prev = GENESIS;
  for (const r of await sql.all<{ seq: number; at: string; kind: string; action: string | null; target: string | null; finding: string | null; why: string; origin: string | null; prev_hash: string; row_hash: string }>(
    "SELECT seq, at, kind, action, target, finding, why, origin, prev_hash, row_hash FROM guard_log WHERE tenant_id = ? ORDER BY seq", [tenantId])) {
    const row = { tenant: tenantId, seq: r.seq, at: r.at, kind: r.kind, action: r.action, target: r.target, finding: r.finding, why: r.why, origin: r.origin };
    if (r.prev_hash !== prev || (await sha256Hex(`${prev}|${JSON.stringify(row)}`)) !== r.row_hash) return false;
    prev = r.row_hash;
  }
  return true;
}

// --- Telling the owners ------------------------------------------------------------------------------------------------

const languageOf = async (sql: Sql, tenantId: string): Promise<Lang> => ((await sql.first<{ language: string | null }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language === "en" ? "en" : "nl");

/** What came of a message: how many people or channels took it, and the owners (ids) whose own mail did not go. */
interface Told { told: number; missed: string[] }

/** The e-mail addresses of people who left (deactivated or erased) that nobody who still has access uses, in lower case. */
async function addressesOfLeavers(sql: Sql, tenantId: string): Promise<Set<string>> {
  const rows = await sql.all<{ email: string; gone: number }>(`SELECT LOWER(TRIM(u.email)) AS email, (u.erased_at IS NOT NULL OR pa.deactivated_at IS NOT NULL) AS gone
    FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? AND u.email IS NOT NULL`, [tenantId]);
  const here = new Set(rows.filter((r) => !r.gone).map((r) => r.email));
  return new Set(rows.filter((r) => r.gone && !here.has(r.email)).map((r) => r.email));
}

/**
 * One message to the company's alert targets and, with `owners`, to every owner's own e-mail address (./ownerNotice.ts).
 * Answers how many people or channels took it (an owner whose address is also a target counts once), and which owners'
 * own mail did not go. Someone who left the company gets none of it, at neither, so they never count. Never throws.
 */
async function tell(env: GuardCloudEnv, tenantId: string, m: { key: string; finding: GuardFinding; subject: string; text: string; owners: boolean }, now: Date): Promise<Told> {
  const { sql } = env, reached: string[] = [], missed: string[] = [];
  try {
    // Not readable: everybody is told rather than nobody.
    const not = await addressesOfLeavers(sql, tenantId).catch(() => new Set<string>());
    const ds = await dispatchGuardAlert({ sql, tenantId, now, out: env.outbound, providers: env.alerts, retryDelayMs: env.retryDelayMs ?? 0, origin: env.origin ?? "" }, { key: m.key, finding: m.finding.id, subject: m.subject, text: m.text, not, critical: m.finding.severity === "critical" });
    for (const d of ds) if (d.status === "sent") reached.push(`${d.channel}:${d.target}`);
    // Sent by a pass that stopped before it wrote that down.
    if (ds.some((d) => d.status === "duplicate")) for (const r of await new TenantDb(sql, tenantId).select<{ channel: string; target_mask: string }>("alert_deliveries", { event_key: `guard.alert|${m.key}`, status: "sent" })) reached.push(`${r.channel}:${r.target_mask}`);
  } catch (e) { logEvent("warn", "guard_alert_failed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  if (m.owners) {
    const r = await tellEveryOwner(env, tenantId, { kind: "guard.alert", actor: "purser-guard", detail: { finding: m.finding.kind, severity: m.finding.severity }, hook: "guard.alert", say: noLinks(m.text) }, now);
    // Shown addresses are masked, and two owners may look the same: each address reached above answers for one owner.
    const above = new Set(reached);
    for (const e of r.emails) if (e.status !== "sent") missed.push(e.owner); else if (!above.delete(`email:${e.to}`)) reached.push(`email:${e.to}`);
  }
  return { told: reached.length, missed };
}

/** The same message to these owners alone, whose own mail did not go before; answers how many took it now and who did not. One who left meanwhile, or has no address any more, is not tried again. */
async function tellMissed(env: GuardCloudEnv, tenantId: string, ids: readonly string[], m: { key: string; text: string }, now: Date): Promise<Told> {
  const email = env.alerts?.email, out: Told = { told: 0, missed: [] };
  if (!email) return { told: 0, missed: [...ids] };
  const owners = await env.sql.all<{ id: string; email: string }>(`SELECT u.id, u.email FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id
    WHERE u.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND u.email IS NOT NULL AND pa.deactivated_at IS NULL`, [tenantId]);
  for (const o of owners.filter((x) => ids.includes(x.id))) {
    let ok: boolean;
    try { ok = (await email.send({ to: o.email, subject: `[Purser] ${NOTICE_WORDS["guard.alert"]!}`, text: noLinks(m.text), idempotencyKey: `guard.missed|${tenantId}|${m.key}|${o.id}`, tenant: tenantId })).ok; } catch { ok = false; }
    if (ok) out.told++; else out.missed.push(o.id);
    logEvent(ok ? "info" : "warn", "guard_missed_owner_email", { tenant: tenantId, owner: o.id, status: ok ? "sent" : "failed" }, now);
  }
  return out;
}

/** The owners a message missed, as a row keeps them: only when it did reach somebody (one that reached nobody goes to everybody again). */
const missedOf = (t: Told | null): string | null => (t && t.told > 0 && t.missed.length ? JSON.stringify(t.missed) : null);

export function cloudPort(env: GuardCloudEnv, now: () => Date = () => new Date()): GuardPort {
  const { sql } = env;
  const restrict = async (tenant: string, action: GuardAction, target: string, a: { finding: string; why: string; from: string; severity?: string; since?: string }, now: Date, status: "active" | "done" = "active", told: Told | null = null) => {
    await sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status, severity, since, told, missed, first_at, tries) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [tenant, newId("ga"), now.toISOString(), action, target.slice(0, 120), a.finding.slice(0, 200), a.why.slice(0, 500), a.from, status, a.severity ?? null, a.since ?? null, told?.told ?? null, missedOf(told), told?.told ? now.toISOString() : null]);
  };
  return {
    async recent(tenant, since) {
      return sql.all<ActionRecord>("SELECT id, action, target, finding, status, at, undone_at, severity, told, tries, first_at, json_array_length(missed) AS missed FROM guard_actions WHERE tenant_id = ? AND (at >= ? OR status = 'active' OR undone_at >= ?) ORDER BY at", [tenant, since, since]);
    },
    async proposalWaiting(tenant, alarms) {
      if (await sql.first("SELECT 1 FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting'", [tenant])) return true;
      // One from before 24 December does not say what it was made on, so it answers nothing: asked once more.
      const answered = await sql.all<{ alarms: string | null }>("SELECT alarms FROM guard_proposals WHERE tenant_id = ? AND status = 'dismissed' ORDER BY at DESC LIMIT 100", [tenant]);
      return allAnswered(alarms, answered.map((r) => r.alarms));
    },
    async holdPayment(t, id, a) {
      // The engine first: a payment approved before the hold, waiting out its window, must not run when the window ends.
      const e = env.engine?.(t);
      if (e) { const r = await e.guardHold({ proposal_id: id, on: true, by: "purser-guard" }); if (!r.ok) throw new Error(`the engine did not hold it: ${r.reason}`); }
      await restrict(t, "hold_payment", id, a, now());
    },
    async pauseAgent(t, agent, a) {
      // The engine first, as for a freeze: it is what pays nothing alone while the Payer or the Checker is paused. Another
      // agent's pause stays the row the pay routes read (guardGate): it must not stop what the CFO signed.
      if (env.engine && isAloneAgent(agent)) await inEngine(env, t, "pause_agent", agent, true, "purser-guard");
      await restrict(t, "pause_agent", agent, a, now());
    },
    async freezePayee(t, payee, a) {
      // The engine first, as for a hold: it is what no payment passes. One it does not take is not reported as done: no
      // row, and the next pass freezes it again. Without engines here nothing pays; one that opens later reads the row
      // before it acts (./engine/freezesKept.ts).
      if (env.engine) await inEngine(env, t, "freeze_payee", payee, true, "purser-guard");
      await restrict(t, "freeze_payee", payee, a, now());
    },
    requireStepUp: (t, a) => restrict(t, "require_step_up", t, a, now()),
    async alertOwners(t, a, fs, o) {
      const clock = now(), lang = await languageOf(sql, t), out = { told: 0, missed: 0 };
      // The message a finding is tried again with: of the last day, told at least as severe, and it reached nobody (then it
      // goes to everybody again) or missed an owner (then to that owner alone). An older one, or a cap nobody read yet, is no
      // retry but a new message: to everybody, in a row of its own that counts from the start.
      const cap = a.target === CAP_ALERT, numbered = (o?.capped ?? 0) > 0;
      type Before = { id: string; target: string; finding: string; severity: GuardSeverity | null; told: number | null; tries: number | null; missed: string | null; at: string; first_at: string | null };
      const before = (await sql.all<Before>("SELECT id, target, finding, severity, told, tries, missed, at, first_at FROM guard_actions WHERE tenant_id = ? AND action = 'alert_owners' AND (told = 0 OR missed IS NOT NULL) ORDER BY at DESC, rowid DESC", [t])).filter((r) => ofTheLastDay(r, clock));
      const rowOf = (f: GuardFinding) => before.find((r) => r.finding === f.id.slice(0, 200) && atLeast(r.severity ?? f.severity, f.severity) 
        // A cap that nobody read is answered only by a message with the number; without one the finding gets its own row.
        && (cap ? r.target === CAP_ALERT && !r.missed : r.target !== CAP_ALERT || !!r.missed || numbered));
      const partly = (f: GuardFinding) => !!rowOf(f)?.missed;
      for (const group of [fs.filter((f) => !partly(f)), fs.filter(partly)]) {
        if (!group.length) continue;
        const again = partly(group[0]!), rows = group.map(rowOf).filter((r) => r !== undefined);
        // Who was missed reads the number too when it was in the message they missed.
        const m = ownerMessage(await factsOf(sql, t, group, clock), lang, { capped: again && !rows.some((r) => r.target === CAP_ALERT) ? 0 : o?.capped ?? 0 });
        // The try this is, in the key: a target the last try did not reach is asked again, one it did is never asked twice.
        const what = (await sha256Hex(group.map((f) => `${f.id}|${f.severity}`).sort().join("\n"))).slice(0, 24);
        const key = `${what}|${clock.toISOString().slice(0, 10)}|${Math.max(0, ...rows.map((r) => r.tries ?? 0)) + 1}${cap ? "|cap" : ""}${again ? `|${rows[0]!.first_at ?? rows[0]!.at}` : ""}`;
        const r = again
          ? await tellMissed(env, t, [...new Set(rows.flatMap((x) => JSON.parse(x.missed!) as string[]))], { key, text: m.text }, clock)
          : await tell(env, t, { key, finding: group[0]!, ...m, owners: group.some((f) => atLeast(f.severity, "high")) }, clock);
        // After the sending, so the record is what came of it: one row for each finding, the same row when it is tried again.
        for (const f of group) {
          const row = rowOf(f), told = { told: r.told + (again ? row?.told ?? 0 : 0), missed: r.missed };
          if (row) await sql.run("UPDATE guard_actions SET told = ?, missed = ?, tries = tries + 1, at = ?, first_at = COALESCE(first_at, ?), severity = ? WHERE tenant_id = ? AND id = ?", [told.told, missedOf(told), clock.toISOString(), told.told ? clock.toISOString() : null, f.severity, t, row.id]);
          else await restrict(t, "alert_owners", a.target, { finding: f.id, why: f.summary, from: a.from, severity: f.severity, ...(f.since ? { since: f.since } : {}) }, clock, "done", told);
        }
        out.told += r.told;
        // One that reached nobody at all missed nobody in particular: it goes to everybody again.
        if (again || r.told) out.missed += r.missed.length;
      }
      return out;
    },
    async openIncident(t, a, f, tri) {
      const clock = now();
      await restrict(t, "open_incident", a.target, a, clock, "done");
      // One incident for as long as it goes on; quiet for a day, then again, is another (24 Dec: it was one for ever).
      if ((await goingOn(sql, t, clock)).some((i) => i.finding === f.id)) return noteIncidents(sql, t, [f], clock);
      const inc = tri?.incidents.find((i) => i.finding_ids.includes(f.id));
      await sql.run("INSERT OR IGNORE INTO guard_incidents (tenant_id, id, at, finding, kind, severity, title, explanation, source, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [t, `gi_${(await sha256Hex(`${t}|${f.id}|${clock.toISOString()}`)).slice(0, 24)}`, clock.toISOString(), f.id, f.kind, f.severity, (inc?.title ?? f.summary).slice(0, 160), (inc?.explanation ?? f.summary).slice(0, 1200), inc ? "triage" : "detector", f.at]);
    },
    async pausePayments(t, f) {
      // The alarm pause in the company's engine (src/engine/host.ts alarmPause, src/policy/alarmPause.ts): every payment
      // paused for at most an hour, never extended, at most three times a day. An active row here is what an owner
      // undoes with a fresh passkey assertion (undoGuard below); the CFO's emergency stop stays the proposal that follows.
      const e = env.engine?.(t);
      if (!e) return "unavailable";
      const clock = now();
      // The newest event that makes the finding critical (the canary trip, not the cheap flags beside it).
      const alarmAt = f.alarm_at ?? f.at;
      let r: Awaited<ReturnType<typeof e.alarmPause>>;
      try { r = await e.alarmPause({ op: "arm", trigger: f.kind, alarm_at: alarmAt, finding: f.id, reason: `Sentinel Guard: ${f.summary}`.slice(0, 300) }); } catch { return "unavailable"; }
      if (!r.ok || r.outcome === "lifted" || r.outcome === "not_standing") return "unavailable";
      if (r.outcome === "armed" || r.outcome === "limited") {
        // Once per pause, and once per limit window (the engine's window end): the row of the message says it was sent.
        const key = r.outcome === "armed" ? `alarm_pause|armed|${r.pause_id ?? alarmAt}` : `alarm_pause|limited|${r.until ?? alarmAt}`;
        try {
          if (!(await sql.first("SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = 'alert_owners' AND target = ?", [t, key.slice(0, 120)]))) {
            const [facts] = await factsOf(sql, t, [f], clock), lang = await languageOf(sql, t);
            if (r.outcome === "armed") facts!.stopped.allUntil = timeOf(r.until ?? new Date(clock.getTime() + 3_600_000).toISOString()); else facts!.stopped.limited = true;
            const m = ownerMessage([facts!], lang, r.outcome === "armed" ? { allStopped: true } : { notStopped: true });
            const told = await tell(env, t, { key, finding: f, ...m, owners: true }, clock);
            // This message told the finding too: with nobody reached the pass tells it again (src/guard/guard.ts untold).
            await restrict(t, "alert_owners", key, { finding: f.id, why: f.summary, from: "detector", severity: f.severity, ...(f.since ? { since: f.since } : {}) }, clock, "done", told);
          }
        } catch (x) { logEvent("warn", "guard_alert_failed", { tenant: t, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
      }
      // The row an owner undoes; after the alert, so a failed insert never keeps the owner from being told.
      if (r.outcome === "armed" && r.pause_id) {
        try { await restrict(t, "alarm_pause" as GuardAction, r.pause_id, { finding: f.id, why: `every payment paused until ${r.until ?? "an hour from now"} (${f.kind})`, from: "detector", severity: f.severity, ...(f.since ? { since: f.since } : {}) }, clock); }
        catch (x) { logEvent("error", "guard_alarm_pause_row_failed", { tenant: t, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
      }
      return r.outcome;
    },
    async proposeEmergencyStop(t, p) {
      await sql.run("INSERT INTO guard_proposals (tenant_id, id, at, kind, finding, why, status, alarms) VALUES (?, ?, ?, 'emergency_stop', ?, ?, 'waiting', ?)", [t, newId("gp"), now().toISOString(), p.finding.slice(0, 200), p.why.slice(0, 500), JSON.stringify(p.alarms)]);
    },
    async log(e, at) {
      const h = await appendLog(sql, e, at);
      await new TenantDb(sql, e.tenant).apply([new TenantDb(sql, e.tenant).insert("security_events", { id: newId("se"), at: at.toISOString(), kind: e.kind, actor: "purser-guard",
        detail_json: JSON.stringify({ action: e.action, target: e.target, finding: e.finding, why: e.why.slice(0, 300), from: e.from ?? null, log_hash: h.slice(0, 16) }) })]);
      logEvent(e.kind === "guard.refused" ? "warn" : "info", e.kind, { tenant: e.tenant, action: e.action, finding: e.finding }, at);
      return h;
    },
  };
}

// --- The model, through the Worker's existing Messages client ------------------------------------------------------

/** The triage asked through Ask Purser's client (./ask/model.ts), on the guard's model; the tool's input is the answer. */
export function askTriage(model: AskModel): TriageAsk {
  return async (req) => {
    const s = model({ model: req.model, system: req.system, maxTokens: req.maxTokens, tools: [req.tool], toolChoice: "auto", messages: [{ role: "user", content: req.prompt }] });
    // The answer is the tool call; the text is read through only so the round completes.
    let chars = 0;
    for await (const piece of s.text) chars += piece.length;
    void chars;
    const end = await s.done();
    const call = (end.content ?? []).find((b) => b.type === "tool_use" && b.name === req.tool.name);
    return { model: req.model, input: call ? call.input : null, ...(call ? {} : { note: "the model did not call submit_triage" }) };
  };
}

/**
 * Triage only when a company's findings changed since its last triage, and at most GUARD_TRIAGE_PER_HOUR an hour; never
 * for a company that turned Claude off, nor for a sandbox company (its budget is for its invoices, and this call is outside it), or whose choice cannot be read: its findings stay with code's own detectors.
 */
function mayTriage(sql: Sql, now: Date) {
  return async (tenant: string, findings: readonly GuardFinding[]): Promise<boolean> => {
    const hash = await sha256Hex(findings.map((f) => `${f.id}|${f.severity}|${f.count}`).sort().join("\n"));
    const last = await sql.first<{ findings_hash: string }>("SELECT findings_hash FROM guard_runs WHERE tenant_id = ? AND triaged = 1 ORDER BY at DESC LIMIT 1", [tenant]);
    const hour = await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM guard_runs WHERE tenant_id = ? AND triaged = 1 AND at >= ?", [tenant, new Date(now.getTime() - 3_600_000).toISOString()]);
    const go = last?.findings_hash !== hash && (hour?.n ?? 0) < GUARD_TRIAGE_PER_HOUR && !(await companyClaudeOff(sql, tenant)) && !((m) => m?.sandbox && !m.pilot)(await companyMode(sql, tenant));
    await sql.run("INSERT OR REPLACE INTO guard_runs (tenant_id, at, findings_hash, triaged) VALUES (?, ?, ?, ?)", [tenant, now.toISOString(), hash, go ? 1 : 0]);
    return go;
  };
}

// --- The cron ---------------------------------------------------------------------------------------------------------

// An incident goes on while its newest evidence is less than a day old: the window the detectors read.
type Going = { id: string; finding: string; severity: GuardSeverity; last_at: string; source: string };
const goingOn = (sql: Sql, tenantId: string, now: Date) => sql.all<Going>("SELECT id, finding, severity, COALESCE(last_at, at) AS last_at, source FROM guard_incidents WHERE tenant_id = ? AND COALESCE(last_at, at) >= ?", [tenantId, new Date(now.getTime() - GUARD_WINDOW_HOURS * 3_600_000).toISOString()]);
/** Writes the newest evidence of these findings, and the worst they have been, into the incidents that go on. */
async function noteIncidents(sql: Sql, tenantId: string, fs: readonly GuardFinding[], now: Date): Promise<void> {
  if (!fs.length) return;
  for (const i of await goingOn(sql, tenantId, now)) {
    const f = fs.find((x) => x.id === i.finding);
    if (!f) continue;
    const worse = !atLeast(i.severity, f.severity);
    if (f.at <= i.last_at && !worse) continue;
    await sql.run("UPDATE guard_incidents SET last_at = ?, severity = ? WHERE tenant_id = ? AND id = ?", [f.at > i.last_at ? f.at : i.last_at, worse ? f.severity : i.severity, tenantId, i.id]);
    if (worse && i.source === "detector") await sql.run("UPDATE guard_incidents SET title = ?, explanation = ? WHERE tenant_id = ? AND id = ?", [f.summary.slice(0, 160), f.summary.slice(0, 1200), tenantId, i.id]);
  }
}

export interface GuardCronResult { report: PassReport; canary: CanaryResult | null; drift: Alarm[]; tenants: number; /** Companies whose turn ended in an error: the next pass looks at them again. */ failed: string[] }

/** One pass: the canary when due, the drift check, then each active company's guard in its turn. One company's error is logged and ends only its own turn. */
export async function guardCron(env: GuardCloudEnv & { askModel?: AskModel | null; modelSetting?: string | undefined }, now: Date): Promise<GuardCronResult> {
  await guardTables(env.sql);
  const port = cloudPort(env, () => now);
  let canary: CanaryResult | null = null;
  const last = (await env.sql.first<{ at: string }>("SELECT at FROM guard_canaries WHERE tenant_id = ? ORDER BY at DESC LIMIT 1", [CANARY_TENANT]))?.at ?? null;
  if (canaryDue(last, now)) {
    canary = runCanary(now);
    await env.sql.run("INSERT OR REPLACE INTO guard_canaries (tenant_id, at, detected, note) VALUES (?, ?, ?, ?)", [CANARY_TENANT, canary.at, canary.detected ? 1 : 0, canary.note]);
  }
  const history = (await env.sql.all<{ at: string; detected: number }>("SELECT at, detected FROM guard_canaries WHERE tenant_id = ? ORDER BY at", [CANARY_TENANT])).map((h) => ({ at: h.at, detected: h.detected === 1 }));
  const drift = guardCanaryMissed(canaryMissed(history, now));
  // A guard that stops seeing a known attack is a platform integrity alarm (the security log's integrity rule raises it at one).
  // Named by the last canary it did see: one alarm for each time it stops seeing them, repeated daily while it stands.
  if (drift.length) await recordFinding(env.sql, { tenant: "platform", what: "guard_canary_missed", key: { last_seen: history.filter((h) => h.detected).at(-1)?.at ?? null }, event: { kind: "integrity.alarm", tenant: null, actor: "purser-guard", detail: { what: "guard_canary_missed", why: drift[0]!.detail.slice(0, 200) } } }, now);

  const m = guardModel(env.modelSetting, now), ask = env.askModel ? askTriage(env.askModel) : null;
  const report: PassReport = { at: now.toISOString(), tenants: [], synthetic: [], note: ask ? null : "no API key: detectors alone, no triage" };
  const tenants = nextTurn(await activeTenants(env.sql, now), await kept(env.sql, TURN_ROW)), failed: string[] = [];
  for (const [i, t] of tenants.entries()) {
    try {
      const started = (await env.sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [t]))?.created_at ?? null;
      // Not readable: the other detectors go on without it.
      const usual = await baselinesOf(env.sql, t, now).catch((e: unknown) => { logEvent("warn", "guard_baselines_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); return null; });
      const r = await guardPass(port, await tenantEvents(env.sql, t, now), now, { ask, startedAt: () => started, baselines: () => usual, model: m.model, mayTriage: mayTriage(env.sql, now) });
      report.tenants.push(...r.tenants);
      for (const x of r.tenants) await noteIncidents(env.sql, x.tenant, x.findings, now);
    } catch (e) { failed.push(t); logEvent("error", "guard_company_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
    // An alarm pause the engine no longer holds (it ended by itself, or was lifted) is closed: nothing to undo.
    try { await closeEndedPauses(env.sql, env.engine, t); } catch { /* the row stays active; the next pass asks again */ }
    // A payee frozen in the engine that no row here says: it gets one, or no owner could undo it.
    // And the other way round: a freeze or a pause that stands here and not in the engine is set there again.
    try {
      const e = env.engine?.(t);
      if (e) {
        const held = { freeze_payee: await e.guardFrozen(), pause_agent: await e.guardPaused() };
        await rowsForFrozen(env.sql, t, held.freeze_payee, now, "freeze_payee", () => e.guardFrozen());
        await rowsForFrozen(env.sql, t, held.pause_agent, now, "pause_agent", () => e.guardPaused());
        for (const r of await env.sql.all<{ action: Held; target: string }>("SELECT DISTINCT action, target FROM guard_actions WHERE tenant_id = ? AND action IN ('freeze_payee', 'pause_agent') AND status = 'active'", [t]))
          if (!held[r.action].includes(r.target) && (r.action === "freeze_payee" || isAloneAgent(r.target))) {
            // One the engine refuses keeps none of the others from being set.
            try { await inEngine(env, t, r.action, r.target, true, "purser-guard"); } catch (x) { logEvent("warn", "guard_set_again_failed", { tenant: t, action: r.action, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
          }
      }
    }
    catch (e) { logEvent("warn", "guard_frozen_read_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
    // Every so often, not after each: where the next pass starts when this one is cut off.
    if (i % 25 === 24 || i === tenants.length - 1) await keep(env.sql, TURN_ROW, t);
  }
  report.tenants.sort((a, b) => (a.tenant < b.tenant ? -1 : 1));
  // The heartbeat: this pass came to its end, and for more than half of its companies without an error. A turn that found
  // nothing counts as finished. How many failed is kept beside it: one company the guard fails for again and again is
  // not guarded, and must not hide behind the others.
  await keep(env.sql, FAILED_ROW, String(failed.length));
  if (!failed.length || failed.length * 2 < tenants.length) await keep(env.sql, HEARTBEAT_ROW, now.toISOString());
  if (m.note) report.note = [report.note, m.note].filter(Boolean).join("; ");
  return { report, canary, drift, tenants: tenants.length, failed };
}

/**
 * Closes this company's alarm-pause rows whose pause the engine no longer holds (status done). The engine alone says
 * whether a pause stands (never this Worker's clock): with no engine, or none that answers, nothing is closed.
 */
export async function closeEndedPauses(sql: Sql, engine: GuardEngine | undefined, tenantId: string): Promise<void> {
  const rows = await sql.all<{ id: string; target: string }>("SELECT id, target FROM guard_actions WHERE tenant_id = ? AND action = 'alarm_pause' AND status = 'active'", [tenantId]);
  const e = rows.length ? engine?.(tenantId) : undefined;
  if (!e) return;
  const standing = (await e.status()).alarm_pause?.id ?? null;
  for (const r of rows) if (r.target !== standing) await sql.run("UPDATE guard_actions SET status = 'done' WHERE tenant_id = ? AND id = ? AND status = 'active'", [tenantId, r.id]);
}

// --- The gate on the routes that approve, release or pay ----------------------------------------------------------

/** The engine's agents that may pay within the limit to pay alone: a pause of one stops the pay route. */
export const PAYING_AGENTS: ReadonlySet<string> = new Set(["payer", "treasury"]);

export type GateRoute = "approve" | "release" | "pay" | "batch";
export type GateAnswer = { status: 423; code: "guard_hold" | "guard_payee_frozen" | "guard_agent_paused"; error: string } | { status: 403; code: "step_up_required"; error: string } | null;

/** This company's active restrictions. */
export async function activeRestrictions(sql: Sql, tenantId: string): Promise<{ action: GuardAction; target: string; id: string }[]> {
  await guardTables(sql);
  return sql.all("SELECT id, action, target FROM guard_actions WHERE tenant_id = ? AND status = 'active'", [tenantId]);
}

/** What the gate reads of a proposal (cloud/src/engine/api.ts ProposalView). */
export type GateProposal = Pick<ProposalView, "id" | "kind" | "payees" | "payee_frozen" | "loosens">;

/**
 * Whether the guard stops this call, and why. Tightens only: it can refuse, never allow what the route would refuse.
 * A policy change that only tightens (the emergency stop, a pause, a lower limit) is never gated, so the guard never
 * stands in the way of stopping money. A policy change that loosens (`loosens` not false: unknown counts as loosening)
 * is held to an active require_step_up, as an approval is; the payment restrictions (a hold, a frozen payee, a paused
 * agent) name payments, not policy, and do not apply to it. `fresh` says whether the session carries a fresh passkey
 * assertion (./stepUp.ts freshPasskey with signIn false), for a step-up the guard asked for. A frozen payee is matched on
 * the payee names of the signed terms (ProposalView.payees, a batch's lines included), never on the facts shown, and on
 * what the engine says of them (payee_frozen: other spellings and its accounts too).
 */
export async function guardGate(sql: Sql, tenantId: string, a: { route: GateRoute; proposal?: GateProposal | null; fresh: () => Promise<boolean> }): Promise<GateAnswer> {
  if (a.proposal?.kind === "policy_change" && a.proposal.loosens === false) return null;
  const rs = await activeRestrictions(sql, tenantId);
  if (!rs.length && !a.proposal?.payee_frozen) return null;
  if (a.proposal?.kind === "policy_change") {
    if ((a.route === "approve" || a.route === "release") && rs.some((r) => r.action === "require_step_up") && !(await a.fresh())) {
      return { status: 403, code: "step_up_required", error: "Sentinel Guard asks for a fresh Face ID check of this session before a change that loosens the policy: confirm it, then approve again" };
    }
    return null;
  }
  const undo = "an owner reviews it in Security and undoes it with the passkey";
  if (a.route === "pay" || a.route === "batch") {
    const p = rs.find((r) => r.action === "pause_agent" && PAYING_AGENTS.has(r.target));
    if (p) return { status: 423, code: "guard_agent_paused", error: `Sentinel Guard paused the ${p.target} agent; nothing is filed or paid alone until ${undo}` };
  }
  if (a.proposal) {
    if (rs.some((r) => r.action === "hold_payment" && r.target === a.proposal!.id)) return { status: 423, code: "guard_hold", error: `Sentinel Guard holds this payment; ${undo}` };
    const frozen = new Set(rs.filter((r) => r.action === "freeze_payee").map((r) => r.target));
    if (a.proposal.payee_frozen || a.proposal.payees.some((n) => frozen.has(payeeKey(n) ?? ""))) return { status: 423, code: "guard_payee_frozen", error: `Sentinel Guard froze this payee; ${undo}` };
  }
  if ((a.route === "approve" || a.route === "release") && rs.some((r) => r.action === "require_step_up") && !(await a.fresh())) {
    return { status: 403, code: "step_up_required", error: "Sentinel Guard asks for a fresh Face ID check of this session before the next approval: confirm it, then approve again" };
  }
  return null;
}

// --- What the owner sees, and undo ---------------------------------------------------------------------------------

export interface GuardView {
  model: string;
  triage: "on" | "off";
  incidents: { id: string; at: string; finding: string; kind: string; severity: string; title: string; explanation: string; source: string }[];
  actions: { id: string; at: string; action: string; target: string; finding: string; why: string; origin: string; status: string; undone_by: string | null; undone_at: string | null }[];
  proposals: { id: string; at: string; kind: string; finding: string; why: string; status: string }[];
  canary: { last_at: string | null; detected: boolean | null; drift: Alarm[] };
  log_intact: boolean;
  /** The same in the owner's words (./guardFacts.ts): one for each finding with something that still stands, or with an incident of the last seven days. */
  cases: GuardCase[];
}

/** One company's guard, for its signed-in owner: read only. */
export async function guardView(sql: Sql, tenantId: string, now: Date, o: { triage: boolean; modelSetting?: string | undefined }): Promise<GuardView> {
  await guardTables(sql);
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const history = (await sql.all<{ at: string; detected: number }>("SELECT at, detected FROM guard_canaries WHERE tenant_id = ? ORDER BY at", [CANARY_TENANT])).map((h) => ({ at: h.at, detected: h.detected === 1 }));
  const lastCanary = history.at(-1) ?? null;
  return {
    cases: await casesOf(sql, tenantId, since),
    model: guardModel(o.modelSetting, now).model, triage: o.triage && !(await companyClaudeOff(sql, tenantId)) ? "on" : "off",
    incidents: await sql.all("SELECT id, at, finding, kind, severity, title, explanation, source FROM guard_incidents WHERE tenant_id = ? AND at >= ? ORDER BY at DESC LIMIT 50", [tenantId, since]),
    // What still stands comes first: it ends only by an owner's undo, so newer actions never push it off the list.
    actions: await sql.all("SELECT id, at, action, target, finding, why, origin, status, undone_by, undone_at FROM guard_actions WHERE tenant_id = ? AND (at >= ? OR status = 'active') ORDER BY status = 'active' DESC, at DESC LIMIT 100", [tenantId, since]),
    proposals: await sql.all("SELECT id, at, kind, finding, why, status FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting' ORDER BY at DESC", [tenantId]),
    canary: { last_at: lastCanary?.at ?? null, detected: lastCanary ? lastCanary.detected : null, drift: guardCanaryMissed(canaryMissed(history, now)) },
    log_intact: await guardLogIntact(sql, tenantId),
  };
}

/** How long a company's only owner waits before letting go what a takeover stopped: as long as a new approval key waits (./engine/routes.ts COOLING_OFF_HOURS). */
export const LIFT_WAIT_HOURS = 72;
/** How long when the owner who should look lost their access and nobody gives it back, counted from when they, the CFO and every owner were told (24 Dec). */
export const LIFT_LONG_WAIT_HOURS = 30 * 24;
/** The findings that say a person's own access may be stolen. */
const OF_A_PERSON: ReadonlySet<string> = new Set(["account-takeover", "alert-silencing"]);

type Said = { at: string; actor: string; kind: string; detail_json: string };
const detailOf = (e: Said): Record<string, unknown> => { try { return (JSON.parse(e.detail_json) ?? {}) as Record<string, unknown>; } catch { return {}; } };
/** Whose access an event is about: the person or owner it names, else whoever did it. */
const aboutWhom = (e: Said): unknown => { const d = detailOf(e); return d.person ?? d.owner ?? e.actor; };
/** Events that may give someone a way into a person's sign-in or approval. */
const NEW_ACCESS = ["passkey.enrolled", "identity.linked", "approval_key.added", "approval_key.replaced", "recovery.completed"];
/** A corrected name is none; a corrected e-mail address may be: the notices go there. */
const givesAccess = (e: Said): boolean => NEW_ACCESS.includes(e.kind) || (e.kind === "person.contact_corrected" && String(detailOf(e).fields ?? "email").split(",").includes("email"));
const MOVES = ["person.deactivated", "person.reactivated", "person.role_changed"];

/** One owner (or CFO), now or earlier, as the rule below sees them. */
interface PersonThen { id: string; /** Had the role when it began, with access and a passkey. */ then: boolean; now: boolean; /** Has a passkey now. */ passkey: boolean; newAccess: boolean; /** Who took their access since, and when: null when nobody did, "" when it is not known. */ takenBy: string | null; takenAt: string | null }

/**
 * The company's people who hold this role now or held it at `began` (made before it), read back from the changes since.
 * Somebody who never had a passkey could not sign in with one then, so they are nobody to wait for. Their passkeys of now
 * do not say that alone: one taken away since counts too, also when the record does not say whose it was.
 */
async function peopleSince(sql: Sql, t: string, began: string, role: "owner" | "cfo" = "owner"): Promise<PersonThen[]> {
  const kinds = [...MOVES, ...NEW_ACCESS, "person.contact_corrected"];
  const since = await sql.all<Said>(`SELECT at, actor, kind, detail_json FROM security_events WHERE tenant_id = ? AND at >= ? AND kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY at, rowid`, [t, began, ...kinds]);
  const people = await sql.all<{ id: string; role: string; created_at: string; erased_at: string | null; deactivated_at: string | null }>(`SELECT u.id, u.role, u.created_at, u.erased_at, pa.deactivated_at
    FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? AND (u.erased_at IS NULL OR u.erased_at >= ?)`, [t, began]);
  const passkeys = new Map((await sql.all<{ user_id: string; first: string }>("SELECT user_id, MIN(created_at) AS first FROM credentials WHERE tenant_id = ? GROUP BY user_id", [t])).map((k) => [k.user_id, k.first]));
  const removed = new Set((await sql.all<Said>("SELECT at, actor, kind, detail_json FROM security_log WHERE tenant_id = ? AND at >= ? AND kind = 'passkey.removed'", [t, began])).map((e) => detailOf(e).person ?? "unknown"));
  return people.map((u) => {
    const mine = since.filter((e) => aboutWhom(e) === u.id), moves = mine.filter((e) => MOVES.includes(e.kind));
    const change = moves.find((e) => e.kind === "person.role_changed"), access = moves.find((e) => e.kind !== "person.role_changed");
    const now = u.role === role && !u.erased_at && !u.deactivated_at, first = passkeys.get(u.id);
    const hadRole = (change ? detailOf(change).from : u.role) === role, wasActive = access ? access.kind === "person.deactivated" : !u.deactivated_at;
    // An erasure and a recovery take the older passkeys away as well.
    const hadPasskey = (first !== undefined && first < began) || !!u.erased_at || removed.has(u.id) || removed.has("unknown") || mine.some((e) => e.kind === "recovery.completed");
    const taking = moves.filter((e) => e.kind === "person.deactivated" || (e.kind === "person.role_changed" && detailOf(e).from === role)).at(-1);
    return { id: u.id, then: u.created_at < began && hadRole && wasActive && hadPasskey, now, passkey: first !== undefined, newAccess: mine.some(givesAccess),
      takenBy: now ? null : u.erased_at ? "" : taking?.actor ?? "", takenAt: now ? null : u.erased_at ?? taking?.at ?? null };
  }).filter((o) => o.then || o.now);
}

/**
 * What the rule below reads: the events from a day before the stop until now that can make or follow a takeover, and no
 * others, so that a busy company's rows do not push them out. A payment matters only to the hold on it, and in the first
 * week (src/guard/detectors.ts FIRST_WEEK_MS). `full`: there were more than GUARD_ROWS_MAX of one sort, so nobody knows.
 */
async function eventsBehind(sql: Sql, t: string, row: { at: string; action: string; target: string }, started: string | null): Promise<{ events: GuardEvent[]; full: boolean }> {
  const since = new Date(Date.parse(row.at) - GUARD_WINDOW_HOURS * 3_600_000).toISOString(), kinds = [...SIGNALS.takeover, ...SIGNALS.silencing, ...SIGNALS.bankChange, ...SIGNALS.newPayee], marks = kinds.map(() => "?").join(", ");
  const held = row.action === "hold_payment" ? row.target : null, begun = started ? new Date(Date.parse(started) + FIRST_WEEK_MS + FOLLOW_MS).toISOString() : "";
  const log = await sql.all<Parameters<typeof securityLogEvent>[1]>(`SELECT seq, at, kind, detail_json, route, status FROM security_log WHERE tenant_id = ? AND at >= ? AND kind IN (${marks}) ORDER BY seq DESC LIMIT ?`, [t, since, ...kinds, GUARD_ROWS_MAX + 1]);
  const said = await sql.all<Parameters<typeof securityEventEvent>[1]>(`SELECT id, at, kind, detail_json FROM security_events WHERE tenant_id = ? AND at >= ? AND LOWER(kind) IN (${marks}) ORDER BY at DESC LIMIT ?`, [t, since, ...kinds, GUARD_ROWS_MAX + 1]);
  const audited = await sql.all<Parameters<typeof auditRowEvents>[1]>(`SELECT seq, ts, actor, event, subject, payload_json FROM audit_rows WHERE tenant_id = ? AND ts >= ? AND LOWER(event) IN (${marks}) ORDER BY seq DESC LIMIT ?`, [t, since, ...kinds, GUARD_ROWS_MAX + 1]);
  const paid = await sql.all<Parameters<typeof auditRowEvents>[1]>(`SELECT seq, ts, actor, event, subject, payload_json FROM audit_rows WHERE tenant_id = ? AND ts >= ? AND LOWER(event) IN (${SIGNALS.payment.map(() => "?").join(", ")})
    AND (ts < ? OR subject = ? OR instr(payload_json, ?) > 0) ORDER BY seq DESC LIMIT ?`, [t, since, ...SIGNALS.payment, begun, held, held, GUARD_ROWS_MAX + 1]);
  const events = [...log.map((r) => securityLogEvent(t, r)), ...said.map((r) => securityEventEvent(t, r)), ...[...audited, ...paid].flatMap((r) => auditRowEvents(t, r))];
  return { events: events.filter((e): e is GuardEvent => e?.tenant === t), full: [log, said, audited, paid].some((x) => x.length > GUARD_ROWS_MAX) };
}

/**
 * The way out when nobody else can look: an owner may LIFT_LONG_WAIT_HOURS after everybody was told, never before. The
 * first owner who asks starts it. Told are every owner, the CFOs and the owners who lost their access since (`gone`), at
 * their own address. When one who lost their access could not be told, or none of the others, it does not start and the
 * next try tells again; somebody without an address is not waited for. It starts afresh when somebody's access was taken after it (`since`), so nothing is gained by giving it
 * back for a while. The start is a row of the company's own events, for every owner to read.
 */
async function afterLongWait(env: GuardCloudEnv, t: string, id: string, by: string, since: string, gone: readonly string[], lang: Lang, now: Date, words: (until: string | null) => string): Promise<string | null> {
  const { sql } = env, email = env.alerts?.email;
  const begun = (await sql.all<Said>("SELECT at, actor, kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'guard.lift_wait' AND at >= ? ORDER BY at", [t, since])).find((e) => detailOf(e).id === id);
  const until = (from: string) => new Date(Date.parse(from) + LIFT_LONG_WAIT_HOURS * 3_600_000).toISOString();
  if (begun) return now.toISOString() >= until(begun.at) ? null : words(timeOf(until(begun.at)));
  if (!email) return words(null);
  const from = now.toISOString(), say = noLinks(liftWaitMail(lang, timeOf(until(from))));
  const owners = (await tellEveryOwner(env, t, { kind: "guard.lift_wait", actor: by, detail: { id }, hook: "guard.lift_wait", event: false, say }, now)).emails;
  const others = (await sql.all<{ id: string; email: string; role: string; off: string | null }>(`SELECT u.id, u.email, u.role, pa.deactivated_at AS off FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id
    WHERE u.tenant_id = ? AND u.erased_at IS NULL AND u.email IS NOT NULL`, [t])).filter((u) => (u.role === "cfo" && !u.off) || (gone.includes(u.id) && !owners.some((o) => o.owner === u.id)));
  const told = new Map(owners.map((o) => [o.owner, o.status === "sent"]));
  for (const u of others) {
    let ok: boolean;
    try { ok = (await email.send({ to: u.email, subject: `[Purser] ${NOTICE_WORDS["guard.lift_wait"]!}`, text: say, idempotencyKey: `guard.lift_wait|${t}|${id}|${from}|${u.id}`, tenant: t, waits: true })).ok; } catch { ok = false; }
    told.set(u.id, ok);
  }
  told.delete(by);
  if ([...told].some(([u, ok]) => !ok && gone.includes(u)) || (told.size > 0 && ![...told.values()].some(Boolean))) return words(null);
  await sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'guard.lift_wait', ?, ?)", [t, newId("se"), from, by, JSON.stringify({ id, until: until(from), told: [...told].filter(([, ok]) => ok).map(([u]) => u).join(" ") })]);
  return words(timeOf(until(from)));
}

/**
 * Why this person may not let go what the guard stopped; null: they may (24 Dec). What a takeover or silenced alerts
 * stopped is let go by another owner: one when it began, with a passkey then, not the one who did it or got the access,
 * and with no new way into their own account since (a corrected name is none). That there was such an owner is read as of
 * when it began, so nobody makes themselves the only one by a change to another. Who is in it is read from the first event
 * behind the stop (from a day before it) that is about an owner, never from a later one: an owner who is only in a later
 * finding (their own new key, say, and then the same supplier again) is still another owner, and the first person gains
 * nothing by it.
 *   - got a new way in since, or is in a later finding: that owner may after LIFT_WAIT_HOURS from the stop, nobody else;
 *   - lost their access to somebody else: they may once they have it back; else a CFO since before it began whose access
 *     is the same and who is not in it, at once; else an owner after the long wait (afterLongWait);
 *   - left by themselves, or there never was one: an owner of the company after LIFT_WAIT_HOURS.
 * The company's very first approval key, added in its first week while no other owner can sign in, is no reason: every
 * company starts with one. A stop counts when its own finding is one of those, or when such a finding names its target
 * now; when there is more to read than can be read, only the long wait is left. A "no" to a proposed emergency stop follows
 * the same rule while such a finding stands: it is not for the person it is about. Besides, a CFO lets go only an agent's
 * unusual payment that no such finding names.
 */
async function mayLift(env: GuardCloudEnv, t: string, id: string, by: string, now: Date): Promise<string | null> {
  const { sql } = env, lang = await languageOf(sql, t);
  const owner = (await sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ?", [t, by]))?.role === "owner";
  /** The rule's answer to an owner; to anybody else that it is an owner's. */
  const toOwner = async (answer: string | null | Promise<string | null>) => (owner ? answer : liftWords(lang, "owner"));
  const row = await sql.first<{ at: string; action: string; target: string; finding: string }>("SELECT at, action, target, finding FROM guard_actions WHERE tenant_id = ? AND id = ?", [t, id])
    ?? await sql.first<{ at: string; action: string; target: string; finding: string }>("SELECT at, 'require_step_up' AS action, tenant_id AS target, finding FROM guard_proposals WHERE tenant_id = ? AND id = ?", [t, id]);
  if (!row || row.action === "alarm_pause") return toOwner(null);
  const started = (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [t]))?.created_at ?? null;
  const { events, full } = await eventsBehind(sql, t, row, started);
  const latest = (os: readonly PersonThen[]) => [row.at, ...os.map((o) => o.takenAt ?? "")].reduce((a, b) => (b > a ? b : a));
  if (full) {
    if (!owner) return toOwner(null);
    // Nobody knows who is in it, so everybody who lost their access since a day before the stop has to be told.
    const lost = (await peopleSince(sql, t, new Date(Date.parse(row.at) - GUARD_WINDOW_HOURS * 3_600_000).toISOString())).filter((o) => !o.now);
    return afterLongWait(env, t, id, by, latest(lost), lost.map((o) => o.id), lang, now, (until) => liftWords(lang, "unknown", until));
  }
  // The event that changed who controls the account is the last part of the finding's id.
  const controlOf = (finding: string) => finding.split(":").slice(2).join(":");
  const firstKeys = new Set<string>();
  if (started) for (const k of await sql.all<Said & { id: string }>("SELECT id, at, actor, kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added' AND at < ?", [t, new Date(Date.parse(started) + FIRST_WEEK_MS).toISOString()])) {
    if (detailOf(k).how === "first" && !(await peopleSince(sql, t, k.at)).some((o) => o.id !== aboutWhom(k) && (o.then || o.passkey))) firstKeys.add(k.id);
  }
  const ofAPerson = (finding: string) => OF_A_PERSON.has(finding.split(":")[0]!) && !firstKeys.has(controlOf(finding));
  const fs = runDetectors(events, now, { startedAt: () => started }).filter((f) => ofAPerson(f.id) && (f.id === row.finding || supportFor(row.action as GuardAction, row.target, t, [f])));
  if (!fs.length && !ofAPerson(row.finding)) {
    // An agent's unusual payment, held (25 Dec): the CFO, whose signature it would be, lets it go as well as an owner does,
    // so a company whose owner is away is never left with a payment nobody may sign. Only here: when a possible takeover
    // stands behind the same payment too, the rule below decides.
    if (row.action === "hold_payment" && row.finding.startsWith("unusual-behaviour:") && (await sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ?", [t, by]))?.role === "cfo") return null;
    return toOwner(null);
  }
  const ids = [...new Set([row.finding, ...fs.map((f) => f.id)].filter(ofAPerson).map(controlOf))].filter((x) => !/^(audit|seclog):/.test(x));
  const said: Said[] = [];
  for (let i = 0; i < ids.length; i += 90) said.push(...await sql.all<Said>(`SELECT at, actor, kind, detail_json FROM security_events WHERE tenant_id = ? AND id IN (${ids.slice(i, i + 90).map(() => "?").join(", ")})`, [t, ...ids.slice(i, i + 90)]));
  said.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const began = [row.at, ...said.map((e) => e.at)].reduce((a, b) => (b < a ? b : a));
  const owners = await peopleSince(sql, t, began);
  // Who did it, and who got the access. Somebody whose key was taken away is neither.
  const inIt = (e: Said): unknown[] => [e.actor, ...(givesAccess(e) ? [aboutWhom(e)] : [])];
  const first = new Set(inIt(said.find((e) => owners.some((o) => inIt(e).includes(o.id))) ?? { at: "", actor: "", kind: "", detail_json: "{}" })), later = new Set(said.flatMap(inIt));
  const others = owners.filter((o) => o.then && !first.has(o.id));
  const here = others.filter((o) => o.now), clean = here.filter((o) => !o.newAccess && !later.has(o.id));
  const until = Date.parse(row.at) + LIFT_WAIT_HOURS * 3_600_000;
  const afterTheWait = () => (now.getTime() >= until ? null : liftWords(lang, "wait", timeOf(new Date(until).toISOString())));
  if (clean.length) return toOwner(clean.some((o) => o.id === by) ? null : liftWords(lang, "another"));
  if (here.length) return toOwner(here.some((o) => o.id === by) ? afterTheWait() : liftWords(lang, "another"));
  // Taken from them by one of themselves (each other, or their own doing) is no hand of the person in it.
  const gone = others.filter((o) => !others.some((x) => x.id === o.takenBy));
  if (!gone.length) return toOwner(afterTheWait());
  if (!owner) return (await peopleSince(sql, t, began, "cfo")).some((o) => o.id === by && o.then && o.now && !o.newAccess && !first.has(o.id) && !later.has(o.id)) ? null : liftWords(lang, "owner");
  return afterLongWait(env, t, id, by, latest(gone), gone.map((o) => o.id), lang, now, (at) => liftWords(lang, "gone", at));
}

/**
 * Undo one action, or dismiss one proposal, of this company. `proof` comes from the router's step-up check (a fresh
 * passkey assertion of this signed-in owner, or of the CFO: mayLift says for what); without it nothing is undone.
 */
export async function undoGuard(env: GuardCloudEnv, tenantId: string, id: string, proof: PasskeyProof | null, now: Date): Promise<UndoResult> {
  await guardTables(env.sql);
  const sql = env.sql;
  return undo({
    async find(t, x) {
      const a = await sql.first<{ id: string; status: string; action: string; target: string }>("SELECT id, status, action, target FROM guard_actions WHERE tenant_id = ? AND id = ?", [t, x]);
      if (a) return a;
      const p = await sql.first<{ id: string; status: string; kind: string }>("SELECT id, status, kind FROM guard_proposals WHERE tenant_id = ? AND id = ?", [t, x]);
      return p ? { id: p.id, status: p.status, action: p.kind, target: t } : null;
    },
    mayLift: (t, x, by, at) => mayLift(env, t, x, by, at),
    async lift(t, x, by, at, proof) {
      // A payment's hold is lifted in the engine first (it then runs when its window ends, every check asked again).
      const hold = await sql.first<{ target: string }>("SELECT target FROM guard_actions WHERE tenant_id = ? AND id = ? AND action = 'hold_payment' AND status = 'active'", [t, x]);
      const e = hold ? env.engine?.(t) : undefined;
      if (hold && e) { const r = await e.guardHold({ proposal_id: hold.target, on: false, by }); if (!r.ok) throw new Error(`the engine did not lift it: ${r.reason}`); }
      // A payee's freeze, and an agent's pause the same way: this row is closed first, then the engine frees the payee when no other freeze of it is left, so
      // of two undos at once the last one frees it. Not freed there, the row is put back. The engine is asked something
      // before: one that has to open does so while the row still stands, and one that is not reachable leaves all as it was.
      const freeze = await sql.first<{ action: Held; target: string }>("SELECT action, target FROM guard_actions WHERE tenant_id = ? AND id = ? AND action IN ('freeze_payee', 'pause_agent') AND status = 'active'", [t, x]);
      if (freeze && env.engine && (freeze.action === "freeze_payee" || isAloneAgent(freeze.target))) {
        const fe = env.engine(t);
        if (!fe) throw new Error(`the engine is not reachable: it did not ${freeze.action === "freeze_payee" ? "free the payee" : "resume the agent"}`);
        await fe.guardFrozen();
        await sql.run("UPDATE guard_actions SET status = 'undone', undone_by = ?, undone_at = ? WHERE tenant_id = ? AND id = ? AND status = 'active'", [by, at.toISOString(), t, x]);
        try {
          if (await sql.first(`SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = ? AND target = ? AND finding <> '${ENGINE_FROZEN}' AND status = 'active'`, [t, freeze.action, freeze.target])) return;
          await inEngine(env, t, freeze.action, freeze.target, false, by);
        } catch (e) {
          await sql.run("UPDATE guard_actions SET status = 'active', undone_by = NULL, undone_at = NULL WHERE tenant_id = ? AND id = ?", [t, x]);
          throw e;
        }
        // A row that only says the engine holds it frozen (rowsForFrozen; a pass can make one between the two steps) is over too.
        await sql.run(`UPDATE guard_actions SET status = 'undone', undone_by = ?, undone_at = ? WHERE tenant_id = ? AND action = ? AND target = ? AND finding = '${ENGINE_FROZEN}' AND status = 'active'`, [by, at.toISOString(), t, freeze.action, freeze.target]);
        return;
      }
      // The alarm pause (src/policy/alarmPause.ts): lifted in the engine, which checks this owner's fresh passkey proof
      // again (this company's, an owner's, fresh) and that the pause it names stands. The engine alone says whether it
      // still stands (never this Worker's clock): one it no longer holds (ended by itself, or lifted) is marked undone;
      // one it still holds and does not lift keeps the row active. Never the CFO's emergency stop.
      const pause = await sql.first<{ target: string }>("SELECT target FROM guard_actions WHERE tenant_id = ? AND id = ? AND action = 'alarm_pause' AND status = 'active'", [t, x]);
      if (pause) {
        const pe = env.engine?.(t);
        if (!pe) throw new Error("the engine is not reachable: the alarm pause is not lifted");
        const r = await pe.alarmPause({ op: "lift", pause_id: pause.target, proof });
        if (!r.ok && !r.not_standing) throw new Error(`the engine did not lift it: ${r.reason}`);
      }
      const r = await sql.run("UPDATE guard_actions SET status = 'undone', undone_by = ?, undone_at = ? WHERE tenant_id = ? AND id = ? AND status = 'active'", [by, at.toISOString(), t, x]);
      if (!r.changes) await sql.run("UPDATE guard_proposals SET status = 'dismissed', decided_by = ?, decided_at = ? WHERE tenant_id = ? AND id = ? AND status = 'waiting'", [by, at.toISOString(), t, x]);
    },
  }, cloudPort(env, () => now), { tenant: tenantId, id, proof, now });
}

