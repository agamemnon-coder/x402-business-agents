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
//   - NEVER TWICE rather than never lost, for a chat, an e-mail and a phone. Each send first claims its row in
//     alert_deliveries, so a feed that is sent again, or resumed after a crash, tells no place a second time. Before the
//     batch is stored, a note of what is about to happen is written there too (channel "event"); a crash after the store
//     and before the telling leaves it open, and the next feed or push, or the five-minute job (tellOpenNotes), tells it. What a
//     crash can still lose is one place's message, in the moment between its claim and its send. The signed webhook
//     loses nothing there: its outbox is its claim and its queue (./webhookOutbox.ts);
//   - the first fill of an empty read model is history, not news, also when it is interrupted and goes on later: only a
//     payment that began to wait in the last fifteen minutes is told;
//   - a /try test company and the guests' demo company tell nobody, and a closed company neither;
//   - while the platform is frozen no NEW event is told: the notes stay open and are told after it. A webhook event that
//     was queued before the freeze is still sent again, on purpose: the freeze stops money, not notices already queued.
// A runner's push (pushAndTell) has the same notes, written once its gates let it pass; its gates and its answer are the
// route's own, and what it tells is what it always told. A push that is refused, or loses to another, tells nothing: a
// note counts only when the change it was written for is stored.

import { isClosingKey } from "../../src/ledger/reports.js";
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
export async function tellPhones(env: TellEnv, tenantId: string, events: readonly BusinessEvent[], now: Date, moments?: ReadonlyMap<string, string>): Promise<{ sent: number; removed: number } | null> {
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
    const c = await claim(db, { key: `push|${id}|${moments?.get(id) ?? at.get(id) ?? ""}`, about: id, channel: "push", target: "push", mask: "the approvers' phones" }, now);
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
 * Tells what happened, each event and each kind of place on its own: one that throws is logged and never skips the rest.
 * The company's channels, alerts and phones go aside where the deployment can (waitUntil), the alerts before the
 * channels (./chatHooks.ts); the signed webhook's payment.paid, payment.reopened and books.closed are awaited, as a
 * runner's push always did. The webhook needs no claim here: its outbox writes one event once, however often it is
 * offered (./webhookOutbox.ts eventIdOf). `moments`: since when each invoice stands so (dated), so telling it later is the same event.
 * `aside` answers whether nothing threw: only then is an event's note settled.
 */
async function tell(env: TellEnv, tenantId: string, found: readonly BusinessEvent[], now: Date, moments?: ReadonlyMap<string, string>): Promise<{ aside: Promise<boolean> }> {
  // The bank sent a payment back: its invoice is open again under the proposal that was signed and paid. Nobody can sign
  // that one, so "a payment waits for you" would be untrue; payment.reopened says what happened. A new proposal is told.
  const back = new Set(found.filter((e) => e.type === "payment.reopened").map((e) => `${e.data.invoice_id}|${e.data.proposal_id ?? ""}`));
  const events = found.filter((e) => e.type !== "approval.needed" || !back.has(`${e.data.invoice_id}|${e.data.proposal_id ?? ""}`));
  const db = new TenantDb(env.sql, tenantId), all = sendEnv(env, tenantId, now), aside: Promise<unknown>[] = [];
  let whole = true;
  const threw = (what: string) => (x: unknown) => { whole = false; failed(tenantId, what, x); };
  if (events.length) aside.push(tellPhones(env, tenantId, events, now, moments).catch(threw("push.dispatch_failed")));
  const hasChat = events.length > 0 && (await db.count("chat_hooks", { disabled_at: null })) > 0;
  for (const e of events) {
    const moment = moments?.get(e.data.invoice_id ?? ""), to = { ...all, ...(moment ? { moment } : {}) };
    // approval.needed reaches the signed webhook as one of the alert's channels.
    const alerts = e.type === "approval.needed" ? dispatchApprovalAlert(to, e.data).catch(threw("alert.dispatch_failed")) : null;
    if (alerts) aside.push(alerts);
    if (hasChat) aside.push(Promise.resolve(alerts).then(() => postEvent(to, e)).catch(threw("chat_hook.dispatch_failed")));
    if (!alerts) await notify(env.sql, tenantId, e.type, e.data, now, env.outbound, env.retryDelayMs).catch(threw("webhook.dispatch_failed"));
  }
  return { aside: Promise.all(aside).then(() => whole) };
}

/** How recent a waiting payment is told on the first fill of an empty read model. */
export const FIRST_FILL_MS = 15 * 60_000;
/** An open note is looked at again after this long: before it, the feed that wrote it may still be telling. */
const NOTE_AGAIN_MS = 2 * 60_000;
/** How often a note is told again when telling it throws; then it is given up. */
const NOTE_TRIES = 10;
/** What one run of the five-minute job looks at: of one company, and in all. */
export const NOTES_PER_COMPANY = 10, NOTES_PER_RUN = 50;
const NOTE = "event.note", FILL = "event.first_fill";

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

/**
 * The first fill of a company's read model, kept in its own row until a feed has sent everything: an engine that stopped
 * half way goes on with its first fill, and tells no burst of old events. No row: the fill was over before 24 Dec 2026.
 */
export const firstFill = {
  async begun(db: TenantDb, empty: boolean, now: Date): Promise<boolean> {
    if (tellsNobody(db.tenantId)) return false;
    const a = { key: "first_fill", about: "books", channel: "event", target: FILL, mask: "the first fill of the books" };
    try {
      const id = await claimId(db.tenantId, `${a.key}|${FILL}`);
      if (!empty) return (await db.one<{ status: string }>("alert_deliveries", { id }))?.status === "sending";
      if (!(await claim(db, a, now))) await settle(db, id, "sending", now);
    } catch (e) { failed(db.tenantId, "events.first_fill_failed", e); }
    // Not known: rather a payment not told than a burst.
    return true;
  },
  async over(db: TenantDb, now: Date): Promise<void> {
    try { await settle(db, await claimId(db.tenantId, `first_fill|${FILL}`), "sent", now); } catch (e) { failed(db.tenantId, "events.first_fill_failed", e); }
  },
};

/** A note of what is about to happen: `event_key` is its kind, `about`, which one (the proposal, the ledger entry) and the moment (or the entry's hash). */
interface Note { id: string; event_key: string; invoice_id: string; attempts: number; created_at: string }

/** One statement carries this many notes, as one JSON value: a push of thousands stays a handful of queries. */
const NOTES_PER_STATEMENT = 500;
const chunks = <T>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / NOTES_PER_STATEMENT) }, (_, i) => all.slice(i * NOTES_PER_STATEMENT, (i + 1) * NOTES_PER_STATEMENT));
type Found = { type: BusinessEvent["type"]; about: string; which: string; moment: string };
type Taken = Found & { id: string };

/**
 * The notes of one batch, all or none, in one transaction. There is no cap that leaves one out: a batch holds at most
 * 5000 invoices and 5000 entries (./sync.ts SyncBatch), and each of their events is noted. One that is there already
 * (the batch was refused or stopped before) stays; one given up meanwhile counts again, from now.
 */
async function writeNotes(db: TenantDb, found: readonly Found[], now: Date): Promise<Taken[]> {
  const iso = now.toISOString();
  const all = await Promise.all(found.map(async (f) => { const key = `${f.type}|${f.about}|${f.which}|${f.moment}`; return { ...f, key, id: await claimId(db.tenantId, `${key}|${NOTE}`) }; }));
  await db.apply(chunks(all).map((part) => ({
    sql: `INSERT INTO alert_deliveries (tenant_id, id, event_key, invoice_id, channel, target_id, target_mask, status, attempts, created_at, updated_at)
      SELECT ?, json_extract(value, '$.id'), json_extract(value, '$.key'), json_extract(value, '$.about'), 'event', ?, 'a note to tell', 'sending', 0, ?, ? FROM json_each(?) WHERE true
      ON CONFLICT (tenant_id, id) DO UPDATE SET status = 'sending', attempts = 0, created_at = excluded.created_at, updated_at = excluded.updated_at WHERE alert_deliveries.status = 'failed'`,
    params: [db.tenantId, NOTE, iso, iso, JSON.stringify(part)] })));
  return all;
}

/** A note's parts: its kind, which one (the proposal, the ledger entry) and the moment (or the entry's hash). */
function partsOf(n: Note): { type: string; which: string; moment: string } {
  const type = n.event_key.slice(0, n.event_key.indexOf("|")), rest = n.event_key.slice(type.length + n.invoice_id.length + 2), cut = rest.lastIndexOf("|");
  return { type, which: rest.slice(0, cut), moment: rest.slice(cut + 1) };
}

/**
 * Whether the change a note was written for was stored: as it is now, or as a kept version when it changed since. A note
 * is written before the store, so one whose batch was refused, or never came to its store, must tell nothing.
 */
async function isStored(db: TenantDb, n: Note): Promise<boolean> {
  const { type, which, moment } = partsOf(n);
  if (type === "books.closed") return (await db.one<{ entry_hash: string }>("ledger_entries", { entry_id: Number(which) }))?.entry_hash === moment;
  if ((await db.one<{ updated_at: string }>("invoices", { id: n.invoice_id }))?.updated_at === moment) return true;
  const kept = await db.select<{ body_json: string }>("object_history", { kind: "invoice", id: n.invoice_id }, { order: ["version"], desc: true });
  return kept.some((v) => (JSON.parse(v.body_json) as { updated_at?: unknown }).updated_at === moment);
}

/** Tells what a crash or a freeze left untold, if it is still so: the same status, and the same proposal or ledger entry. */
async function tellNote(env: TellEnv, db: TenantDb, n: Note, now: Date): Promise<void> {
  try { await tellNoteOnce(env, db, n, now); } catch (e) {
    // It threw before its try was counted: counted here, so one bad note ends, and the others get their turn.
    failed(db.tenantId, "events.tell_failed", e);
    await db.apply([db.update("alert_deliveries", { id: n.id, status: "sending" }, { status: n.attempts + 1 >= NOTE_TRIES ? "failed" : "sending", attempts: n.attempts + 1, updated_at: now.toISOString() })]);
  }
}
async function tellNoteOnce(env: TellEnv, db: TenantDb, n: Note, now: Date): Promise<void> {
  const { type, which, moment } = partsOf(n);
  let found: BusinessEvent[] = [];
  if (type === "books.closed") {
    const entry = await db.one<{ entry_hash: string; entry_json: string }>("ledger_entries", { entry_id: Number(which) });
    if (entry?.entry_hash === moment) found = await eventsOf(db, { invoices: [], ledger_entries: [JSON.parse(entry.entry_json)] } as unknown as SyncBatch, new Map(), Number(which) - 1, env.origin);
  } else {
    const row = await db.one<{ status: string; body_json: string }>("invoices", { id: n.invoice_id });
    const stands = row && (type === "payment.reopened" ? row.status !== "paid" : row.status === (type === "payment.paid" ? "paid" : "waiting_cfo") && proposalOf(JSON.parse(row.body_json)) === which);
    const was = new Map([[n.invoice_id, type === "payment.reopened" ? "paid" : "before"]]);
    if (stands && (await isStored(db, n))) found = await eventsOf(db, { invoices: [{ id: n.invoice_id, updated_at: moment }], ledger_entries: [] } as unknown as SyncBatch, was, 0, env.origin);
  }
  const { events, moments } = await dated(db, found);
  const whole = await (await tell(env, db.tenantId, events, now, moments)).aside;
  const status = !events.length ? "failed" : whole ? "sent" : n.attempts + 1 >= NOTE_TRIES ? "failed" : "sending";
  await db.apply([db.update("alert_deliveries", { id: n.id }, { status, attempts: n.attempts + 1, updated_at: now.toISOString() })]);
}
const proposalOf = (body: unknown): string => { const p = (body as { proposal_id?: unknown } | null)?.proposal_id; return typeof p === "string" ? p : ""; };

/** The five-minute job: open notes of companies whose engine has nothing new to feed. Nothing while the platform is frozen. */
export async function tellOpenNotes(from: TellEnv, now: Date): Promise<{ notes: number }> {
  if ((await freezeState(from.sql)).on) return { notes: 0 };
  const env: TellEnv = { ...from, engine: undefined, waitUntil: undefined };
  // The two literals are the index's own words (migration 0080): with them bound as values it would not be used.
  const rows = await env.sql.all<Note & { tenant_id: string }>(`SELECT * FROM (SELECT d.tenant_id, d.id, d.event_key, d.invoice_id, d.attempts, d.created_at, ROW_NUMBER() OVER (PARTITION BY d.tenant_id ORDER BY d.attempts, d.created_at, d.id) AS place
    FROM alert_deliveries d JOIN tenants t ON t.id = d.tenant_id WHERE d.target_id = 'event.note' AND d.status = 'sending' AND d.created_at <= ? AND t.closed_at IS NULL)
    WHERE place <= ? ORDER BY attempts, created_at, id LIMIT ?`, [new Date(now.getTime() - NOTE_AGAIN_MS).toISOString(), NOTES_PER_COMPANY, NOTES_PER_RUN]);
  const byCompany = new Map<string, Note[]>();
  for (const r of rows) if (!tellsNobody(r.tenant_id)) byCompany.set(r.tenant_id, [...(byCompany.get(r.tenant_id) ?? []), r]);
  await Promise.all([...byCompany].map(async ([tenantId, notes]) => {
    const db = new TenantDb(env.sql, tenantId);
    for (const n of notes) try { await tellNote(env, db, n, now); } catch (e) { failed(tenantId, "events.tell_failed", e); }
  }));
  return { notes: rows.length };
}

/** What a batch is compared with: the statuses and the ledger's head before it was stored. */
interface Before { statuses: ReadonlyMap<string, string>; head: number }

/** The notes of what the batch is about to cause, written before it is stored. */
async function takeNotes(db: TenantDb, batch: SyncBatch, b: Before, firstFill: boolean, now: Date): Promise<Taken[]> {
  const found: Found[] = [];
  for (const i of batch.invoices) {
    const was = b.statuses.get(i.id);
    if (i.status === was || (firstFill && !recent(i.updated_at, now))) continue;
    const type = was === "paid" ? "payment.reopened" : i.status === "waiting_cfo" ? "approval.needed" : i.status === "paid" && was ? "payment.paid" : null;
    if (type) found.push({ type, about: i.id, which: proposalOf(i.body), moment: i.updated_at });
  }
  if (!firstFill) for (const e of batch.ledger_entries) {
    if (e.entry_id > b.head && isClosingKey(e.source_key)) found.push({ type: "books.closed", about: `books ${e.source_key!.slice("close-year:".length)}`, which: String(e.entry_id), moment: e.entry_hash });
  }
  return writeNotes(db, found, now);
}

/**
 * The batch was refused, or lost to another: the notes it opened (created_at is its own moment) are closed, but not one
 * whose change is stored all the same (isStored, as SQL). If this fails, the five-minute job closes them the same way.
 */
async function withdraw(db: TenantDb, notes: readonly Taken[], now: Date): Promise<void> {
  const t = db.tenantId, iso = now.toISOString();
  try {
    await db.apply(chunks(notes).map((part) => ({
      sql: `UPDATE alert_deliveries SET status = 'failed', updated_at = ? WHERE tenant_id = ? AND target_id = ? AND status = 'sending' AND created_at = ? AND id IN (
        SELECT json_extract(j.value, '$.id') FROM json_each(?) j WHERE CASE WHEN json_extract(j.value, '$.type') = 'books.closed'
          THEN NOT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.tenant_id = ? AND l.entry_id = CAST(json_extract(j.value, '$.which') AS INTEGER) AND l.entry_hash = json_extract(j.value, '$.moment'))
          ELSE NOT EXISTS (SELECT 1 FROM invoices i WHERE i.tenant_id = ? AND i.id = json_extract(j.value, '$.about') AND i.updated_at = json_extract(j.value, '$.moment'))
            AND NOT EXISTS (SELECT 1 FROM object_history h WHERE h.tenant_id = ? AND h.kind = 'invoice' AND h.id = json_extract(j.value, '$.about') AND json_extract(h.body_json, '$.updated_at') = json_extract(j.value, '$.moment')) END)`,
      params: [iso, t, NOTE, iso, JSON.stringify(part), t, t, t] })));
  } catch (e) { failed(t, "events.note_failed", e); }
}

/** Everyone was told: the batch's notes are closed. */
const closeNotes = (db: TenantDb, notes: readonly Taken[], now: Date): Promise<void> => db.apply(chunks(notes).map((part) => ({
  sql: "UPDATE alert_deliveries SET status = 'sent', updated_at = ? WHERE tenant_id = ? AND id IN (SELECT value FROM json_each(?))", params: [now.toISOString(), db.tenantId, JSON.stringify(part.map((n) => n.id))] })));

/**
 * When what an event says began, from the stored row and its kept versions, never from the batch that noticed it: two
 * pushes that overlap, and a note told later, then speak of one moment, and each place's claim holds for all of them.
 * `moments`: since when the invoice has this status under this proposal. A reopened payment's own time, and a paid one's
 * when its record has none, is since when it is unpaid or paid.
 */
async function dated(db: TenantDb, found: readonly BusinessEvent[]): Promise<{ events: BusinessEvent[]; moments: Map<string, string> }> {
  const moments = new Map<string, string>(), turned = new Map<string, string>(), own = new Map<string, unknown>();
  for (const id of new Set(found.flatMap((e) => e.data.invoice_id ?? []))) {
    const row = await db.one<{ status: string; updated_at: string; body_json: string }>("invoices", { id });
    if (!row) continue;
    const body = JSON.parse(row.body_json) as { paid_at?: unknown }, proposal = proposalOf(body);
    const kept = (await db.select<{ body_json: string }>("object_history", { kind: "invoice", id }, { order: ["version"], desc: true })).map((v) => JSON.parse(v.body_json) as { status?: string; updated_at?: string });
    const since = (same: (v: { status?: string }) => boolean): string => {
      let at = row.updated_at;
      for (const v of kept) { if (!same(v) || typeof v.updated_at !== "string") break; at = v.updated_at; }
      return at;
    };
    moments.set(id, since((v) => v.status === row.status && proposalOf(v) === proposal));
    turned.set(id, since((v) => (v.status === "paid") === (row.status === "paid")));
    own.set(id, body.paid_at);
  }
  const events = found.map((e) => {
    const id = e.data.invoice_id ?? "", at = turned.get(id);
    if (!at) return e;
    if (e.type === "payment.reopened") return { ...e, data: { ...e.data, reopened_at: at } };
    return e.type === "payment.paid" && !own.get(id) ? { ...e, data: { ...e.data, paid_at: at } } : e;
  });
  return { events, moments };
}

/**
 * After the store: tells what the batch changed, closes its notes, then tells what an earlier crash or freeze left open.
 * Answers once the signed webhook's events are out; `aside` is the rest. Neither ever throws.
 */
async function tellStored(env: TellEnv, db: TenantDb, batch: SyncBatch, b: Before | null, notes: readonly Taken[], firstFill: boolean, now: Date): Promise<{ aside: Promise<void> }> {
  const tenantId = db.tenantId, threw = (e: unknown) => failed(tenantId, "events.tell_failed", e);
  try {
    // No news is told while the platform is frozen, nor for a company that closed meanwhile; an open note waits.
    const open = await env.sql.first<{ ok: number }>("SELECT 1 AS ok FROM tenants WHERE id = ? AND closed_at IS NULL", [tenantId]);
    if (!open || (await freezeState(env.sql)).on) return { aside: Promise.resolve() };
    const at = new Map(batch.invoices.map((i) => [i.id, i.updated_at]));
    const found = b ? (await eventsOf(db, batch, new Map(b.statuses), b.head, env.origin)).filter((e) => !firstFill || (e.type === "approval.needed" && recent(at.get(e.data.invoice_id ?? "") ?? "", now))) : [];
    const { events, moments } = await dated(db, found);
    const told = await tell(env, tenantId, events, now, moments);
    const aside = (async () => {
      // Something threw: the notes stay open, and telling again reaches only who was not reached.
      if (await told.aside) await closeNotes(db, notes, now);
      if (tellsNobody(tenantId)) return;
      const mine = new Set(notes.map((n) => n.id));
      const left = (await db.select<Note>("alert_deliveries", { channel: "event", target_id: NOTE, status: "sending" }, { order: ["attempts", "created_at"], limit: NOTES_PER_RUN }))
        .filter((n) => !mine.has(n.id) && Date.parse(n.created_at) <= now.getTime() - NOTE_AGAIN_MS);
      for (const n of left) await tellNote(env, db, n, now);
    })().catch(threw);
    return { aside };
  } catch (e) { threw(e); return { aside: Promise.resolve() }; }
}

/** Notes, the store, and the notes withdrawn when the store refuses. What the notes do never reaches the store. */
async function storeWithNotes<T>(db: TenantDb, batch: SyncBatch, b: Before | null, firstFill: boolean, now: Date, apply: () => Promise<T>): Promise<{ applied: T; notes: Taken[] }> {
  let notes: Taken[] = [];
  if (b && !tellsNobody(db.tenantId)) try { notes = await takeNotes(db, batch, b, firstFill, now); } catch (e) { failed(db.tenantId, "events.note_failed", e); }
  try { return { applied: await apply(), notes }; } catch (e) { await withdraw(db, notes, now); throw e; }
}

/**
 * A runner's push: noted, stored through `apply` once the route's own gates let it pass, then told. A refusal is the
 * caller's to answer, and tells nothing. Answers once the signed webhook's events are out, as before. What it tells is
 * what it always told: a bill the cloud never held that comes in paid is history.
 */
export async function pushAndTell<T>(env: TellEnv, db: TenantDb, batch: SyncBatch, before: Map<string, string>, ledgerHead: number, now: Date, apply: () => Promise<T>): Promise<T> {
  const b: Before = { statuses: before, head: ledgerHead };
  const { applied, notes } = await storeWithNotes(db, batch, b, false, now, apply);
  const { aside } = await tellStored(env, db, batch, b, notes, false, now);
  if (env.waitUntil) env.waitUntil(aside);
  else await aside;
  return applied;
}

/** Purser Cloud's own engine: stores a batch through `apply`, then tells what it changed. What telling does never reaches the feed. */
export async function applyAndTell<T>(from: TellEnv, db: TenantDb, batch: SyncBatch, now: Date, o: { firstFill: boolean; apply: () => Promise<T> }): Promise<T> {
  if (tellsNobody(db.tenantId)) return o.apply();
  // The engine is in the middle of an action when it feeds: asking it anything here would wait for itself.
  const env: TellEnv = { ...from, engine: undefined };
  let b: Before | null = null;
  try {
    b = { statuses: await statusesBefore(db, batch), head: (await db.select<{ entry_id: number }>("ledger_entries", {}, { order: ["entry_id"], desc: true, limit: 1 }))[0]?.entry_id ?? 0 };
  } catch (e) { failed(db.tenantId, "events.note_failed", e); }
  const { applied, notes } = await storeWithNotes(db, batch, b, o.firstFill, now, o.apply);
  const work = tellStored(env, db, batch, b, notes, o.firstFill, now).then((t) => t.aside);
  if (env.waitUntil) env.waitUntil(work);
  else await work;
  return applied;
}

const recent = (iso: string, now: Date): boolean => now.getTime() - Date.parse(iso) <= FIRST_FILL_MS;
const failed = (tenant: string, what: string, e: unknown) => logEvent("warn", what, { tenant, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
