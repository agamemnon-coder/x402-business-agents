// The Vercel AI SDK adapter (purser-client/ai-sdk): a tool in the AI SDK's shape ({ description, inputSchema, execute })
// whose call is filed in Purser as a proposal for the CFO's approval, never paid and never approved (./guard.ts). No
// dependency on "ai": the tool is typed by its shape, and its input schema is the AI SDK's schema object made from
// PAYMENT_INPUT_SCHEMA (the same marker "ai"'s jsonSchema() sets), or yours when you pass `jsonSchema` from "ai".
//
//   import { withPurserGuard } from "purser-client/ai-sdk";
//   const tools = { propose_invoice_payment: withPurserGuard({ purser: Purser.fromEnv(), wait: { timeoutMs: 60_000 } }) };
//
// Or wrap your own payment tool: its description and input schema stay, its execute is never called, and each call
// is proposed instead (toPayment maps its input to invoice_id, amount or amount_cents, and currency).

import { createPaymentGuard, guardedPropose, type GuardOptions, type GuardResult, type ToPayment } from "./guard.js";

export { PAYMENT_INPUT_SCHEMA, type GuardOptions, type GuardResult, type WaitOptions } from "./guard.js";

/** What the AI SDK passes an execute as its second argument (the part this adapter reads). */
export interface AiSdkToolCallOptions { toolCallId?: string; abortSignal?: AbortSignal }

/**
 * The AI SDK's tool shape: inputSchema (AI SDK 5 and later) and parameters (AI SDK 4) carry the same schema object.
 * It is opaque, and typed `never` because the AI SDK keys its schema type by a symbol private to its module: so typed,
 * it is accepted as the SDK's FlexibleSchema whatever its version (at run time it is the object jsonSchema() makes).
 */
export interface AiSdkTool<INPUT = unknown> {
  description: string;
  inputSchema: never;
  parameters: never;
  execute: (input: INPUT, options?: AiSdkToolCallOptions) => Promise<GuardResult>;
}

/**
 * "ai"'s jsonSchema(), when you pass it. It is called as jsonSchema(PAYMENT_INPUT_SCHEMA, { validate }); its parameters
 * are typed `never` so that "ai"'s own signature (JSONSchema7, its generics) is accepted whatever its version.
 */
export type JsonSchemaFactory = (schema: never, options?: never) => unknown;
type Validate = (value: unknown) => { success: true; value: unknown };

export interface AiSdkGuardOptions extends GuardOptions {
  /** jsonSchema from "ai", to make the input schema with your installed version; a structurally equal one without it. */
  jsonSchema?: JsonSchemaFactory;
  /** When wrapping your own tool: maps its input to the guard's. */
  toPayment?: ToPayment;
}

const SCHEMA = Symbol.for("vercel.ai.schema");
const VALIDATOR = Symbol.for("vercel.ai.validator");

/**
 * The schema object the AI SDK takes, as "ai"'s jsonSchema() makes it. Its validate accepts any value: the guard parses
 * the input itself and answers a refusal the model can read, instead of an error the SDK throws.
 */
function schemaOf(json: object, factory?: JsonSchemaFactory): unknown {
  const validate: Validate = (value) => ({ success: true, value });
  if (factory) return (factory as unknown as (schema: object, options: { validate: Validate }) => unknown)(json, { validate });
  return { [SCHEMA]: true, [VALIDATOR]: true, _type: undefined, jsonSchema: json, validate };
}

/** A new tool that proposes an invoice's payment in Purser. */
export function withPurserGuard(options: AiSdkGuardOptions): AiSdkTool;
/** Your payment tool, wrapped: the same description and input schema; each call is proposed in Purser, never executed. */
export function withPurserGuard<T extends { description?: string; inputSchema?: unknown; parameters?: unknown }>(tool: T, options: AiSdkGuardOptions): Omit<T, "execute"> & Pick<AiSdkTool, "execute">;
export function withPurserGuard(a: AiSdkGuardOptions | { description?: string; inputSchema?: unknown; parameters?: unknown }, b?: AiSdkGuardOptions): unknown {
  const wrapping = b !== undefined;
  const o = (wrapping ? b : a) as AiSdkGuardOptions;
  const guard = createPaymentGuard(o);
  const propose = guardedPropose(guard, o.toPayment);
  const execute = (input: unknown, call?: AiSdkToolCallOptions): Promise<GuardResult> => propose(input, call?.abortSignal ? { signal: call.abortSignal } : {});
  if (wrapping) {
    // Your tool's own execute is dropped, never called: every call is proposed.
    const own: Record<string, unknown> = { ...(a as object) };
    delete own.execute;
    return { ...own, execute };
  }
  const schema = schemaOf(guard.parameters, o.jsonSchema) as never;
  return { description: guard.description, inputSchema: schema, parameters: schema, execute } satisfies AiSdkTool;
}
