// What a feed of the hosted engine tells the company's own systems (24 Dec 2026): the business events a runner's push
// raises (../connections.ts eventsOf, the same function and data), for a company whose engine runs here. Before this,
// only POST /v1/sync raised them, so a pilot's webhook heard nothing.
//
//   one row first   each event is a row of engine_events, keyed by its type, invoice, proposal and state, before it is
//                   sent: a repeated feed, or two workers, send it once.
//   never in the way  sending runs after the feed and is not waited for; what fails is logged. No payment, approval or
//                   feed waits for a receiver or fails with one.
//   tried again     at a later feed: three times at most, two minutes apart at least, within 24 hours. A stop between the
//                   sending and its note sends one twice, so a receiver keeps the invoice id and event type.
//
// An event only tells: ids, amounts, currency and days; no payee's name, no account, no way to approve. approval.needed
// goes to the people and the webhook the company chose (../alerts.ts) and to its chat hooks (without the payee and the
// reason), payment.paid and books.closed to the webhook and the chat hooks, each with the same hourly caps as before. A trial company (/try) and the demo company send none.
import { dispatchApprovalAlert, type DispatchEnv } from "../alerts.js";
import { postEvent } from "../chatHooks.js";
import { BUSINESS_EVENTS, type BusinessEvent } from "../connections.js";
import { isDemoTenant } from "../guest/guest.js";
import { logEvent } from "../log.js";
import { notify } from "../monitor.js";
import { TenantDb } from "../tenant.js";

export const EVENT_TRIES = 3;
const AGAIN_AFTER_MS = 2 * 60_000, FOR_MS = 24 * 3_600_000;
/** What approval.needed says of itself, for the program or agent that reads it. */
export const APPROVAL_NEEDED_NOTE = "approval.needed: a payment waits for the CFO's Face ID. This message approves nothing. Read the proposal for its state now.";

/** How the engine reaches the outside for its events; absent (a test, a local check), nothing is raised. */
export interface EngineTold { out: DispatchEnv["out"]; providers?: DispatchEnv["providers"]; retryDelayMs: number; origin: string }
interface EventRow { id: string; type: BusinessEvent["type"]; invoice_id: string | null; data_json: string; created_at: string; attempts: number; tried_at: string; sent_at: string | null }

export const raisesEvents = (tenantId: string): boolean => !tenantId.startsWith("t_try_") && !isDemoTenant(tenantId);
const failed = (tenant: string, x: unknown): void => { logEvent("warn", "engine_event.failed", { tenant, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); };

/**
 * After a payment was filed for the CFO: the read model is fed at once, or the company would hear that a signature is
 * asked only when somebody opens a page. The proposal stands in the ledger either way; a feed that fails changes no answer.
 */
export async function afterProposal<T extends { ok: boolean; alone?: unknown }>(out: T, tenantId: string, sync: () => Promise<unknown>): Promise<T> {
  if (out.ok && !out.alone && raisesEvents(tenantId)) await sync().catch((x: unknown) => { failed(tenantId, x); });
  return out;
}
const keyOf = (e: BusinessEvent): string => [e.type, e.data.invoice_id ?? e.data.year ?? "", e.data.proposal_id ?? e.data.entry_id ?? "", e.type === "payment.paid" ? "paid" : e.type === "approval.needed" ? "waiting" : "closed"].join("|").slice(0, 300);

/** One row per event, before anything is sent; an event already there changes nothing. */
export async function keepEvents(db: TenantDb, events: readonly BusinessEvent[], now: Date): Promise<void> {
  for (const e of events) {
    if (!(BUSINESS_EVENTS as readonly string[]).includes(e.type)) continue;
    const id = keyOf(e);
    if (await db.one("engine_events", { id })) continue;
    const data = e.type === "approval.needed" ? { ...e.data, note: APPROVAL_NEEDED_NOTE } : e.data;
    try { await db.change(db.insert("engine_events", { id, type: e.type, invoice_id: e.data.invoice_id ?? null, data_json: JSON.stringify(data), created_at: now.toISOString(), attempts: 0, tried_at: "", sent_at: null })); } catch (x) {
      // Another worker wrote it in between: it is there once.
      if (!(await db.one("engine_events", { id }))) throw x;
    }
  }
}

/** Sends the company's events that wait, each taken by one worker only (its row's try is counted before it is sent). Never throws. */
export async function flushEvents(env: DispatchEnv): Promise<void> {
  try {
    const db = new TenantDb(env.sql, env.tenantId);
    const rows = await db.select<EventRow>("engine_events", { sent_at: null, attempts: { op: "<", v: EVENT_TRIES }, created_at: { op: ">", v: new Date(env.now.getTime() - FOR_MS).toISOString() }, tried_at: { op: "<=", v: new Date(env.now.getTime() - AGAIN_AFTER_MS).toISOString() } }, { order: ["created_at"], limit: 50 });
    // The chat channels come after every alert: one that does not answer keeps nobody else waiting, and a request for a
    // signature lives twenty minutes.
    const chats: BusinessEvent[] = [];
    for (const r of rows) {
      const mine = await db.change(db.update("engine_events", { id: r.id, sent_at: null, attempts: r.attempts }, { attempts: r.attempts + 1, tried_at: env.now.toISOString() }));
      if (mine !== 1) continue;
      try {
        if (await sendOne(env, db, r, chats)) await db.change(db.update("engine_events", { id: r.id }, { sent_at: env.now.toISOString() }));
        else logEvent("warn", "engine_event.not_sent", { tenant: env.tenantId, type: r.type, attempt: r.attempts + 1 });
      } catch (x) { failed(env.tenantId, x); }
    }
    for (const e of chats) await postEvent({ sql: env.sql, tenantId: env.tenantId, now: env.now, out: env.out, retryDelayMs: env.retryDelayMs, origin: env.origin }, e).catch((x: unknown) => { failed(env.tenantId, x); });
  } catch (x) { failed(env.tenantId, x); }
}

/** Whether nothing is left to send of it: the webhook took it, or the company has none. What the chat channels hear goes into `chats`, at the first try only. */
async function sendOne(env: DispatchEnv, db: TenantDb, r: EventRow, chats: BusinessEvent[]): Promise<boolean> {
  const data = JSON.parse(r.data_json) as Record<string, string>;
  const hook = await db.one<{ disabled_at: string | null }>("webhooks", { id: "main" }), live = !!hook && !hook.disabled_at;
  const ring = () => notify(env.sql, env.tenantId, r.type, data, env.now, env.out, env.retryDelayMs);
  // The people the company chose are told once, at the first try; only the webhook is asked again, or an invoice changed
  // since (paid, say) would mail them a second time.
  if (r.type === "approval.needed" && r.attempts === 0) {
    // The channel under Slack and Teams too (31 Dec 2026: its screen promised it, and only a runner's push told it).
    chats.push({ type: r.type, data: { ...data, ...((env.providers?.testMoney ?? true) ? { test_money: "yes" } : {}) } });
    const mine = (await dispatchApprovalAlert(env, data)).find((d) => d.channel === "webhook");
    return !live || mine?.status === "sent";
  }
  if (r.type !== "approval.needed" && r.attempts === 0) chats.push({ type: r.type, data });
  return !live || await ring();
}
