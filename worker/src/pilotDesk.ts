// Pilot requests from /business (30 Nov, the owner: "a pilot request that arrives"), in their own instance of the
// relay's Durable Object ("pilot"), on its own tables: no new class, binding or migration.
//
//   POST /api/pilot-request   the form: JSON from the page's script, or a plain form post without script. Only from
//                             this site's own pages (Origin), at most RATE_MAX a window per network address and
//                             PER_EMAIL_DAY a day per e-mail address, DAY_CAP a day in all. Checked by
//                             src/business/pilotRequest.ts (zod, strict: since 10 Dec only the name and the work e-mail
//                             address); stored with those two, the time and a reference.
//                             The same form sent again within IDEM_WINDOW_MS (a double click, a resubmit) is the same
//                             request: its own key (the page's), or the same fields, return the first one's reference.
//                             A filled honeypot field (HONEYPOT_FIELD) gets the same answer, and nothing is stored.
//   GET  /api/pilot-requests  the owner's read, with the relay token (Authorization: Bearer, as the runner's sync); never
//                             public. Failed tokens count per address and are refused after FAILS_MAX in the window.
//
// The owner is told at once (10 Dec, the owner: "boom, sent to me"): each stored request, and only a stored one (not a
// repeat, a refusal or the honeypot's), sends one notice with its reference, the name and the work e-mail address to the
// owner's own channel, PILOT_NTFY_URL (an ntfy topic's https URL, with PILOT_NTFY_TOKEN when the topic needs one):
// Worker secrets the owner sets with wrangler secret put; nothing in this repository sets them. Unset, the request is
// still stored and answered "Received", and the owner reads it at GET /api/pilot-requests. The notice goes through the
// uptime monitor's delivery (src/ops/uptime.ts deliver); the log line says only the reference and whether it went, never
// the name or the e-mail address.
//
// Retention: 12 months (PILOT_RETENTION_DAYS), enforced by deletion on every request here and by the hourly job
// (worker/src/index.ts scheduled → prune). The idempotency keys and the rate window go after their ten minutes.

import { IDEMPOTENCY_KEY, isHoneypotFilled, PILOT_REPLY_WORKING_DAYS, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_RETENTION_DAYS, checkPilotRequest, newReference, pilotNoticeWords, receivedLine, type PilotRequest } from "../../src/business/pilotRequest.js";
import { alertingFrom, deliver, type Alerting, type Channel, type ChannelKind, type Delivery, type Notice } from "../../src/ops/uptime.js";
import type { FetchLike } from "../../src/ops/syntheticChecks.js";
import { COMMON_HEADERS, PAGE_HEADERS, isJsonType, rateKey, sameSecret, type Sql } from "./core.js";

/** The owner's channel for pilot requests: Worker secrets by these names (never a value in code or config). */
export const PILOT_CHANNEL_ENV: Partial<Record<ChannelKind, { url: string; token: string | null }>> = { ntfy: { url: "PILOT_NTFY_URL", token: "PILOT_NTFY_TOKEN" } };
/** How long the desk waits for the owner's channel before it answers the visitor all the same. */
export const NOTIFY_TIMEOUT_MS = 4_000;
/** Sends one notice to the owner; what each channel answered. */
export type PilotNotifier = (n: Notice) => Promise<Delivery[]>;
/** The owner's channel as the environment sets it (names only in its problems, never a value). */
/** The owner's ops topic, used when no pilot topic is set (10 Dec, the owner: "the same ntfy topic"). */
export const PILOT_FALLBACK_ENV: Partial<Record<ChannelKind, { url: string; token: string | null }>> = { ntfy: { url: "UPTIME_NTFY_URL", token: "UPTIME_NTFY_TOKEN" } };
export const pilotAlerting = (env: Record<string, unknown>): Alerting =>
  typeof env.PILOT_NTFY_URL === "string" && env.PILOT_NTFY_URL !== "" ? alertingFrom(env, PILOT_CHANNEL_ENV) : alertingFrom(env, PILOT_FALLBACK_ENV);
/**
 * The owner's messengers (14 Dec 2026, the owner: "connect to WhatsApp"), each from its own Worker secrets:
 *   Telegram (the Bot API): PILOT_TELEGRAM_BOT_TOKEN (from @BotFather) and PILOT_TELEGRAM_CHAT_ID (the owner's chat).
 *   WhatsApp (CallMeBot, to the owner's own number only): PILOT_WHATSAPP_PHONE (+ and digits) and PILOT_WHATSAPP_APIKEY.
 * A pair is used only when both halves are set and well formed; otherwise its problem is named (never a value).
 */
export const PILOT_MESSENGER_ENV = { telegram: ["PILOT_TELEGRAM_BOT_TOKEN", "PILOT_TELEGRAM_CHAT_ID"], whatsapp: ["PILOT_WHATSAPP_PHONE", "PILOT_WHATSAPP_APIKEY"] } as const;
export function pilotMessengers(env: Record<string, unknown>): { list: Channel[]; problems: string[] } {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const list: Channel[] = [], problems: string[] = [];
  const [tk, tc] = PILOT_MESSENGER_ENV.telegram, bot = v(tk), chat = v(tc);
  if (bot || chat) {
    if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(bot)) problems.push(`${tk} is not a bot token`);
    else if (!/^-?\d{3,20}$/.test(chat)) problems.push(`${tc} is not a chat id`);
    else list.push({ kind: "telegram", url: `https://api.telegram.org/bot${bot}/sendMessage`, token: chat });
  }
  const [wp, wk] = PILOT_MESSENGER_ENV.whatsapp, phone = v(wp).replace(/[\s-]/g, ""), key = v(wk);
  if (phone || key) {
    if (!/^\+?\d{8,15}$/.test(phone)) problems.push(`${wp} is not a phone number`);
    else if (!/^[A-Za-z0-9]{4,64}$/.test(key)) problems.push(`${wk} is not an API key`);
    else list.push({ kind: "whatsapp", url: `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}`, token: key });
  }
  return { list, problems };
}
/** The notifier for the environment, or null when no channel is set (the request is then stored, and nobody is told). */
export function pilotNotifier(env: Record<string, unknown>, fetchFn: FetchLike, timeoutMs = NOTIFY_TIMEOUT_MS): PilotNotifier | null {
  const list = [...pilotAlerting(env).list, ...pilotMessengers(env).list];
  return list.length ? (n) => deliver(n, list, fetchFn, timeoutMs) : null;
}

export const RATE_WINDOW_MS = 10 * 60 * 1000;
/** Requests a network address may send in the window (a refused one counts too). */
export const RATE_MAX = 5;
/** Requests one e-mail address may store in a day. */
export const PER_EMAIL_DAY = 3;
/** Requests stored in a day, in all: storage stays bounded whatever comes. */
export const DAY_CAP = 200;
export const IDEM_WINDOW_MS = 10 * 60 * 1000;
export const FAILS_MAX = 20;
/** The shortest inbox key that opens the inbox (PILOT_INBOX_KEY). */
export const INBOX_KEY_MIN = 32;
const MAX_BODY_BYTES = 16_384;
const DAY_MS = 86_400_000;

export const isPilotPath = (path: string): boolean => path === PILOT_REQUEST_PATH || path === PILOT_REQUESTS_ADMIN_PATH;

/** A stored request as the owner reads it; `company` and `message` only on a request stored before 10 December. */
export interface PilotRow { reference: string; name: string; email: string; company?: string; message?: string; received_at: string }
export interface PilotOptions {
  adminToken: string;
  /**
   * The owner's inbox key (14 Dec 2026, the owner: "our own platform to receive these requests on the website"): the
   * Worker secret PILOT_INBOX_KEY, read by /inbox. It reads the requests only, as the relay token does here; at least
   * INBOX_KEY_MIN characters, else it opens nothing.
   */
  inboxKey?: string;
  now?: () => Date;
  reference?: () => string;
  /** The owner's channel (pilotNotifier); null or missing: nobody is told, the request is stored all the same. */
  notify?: PilotNotifier | null;
  /** Where the desk's one log line per stored request goes (the reference and whether the owner was told; no personal data). */
  log?: (line: Record<string, unknown>) => void;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The answer to a form posted without script: a plain page, nothing loaded, nothing run. */
function htmlAnswer(status: number, title: string, lines: string[]): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)} · Purser</title></head><body><main id="main"><h1>${escHtml(title)}</h1>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}<p><a href="/business#pilot">Back to the pilot</a></p></main></body></html>`;
  return new Response(body, { status, headers: { ...PAGE_HEADERS, "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class PilotDesk {
  private readonly now: () => Date;
  private readonly reference: () => string;

  constructor(private readonly sql: Sql, private readonly o: PilotOptions) {
    this.now = o.now ?? (() => new Date());
    this.reference = o.reference ?? (() => newReference());
    // The table keeps its columns of 30 Nov, so a Durable Object that already holds it needs no migration: since 10 Dec a
    // request stores the empty string in company and message (nothing of the visitor), and older rows keep theirs until
    // their 12 months are up.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_requests (ref TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS pilot_requests_at ON pilot_requests (at)");
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_idem (idem_key TEXT PRIMARY KEY, ref TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL)");
  }

  /** Deletes what is past its time: requests after 12 months, keys and the rate window after ten minutes. */
  prune(): { requests: number } {
    const t = this.now().getTime();
    const old = this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE at < ?", t - PILOT_RETENTION_DAYS * DAY_MS).toArray()[0] as { n: number };
    this.sql.exec("DELETE FROM pilot_requests WHERE at < ?", t - PILOT_RETENTION_DAYS * DAY_MS);
    this.sql.exec("DELETE FROM pilot_idem WHERE at <= ?", t - IDEM_WINDOW_MS);
    this.sql.exec("DELETE FROM hits WHERE at <= ?", t - RATE_WINDOW_MS);
    return { requests: old.n };
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    this.prune();
    if (url.pathname === PILOT_REQUESTS_ADMIN_PATH) return req.method === "GET" || req.method === "HEAD" ? this.list(req) : json(405, { error: "method not allowed: GET" });
    if (url.pathname !== PILOT_REQUEST_PATH) return json(404, { error: "not found" });
    if (req.method !== "POST") return json(405, { error: "method not allowed: POST" });
    return this.submit(req, url);
  }

  private addr(req: Request): string {
    return rateKey(req.headers.get("cf-connecting-ip") ?? "unknown");
  }
  private count(key: string): number {
    return (this.sql.exec("SELECT COUNT(*) AS n FROM hits WHERE ip = ?", key).toArray()[0] as { n: number }).n;
  }

  private async submit(req: Request, url: URL): Promise<Response> {
    const type = req.headers.get("content-type");
    const form = /^application\/x-www-form-urlencoded\s*(?:;|$)/i.test((type ?? "").trim());
    const refuse = (status: number, error: string, extra: Record<string, unknown> = {}) =>
      form ? htmlAnswer(status, "Not sent", [error, "You can also e-mail us: the address is on the pilot page."]) : json(status, { error, ...extra });
    // Only this site's own pages may send it: a browser always says where a POST comes from.
    if (req.headers.get("origin") !== url.origin) return refuse(403, "requests must come from this site's own pages");
    if (!form && !isJsonType(type)) return json(415, { error: "send the request as JSON (application/json) or as a form" });
    if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return refuse(413, "the request is too large");
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return refuse(413, "the request is too large");
    let body: Record<string, unknown>;
    if (form) body = Object.fromEntries(new URLSearchParams(raw));
    else {
      try { const v = JSON.parse(raw) as unknown; body = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return json(400, { error: "the body is not JSON" }); }
    }
    // The honeypot filled (a bot): the answer a stored request gets, with a reference of its own; nothing stored, nothing
    // counted against any address or e-mail address, so a bot learns nothing and a person loses nothing.
    if (isHoneypotFilled(body)) return this.received(this.reference(), 201, form);
    const checked = checkPilotRequest(body);
    const at = this.now().getTime();
    // The same request again within the window: its own key, or the same two fields, give the first one's answer.
    const given = typeof body.idempotency_key === "string" && IDEMPOTENCY_KEY.test(body.idempotency_key) ? `k:${body.idempotency_key}` : null;
    const same = checked.ok ? `h:${await sha256Hex(JSON.stringify([checked.value.email, checked.value.name]))}` : null;
    for (const key of [given, same]) {
      if (!key) continue;
      const hit = this.sql.exec("SELECT ref FROM pilot_idem WHERE idem_key = ? AND at > ?", key, at - IDEM_WINDOW_MS).toArray()[0] as { ref: string } | undefined;
      if (hit && this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", hit.ref).toArray().length) return this.received(hit.ref, 200, form);
    }
    // Per network address: every new attempt counts, a refused one too.
    const ip = `pilot:${this.addr(req)}`;
    if (this.count(ip) >= RATE_MAX) return refuse(429, "too many requests from this address; wait ten minutes");
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, at);
    if (!checked.ok) return refuse(400, `please check: ${Object.entries(checked.errors).map(([f, e]) => `${f} (${e})`).join(", ")}`, { fields: checked.errors });
    const v = checked.value;
    const today = (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE at > ?", at - DAY_MS).toArray()[0] as { n: number }).n;
    if (today >= DAY_CAP) return refuse(503, "the day's pilot requests are full; please e-mail us instead");
    const mine = (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE email = ? AND at > ?", v.email, at - DAY_MS).toArray()[0] as { n: number }).n;
    if (mine >= PER_EMAIL_DAY) return refuse(429, "this e-mail address has sent its requests for today; we will answer those");
    let ref = this.reference();
    for (let i = 0; i < 5 && this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", ref).toArray().length; i++) ref = this.reference();
    this.store(ref, v, at);
    for (const key of [given, same]) if (key) this.sql.exec("INSERT OR REPLACE INTO pilot_idem (idem_key, ref, at) VALUES (?, ?, ?)", key, ref, at);
    // Stored: tell the owner now (once per stored request; a repeat above returned before this). Whatever the channel
    // answers, the visitor's answer is the same "Received".
    await this.tellOwner(ref, v, at);
    return this.received(ref, 201, form);
  }

  private store(ref: string, v: PilotRequest, at: number): void {
    this.sql.exec("INSERT INTO pilot_requests (ref, name, company, email, message, at) VALUES (?, ?, '', ?, '', ?)", ref, v.name, v.email, at);
  }

  /** One notice to the owner's channel, if one is set; one log line with the reference and the outcome, never the person. */
  private async tellOwner(ref: string, v: PilotRequest, at: number): Promise<void> {
    const log = this.o.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
    const base = { event: "pilot_request_stored", reference: ref };
    if (!this.o.notify) { log({ level: "info", ...base, notified: false, reason: "no channel set (PILOT_NTFY_URL, PILOT_TELEGRAM_*, PILOT_WHATSAPP_*)" }); return; }
    const iso = new Date(at).toISOString();
    const words = pilotNoticeWords(ref, v, iso);
    try {
      const sent = await this.o.notify({ id: `pilot:${ref}`, key: "pilot", kind: "info", at: iso, ...words });
      const ok = sent.some((d) => d.ok);
      log({ level: ok ? "info" : "warn", ...base, notified: ok, deliveries: sent.map((d) => ({ channel: d.channel, status: d.status, error: d.error })) });
    } catch (e) {
      log({ level: "warn", ...base, notified: false, error: (e as Error)?.name ?? "Error" });
    }
  }

  private received(reference: string, status: number, form: boolean): Response {
    const message = receivedLine(reference);
    return form ? htmlAnswer(status, "Received", [message]) : json(status, { received: true, reference, reply_within_working_days: PILOT_REPLY_WORKING_DAYS, message });
  }

  private async list(req: Request): Promise<Response> {
    const fail = `fail:${this.addr(req)}`;
    if (this.count(fail) >= FAILS_MAX) return json(429, { error: "too many failed attempts from this address; wait ten minutes" });
    const auth = req.headers.get("authorization") ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const inbox = this.o.inboxKey && this.o.inboxKey.length >= INBOX_KEY_MIN ? this.o.inboxKey : null;
    if (!given || !((await sameSecret(given, this.o.adminToken)) || (inbox !== null && (await sameSecret(given, inbox))))) {
      this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", fail, this.now().getTime());
      return json(401, { error: "the key is missing or wrong" });
    }
    const rows = (this.sql.exec("SELECT ref, name, company, email, message, at FROM pilot_requests ORDER BY at DESC").toArray() as { ref: string; name: string; company: string; email: string; message: string; at: number }[])
      .map((r): PilotRow => ({ reference: r.ref, name: r.name, email: r.email, ...(r.company ? { company: r.company } : {}), ...(r.message ? { message: r.message } : {}), received_at: new Date(r.at).toISOString() }));
    return json(200, { requests: rows, kept_days: PILOT_RETENTION_DAYS });
  }
}
