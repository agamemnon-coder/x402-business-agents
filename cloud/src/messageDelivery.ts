// One way out for every message Purser posts to Slack, Teams, Google Chat, Discord or Telegram (./chatHooks.ts,
// ./alerts.ts), and one rule for trying again: at most the caller's attempts, only when the failure may pass (no answer,
// 429, 5xx), never after another 4xx, and never sooner than the product asked (Retry-After, or Discord's and Telegram's
// own retry_after in the answer). A longer wait than RETRY_AFTER_CAP_MS is not waited for: the message counts as failed.
// A redirect is never followed. The answer is read up to 64 KB and only for its status; it instructs nothing. Neither
// the address nor the answer reaches a log line or an error (a Telegram address holds the bot's token).

import { requestAddress, type MessageProduct } from "./messageAddress.js";
import type { Outbound } from "./monitor.js";

export interface SendResult {
  ok: boolean;
  /** The provider's HTTP status; 0 when nothing answered. */
  status: number;
  /** Whether another attempt may succeed (no answer, 429, 5xx). */
  retryable: boolean;
  /** How long the provider asked to wait before another attempt. */
  retryAfterMs?: number;
  /** The provider's id for the message (Twilio's message SID, the e-mail provider's id); never a secret. */
  providerRef?: string;
}

/** The longest wait a provider may ask for and still get another attempt (the Worker's time after an answer is short). */
export const RETRY_AFTER_CAP_MS = 10_000;
const MAX_ANSWER = 64 * 1024;

export const retryableStatus = (s: number): boolean => s === 0 || s === 429 || s >= 500;
export const sendTimeout = (): { signal?: AbortSignal } => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? { signal: AbortSignal.timeout(8000) } : {});

async function smallJson(r: Response): Promise<unknown> {
  if (!r.body) return null;
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_ANSWER) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  try { return JSON.parse(new TextDecoder().decode(all)); } catch { return null; }
}

const seconds = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.ceil(v * 1000) : null);

/** The wait a 429 or 503 asks for, in milliseconds: the longest of its header (seconds or a date) and its body. */
function askedWait(r: Response, body: unknown): number | null {
  if (r.status !== 429 && r.status !== 503) return null;
  const h = r.headers.get("retry-after")?.trim() ?? "";
  const header = /^\d+(\.\d+)?$/.test(h) ? seconds(Number(h)) : h && Number.isFinite(Date.parse(h)) ? Math.max(0, Date.parse(h) - Date.now()) : null;
  const b = (typeof body === "object" && body !== null ? body : {}) as { retry_after?: unknown; parameters?: { retry_after?: unknown } | null };
  const all = [header, seconds(b.retry_after), seconds(b.parameters?.retry_after)].filter((x): x is number => x !== null);
  return all.length ? Math.max(...all) : null;
}

/** One request: its status and its small JSON answer. Never throws and never says why: a failure's words can hold the address. */
export async function answerOf(p: Promise<Response>): Promise<{ status: number; body: unknown; retryAfterMs?: number }> {
  try {
    const r = await p;
    const body = await smallJson(r).catch(() => null);
    const wait = askedWait(r, body);
    return { status: r.status, body, ...(wait !== null ? { retryAfterMs: wait } : {}) };
  } catch { return { status: 0, body: null }; }
}

/** One attempt to post a message (./messageFormats.ts) to a stored address. One that does not fit its product is never called. */
export async function postMessage(out: Outbound, product: MessageProduct, stored: string, message: Record<string, unknown>): Promise<SendResult> {
  let to: ReturnType<typeof requestAddress>;
  try { to = requestAddress(product, stored); } catch { return { ok: false, status: 0, retryable: false }; }
  // In an async function of its own, so a sender that throws at once counts as no answer too.
  const r = await answerOf((async () => out(to.url, { method: "POST", redirect: "manual", ...sendTimeout(), headers: { "content-type": "application/json; charset=utf-8", "user-agent": "PurserCloud-Chat/1" }, body: JSON.stringify({ ...message, ...to.extra }) }))());
  // Telegram: "If 'ok' equals True, the request was successful" (core.telegram.org/bots/api, "Making requests").
  const ok = r.status >= 200 && r.status < 300 && (product !== "telegram" || (r.body as { ok?: unknown } | null)?.ok === true);
  return { ok, status: r.status, retryable: !ok && retryableStatus(r.status), ...(!ok && r.retryAfterMs !== undefined ? { retryAfterMs: r.retryAfterMs } : {}) };
}

/** Tries, and tries again when the failure may pass; `delayMs` 0 waits nothing between attempts (tests). Never throws. */
export async function withRetries(send: () => Promise<SendResult>, o: { attempts: number; delayMs: number }): Promise<{ last: SendResult; attempts: number }> {
  let last: SendResult = { ok: false, status: 0, retryable: true };
  for (let n = 1; ; n++) {
    try { last = await send(); } catch { last = { ok: false, status: 0, retryable: true }; }
    if (last.ok || !last.retryable || n >= o.attempts || (last.retryAfterMs ?? 0) > RETRY_AFTER_CAP_MS) return { last, attempts: n };
    if (o.delayMs > 0) await new Promise((r) => setTimeout(r, Math.max(o.delayMs * n, last.retryAfterMs ?? 0)));
  }
}
