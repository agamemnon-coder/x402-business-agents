// One call to one of Azure's AI services, over plain fetch (29 Dec 2026). The token comes from a source the host gives
// (the container's managed identity): no key anywhere. What a call may do is small on purpose: only to the address the
// settings name, never after a redirect (the token would go along), one deadline for all of it, an answer of a bounded
// size, and a second try only where the service said that it did not take the request (429, 503) or the token (401).
// A failure says what kind it is, whether anything was sent, and never repeats the service's own words.

import type { AiStop } from "../lib/aiChain.js";

/** Where a token comes from. */
export interface TokenSource {
  /** A token that is still good for a while. Throws when there is none. */
  get(): Promise<string>;
  /** The service refused it: the next get() asks for a new one. */
  forget(): void;
}

/** unavailable: down, slow, busy, no token. refused: the service declined the content. malformed: an answer that does not fit. stopped: the company reads without AI. */
export type AzureFailure = "unavailable" | "refused" | "malformed" | "stopped";
export class AzureFailed extends Error {
  /** `billable`: it was sent and may have been billed, so the action counts its worst case. */
  constructor(readonly kind: AzureFailure, why: string, readonly billable: boolean, /** What the ledger says beside it. */ readonly facts: Record<string, string | boolean> = {}) { super(why); this.name = "AzureFailed"; }
}

export interface CallOptions {
  fetcher: typeof fetch; tokens: TokenSource;
  /** When all of it ends, in ms since the epoch. */
  until: number;
  /** The company's own choice, asked before every try. */
  stop?: AiStop;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}
export interface AzureAnswer { status: number; headers: Headers; body: unknown }

const MAX_ANSWER = 8 * 1024 * 1024;
const MAX_WAIT_MS = 30_000;
/** How long the service asks to wait, held between a quarter of a second and half a minute; the deadline is looked at by who waits. */
export const retryAfter = (h: Headers, otherwise: number): number => {
  const s = Number(h.get("retry-after") ?? NaN);
  return Math.min(MAX_WAIT_MS, Math.max(250, Number.isFinite(s) ? s * 1000 : otherwise));
};

async function textOf(res: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MAX_ANSWER) throw new AzureFailed("malformed", "its answer is too long", true);
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** A token, or a failure once the deadline is there: a source that hangs holds no invoice up. */
async function tokenBy(o: CallOptions): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_ok, no) => { timer = setTimeout(() => no(new Error("late")), Math.max(0, o.until - o.now())); });
  try { return await Promise.race([o.tokens.get(), late]); } catch { throw new AzureFailed("unavailable", "no token for the service", false); } finally { clearTimeout(timer); }
}

/** The code of an error answer, only when it is a plain word ("content_filter"); never its message. */
function codeOf(body: unknown): string {
  const e = (body as { error?: { code?: unknown; innererror?: { code?: unknown } } } | null)?.error;
  return [e?.code, e?.innererror?.code].filter((c): c is string => typeof c === "string" && /^[A-Za-z0-9_.-]{1,60}$/.test(c)).join("/");
}

/** Sends it, and answers with a 2xx; anything else is an AzureFailed. */
export async function callAzure(o: CallOptions, method: "GET" | "POST" | "DELETE", url: string, json?: unknown): Promise<AzureAnswer> {
  for (let tries = 0, renewed = false; ; ) {
    if (await o.stop?.()) throw new AzureFailed("stopped", "company_off: the company reads without AI, so nothing was sent", false);
    const token = await tokenBy(o);
    const left = o.until - o.now();
    if (left <= 0) throw new AzureFailed("unavailable", "timed out", tries > 0);
    let res: Response, text: string;
    try {
      res = await o.fetcher(url, {
        method, redirect: "error", signal: AbortSignal.timeout(left),
        headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(json === undefined ? {} : { "content-type": "application/json" }) },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
      text = await textOf(res);
    } catch (e) {
      if (e instanceof AzureFailed) throw e;
      const name = e instanceof Error ? e.name : "";
      throw new AzureFailed("unavailable", name === "TimeoutError" || name === "AbortError" ? "timed out" : "the connection failed", true);
    }
    let body: unknown = null;
    if (text) try { body = JSON.parse(text); } catch { if (res.ok) throw new AzureFailed("malformed", "its answer is not JSON", true); }
    if (res.ok) return { status: res.status, headers: res.headers, body };
    if (res.status === 401 && !renewed) { renewed = true; o.tokens.forget(); continue; }
    const code = codeOf(body), said = `it answered ${res.status}${code ? ` (${code})` : ""}`;
    if (res.status === 429 || res.status === 503) {
      const wait = retryAfter(res.headers, 1_000);
      if (tries++ < 1 && o.now() + wait < o.until) { await o.sleep(wait); continue; }
      throw new AzureFailed("unavailable", said, true);
    }
    if (res.status === 401 || res.status === 403) throw new AzureFailed("unavailable", said, false);
    if (/content_filter|ResponsibleAIPolicyViolation/i.test(code)) throw new AzureFailed("refused", "the content filter declined the document", true);
    throw new AzureFailed(res.status === 408 || res.status >= 500 ? "unavailable" : "malformed", said, true);
  }
}
