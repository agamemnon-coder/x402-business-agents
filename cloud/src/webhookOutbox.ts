// The company's webhook when its receiver is down (24 Dec 2026; migration 0082, docs/connections.md). Every event for
// the signed webhook (./monitor.ts) is written to webhook_outbox before it is sent. The three quick tries stay in the
// request; what the receiver did not take is sent again by the five-minute job, after 5 and 30 minutes and 2, 6 and 24
// hours, then given up and shown to the owners, who may send it once more by hand.
//
// What holds:
//   - every try carries the same event id and the same body, with its own time and signature;
//   - a business event offered twice (a push sent again, an engine that restarted half way) is one event: its id comes
//     from the company, the kind and the payment's or approval's own id (eventIdOf), and its row is written once. This
//     holds for a request and for the engine's Durable Object alike, since only the database decides;
//   - an event goes only to the webhook it was made for: hook_ref is a one-way mark of that webhook's own secret, so
//     after the webhook is replaced, removed or switched off nothing older is sent (the rows are stopped as well);
//   - two runs at once never send the same row: a run first claims it with an update that holds only for the try it saw;
//   - the address and the sealed secret are checked and opened again before each send (./egress.ts, ./sealedFields.ts);
//   - the rows are bounded: OUTBOX_WAITING_MAX wait and OUTBOX_KEPT finished ones are kept, for OUTBOX_DAYS days, and a
//     delivered or stopped event's body is emptied at once. A body holds ids, amounts and days, as the webhook always did.
import { WEBHOOK_PQ_HEADER, webhookPqHeader } from "../../src/crypto/compositeSig.js";
import { sha256Hex } from "./crypto.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { companySigner } from "./pqSigning.js";
import { openFieldOrNull } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { TenantDb, type Stmt } from "./tenant.js";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** How long after each failed send the next one comes; after the last one the event is given up. */
export const RETRY_AFTER_MS = [5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 24 * HOUR] as const;
/** Sends in all: the first (with its three quick tries) and one per step above. */
export const OUTBOX_SENDS = RETRY_AFTER_MS.length + 1;
export const OUTBOX_WAITING_MAX = 200;
export const OUTBOX_KEPT = 100;
export const OUTBOX_DAYS = 14;
/** One run of the job: rows in all, rows of one company, sends at the same moment. */
export const RETRY_BATCH = 100, RETRY_PER_COMPANY = 20, RETRY_AT_ONCE = 10;

export type OutboxStatus = "waiting" | "delivered" | "given_up" | "stopped";
export interface OutboxRow { id: string; hook_ref: string; type: string; body: string; status: OutboxStatus; attempts: number; created_at: string; next_at: string | null; last_attempt_at: string | null; last_status: number | null }
interface Hook { url: string; secret: string; created_at: string; disabled_at: string | null }

export class OutboxRefused extends Error {
  constructor(readonly status: 404 | 409, message: string) { super(message); }
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The headers of one send: signed over `${t}.${body}` with the webhook's secret, and ML-DSA-65 beside it where there is a key. */
export async function signedHeaders(tenantId: string, secret: string, body: string, now: Date): Promise<Record<string, string>> {
  const t = Math.floor(now.getTime() / 1000);
  // Beside the HMAC (12 Dec 2026; docs/security/post-quantum.md): ML-DSA-65 by the company's webhook key (./pqSigning.ts)
  // over the same `${t}.${body}`, published at GET /v1/pq/keys. A receiver may check either; without the signing secret
  // the header is left out, never filled with anything weaker.
  const pq = companySigner(tenantId, "webhook");
  return { "content-type": "application/json", "user-agent": "PurserCloud-Webhook/1", "x-purser-signature": `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`, ...(pq ? { [WEBHOOK_PQ_HEADER]: webhookPqHeader(pq, t, body) } : {}) };
}

/** One POST, five seconds at most, no redirect followed: the receiver's status, or 0 when nothing answered. */
export async function postOnce(out: Outbound, url: string, headers: Record<string, string>, body: string): Promise<number> {
  try {
    const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(5000) : undefined;
    return (await out(url, { method: "POST", headers, body, redirect: "manual", ...(signal ? { signal } : {}) })).status;
  } catch { return 0; }
}
export const taken = (status: number): boolean => status >= 200 && status < 300;

/** A one-way mark of the webhook an event was made for: from its secret, which is new each time the webhook is set. */
export async function hookRef(secret: string): Promise<string> { return (await sha256Hex(`purser/webhook-ref/v1|${secret}`)).slice(0, 32); }

/** Nothing older goes out any more: with the write that replaces, removes or switches off the webhook. */
export const stopWaiting = (db: TenantDb): Stmt => db.update("webhook_outbox", { status: "waiting" }, { status: "stopped", next_at: null, body: "" });

/**
 * The id of an event that says one thing happened once to one payment, approval or year: the same whoever offers it and
 * however often. Without a payment's or proposal's id the event's own data tells one from the next (an invoice that
 * waits again on another day is new). A payment that was paid, reopened and paid again is heard each time: paid_count
 * (./connections.ts) is one higher then, and the same in every replay. Null for every other kind: each of those is an
 * event of its own.
 */
export async function eventIdOf(tenantId: string, type: string, data: Record<string, string> | undefined): Promise<string | null> {
  if (!data || !["payment.paid", "payment.reopened", "approval.needed", "books.closed"].includes(type)) return null;
  const own = data.invoice_id && data.paid_count ? [data.invoice_id, "paid", data.paid_count] : data.payment_id || data.proposal_id ? [data.invoice_id ?? "", data.proposal_id ?? "", data.payment_id ?? ""] : Object.entries(data).sort(([a], [b]) => (a < b ? -1 : 1));
  return `evt_${(await sha256Hex(JSON.stringify(["purser/webhook-event/v1", tenantId, type, own]))).slice(0, 32)}`;
}

/**
 * An invoice that is paid no more: its payment.paid that still waits, or that was given up, is not sent any more (one a
 * send is under way for may still arrive). Only that time it was paid and the ones before: a replay stops nothing newer.
 */
export const stopPaid = (db: TenantDb, data: Record<string, string>): Stmt => ({
  sql: `UPDATE webhook_outbox SET status = 'stopped', next_at = NULL, body = '' WHERE tenant_id = ? AND type = 'payment.paid' AND status IN ('waiting', 'given_up')
    AND CASE WHEN json_valid(body) THEN json_extract(body, '$.data.invoice_id') = ? AND CAST(COALESCE(json_extract(body, '$.data.paid_count'), '0') AS INTEGER) <= CAST(? AS INTEGER) ELSE 0 END`,
  params: [db.tenantId, data.invoice_id ?? "", data.paid_count ?? "0"],
});

/** How an event with this id stands, or null when there is none. */
export const eventStands = async (db: TenantDb, id: string): Promise<OutboxStatus | null> => (await db.one<OutboxRow>("webhook_outbox", { id }))?.status ?? null;

/** An event written before its first try. If that try dies half way, the job takes it from here. False: it was there already. */
export async function writeEvent(db: TenantDb, e: { id: string; type: string; body: string; ref: string }, now: Date): Promise<boolean> {
  const iso = now.toISOString();
  const waiting = await db.count("webhook_outbox", { status: "waiting" });
  if (waiting >= OUTBOX_WAITING_MAX) {
    const old = await db.select<{ id: string }>("webhook_outbox", { status: "waiting" }, { order: ["created_at", "id"], limit: waiting - OUTBOX_WAITING_MAX + 1 });
    for (const r of old) await db.change(db.update("webhook_outbox", { id: r.id, status: "waiting" }, { status: "given_up", next_at: null }));
  }
  const row = db.insert("webhook_outbox", { id: e.id, hook_ref: e.ref, type: e.type, body: e.body, status: "waiting", attempts: 1, created_at: iso, next_at: new Date(now.getTime() + RETRY_AFTER_MS[0]).toISOString(), last_attempt_at: iso, last_status: null });
  return (await db.change({ ...row, sql: `${row.sql} ON CONFLICT (tenant_id, id) DO NOTHING` })) === 1;
}

/** What the first try came to: delivered, or waiting for the job. */
export const firstTryDone = (db: TenantDb, id: string, status: number): Stmt =>
  db.update("webhook_outbox", { id, status: "waiting" }, taken(status) ? { status: "delivered", next_at: null, body: "", last_status: status } : { last_status: status });

/** The webhook an event may go to now: set, on, allowed, its secret opening here; else null. */
async function liveHook(sql: Sql, db: TenantDb): Promise<{ hook: Hook; secret: string; ref: string } | null> {
  const hook = await db.one<Hook>("webhooks", { id: "main" });
  if (!hook || hook.disabled_at || !egressAllowed(hook.url)) return null;
  const secret = await openFieldOrNull("webhooks", db.tenantId, "main", hook.secret, sql);
  return secret === null ? null : { hook, secret, ref: await hookRef(secret) };
}

/** Claims a row for one send: true for one run only. The row already says what holds if this run dies after it. */
async function claim(db: TenantDb, r: OutboxRow, now: Date): Promise<boolean> {
  const next = RETRY_AFTER_MS[r.attempts];
  const set = { attempts: r.attempts + 1, last_attempt_at: now.toISOString(), ...(r.status === "waiting" && next !== undefined ? { next_at: new Date(now.getTime() + next).toISOString() } : { status: "given_up", next_at: null }) };
  return (await db.change(db.update("webhook_outbox", { id: r.id, status: r.status, attempts: r.attempts, next_at: r.next_at }, set))) === 1;
}

/** Sends a claimed row once and records what came of it. */
async function sendRow(db: TenantDb, live: { hook: Hook; secret: string }, r: OutboxRow, now: Date, out: Outbound): Promise<number> {
  const status = await postOnce(out, live.hook.url, await signedHeaders(db.tenantId, live.secret, r.body, now), r.body);
  const ok = taken(status);
  const mine = { id: r.id, attempts: r.attempts + 1 };
  await db.apply([
    db.update("webhook_outbox", { ...mine, status: { in: ["waiting", "given_up"] } }, ok ? { status: "delivered", next_at: null, body: "", last_status: status } : { last_status: status }),
    // One event counts once toward the twenty that switch the webhook off (its first try, ./monitor.ts); one that arrives
    // ends the count. Only for the webhook it was sent to (created_at is new when an owner sets another).
    db.update("webhooks", { id: "main", created_at: live.hook.created_at }, { last_attempt_at: now.toISOString(), last_status: status, ...(ok ? { consecutive_failures: 0 } : {}) }),
  ]);
  logEvent(ok ? "info" : "warn", "webhook.retry", { tenant: db.tenantId, type: r.type, event: r.id, status, attempt: r.attempts + 1 }, now);
  return status;
}

export interface RetryReport { due: number; sent: number; delivered: number; stopped: number }

/**
 * The five-minute job: every event whose next try is due, at most RETRY_PER_COMPANY of one company, so one company's
 * dead receiver never keeps another's waiting. A company that closed, or whose webhook is not the one the event was
 * for, gets nothing: the row is stopped. Where the secret does not open now, nothing is sent and the row waits its next step.
 */
export async function retryWebhooks(sql: Sql, clock: () => Date, out: Outbound | undefined): Promise<RetryReport> {
  const report: RetryReport = { due: 0, sent: 0, delivered: 0, stopped: 0 };
  if (!out) return report;
  const start = clock();
  await sql.run("DELETE FROM webhook_outbox WHERE created_at < ?", [new Date(start.getTime() - OUTBOX_DAYS * 24 * HOUR).toISOString()]);
  const due = await sql.all<OutboxRow & { tenant_id: string; closed_at: string | null }>(`SELECT o.*, t.closed_at FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY next_at, id) AS place FROM webhook_outbox WHERE status = 'waiting' AND next_at <= ?) o
    JOIN tenants t ON t.id = o.tenant_id WHERE o.place <= ? ORDER BY o.next_at, o.id LIMIT ?`, [start.toISOString(), RETRY_PER_COMPANY, RETRY_BATCH]);
  report.due = due.length;
  const one = async (r: (typeof due)[number]): Promise<void> => {
    try {
      const db = new TenantDb(sql, r.tenant_id);
      const hook = r.closed_at ? null : await db.one<Hook>("webhooks", { id: "main" });
      const live = hook ? await liveHook(sql, db) : null;
      if (!hook || hook.disabled_at || (live && live.ref !== r.hook_ref)) {
        report.stopped += await db.change(db.update("webhook_outbox", { id: r.id, status: "waiting" }, { status: "stopped", next_at: null, body: "" }));
        return;
      }
      const now = clock();
      if (!live) { await claim(db, r, now); logEvent("warn", "webhook.retry_not_sent", { tenant: r.tenant_id, event: r.id }, now); return; }
      if (!(await claim(db, r, now))) return;
      report.sent++;
      if (taken(await sendRow(db, live, r, now, out))) report.delivered++;
    } catch (e) {
      logEvent("error", "webhook.retry_failed", { tenant: r.tenant_id, event: r.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, start);
    }
  };
  for (let i = 0; i < due.length; i += RETRY_AT_ONCE) await Promise.all(due.slice(i, i + RETRY_AT_ONCE).map(one));
  for (const id of new Set(due.map((r) => r.tenant_id))) await prune(new TenantDb(sql, id));
  return report;
}

/** The newest OUTBOX_KEPT finished events stay; the older ones go. */
export async function prune(db: TenantDb): Promise<void> {
  const done = { status: { in: ["delivered", "given_up", "stopped"] } };
  const edge = (await db.select<{ created_at: string }>("webhook_outbox", done, { order: ["created_at", "id"], desc: true, limit: OUTBOX_KEPT + 1 }))[OUTBOX_KEPT];
  if (edge) await db.apply([db.delete("webhook_outbox", { ...done, created_at: { op: "<=", v: edge.created_at } })]);
}

/** The owners' list: the newest events first, how each one stands; never its body or its webhook's mark. */
export async function lastDeliveries(sql: Sql, tenantId: string, limit = 20): Promise<Record<string, unknown>[]> {
  const db = new TenantDb(sql, tenantId);
  const rows = await db.select<OutboxRow>("webhook_outbox", {}, { order: ["created_at", "id"], desc: true, limit });
  const live = rows.some((r) => r.status === "given_up") ? await liveHook(sql, db) : null;
  return rows.map((r) => ({ id: r.id, type: r.type, status: r.status, sends: r.attempts, last_status: r.last_status, created_at: r.created_at, last_attempt_at: r.last_attempt_at, next_at: r.next_at, can_send_again: r.status === "given_up" && r.body !== "" && live?.ref === r.hook_ref }));
}

/** An owner's "Send again" for an event that was given up: the same id and body, once, to the webhook it was for only. */
export async function sendAgain(sql: Sql, tenantId: string, id: string, now: Date, out: Outbound | undefined): Promise<{ id: string; delivered: boolean; status: number }> {
  const db = new TenantDb(sql, tenantId);
  const r = await db.one<OutboxRow>("webhook_outbox", { id });
  if (!r) throw new OutboxRefused(404, "no such event");
  if (r.status !== "given_up" || !r.body) throw new OutboxRefused(409, r.status === "waiting" ? "Purser is still sending this event by itself" : "this event is not waiting to be sent again");
  const live = await liveHook(sql, db);
  if (!live || !out || live.ref !== r.hook_ref) throw new OutboxRefused(409, "the webhook this event was for is off, or was replaced: it is not sent anywhere else");
  if (!(await claim(db, r, now))) throw new OutboxRefused(409, "this event is being sent already");
  const status = await sendRow(db, live, r, now, out);
  return { id, delivered: taken(status), status };
}
