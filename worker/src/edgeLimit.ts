// Rate limits in the site Worker itself (surface review, 21 Dec 2026): defence in depth behind the purseragent.com zone's
// one rate rule (POST /api/pilot-request, 10 per 10 s per address), which does not run on the workers.dev address and
// covers one path. Six buckets, each a token bucket per network address, checked before the request reaches anything:
//
//   pilot     the pilot form's request, its counter and the bot check's challenge   (before the "pilot" Durable Object)
//   signin    the sign-in: /api/pilot-signin and each provider's start and callback (before any cookie or provider call)
//   x402      /x402/proof and /api, the x402 desk                                    (before its nonce table)
//   markdown  a public page as Markdown, at <page>.md or by Accept                  (before the page is read)
//   try       /api/try, a typed task on Try Purser                                   (before its Durable Object)
//   webhook   /hooks/airwallex; the bank sends a refused event again, and its question about a card charge, which
//             it declines itself when it is not answered                              (before the relay's Durable Object)
//
// Two counters, the stricter wins: Cloudflare's rate limiting binding for each bucket (wrangler.jsonc "ratelimits",
// EDGE_LIMIT_*; counted per Cloudflare location, across isolates) when the deployment has it, and a token bucket in the
// isolate's memory always (so a test, a local run or a deployment without the binding is limited too). A binding that
// errors does not take the site down: the isolate's bucket still holds.
//
// No raw network address is kept or handed on (GDPR art. 5(1)(c), data minimisation): the key of every counter is
// HMAC-SHA256 under a key that rotates each UTC day, derived from the relay's own secret (RELAY_TOKEN; no new secret):
// day key = HMAC(HMAC(RELAY_TOKEN, "purser/edge-limit/v1"), "day:" + YYYY-MM-DD), address key = HMAC(day key, address),
// its first 128 bits in hex. Yesterday's keys cannot be linked to today's, nor reversed to an address, without
// RELAY_TOKEN. An IPv6 address counts by its /64 (core.ts rateKey), so rotating the low bits does not get round it. The
// "pilot" instance's own ten-minute window (pilotDesk.ts hits) receives the same key in place of the address.

import { isIndexable, onlyTracking } from "../../src/lib/siteIndex.js";
import { prefersMarkdown } from "../../src/lib/acceptMarkdown.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_REQUEST_PATH } from "../../src/business/pilotRequest.js";
import { COMMON_HEADERS, rateKey } from "./core.js";
import { CARD_ASK_PATH } from "./cardAsk.js";
import { isSigninPath } from "./pilotSignin.js";
import { isX402Path } from "./x402.js";

export type EdgeBucket = "pilot" | "signin" | "x402" | "markdown" | "try" | "webhook";

/** Cloudflare's Workers rate limiting binding (wrangler "ratelimits"): `success` false once the key is over its limit. */
export interface RateLimitBinding { limit(o: { key: string }): Promise<{ success: boolean }> }

/**
 * Each bucket's size and refill per minute, per address. A person never comes near them: a load of /business sends the
 * challenge, the counter and the sign-in check once each; a request is one POST. An agent reading Markdown or calling
 * x402 at a person's pace neither. The wrangler bindings hold the same numbers per 60 s (test/edge-rate-limit.test.ts).
 */
export const EDGE_LIMITS: Readonly<Record<EdgeBucket, { capacity: number; perMinute: number; binding: string }>> = {
  pilot: { capacity: 20, perMinute: 20, binding: "EDGE_LIMIT_PILOT" },
  signin: { capacity: 30, perMinute: 30, binding: "EDGE_LIMIT_SIGNIN" },
  x402: { capacity: 60, perMinute: 60, binding: "EDGE_LIMIT_X402" },
  markdown: { capacity: 120, perMinute: 120, binding: "EDGE_LIMIT_MARKDOWN" },
  try: { capacity: 30, perMinute: 30, binding: "EDGE_LIMIT_TRY" },
  // Airwallex sends from few addresses: room for a day's burst, and what is refused comes again.
  webhook: { capacity: 600, perMinute: 600, binding: "EDGE_LIMIT_WEBHOOK" },
};

/** The most addresses the isolate's buckets hold at once; the oldest goes first past it (memory stays bounded). */
export const MAX_TRACKED = 10_000;

const PILOT_PATHS: ReadonlySet<string> = new Set([PILOT_REQUEST_PATH, PILOT_FUNNEL_PATH, PILOT_CHALLENGE_PATH]);

/** Which bucket a request counts against, or null: only the routes above are limited here. */
export function bucketOf(req: Request): EdgeBucket | null {
  const url = new URL(req.url);
  const path = url.pathname;
  if (PILOT_PATHS.has(path)) return "pilot";
  if (isSigninPath(path)) return "signin";
  if (isX402Path(path)) return "x402";
  if (path === "/api/try") return "try";
  if (path === "/hooks/airwallex" || path === CARD_ASK_PATH) return "webhook";
  if ((req.method === "GET" || req.method === "HEAD") && (path.endsWith(".md") || (onlyTracking(url.search) && isIndexable(path) && prefersMarkdown(req.headers.get("accept"))))) return "markdown";
  return null;
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const hmacKey = (raw: BufferSource) => crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

/** The day keys, by secret and UTC day; at most two days are kept (today's, and yesterday's for a moment after midnight).
 *  The keys once made, never a promise of one: it would belong to the visitor who asked first (cloud/src/oncePerDb.ts). */
const dayKeys = new Map<string, CryptoKey>();
async function dayKey(secret: string, day: string): Promise<CryptoKey> {
  const id = `${day}\u0000${secret}`;
  const had = dayKeys.get(id);
  if (had) return had;
  const base = await crypto.subtle.sign("HMAC", await hmacKey(enc.encode(secret)), enc.encode("purser/edge-limit/v1"));
  const k = await hmacKey(await crypto.subtle.sign("HMAC", await hmacKey(base), enc.encode(`day:${day}`)));
  dayKeys.set(id, k);
  while (dayKeys.size > 2) dayKeys.delete(dayKeys.keys().next().value!);
  return k;
}

/** The counters' key for an address: 32 hex characters, rotating each UTC day; never the address. */
export async function addressKey(ip: string | null, secret: string, nowMs: number): Promise<string> {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  return hex(await crypto.subtle.sign("HMAC", await dayKey(secret, day), enc.encode(rateKey(ip ?? "unknown")))).slice(0, 32);
}

/** An IPv6 address's /48 (one network's 65,536 /64s), as "2001:db8:7::/48"; null for anything else. */
export function prefix48(ip: string): string | null {
  const m = /^([0-9a-f]{1,4}:[0-9a-f]{1,4}:[0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/.exec(rateKey(ip));
  return m ? `${m[1]}::/48` : null;
}
/** The same key for an IPv6 address's /48, or null for one that has none; it is not the key of any address. */
export async function networkKey(ip: string | null, secret: string, nowMs: number): Promise<string | null> {
  const net = prefix48(ip ?? ""), day = new Date(nowMs).toISOString().slice(0, 10);
  return net ? hex(await crypto.subtle.sign("HMAC", await dayKey(secret, day), enc.encode(net))).slice(0, 32) : null;
}

/** The isolate's token buckets: bucket and address key to the tokens left and when they were counted. */
const buckets = new Map<string, { tokens: number; at: number }>();

/** One request against the isolate's bucket: true while under the limit. */
export function takeToken(bucket: EdgeBucket, key: string, nowMs: number): boolean {
  const { capacity, perMinute } = EDGE_LIMITS[bucket];
  const id = `${bucket}:${key}`;
  const was = buckets.get(id);
  const tokens = was ? Math.min(capacity, was.tokens + ((nowMs - was.at) / 60_000) * perMinute) : capacity;
  buckets.delete(id);
  buckets.set(id, { tokens: tokens >= 1 ? tokens - 1 : tokens, at: nowMs });
  while (buckets.size > MAX_TRACKED) buckets.delete(buckets.keys().next().value!);
  return tokens >= 1;
}

/** For tests: empty the isolate's buckets. */
export function resetEdgeLimits(): void {
  buckets.clear();
}
/** For tests: how many address keys the isolate holds, and whether any of them holds this text. */
export function trackedKeys(): string[] {
  return [...buckets.keys()];
}

export interface EdgeLimitDeps {
  /** The relay's secret (RELAY_TOKEN), from which the address keys are derived. */
  secret: string;
  /** The deployment's bindings (EDGE_LIMIT_*), when it has them. */
  env: Record<string, unknown>;
  now?: number;
  /** One line per refusal: the bucket only, never an address or its key. */
  log?: (line: Record<string, unknown>) => void;
}

/** 429 with the Worker's baseline, a minute's Retry-After, and nothing about the address. */
export function tooManyResponse(bucket: EdgeBucket): Response {
  return new Response(JSON.stringify({ error: "too many requests from this network address; try again in a minute" }), {
    status: 429,
    headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "retry-after": "60", "x-purser-limit": bucket },
  });
}

/**
 * The limit for one request: null when it may go on (or is not one of the limited routes), else the 429 to answer.
 * `key` is the address key, for the caller to hand on in place of the address (the pilot instance's own window).
 */
export async function edgeLimit(req: Request, deps: EdgeLimitDeps): Promise<{ refused: Response | null; key: string | null; bucket: EdgeBucket | null }> {
  const bucket = bucketOf(req);
  if (!bucket) return { refused: null, key: null, bucket: null };
  const now = deps.now ?? Date.now();
  const key = await addressKey(req.headers.get("cf-connecting-ip"), deps.secret, now);
  const local = takeToken(bucket, key, now);
  const binding = deps.env[EDGE_LIMITS[bucket].binding] as RateLimitBinding | undefined;
  const platform = binding && typeof binding.limit === "function" ? await binding.limit({ key }).then((o) => o.success !== false, () => true) : true;
  if (local && platform) return { refused: null, key, bucket };
  (deps.log ?? ((l) => console.warn(JSON.stringify(l))))({ level: "warn", event: "security.rate_limited", bucket });
  return { refused: tooManyResponse(bucket), key, bucket };
}

/** Names the /48's key to the pilot instance. Only this Worker sets it: what a visitor sends under it is dropped. */
export const NETWORK_HEADER = "x-purser-network";

/** The request as the pilot instance gets it: the address key in place of the network address (never the address itself), and its /48's. */
export function withAddressKey(req: Request, key: string, network: string | null): Request {
  const headers = new Headers(req.headers);
  headers.set("cf-connecting-ip", key);
  if (network) headers.set(NETWORK_HEADER, network);
  else headers.delete(NETWORK_HEADER);
  return new Request(req, { headers });
}
