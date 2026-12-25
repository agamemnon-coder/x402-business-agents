// Ask Purser when Claude is unavailable (21 Dec 2026; hop (c) of src/lib/aiChain.ts): a Cloudflare Workers AI model
// answers instead, for this chat only. Ask Purser touches no money (its tools are read-only, and what it says passes the
// same sentence gate, ./routes.ts), so a weaker model may answer here, labelled: its text starts with FALLBACK_LABEL and
// the answer's done line names it (fallback_model). Never used for reading an invoice, a security triage (cloud/src/
// guard.ts) or anything a payment rests on.
//
// Off unless the owner set both: the Worker's Workers AI binding (wrangler: "ai": { "binding": "AI" }) and the plain var
// AI_FALLBACK_WORKERS_AI_MODEL (a model id such as @cf/meta/llama-3.3-70b-instruct-fp8-fast), and refused even then
// while the service's row in the third-party register is incomplete (src/compliance/recordedServices.ts). Only when Claude could
// not be reached at all (an HTTP 429/5xx/529, a timeout, the chain's own 503) and before Claude said a word; a refusal
// is Claude's answer and is never handed to another model. The fallback gets no tools: it answers from what the round
// was given (the docs passages and any reads already made). It is counted against the question's reservation at Haiku's
// prices (./model.ts askCostMicros), so the caps hold as they do for Claude.
import { z } from "zod";
import { fallbackRecorded } from "../../../src/compliance/recordedServices.js";
import { AI_EVENTS, aiUnavailable, breakerFailed, breakerState, breakerSucceeded, type AiLog } from "../../../src/lib/aiChain.js";
import { minimiseForModel } from "../../../src/lib/modelMinimise.js";
import { logEvent } from "../log.js";
import { askCostMicros, type ApiMessage, type AskModel, type AskRequest, type AskStream, type AskTurnEnd, type Block } from "./model.js";

/** The words every fallback answer starts with. */
export const FALLBACK_LABEL = "Fallback model, not Claude: Claude is unavailable right now, so a smaller model wrote this answer. ";
export const WORKERS_AI_TIMEOUT_MS = 20_000;
/** The most a fallback answer may hold, in tokens, and the most prompt text it is given. */
export const WORKERS_AI_MAX_TOKENS = 1_024;
const PROMPT_CHARS = 60_000;

/** The Workers AI binding as Ask Purser uses it (env.AI.run). */
export interface WorkersAi { run(model: string, input: Record<string, unknown>): Promise<unknown> }

const ModelId = z.string().trim().regex(/^@cf\/[a-z0-9-]{1,40}\/[a-z0-9._-]{1,100}$/);
const Answer = z.object({ response: z.string().max(40_000), usage: z.object({ prompt_tokens: z.number().int().nonnegative().optional(), completion_tokens: z.number().int().nonnegative().optional() }).partial().optional() }).passthrough();

const defaultLog: AiLog = (event, fields) => logEvent("warn", event, fields ?? {});

/** The fallback model from the env, or null (off): the binding and a model id of the form @cf/<owner>/<model>. */
export function workersAiFrom(env: { AI?: WorkersAi | undefined; AI_FALLBACK_WORKERS_AI_MODEL?: string | undefined }, log: AiLog = defaultLog): { ai: WorkersAi; model: string } | null {
  const raw = env.AI_FALLBACK_WORKERS_AI_MODEL;
  if (!raw?.trim()) return null;
  const m = ModelId.safeParse(raw);
  if (!m.success || typeof env.AI?.run !== "function") { log(AI_EVENTS.configRefused, { hop: "workers_ai", why: m.success ? "no_binding" : "model" }); return null; }
  if (!fallbackRecorded("cloudflare-workers-ai")) { log(AI_EVENTS.configRefused, { hop: "workers_ai", why: "not_recorded" }); return null; }
  return { ai: env.AI, model: m.data };
}

/**
 * A round's messages as plain text turns: text blocks, and what Purser's read-only tools answered; files and thinking are
 * left out. Each turn and the system prompt pass the same minimisation as Claude's request (X-591-019,
 * ../../../src/lib/modelMinimise.ts; 21 Dec 2026): before, a tool's answer (a supplier's account, a person's address or
 * phone number) reached the fallback model as it was (test/model-minimise.test.ts).
 */
function plain(system: string, messages: readonly ApiMessage[]): { role: "system" | "user" | "assistant"; content: string }[] {
  system = minimiseForModel(system);
  const text = (b: Block): string => {
    if (b.type === "text" && typeof b.text === "string") return b.text;
    if (b.type === "tool_result") return `[Purser's read-only tool answered]\n${typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "")}`;
    return "";
  };
  const turns = messages.map((m) => ({ role: m.role, content: minimiseForModel(typeof m.content === "string" ? m.content : m.content.map(text).filter(Boolean).join("\n")) })).filter((t) => t.content);
  // The newest turns are kept when there is too much: the question is the last one.
  let room = PROMPT_CHARS - system.length;
  const kept: typeof turns = [];
  for (const t of [...turns].reverse()) { if (room <= 0) break; kept.unshift({ ...t, content: t.content.slice(-room) }); room -= t.content.length; }
  return [{ role: "system", content: system.slice(0, PROMPT_CHARS) }, ...kept];
}

/** Ask Purser's model on Workers AI: one call a round, no tools, its answer labelled. */
export function workersAiAskModel(ai: WorkersAi, model: string, timeoutMs = WORKERS_AI_TIMEOUT_MS): AskModel {
  return (req: AskRequest): AskStream => {
    let end: AskTurnEnd | null = null;
    let failed: unknown = null;
    async function* text(): AsyncGenerator<string> {
      const prompt = plain(req.system, req.messages);
      const promptChars = prompt.reduce((n, t) => n + t.content.length, 0);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const raw = await Promise.race([
          ai.run(model, { messages: prompt, max_tokens: Math.min(req.maxTokens, WORKERS_AI_MAX_TOKENS) }),
          new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("the fallback model did not answer in time"), { name: "TimeoutError" })), timeoutMs); }),
        ]);
        const a = Answer.safeParse(raw);
        if (!a.success || !a.data.response.trim()) throw new Error("the fallback model gave no answer");
        const words = `${FALLBACK_LABEL}${a.data.response.trim()}`;
        const usage = { input: a.data.usage?.prompt_tokens ?? Math.ceil(promptChars / 3), output: a.data.usage?.completion_tokens ?? Math.ceil(a.data.response.length / 3), cache_read: 0, cache_write: 0 };
        end = { micros: askCostMicros(usage), stop: "end_turn", content: [{ type: "text", text: words }], fallback: model };
        yield words;
      } catch (e) {
        failed = Object.assign(e instanceof Error ? e : new Error(String(e)), { micros: askCostMicros({ input: Math.ceil(promptChars / 3), output: WORKERS_AI_MAX_TOKENS, cache_read: 0, cache_write: 0 }) });
        throw failed;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return {
      text: text(),
      done: async () => {
        if (failed) throw failed;
        return end ?? { micros: 0, stop: "stopped", content: [], fallback: model };
      },
    };
  };
}

/**
 * Claude first; the fallback model only when Claude could not be reached at all and before it said anything (an
 * answer cannot be spliced from two models). A refusal, a stop or any error after the first words is Claude's, passed
 * on as it is. The fallback's hop has its own circuit breaker (src/lib/aiChain.ts).
 */
export function askWithFallback(primary: AskModel, fallback: AskModel | null, log: AiLog = defaultLog, now: () => number = Date.now): AskModel {
  if (!fallback) return primary;
  const second: AskModel = fallback;
  const model: AskModel = (req) => {
    const first = primary(req);
    let used: AskStream = first;
    async function* text(): AsyncGenerator<string> {
      let said = false;
      try {
        for await (const piece of first.text) { said = true; yield piece; }
        return;
      } catch (e) {
        if (said || !aiUnavailable(e) || breakerState("workers_ai", now()) === "open") throw e;
      }
      // The company's own "read without AI", asked again: a fallback model is a model too.
      if (req.stop && (await Promise.resolve().then(req.stop).catch(() => "company_off"))) throw Object.assign(new Error("company_off"), { micros: 0 });
      log(AI_EVENTS.fallthrough, { from: "anthropic", to: "workers_ai", why: "unavailable" });
      used = second({ ...req, tools: undefined, toolChoice: undefined });
      try {
        for await (const piece of used.text) yield piece;
        breakerSucceeded("workers_ai");
        log(AI_EVENTS.fallbackModel, { hop: "workers_ai" });
      } catch (e) {
        breakerFailed("workers_ai", now(), log);
        throw e;
      }
    }
    return {
      text: text(),
      done: async () => {
        if (used === first) return first.done();
        // What Claude's failed try may have cost, and the fallback's round, both against the question's reservation.
        const tried = await first.done().then((x) => x.micros, (e: unknown) => (e as { micros?: number }).micros ?? 0);
        try {
          const end = await used.done();
          return { ...end, micros: end.micros + tried };
        } catch (e) {
          throw Object.assign(e instanceof Error ? e : new Error(String(e)), { micros: ((e as { micros?: number }).micros ?? 0) + tried });
        }
      },
    };
  };
  if (primary.countTokens) model.countTokens = primary.countTokens;
  model.claudeOnly = primary;
  return model;
}
