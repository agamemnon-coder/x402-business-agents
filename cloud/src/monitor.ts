// Monitoring (go-live hardening): the cloud's own health for an uptime monitor, a company's status for its owners, the
// runner's health as it reports it, and the company's alert webhook: alert events POSTed to a URL an owner sets,
// signed with HMAC-SHA256, tried three times at once and then again for a day and a half (./webhookOutbox.ts), capped
// per hour and turned off after twenty failures in a row. The signing secret is sealed at rest (30 Nov; ./sealedFields.ts): D1 holds it encrypted, bound to the company.

import { z } from "zod";
import { dropActivation, pendingUntil, startActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { withinRate } from "./auth.js";
import { randomToken } from "./crypto.js";
import { egressAllowed, egressProblem } from "./egress.js";
import { logEvent } from "./log.js";
import { MAIL_QUOTA } from "./mail.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Blobs, Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import { eventIdOf, eventStands, firstTryDone, hookRef, postOnce, prune, signedHeaders, stopPaid, stopWaiting, taken, writeEvent } from "./webhookOutbox.js";

export class MonitorRefused extends Error {}

/** Delivery attempts per event, events per company per hour, failed events in a row before the hook is turned off. */
export const HOOK_ATTEMPTS = 3;
export const HOOK_EVENTS_PER_HOUR = 30;
export const HOOK_OFF_AFTER = 20;

export interface Outbound { (url: string, init: RequestInit): Promise<Response> }

/** Public: whether the database and the document store answer, the version, and how much mail waits in all. */
export async function cloudHealth(sql: Sql, blobs: Blobs, version: string): Promise<{ status: number; body: Record<string, unknown> }> {
  let d1 = "ok", r2 = "ok", queued: number | null = null;
  try {
    await sql.first("SELECT 1 AS ok");
    queued = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM inbound_mail WHERE status = 'queued'"))?.n ?? 0;
  } catch { d1 = "down"; }
  try { await blobs.list("health/"); } catch { r2 = "down"; }
  const ok = d1 === "ok" && r2 === "ok";
  return { status: ok ? 200 : 503, body: { ok, version, d1, r2, mail_queued: queued } };
}

export const HealthReport = z.object({
  at: z.string().datetime(),
  status: z.enum(["ok", "alert"]),
  // Codes and severities only: the words of an alert can name a supplier or a proposal, so they are dropped here.
  alerts: z.array(z.object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/), severity: z.enum(["info", "warning", "critical"]), since: z.string().max(40).nullable().optional(), words: z.string().max(2000).optional() })).max(50),
}).strict();
export type HealthReport = z.infer<typeof HealthReport>;
type Alert = { code: string; severity: string };

/** Stores the runner's report and sends the alerts that were raised or cleared since the last one to the webhook. */
export async function receiveReport(sql: Sql, tenantId: string, r: HealthReport, now: Date, out: Outbound | undefined, retryDelayMs = 500): Promise<{ raised: string[]; cleared: string[]; delivered: number }> {
  const db = new TenantDb(sql, tenantId);
  const alerts: Alert[] = r.alerts.map((a) => ({ code: a.code, severity: a.severity }));
  const before = await db.one<{ alerts_json: string }>("runner_health", { id: "latest" });
  const old: Alert[] = before ? (JSON.parse(before.alerts_json) as Alert[]) : [];
  const row = { at: r.at, status: r.status, alerts_json: JSON.stringify(alerts) };
  await db.apply([before ? db.update("runner_health", { id: "latest" }, row) : db.insert("runner_health", { id: "latest", ...row })]);
  const raised = alerts.filter((a) => !old.some((o) => o.code === a.code));
  const cleared = old.filter((o) => !alerts.some((a) => a.code === o.code));
  let delivered = 0;
  for (const [type, list] of [["alert.raised", raised], ["alert.cleared", cleared]] as const) {
    for (const a of list) if (await deliver(sql, tenantId, { type, alert: a }, now, out, retryDelayMs)) delivered++;
  }
  return { raised: raised.map((a) => a.code), cleared: cleared.map((a) => a.code), delivered };
}

/** Owners: where the company stands, in numbers and codes (no supplier, no person, no amount). */
export async function companyStatus(sql: Sql, tenantId: string, now: Date): Promise<Record<string, unknown>> {
  const db = new TenantDb(sql, tenantId);
  const last = (await db.select<{ at: string }>("push_log", {}, { order: ["at"], desc: true, limit: 1 }))[0]?.at ?? null;
  const day = Math.floor(now.getTime() / 86_400_000) * 86_400;
  const used = async (bucket: string) => (await sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = ? AND window_start = ?", [`${bucket}:${tenantId}`, day]))?.count ?? 0;
  const h = await db.one<{ at: string; status: string; alerts_json: string }>("runner_health", { id: "latest" });
  const hook = await webhookOf(sql, tenantId);
  return {
    last_push_at: last,
    mail: { queued: await db.count("inbound_mail", { status: "queued" }), refused: await db.count("inbound_mail", { status: "refused" }), done: await db.count("inbound_mail", { status: "done" }) },
    quota: { messages_today: await used("mail"), bytes_today: await used("mailbytes"), messages_per_day: MAIL_QUOTA.messagesPerDay, bytes_per_day: MAIL_QUOTA.bytesPerDay },
    runner: h ? { at: h.at, status: h.status, alerts: JSON.parse(h.alerts_json) as Alert[] } : null,
    webhook: hook,
  };
}

/** Only an https URL to a public host name: no address literals, no local names, no credentials, port 443. */
export function hookUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new MonitorRefused("not a URL"); }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:") throw new MonitorRefused("the webhook must be https");
  if (u.username || u.password) throw new MonitorRefused("no credentials in the webhook URL");
  if (u.port && u.port !== "443") throw new MonitorRefused("the webhook must use port 443");
  if (/^[\d.]+$/.test(host) || host.startsWith("[") || host.includes(":")) throw new MonitorRefused("the webhook must name a host, not an address");
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|intranet|home|lan|corp|localdomain)$/.test(host)) throw new MonitorRefused("the webhook must be a public host name");
  if (raw.length > 500) throw new MonitorRefused("the webhook URL is too long");
  // The allow rule for every address Purser calls on a company's behalf (./egress.ts; ASVS V12.6.1).
  const problem = egressProblem(u.toString());
  if (problem) throw new MonitorRefused(problem);
  return u.toString();
}

/**
 * Sets (or replaces) the company's signed webhook. Security review item 1 (30 Nov): the one it replaces is told first
 * (webhook.replaced, signed with its own secret), and the new one hears nothing until its activation ends
 * (./activation.ts), unless a second owner confirms it.
 */
export async function setWebhook(sql: Sql, tenantId: string, url: string, by: string, now: Date, o: { delayHours?: number; out?: Outbound | undefined; retryDelayMs?: number } = {}): Promise<{ url: string; secret: string; active_from: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const clean = hookUrl(url);
  const secret = `whsec_${randomToken(32).replace(/[^A-Za-z0-9_-]/g, "x")}`;
  // Sealed before anything is written: without the sealing key nothing is stored (./sealedFields.ts).
  const row = { url: clean, secret: await sealField("webhooks", tenantId, "main", secret), created_at: now.toISOString(), created_by: by, consecutive_failures: 0, last_attempt_at: null, last_status: null, disabled_at: null };
  const had = await db.one("webhooks", { id: "main" });
  if (had) await notify(sql, tenantId, "webhook.replaced", { by, at: now.toISOString(), new_host: new URL(clean).hostname, note: "this webhook no longer hears from Purser; if you did not expect this, tell the company's owners" }, now, o.out, o.retryDelayMs);
  const activeFrom = await startActivation(sql, tenantId, "webhook.main", by, now, o.delayHours ?? TARGET_ACTIVATION_HOURS);
  await db.apply([had ? db.update("webhooks", { id: "main" }, row) : db.insert("webhooks", { id: "main", ...row }), stopWaiting(db)]);
  logEvent("info", "webhook.set", { tenant: tenantId, host: new URL(clean).hostname });
  return { url: clean, secret, active_from: activeFrom };
}

/** Removes the webhook; it is told first (webhook.removed, signed with its own secret). */
export async function removeWebhook(sql: Sql, tenantId: string, o: { by?: string; now?: Date; out?: Outbound | undefined; retryDelayMs?: number } = {}): Promise<boolean> {
  const db = new TenantDb(sql, tenantId);
  if (!(await db.one("webhooks", { id: "main" }))) return false;
  const now = o.now ?? new Date();
  await notify(sql, tenantId, "webhook.removed", { by: o.by ?? "", at: now.toISOString(), note: "this webhook no longer hears from Purser; if you did not expect this, tell the company's owners" }, now, o.out, o.retryDelayMs);
  await dropActivation(sql, tenantId, "webhook.main");
  await db.apply([db.delete("webhooks", { id: "main" }), stopWaiting(db)]);
  return true;
}

/** The webhook without its secret. */
export async function webhookOf(sql: Sql, tenantId: string): Promise<Record<string, unknown> | null> {
  const h = await new TenantDb(sql, tenantId).one<Record<string, unknown>>("webhooks", { id: "main" });
  if (!h) return null;
  const { url, created_at, consecutive_failures, last_attempt_at, last_status, disabled_at } = h;
  return { url, created_at, consecutive_failures, last_attempt_at, last_status, disabled_at };
}

/**
 * One event to the company's webhook, if it has a live one and the hourly cap allows: up to three attempts, a 2xx ends
 * it. An event the receiver did not take waits in the outbox and is sent again by the five-minute job (./webhookOutbox.ts),
 * except the farewells, a test, and the forwarded security events (./evidenceSink.ts sends those again itself).
 * The receiver checks x-purser-signature "t=<unix seconds>,v1=<HMAC-SHA256 hex of `${t}.${body}`>" under its secret.
 */
async function deliver(sql: Sql, tenantId: string, event: { type: string; alert?: Alert; data?: Record<string, string> }, now: Date, out: Outbound | undefined, retryDelayMs: number, cap: HookCap = {}): Promise<boolean> {
  const db = new TenantDb(sql, tenantId);
  const h = await db.one<{ url: string; secret: string; consecutive_failures: number; disabled_at: string | null }>("webhooks", { id: "main" });
  if (event.type === "payment.reopened" && event.data) await db.change(stopPaid(db, event.data));
  if (!h || h.disabled_at || !out) return false;
  // A new or changed webhook hears nothing until its activation ends (./activation.ts); the farewell to the one being
  // replaced or removed goes out before its row changes.
  const farewell = event.type === "webhook.replaced" || event.type === "webhook.removed";
  if (!farewell && (await pendingUntil(sql, tenantId, "webhook.main", now))) return false;
  // Checked again before each call: an address stored before the rule, or written past it, is never called (./egress.ts).
  if (!egressAllowed(h.url)) {
    logEvent("warn", "webhook.refused_address", { tenant: tenantId, type: event.type });
    return false;
  }
  // The secret as sealed for this company's row (or a plain one written before 30 Nov). One that does not open here
  // (another company's, another key's) signs nothing, and nothing is sent.
  const secret = await openFieldOrNull("webhooks", tenantId, "main", h.secret, sql);
  if (secret === null) {
    logEvent("warn", "webhook.secret_unreadable", { tenant: tenantId, type: event.type });
    return false;
  }
  const keep = !farewell && !cap.bucket;
  // Offered before (a push sent again, an engine that restarted): one event, one id, one chain of tries. True when it arrived.
  const own = keep ? await eventIdOf(tenantId, event.type, event.data) : null;
  const stands = own ? await eventStands(db, own) : null;
  if (stands) return stands === "delivered";
  // A payment.paid offered after that same payment was reopened (a crash told late) is no longer true: not sent.
  const undone = own && event.type === "payment.paid" ? await eventIdOf(tenantId, "payment.reopened", event.data) : null;
  if (undone && event.data?.paid_count && await eventStands(db, undone)) return false;
  if (!(await withinRate(sql, `${cap.bucket ?? "hook"}:${tenantId}`, now, { windowSec: 3600, max: cap.max ?? HOOK_EVENTS_PER_HOUR }))) {
    logEvent("warn", "webhook.capped", { tenant: tenantId, type: event.type });
    return false;
  }
  const id = own ?? `evt_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  const body = JSON.stringify({ id, type: event.type, created_at: now.toISOString(), ...(event.alert ? { alert: event.alert } : {}), ...(event.data ? { data: event.data } : {}) });
  if (keep && !(await writeEvent(db, { id, type: event.type, body, ref: await hookRef(secret) }, now))) return false;
  const headers = await signedHeaders(tenantId, secret, body, now);
  let status = 0;
  for (let attempt = 1; attempt <= HOOK_ATTEMPTS; attempt++) {
    status = await postOnce(out, h.url, headers, body);
    if (taken(status)) break;
    if (attempt < HOOK_ATTEMPTS && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
  }
  const ok = taken(status);
  const failures = ok ? 0 : h.consecutive_failures + 1;
  await db.apply([db.update("webhooks", { id: "main" }, { consecutive_failures: failures, last_attempt_at: now.toISOString(), last_status: status, ...(failures >= HOOK_OFF_AFTER ? { disabled_at: now.toISOString() } : {}) }),
    ...(keep ? [firstTryDone(db, id, status)] : []), ...(failures >= HOOK_OFF_AFTER ? [stopWaiting(db)] : [])]);
  if (keep) await prune(db);
  logEvent(ok ? "info" : "warn", "webhook.delivery", { tenant: tenantId, type: event.type, code: event.alert?.code ?? null, status, failures, ...(failures >= HOOK_OFF_AFTER ? { disabled: true } : {}) });
  return ok;
}

/**
 * A security event the company's owners must know about (an owner recovery issued or completed, a staged export made or
 * fetched), sent to their webhook like an alert. Its data are ids and times only; never a secret or a person's name.
 */
export async function notify(sql: Sql, tenantId: string, type: string, data: Record<string, string>, now: Date, out: Outbound | undefined, retryDelayMs = 500, cap: HookCap = {}): Promise<boolean> {
  return deliver(sql, tenantId, { type, data }, now, out, retryDelayMs, cap);
}

/** Tests an owner sends in an hour. */
export const HOOK_TESTS_PER_HOUR = 10;

/**
 * The owner's "Send a test": one signed webhook.test event, now, so they see it arrive and can try their check of the
 * signature. It holds nothing of the company, so it goes out before the webhook's wait is over too; it is not sent
 * again. A test that arrives switches a webhook that was off back on.
 */
export async function testWebhook(sql: Sql, tenantId: string, now: Date, out: Outbound | undefined): Promise<{ delivered: boolean; status: number }> {
  const db = new TenantDb(sql, tenantId);
  const h = await db.one<{ url: string; secret: string; created_at: string }>("webhooks", { id: "main" });
  if (!h) throw new MonitorRefused("no webhook is set");
  if (!out || !egressAllowed(h.url)) throw new MonitorRefused("this webhook's address may not be called");
  const secret = await openFieldOrNull("webhooks", tenantId, "main", h.secret, sql);
  if (secret === null) throw new MonitorRefused("the webhook's secret does not open here; set the webhook again");
  if (!(await withinRate(sql, `hooktest:${tenantId}`, now, { windowSec: 3600, max: HOOK_TESTS_PER_HOUR }))) throw new MonitorRefused(`at most ${HOOK_TESTS_PER_HOUR} tests an hour`);
  const body = JSON.stringify({ id: `evt_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, type: "webhook.test", created_at: now.toISOString(), data: { note: "a test from Purser; nothing happened" } });
  const status = await postOnce(out, h.url, await signedHeaders(tenantId, secret, body, now), body);
  const delivered = taken(status);
  await db.apply([db.update("webhooks", { id: "main", created_at: h.created_at }, { last_attempt_at: now.toISOString(), last_status: status, ...(delivered ? { consecutive_failures: 0, disabled_at: null } : {}) })]);
  logEvent(delivered ? "info" : "warn", "webhook.test", { tenant: tenantId, status }, now);
  return { delivered, status };
}

/**
 * The hourly cap an event counts against: the webhook's own (HOOK_EVENTS_PER_HOUR) by default; the forwarded security
 * events (./evidenceSink.ts, security.events) count in a bucket of their own, so they never use up the approval alerts' hour.
 */
export interface HookCap { bucket?: string; max?: number }
