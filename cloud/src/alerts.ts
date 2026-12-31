// Approval alerts (13 Nov): when a payment waits for the CFO's Face ID (the approval.needed business event), Purser tells
// the people the company chose, on the channels it chose (Settings, Alerts): WhatsApp (Twilio), e-mail (a provider
// adapter: Cloudflare's Email Sending, or Resend; ./mailOut.ts), Slack and Microsoft Teams (their incoming webhooks, in the message formats of
// ./connections.ts) and the company's signed webhook (./monitor.ts). Every channel sits behind one Notifier interface.
//
// An alert only TELLS. It carries the amount, the payee, why it waits and a link to the approval page; it carries no
// token, code, reply word or link that approves anything. Approving stays the CFO's passkey (Face ID) in Purser Cloud,
// after signing in there with that passkey (test/cloud-alerts.test.ts checks every channel's message for it).
//
// Each delivery is idempotent (one row per event and target, keyed by both: a replayed push or a second dispatch of
// the same event sends nothing again), retried up to three times when the failure may pass (no answer, 429, 5xx),
// capped per company per hour, and written to the company's security events (the cloud's audit log of access and
// notices) with its status. A phone number or e-mail address appears masked in every log line, event and answer; the
// whole value is kept only to send to (it is never returned by the API), and kept sealed (30 Nov; ./sealedFields.ts):
// D1 holds it encrypted, bound to the company and the target's id.

import { dlpJson, dlpText } from "../../src/lib/dlp.js";
import { z } from "zod";
import { dropActivation, pendingActivations, startActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { flattened, noLinks, plain } from "./alertWords.js";
import { withinRate } from "./auth.js";
import { chatMessage, type BusinessEvent } from "./connections.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { keepMail } from "./keepsMail.js";
import { logEvent } from "./log.js";
import { egressAllowed } from "./egress.js";
import { reviewIsAi } from "../../src/lib/aiMark.js";
import { hookUrl, MonitorRefused, notify, type Outbound } from "./monitor.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { companyMode } from "./pilot.js";
import { TenantDb, WriteConflict } from "./tenant.js";

/** Why a confirmation reached nobody when the company had set no channel at the time (./app.ts confirmationVerdict); the held payment keeps it as its reason. */
export const NO_ALERT_TARGET = "the company has no alert target";
export const ALERT_CHANNELS = ["whatsapp", "email", "slack", "teams", "ntfy", "webhook"] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];
/** Channels with a target a person enters (the webhook is the company's one signed webhook, set under Webhooks). */
export const TARGET_CHANNELS = ["whatsapp", "email", "slack", "teams", "ntfy"] as const;
export type TargetChannel = (typeof TARGET_CHANNELS)[number];

/** Attempts per delivery, deliveries per company per hour, targets per company. */
export const ALERT_ATTEMPTS = 3;
export const ALERTS_PER_HOUR = 30;
/**
 * Confirmations of an approval per company per hour, in a bucket of their own (security review item 2): ordinary alerts
 * that used up their hour never stop the second channel that shows the CFO what was signed.
 */
export const CONFIRMATIONS_PER_HOUR = 60;
export const MAX_ALERT_TARGETS = 10;

/** What an approval alert says. Built from the company's own rows; nothing in it can approve. */
export interface ApprovalAlert {
  /** The event's idempotency key: the invoice, its proposal and the moment it started to wait. */
  key: string;
  /** The supplier's own number on the invoice; only the e-mail shows it. */
  invoice_no?: string;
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
}

export interface SendResult {
  ok: boolean;
  /** The provider's HTTP status; 0 when nothing answered. */
  status: number;
  /** Whether another attempt may succeed (no answer, 429, 5xx). */
  retryable: boolean;
  /** The answer never came: it may have gone out all the same. Not retried, or it could arrive twice (./mailOut.ts). */
  lost?: true;
  /** Not sent: a day's limit was reached (./mailOut.ts). */
  capped?: true;
  /** The provider's id for the message (Twilio's message SID, the e-mail provider's id); never a secret. */
  providerRef?: string;
}

/** One way to tell someone. `target` is the full phone, address or URL; implementations never log it. */
export interface Notifier {
  readonly channel: AlertChannel;
  send(target: string, alert: ApprovalAlert, idempotencyKey: string): Promise<SendResult>;
}

// --- The words -------------------------------------------------------------------------------------------------------

export { noLinks };

/** The alert as plain text (WhatsApp, ntfy): five short lines. */
export function alertText(a: ApprovalAlert): string {
  return [
    `${a.test_money ? "[TEST MONEY] " : ""}Purser: a payment waits for your Face ID.`,
    `${a.currency} ${a.amount} to ${plain(a.payee)} (invoice ${a.invoice_id}${a.due_date ? `, due ${a.due_date}` : ""}).`,
    `Why: ${plain(a.why, 200)}`,
    `Review it in Purser Cloud: ${a.link}`,
    "This message cannot approve anything. Only your passkey (Face ID), in Purser Cloud, can.",
  ].join("\n");
}

export function alertSubject(a: ApprovalAlert): string {
  return `${a.test_money ? "[TEST MONEY] " : ""}Waiting for your Face ID: ${a.currency} ${a.amount} to ${plain(a.payee)}`;
}

/** The alert as the business event the chat formats already speak (./connections.ts chatMessage), with payee and why. */
export function alertEvent(a: ApprovalAlert): BusinessEvent {
  return { type: "approval.needed", data: { invoice_id: a.invoice_id, amount: a.amount, currency: a.currency, due_date: a.due_date, ...(a.proposal_id ? { proposal_id: a.proposal_id } : {}),
    payee: plain(a.payee), why: plain(a.why, 200), approve_in: a.link, ...(a.test_money ? { test_money: "yes" } : {}) } };
}

// --- Masking ---------------------------------------------------------------------------------------------------------

/** +31612345678 → +31******78; an address → m***@example.com; a webhook URL → its host only. */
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
  try { return `${new URL(target).host} (webhook)`; } catch { return "***"; }
}

// --- Targets ---------------------------------------------------------------------------------------------------------

export class AlertRefused extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) { super(message); }
}

const E164 = /^\+[1-9]\d{7,14}$/;
const TEAMS_HOST = /(^|\.)(webhook\.office\.com|logic\.azure\.com|api\.powerplatform\.com)$/;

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
  let url: string;
  try { url = hookUrl(v); } catch (e) { throw new AlertRefused(400, e instanceof MonitorRefused ? e.message : "not a URL"); }
  const host = new URL(url).hostname;
  if (channel === "slack" && host !== "hooks.slack.com") throw new AlertRefused(400, "a Slack incoming webhook (https://hooks.slack.com/services/...)");
  if (channel === "teams" && !TEAMS_HOST.test(host)) throw new AlertRefused(400, "a Microsoft Teams webhook (a Teams workflow's or connector's https URL)");
  // ntfy (X-591-050): one topic on a public https host (ntfy.sh or the company's own server), nothing after it.
  if (channel === "ntfy") {
    const u = new URL(url);
    if (!/^\/[A-Za-z0-9_-]{1,64}$/.test(u.pathname) || u.search || u.hash) throw new AlertRefused(400, "an ntfy topic's https URL, like https://ntfy.sh/your-long-random-topic");
  }
  return url;
}

export const NewTarget = z.object({ channel: z.enum(TARGET_CHANNELS), target: z.string().min(3).max(500) }).strict();

/** `active_from`: when a new target starts to hear (./activation.ts), null when it is live. */
export interface StoredTarget { id: string; channel: TargetChannel; created_at: string; created_by: string; target: string | null; active_from: string | null }

/**
 * The company's alert targets in order, each value opened (./sealedFields.ts; a plain one written before 30 Nov as it
 * is). `target` is null for a sealed value that does not open here: it is masked as *** and never sent to, and it is
 * reported (a sealed.unopenable security event and an error in the log), never skipped silently.
 */
export async function targetsOf(sql: Sql, tenantId: string, now: Date = new Date()): Promise<StoredTarget[]> {
  const rows = await new TenantDb(sql, tenantId).select<{ id: string; channel: TargetChannel; target: string; created_at: string; created_by: string }>("alert_targets", {}, { order: ["created_at", "id"] });
  const waiting = new Map((await pendingActivations(sql, tenantId, now)).map((p) => [p.id, p.active_from]));
  return Promise.all(rows.map(async (r) => ({ ...r, target: await openFieldOrNull("alert_targets", tenantId, r.id, r.target, sql), active_from: waiting.get(`alert.${r.id}`) ?? null })));
}

/** The targets that hear now: a new one waits out its activation (./activation.ts) unless a second owner confirmed it. */
export async function liveTargetsOf(sql: Sql, tenantId: string, now: Date): Promise<StoredTarget[]> {
  return (await targetsOf(sql, tenantId, now)).filter((t) => t.active_from === null);
}

/** A target as Settings and the access review show it: masked, *** when it does not open here. */
export const maskStored = (t: StoredTarget) => (t.target === null ? "***" : maskTarget(t.channel, t.target));

export async function addTarget(sql: Sql, tenantId: string, t: z.infer<typeof NewTarget>, by: string, now: Date, delayHours: number = TARGET_ACTIVATION_HOURS): Promise<{ id: string; channel: TargetChannel; target: string; active_from: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const target = cleanTarget(t.channel, t.target);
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
 * Whether a company never chose who hears about its payments, and need not have yet: a sandbox company, or any other in its
 * first day. Nothing of its own was ever removed, and every channel it ever added is still there (a new one waits a day before
 * it is used): one that went with an erased person, or whose row is gone, was a protection, and its loss counts. What cannot
 * be read is no "never chose" either.
 */
export const noChannelYet = (sql: Sql, tenantId: string, now: Date): Promise<boolean> => neverChose(sql, tenantId, now).catch(() => false);
async function neverChose(sql: Sql, tenantId: string, now: Date): Promise<boolean> {
  const db = new TenantDb(sql, tenantId);
  if ((await db.select("security_events", { kind: "alert.target_removed" }, { limit: 1 })).length) return false;
  const added = await db.select<{ detail_json: string }>("security_events", { kind: "alert.target_added" }, { limit: 500 });
  if (added.length) {
    const here = new Set((await db.select<{ id: string }>("alert_targets", {}, { limit: 500 })).map((t) => t.id));
    if (!added.every((e) => here.has(String((JSON.parse(e.detail_json) as { target?: unknown }).target)))) return false;
  }
  if ((await companyMode(sql, tenantId))?.sandbox) return true;
  const born = (await sql.first<{ created_at: string }>("SELECT created_at FROM tenants WHERE id = ?", [tenantId]))?.created_at;
  return !!born && now.getTime() - Date.parse(born) < 86_400_000;
}

/** Removes a target; answers it opened (null when it does not open) for the caller to tell it it was removed. */
export async function removeTarget(sql: Sql, tenantId: string, id: string, by: string, now: Date): Promise<{ removed: true; was: { channel: TargetChannel; target: string | null; to: string } }> {
  const db = new TenantDb(sql, tenantId);
  const row = await db.one<{ channel: TargetChannel; target: string; created_at: string; created_by: string }>("alert_targets", { id });
  if (!row) throw new AlertRefused(404, "no such alert target");
  const iso = now.toISOString();
  const opened = await openFieldOrNull("alert_targets", tenantId, id, row.target, sql);
  const to = maskStored({ id, ...row, target: opened, active_from: null });
  await dropActivation(sql, tenantId, `alert.${id}`);
  await db.apply([db.delete("alert_targets", { id }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "alert.target_removed", actor: by, detail_json: JSON.stringify({ target: id, channel: row.channel, to }) })]);
  return { removed: true, was: { channel: row.channel, target: opened, to } };
}

/** A person's own alert targets, and who else hears of a payment, masked. */
export interface TargetsOfPerson { own: { id: string; channel: TargetChannel; target: string; to: string }[]; left: { channel: string; to: string }[] }

/**
 * Who hears of payments when this person leaves (24 Dec 2026): the e-mail targets that are their own address, which go
 * with their access (./people.ts deactivatePerson), and everything else, which an owner reads: a phone number or a chat
 * channel names no person here, so only an owner knows whether the leaver reads it. An address another active person has
 * too stays.
 */
export async function targetsOfPerson(sql: Sql, tenantId: string, userId: string, now: Date): Promise<TargetsOfPerson> {
  const same = (v: string | null) => (v ?? "").trim().toLowerCase();
  const people = await sql.all<{ id: string; email: string | null }>("SELECT u.id, u.email FROM users u WHERE u.tenant_id = ? AND u.erased_at IS NULL AND (u.id = ? OR NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL))", [tenantId, userId]);
  const mail = same(people.find((p) => p.id === userId)?.email ?? null);
  const theirs = mail !== "" && !people.some((p) => p.id !== userId && same(p.email) === mail);
  const out: TargetsOfPerson = { own: [], left: [] };
  for (const t of await targetsOf(sql, tenantId, now)) {
    if (theirs && t.channel === "email" && t.target !== null && same(t.target) === mail) out.own.push({ id: t.id, channel: t.channel, target: t.target, to: maskStored(t) });
    else out.left.push({ channel: t.channel, to: maskStored(t) });
  }
  for (const h of await new TenantDb(sql, tenantId).select<{ id: string }>("chat_hooks")) out.left.push({ channel: h.id, to: "the company's chat hook" });
  return out;
}

/** The company's alert settings for its owners: targets masked, which channels this cloud can send on, the latest deliveries. */
export async function alertSettings(sql: Sql, tenantId: string, providers: AlertProviders | undefined, now: Date = new Date()): Promise<Record<string, unknown>> {
  const db = new TenantDb(sql, tenantId);
  const targets = await targetsOf(sql, tenantId, now);
  const hook = await db.one<{ disabled_at: string | null }>("webhooks", { id: "main" });
  const deliveries = await db.select<Record<string, unknown>>("alert_deliveries", {}, { order: ["updated_at", "id"], desc: true, limit: 20 });
  return {
    rule: "An alert only tells: the amount, the payee, why it waits and a link to Purser Cloud. Nothing in it approves; only the CFO's passkey (Face ID) in Purser Cloud does.",
    channels: { whatsapp: Boolean(providers?.twilio), email: Boolean(providers?.email), slack: true, teams: true, ntfy: true, webhook: Boolean(hook && !hook.disabled_at) },
    targets: targets.map((t) => ({ id: t.id, channel: t.channel, target: maskStored(t), created_at: t.created_at, created_by: t.created_by, pending: t.active_from !== null, active_from: t.active_from })),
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

const statusOf = async (p: Promise<Response>): Promise<{ status: number; body: unknown }> => {
  try {
    const r = await p;
    let body: unknown = null;
    try { body = await r.json(); } catch { body = null; }
    return { status: r.status, body };
  } catch { return { status: 0, body: null }; }
};
const retryableStatus = (s: number) => s === 0 || s === 429 || s >= 500;
const timeout = (): { signal?: AbortSignal } => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? { signal: AbortSignal.timeout(8000) } : {});

/** WhatsApp through Twilio's Messages API (POST /2010-04-01/Accounts/{sid}/Messages.json, form encoded, basic auth). */
export function twilioWhatsApp(cfg: NonNullable<AlertProviders["twilio"]>, out: Outbound): Notifier {
  return { channel: "whatsapp", send: (target, alert) => twilioSend(cfg, out, target, alertText(alert)) };
}

/** One WhatsApp message through Twilio's Messages API; its body is Purser's own words (an alert, or a confirmation). */
async function twilioSend(cfg: NonNullable<AlertProviders["twilio"]>, out: Outbound, target: string, body: string): Promise<SendResult> {
  const form = new URLSearchParams({ From: cfg.whatsappFrom.startsWith("whatsapp:") ? cfg.whatsappFrom : `whatsapp:${cfg.whatsappFrom}`, To: `whatsapp:${target}`, Body: dlpText("message", body) });
  const r = await statusOf(out(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`, {
    method: "POST", redirect: "manual", ...timeout(),
    headers: { authorization: `Basic ${btoa(`${cfg.accountSid}:${cfg.authToken}`)}`, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  }));
  const sid = (r.body as { sid?: unknown } | null)?.sid;
  const ok = r.status === 201 || r.status === 200;
  return { ok, status: r.status, retryable: !ok && retryableStatus(r.status), ...(ok && typeof sid === "string" && /^[A-Z]{2}[0-9a-f]{32}$/.test(sid) ? { providerRef: sid } : {}) };
}

/**
 * Deletes one message at Twilio (DELETE /2010-04-01/Accounts/{sid}/Messages/{message}.json). gone: this account does not
 * have it (any more). kept: Twilio will not delete this one (409 while it is still under way). away: it does not answer,
 * or not to this key, so the next message has no chance either.
 */
export async function twilioDelete(cfg: NonNullable<AlertProviders["twilio"]>, out: Outbound, sid: string): Promise<"deleted" | "gone" | "kept" | "away"> {
  if (!/^[A-Z]{2}[0-9a-f]{32}$/.test(sid)) return "kept";
  const r = await statusOf(out(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages/${sid}.json`, { method: "DELETE", redirect: "manual", ...timeout(), headers: { authorization: `Basic ${btoa(`${cfg.accountSid}:${cfg.authToken}`)}` } }));
  if (r.status === 204) return "deleted";
  if (r.status === 404) return "gone";
  return retryableStatus(r.status) || r.status === 401 || r.status === 403 ? "away" : "kept";
}

/**
 * Keeps the number of a plain notice sent by WhatsApp (sendPlain), as every alert's is kept: with it the message can be
 * deleted at Twilio once the company leaves (./copiesElsewhere.ts). Never fails what sent it.
 */
export async function keepNumber(sql: Sql, tenantId: string, channel: TargetChannel, target: string, r: SendResult | null, now: Date): Promise<void> {
  if (channel !== "whatsapp" || !r?.ok || !r.providerRef) return;
  const at = now.toISOString(), id = `ad_${randomToken(16).replace(/[^A-Za-z0-9]/g, "x")}`;
  try {
    await new TenantDb(sql, tenantId).apply([{ sql: "INSERT INTO alert_deliveries (tenant_id, id, event_key, invoice_id, channel, target_id, target_mask, status, attempts, http_status, provider_ref, created_at, updated_at) VALUES (?, ?, ?, '', ?, '', ?, 'sent', 1, ?, ?, ?, ?)",
      params: [tenantId, id, `notice|${id}`, channel, maskTarget(channel, target), r.status || null, r.providerRef, at, at] }]);
  } catch (e) { logEvent("warn", "alert.number_not_kept", { tenant: tenantId, error: e instanceof Error ? e.message : String(e) }, now); }
}

/**
 * An e-mail provider: one message, with an idempotency key it is sent once under (a retry is not a second e-mail). ok: the
 * service took it; whether it arrived, or bounced, is not known here.
 */
export interface EmailProvider {
  /** "resend", or "cloudflare" (./mailOut.ts). */
  readonly name: string;
  /** `html`: the same words set as a page (./keepsMail.ts); the text part always goes with it. */
  send(m: { to: string; subject: string; text: string; html?: string; idempotencyKey: string;
    /** The company it is about: its mails of a day are counted (./mailOut.ts). */
    tenant: string;
    /** One of the alerts to a target the company filled in, not a notice about who may do what: counted apart. */
    alert?: true;
    /** A notice of what starts by itself unless somebody stops it: counted apart too, so no flood of others silences it. */
    waits?: true;
    /** What a notice is about, its kind: one kind never uses up the others' (./mailOut.ts MAILS_OF_ONE_KIND). */
    about?: string;
    /** Where an answer goes, for a mail that asks for one; without it the mail promises none. */
    replyTo?: string }): Promise<SendResult>;
}

/** Resend's API (POST https://api.resend.com/emails, bearer key, Idempotency-Key header). */
export function resendEmail(cfg: { apiKey: string; from: string }, out: Outbound): EmailProvider {
  return {
    name: "resend",
    async send(m) {
      const r = await statusOf(out("https://api.resend.com/emails", {
        method: "POST", redirect: "manual", ...timeout(),
        headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json", "idempotency-key": m.idempotencyKey },
        body: JSON.stringify({ from: cfg.from, to: [m.to], ...(m.replyTo ? { reply_to: m.replyTo } : {}), ...dlpJson("message", { subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}) }) }),
      }));
      const id = (r.body as { id?: unknown } | null)?.id;
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, retryable: !ok && retryableStatus(r.status), ...(ok && typeof id === "string" ? { providerRef: id.slice(0, 80) } : {}) };
    },
  };
}

/** The mail "a payment waits for you" (./keepsMail.ts), in the company's language: no amount, supplier or account before it is opened. */
export function emailNotifier(p: EmailProvider, tenant: string, about: () => Promise<{ lang: "en" | "nl"; company?: string }> = async () => ({ lang: "en" })): Notifier {
  return { channel: "email", send: async (to, a, idempotencyKey) => { const { lang, company } = await about(); return p.send({ to, tenant, alert: true, idempotencyKey, ...keepMail({ kind: "waits", ...(company ? { company } : {}), open: a.link, test_money: a.test_money, amount: a.amount, currency: a.currency, payee: a.payee, invoice: a.invoice_id, ...(a.invoice_no ? { invoice_no: a.invoice_no } : {}), due: a.due_date, why: a.why }, lang) }); } };
}
/** The company's name and language, for its mails; English when it does not read. */
const aboutOf = async (sql: Sql, tenantId: string): Promise<{ lang: "en" | "nl"; company?: string }> => { const r = await sql.first<{ language: string; name: string }>("SELECT language, name FROM tenants WHERE id = ?", [tenantId]).catch(() => null); return r ? { lang: r.language === "nl" ? "nl" : "en", company: r.name } : { lang: "en" }; };

/** Slack's or Teams' incoming webhook, in the formats of ./connections.ts (Block Kit, an Adaptive Card). */
export function chatNotifier(to: "slack" | "teams", out: Outbound): Notifier {
  return {
    channel: to,
    async send(url, alert) {
      // A target stored before the allow rule, or written past it, is never called (./egress.ts; ASVS V12.6.1).
      if (!egressAllowed(url)) return { ok: false, status: 0, retryable: false };
      const r = await statusOf(out(url, { method: "POST", redirect: "manual", ...timeout(), headers: { "content-type": "application/json" }, body: JSON.stringify(dlpJson("message", chatMessage(alertEvent(alert), to))) }));
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, retryable: !ok && retryableStatus(r.status) };
    },
  };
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
      const headers = { "content-type": "text/plain; charset=utf-8", title: dlpText("message", alertSubject(alert)).replace(/[^\x20-\x7e]/g, "?").slice(0, 200), priority: "high", tags: "moneybag", click: alert.link };
      const r = await statusOf(out(url, { method: "POST", redirect: "manual", ...timeout(), headers, body: dlpText("message", alertText(alert)) }));
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, retryable: !ok && retryableStatus(r.status) };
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
export async function approvalAlertOf(db: TenantDb, data: Record<string, string>, origin: string, testMoney: boolean): Promise<ApprovalAlert | null> {
  const inv = await db.one<{ vendor: string; invoice_no: string | null; updated_at: string; body_json: string }>("invoices", { id: data.invoice_id ?? "" });
  if (!inv) return null;
  const body = JSON.parse(inv.body_json) as { review_note?: unknown; review_by?: unknown; approval_reason?: unknown; in_batch?: unknown };
  // Why it waits: the runner's own reason when it sends one, else the second sentence of its review note (what the
  // checks found), else the rule itself.
  const note = typeof body.review_note === "string" ? body.review_note : "";
  const fromNote = note.includes(". ") ? note.slice(note.indexOf(". ") + 2).trim() : "";
  // EU AI Act Art. 50 (21 Dec 2026): a review note a model wrote (review_by a model's name, src/lib/aiMark.ts) reaches
  // the CFO's phone or inbox as AI text, so the sentence taken from it says so before it is read: AI_REVIEW_PREFIX.
  const noteWhy = fromNote && reviewIsAi(body.review_by) ? `${AI_REVIEW_PREFIX}${fromNote}` : fromNote;
  const why = typeof body.approval_reason === "string" && body.approval_reason.trim() ? body.approval_reason.trim() : noteWhy || "Purser holds this payment until the CFO approves it with Face ID.";
  // In a batch: the batch is what is signed. The link stays the invoice's, whose page leads there: the approval page itself
  // needs a tab that is signed in, which a link from an e-mail does not open.
  const batch = typeof body.in_batch === "string" ? ` It is in batch ${body.in_batch}, which is signed as one.` : "";
  return {
    key: `approval.needed|${data.invoice_id}|${data.proposal_id ?? ""}|${inv.updated_at}`,
    invoice_id: data.invoice_id!, ...(inv.invoice_no ? { invoice_no: inv.invoice_no } : {}), proposal_id: data.proposal_id ?? null, amount: data.amount ?? "", currency: data.currency ?? "", payee: inv.vendor || "the supplier",
    why: `${why}${batch}`, due_date: data.due_date ?? "", link: `${origin}/#/invoices/${encodeURIComponent(data.invoice_id!)}`, test_money: testMoney,
  };
}

export interface DispatchEnv { sql: Sql; tenantId: string; now: Date; out: Outbound | undefined; providers: AlertProviders | undefined; retryDelayMs: number; origin: string }

/**
 * An approval.needed event to every channel the company chose, and to its signed webhook (unchanged). One delivery per
 * target: idempotent, retried, capped per company per hour, recorded with its status. Never throws for a channel's
 * failure: a failed alert is recorded, and the payment simply keeps waiting for the CFO.
 */
export async function dispatchApprovalAlert(env: DispatchEnv, data: Record<string, string>): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const testMoney = env.providers?.testMoney ?? true;
  const alert = await approvalAlertOf(db, data, env.origin, testMoney);
  const out: Delivery[] = [];
  const targets: { id: string; channel: AlertChannel; target: string | null }[] = [...(await liveTargetsOf(env.sql, env.tenantId, env.now))];
  const hook = await db.one<{ disabled_at: string | null }>("webhooks", { id: "main" });
  if (hook && !hook.disabled_at) targets.push({ id: "webhook", channel: "webhook", target: "" });
  if (!alert) {
    // The invoice is not in the cloud (it should be: the push that raised the event wrote it): only the webhook hears it.
    if (hook && !hook.disabled_at) out.push({ channel: "webhook", target: maskTarget("webhook", ""), status: (await notify(env.sql, env.tenantId, "approval.needed", data, env.now, env.out, env.retryDelayMs)) ? "sent" : "failed", attempts: 1 });
    return out;
  }
  for (const t of targets) {
    const n = notifierFor(t.channel, env, data);
    out.push(await deliverOne(env, db, { key: alert.key, invoice_id: alert.invoice_id, event: "approval.needed" }, t, n ? (to, key) => n.send(to, alert, key) : null, { bucket: `alerts:${env.tenantId}`, max: ALERTS_PER_HOUR }));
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
 * (idempotent), capped in a bucket of its own (CONFIRMATIONS_PER_HOUR) and recorded like an approval alert. What the
 * deliveries add up to is the caller's (cloud/src/app.ts confirmApproval, 30 Nov): none delivered holds a payment in its
 * cancel window, and any failed or capped one is an alarm.
 */
export async function dispatchConfirmation(env: DispatchEnv, c: ConfirmationMessage): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const message = { subject: c.subject.slice(0, 300), text: c.text.slice(0, 3000) };
  // Opened from their sealed form (./sealedFields.ts); one that does not open is recorded as failed, never sent to.
  const targets = await liveTargetsOf(env.sql, env.tenantId, env.now);
  const ev = { key: `approval.confirmed|${c.proposal_id}|${c.terms_sha256}|${c.approved_at}`, invoice_id: c.proposal_id, event: "approval.confirmed" };
  const out: Delivery[] = [];
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, message), { bucket: `confirm:${env.tenantId}`, max: CONFIRMATIONS_PER_HOUR }));
  return out;
}

/** The guard's words with no link, line by line (its text has lines; ./guard.ts writes them, but a name in them may be anyone's). */
export function guardWords(a: { subject: string; text: string }): { subject: string; text: string } {
  const line = (s: string) => noLinks(flattened(s, /(?!)/g));
  return { subject: line(a.subject).slice(0, 300), text: a.text.split("\n").map(line).join("\n").slice(0, 3000) };
}

/**
 * Sentinel Guard's alert (cloud/src/guard.ts): a plain message (no button, no action, no link) to each of the company's
 * live alert targets, delivered like a confirmation: idempotent per key and target, capped per hour, each delivery a
 * security event (alert.delivery, event guard.alert). It tells; undoing anything the guard did is a person's, with the passkey.
 */
export async function dispatchGuardAlert(env: DispatchEnv, a: { key: string; finding: string; subject: string; text: string; /** E-mail addresses, in lower case, that get nothing: people who left the company. */ not?: ReadonlySet<string>; /** Capped in a bucket of its own: a flood of others never silences it. */ critical?: boolean }): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const message = guardWords(a);
  const targets = (await liveTargetsOf(env.sql, env.tenantId, env.now)).filter((t) => !(t.channel === "email" && t.target !== null && a.not?.has(t.target.trim().toLowerCase())));
  const ev = { key: `guard.alert|${a.key}`, invoice_id: a.finding.slice(0, 120), event: "guard.alert" };
  const out: Delivery[] = [];
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, message), { bucket: `guard${a.critical ? "-critical" : ""}:${env.tenantId}`, max: ALERTS_PER_HOUR }));
  return out;
}

/**
 * What the payment day tells (cloud/src/payday.ts): Purser's own words with counts, totals and one link to Purser, to each of
 * the company's live alert targets. Plain, like the guard's: no button and no action. Capped in a bucket of its own, so it
 * never takes the place of an approval alert.
 */
export async function dispatchTold(env: DispatchEnv, m: { key: string; /** The one invoice it is about, else empty. */ invoice: string; subject: string; text: string }): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId), ev = { key: `payday|${m.key}`, invoice_id: m.invoice.slice(0, 120), event: "payday.told" }, out: Delivery[] = [];
  for (const t of await liveTargetsOf(env.sql, env.tenantId, env.now)) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, m), { bucket: `told:${env.tenantId}`, max: TOLD_PER_HOUR }));
  return out;
}
/** Three messages in one hour to ten targets. */
export const TOLD_PER_HOUR = 30;

/**
 * An agent's spend over its passport waits for the CFO (cloud/src/agentPassRoutes.ts): a message to each of the company's
 * live alert targets, delivered like a confirmation (idempotent per ask and target, capped per hour, recorded). The
 * payee is the agent's text, so it passes noLinks and the alert channel's data-loss rule (plain); the one link is
 * Purser's own console page for the ask. It approves nothing: only the CFO's passkey there can.
 */
export async function dispatchAgentAsk(env: DispatchEnv, a: { ask_id: string; agent: string; payee: string; amount: string; currency: string; why: string; test_money: boolean; memo?: string }): Promise<Delivery[]> {
  const db = new TenantDb(env.sql, env.tenantId);
  const link = `${env.origin}/#/passports?ask=${encodeURIComponent(a.ask_id)}`;
  const subject = `${a.test_money ? "[TEST MONEY] " : ""}An agent asks for your Face ID: ${a.currency} ${a.amount} to ${plain(a.payee)}`;
  const text = [
    `${a.test_money ? "[TEST MONEY] " : ""}Purser: an agent's payment is over its passport and waits for your Face ID.`,
    `${plain(a.agent, 130)} asks to pay ${a.currency} ${a.amount} to ${plain(a.payee)}.`,
    `Why: ${plain(a.why, 200)}`,
    ...(a.memo ? [`Written by the agent, not checked by Purser: ${plain(a.memo, 200)}`] : []),
    `Review it in Purser Cloud: ${link}`,
    "This message cannot approve anything. Only your passkey (Face ID), in Purser Cloud, can.",
  ].join("\n");
  const targets = await liveTargetsOf(env.sql, env.tenantId, env.now);
  const ev = { key: `agent.ask|${a.ask_id}`, invoice_id: a.ask_id.slice(0, 120), event: "agent.ask" };
  const out: Delivery[] = [];
  for (const t of targets) out.push(await deliverOne(env, db, ev, t, confirmationSender(t.channel, env, { subject: subject.slice(0, 300), text: text.slice(0, 3000) }), { bucket: `agentask:${env.tenantId}`, max: AGENT_ASKS_PER_HOUR }));
  return out;
}

/** Agent asks have a bucket of their own (money-path review, 12 Dec): a misbehaving agent never silences the approval alerts. */
export const AGENT_ASKS_PER_HOUR = 10;

/**
 * One plain message of Purser's own (no button, no action, no link) to one target, on its channel: a removed target
 * told it was removed, a chat hook told it was replaced. Null when this cloud cannot send on that channel. Never throws.
 */
export async function sendPlain(env: Pick<DispatchEnv, "out" | "providers" | "tenantId">, channel: TargetChannel, target: string, m: { subject: string; text: string }, key: string): Promise<SendResult | null> {
  const send = confirmationSender(channel, env, m, false);
  if (!send) return null;
  try { return await send(target, key); } catch { return { ok: false, status: 0, retryable: false }; }
}

function confirmationSender(channel: TargetChannel, env: Pick<DispatchEnv, "out" | "providers" | "tenantId">, m: { subject: string; text: string }, alert = true): ((target: string, key: string) => Promise<SendResult>) | null {
  const out = env.out;
  if (!out) return null;
  if (channel === "whatsapp") {
    const cfg = env.providers?.twilio;
    return cfg ? (to) => twilioSend(cfg, out, to, `${m.subject}\n${m.text}`) : null;
  }
  if (channel === "email") {
    const p = env.providers?.email;
    return p ? (to, key) => p.send({ to, subject: m.subject, text: m.text, idempotencyKey: key, tenant: env.tenantId, ...(alert ? { alert: true as const } : {}) }) : null;
  }
  if (channel === "ntfy") {
    return async (url) => {
      if (!egressAllowed(url)) return { ok: false, status: 0, retryable: false };
      const r = await statusOf(out(url, { method: "POST", redirect: "manual", ...timeout(), headers: { "content-type": "text/plain; charset=utf-8", title: dlpText("message", m.subject).replace(/[^\x20-\x7e]/g, "?").slice(0, 200) }, body: dlpText("message", m.text) }));
      const ok = r.status >= 200 && r.status < 300;
      return { ok, status: r.status, retryable: !ok && retryableStatus(r.status) };
    };
  }
  return async (url) => {
    if (!egressAllowed(url)) return { ok: false, status: 0, retryable: false };
    // Plain text only: no button, no action (the approval alert's chat formats carry a link to approve on; this has none).
    const body = channel === "slack" ? { text: `${m.subject}\n${m.text}` }
      : { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5",
        body: [{ type: "TextBlock", text: m.subject, weight: "Bolder", wrap: true }, ...m.text.split("\n").map((l) => ({ type: "TextBlock", text: l, wrap: true }))] } }] };
    const r = await statusOf(out(url, { method: "POST", redirect: "manual", ...timeout(), headers: { "content-type": "application/json" }, body: JSON.stringify(dlpJson("message", body)) }));
    const ok = r.status >= 200 && r.status < 300;
    return { ok, status: r.status, retryable: !ok && retryableStatus(r.status) };
  };
}

function notifierFor(channel: AlertChannel, env: DispatchEnv, data: Record<string, string>): Notifier | null {
  if (!env.out) return null;
  if (channel === "whatsapp") return env.providers?.twilio ? twilioWhatsApp(env.providers.twilio, env.out) : null;
  if (channel === "email") return env.providers?.email ? emailNotifier(env.providers.email, env.tenantId, () => aboutOf(env.sql, env.tenantId)) : null;
  if (channel === "slack" || channel === "teams") return chatNotifier(channel, env.out);
  if (channel === "ntfy") return ntfyNotifier(env.out);
  return webhookNotifier(env.sql, env.tenantId, data, env.now, env.out, env.retryDelayMs);
}

/** `ev`: the event's idempotency key, the record it is about (an invoice; for a confirmation, the proposal) and its name. */
async function deliverOne(env: DispatchEnv, db: TenantDb, ev: { key: string; invoice_id: string; event: string }, t: { id: string; channel: AlertChannel; target: string | null }, send: ((target: string, idempotencyKey: string) => Promise<SendResult>) | null, cap: { bucket: string; max: number }): Promise<Delivery> {
  const alert = ev;
  const masked = t.target === null ? "***" : maskTarget(t.channel, t.target);
  const id = `ad_${(await sha256Hex(`${env.tenantId}|${alert.key}|${t.id}`)).slice(0, 32)}`;
  const iso = env.now.toISOString();
  // Claimed first: the same event for the same target a second time (a replay, two dispatches at once) finds the row.
  try {
    await db.apply([db.insert("alert_deliveries", { id, event_key: alert.key, invoice_id: alert.invoice_id, channel: t.channel, target_id: t.id, target_mask: masked, status: "sending", attempts: 0, http_status: null, provider_ref: null, created_at: iso, updated_at: iso })]);
  } catch (e) {
    if (e instanceof WriteConflict) return { channel: t.channel, target: masked, status: "duplicate", attempts: 0 };
    throw e;
  }
  let status: DeliveryStatus, attempts = 0, last: SendResult = { ok: false, status: 0, retryable: false };
  // A sealed target that does not open here (another key's, or moved from another row) is never sent to.
  if (t.target === null) status = "failed";
  else if (!send) status = "no_provider";
  else if (!(await withinRate(env.sql, cap.bucket, env.now, { windowSec: 3600, max: cap.max }))) status = "capped";
  else {
    const tries = t.channel === "webhook" ? 1 : ALERT_ATTEMPTS;
    for (attempts = 1; attempts <= tries; attempts++) {
      try { last = await send(t.target, id); } catch { last = { ok: false, status: 0, retryable: true }; }
      if (last.ok || !last.retryable) break;
      if (attempts < tries && env.retryDelayMs > 0) await new Promise((r) => setTimeout(r, env.retryDelayMs * attempts));
    }
    attempts = Math.min(attempts, tries);
    status = last.ok ? "sent" : last.capped ? "capped" : "failed";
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
