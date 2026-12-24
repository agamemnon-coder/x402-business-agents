// The company's own channels (20 Nov, "connect Purser to anything"; 24 Dec: Google Chat, Discord and Telegram too): each
// company sets one address per product in Settings, and Purser posts its business events there, in one set of words and
// each product's own format (./messageFormats.ts):
//   approval.needed  a payment waits for the CFO's Face ID   (id, amount, due day; never the payee)
//   payment.paid     an invoice was paid
//   payment.reopened an invoice is paid no more (the bank returned it)
//   books.closed     a year-end closing entry reached the ledger
// A message only TELLS. Its one button opens the payment's page in Purser; nothing in it approves, and it carries no
// secret, no key and no bank detail (test/cloud-chat-hooks.test.ts reads every message for them). Nobody can answer:
// Purser takes no updates from these products here. Approving stays the CFO's passkey.
//
// A person's alerts (./alerts.ts) use the same addresses, words and delivery; they differ in who chose them and in what
// they may say (the payee and the reason). A place that is on both lists hears of a waiting payment once, as the alert.
//
// Delivery: once per event and product (its row in alert_deliveries is written first, so a replayed event sends nothing),
// up to three attempts (./messageDelivery.ts), an hourly cap per product, and a channel that failed twenty events in a
// row is switched off (disabled_at) until a test works or an owner sets it again. The address is a credential (anyone
// holding it can post to the channel): it is used only to send to, never returned by the API (its host only), never
// exported, never logged, and an owner sets or removes it after a fresh passkey check. Since 30 Nov it is sealed at rest
// (./sealedFields.ts). Which addresses are taken, and what each vendor's documentation says: ./messageAddress.ts.

import { z } from "zod";
import { dropActivation, pendingActivations, pendingUntil, startActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { approvalKey, deliveryId, liveTargetsOf } from "./alerts.js";
import { withinRate } from "./auth.js";
import type { BusinessEvent } from "./connections.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { AddressRefused, addressFits, addressHost, enteredAddress, isMessageProduct, MESSAGE_PRODUCTS, PRODUCT_NAME, webhookAddress, type MessageProduct } from "./messageAddress.js";
import { postMessage, withRetries, type SendResult } from "./messageDelivery.js";
import { eventMessage, formatFor, langOf, testMessage, type Lang, type Message } from "./messageFormats.js";
import { HOOK_ATTEMPTS, HOOK_EVENTS_PER_HOUR, HOOK_OFF_AFTER, type Outbound } from "./monitor.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

export const CHAT_PRODUCTS = MESSAGE_PRODUCTS;
export type ChatProduct = MessageProduct;
export const isChatProduct = isMessageProduct;

/** A hook that does not fit, or is not there. */
export class ChatHookRefused extends Error {
  constructor(readonly status: 400 | 404 | 409 | 429, message: string) { super(message); }
}

const fitting = <T>(f: () => T): T => {
  try { return f(); } catch (e) { throw e instanceof AddressRefused ? new ChatHookRefused(400, e.message) : e; }
};
/** A pasted URL, checked for its product; the normalised URL, or ChatHookRefused with what would fit. */
export const chatHookUrl = (product: Exclude<ChatProduct, "telegram">, raw: string): string => fitting(() => webhookAddress(product, raw));

/** A webhook's URL; for Telegram the bot's token and the chat's number, each in its own field. */
export const SetChatHook = z.object({ url: z.string().min(20).max(500).optional(), bot_token: z.string().min(20).max(100).optional(), chat_id: z.string().min(1).max(40).optional() }).strict();

interface Row { id: ChatProduct; url: string; created_at: string; created_by: string; consecutive_failures: number; last_attempt_at: string | null; last_status: number | null; disabled_at: string | null }

/** A hook as stored, its URL opened (./sealedFields.ts); null for a sealed URL that does not open here: never posted to. */
type Opened = Omit<Row, "url"> & { url: string | null };
async function opened(sql: Sql, tenantId: string, rows: Row[]): Promise<Opened[]> {
  return Promise.all(rows.map(async (r) => ({ ...r, url: await openFieldOrNull("chat_hooks", tenantId, r.id, r.url, sql) })));
}

/** What an owner sees: per product, whether a hook is set (its host only), its delivery state; never the URL itself. */
export async function chatHooks(sql: Sql, tenantId: string, now: Date = new Date()): Promise<{ rule: string; events: string[]; hooks: Record<ChatProduct, Record<string, unknown> | null> }> {
  const rows = await opened(sql, tenantId, await new TenantDb(sql, tenantId).select<Row>("chat_hooks", {}));
  const waits = new Map((await pendingActivations(sql, tenantId, now)).map((p) => [p.id, p.active_from]));
  const view = (p: ChatProduct) => {
    const r = rows.find((x) => x.id === p);
    return r ? { host: r.url ? addressHost(p, r.url) : null, created_at: r.created_at, created_by: r.created_by, consecutive_failures: r.consecutive_failures, last_attempt_at: r.last_attempt_at, last_status: r.last_status, disabled_at: r.disabled_at,
      active_from: waits.get(`chat.${p}`) ?? null,
      // old_address: the product no longer takes it (./messageAddress.ts), so nothing is posted until an owner sets a new one.
      status: r.url === null ? "unreadable" : !addressFits(p, r.url) ? "old_address" : r.disabled_at ? "switched_off" : waits.has(`chat.${p}`) ? "waiting" : "on" } : null;
  };
  return {
    rule: "A message only tells: what happened, the amount and a link to Purser Cloud. Nothing in it approves; only the CFO's passkey (Face ID) in Purser Cloud does.",
    events: ["approval.needed", "payment.paid", "payment.reopened", "books.closed"],
    hooks: Object.fromEntries(CHAT_PRODUCTS.map((p) => [p, view(p)])) as Record<ChatProduct, Record<string, unknown> | null>,
  };
}

/**
 * Sets (or replaces) a hook. It waits out its activation before it hears anything (./activation.ts; security review item
 * 1); `was` is the URL it replaced, opened, for the caller to tell it (null: none, or one that does not open).
 */
export async function setChatHook(sql: Sql, tenantId: string, product: ChatProduct, entered: z.infer<typeof SetChatHook>, by: string, now: Date, delayHours: number = TARGET_ACTIVATION_HOURS): Promise<Record<string, unknown> & { was: string | null }> {
  const url = fitting(() => enteredAddress(product, entered));
  const host = addressHost(product, url);
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const before = (await opened(sql, tenantId, (await db.select<Row>("chat_hooks", {})).filter((r) => r.id === product)))[0];
  // Sealed before anything is written: without the sealing key nothing is stored (./sealedFields.ts).
  const row = { url: await sealField("chat_hooks", tenantId, product, url), created_at: iso, created_by: by, consecutive_failures: 0, last_attempt_at: null, last_status: null, disabled_at: null };
  const had = await db.one("chat_hooks", { id: product });
  const activeFrom = await startActivation(sql, tenantId, `chat.${product}`, by, now, delayHours);
  await db.apply([had ? db.update("chat_hooks", { id: product }, row) : db.insert("chat_hooks", { id: product, ...row }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "chat_hook.set", actor: by, detail_json: JSON.stringify({ product, host, active_from: activeFrom }) })]);
  logEvent("info", "chat_hook.set", { tenant: tenantId, product, host });
  return { product, host, status: activeFrom ? "waiting" : "on", active_from: activeFrom, was: before?.url && before.url !== url ? before.url : null };
}

/** Removes a hook; `was` is its URL, opened, for the caller to tell it (null: none, or one that does not open). */
export async function removeChatHook(sql: Sql, tenantId: string, product: ChatProduct, by: string, now: Date): Promise<{ removed: boolean; was: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const row = (await db.select<Row>("chat_hooks", {})).find((r) => r.id === product);
  if (!row) return { removed: false, was: null };
  const was = (await opened(sql, tenantId, [row]))[0]!.url;
  await dropActivation(sql, tenantId, `chat.${product}`);
  await db.apply([db.delete("chat_hooks", { id: product }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: "chat_hook.removed", actor: by, detail_json: JSON.stringify({ product }) })]);
  return { removed: true, was };
}

/** The keys an event's data may carry into a chat message: ids, amounts, days and Purser Cloud's own links. */
const SAFE_KEYS = new Set(["invoice_id", "proposal_id", "amount", "currency", "due_date", "paid_at", "year", "entry_id", "posting_date", "link", "approve_in", "note", "test_money"]);

/** The event as it may go to a chat: only the safe keys, and a link only when it is Purser Cloud's own. */
export function chatSafe(e: BusinessEvent, origin: string): BusinessEvent {
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.data)) {
    if (!SAFE_KEYS.has(k)) continue;
    if ((k === "link" || k === "approve_in") && !v.startsWith(`${origin}/`)) continue;
    data[k] = v.slice(0, 200);
  }
  return { type: e.type, data };
}

/** The outcome on the hook's row; true when this failure switched the channel off. */
async function record(db: TenantDb, r: Pick<Row, "id" | "consecutive_failures" | "disabled_at">, last: SendResult, now: Date): Promise<boolean> {
  const failures = last.ok ? 0 : r.consecutive_failures + 1, off = failures >= HOOK_OFF_AFTER && !r.disabled_at;
  await db.apply([db.update("chat_hooks", { id: r.id }, { consecutive_failures: failures, last_attempt_at: now.toISOString(), last_status: last.status, ...(off ? { disabled_at: now.toISOString() } : {}) })]);
  return off;
}

export interface ChatEnv {
  sql: Sql; tenantId: string; now: Date; out: Outbound | undefined; retryDelayMs: number; origin: string;
  /** Test money (the default): every message about a payment says so. */
  testMoney?: boolean;
  /** Called when a channel was switched off after failing again and again, so that every owner hears of it. */
  onOff?: (what: string) => Promise<void>;
  /** When the payment began to wait, for a caller that may tell it later; without it, the invoice's own last change. */
  moment?: string;
}

const companyLang = async (sql: Sql, tenantId: string): Promise<Lang> => langOf((await sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language);
const send = (env: ChatEnv, product: ChatProduct, url: string, m: Message) =>
  withRetries(() => postMessage(env.out!, product, url, formatFor(product, m)), { attempts: HOOK_ATTEMPTS, delayMs: env.retryDelayMs });

/** What makes an event the same event: the record, its proposal and the moment it changed. */
async function eventKey(db: TenantDb, e: BusinessEvent, moment?: string): Promise<{ key: string; about: string }> {
  const d = e.data;
  if (e.type === "books.closed") return { key: `${e.type}|${d.year ?? ""}|${d.entry_id ?? ""}`, about: `books ${d.year ?? ""}` };
  // Paid, reopened and paid again are three events, also on one day: paid_count tells them apart (./connections.ts).
  const at = e.type === "payment.paid" || e.type === "payment.reopened" ? `${d.paid_at ?? d.reopened_at ?? ""}|${d.paid_count ?? ""}` : moment ?? (await db.one<{ updated_at: string }>("invoices", { id: d.invoice_id ?? "" }))?.updated_at ?? "";
  return { key: `${e.type}|${d.invoice_id ?? ""}|${d.proposal_id ?? ""}|${at}`, about: d.invoice_id ?? "" };
}

/** The places the alert of this waiting payment arrived at. */
async function alertedPlaces(env: ChatEnv, db: TenantDb, d: Record<string, string>): Promise<Set<string>> {
  const moment = env.moment ?? (await db.one<{ updated_at: string }>("invoices", { id: d.invoice_id ?? "" }))?.updated_at ?? "";
  const places = new Set<string>();
  for (const t of await liveTargetsOf(env.sql, env.tenantId, env.now)) {
    const row = await db.one<{ status: string }>("alert_deliveries", { id: await deliveryId(env.tenantId, approvalKey(d, moment), t.id) });
    if (row?.status === "sent") places.add(`${t.channel}|${t.target}`);
  }
  return places;
}

/**
 * One business event to each of the company's live channels, once each, in that product's format. Never throws for a
 * channel's failure: it is counted on the hook (and switches it off after twenty in a row), and the event's work goes on.
 */
export async function postEvent(env: ChatEnv, e: BusinessEvent): Promise<{ product: ChatProduct; status: number }[]> {
  if (!env.out) return [];
  const db = new TenantDb(env.sql, env.tenantId);
  const rows = await opened(env.sql, env.tenantId, (await db.select<Row>("chat_hooks", {})).filter((r) => !r.disabled_at));
  const done: { product: ChatProduct; status: number }[] = [];
  if (!rows.length) return done;
  // One message for one payment: a place that is also a person's alert target hears it as the alert, which says more,
  // when that alert arrived (the caller sends the alerts first). One that failed or was capped leaves the post to be made.
  const alerted = e.type === "approval.needed" ? await alertedPlaces(env, db, e.data) : new Set<string>();
  const message = eventMessage(chatSafe(e, env.origin), await companyLang(env.sql, env.tenantId), env.origin, env.testMoney ?? true);
  const { key, about } = await eventKey(db, e, env.moment);
  const iso = env.now.toISOString();
  for (const r of rows) {
    // A new or changed hook hears nothing until its activation ends (./activation.ts).
    if (await pendingUntil(env.sql, env.tenantId, `chat.${r.id}`, env.now)) continue;
    if (r.url === null) {
      logEvent("warn", "chat_hook.unreadable", { tenant: env.tenantId, product: r.id, type: e.type });
      continue;
    }
    if (alerted.has(`${r.id}|${r.url}`)) continue;
    // Claimed first: the same event for the same channel a second time finds the row and sends nothing.
    const id = `ad_${(await sha256Hex(`${env.tenantId}|${key}|chat.${r.id}`)).slice(0, 32)}`;
    try {
      await db.apply([db.insert("alert_deliveries", { id, event_key: key, invoice_id: about, channel: r.id, target_id: `chat.${r.id}`, target_mask: `the company's ${PRODUCT_NAME[r.id]} channel`, status: "sending", attempts: 0, http_status: null, provider_ref: null, created_at: iso, updated_at: iso })]);
    } catch (x) {
      if (x instanceof WriteConflict) continue;
      throw x;
    }
    if (!(await withinRate(env.sql, `chat:${env.tenantId}:${r.id}`, env.now, { windowSec: 3600, max: HOOK_EVENTS_PER_HOUR }))) {
      await db.apply([db.update("alert_deliveries", { id }, { status: "capped", updated_at: iso })]);
      logEvent("warn", "chat_hook.capped", { tenant: env.tenantId, product: r.id, type: e.type });
      continue;
    }
    const { last, attempts } = await send(env, r.id, r.url, message);
    await db.apply([db.update("alert_deliveries", { id }, { status: last.ok ? "sent" : "failed", attempts, http_status: last.status || null, updated_at: iso })]);
    const off = await record(db, r, last, env.now);
    logEvent(last.ok ? "info" : "warn", "chat_hook.delivery", { tenant: env.tenantId, product: r.id, type: e.type, status: last.status, failures: last.ok ? 0 : r.consecutive_failures + 1 });
    if (off) await env.onOff?.(PRODUCT_NAME[r.id]);
    done.push({ product: r.id, status: last.status });
  }
  return done;
}

/** Tests a company may send per place and hour: a test is for seeing it arrive, not a way to post to someone's channel. */
export const TESTS_PER_HOUR = 10;

/** The owner's "Send a test": one plain message to that product's hook, so they see it arrive. Recorded like an event. */
export async function testChatHook(env: ChatEnv, product: ChatProduct): Promise<{ product: ChatProduct; delivered: boolean; status: number }> {
  const db = new TenantDb(env.sql, env.tenantId);
  const stored = await db.one<Row>("chat_hooks", { id: product });
  if (!stored) throw new ChatHookRefused(404, `no ${PRODUCT_NAME[product]} channel is set`);
  if (!env.out) throw new ChatHookRefused(409, "this cloud sends no outbound requests");
  const [r] = await opened(env.sql, env.tenantId, [stored]);
  if (!r?.url) throw new ChatHookRefused(409, "the stored address does not open with this cloud's sealing key; set it again");
  if (!(await withinRate(env.sql, `chat-test:${env.tenantId}:${product}`, env.now, { windowSec: 3600, max: TESTS_PER_HOUR }))) throw new ChatHookRefused(429, `at most ${TESTS_PER_HOUR} tests an hour for one channel; try again later`);
  const { last } = await send(env, product, r.url, testMessage(await companyLang(env.sql, env.tenantId), env.origin));
  await record(db, r, last, env.now);
  // A test that works switches a hook that was off back on: the owner just saw it arrive.
  if (last.ok && r.disabled_at) await db.apply([db.update("chat_hooks", { id: product }, { disabled_at: null })]);
  return { product, delivered: last.ok, status: last.status };
}
