// A payment waits, a payment was made, the books closed: found by comparing a company's read model before and after a
// batch is stored, and told to the people and places the company chose. One function for both ways a batch comes in: a
// runner's push (POST /v1/sync, ./app.ts) and Purser Cloud's own engine (./engine/target.ts). Until 24 Dec 2026 the
// engine's feed told nobody.
//
// Told: the company's channels (./chatHooks.ts), its people's alerts (./alerts.ts), the approvers' phones
// (./headless/push.ts) and its signed webhook (./monitor.ts notify). A message only tells; nothing here approves or pays.
//
// The engine's side, on purpose:
//   - after the batch is stored, and aside (waitUntil): a dead channel never holds up or fails a feed or a payment;
//   - NEVER TWICE rather than never lost. Each send first claims its row in alert_deliveries, so a feed that is sent
//     again, or resumed after a crash, tells no place a second time. Before the batch is stored, a note of what is about
//     to happen is written there too (channel "event"); a crash after the store and before the telling leaves it open,
//     and the company's next feed tells it. What a crash can still lose is one place's message, in the moment between
//     its claim and its send;
//   - the first fill of an empty read model is history, not news: only a payment that began to wait in the last fifteen
//     minutes is told;
//   - a /try test company and the guests' demo company tell nobody, and nothing leaves for a closed company or while the
//     platform is frozen (the notes stay open and are told after it).
// A runner's push keeps what it did: its gates and its answer are the route's own.

import { DEMO_CONNECTOR_TENANT, withinRate } from "./auth.js";
import { dispatchApprovalAlert, providersOf, type AlertProviders, type DispatchEnv, type ProviderBindings } from "./alerts.js";
import { postEvent, type ChatEnv } from "./chatHooks.js";
import { eventsOf, statusesBefore, type BusinessEvent } from "./connections.js";
import { sha256Hex } from "./crypto.js";
import type { EngineApi } from "./engine/api.js";
import { refuseWhenClosed } from "./engine/closedCompany.js";
import { waitingCount } from "./headless/asks.js";
import { pushWaiting, vapidOf, type VapidBindings } from "./headless/push.js";
import type { HeadlessConfig } from "./headless/routes.js";
import { logEvent } from "./log.js";
import { notify, type Outbound } from "./monitor.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { freezeState } from "./platformFreeze.js";
import type { Sql } from "./store.js";
import type { SyncBatch } from "./sync.js";
import { TenantDb, WriteConflict } from "./tenant.js";

/** What telling needs of a deployment. */
export interface TellEnv extends OwnerNoticeEnv {
  sql: Sql; origin: string; outbound?: Outbound | undefined; alerts?: AlertProviders | undefined; retryDelayMs?: number | undefined;
  headless?: HeadlessConfig | undefined; engine?: ((tenantId: string) => EngineApi) | undefined; waitUntil?: ((p: Promise<unknown>) => void) | undefined;
}

/** The same from a Durable Object's bindings, which are the Worker's own. */
export function tellEnvOf(b: ProviderBindings & VapidBindings & { ORIGIN: string }, sql: Sql, outbound: Outbound, waitUntil?: (p: Promise<unknown>) => void): TellEnv {
  const vapid = vapidOf(b);
  return { sql, origin: b.ORIGIN, outbound, alerts: providersOf(b, outbound), retryDelayMs: 500, ...(vapid ? { headless: { vapid } } : {}), ...(waitUntil ? { waitUntil } : {}) };
}

/** What sending to a company's targets and channels needs; every owner is told when one is switched off. */
export function sendEnv(env: TellEnv, tenantId: string, now: Date): DispatchEnv & ChatEnv {
  return {
    sql: env.sql, tenantId, now, out: env.outbound, providers: env.alerts, retryDelayMs: env.retryDelayMs ?? 500, origin: env.origin, testMoney: env.alerts?.testMoney ?? true,
    onOff: async (what) => { await tellEveryOwner(env, tenantId, { kind: "alert.channel_off", actor: "purser", detail: { channel: what }, hook: "security.alert_channel_off" }, now); },
  };
}

const claimId = async (tenantId: string, key: string) => `ad_${(await sha256Hex(`${tenantId}|${key}`)).slice(0, 32)}`;
/** Writes a claim; false when it was there already: whoever wrote it sends, or has sent. */
async function claim(db: TenantDb, a: { key: string; about: string; channel: string; target: string; mask: string }, now: Date): Promise<string | null> {
  const id = await claimId(db.tenantId, `${a.key}|${a.target}`), iso = now.toISOString();
  try {
    await db.apply([db.insert("alert_deliveries", { id, event_key: a.key, invoice_id: a.about, channel: a.channel, target_id: a.target, target_mask: a.mask, status: "sending", attempts: 0, http_status: null, provider_ref: null, created_at: iso, updated_at: iso })]);
    return id;
  } catch (e) {
    if (e instanceof WriteConflict) return null;
    throw e;
  }
}
const settle = (db: TenantDb, id: string, status: "sending" | "sent" | "failed" | "capped", now: Date) => db.apply([db.update("alert_deliveries", { id }, { status, updated_at: now.toISOString() })]);

/** Phone notices a company's people may get in an hour. */
export const PUSHES_PER_HOUR = 30;

/**
 * The approvers' phones hear once that something waits, whatever number of payments one batch brought. Each payment is
 * claimed first, so the same event again sends nothing; one that an AI's or a chat's ask brought (./headless/) was told
 * when it was asked and is not told again. The count is what waits now; a tap opens the payment when exactly one waits,
 * else the list. Off without the VAPID keys.
 */
export async function tellPhones(env: TellEnv, tenantId: string, events: readonly BusinessEvent[], now: Date): Promise<{ sent: number; removed: number } | null> {
  const vapid = env.headless?.vapid;
  const ids = [...new Set(events.filter((e) => e.type === "approval.needed").map((e) => e.data.invoice_id ?? ""))].filter(Boolean).sort();
  if (!ids.length || !vapid || !env.outbound) return null;
  const db = new TenantDb(env.sql, tenantId);
  if (!(await db.count("headless_push_subs", { removed_at: null }))) return null;
  const waiting = await db.select<{ id: string; updated_at: string }>("invoices", { status: "waiting_cfo" }, { limit: 500 });
  const at = new Map(waiting.map((i) => [i.id, i.updated_at]));
  const asked = new Set((await db.select<{ terms_json: string; filed_at: string | null; status: string }>("headless_asks", { kind: "payment" }, { order: ["proposed_at"], desc: true, limit: 100 }))
    .filter((a) => a.status === "waiting" || (a.filed_at !== null && now.getTime() - Date.parse(a.filed_at) < 10 * 60_000))
    .map((a) => (JSON.parse(a.terms_json) as { invoice_id?: unknown }).invoice_id));
  const mine: string[] = [];
  for (const id of ids) {
    if (asked.has(id)) continue;
    const c = await claim(db, { key: `push|${id}|${at.get(id) ?? ""}`, about: id, channel: "push", target: "push", mask: "the approvers' phones" }, now);
    if (c) mine.push(c);
  }
  if (!mine.length) return null;
  const done = async (s: "sent" | "failed" | "capped") => { for (const c of mine) await settle(db, c, s, now); };
  if (!(await withinRate(env.sql, `push:${tenantId}`, now, { windowSec: 3600, max: PUSHES_PER_HOUR }))) { await done("capped"); return null; }
  const w = await waitingCount(db, now, env.engine?.(tenantId) ?? null);
  const n = Math.max(w.total, w.asks + waiting.length, 1);
  const r = await pushWaiting({ sql: env.sql, outbound: env.outbound, vapid }, tenantId, n, now, n === 1 ? ids[0] : undefined);
  await done(r.sent ? "sent" : "failed");
  return r;
}

/**
 * Tells what happened. The company's channels, alerts and phones go aside where the deployment can (waitUntil); the
 * signed webhook's payment.paid, payment.reopened and books.closed are awaited, as a runner's push always did. `once`: those
 * are claimed as well, for a caller that may ask twice.
 */
async function tell(env: TellEnv, tenantId: string, found: readonly BusinessEvent[], now: Date, once: boolean): Promise<{ aside: Promise<unknown> }> {
  // The bank sent a payment back: its invoice is open again under the proposal that was signed and paid. Nobody can sign
  // that one, so "a payment waits for you" would be untrue; payment.reopened says what happened. A new proposal is told.
  const back = new Set(found.filter((e) => e.type === "payment.reopened").map((e) => `${e.data.invoice_id}|${e.data.proposal_id ?? ""}`));
  const events = found.filter((e) => e.type !== "approval.needed" || !back.has(`${e.data.invoice_id}|${e.data.proposal_id ?? ""}`));
  const db = new TenantDb(env.sql, tenantId), to = sendEnv(env, tenantId, now), aside: Promise<unknown>[] = [];
  const quietly = (what: string, p: Promise<unknown>) => aside.push(p.catch((x: unknown) => logEvent("warn", what, { tenant: tenantId, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" })));
  if (events.length) quietly("push.dispatch_failed", tellPhones(env, tenantId, events, now));
  const hasChat = events.length > 0 && (await db.count("chat_hooks", { disabled_at: null })) > 0;
  for (const e of events) {
    if (hasChat) quietly("chat_hook.dispatch_failed", postEvent(to, e));
    // approval.needed reaches the signed webhook as one of the alert's channels, claimed like the others.
    if (e.type === "approval.needed") quietly("alert.dispatch_failed", dispatchApprovalAlert(to, e.data));
    else if (!once || await claim(db, { key: `${e.type}|${e.data.invoice_id ?? e.data.entry_id ?? ""}|${e.data.paid_at ?? e.data.reopened_at ?? e.data.year ?? ""}|${e.data.paid_count ?? ""}`, about: e.data.invoice_id ?? `books ${e.data.year ?? ""}`, channel: "event", target: "event.webhook", mask: "the company's webhook" }, now)) {
      await notify(env.sql, tenantId, e.type, e.data, now, env.outbound, env.retryDelayMs);
    }
  }
  return { aside: Promise.all(aside) };
}

/** A runner's push: stored by the route, then told. Answers once the signed webhook's events are out, as before. */
export async function tellAfterPush(env: TellEnv, db: TenantDb, batch: SyncBatch, before: Map<string, string>, ledgerHead: number, now: Date): Promise<void> {
  const { aside } = await tell(env, db.tenantId, await eventsOf(db, batch, before, ledgerHead, env.origin), now, false);
  if (env.waitUntil) env.waitUntil(aside);
  else await aside;
}

/** How recent a waiting payment is told on the first fill of an empty read model. */
export const FIRST_FILL_MS = 15 * 60_000;
/** An open note is looked at again after this long: before it, the feed that wrote it may still be telling. */
const NOTE_AGAIN_MS = 2 * 60_000;
const NOTE = "event.note";

const tellsNobody = (tenantId: string): boolean => tenantId.startsWith("t_try_") || tenantId === DEMO_CONNECTOR_TENANT;

/**
 * A payment filed for the CFO reaches the read model, and with it the people, now: until 24 Dec 2026 that waited for the
 * next feed, which only some screens asked for. Aside where it can (the object's waitUntil); its failure never unsays
 * the filing, and the next feed makes it good. A payment the agents made alone was fed as it was paid.
 */
export async function fedWhenFiled<T extends { ok: boolean; alone?: unknown }>(sql: Sql, tenantId: string, out: T, feed: () => Promise<{ error: string | null }>, waitUntil?: (p: Promise<unknown>) => void): Promise<T> {
  if (!out.ok || out.alone || tellsNobody(tenantId)) return out;
  const work = refuseWhenClosed(sql, tenantId, "sync").then(feed).then((s) => { if (s.error) throw new Error(s.error); }).catch((e: unknown) => failed(tenantId, "events.feed_failed", e));
  if (waitUntil) waitUntil(work);
  else await work;
  return out;
}

interface Note { id: string; event_key: string; invoice_id: string; created_at: string }

/** Purser Cloud's own engine: stores a batch through `apply`, then tells what it changed. What telling does never reaches the feed. */
export async function applyAndTell<T>(from: TellEnv, db: TenantDb, batch: SyncBatch, now: Date, o: { firstFill: boolean; apply: () => Promise<T> }): Promise<T> {
  if (tellsNobody(db.tenantId)) return o.apply();
  // The engine is in the middle of an action when it feeds: asking it anything here would wait for itself.
  const env: TellEnv = { ...from, engine: undefined };
  const tenantId = db.tenantId, iso = now.toISOString();
  let before = new Map<string, string>(), head = 0;
  const notes: string[] = [];
  let looked = false;
  try {
    before = await statusesBefore(db, batch);
    head = (await db.select<{ entry_id: number }>("ledger_entries", {}, { order: ["entry_id"], desc: true, limit: 1 }))[0]?.entry_id ?? 0;
    looked = true;
    for (const i of batch.invoices) {
      const was = before.get(i.id);
      if (i.status === was || (o.firstFill && !recent(i.updated_at, now))) continue;
      const type = was === "paid" ? "payment.reopened" : i.status === "waiting_cfo" ? "approval.needed" : i.status === "paid" && was ? "payment.paid" : null;
      if (!type) continue;
      const a = { key: `${type}|${i.id}|${i.updated_at}`, about: i.id, channel: "event", target: NOTE, mask: "a note to tell" };
      notes.push(await claim(db, a, now) ?? await claimId(tenantId, `${a.key}|${NOTE}`));
    }
  } catch (e) { failed(tenantId, "events.note_failed", e); }
  const applied = await o.apply();
  const work = (async () => {
    try {
      // Nothing leaves while the platform is frozen, nor for a company that closed meanwhile; an open note waits.
      const open = await env.sql.first<{ ok: number }>("SELECT 1 AS ok FROM tenants WHERE id = ? AND closed_at IS NULL", [tenantId]);
      if (!open || (await freezeState(env.sql)).on) return;
      if (looked) {
        const at = new Map(batch.invoices.map((i) => [i.id, i.updated_at]));
        const events = (await eventsOf(db, batch, before, head, env.origin)).filter((e) => !o.firstFill || (e.type === "approval.needed" && recent(at.get(e.data.invoice_id ?? "") ?? "", now)));
        await (await tell(env, tenantId, events, now, true)).aside;
        for (const id of notes) await settle(db, id, "sent", now);
      }
      // What a crash or a freeze left untold: only when the payment still stands as the note says.
      const left = (await db.select<Note>("alert_deliveries", { channel: "event", target_id: NOTE, status: "sending" }, { order: ["created_at"], limit: 50 }))
        .filter((n) => !notes.includes(n.id) && Date.parse(n.created_at) <= now.getTime() - NOTE_AGAIN_MS);
      for (const n of left) {
        const [type, moment] = [n.event_key.split("|")[0], n.event_key.split("|").at(-1)];
        const row = await db.one<{ status: string; updated_at: string }>("invoices", { id: n.invoice_id });
        const stands = row && row.updated_at === moment && (type === "payment.reopened" ? row.status !== "paid" : row.status === (type === "payment.paid" ? "paid" : "waiting_cfo"));
        if (stands) {
          const one = { invoices: [{ id: n.invoice_id, updated_at: row.updated_at }], ledger_entries: [] } as unknown as SyncBatch;
          const was = new Map([[n.invoice_id, type === "payment.reopened" ? "paid" : "before"]]);
          await (await tell(env, tenantId, await eventsOf(db, one, was, 0, env.origin), now, true)).aside;
        }
        await db.apply([db.update("alert_deliveries", { id: n.id }, { status: stands ? "sent" : "failed", updated_at: iso })]);
      }
    } catch (e) { failed(tenantId, "events.tell_failed", e); }
  })();
  if (env.waitUntil) env.waitUntil(work);
  else await work;
  return applied;
}

const recent = (iso: string, now: Date): boolean => now.getTime() - Date.parse(iso) <= FIRST_FILL_MS;
const failed = (tenant: string, what: string, e: unknown) => logEvent("warn", what, { tenant, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
