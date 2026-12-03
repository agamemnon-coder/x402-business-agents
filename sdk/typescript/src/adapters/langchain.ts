// The LangChain and LangGraph adapter (purser-client/langchain): a structured tool whose call is filed in Purser as a
// proposal for the CFO's approval, never paid and never approved (./guard.ts). No dependency on "@langchain/core":
// pass its tool() (from "@langchain/core/tools"), and the adapter calls it with the guard's function, name, description
// and JSON Schema (pass `schema`, a zod object for example, for a version of tool() that takes no JSON Schema). The tool
// answers the guard's result as JSON text, which LangGraph's ToolNode and createReactAgent hand to the model.
//
//   import { tool } from "@langchain/core/tools";
//   import { withPurserGuard } from "purser-client/langchain";
//   const agent = createReactAgent({ llm, tools: [withPurserGuard({ purser: Purser.fromEnv(), tool })] });

import { createPaymentGuard, guardedPropose, type GuardOptions, type ToPayment } from "./guard.js";

export { PAYMENT_INPUT_SCHEMA, type GuardOptions, type GuardResult, type WaitOptions } from "./guard.js";

/** What LangChain passes a tool's function after the input (the part this adapter reads). */
export interface LangChainToolConfig { signal?: AbortSignal; [field: string]: unknown }

/** What the adapter gives "@langchain/core/tools"' tool(): the function, then the fields. */
export type LangChainToolFunc = (input: unknown, config?: LangChainToolConfig) => Promise<string>;
export interface LangChainToolFields { name: string; description: string; schema: unknown }

/**
 * "@langchain/core/tools"' tool(). It is called as tool(func, fields); its parameters are typed `never` so that
 * LangChain's own overloads and generics are accepted whatever its version, and TOOL is what it answers.
 */
export type LangChainToolFactory<TOOL = unknown> = (func: never, fields: never) => TOOL;

export interface LangChainGuardOptions<TOOL = unknown> extends GuardOptions {
  /** tool from "@langchain/core/tools". */
  tool: LangChainToolFactory<TOOL>;
  /** The input schema to give tool(): PAYMENT_INPUT_SCHEMA (a JSON Schema) by default. */
  schema?: unknown;
  /** When wrapping your own tool: maps its input to the guard's. */
  toPayment?: ToPayment;
}

/** A new tool that proposes an invoice's payment in Purser, made by your tool(). */
export function withPurserGuard<TOOL>(options: LangChainGuardOptions<TOOL>): TOOL;
/**
 * Your structured tool, wrapped: a new tool of the same name, description and schema, made by your tool(); each call
 * is proposed in Purser and your tool's own function is never called.
 */
export function withPurserGuard<TOOL>(tool: { name: string; description: string; schema?: unknown }, options: LangChainGuardOptions<TOOL>): TOOL;
export function withPurserGuard<TOOL>(a: LangChainGuardOptions<TOOL> | { name: string; description: string; schema?: unknown }, b?: LangChainGuardOptions<TOOL>): TOOL {
  const wrapping = b !== undefined;
  const o = (wrapping ? b : a) as LangChainGuardOptions<TOOL>;
  if (typeof o.tool !== "function") throw new Error('withPurserGuard needs tool from "@langchain/core/tools"');
  const guard = createPaymentGuard(o);
  const propose = guardedPropose(guard, o.toPayment);
  const func: LangChainToolFunc = async (input, config) =>
    JSON.stringify(await propose(input, config?.signal ? { signal: config.signal } : {}));
  const own = wrapping ? (a as { name: string; description: string; schema?: unknown }) : null;
  const fields: LangChainToolFields = {
    name: own?.name ?? guard.name,
    description: own?.description ?? guard.description,
    schema: o.schema ?? own?.schema ?? guard.parameters,
  };
  return (o.tool as (f: LangChainToolFunc, x: LangChainToolFields) => TOOL)(func, fields);
}
