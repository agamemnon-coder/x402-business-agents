// The models Purser has evaluated (docs/evals/manifest.json, written by the eval scripts): the only models whose answer
// a decision path uses. The agents (src/agents/loop.ts) and the reader (src/claude/reader.ts) ask for one model and send
// no server-side fallback, so Anthropic does not route a request to another model; the model that answered (res.model)
// is still checked here, and an answer from a model other than the one asked for (or a dated alias of it), or off the
// list, is not used: the caller writes claude.model_unexpected
// and code's fallback decides, labelled. Worker-safe (the cloud's engine reads through the reader).

import { MODEL_RETIREMENTS, type ModelRetirement } from "./deprecations.js";

/** The models an eval in docs/evals/ has measured on Purser's own cases, and that the product may ask for. */
export const EVALUATED_MODELS: readonly string[] = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];

/**
 * Which models each role was evaluated on (4 Dec 2026, AI-threat hardening): a role runs only on a model its eval
 * measured. Each agent job's model is docs/evals/manifest.json's (held equal to it by test/model-roles.test.ts); the
 * reader's three roles were each measured on each evaluated model by the model benchmark (src/evals/bench.ts: Purser's
 * split, and Haiku, Sonnet and Opus for every role; docs/evals/model-benchmark.json). A role not listed here (a test's
 * agent, the scorecard's Claude-alone arm) is held to EVALUATED_MODELS; a run that names its own list (a benchmark)
 * is held to that.
 */
export const ROLE_MODELS: Readonly<Record<string, readonly string[]>> = {
  checker: ["claude-haiku-5-5"], payer: ["claude-haiku-5-5"], coder: ["claude-haiku-5-5"],
  controller: ["claude-sonnet-5-5"], books: ["claude-sonnet-5-5"], schedule: ["claude-sonnet-5-5"],
  sourcing: ["claude-haiku-5-5"], rails: ["claude-haiku-5-5"], decline: ["claude-haiku-5-5"],
  timing: ["claude-opus-5-5"], treasury: ["claude-opus-5-5"], support: ["claude-sonnet-5-5"],
  "reader.classify": EVALUATED_MODELS, "reader.act": EVALUATED_MODELS, "reader.review": EVALUATED_MODELS,
};
/** The models a role may run on: its evaluated models, or EVALUATED_MODELS for a role with no entry. */
export const modelsFor = (role: string | undefined): readonly string[] => (role !== undefined && Object.hasOwn(ROLE_MODELS, role) ? ROLE_MODELS[role]! : EVALUATED_MODELS);

/**
 * The Claude models that may be named anywhere in Purser (4 Dec 2026, the owner: no old or small model in security review
 * or red-team work, ever): Opus 5.5, Opus 5, Sonnet 5.5, Haiku 5.5 and Fable 5, plus the evaluated list. The one list:
 * test/model-ids.test.ts holds every file under .github/workflows/, src/ and cloud/src/ to it, and modelRefused() holds
 * every request to it at runtime, before it is sent.
 */
export const CURRENT_MODELS: ReadonlySet<string> = new Set([
  "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2",
  ...EVALUATED_MODELS,
]);
/**
 * Security review and red-team work: at least Claude Opus 5.5 or Sonnet 5.5, Opus 5 or Fable 5; never a small model.
 * One exception (the owner, 1 Jan 2027): an open model may read package updates as an extra reader that can only add a
 * warning (docs/security/sealed-reader.md, .github/sealed-reader/model.json). It is no Claude model, is never asked from
 * src/ or cloud/, and takes no place on this list.
 */
export const REVIEW_MODELS: ReadonlySet<string> = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2"]);

/** What looks like a Claude model id: "claude-" and a digit, a "v" and a digit, the word instant, or a family and a version. */
export const MODEL_ID = /\bclaude-(?:\d[a-z0-9.-]*|v\d[a-z0-9.-]*|instant\b[a-z0-9.-]*|(?:opus|sonnet|haiku|fable|mythos)-\d[a-z0-9.-]*)/gi;
/** Every Claude model id in a text, lower case, trailing dots and hyphens dropped. */
export const modelIds = (text: string): string[] => [...text.matchAll(MODEL_ID)].map((m) => m[0].replace(/[.-]+$/, "").toLowerCase());

/**
 * Why a request for `asked` may not be sent, or null when it may (4 Dec 2026, OWASP LLM03 supply chain, the AI-threat
 * hardening): checked BEFORE the call, so a model id that is retired, unknown or off the run's list is never sent (and
 * never billed), whatever code, a config or an environment set it to. unexpectedModel() still checks the model that
 * answered. Refused: an id that looks like a Claude model id but is not on CURRENT_MODELS (an old family, a retired
 * version, a dated snapshot); a model whose recorded retirement date has passed (src/claude/deprecations.ts); and any
 * model not on `allowed` (EVALUATED_MODELS unless the caller names its own list: a benchmark, or a test's stand-in).
 */
export function modelRefused(asked: string, allowed: readonly string[] = EVALUATED_MODELS, now: Date = new Date(), retirements: readonly ModelRetirement[] = MODEL_RETIREMENTS): string | null {
  const id = asked.trim().toLowerCase();
  if (!id || id !== asked) return `"${asked.slice(0, 80)}" is not a model id as Purser writes one`;
  const looksClaude = modelIds(id);
  if (looksClaude.length > 0 && !(looksClaude.length === 1 && looksClaude[0] === id && CURRENT_MODELS.has(id))) return `${id} is not a current Claude model (src/claude/models.ts CURRENT_MODELS)`;
  const gone = retirements.find((r) => r.model === id && r.retires <= now.toISOString().slice(0, 10));
  if (gone) return `${id} retired on ${gone.retires} (${gone.notice})`;
  if (!allowed.includes(id)) return `${id} is not on this run's list of models (${allowed.join(", ") || "none"})`;
  return null;
}

/** Whether `served` is `asked` itself or a dated alias of it (`asked`, a hyphen and an eight-digit date, YYYYMMDD). */
export function sameModel(asked: string, served: string): boolean {
  return served === asked || (served.startsWith(`${asked}-`) && /^\d{8}$/.test(served.slice(asked.length + 1)));
}

/**
 * Why the answer of `served` may not be used, or null when it may. 2 Dec (money-path review, should-fix 4): the model that
 * answered must be the model asked for, or a dated alias of it, and that model must be on the evaluated list (`allowed`;
 * a benchmark passes the models it measures). Another evaluated model's answer is not used either: each path was
 * evaluated with the model it asks for.
 */
export function unexpectedModel(asked: string, served: string, allowed: readonly string[] = EVALUATED_MODELS): string | null {
  if (sameModel(asked, served)) {
    if (allowed.includes(asked) || allowed.includes(served)) return null;
    return served === asked ? `${served} is not an evaluated model` : `${served} answered, ${asked} was asked, and ${asked} is not an evaluated model`;
  }
  if (!allowed.includes(served)) return `${served} answered, ${asked} was asked, and ${served} is not an evaluated model`;
  return `${served} answered, ${asked} was asked: an answer from a model other than the one asked for is not used`;
}

const STAND_IN = Symbol.for("purser.stand-in-client");
/**
 * Marks a client built in code to play the model on purpose (the hostile script, the always-pay script, the nightly
 * stand-in, the dry run's stand-in): its answers name the script, not a model, and are taken as the script's. A client
 * that talks to Anthropic is never marked, so its answers are held to the evaluated list.
 */
export function markStandIn<T extends object>(client: T): T {
  Object.defineProperty(client, STAND_IN, { value: true, enumerable: false });
  return client;
}
export const isStandIn = (client: unknown): boolean => !!client && typeof client === "object" && (client as Record<symbol, unknown>)[STAND_IN] === true;

/**
 * A model in Claude's place on the agents' own loop (1 Jan 2027: one of Azure's, src/azure/agents.ts): its one name, the list
 * it has to be on, and what its tokens cost. The loop then asks for it by that name and no other, holds the answer to it, and
 * writes it down: no run of such a model ever carries Claude's name.
 */
export interface OwnModel {
  id: string; evaluated: readonly string[];
  /** What a call took, and the most one can take for so many characters sent, in micro-USD. */
  cost(u: { input: number; output: number }): number; worst(maxTokens: number, chars: number): number;
}
const OWN = Symbol.for("purser.own-model");
export function markOwnModel<T extends object>(client: T, own: OwnModel): T {
  Object.defineProperty(client, OWN, { value: own, enumerable: false });
  return client;
}
export const ownModelOf = (client: unknown): OwnModel | null => (client && typeof client === "object" ? (client as Record<symbol, OwnModel | undefined>)[OWN] ?? null : null);
