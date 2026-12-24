// One company's runtime signals for Purser Security (GET /v1/security/signals, the command centre's runtime layer;
// src/sentinel/runtime.ts holds the schema and the thresholds). An aggregate, for that company's signed-in owner: counts
// in a window, the busiest hour, the last time each was seen, the newest events by kind and time. Every query carries
// the company's id (security_log is one table across the cloud, so the clause is written here; audit_rows goes through
// the tenant data layer, which adds it), and nothing is read that a count does not need: no address, no actor, no
// route, no detail beyond telling a canary trip from another tamper alarm. A count Purser Cloud cannot make per company
// is null, with the reason.

import { RuntimeSignals, SIGNAL_IDS, SIGNALS_SCHEMA, type Signal, type SignalId } from "../../src/sentinel/runtime.js";
import { missedEvents, securityLogTable } from "./securityLog.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

/** The audit row of a payment the structuring check sent to the CFO (src/policy/structuring.ts STRUCTURING_HELD). */
export const STRUCTURING_EVENT = "payment.structuring_held";
export const SIGNAL_HOURS_DEFAULT = 24;
export const SIGNAL_HOURS_MAX = 24 * 7;
/** Rows read from the security log per export, newest first. */
export const SIGNAL_ROWS_MAX = 5000;

const LOG_KINDS = ["passkey.failure", "tamper.alarm", "webhook.signature_failure", "rate.limited", "integrity.alarm"] as const;

const SOURCE: Record<SignalId, string> = {
  failed_passkey_attempts: "Purser Cloud's security log, kind passkey.failure, this company; past the log's cap on rows, its counters",
  canary_trips: "Purser Cloud's security log, kind tamper.alarm with what canary_tripped, this company (cloud/src/engine/canaryAlarm.ts)",
  structuring_alerts: `the audit rows the company's runner synced, event ${STRUCTURING_EVENT}`,
  webhook_hmac_failures: "Purser Cloud's security log, kind webhook.signature_failure, this company; past the log's cap on rows, its counters",
  rate_limit_hits: "Purser Cloud's security log, kind rate.limited, this company (of its own callers at most 30 a minute per network); past the log's cap on strangers' rows, its counters",
  integrity_alarms: "Purser Cloud's security log, kinds integrity.alarm and tamper.alarm other than a canary, this company",
  decoy_hits: "not per company: decoys answer sign-ins for companies that do not exist (cloud/src/auth.ts decoyChallenge), so no company has any",
};

const NEW_COMPANY_MS = 24 * 3_600_000;
const detailOf = (json: string): Record<string, unknown> => { try { const v = JSON.parse(json) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; } };

/**
 * What every new company does once and no protection failed at: its audit checkpoints start (first_use, in its first day),
 * and a payment is signed before it chose who hears about it (./alerts.ts noChannelYet). Both stay in the security log and
 * every owner is told of them; they are no integrity alarm of the company. The same events later, or after a channel was
 * removed, count.
 */
const startsAfresh = (d: Record<string, unknown>, at: string, createdAt: string | null): boolean =>
  (d.what === "confirmation_undelivered" && d.no_channel_yet === "yes")
  || (d.what === "audit_checkpoint_reset" && d.reason === "first_use" && Number(d.stored) === 0 && createdAt !== null && Date.parse(at) - Date.parse(createdAt) < NEW_COMPANY_MS);

/** Which signal a security-log row is, or null. */
function signalOf(kind: string, detail: string, at: string, createdAt: string | null): SignalId | null {
  if (kind === "passkey.failure") return "failed_passkey_attempts";
  if (kind === "webhook.signature_failure") return "webhook_hmac_failures";
  if (kind === "rate.limited") return "rate_limit_hits";
  if (kind === "integrity.alarm") return startsAfresh(detailOf(detail), at, createdAt) ? null : "integrity_alarms";
  if (kind === "tamper.alarm") {
    return detailOf(detail).what === "canary_tripped" ? "canary_trips" : "integrity_alarms";
  }
  return null;
}

const hourOf = (iso: string) => iso.slice(0, 13);

export async function runtimeSignals(sql: Sql, tdb: TenantDb, tenantId: string, now: Date, hours = SIGNAL_HOURS_DEFAULT): Promise<RuntimeSignals> {
  const h = Math.min(SIGNAL_HOURS_MAX, Math.max(1, Math.floor(hours)));
  const from = new Date(now.getTime() - h * 3_600_000).toISOString();
  await securityLogTable(sql);
  const rows = await sql.all<{ at: string; kind: string; detail_json: string }>(
    `SELECT at, kind, detail_json FROM security_log WHERE tenant_id = ? AND at >= ? AND kind IN (${LOG_KINDS.map(() => "?").join(", ")}) ORDER BY seq DESC LIMIT ?`,
    [tenantId, from, ...LOG_KINDS, SIGNAL_ROWS_MAX]);
  const events: { at: string; signal: SignalId; n?: number }[] = [];
  // Rows left out past the log's cap still count: by the minute for the last day, and an earlier whole day's by its log.suppressed row.
  const missed = await missedEvents(sql, tenantId, from);
  for (const m of missed) { const s = signalOf(m.kind, "{}", m.at, null); if (s) events.push({ at: m.at, signal: s, n: m.n }); }
  const older: Partial<Record<SignalId, number>> = {};
  for (const r of await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE tenant_id = ? AND kind = 'log.suppressed' AND at >= ?", [tenantId, from])) {
    const d = detailOf(r.detail_json), day = String(d.day ?? ""), s = signalOf(String(d.of), "{}", from, null);
    if (!s || typeof d.suppressed !== "number" || !(Date.parse(day) >= Date.parse(from))) continue;
    const counted = missed.filter((m) => m.kind === d.of && m.at.startsWith(day)).reduce((n, m) => n + m.n, 0);
    older[s] = (older[s] ?? 0) + Math.max(0, d.suppressed - counted);
  }
  const createdAt = (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [tenantId]))?.created_at ?? null;
  for (const r of rows) { const s = signalOf(r.kind, r.detail_json, r.at, createdAt); if (s) events.push({ at: r.at, signal: s }); }
  let held: { ts: string }[] = [];
  let structuringRead = true;
  try { held = await tdb.select<{ ts: string }>("audit_rows", { event: STRUCTURING_EVENT, ts: { op: ">=", v: from } }, { order: ["ts"], desc: true, limit: SIGNAL_ROWS_MAX }); } catch { structuringRead = false; }
  for (const r of held) events.push({ at: r.ts, signal: "structuring_alerts" });
  events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const signals = {} as Record<SignalId, Signal>;
  for (const id of SIGNAL_IDS) {
    if (id === "decoy_hits" || (id === "structuring_alerts" && !structuringRead)) {
      signals[id] = { count: null, peak_hour: null, last_at: null, source: id === "decoy_hits" ? SOURCE[id] : `${SOURCE[id]}: could not be read` };
      continue;
    }
    const mine = events.filter((e) => e.signal === id);
    const perHour = new Map<string, number>();
    for (const e of mine) perHour.set(hourOf(e.at), (perHour.get(hourOf(e.at)) ?? 0) + (e.n ?? 1));
    signals[id] = { count: mine.reduce((n, e) => n + (e.n ?? 1), older[id] ?? 0), peak_hour: Math.max(0, ...perHour.values()), last_at: mine[0] ? new Date(mine[0].at).toISOString() : null, source: SOURCE[id] };
  }
  return RuntimeSignals.parse({
    schema: SIGNALS_SCHEMA, tenant: tenantId, generated_at: now.toISOString(), window: { from, to: now.toISOString(), hours: h },
    signals, recent: events.slice(0, 20).map((e) => ({ at: new Date(e.at).toISOString(), signal: e.signal })),
  });
}

/** What the company's integrity alarms in the window were, each kind once, newest first: the names its Security centre says in words. */
export async function integrityWhats(sql: Sql, tenantId: string, now: Date, hours = SIGNAL_HOURS_DEFAULT): Promise<string[]> {
  const from = new Date(now.getTime() - Math.min(SIGNAL_HOURS_MAX, Math.max(1, Math.floor(hours))) * 3_600_000).toISOString();
  const createdAt = (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [tenantId]))?.created_at ?? null;
  const rows = await sql.all<{ at: string; kind: string; detail_json: string }>("SELECT at, kind, detail_json FROM security_log WHERE tenant_id = ? AND at >= ? AND kind IN ('integrity.alarm', 'tamper.alarm') ORDER BY seq DESC LIMIT ?", [tenantId, from, SIGNAL_ROWS_MAX]);
  return [...new Set(rows.filter((r) => signalOf(r.kind, r.detail_json, r.at, createdAt) === "integrity_alarms").map((r) => String(detailOf(r.detail_json).what ?? "")).filter((w) => /^[a-z_]{1,60}$/.test(w)))].slice(0, 5);
}
