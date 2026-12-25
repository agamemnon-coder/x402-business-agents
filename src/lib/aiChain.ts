// When Claude is down, slow, rate-limited or refuses (21 Dec 2026): an ordered fallback chain for Purser's Claude
// calls, each hop optional and off unless the owner configured it.
//
//   (a) anthropic   Anthropic's API, direct or through the owner's Cloudflare AI Gateway (./anthropicBase.ts). Always
//                   first, and the only hop unless another is configured.
//   (b) bedrock     The same Claude models through Amazon Bedrock (InvokeModel, Bedrock API key as a bearer token). On
//                   only when AI_BEDROCK_REGION, AI_BEDROCK_MODELS and the secret AWS_BEARER_TOKEN_BEDROCK are all set
//                   and parse, and Amazon's row in the third-party register is complete (24 Dec 2026;
//                   ../compliance/recordedServices.ts); a model the map does not name is never sent there.
//   (c) workers_ai  A Cloudflare Workers AI model, for tasks that touch no money only (Ask Purser's chat): see
//                   cloud/src/ask/fallback.ts. Its answers are labelled "Fallback model" where they are shown. Never
//                   used for reading an invoice, a security triage or anything a payment rests on.
//   (d) parser      Purser's own code: the deterministic parser (src/ap/reading.ts parseApFallback) reads the invoice,
//                   and the invoice is HELD for a person ("AI unavailable, held for review", src/ap/read.ts); nothing is
//                   proposed or paid on it until a person has looked.
//
// This file is (a) and (b): a `fetch` that callers hand to the Anthropic SDK (its `fetch` option) or use in place of
// fetch for POST /v1/messages. The request is the caller's, unchanged, on (a); on (b) it is the same Messages body with
// Bedrock's two differences (no `model` in the body, `anthropic_version` instead of the header). What comes back is the
// Messages API's own shape either way (a streamed answer from Bedrock is replayed as server-sent events), so every
// caller's own checks run on it as before: the schema (zod), the refusal, the model that answered, the cost.
//
// Bounded, and fail closed:
//   - retry with full jitter on 429, 408, 500, 502, 503, 504 and 529 (overloaded), at most AI_RETRY.retries more tries
//     a hop, each wait at most AI_RETRY.capMs (a Retry-After within the cap is honoured); such answers are not billed;
//   - a timeout or a broken connection may have been billed, so by default it is not retried and does not fall through
//     (`unsure: "stop"`): a caller with an action budget (the engine, Ask Purser, the negotiation) keeps its own count
//     honest. Callers without one (the runner's reader) may pass `unsure: "next"`;
//   - a refusal is an answer (HTTP 200, stop_reason "refusal"): it is returned as it is and never retried elsewhere,
//     so a refusal is never laundered through a weaker hop; any other 4xx is returned as it is too;
//   - 22 Dec 2026: a hop that refuses because of the key or the bill (401, 402, the provider's typed 403, its typed
//     spend-limit code; refusalOf below) is down, not an answer: it is not retried, the next hop is asked, and `told`
//     hears which hop and why. Decided on a status and the provider's own type and code, never on its sentence, which
//     can quote what was sent;
//   - a circuit breaker per hop (per process or Worker isolate): AI_BREAKER.threshold failures in a row open it for
//     AI_BREAKER.coolMs, then one trial call is let through;
//   - when every configured hop failed, a 503 with `x-purser-ai: unavailable` and `x-should-retry: false` (the SDK does
//     not retry it), which callers read as "AI unavailable" (aiUnavailable below).
//
// Logged: one event word per retry, fall-through, open breaker and exhausted chain, with the hop and an HTTP status or
// reason word. Never a prompt, an answer, a key, a token, a region or a model id.
import { z } from "zod";
import { fallbackRecorded } from "../compliance/recordedServices.js";
import { anthropicBaseUrl } from "./anthropicBase.js";

export type AiHop = "anthropic" | "bedrock" | "workers_ai" | "parser";

/** The event words the chain logs (the only thing it logs, with a hop and a status or reason word). */
export const AI_EVENTS = {
  retry: "ai_hop_retry",
  fallthrough: "ai_hop_fallthrough",
  circuitOpened: "ai_hop_circuit_opened",
  skippedOpen: "ai_hop_skipped_circuit_open",
  refused: "ai_hop_refused",
  unavailable: "ai_unavailable",
  configRefused: "ai_hop_config_refused",
  fallbackModel: "ai_fallback_model_answered",
} as const;

export const AI_RETRY = { retries: 2, baseMs: 200, capMs: 2_000 } as const;
export const AI_BREAKER = { threshold: 3, coolMs: 30_000 } as const;
/** HTTP statuses that mean "not now" (unbilled): retried on the same hop, then the next hop. */
export const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529]);
/** The header on the chain's own 503 when every configured hop failed. */
export const UNAVAILABLE_HEADER = "x-purser-ai";
/** With "unavailable" there: every configured hop refused because of the key or the bill (so nothing was billed), and which. */
const REFUSED_HEADER = "x-purser-ai-refused";
/** The header on an answer that came from a hop other than Anthropic's API (its name; never a region or model id). */
export const HOP_HEADER = "x-purser-ai-hop";

export type AiLog = (event: string, fields?: Record<string, string | number>) => void;
const defaultLog: AiLog = (event, fields) => console.warn(JSON.stringify({ level: "warn", event, ...(fields ?? {}) }));

/** The plain vars and the one secret the chain reads; every value but the secret's is plain configuration. */
export interface AiChainEnv {
  ANTHROPIC_GATEWAY_URL?: string | undefined;
  /** Plain var: the AWS region of the owner's Bedrock, e.g. eu-central-1. */
  AI_BEDROCK_REGION?: string | undefined;
  /** Plain var: JSON, Purser's Claude model id to the Bedrock model or inference profile id, e.g. {"claude-haiku-5-5":"<its Bedrock inference profile id>"}, the id as the AWS console lists it. */
  AI_BEDROCK_MODELS?: string | undefined;
  /** Secret (wrangler secret put / the runner's environment): a Bedrock API key, sent as a bearer token to Bedrock only. */
  AWS_BEARER_TOKEN_BEDROCK?: string | undefined;
}

const Region = z.string().trim().regex(/^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/);
const BedrockModels = z.record(z.string().regex(/^claude-[a-z0-9-]{1,60}$/), z.string().regex(/^(?:[a-z]{2,6}\.)?anthropic\.[a-z0-9.:-]{1,100}$/))
  .refine((m) => Object.keys(m).length >= 1 && Object.keys(m).length <= 20);
const Token = z.string().trim().min(16).max(4096).regex(/^\S+$/);

export interface BedrockConfig { region: string; models: Record<string, string>; token: string }

/**
 * Bedrock's config, or null (off). Off and silent when none of its three settings is set; off with one
 * AI_EVENTS.configRefused line (hop "bedrock", never a value) when some are set but not all parse.
 */
export function bedrockConfig(env: AiChainEnv | undefined, log: AiLog = defaultLog): BedrockConfig | null {
  const { AI_BEDROCK_REGION: r, AI_BEDROCK_MODELS: m, AWS_BEARER_TOKEN_BEDROCK: t } = env ?? {};
  if (!r?.trim() && !m?.trim() && !t?.trim()) return null;
  const region = Region.safeParse(r ?? "");
  let models: ReturnType<typeof BedrockModels.safeParse> | null;
  try { models = BedrockModels.safeParse(JSON.parse(m ?? "")); } catch { models = null; }
  const token = Token.safeParse(t ?? "");
  if (!region.success || !models?.success || !token.success) {
    log(AI_EVENTS.configRefused, { hop: "bedrock", why: !region.success ? "region" : !models?.success ? "models" : "token" });
    return null;
  }
  // Set in full, but Amazon's row in the third-party register is not complete: off (../compliance/recordedServices.ts).
  if (!fallbackRecorded("aws-bedrock")) { log(AI_EVENTS.configRefused, { hop: "bedrock", why: "not_recorded" }); return null; }
  return { region: region.data, models: models.data, token: token.data };
}

// ── The circuit breakers, one a hop, per process or isolate ──

interface Breaker { failures: number; openUntil: number }
const breakers = new Map<AiHop, Breaker>();
export type BreakerState = "closed" | "open" | "half_open";

export function breakerState(hop: AiHop, now: number): BreakerState {
  const b = breakers.get(hop);
  if (!b || b.failures < AI_BREAKER.threshold) return "closed";
  return now < b.openUntil ? "open" : "half_open";
}
export function breakerFailed(hop: AiHop, now: number, log: AiLog = defaultLog): void {
  const b = breakers.get(hop) ?? { failures: 0, openUntil: 0 };
  b.failures += 1;
  if (b.failures >= AI_BREAKER.threshold) {
    b.openUntil = now + AI_BREAKER.coolMs;
    log(AI_EVENTS.circuitOpened, { hop, failures: b.failures });
  }
  breakers.set(hop, b);
}
export function breakerSucceeded(hop: AiHop): void { breakers.delete(hop); refusals.delete(hop); }
/** Tests only: every breaker closed. */
export function resetAiBreakers(): void { breakers.clear(); refusals.clear(); }

// ── Refused because of the key or the bill ──

/** Why a hop refuses every call: its key (missing, revoked, expired, not allowed), or the bill (payment, a spend limit). */
export type AiRefusal = "key" | "bill";
/**
 * What an outage row says (cloud/src/aiOutage.ts): the key, the bill, or `requests`: several requests in a row came back
 * as a 400 with no typed reason. One such answer is about that request; several, about different ones, are the account's
 * or the settings' fault. Counted, never read: the provider's sentence can quote an invoice.
 */
export type AiOutageWhy = AiRefusal | "requests";
/** What `told` hears of one answer: it worked (null), it refused for the key or the bill, or a plain 400 about `about`. */
export type AiTold = { hop: AiHop; refused: AiRefusal | null } | { hop: AiHop; refused: "request"; about: string };
/** The hops that refuse now, as this process or isolate saw it; the row every isolate shares: cloud/src/aiOutage.ts. */
const refusals = new Map<AiHop, AiRefusal>();
/** The provider's own codes (error.details.error_code) for a spend limit that is reached. */
const SPEND_CODES = new Set(["enforced_spend_limit_reached", "contract_spend_limit_reached"]);
const ProviderError = z.object({ error: z.object({ type: z.string().max(80), details: z.object({ error_code: z.string().max(80).nullish() }).nullish() }) });

/**
 * Whether this answer refuses for the key or the bill, and which. 401 and 402 say it by themselves. A 403, a 400 and a
 * 429 say it only by the provider's typed error: a 403 without one can come from a filter that did not like the text
 * sent, and an untyped 400 is about the request. The error's sentence is never read: it can quote an invoice.
 */
async function refusalOf(res: Response): Promise<AiRefusal | null> {
  if (res.status === 401) return "key";
  if (res.status === 402) return "bill";
  if (res.status !== 400 && res.status !== 403 && res.status !== 429) return null;
  let body: unknown;
  try { body = await res.clone().json(); } catch { return null; }
  const e = ProviderError.safeParse(body);
  if (!e.success) return null;
  if (SPEND_CODES.has(e.data.error.details?.error_code ?? "")) return "bill";
  return res.status === 403 && e.data.error.type === "permission_error" ? "key" : null;
}

// ── The chain ──

/** Asked before a call leaves: a reason keeps it here (the company turned Claude off), null lets it go. One that throws counts as a reason. */
export type AiStop = () => Promise<string | null>;
/** A call's own `stop`, for a chain many companies share (Ask Purser, the negotiation); `about`: the invoice or request it belongs to (an id or a hash, never its text). */
export type AiInit = RequestInit & { stop?: AiStop; about?: string };
/** What a request is about, when its caller did not say (`about`): a hash of its first message, so a repeat is the same one. */
async function aboutOf(init: RequestInit): Promise<string> {
  const said = (init as AiInit).about;
  if (said) return said;
  let first: unknown = init.body;
  try { first = (JSON.parse(String(init.body)) as { messages?: unknown[] }).messages?.[0] ?? first; } catch { /* the whole body then */ }
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(typeof first === "string" ? first : JSON.stringify(first)));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface AiFetchOptions {
  /**
   * 22 Dec 2026 (money-path review): asked before every request that leaves here: the first try, each try after a wait,
   * the next hop, and a request that is no Messages call. Every Claude call of a company's engine passes this fetch, so
   * a choice made in the middle of an action stops the next one, whoever asks it (the reader, the agents, a note).
   */
  stop?: AiStop;
  /**
   * 22 Dec 2026: hears each answer of a hop that says whether it works: refused for the key or the bill, a plain
   * 400 (the request's fault, unless it goes on: AiOutageWhy), or null when it answered a call. Awaited (a Worker drops what outlives its request); one that fails changes nothing.
   */
  told?: (e: AiTold) => Promise<void>;
  /** The fetch under the chain (tests inject one; no network in tests). */
  fetcher?: typeof fetch;
  log?: AiLog;
  now?: () => number;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
  /** Each attempt's own timeout in ms; unset: only the caller's signal bounds it. */
  hopTimeoutMs?: number;
  /** After a timeout or a broken connection (which may have been billed): stop there (default) or try the next hop. */
  unsure?: "stop" | "next";
  /** Extra tries a hop on 429/5xx/529, at most AI_RETRY.retries (default). */
  retries?: number;
}

const sleepFor = (ms: number, signal?: AbortSignal | null): Promise<void> => new Promise((ok, no) => {
  if (signal?.aborted) { no(signal.reason ?? new Error("aborted")); return; }
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); no(signal?.reason ?? new Error("aborted")); };
  signal?.addEventListener("abort", stop, { once: true });
});

type Outcome = { kind: "answer"; res: Response } | { kind: "fail"; why: string; refused?: AiRefusal } | { kind: "throw"; err: unknown };

const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
const isMessages = (url: string, init?: RequestInit): boolean => (init?.method ?? "GET").toUpperCase() === "POST" && /\/v1\/messages(?:\?.*)?$/.test(url);

/** A Messages answer as Bedrock returns it, checked before it is passed on (its words stay data, never logged). */
const BedrockAnswer = z.object({
  id: z.string().max(200).optional(), type: z.literal("message").optional(), role: z.literal("assistant"), model: z.string().max(200).optional(),
  content: z.array(z.object({ type: z.string().max(40) }).passthrough()).max(200),
  stop_reason: z.string().max(40).nullable().optional(), stop_sequence: z.string().max(200).nullable().optional(),
  usage: z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative(), cache_read_input_tokens: z.number().int().nonnegative().nullable().optional(), cache_creation_input_tokens: z.number().int().nonnegative().nullable().optional() }).passthrough(),
}).passthrough();

/**
 * The fetch for Purser's Claude calls: POST …/v1/messages goes through the chain (Anthropic, then Bedrock where it is
 * configured); every other request (count_tokens, …) goes to `fetcher` unchanged.
 */
export function aiFetch(env: AiChainEnv | undefined, opts: AiFetchOptions = {}): typeof fetch {
  const base = opts.fetcher ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  const log = opts.log ?? defaultLog;
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const sleep = opts.sleep ?? sleepFor;
  const retries = Math.max(0, Math.min(opts.retries ?? AI_RETRY.retries, AI_RETRY.retries));
  const unsure = opts.unsure ?? "stop";
  const bedrock = bedrockConfig(env, log);

  /** Whether this call may leave now: the client's `stop` and the call's own; one that cannot be asked keeps it here. */
  const stopped = async (init: RequestInit | undefined): Promise<boolean> => {
    for (const stop of [opts.stop, (init as AiInit | undefined)?.stop]) {
      if (!stop) continue;
      try { if (await stop()) return true; } catch { return true; }
    }
    return false;
  };

  const tell = async (e: AiTold): Promise<void> => { try { await opts.told?.(e); } catch { /* telling never stands in a call's way */ } };

  /** One attempt, under the caller's signal and the hop's own timeout. */
  const attempt = async (url: string, init: RequestInit): Promise<{ res: Response } | { err: unknown; timedOut: boolean }> => {
    const outer = init.signal ?? null;
    const ctl = new AbortController();
    let timedOut = false;
    const onAbort = () => ctl.abort(outer?.reason);
    if (outer?.aborted) ctl.abort(outer.reason); else outer?.addEventListener("abort", onAbort, { once: true });
    const timer = opts.hopTimeoutMs ? setTimeout(() => { timedOut = true; ctl.abort(new Error("hop timeout")); }, opts.hopTimeoutMs) : null;
    try {
      return { res: await base(url, { ...init, signal: ctl.signal }) };
    } catch (err) {
      return { err, timedOut };
    } finally {
      if (timer) clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    }
  };

  /** A hop's tries: retried on 429/5xx/529 with full jitter; a timeout or broken connection per `unsure`. */
  const runHop = async (hop: AiHop, url: string, init: RequestInit, asked: RequestInit = init): Promise<Outcome> => {
    for (let n = 0; ; n++) {
      if (opts.stop || (asked as AiInit).stop) {
        if (await stopped(asked)) return { kind: "answer", res: stoppedResponse() };
        // The caller gave up while its choice was asked: nothing leaves.
        if (init.signal?.aborted) return { kind: "throw", err: init.signal.reason ?? new Error("aborted") };
      }
      const a = await attempt(url, init);
      if ("err" in a) {
        // The caller's own signal: its decision, never a fall-through.
        if (init.signal?.aborted) return { kind: "throw", err: a.err };
        breakerFailed(hop, now(), log);
        if (unsure === "next") return { kind: "fail", why: a.timedOut ? "timeout" : "network" };
        return { kind: "throw", err: a.err };
      }
      const { res } = a;
      const refused = await refusalOf(res);
      if (refused) {
        void res.body?.cancel().catch(() => undefined);
        log(AI_EVENTS.refused, { hop, status: res.status, why: refused });
        refusals.set(hop, refused);
        // The key or the bill stops every call, so the breaker opens at once; a typed 403 can concern one model alone.
        if (res.status === 403) breakerFailed(hop, now(), log);
        else breakers.set(hop, { failures: AI_BREAKER.threshold, openUntil: now() + AI_BREAKER.coolMs });
        await tell({ hop, refused });
        return { kind: "fail", why: `refused_${refused}`, refused };
      }
      if (!RETRYABLE.has(res.status)) {
        if (res.ok) { breakerSucceeded(hop); await tell({ hop, refused: null }); }
        else if (res.status === 400 && opts.told) await tell({ hop, refused: "request", about: await aboutOf(asked) });
        return { kind: "answer", res };
      }
      // The unused body is let go, not awaited (a teed body's cancel settles only when its twin is read or let go too).
      void res.body?.cancel().catch(() => undefined);
      if (n >= retries) { breakerFailed(hop, now(), log); return { kind: "fail", why: String(res.status) }; }
      const exp = Math.min(AI_RETRY.capMs, AI_RETRY.baseMs * 2 ** n);
      const ra = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(ra) && ra > 0 ? Math.min(AI_RETRY.capMs, ra * 1000) : Math.floor(random() * exp);
      log(AI_EVENTS.retry, { hop, status: res.status, try: n + 1 });
      try { await sleep(wait, init.signal ?? null); } catch (err) { return { kind: "throw", err }; }
    }
  };

  /** Bedrock's request for the same call: the model mapped, `anthropic_version` in the body, its own bearer key. */
  const bedrockRequest = (cfg: BedrockConfig, init: RequestInit): { url: string; init: RequestInit; model: string; stream: boolean } | { why: string } => {
    if (typeof init.body !== "string") return { why: "body" };
    let body: Record<string, unknown>;
    try { body = JSON.parse(init.body) as Record<string, unknown>; } catch { return { why: "body" }; }
    const model = typeof body.model === "string" ? body.model : "";
    const id = cfg.models[model];
    if (!id) return { why: "model_not_mapped" };
    const stream = body.stream === true;
    const { model: _m, stream: _s, ...rest } = body;
    const beta = new Headers(init.headers).get("anthropic-beta");
    const out = { anthropic_version: "bedrock-2023-05-31", ...rest, ...(beta ? { anthropic_beta: beta.split(",").map((x) => x.trim()).filter(Boolean) } : {}) };
    return {
      url: `https://bedrock-runtime.${cfg.region}.amazonaws.com/model/${encodeURIComponent(id)}/invoke`,
      init: { method: "POST", headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(out), ...(init.signal ? { signal: init.signal } : {}) },
      model, stream,
    };
  };

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input);
    if (!isMessages(url, init) || !init) return (await stopped(init)) ? stoppedResponse() : base(input, init);
    const hops: AiHop[] = bedrock ? ["anthropic", "bedrock"] : ["anthropic"];
    const whys: string[] = [];
    // Set only while every hop so far refused for the key or the bill: then nothing was billed.
    const reasons: (AiRefusal | null)[] = [];
    for (const [i, hop] of hops.entries()) {
      const next = hops[i + 1] ?? "none";
      if (breakerState(hop, now()) === "open") {
        log(AI_EVENTS.skippedOpen, { hop });
        whys.push(`${hop}:circuit_open`);
        reasons.push(refusals.get(hop) ?? null);
        continue;
      }
      let out: Outcome;
      let viaBedrock: { model: string; stream: boolean } | null = null;
      if (hop === "anthropic") out = await runHop(hop, url, init);
      else {
        const r = bedrockRequest(bedrock!, init);
        if ("why" in r) out = { kind: "fail", why: r.why };
        else { viaBedrock = r; out = await runHop(hop, r.url, r.init, init); }
      }
      if (out.kind === "throw") throw out.err;
      if (out.kind === "answer") {
        if (!viaBedrock || !out.res.ok) return out.res;
        const answer = await replayBedrock(out.res, viaBedrock.model, viaBedrock.stream);
        if (answer) return answer;
        breakerFailed(hop, now(), log);
        out = { kind: "fail", why: "bad_answer" };
      }
      whys.push(`${hop}:${out.why}`);
      reasons.push(out.refused ?? null);
      if (next !== "none") log(AI_EVENTS.fallthrough, { from: hop, to: next, why: out.why });
    }
    log(AI_EVENTS.unavailable, { tried: whys.join(",").slice(0, 200) });
    return unavailableResponse(reasons.every((x) => x !== null) ? reasons[0] : null);
  }) as typeof fetch;
}

/** The chain's own answer when every configured hop failed: a 503 the SDK does not retry, read by aiUnavailable(). */
export function unavailableResponse(refused?: AiRefusal | null): Response {
  return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "AI unavailable: every configured hop failed" } }), {
    status: 503, headers: { "content-type": "application/json", [UNAVAILABLE_HEADER]: "unavailable", ...(refused ? { [REFUSED_HEADER]: refused } : {}), "x-should-retry": "false" },
  });
}

/** The chain's own answer when `stop` said no: nothing left. A 403 nobody retries, read by aiStopped(); never "unavailable". */
function stoppedResponse(): Response {
  return new Response(JSON.stringify({ type: "error", error: { type: "permission_error", message: "company_off: the company reads without AI, so nothing was sent" } }), {
    status: 403, headers: { "content-type": "application/json", [UNAVAILABLE_HEADER]: "stopped", "x-should-retry": "false" },
  });
}

/** Bedrock's JSON answer as Anthropic's (JSON, or server-sent events when the caller streamed); null when it is not a Messages answer. */
async function replayBedrock(res: Response, askedModel: string, stream: boolean): Promise<Response | null> {
  let raw: unknown;
  try { raw = await res.json(); } catch { return null; }
  const p = BedrockAnswer.safeParse(raw);
  if (!p.success) return null;
  // Bedrock serves the model the owner mapped to the one asked; where its answer names none, it is the one asked.
  const msg = { ...p.data, type: "message" as const, model: p.data.model ?? askedModel };
  const rid = res.headers.get("x-amzn-requestid");
  const headers: Record<string, string> = { [HOP_HEADER]: "bedrock", ...(rid ? { "request-id": `bedrock:${rid.slice(0, 100)}` } : {}) };
  if (!stream) return new Response(JSON.stringify(msg), { status: 200, headers: { ...headers, "content-type": "application/json" } });
  return new Response(sseOf(msg), { status: 200, headers: { ...headers, "content-type": "text/event-stream" } });
}

/** A whole Messages answer as the stream of events the Messages API sends for it. */
export function sseOf(msg: z.infer<typeof BedrockAnswer> & { model: string }): string {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const { content, usage, stop_reason, stop_sequence, ...head } = msg;
  let out = ev("message_start", { message: { ...head, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 0 } } });
  content.forEach((b, index) => {
    const block = b as Record<string, unknown> & { type: string };
    if (block.type === "text") {
      out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      out += ev("content_block_delta", { index, delta: { type: "text_delta", text: String(block.text ?? "") } });
    } else if (block.type === "tool_use") {
      out += ev("content_block_start", { index, content_block: { ...block, input: {} } });
      out += ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } });
    } else if (block.type === "thinking") {
      out += ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      out += ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: String(block.thinking ?? "") } });
      out += ev("content_block_delta", { index, delta: { type: "signature_delta", signature: String(block.signature ?? "") } });
    } else {
      out += ev("content_block_start", { index, content_block: block });
    }
    out += ev("content_block_stop", { index });
  });
  out += ev("message_delta", { delta: { stop_reason: stop_reason ?? null, stop_sequence: stop_sequence ?? null }, usage: { output_tokens: usage.output_tokens } });
  out += ev("message_stop", {});
  return out;
}

/** What the chain itself said about a failed call, in its header, or null when the answer is not the chain's. */
function chainHeader(err: { headers?: unknown }, name = UNAVAILABLE_HEADER): string | null {
  const h = err.headers as { get?: (k: string) => string | null } | Record<string, string> | undefined;
  return (h && typeof (h as { get?: unknown }).get === "function" ? (h as { get(k: string): string | null }).get(name) : (h as Record<string, string> | undefined)?.[name]) ?? null;
}

/** Whether a call was kept here by `stop` (the company turned Claude off): nothing was sent, so nothing was billed. */
export const aiStopped = (err: unknown): boolean => !!err && typeof err === "object" && chainHeader(err) === "stopped";

/** Why no hop took a call (the key or the bill), when that is all that happened: nothing was read, so nothing was billed. */
export function aiRefused(err: unknown): AiRefusal | null {
  const v = err && typeof err === "object" ? chainHeader(err, REFUSED_HEADER) : null;
  return v === "key" || v === "bill" ? v : null;
}

/**
 * Whether a failed call means "AI unavailable" (down, slow, rate-limited, overloaded, or the chain exhausted), as
 * opposed to an answer that was refused or did not fit (which are answers, and handled as such). Reads a status, a
 * header or an error's name; never its message's words beyond the SDK's own class names.
 */
export function aiUnavailable(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: unknown; name?: unknown; headers?: unknown; unavailable?: unknown };
  if (e.unavailable === true) return true;
  if (chainHeader(e) === "unavailable") return true;
  if (typeof e.status === "number" && RETRYABLE.has(e.status)) return true;
  const name = typeof e.name === "string" ? e.name : "";
  return ["APIConnectionError", "APIConnectionTimeoutError", "AbortError", "TimeoutError", "InternalServerError", "RateLimitError"].includes(name);
}

/** One hop that refuses, as the health answer and the alarm say it. */
export interface AiRefuses { hop: AiHop; why: AiOutageWhy; since: string; words: string }
export const refusalWords = (hop: AiHop, why: AiOutageWhy): string => {
  const who = hop === "bedrock" ? "Claude on Bedrock" : "Claude";
  if (why !== "requests") return `${who} refuses: the ${why}`;
  return `${who} refuses every request. Invoices are held for a person. Check the account's credit, its spend limit and the settings at ${hop === "bedrock" ? "Amazon Bedrock" : "Anthropic"}.`;
};

/** For GET /v1/health: which hop answers now, per task, and each hop's state (never a value, region or model id). */
export interface AiStatus {
  /** Who reads an invoice now: anthropic, bedrock, or parser (Purser's code, the invoice held for a person). */
  invoice_reading: AiHop;
  /** Who answers Ask Purser now: anthropic, bedrock, workers_ai (labelled "Fallback model"), or parser (the docs alone). */
  ask: AiHop;
  hops: { hop: AiHop; configured: boolean; state: BreakerState; via?: "direct" | "gateway"; refused?: AiOutageWhy }[];
  /** 22 Dec 2026: what refuses now because of the key or the bill, since when, in words; from the row every isolate shares. */
  refuses: AiRefuses[];
  /** Breakers are kept per process or Worker isolate: another isolate may have seen other failures. */
  scope: "isolate";
}

/** The host of a base address, or "" when it is not one (compared whole, never as a substring). */
const hostOf = (u: string): string => { try { return new URL(u).hostname; } catch { return ""; } };

export function aiStatus(env: (AiChainEnv & { AI_FALLBACK_WORKERS_AI_MODEL?: string | undefined }) | undefined, o: { claude: boolean; workersAi: boolean; now?: number; refused?: readonly AiRefuses[] }): AiStatus {
  const now = o.now ?? Date.now();
  const silent: AiLog = () => undefined;
  const bedrock = o.claude && bedrockConfig(env, silent) !== null;
  const via = hostOf(anthropicBaseUrl(env, silent)) === "gateway.ai.cloudflare.com" ? "gateway" as const : "direct" as const;
  const refuses = (o.refused ?? []).filter((x) => (x.hop === "anthropic" && o.claude) || (x.hop === "bedrock" && bedrock));
  const no = (h: AiHop): { refused?: AiOutageWhy } => { const x = refuses.find((y) => y.hop === h); return x ? { refused: x.why } : {}; };
  const hops: AiStatus["hops"] = [
    { hop: "anthropic", configured: o.claude, state: breakerState("anthropic", now), via, ...no("anthropic") },
    { hop: "bedrock", configured: bedrock, state: breakerState("bedrock", now), ...no("bedrock") },
    { hop: "workers_ai", configured: o.workersAi, state: breakerState("workers_ai", now) },
    { hop: "parser", configured: true, state: "closed" },
  ];
  const up = (h: AiHop) => hops.some((x) => x.hop === h && x.configured && x.state !== "open" && !x.refused);
  const reading: AiHop = up("anthropic") ? "anthropic" : up("bedrock") ? "bedrock" : "parser";
  const ask: AiHop = reading !== "parser" ? reading : up("workers_ai") ? "workers_ai" : "parser";
  return { invoice_reading: reading, ask, hops, refuses, scope: "isolate" };
}
