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
import { securityEventEvent, securityLogEvent, auditRowEvent } from "../../src/guard/events.js";
import { guardPass, type ActionRecord, type GuardLogEntry, type GuardPort, type PassReport } from "../../src/guard/guard.js";
import { guardModel, type TriageAsk } from "../../src/guard/triage.js";
import { undo, type PasskeyProof, type UndoResult } from "../../src/guard/undo.js";
import { GUARD_TRIAGE_PER_HOUR, payeeKey, type GuardAction, type GuardEvent, type GuardFinding } from "../../src/guard/types.js";
import type { Alarm } from "../../src/sentinel/alarms.js";
import { dispatchGuardAlert, type AlertProviders } from "./alerts.js";
import type { AskModel } from "./ask/model.js";
import type { EngineApi, ProposalView } from "./engine/api.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { missedEvents, recordSecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** Every five minutes (cloud/wrangler.jsonc triggers.crons). */
export const GUARD_CRON = "*/5 * * * *";
export const GUARD_WINDOW_HOURS = 24;
/** Companies read per pass at most, the most recently active first. */
export const GUARD_TENANTS_MAX = 200;
export const GUARD_ROWS_MAX = 2000;
/** Of one minute's counted events of one kind and passkey, how many a detector is given: the most any burst threshold asks (src/guard/detectors.ts). */
export const GUARD_MISSED_PER_COUNT = 25;

/** The guard's tables: every row carries its company's id, and every statement below names it. */
export const GUARD_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS guard_actions (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, finding TEXT NOT NULL, why TEXT NOT NULL, origin TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'done', 'undone')), undone_by TEXT, undone_at TEXT, PRIMARY KEY (tenant_id, id))",
  "CREATE INDEX IF NOT EXISTS guard_actions_active ON guard_actions (tenant_id, status, action)",
  "CREATE TABLE IF NOT EXISTS guard_incidents (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, finding TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY (tenant_id, id))",
  "CREATE TABLE IF NOT EXISTS guard_proposals (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, finding TEXT NOT NULL, why TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting', 'dismissed')), decided_by TEXT, decided_at TEXT, PRIMARY KEY (tenant_id, id))",
  "CREATE TABLE IF NOT EXISTS guard_log (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, action TEXT, target TEXT, finding TEXT, why TEXT NOT NULL, origin TEXT, prev_hash TEXT NOT NULL, row_hash TEXT NOT NULL, PRIMARY KEY (tenant_id, seq))",
  "CREATE TABLE IF NOT EXISTS guard_runs (tenant_id TEXT NOT NULL, at TEXT NOT NULL, findings_hash TEXT NOT NULL, triaged INTEGER NOT NULL, PRIMARY KEY (tenant_id, at))",
  "CREATE TABLE IF NOT EXISTS guard_canaries (tenant_id TEXT NOT NULL, at TEXT NOT NULL, detected INTEGER NOT NULL, note TEXT NOT NULL, PRIMARY KEY (tenant_id, at))",
];

export const guardTables = oncePerDb(GUARD_SCHEMA);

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
  return [...ids].filter((t) => /^t_[A-Za-z0-9_-]{6,64}$/.test(t) && !t.startsWith("t_try_")).sort().slice(0, GUARD_TENANTS_MAX);
}

/** One company's events of the window, from its own rows only. */
export async function tenantEvents(sql: Sql, tenantId: string, now: Date, hours = GUARD_WINDOW_HOURS): Promise<GuardEvent[]> {
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const db = new TenantDb(sql, tenantId);
  const out: GuardEvent[] = [];
  try {
    for (const r of await sql.all<{ seq: number; at: string; kind: string; detail_json: string }>("SELECT seq, at, kind, detail_json FROM security_log WHERE tenant_id = ? AND at >= ? ORDER BY seq DESC LIMIT ?", [tenantId, since, GUARD_ROWS_MAX])) {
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
  for (const r of await db.select<{ id: string; at: string; kind: string; detail_json: string }>("security_events", { at: { op: ">=", v: since } }, { order: ["at"], desc: true, limit: GUARD_ROWS_MAX })) {
    const e = securityEventEvent(tenantId, r); if (e) out.push(e);
  }
  try {
    for (const r of await db.select<{ seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { ts: { op: ">=", v: since } }, { order: ["seq"], desc: true, limit: GUARD_ROWS_MAX })) {
      const e = auditRowEvent(tenantId, r); if (e) out.push(e);
    }
  } catch { /* no synced rows */ }
  return out.filter((e) => e.tenant === tenantId);
}

// --- What it does: the port, tighten-only ----------------------------------------------------------------------------

/**
 * The guard's reach into a company's engine: its own hold on one payment (src/engine/host.ts guardHold), its freeze of one
 * payee (guardFreeze), the list of those (guardFrozen) and the alarm pause (alarmPause: armed on a critical alarm for at most an hour, lifted only on an owner's undo with the passkey), nothing else.
 * With it, a held payment does not run even when it was approved before the hold and waits out its cancel window: the
 * engine's beginExecution refuses it at the window's end, at a retry or a release.
 */
export type GuardEngine = (tenantId: string) => Pick<EngineApi, "guardHold" | "guardFreeze" | "guardFrozen" | "alarmPause" | "status"> | undefined;
export interface GuardCloudEnv { sql: Sql; outbound?: Outbound | undefined; alerts?: AlertProviders | undefined; retryDelayMs?: number | undefined; origin?: string; engine?: GuardEngine | undefined }

/** Freezes a payee in the company's engine, or frees it; throws unless the engine did. */
async function inEngine(env: GuardCloudEnv, tenant: string, payee: string, on: boolean, by: string): Promise<void> {
  const e = env.engine?.(tenant), what = on ? "freeze" : "free";
  if (!e) throw new Error(`the engine is not reachable: it did not ${what} the payee`);
  const r = await e.guardFreeze({ payee, on, by });
  if (!r.ok) throw new Error(`the engine did not ${what} the payee: ${r.reason}`);
}

/** The finding of a row made because the engine held the payee frozen and no row said so. */
const ENGINE_FROZEN = "engine-frozen";

/**
 * An active row for every payee the engine holds frozen (`frozen`, its keys) that has none (22 Dec): undone and then the
 * engine restored to before the undo, a restart between the undo's two steps, or a row that could not be written after the
 * freeze. Without one no owner could undo it. Asked when the engine opens (./engine/freezesKept.ts) and in every pass;
 * it only adds rows, once each, and frees nobody.
 */
export async function rowsForFrozen(sql: Sql, tenantId: string, frozen: readonly string[], now: Date): Promise<string[]> {
  if (!frozen.length) return [];
  await guardTables(sql);
  const made: string[] = [];
  for (const payee of frozen) {
    const why = "frozen in the engine, with no freeze here to undo: this is the freeze an owner undoes";
    const r = await sql.run(`INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) SELECT ?, ?, ?, 'freeze_payee', ?, '${ENGINE_FROZEN}', ?, 'detector', 'active'
      WHERE NOT EXISTS (SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND target = ? AND status = 'active')`, [tenantId, newId("ga"), now.toISOString(), payee, why, tenantId, payee]);
    if (r.changes) made.push(payee);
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

/**
 * The idempotency key of a guard message, before its severity: its finding and the five minutes it was recorded in (a pass's own time), so two
 * passes at once send it once, and a later try is never taken for a duplicate of one that failed.
 */
const alertKey = (finding: string, at: string): string => `${finding.slice(0, 200)}|${new Date(Math.floor(Date.parse(at) / 300_000) * 300_000).toISOString()}`;

export function cloudPort(env: GuardCloudEnv, now: () => Date = () => new Date()): GuardPort {
  const { sql } = env;
  const restrict = async (tenant: string, action: GuardAction, target: string, a: { finding: string; why: string; from: string }, now: Date, status: "active" | "done" = "active") => {
    const id = newId("ga");
    await sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, id, now.toISOString(), action, target.slice(0, 120), a.finding.slice(0, 200), a.why.slice(0, 500), a.from, status]);
    return id;
  };
  return {
    async recent(tenant, since) {
      const rows = await sql.all<ActionRecord>("SELECT id, action, target, finding, status, at, undone_at FROM guard_actions WHERE tenant_id = ? AND (at >= ? OR status = 'active' OR undone_at >= ?) ORDER BY at", [tenant, since, since]);
      // An alert is told when one of its deliveries was sent (./alerts.ts), or when there was no channel to send it on.
      const by = new Map<string, { status: string; updated_at: string }[]>();
      if (rows.some((r) => r.action === "alert_owners")) for (const d of await sql.all<{ event_key: string; status: string; updated_at: string }>("SELECT event_key, status, updated_at FROM alert_deliveries WHERE tenant_id = ? AND updated_at >= ? AND event_key LIKE 'guard.alert|%'", [tenant, since])) { const k = d.event_key.slice(0, d.event_key.lastIndexOf("|")); by.set(k, [...(by.get(k) ?? []), d]); }
      return rows.map((r) => {
        // Its own deliveries where it has them, else those of another pass in the same five minutes.
        const all = r.action === "alert_owners" ? by.get(`guard.alert|${alertKey(r.finding, r.at)}`) ?? [] : [], own = all.filter((d) => d.updated_at === r.at), got = new Set((own.length ? own : all).map((d) => d.status));
        return !got.has("sent") && ["failed", "capped", "sending"].some((x) => got.has(x)) ? { ...r, status: "failed" as const } : r;
      });
    },
    async proposalWaiting(tenant) {
      return !!(await sql.first("SELECT 1 FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting'", [tenant]));
    },
    async holdPayment(t, id, a) {
      // The engine first: a payment approved before the hold, waiting out its window, must not run when the window ends.
      const e = env.engine?.(t);
      if (e) { const r = await e.guardHold({ proposal_id: id, on: true, by: "purser-guard" }); if (!r.ok) throw new Error(`the engine did not hold it: ${r.reason}`); }
      await restrict(t, "hold_payment", id, a, now());
    },
    pauseAgent: async (t, agent, a) => { await restrict(t, "pause_agent", agent, a, now()); },
    async freezePayee(t, payee, a) {
      // The engine first, as for a hold: it is what no payment passes. One it does not take is not reported as done: no
      // row, and the next pass freezes it again. Without engines here nothing pays; one that opens later reads the row
      // before it acts (./engine/freezesKept.ts).
      if (env.engine) await inEngine(env, t, payee, true, "purser-guard");
      await restrict(t, "freeze_payee", payee, a, now());
    },
    requireStepUp: async (t, a) => { await restrict(t, "require_step_up", t, a, now()); },
    async alertOwners(t, a, f) {
      const clock = now();
      const id = await restrict(t, "alert_owners", a.target, a, clock, "done");
      const text = [`Sentinel Guard found ${f.kind} (${f.severity}) in your company.`, f.summary, "Nothing was approved or paid. Open Purser Cloud, Security, to see what the guard did; undoing any of it takes your passkey."].join("\n");
      try {
        await dispatchGuardAlert({ sql, tenantId: t, now: clock, out: env.outbound, providers: env.alerts, retryDelayMs: env.retryDelayMs ?? 0, origin: env.origin ?? "" },
          { key: `${alertKey(a.finding, clock.toISOString())}|${f.severity}`, finding: f.id, critical: f.severity === "critical", subject: `Purser security: ${f.kind} (${f.severity})`, text });
      } catch (e) {
        logEvent("warn", "guard_alert_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
        // Begun for a channel, its delivery says how it went (recent above). Not even begun: without its record the next pass tries again.
        await sql.run("DELETE FROM guard_actions WHERE tenant_id = ? AND id = ? AND action = 'alert_owners' AND NOT EXISTS (SELECT 1 FROM alert_deliveries d WHERE d.tenant_id = ? AND d.event_key = ?)", [t, id, t, `guard.alert|${alertKey(a.finding, clock.toISOString())}|${f.severity}`]).catch(() => undefined);
      }
    },
    async openIncident(t, a, f, tri) {
      const clock = now();
      await restrict(t, "open_incident", a.target, a, clock, "done");
      const inc = tri?.incidents.find((i) => i.finding_ids.includes(f.id));
      await sql.run("INSERT OR IGNORE INTO guard_incidents (tenant_id, id, at, finding, kind, severity, title, explanation, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [t, `gi_${(await sha256Hex(`${t}|${f.id}`)).slice(0, 24)}`, clock.toISOString(), f.id, f.kind, f.severity, (inc?.title ?? f.summary).slice(0, 160), (inc?.explanation ?? f.summary).slice(0, 1200), inc ? "triage" : "detector"]);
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
        const text = r.outcome === "armed"
          ? [`A critical alarm (${f.kind}) paused every payment of your company automatically, until ${r.until ?? "an hour from now"} at the latest.`, f.summary,
            "It ends by itself. To lift it earlier: Purser Cloud, Security, undo the alarm pause with your passkey. Sentinel Guard also proposes to stop all payments: only you decide that."].join("\n")
          : [`A critical alarm (${f.kind}): ${f.summary}`, "Payments were already paused automatically three times in the last 24 hours, the most allowed, so nothing was paused this time.",
            "Stopping all payments is proposed for your decision: Purser Cloud, Security. It works at once; starting them again takes a passkey."].join("\n");
        // Once per pause, and once per limit window (the engine's window end): the alert's key is idempotent.
        const key = r.outcome === "armed" ? `alarm_pause|armed|${r.pause_id ?? alarmAt}` : `alarm_pause|limited|${r.until ?? alarmAt}`;
        try {
          await dispatchGuardAlert({ sql, tenantId: t, now: clock, out: env.outbound, providers: env.alerts, retryDelayMs: env.retryDelayMs ?? 0, origin: env.origin ?? "" },
            { key, finding: f.id, critical: true, subject: r.outcome === "armed" ? "Purser security: every payment paused by a critical alarm" : "Purser security: critical alarm, payments NOT paused (daily limit)", text });
        } catch (x) { logEvent("warn", "guard_alert_failed", { tenant: t, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
      }
      // The row an owner undoes; after the alert, so a failed insert never keeps the owner from being told.
      if (r.outcome === "armed" && r.pause_id) {
        try { await restrict(t, "alarm_pause" as GuardAction, r.pause_id, { finding: f.id, why: `every payment paused until ${r.until ?? "an hour from now"} (${f.kind})`, from: "detector" }, clock); }
        catch (x) { logEvent("error", "guard_alarm_pause_row_failed", { tenant: t, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
      }
      return r.outcome;
    },
    async proposeEmergencyStop(t, p) {
      await sql.run("INSERT INTO guard_proposals (tenant_id, id, at, kind, finding, why, status) VALUES (?, ?, ?, 'emergency_stop', ?, ?, 'waiting')", [t, newId("gp"), now().toISOString(), p.finding.slice(0, 200), p.why.slice(0, 500)]);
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

/** Triage only when a company's findings changed since its last triage, and at most GUARD_TRIAGE_PER_HOUR an hour. */
function mayTriage(sql: Sql, now: Date) {
  return async (tenant: string, findings: readonly GuardFinding[]): Promise<boolean> => {
    const hash = await sha256Hex(findings.map((f) => `${f.id}|${f.severity}|${f.count}`).sort().join("\n"));
    const last = await sql.first<{ findings_hash: string }>("SELECT findings_hash FROM guard_runs WHERE tenant_id = ? AND triaged = 1 ORDER BY at DESC LIMIT 1", [tenant]);
    const hour = await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM guard_runs WHERE tenant_id = ? AND triaged = 1 AND at >= ?", [tenant, new Date(now.getTime() - 3_600_000).toISOString()]);
    const go = last?.findings_hash !== hash && (hour?.n ?? 0) < GUARD_TRIAGE_PER_HOUR;
    await sql.run("INSERT OR REPLACE INTO guard_runs (tenant_id, at, findings_hash, triaged) VALUES (?, ?, ?, ?)", [tenant, now.toISOString(), hash, go ? 1 : 0]);
    return go;
  };
}

// --- The cron ---------------------------------------------------------------------------------------------------------

export interface GuardCronResult { report: PassReport; canary: CanaryResult | null; drift: Alarm[]; tenants: number }

/** One pass: the canary when due, the drift check, then every active company's guard. Never throws for one company. */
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
  const told = drift.length ? await env.sql.first("SELECT 1 FROM security_log WHERE tenant_id IS NULL AND kind = 'integrity.alarm' AND actor = 'purser-guard' AND at >= ?", [new Date(now.getTime() - 86_400_000).toISOString()]).catch(() => null) : null;
  if (drift.length && !told) await recordSecurityEvent(env.sql, { kind: "integrity.alarm", tenant: null, actor: "purser-guard", detail: { what: "guard_canary_missed", why: drift[0]!.detail.slice(0, 200) } }, now);

  const tenants = await activeTenants(env.sql, now);
  const events: GuardEvent[] = [];
  for (const t of tenants) {
    try { events.push(...(await tenantEvents(env.sql, t, now))); } catch (e) { logEvent("error", "guard_read_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
    // An alarm pause the engine no longer holds (it ended by itself, or was lifted) is closed: nothing to undo.
    try { await closeEndedPauses(env.sql, env.engine, t); } catch { /* the row stays active; the next pass asks again */ }
    // A payee frozen in the engine that no row here says: it gets one, or no owner could undo it.
    try { const e = env.engine?.(t); if (e) await rowsForFrozen(env.sql, t, await e.guardFrozen(), now); }
    catch (e) { logEvent("warn", "guard_frozen_read_failed", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  }
  const m = guardModel(env.modelSetting, now);
  const report = await guardPass(port, events, now, { ask: env.askModel ? askTriage(env.askModel) : null, model: m.model, mayTriage: mayTriage(env.sql, now) });
  if (m.note) report.note = [report.note, m.note].filter(Boolean).join("; ");
  return { report, canary, drift, tenants: tenants.length };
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
}

/** One company's guard, for its signed-in owner: read only. */
export async function guardView(sql: Sql, tenantId: string, now: Date, o: { triage: boolean; modelSetting?: string | undefined }): Promise<GuardView> {
  await guardTables(sql);
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const history = (await sql.all<{ at: string; detected: number }>("SELECT at, detected FROM guard_canaries WHERE tenant_id = ? ORDER BY at", [CANARY_TENANT])).map((h) => ({ at: h.at, detected: h.detected === 1 }));
  const lastCanary = history.at(-1) ?? null;
  return {
    model: guardModel(o.modelSetting, now).model, triage: o.triage ? "on" : "off",
    incidents: await sql.all("SELECT id, at, finding, kind, severity, title, explanation, source FROM guard_incidents WHERE tenant_id = ? AND at >= ? ORDER BY at DESC LIMIT 50", [tenantId, since]),
    actions: await sql.all("SELECT id, at, action, target, finding, why, origin, status, undone_by, undone_at FROM guard_actions WHERE tenant_id = ? AND (at >= ? OR status = 'active') ORDER BY at DESC LIMIT 100", [tenantId, since]),
    proposals: await sql.all("SELECT id, at, kind, finding, why, status FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting' ORDER BY at DESC", [tenantId]),
    canary: { last_at: lastCanary?.at ?? null, detected: lastCanary ? lastCanary.detected : null, drift: guardCanaryMissed(canaryMissed(history, now)) },
    log_intact: await guardLogIntact(sql, tenantId),
  };
}

/**
 * Undo one action, or dismiss one proposal, of this company. `proof` comes from the router's step-up check (a fresh
 * passkey assertion of this signed-in owner); without it nothing is undone.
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
    async lift(t, x, by, at, proof) {
      // A payment's hold is lifted in the engine first (it then runs when its window ends, every check asked again).
      const hold = await sql.first<{ target: string }>("SELECT target FROM guard_actions WHERE tenant_id = ? AND id = ? AND action = 'hold_payment' AND status = 'active'", [t, x]);
      const e = hold ? env.engine?.(t) : undefined;
      if (hold && e) { const r = await e.guardHold({ proposal_id: hold.target, on: false, by }); if (!r.ok) throw new Error(`the engine did not lift it: ${r.reason}`); }
      // A payee's freeze: this row is closed first, then the engine frees the payee when no other freeze of it is left, so
      // of two undos at once the last one frees it. Not freed there, the row is put back. The engine is asked something
      // before: one that has to open does so while the row still stands, and one that is not reachable leaves all as it was.
      const freeze = await sql.first<{ target: string }>("SELECT target FROM guard_actions WHERE tenant_id = ? AND id = ? AND action = 'freeze_payee' AND status = 'active'", [t, x]);
      if (freeze && env.engine) {
        const fe = env.engine(t);
        if (!fe) throw new Error("the engine is not reachable: it did not free the payee");
        await fe.guardFrozen();
        await sql.run("UPDATE guard_actions SET status = 'undone', undone_by = ?, undone_at = ? WHERE tenant_id = ? AND id = ? AND status = 'active'", [by, at.toISOString(), t, x]);
        try {
          if (await sql.first(`SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND target = ? AND finding <> '${ENGINE_FROZEN}' AND status = 'active'`, [t, freeze.target])) return;
          await inEngine(env, t, freeze.target, false, by);
        } catch (e) {
          await sql.run("UPDATE guard_actions SET status = 'active', undone_by = NULL, undone_at = NULL WHERE tenant_id = ? AND id = ?", [t, x]);
          throw e;
        }
        // A row that only says the engine holds it frozen (rowsForFrozen; a pass can make one between the two steps) is over too.
        await sql.run(`UPDATE guard_actions SET status = 'undone', undone_by = ?, undone_at = ? WHERE tenant_id = ? AND action = 'freeze_payee' AND target = ? AND finding = '${ENGINE_FROZEN}' AND status = 'active'`, [by, at.toISOString(), t, freeze.target]);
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

