// The models Purser has evaluated (docs/evals/manifest.json, written by the eval scripts): the only models whose answer
// a decision path uses. The agents (src/agents/loop.ts) and the reader (src/claude/reader.ts) ask for one model and send
// no server-side fallback, so Anthropic does not route a request to another model; the model that answered (res.model)
// is still checked here, and an answer from a model other than the one asked for (or a dated alias of it), or off the
// list, is not used: the caller writes claude.model_unexpected
// and code's fallback decides, labelled. Worker-safe (the cloud's engine reads through the reader).

/** The models an eval in docs/evals/ has measured on Purser's own cases, and that the product may ask for. */
export const EVALUATED_MODELS: readonly string[] = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];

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
