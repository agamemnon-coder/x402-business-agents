// Approval alerts (13 Nov): when a payment waits for the CFO's Face ID (the approval.needed business event), Purser tells
// the people the company chose, on the channels it chose (Settings, Alerts): WhatsApp (Twilio), e-mail (a provider
// adapter; Resend today), Slack, Microsoft Teams, Google Chat and Discord (their incoming webhooks), Telegram (the
// company's own bot), ntfy and the company's signed webhook (./monitor.ts). Every channel sits behind one Notifier
// interface; the words and each product's format are ./messageFormats.ts, the addresses taken ./messageAddress.ts.
//
// An alert only TELLS. It carries the amount, the payee, why it waits and a link to the approval page; it carries no
// token, code, reply word or link that approves anything. Approving stays the CFO's passkey (Face ID) in Purser Cloud,
// after signing in there with that passkey (test/cloud-alerts.test.ts checks every channel's message for it).
//
// Each delivery is idempotent (one row per event and target, keyed by both: a replayed push or a second dispatch of
// the same event sends nothing again), retried up to three times when the failure may pass (./messageDelivery.ts),
// capped per company per hour, and written to the company's security events (the cloud's audit log of access and
// notices) with its status. A phone number or e-mail address appears masked in every log line, event and answer; the
// whole value is kept only to send to (it is never returned by the API), and kept sealed (30 Nov; ./sealedFields.ts):
// D1 holds it encrypted, bound to the company and the target's id. A webhook, bot or topic that failed twenty deliveries
// in a row is switched off until a test works: it is not called again, each delivery to it is recorded as failed (so a
// confirmation that reached nobody else still holds its payment), and every owner is told. An e-mail address or a
// WhatsApp number is never switched off: those failures can be Purser's own provider's.

import { z } from "zod";
import { dropActivation, pendingActivations, startActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { withinRate } from "./auth.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { egressAllowed } from "./egress.js";
import { reviewIsAi } from "../../src/lib/aiMark.js";
import { AddressRefused, addressFits, addressHost, enteredAddress, isMessageProduct, webhookAddress, type MessageProduct } from "./messageAddress.js";
import { answerOf, postMessage, retryableStatus, sendTimeout, withRetries, type SendResult } from "./messageDelivery.js";
import { formatFor, langOf, messageHtml, messageText, noLinks, paymentPage, plainMessage, supplierWords, testMessage, waitingMessage, type Lang, type Message } from "./messageFormats.js";
import { HOOK_OFF_AFTER, hookUrl, MonitorRefused, notify, type Outbound } from "./monitor.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

export { noLinks };
export type { SendResult };

/** The Worker's settings alerts are sent with (./worker.ts Bindings; the engine's Durable Object has the same ones). */
export interface ProviderBindings { TWILIO_ACCOUNT_SID?: string; TWILIO_AUTH_TOKEN?: string; TWILIO_WHATSAPP_FROM?: string; RESEND_API_KEY?: string; ALERT_EMAIL_FROM?: string; ALERTS_LIVE_MONEY?: string }
/** What approval alerts are sent with: Twilio for WhatsApp and Resend for e-mail, each only when all its settings are there. */
export function providersOf(b: ProviderBindings, out: Outbound): AlertProviders {
  return {
    ...(b.TWILIO_ACCOUNT_SID && b.TWILIO_AUTH_TOKEN && b.TWILIO_WHATSAPP_FROM ? { twilio: { accountSid: b.TWILIO_ACCOUNT_SID, authToken: b.TWILIO_AUTH_TOKEN, whatsappFrom: b.TWILIO_WHATSAPP_FROM } } : {}),
    ...(b.RESEND_API_KEY && b.ALERT_EMAIL_FROM ? { email: resendEmail({ apiKey: b.RESEND_API_KEY, from: b.ALERT_EMAIL_FROM }, out) } : {}),
    testMoney: b.ALERTS_LIVE_MONEY !== "on",
  };
}

/** Why a confirmation reached nobody when the company had set no channel at the time (./app.ts confirmationVerdict); the held payment keeps it as its reason. */
export const NO_ALERT_TARGET = "the company has no alert target";
export const ALERT_CHANNELS = ["whatsapp", "email", "slack", "teams", "googlechat", "discord", "telegram", "ntfy", "webhook"] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];
/** Channels with a target a person enters (the webhook is the company's one signed webhook, set under Webhooks). */
export const TARGET_CHANNELS = ["whatsapp", "email", "slack", "teams", "googlechat", "discord", "telegram", "ntfy"] as const;
export type TargetChannel = (typeof TARGET_CHANNELS)[number];

/** Attempts per delivery, deliveries per target per hour, targets per company. */
export const ALERT_ATTEMPTS = 3;
export const ALERTS_PER_HOUR = 30;
/** What makes an approval alert the same alert: the invoice, its proposal and the moment it began to wait. */
export const approvalKey = (data: Record<string, string>, moment: string): string => `approval.needed|${data.invoice_id}|${data.proposal_id ?? ""}|${moment}`;
/** The row of one event for one place in alert_deliveries. */
export const deliveryId = async (tenantId: string, key: string, targetId: string): Promise<string> => `ad_${(await sha256Hex(`${tenantId}|${key}|${targetId}`)).slice(0, 32)}`;
/**
 * Signed payments confirmed per company per hour, in a bucket of their own (security review item 2): ordinary alerts
 * that used up their hour never stop the second channel that shows the CFO what was signed. It counts PAYMENTS, not
 * messages: one approval takes one place, however many addresses hear it, so an address more never holds a payment more.
 * The messages stay bounded: 60 approvals to at most MAX_ALERT_TARGETS addresses is 600 an hour, each tried at most
 * ALERT_ATTEMPTS times, and every approval is a passkey signature.
 */
export const CONFIRMATIONS_PER_HOUR = 60;
export const MAX_ALERT_TARGETS = 10;

/** What an approval alert says. Built from the company's own rows; nothing in it can approve. */
export interface ApprovalAlert {
  /** The event's idempotency key: the invoice, its proposal and the moment it started to wait. */
  key: string;
  invoice_id: string;
  proposal_id: string | null;
  amount: string;
  currency: string;
  payee: string;
  why: string;
  due_date: string;
  /** The approval page in Purser Cloud: sign in with the passkey there, then approve with Face ID. No token in it. */
  link: string;
  /** Test money (sandbox, testnet, the engine's stand-in bank): every message says so. */
  test_money: boolean;
  /** The language of the words: the person's own for an e-mail address of theirs, else the company's; English when absent. */
  lang?: Lang;
}

/** One way to tell someone. `target` is the full phone, address or URL; implementations never log it. */
export interface Notifier {
  readonly channel: AlertChannel;
  send(target: string, alert: ApprovalAlert, idempotencyKey: string): Promise<SendResult>;
}

// --- The words -------------------------------------------------------------------------------------------------------

/** The alert in Purser's shared words (./messageFormats.ts): the amount, the payee, why it waits, and the button. */
const alertMessage = (a: ApprovalAlert): Message => waitingMessage(a, a.lang ?? "en");
/** The alert as plain text (WhatsApp, ntfy, the e-mail's text part): six short lines. */
export const alertText = (a: ApprovalAlert): string => messageText(alertMessage(a));
export function alertSubject(a: ApprovalAlert): string {
  const m = alertMessage(a);
  return `${m.title}: ${m.lines[0]!}`;
}

// --- Masking ---------------------------------------------------------------------------------------------------------

/** +31612345678 → +31******78; an address → m***@example.com; a webhook URL → its host only; a Telegram chat → its last two digits. */
export function maskTarget(channel: AlertChannel, target: string): string {
  if (channel === "whatsapp") {
    const d = target.replace(/[^\d+]/g, "");
    return d.length < 6 ? "***" : `${d.slice(0, 3)}${"*".repeat(Math.max(3, d.length - 5))}${d.slice(-2)}`;
  }
  if (channel === "email") {
    const at = target.lastIndexOf("@");
    return at < 1 ? "***" : `${target[0]}***${target.slice(at)}`;
  }
  if (channel === "webhook") return "the signed webhook";
  // ntfy (X-591-050): the topic name is the topic's only lock on ntfy.sh, so only the host is ever shown.
  if (channel === "ntfy") { try { return `${new URL(target).host} (ntfy topic)`; } catch { return "***"; } }
  if (channel === "telegram") { const m = /"chat_id":"-?\d*?(\d{2})"/.exec(target); return m ? `Telegram chat ending ${m[1]}` : "***"; }
  const host = addressHost(channel, target);
  return host ? `${host} (webhook)` : "***";
}

// --- Targets ---------------------------------------------------------------------------------------------------------

export class AlertRefused extends Error {
  constructor(readonly status: 400 | 404 | 409 | 429, message: string) { super(message); }
}

const E164 = /^\+[1-9]\d{7,14}$/;

const fitting = <T>(f: () => T): T => {
  try { return f(); } catch (e) { throw e instanceof AddressRefused ? new AlertRefused(400, e.message) : e; }
};

/** A target as entered, checked for its channel; refused with a sentence when it does not fit. */
export function cleanTarget(channel: TargetChannel, raw: string): string {
  const v = raw.trim();
  if (channel === "whatsapp") {
    const n = v.replace(/^whatsapp:/i, "").replace(/[\s().-]/g, "");
    if (!E164.test(n)) throw new AlertRefused(400, "a WhatsApp number in international form, like +31612345678");
    return n;
  }
  if (channel === "email") {
    if (!z.string().email().max(200).safeParse(v).success) throw new AlertRefused(400, "an e-mail address, like cfo@example.com");
    return v.toLowerCase();
  }
  if (channel === "telegram") throw new AlertRefused(400, "for Telegram: your bot's token (bot_token) and the chat's number (chat_id), each in its own field");
  if (channel !== "ntfy") return fitting(() => webhookAddress(channel, v));
  let url: string;
  try { url = hookUrl(v); } catch (e) { throw new AlertRefused(400, e instanceof MonitorRefused ? e.message : "not a URL"); }
  // ntfy (X-591-050): one topic on a public https host (ntfy.sh or the company's own server), nothing after it.
  const u = new URL(url);
  if (!/^\/[A-Za-z0-9_-]{1,64}$/.test(u.pathname) || u.search || u.hash) throw new AlertRefused(400, "an ntfy topic's https URL, like https://ntfy.sh/your-long-random-topic");
  return url;
}

/** `target` for every channel but Telegram, which takes the company's own bot's token and the chat's number instead. */
export const NewTarget = z.object({ channel: z.enum(TARGET_CHANNELS), target: z.string().min(3).max(500).optional(), bot_token: z.string().min(20).max(100).optional(), chat_id: z.string().min(1).max(40).optional() }).strict();

function enteredTarget(t: z.infer<typeof NewTarget>): string {
  if (t.channel === "telegram") return fitting(() => enteredAddress("telegram", { url: t.target, bot_token: t.bot_token, chat_id: t.chat_id }));
  if (t.target === undefined || t.bot_token !== undefined || t.chat_id !== undefined) throw new AlertRefused(400, "one target: an address, a number or a webhook URL");
  return cleanTarget(t.channel, t.target);
}

/** `active_from`: when a new target starts to hear (./activation.ts), null when it is live. */
export interface StoredTarget { id: string; channel: TargetChannel; created_at: string; created_by: string; target: string | null; active_from: string | null; /** Since when it is switched off after failing again and again; null while it is on. */ off_since: string | null; failures: number }

/**
 * The company's alert targets in order, each value opened (./sealedFields.ts; a plain one written before 30 Nov as it
 * is). `target` is null for a sealed value that does not open here: it is masked as *** and never sent to, and it is
 * reported (a sealed.unopenable security event and an error in the log), never skipped silently.
 */
export async function targetsOf(sql: Sql, tenantId: string, now: Date = new Date()): Promise<StoredTarget[]> {
  const rows = await new TenantDb(sql, tenantId).select<{ id: string; channel: TargetChannel; target: string; created_at: string; created_by: string; consecutive_failures: number; disabled_at: string | null }>("alert_targets", {}, { order: ["created_at", "id"] });
  const waiting = new Map((await pendingActivations(sql, tenantId, now)).map((p) => [p.id, p.active_from]));
  return Promise.all(rows.map(async (r) => ({ id: r.id, channel: r.channel, created_at: r.created_at, created_by: r.created_by, off_since: r.disabled_at, failures: r.consecutive_failures, target: await openFieldOrNull("alert_targets", tenantId, r.id, r.target, sql), active_from: waiting.get(`alert.${r.id}`) ?? null })));
}

/** The targets that hear now: a new one waits out its activation (./activation.ts) unless a second owner confirmed it. */
export async function liveTargetsOf(sql: Sql, tenantId: string, now: Date): Promise<StoredTarget[]> {
  return (await targetsOf(sql, tenantId, now)).filter((t) => t.active_from === null);
}

const maskStored = (t: Pick<StoredTarget, "channel" | "target">) => (t.target === null ? "***" : maskTarget(t.channel, t.target));

export async function addTarget(sql: Sql, tenantId: string, t: z.infer<typeof NewTarget>, by: string, now: Date, delayHours: number = TARGET_ACTIVATION_HOURS): Promise<{ id: string; channel: TargetChannel; target: string; active_from: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const target = enteredTarget(t);
  const all = await targetsOf(sql, tenantId);
  if (all.length >= MAX_ALERT_TARGETS) throw new AlertRefused(409, `a company has at most ${MAX_ALERT_TARGETS} alert targets`);
  if (all.some((x) => x.channel === t.channel && x.target === target)) throw new AlertRefused(409, "this target is already on the list");
  const id = `at_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  const iso = now.toISOString();
  // Sealed for this row before anything is written: without the sealing key nothing is stored (./sealedFields.ts).
  const sealed = await sealField("alert_targets", tenantId, id, target);
  // Its wait starts before the target exists, so it is never live in between (./activation.ts).
  const activeFrom = await startActivation(sql, tenantId, `alert.${id}`, by, now, delayHours);
  await db.apply([db.insert("alert_targets", { id, channel: t.channel, target: sealed, created_at: iso, created_by: by }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "alert.target_added", actor: by, detail_json: JSON.stringify({ target: id, channel: t.channel, to: maskTarget(t.channel, target), active_from: activeFrom }) })]);
  logEvent("info", "alert.target_added", { tenant: tenantId, channel: t.channel, to: maskTarget(t.channel, target) });
  return { id, channel: t.channel, target: maskTarget(t.channel, target), active_from: activeFrom };
}

/**
 * Whether a company never chose who hears about its payments: no target of its own was ever removed. A new company starts
 * this way, which is not a protection that failed (its Security centre asks for a channel); after a removal it is one.
 */
export async function noChannelYet(sql: Sql, tenantId: string): Promise<boolean> {
  return !(await new TenantDb(sql, tenantId).select("security_events", { kind: "alert.target_removed" }, { limit: 1 })).length;
}

/** Removes a target; answers it opened (null when it does not open) for the caller to tell it it was removed. */
export async function removeTarget(sql: Sql, tenantId: string, id: string, by: string, now: Date): Promise<{ removed: true; was: { channel: TargetChannel; target: string | null; to: string } }> {
  const db = new TenantDb(sql, tenantId);
  const row = await db.one<{ channel: TargetChannel; target: string; created_at: string; created_by: string }>("alert_targets", { id });
  if (!row) throw new AlertRefused(404, "no such alert target");
  const iso = now.toISOString();
  const opened = await openFieldOrNull("alert_targets", tenantId, id, row.target, sql);
  const to = maskStored({ channel: row.channel, target: opened });
  await dropActivation(sql, tenantId, `alert.${id}`);
  await db.apply([db.delete("alert_targets", { id }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "alert.target_removed", actor: by, detail_json: JSON.stringify({ target: id, channel: row.channel, to }) })]);
  return { removed: true, was: { channel: row.channel, target: opened, to } };
}

/** The company's alert settings for its owners: targets masked, which channels this cloud can send on, the latest deliveries. */
export async function alertSettings(sql: Sql, tenantId: string, providers: AlertProviders | undefined, now: Date = new Date()): Promise<Record<string, unknown>> {
  const db = new TenantDb(sql, tenantId);
  const targets = await targetsOf(sql, tenantId, now);
  const hook = await db.one<{ disabled_at: string | null }>("webhooks", { id: "main" });
  // The alerts only: the same table also holds the claims of the channels, the phones and the engine's notes (./businessEvents.ts).
  // Left out in the query itself, so however many of those there are, a failed alert stays in the owner's list.
  const deliveries = await sql.all<Record<string, unknown>>(`SELECT * FROM alert_deliveries WHERE tenant_id = ? AND channel IN (${ALERT_CHANNELS.map(() => "?").join(", ")}) AND substr(target_id, 1, 5) <> 'chat.' ORDER BY updated_at DESC, id DESC LIMIT 20`, [tenantId, ...ALERT_CHANNELS]);
  return {
    rule: "An alert only tells: the amount, the payee, why it waits and a link to Purser Cloud. Nothing in it approves; only the CFO's passkey (Face ID) in Purser Cloud does.",
    channels: { whatsapp: Boolean(providers?.twilio), email: Boolean(providers?.email), slack: true, teams: true, googlechat: true, discord: true, telegram: true, ntfy: true, webhook: Boolean(hook && !hook.disabled_at) },
    targets: targets.map((t) => ({ id: t.id, channel: t.channel, target: maskStored(t), created_at: t.created_at, created_by: t.created_by, pending: t.active_from !== null, active_from: t.active_from,
      // old_address: its product no longer takes it (./messageAddress.ts), so nothing reaches it until an owner adds a new one.
      status: t.target === null ? "unreadable" : isMessageProduct(t.channel) && !addressFits(t.channel, t.target) ? "old_address" : t.off_since ? "switched_off" : t.active_from ? "waiting" : "on" })),
    // New or changed targets, the webhook and chat hooks still waiting to hear (./activation.ts): a second owner may confirm one sooner.
    pending: await pendingActivations(sql, tenantId, now),
    deliveries,
  };
}

// --- The providers ---------------------------------------------------------------------------------------------------

/** What this cloud can send with (Worker secrets); a channel without its provider is skipped and the delivery says so. */
export interface AlertProviders {
  /** Twilio's Messages API for WhatsApp: the account, its auth token, and the sender (the sandbox's number in a demo). */
  twilio?: { accountSid: string; authToken: string; whatsappFrom: string };
  /** An e-mail provider adapter. */
  email?: EmailProvider;
  /** Test money only (the default): every alert says [TEST MONEY]. */
  testMoney?: boolean;
}

/** WhatsApp through Twilio's Messages API (POST /2010-04-01/Accounts/{sid}/Messages.json, form encoded, basic auth). */
export function twilioWhatsApp(cfg: NonNullable<AlertProviders["twilio"]>, out: Outbound): Notifier {
  return { channel: "whatsapp", send: (target, alert) => twilioSend(cfg, out, target, alertText(alert)) };
}

const failed = (r: { status: number; retryAfterMs?: number }, ok: boolean): Pick<SendResult, "retryable" | "retryAfterMs"> =>
  ({ retryable: !ok && retryableStatus(r.status), ...(!ok && r.retryAfterMs !== undefined ? { retryAfterMs: r.retryAfterMs } : {}) });

/** One WhatsApp message through Twilio's Messages API; its body is Purser's own words (an alert, or a confirmation). */
async function twilioSend(cfg: NonNullable<AlertProviders["twilio"]>, out: Outbound, target: string, body: string): Promise<SendResult> {
  const form = new URLSearchParams({ From: cfg.whatsappFrom.startsWith("whatsapp:") ? cfg.whatsappFrom : `whatsapp:${cfg.whatsappFrom}`, To: `whatsapp:${target}`, Body: body });
  const r = await answerOf(out(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`, {
    method: "POST", redirect: "manual", ...sendTimeout(),
    headers: { authorization: `Basic ${btoa(`${cfg.accountSid}:${cfg.authToken}`)}`, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  }));
  const sid = (r.body as { sid?: unknown } | null)?.sid;
  const ok = r.status === 201 || r.status === 200;
  return { ok, status: r.status, ...failed(r, ok), ...(ok && typeof sid === "string" && /^[A-Z]{2}[0-9a-f]{32}$/.test(sid) ? { providerRef: sid } : {}) };
}

/** An e-mail provider: one message, with an idempotency key the provider keeps (a retry is not a second e-mail). */
export interface EmailProvider {
  readonly name: string;
  send(m: { to: string; subject: string; text: string; /** The same words as HTML; the text part always goes too. */ html?: string; idempotencyKey: string }): Promise<SendResult>;
}

/** Resend's API (POST https://api.resend.com/emails, bearer key, Idempotency-Key header). */
export function resendEmail(cfg: { apiKey: string; from: string }, out: Outbound): EmailProvider {
  return {
    name: "resend",
    async send(m) {
      const r = await answerOf(out("https://api.resend.com/emails", {
        method: "POST", redirect: "manual", ...sendTimeout(),
        headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json", "idempotency-key": m.idempotencyKey },
        body: JSON.stringify({ from: cfg.from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}) }),
      }));
      const id = (r.body as { id?: unknown } | null)?.id;
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, ...failed(r, ok), ...(ok && typeof id === "string" ? { providerRef: id.slice(0, 80) } : {}) };
    },
  };
}

export function emailNotifier(p: EmailProvider): Notifier {
  return { channel: "email", send: (to, alert, idempotencyKey) => p.send({ to, subject: alertSubject(alert), text: alertText(alert), html: messageHtml(alertMessage(alert), alert.lang ?? "en"), idempotencyKey }) };
}

/** Slack, Teams, Google Chat, Discord or Telegram: the alert in that product's format, to an address that still fits it. */
export function chatNotifier(to: MessageProduct, out: Outbound): Notifier {
  return { channel: to, send: (address, alert) => postMessage(out, to, address, formatFor(to, alertMessage(alert))) };
}

/**
 * ntfy (X-591-050): the alert's plain text to one topic, with an ASCII title (ntfy's headers are ASCII), high priority
 * and the link to Purser Cloud as the notification's click; no action buttons. Nothing in it approves.
 */
export function ntfyNotifier(out: Outbound): Notifier {
  return {
    channel: "ntfy",
    async send(url, alert) {
      if (!egressAllowed(url)) return { ok: false, status: 0, retryable: false };
      const headers = { "content-type": "text/plain; charset=utf-8", title: alertSubject(alert).replace(/[^\x20-\x7e]/g, "?").slice(0, 200), priority: "high", tags: "moneybag", click: alert.link };
      const r = await answerOf(out(url, { method: "POST", redirect: "manual", ...sendTimeout(), headers, body: alertText(alert) }));
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, ...failed(r, ok) };
    },
  };
}

/**
 * The company's signed webhook (./monitor.ts): the approval.needed event exactly as before (ids, amounts and days; no
 * payee's name), signed with the webhook's secret. It retries itself, so this channel is never retried here.
 */
export function webhookNotifier(sql: Sql, tenantId: string, data: Record<string, string>, now: Date, out: Outbound | undefined, retryDelayMs: number): Notifier {
  return {
    channel: "webhook",
    async send() {
      const ok = await notify(sql, tenantId, "approval.needed", data, now, out, retryDelayMs);
      return { ok, status: ok ? 200 : 0, retryable: false };
    },
  };
}

// --- Dispatch --------------------------------------------------------------------------------------------------------

export type DeliveryStatus = "sent" | "failed" | "capped" | "no_provider" | "duplicate";
export interface Delivery { channel: AlertChannel; target: string; status: DeliveryStatus; attempts: number; providerRef?: string }

/** Said before a reason taken from a review note a model wrote: the alert tells the person it is AI text, and advice. */
export const AI_REVIEW_PREFIX = "AI review (advice only): ";

/** The alert for an invoice that now waits for the CFO, from the company's own rows (the payee is the invoice's supplier). */
export async function approvalAlertOf(db: TenantDb, data: Record<string, string>, origin: string, testMoney: boolean, moment?: string): Promise<ApprovalAlert | null> {
  const inv = await db.one<{ vendor: string; updated_at: string; body_json: string }>("invoices", { id: data.invoice_id ?? "" });
  if (!inv) return null;
  const body = JSON.parse(inv.body_json) as { review_note?: unknown; review_by?: unknown; approval_reason?: unknown };
  // Why it waits: the runner's own reason when it sends one, else the second sentence of its review note (what the
  // checks found), else the rule itself.
  const note = typeof body.review_note === "string" ? body.review_note : "";
  const fromNote = note.includes(". ") ? note.slice(note.indexOf(". ") + 2).trim() : "";
  // EU AI Act Art. 50 (21 Dec 2026): a review note a model wrote (review_by a model's name, src/lib/aiMark.ts) reaches
  // the CFO's phone or inbox as AI text, so the sentence taken from it says so before it is read: AI_REVIEW_PREFIX.
  const noteWhy = fromNote && reviewIsAi(body.review_by) ? `${AI_REVIEW_PREFIX}${fromNote}` : fromNote;
  const why = typeof body.approval_reason === "string" && body.approval_reason.trim() ? body.approval_reason.trim() : noteWhy || "Purser holds this payment until the CFO approves it with Face ID.";
  return {
    key: approvalKey(data, moment ?? inv.updated_at),
    invoice_id: data.invoice_id!, proposal_id: data.proposal_id ?? null, amount: data.amount ?? "", currency: data.currency ?? "", payee: inv.vendor || "the supplier",
    why, due_date: data.due_date ?? "", link: paymentPage(origin, data.invoice_id), test_money: testMoney,
  };
}

export interface DispatchEnv {
  sql: Sql; tenantId: string; now: Date; out: Outbound | undefined; providers: AlertProviders | undefined; retryDelayMs: number; origin: string;
  /** Called when a target was switched off after failing again and again, so that every owner hears of it. */
  onOff?: (what: string) => Promise<void>;
  /** When the payment began to wait, for a caller that may tell it later; without it, the invoice's own last change. */
  moment?: string;
}

/** The words' language per target: the person's own for an e-mail address that is a person of the company's, else the company's. */
async function languages(sql: Sql, tenantId: string): Promise<(t: { channel: AlertChannel; target: string | null }) => Lang> {
  const company = langOf((await sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language);
  const people = new Map((await sql.all<{ email: string; language: string }>("SELECT email, language FROM users WHERE tenant_id = ? AND email IS NOT NULL AND language IS NOT NULL AND erased_at IS NULL", [tenantId])).map((u) => [u.email.toLowerCase(), langOf(u.language)]));
  return (t) => (t.channel === "email" && t.target ? people.get(t.target) : undefined) ?? company;
}

/**
 * An approval.needed event to every channel the company chose, and to its signed webhook (unchanged). One delivery per
 * target: idempotent, retried, capped per target per hour (so ten targets do
 * not use up one another's), recorded with its status. Never throws for a channel's failure: a failed alert is recorded, and the payment simply keeps waiting for the CFO.
 */
export async function dispatchApprovalAlert(env: DispatchEnv, data: Record<string, string>): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const testMoney = env.providers?.testMoney ?? true;
  const alert = await approvalAlertOf(db, data, env.origin, testMoney, env.moment);
  const out: Delivery[] = [];
  const targets: Reached[] = [...(await liveTargetsOf(env.sql, env.tenantId, env.now))];
  const hook = await db.one<{ disabled_at: string | null }>("webhooks", { id: "main" });
  if (hook && !hook.disabled_at) targets.push({ id: "webhook", channel: "webhook", target: "" });
  if (!alert) {
    // The invoice is not in the cloud (it should be: the push that raised the event wrote it): only the webhook hears it.
    if (hook && !hook.disabled_at) out.push({ channel: "webhook", target: maskTarget("webhook", ""), status: (await notify(env.sql, env.tenantId, "approval.needed", data, env.now, env.out, env.retryDelayMs)) ? "sent" : "failed", attempts: 1 });
    return out;
  }
  const lang = await languages(env.sql, env.tenantId);
  for (const t of targets) {
    const n = notifierFor(t.channel, env, data);
    out.push(await deliverOne(env, db, { key: alert.key, invoice_id: alert.invoice_id, event: "approval.needed" }, t, n ? (to, key) => n.send(to, { ...alert, lang: lang(t) }, key) : null, { bucket: `alerts:${env.tenantId}:${t.id}`, max: ALERTS_PER_HOUR }));
  }
  return out;
}

// --- The confirmation of an approval (30 Nov, layer 4) ---------------------------------------------------------------

/**
 * What a person just signed, rendered by the company's engine from the signed terms (src/policy/cooldown.ts
 * confirmationOf, src/policy/confirmText.ts): what, when it runs and how to cancel, in Purser's own words. Only the
 * engine's answer reaches the Worker, never the engine's code.
 */
export interface ConfirmationMessage { proposal_id: string; terms_sha256: string; approved_at: string; subject: string; text: string }

/**
 * After a person approves a payment with the passkey, the confirmation goes to every alert target of the company:
 * WhatsApp, e-mail, Slack and Teams. This is a second channel the approval page's script does not control: a page that
 * showed the CFO one payment and had the passkey sign another cannot change what this says. It approves nothing and
 * carries no token, code or reply word; the only link is the console's front page. One delivery per approval and target
 * (idempotent), recorded like an approval alert. The approval takes one place in the company's hour before anything is
 * sent (CONFIRMATIONS_PER_HOUR, takePlace), once for all addresses; without a place every delivery is capped.
 * A target that was switched off after failing again and again is tried once here, and one that takes it is on again: an
 * outage that is over never leaves every later payment held. What the deliveries add up to is the caller's
 * (cloud/src/app.ts confirmApproval, 30 Nov): none delivered holds a payment in its cancel window, and any failed or capped one is an alarm.
 */
export async function dispatchConfirmation(env: DispatchEnv, c: ConfirmationMessage): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const message = { subject: c.subject.slice(0, 300), text: c.text.slice(0, 3000) };
  // Opened from their sealed form (./sealedFields.ts); one that does not open is recorded as failed, never sent to.
  const targets = await liveTargetsOf(env.sql, env.tenantId, env.now);
  const ev = { key: `approval.confirmed|${c.proposal_id}|${c.terms_sha256}|${c.approved_at}`, invoice_id: c.proposal_id, event: "approval.confirmed" };
  const out: Delivery[] = [];
  if (!targets.length) return out;
  const place = await takePlace(env, db, ev);
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, message), place, true));
  return out;
}

/**
 * One approval's place in the company's hour of confirmations: true when it has one. Its row in alert_deliveries, the
 * count and the answer are written in one transaction, so a retry (or two at once) finds the first answer and never
 * takes a second place, and a crash leaves either nothing or a counted place. The row starts as capped: without a
 * count within the cap it stays so, and the payment is held.
 */
async function takePlace(env: DispatchEnv, db: TenantDb, ev: { key: string; invoice_id: string }): Promise<boolean> {
  const id = await deliveryId(env.tenantId, ev.key, "event.place"), iso = env.now.toISOString();
  const bucket = `confirm:${env.tenantId}`, hour = Math.floor(env.now.getTime() / 3_600_000) * 3600;
  try {
    await db.apply([
      db.insert("alert_deliveries", { id, event_key: ev.key, invoice_id: ev.invoice_id, channel: "event", target_id: "event.place", target_mask: "a place in the hour", status: "capped", attempts: 0, http_status: null, provider_ref: null, created_at: iso, updated_at: iso }),
      { sql: "INSERT INTO rate_hits (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1", params: [bucket, hour] },
      { sql: "UPDATE alert_deliveries SET status = 'sent' WHERE tenant_id = ? AND id = ? AND (SELECT count FROM rate_hits WHERE bucket = ? AND window_start = ?) <= ?", params: [env.tenantId, id, bucket, hour, CONFIRMATIONS_PER_HOUR] },
    ]);
  } catch (e) { if (!(e instanceof WriteConflict)) throw e; }
  return (await db.one<{ status: string }>("alert_deliveries", { id }))?.status === "sent";
}

/**
 * Sentinel Guard's alert (cloud/src/guard.ts): a plain message (no button, no action, no link) to each of the company's
 * live alert targets, delivered like a confirmation: idempotent per key and target, capped per hour, each delivery a
 * security event (alert.delivery, event guard.alert). It tells; undoing anything the guard did is a person's, with the passkey.
 */
export async function dispatchGuardAlert(env: DispatchEnv, a: { key: string; finding: string; subject: string; text: string }): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const message = { subject: noLinks(a.subject).slice(0, 300), text: noLinks(a.text).slice(0, 3000) };
  const targets = await liveTargetsOf(env.sql, env.tenantId, env.now);
  const ev = { key: `guard.alert|${a.key}`, invoice_id: a.finding.slice(0, 120), event: "guard.alert" };
  const out: Delivery[] = [];
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, message), { bucket: `guard:${env.tenantId}`, max: ALERTS_PER_HOUR }));
  return out;
}

/**
 * An agent's spend over its passport waits for the CFO (cloud/src/agentPassRoutes.ts): a message to each of the company's
 * live alert targets, delivered like a confirmation (idempotent per ask and target, capped per hour, recorded). The
 * payee is the agent's text, so it passes supplierWords (no link, no markup, the data-loss rule); the one link is
 * Purser's own console page for the ask. It approves nothing: only the CFO's passkey there can.
 */
export async function dispatchAgentAsk(env: DispatchEnv, a: { ask_id: string; agent: string; payee: string; amount: string; currency: string; why: string; test_money: boolean }): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const link = `${env.origin}/#/passports?ask=${encodeURIComponent(a.ask_id)}`;
  const ask = (lang: Lang): Message => {
    const nl = lang === "nl", tag = a.test_money ? "[TEST MONEY] " : "", what = `${a.currency} ${a.amount} ${nl ? "aan" : "to"} ${supplierWords(a.payee)}`;
    return {
      title: `${tag}${nl ? "Een agent vraagt je Face ID" : "An agent asks for your Face ID"}`,
      lines: [`${supplierWords(a.agent, 60)} ${nl ? `wil ${what} betalen. Dat is meer dan zijn paspoort toelaat.` : `asks to pay ${what}. That is over its passport.`}`, `${nl ? "Waarom" : "Why"}: ${supplierWords(a.why, 200)}`],
      button: { label: "Open Purser", url: link },
      foot: nl ? "Dit bericht keurt niets goed. Dat kan alleen met Face ID in Purser." : "This message cannot approve anything. Only Face ID in Purser approves.",
    };
  };
  const lang = await languages(env.sql, env.tenantId);
  const targets = await liveTargetsOf(env.sql, env.tenantId, env.now);
  const ev = { key: `agent.ask|${a.ask_id}`, invoice_id: a.ask_id.slice(0, 120), event: "agent.ask" };
  const out: Delivery[] = [];
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, messageSender(t.channel, env, ask(lang(t)), lang(t)), { bucket: `agentask:${env.tenantId}`, max: AGENT_ASKS_PER_HOUR }));
  return out;
}

/** Agent asks have a bucket of their own (money-path review, 12 Dec): a misbehaving agent never silences the approval alerts. */
export const AGENT_ASKS_PER_HOUR = 10;

/**
 * One plain message of Purser's own (no button, no action, no link) to one target, on its channel: a removed target
 * told it was removed, a chat hook told it was replaced. Null when this cloud cannot send on that channel. Never throws.
 */
export async function sendPlain(env: Pick<DispatchEnv, "out" | "providers">, channel: TargetChannel, target: string, m: { subject: string; text: string }, key: string): Promise<SendResult | null> {
  const send = confirmationSender(channel, env, m);
  if (!send) return null;
  try { return await send(target, key); } catch { return { ok: false, status: 0, retryable: false }; }
}

function confirmationSender(channel: TargetChannel, env: Pick<DispatchEnv, "out" | "providers">, m: { subject: string; text: string }): ((target: string, key: string) => Promise<SendResult>) | null {
  return messageSender(channel, env, plainMessage(m));
}

/** One message to one target on its channel, or null when this cloud cannot send there. `lang`: with it, an e-mail gets its HTML part too. */
function messageSender(channel: TargetChannel, env: Pick<DispatchEnv, "out" | "providers">, m: Message, lang?: Lang): ((target: string, key: string) => Promise<SendResult>) | null {
  const out = env.out;
  if (!out) return null;
  if (channel === "whatsapp") {
    const cfg = env.providers?.twilio;
    return cfg ? (to) => twilioSend(cfg, out, to, messageText(m)) : null;
  }
  if (channel === "email") {
    const p = env.providers?.email;
    // Without a button (a confirmation, a removal) the title is the subject and the lines are the text, as before.
    const text = messageText(m.button ? m : { ...m, title: "" }).replace(/^\n/, "");
    return p ? (to, key) => p.send({ to, subject: m.title, text, ...(lang ? { html: messageHtml(m, lang) } : {}), idempotencyKey: key }) : null;
  }
  if (channel === "ntfy") {
    return async (url) => {
      if (!egressAllowed(url)) return { ok: false, status: 0, retryable: false };
      const r = await answerOf(out(url, { method: "POST", redirect: "manual", ...sendTimeout(), headers: { "content-type": "text/plain; charset=utf-8", title: m.title.replace(/[^\x20-\x7e]/g, "?").slice(0, 200), ...(m.button ? { click: m.button.url } : {}) }, body: messageText({ ...m, title: "" }).replace(/^\n/, "") }));
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, ...failed(r, ok) };
    };
  }
  return (address) => postMessage(out, channel, address, formatFor(channel, m));
}

/** Tests a company may send per target and hour. */
export const TARGET_TESTS_PER_HOUR = 10;

/**
 * The owner's "Send a test" to one target: Purser's own words, with nothing of the company in them, so it may go to a
 * target that still waits out its first day. A test that works switches a target that was off back on.
 */
export async function testTarget(env: DispatchEnv, id: string): Promise<{ id: string; channel: TargetChannel; delivered: boolean; status: number }> {
  const t = (await targetsOf(env.sql, env.tenantId, env.now)).find((x) => x.id === id);
  if (!t) throw new AlertRefused(404, "no such alert target");
  if (t.target === null) throw new AlertRefused(409, "the stored target does not open with this cloud's sealing key; add it again");
  if (!(await withinRate(env.sql, `alert-test:${env.tenantId}:${id}`, env.now, { windowSec: 3600, max: TARGET_TESTS_PER_HOUR }))) throw new AlertRefused(429, `at most ${TARGET_TESTS_PER_HOUR} tests an hour for one target; try again later`);
  const lang = (await languages(env.sql, env.tenantId))(t);
  const send = messageSender(t.channel, env, testMessage(lang, env.origin), lang);
  if (!send) throw new AlertRefused(409, "this cloud cannot send on that channel yet");
  const { last } = await withRetries(() => send(t.target!, `test:${env.tenantId}:${id}:${env.now.toISOString()}`), { attempts: ALERT_ATTEMPTS, delayMs: env.retryDelayMs });
  await countOutcome(new TenantDb(env.sql, env.tenantId), t, last, env.now);
  return { id, channel: t.channel, delivered: last.ok, status: last.status };
}

/** Channels switched off after repeated failures: the ones the company set up itself, never Purser's own providers'. */
const OWN_CHANNEL = (c: AlertChannel): boolean => c === "ntfy" || isMessageProduct(c);

/** The outcome on the target's row: a success clears its failures and switches it on; true when this failure switched it off. */
async function countOutcome(db: TenantDb, t: { id: string; channel: AlertChannel; off_since?: string | null; failures?: number }, last: SendResult, now: Date): Promise<boolean> {
  if (!OWN_CHANNEL(t.channel)) return false;
  if (last.ok) {
    if (t.failures || t.off_since) await db.apply([db.update("alert_targets", { id: t.id }, { consecutive_failures: 0, disabled_at: null })]);
    return false;
  }
  const failures = (t.failures ?? 0) + 1, off = failures >= HOOK_OFF_AFTER && !t.off_since;
  await db.apply([db.update("alert_targets", { id: t.id }, { consecutive_failures: failures, ...(off ? { disabled_at: now.toISOString() } : {}) })]);
  return off;
}

function notifierFor(channel: AlertChannel, env: DispatchEnv, data: Record<string, string>): Notifier | null {
  if (!env.out) return null;
  if (channel === "whatsapp") return env.providers?.twilio ? twilioWhatsApp(env.providers.twilio, env.out) : null;
  if (channel === "email") return env.providers?.email ? emailNotifier(env.providers.email) : null;
  if (channel === "ntfy") return ntfyNotifier(env.out);
  if (isMessageProduct(channel)) return chatNotifier(channel, env.out);
  return webhookNotifier(env.sql, env.tenantId, data, env.now, env.out, env.retryDelayMs);
}

/** A target as a delivery needs it; `off_since` and `failures` for the ones that can be switched off. */
interface Reached { id: string; channel: AlertChannel; target: string | null; off_since?: string | null; failures?: number }

/**
 * `cap`: this delivery's own bucket, or whether the event already has its place. `tryOff`: a switched-off target gets
 * one try (a confirmation). `ev`: the event's idempotency key, the record it is about (an invoice; for a confirmation,
 * the proposal) and its name.
 */
async function deliverOne(env: DispatchEnv, db: TenantDb, ev: { key: string; invoice_id: string; event: string }, t: Reached, send: ((target: string, idempotencyKey: string) => Promise<SendResult>) | null, cap: { bucket: string; max: number } | boolean, tryOff = false): Promise<Delivery> {
  const alert = ev;
  const masked = t.target === null ? "***" : maskTarget(t.channel, t.target);
  const id = await deliveryId(env.tenantId, alert.key, t.id);
  const iso = env.now.toISOString();
  // Claimed first: the same event for the same target a second time (a replay, two dispatches at once) finds the row.
  try {
    await db.apply([db.insert("alert_deliveries", { id, event_key: alert.key, invoice_id: alert.invoice_id, channel: t.channel, target_id: t.id, target_mask: masked, status: "sending", attempts: 0, http_status: null, provider_ref: null, created_at: iso, updated_at: iso })]);
  } catch (e) {
    if (!(e instanceof WriteConflict)) throw e;
    // The signed webhook's outbox takes an event once, however often it is offered (./webhookOutbox.ts): one that was
    // claimed here and stopped before it was written there is offered again.
    const stopped = t.channel === "webhook" && (await db.one<{ status: string }>("alert_deliveries", { id }))?.status === "sending";
    if (!stopped) return { channel: t.channel, target: masked, status: "duplicate", attempts: 0 };
  }
  let status: DeliveryStatus, attempts = 0, last: SendResult = { ok: false, status: 0, retryable: false };
  // A sealed target that does not open here (another key's, or moved from another row) is never sent to.
  // Nor one that was switched off after failing again and again: recorded as failed, so what it did not hear is seen.
  if (t.target === null || (t.off_since && !tryOff)) status = "failed";
  else if (!send) status = "no_provider";
  else if (!(typeof cap === "boolean" ? cap : await withinRate(env.sql, cap.bucket, env.now, { windowSec: 3600, max: cap.max }))) status = "capped";
  else {
    const tries = t.off_since ? 1 : ALERT_ATTEMPTS;
    // What throws in the webhook's own code is not an answer: it goes to the caller, and the event is offered again.
    ({ last, attempts } = t.channel === "webhook" ? { last: await send(t.target, id), attempts: 1 } : await withRetries(() => send(t.target!, id), { attempts: tries, delayMs: env.retryDelayMs }));
    status = last.ok ? "sent" : "failed";
    if (await countOutcome(db, t, last, env.now)) await env.onOff?.(masked);
  }
  const done = env.now.toISOString();
  await db.apply([
    db.update("alert_deliveries", { id }, { status, attempts, http_status: last.status || null, provider_ref: last.providerRef ?? null, updated_at: done }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: done, kind: "alert.delivery", actor: "purser",
      detail_json: JSON.stringify({ event: alert.event, ...(alert.event === "approval.needed" ? { invoice: alert.invoice_id } : { proposal: alert.invoice_id }), channel: t.channel, to: masked, status, attempts, ...(last.status ? { http_status: last.status } : {}), ...(last.providerRef ? { provider_ref: last.providerRef } : {}) }) }),
  ]);
  logEvent(status === "sent" ? "info" : "warn", "alert.delivery", { tenant: env.tenantId, invoice: alert.invoice_id, channel: t.channel, to: masked, status, attempts, http_status: last.status });
  return { channel: t.channel, target: masked, status, attempts, ...(last.providerRef ? { providerRef: last.providerRef } : {}) };
}
