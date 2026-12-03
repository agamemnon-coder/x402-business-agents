// The OpenAI Agents SDK adapter (purser-client/openai-agents): a function tool whose call is filed in Purser as a
// proposal for the CFO's approval, never paid and never approved (./guard.ts). No dependency on "@openai/agents": pass
// its tool() and the adapter calls it with a strict JSON Schema; without it, the adapter answers a function tool of the
// SDK's shape ({ type: "function", name, description, parameters, strict, invoke, needsApproval, isEnabled }).
//
//   import { tool } from "@openai/agents";
//   import { withPurserGuard } from "purser-client/openai-agents";
//   const agent = new Agent({ name: "AP", tools: [withPurserGuard({ purser: Purser.fromEnv(), tool })] });
//
// needsApproval stays false: the SDK's own human-in-the-loop step is not the approval here. The CFO's passkey over the
// exact terms, in Purser Cloud, is the only approval, and nothing this tool does stands in for it.

import { createPaymentGuard, guardedPropose, type GuardOptions, type GuardResult, type PaymentInputSchema, type ToPayment } from "./guard.js";

export { PAYMENT_INPUT_SCHEMA, type GuardOptions, type GuardResult, type WaitOptions } from "./guard.js";

/** What the SDK passes a tool's invoke or execute after the input (the part this adapter reads). */
export interface OpenAiToolDetails { signal?: AbortSignal; [field: string]: unknown }

/** The SDK's function tool, by its shape. */
export interface OpenAiFunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: PaymentInputSchema;
  strict: boolean;
  invoke: (runContext: unknown, input: string, details?: OpenAiToolDetails) => Promise<string>;
  needsApproval: (...args: unknown[]) => Promise<boolean>;
  isEnabled: (...args: unknown[]) => Promise<boolean>;
  [field: string]: unknown;
}

/** What the adapter gives "@openai/agents"' tool(). */
export interface OpenAiToolDefinition {
  name: string;
  description: string;
  parameters: PaymentInputSchema;
  strict: true;
  execute: (input: unknown, runContext?: unknown, details?: OpenAiToolDetails) => Promise<GuardResult>;
}

/**
 * "@openai/agents"' tool(), when you pass it. It is called with an OpenAiToolDefinition; its parameter is typed `never`
 * so that the SDK's own generic signature is accepted whatever its version.
 */
export type OpenAiToolFactory = (definition: never) => unknown;

export interface OpenAiGuardOptions extends GuardOptions {
  /** tool from "@openai/agents"; without it, a function tool of the SDK's shape. */
  tool?: OpenAiToolFactory;
  /** When wrapping your own tool: maps its input to the guard's. */
  toPayment?: ToPayment;
}

/** The SDK passes a function tool its input as JSON text: anything else is refused by the guard, not thrown. */
function parsed(input: string): unknown {
  try { return JSON.parse(input); } catch { return null; }
}

/** A new tool that proposes an invoice's payment in Purser: tool()'s answer with `tool`, else an OpenAiFunctionTool. */
export function withPurserGuard(options: OpenAiGuardOptions): OpenAiFunctionTool;
/** Your function tool, wrapped: the same name, description and parameters; each call is proposed in Purser, never run. */
export function withPurserGuard<T extends { type: "function"; name: string; invoke: unknown }>(tool: T, options: OpenAiGuardOptions): T;
export function withPurserGuard(a: OpenAiGuardOptions | { type: "function"; name: string; invoke: unknown }, b?: OpenAiGuardOptions): unknown {
  const wrapping = b !== undefined;
  const o = (wrapping ? b : a) as OpenAiGuardOptions;
  const guard = createPaymentGuard(o);
  const propose = guardedPropose(guard, o.toPayment);
  const invoke = async (_runContext: unknown, input: string, details?: OpenAiToolDetails): Promise<string> =>
    JSON.stringify(await propose(parsed(input), details?.signal ? { signal: details.signal } : {}));
  if (wrapping) return { ...(a as object), invoke };
  if (o.tool) {
    const definition: OpenAiToolDefinition = {
      name: guard.name, description: guard.description, parameters: guard.parameters, strict: true,
      execute: (input, _runContext, details) => propose(input, details?.signal ? { signal: details.signal } : {}),
    };
    return (o.tool as (d: OpenAiToolDefinition) => unknown)(definition);
  }
  return {
    type: "function", name: guard.name, description: guard.description, parameters: guard.parameters, strict: true, invoke,
    needsApproval: async () => false, isEnabled: async () => true,
  } satisfies OpenAiFunctionTool;
}
