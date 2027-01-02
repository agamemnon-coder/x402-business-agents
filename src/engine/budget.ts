// Claude in the engine under hard ceilings that fail closed. An action that may ask Claude (an upload, a payment's
// proposal) first reserves its worst case against the company's, the pool's, the address's and the all-time caps
// (cloud/src/engine/spend.ts). Within the action, each call is checked before it is sent: its worst case (all of
// max_tokens at the output price, and the prompt at the cache-write price) must fit what the action has left, or the
// call is not made and the parser reads. After the action, the reservation is settled to what the calls cost.
//
// Nothing here moves money: these are the costs of Claude calls, in micro-USD at list price (src/claude/pricing.ts).
import Anthropic from "@anthropic-ai/sdk";
import { isStandIn, markStandIn, markOwnModel, ownModelOf } from "../claude/models.js";
import type { Asker } from "../ap/read.js";
import { PRICES } from "../claude/pricing.js";
import { ANTHROPIC_DIRECT } from "../lib/anthropicBase.js";
import { aiFetch, aiRefused, aiStopped, type AiChainEnv, type AiFetchOptions, type AiStop } from "../lib/aiChain.js";
import type { DB } from "../db/open.js";
import { promptSize } from "../lib/promptSize.js";

/** What an action may still spend on Claude, in micro-USD. */
export interface Budget {
  left(): number;
  spend(micros: number): void;
}

/** A budget of `micros` for one action. */
export function actionBudget(micros: number): Budget {
  let left = micros;
  return { left: () => left, spend: (m) => { left -= m; } };
}

/** Why Claude was not asked: the words claude.capped carries (src/engine/events.ts holds the same list). */
/** company_off: the company turned Claude off itself (cloud/src/pilotReads.ts); the parser and the checks read. */
/** pilot_allowance: a pilot company's 100 Claude reads are used (cloud/src/pilotReads.ts); the parser and the checks read on. */
export type CappedReason = "switch_off" | "no_key" | "action_budget" | "company_cap" | "pool_day_cap" | "address_cap" | "all_time_cap" | "busy" | "pilot_allowance" | "company_off";

/** An action's reservation: its ceiling, and how it is settled to what the action really cost. */
export interface Reservation { micros: number; settle(actualMicros: number): Promise<void> }

/**
 * Claude for one company's engine, as its host gives it (cloud/src/engine/hostWorker.ts): reserve an action's ceiling
 * against the caps, or hear why not; a reader for that action, spending from its budget; and, for the status, whether
 * Claude may read at all and the company's cap.
 */
export interface ClaudeAccess {
  /**
   * `spare`: work no one waits on yet (the Payer, early), reserved only with room to spare under every cap (cloud/src/engine/spend.ts).
   * `task`: what the action is, as its claude.capped row names it ("engine.upload:<16 hex of the document>" for an
   * invoice read); a pilot's allowance counts the reads by it (cloud/src/pilotReads.ts).
   * `stop`: asked again before every try while the action waits for a turn: a reason ends the wait, nothing reserved
   * (the company chose to read without AI meanwhile).
   */
  reserve(opts?: { spare?: boolean; task?: string; stop?: () => Promise<CappedReason | null> }): Promise<{ ok: true; reservation: Reservation } | { ok: false; reason: CappedReason }>;
  /** `about`: which invoice the action is about, as a hash of its document or an id (src/lib/aiChain.ts AiInit). */
  reader(db: DB, budget: Budget, about?: string): Asker;
  /**
   * Task A6: the Anthropic client the payables agents (the Checker, the Coder, the Payer) use within the same action,
   * spending from the same budget (budgetedClient); null without a key. Absent: the agents are not run.
   */
  agents?(budget: Budget, about?: string): Anthropic | null;
  /** Whose AI reads, where it is not Claude (cloud/src/engine/claudeAccess.ts OtherReader). */
  by?: "azure" | "own";
  /** spent_micros: what the company has spent or holds reserved, as the caps count it; null when no figure is kept. */
  status(): Promise<{ on: boolean; cap_micros: number | null; spent_micros: number | null }>;
}

/**
 * The most one call can cost, in micro-USD, rounded up: every token of max_tokens at the output price, and the prompt
 * (one token per 3 characters, counted by ../lib/promptSize.ts, more than real text takes) at the dearest input price the model has (the
 * cache-write price, on the long-prompt tier where there is one). A model without a known price cannot be bounded:
 * Infinity, so the call is never made under a budget.
 */
export function worstCaseMicros(model: string, maxTokens: number, promptChars: number): number {
  const entry = PRICES[model];
  if (!entry) return Infinity;
  const tiers = [entry.standard, ...(entry.longPrompt ? [entry.longPrompt.price] : [])];
  const input = Math.max(...tiers.map((p) => Math.max(p.input, p.cacheWrite)));
  const output = Math.max(...tiers.map((p) => p.output));
  return Math.ceil((Math.ceil(promptChars / 3) * input + maxTokens * output) / 1000);
}

/**
 * The Anthropic client of a visitor's company (the engine in the cloud): a call that takes more than 30 seconds is a
 * labelled fallback, and the SDK retries nothing (a retry would be a second call outside the action's budget). `baseURL`:
 * Anthropic's API, or the owner's AI Gateway in front of it (../lib/anthropicBase.ts); always stated, so the SDK never
 * takes one from the environment. `stop` (22 Dec 2026): the company's own choice, asked before every request leaves.
 */
export function tryClaudeClient(apiKey: string, baseURL: string = ANTHROPIC_DIRECT, chain?: AiChainEnv, stop?: AiStop, told?: AiFetchOptions["told"]): Anthropic {
  // 21 Dec 2026, `chain` (the Worker's env; src/lib/aiChain.ts): an answer of 429/5xx/529 (not billed) is tried again a
  // bounded number of times, then on Claude through Bedrock where the owner configured it. A timeout or a broken
  // connection may have been billed, so it stops there (unsure "stop"): the action's budget keeps counting it once.
  return new Anthropic({ apiKey, baseURL, timeout: 30_000, maxRetries: 0, ...(chain || stop ? { fetch: aiFetch(chain, { unsure: "stop", ...(stop ? { stop } : {}), ...(told ? { told } : {}) }) } : {}) });
}

/** The most an agent's answer may hold in a visitor's company (task A6). */
export const AGENT_MAX_TOKENS = 2_000;
/** The same for a model in Claude's place, which may think before it answers, in this same room. */
export const OWN_AGENT_MAX_TOKENS = 4_000;
/**
 * The agents' effort in a visitor's company (speed, 12 Nov): low. At medium, the Payer's final answer thought for 1,824
 * output tokens, 9 s on Haiku, while the visitor waited on Pay; code enforces every boundary of the answer either way.
 */
export const AGENT_EFFORT = "low" as const;

/** Why an agent's call was not sent: its worst case did not fit what the action had left. The agent loop stops: no outage, so a person decides (src/agents/loop.ts refusedItself). */
export class ActionBudgetSpent extends Error { readonly ofTheRequest = true; }
/** An agent's call that was not sent because the company turned Claude off meanwhile: the agent's run ends, and code decides, labelled. */
class CompanyOff extends Error {}

type Params = { model: string; max_tokens: number; system?: unknown; tools?: unknown; messages: unknown; fallbacks?: unknown; output_config?: Record<string, unknown> };
const fits = new WeakMap<object, (params: Params) => boolean>();
/**
 * Whether a turn of an agent may be announced (claude.asking, 28 Dec 2026): it runs in the cloud's engine, on a client
 * within an action's budget, and the call fits what the action has left, so it is sent. Any other client: false.
 */
export const announces = (client: Anthropic, params: { model: string; max_tokens: number; system?: unknown; tools?: unknown; messages: unknown }): boolean => fits.get(client)?.(params) ?? false;

/**
 * An agent's client within one action's budget (task A6): every call's max_tokens is held to `maxTokens`, and before it
 * is sent its worst case (worstCaseMicros, over every model that may answer it when a server-side fallback is asked for)
 * must fit what the action has left; it is then taken from the budget, as the reader does. A call that does not fit is
 * not sent: the agent's run ends unavailable, which is no outage. The SDK retries nothing. One kept
 * here because the company turned Claude off (tryClaudeClient `stop`) cost nothing: its worst case is given back.
 */
export function budgetedClient(inner: Anthropic, budget: Budget, maxTokens = ownModelOf(inner) ? OWN_AGENT_MAX_TOKENS : AGENT_MAX_TOKENS, effort: "low" | "medium" | "high" = AGENT_EFFORT, about?: string): Anthropic {
  // A model in Claude's place (src/claude/models.ts OwnModel) has prices of its own.
  const own = ownModelOf(inner);
  /** The request as it is sent, and the most it can cost. */
  const made = (params: Params) => {
    // Haiku 5.5 thinks by default; a visitor waits on every turn, so the engine's Haiku agents answer without it
    // (accepted at effort high or below). Other models keep their adaptive thinking.
    const req = { ...params, max_tokens: Math.min(params.max_tokens, maxTokens), output_config: { ...(params.output_config ?? {}), effort },
      ...(params.model.startsWith("claude-haiku") ? { thinking: { type: "disabled" } } : {}) };
    const chars = promptSize(JSON.stringify([req.system ?? null, req.tools ?? null, req.messages]));
    const models = req.fallbacks ? [req.model, ...Object.keys(PRICES)] : [req.model];
    return { req, worst: own ? own.worst(req.max_tokens, chars) : Math.max(...models.map((m) => worstCaseMicros(m, req.max_tokens, chars))) };
  };
  /** `timeout`: what the run has left, which a model in Claude's place is held to; the live client keeps its own 30 seconds. */
  const create = (timeout?: number) => async (params: Params, options?: unknown): Promise<unknown> => {
    const { req, worst } = made(params);
    if (!(worst <= budget.left())) throw new ActionBudgetSpent(`action_budget: the next call could cost up to ${worst} micro-USD and the action has ${Math.max(0, budget.left())} left`);
    budget.spend(worst);
    const c = typeof inner.withOptions === "function" ? inner.withOptions({ maxRetries: 0 }) : inner;
    try {
      const res = await (c.beta.messages.create as unknown as (r: Params, o?: unknown) => Promise<{ usage: { input_tokens: number; output_tokens: number } }>)(req, about ? { ...(options as object | undefined), fetchOptions: { about } } : own && timeout !== undefined ? { ...(options as object | undefined), timeout } : options);
      // Such a model is dear beside Claude's small one: what a turn did not take is there for the next. One that says it read nothing does not say what it cost.
      if (own && res.usage.input_tokens > 0) budget.spend(own.cost({ input: res.usage.input_tokens, output: res.usage.output_tokens }) - worst);
      return res;
    } catch (e) {
      // Refused because of the key or the bill: no model read it, so nothing was billed.
      if (aiRefused(e) || (e as { billable?: unknown } | null)?.billable === false) budget.spend(-worst);
      if (!aiStopped(e)) throw e;
      budget.spend(-worst);
      throw new CompanyOff("company_off: the company reads without AI, so nothing was sent");
    }
  };
  const wrapped = (timeout?: number): Anthropic => {
    const it = { beta: { messages: { create: create(timeout) } }, withOptions: (o?: { timeout?: number }): Anthropic => (own && o?.timeout !== undefined ? wrapped(o.timeout) : it as unknown as Anthropic) };
    if (own) markOwnModel(it, own);
    if (!isStandIn(inner)) fits.set(it, (params) => made(params).worst <= budget.left());
    // A stand-in script stays a stand-in through the budget (src/claude/models.ts markStandIn); a live client is never marked.
    return (isStandIn(inner) ? markStandIn(it) : it) as unknown as Anthropic;
  };
  return wrapped();
}
