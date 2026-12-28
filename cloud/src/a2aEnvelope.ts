// The JSON-RPC 2.0 envelope of both A2A addresses (24 Dec 2026; POST /v1/agents/a2a, ./agentPassRoutes.ts, and POST
// /v1/a2a, ./a2aCounterparty.ts). A body that does not read is answered as JSON-RPC asks, with HTTP 200 and the caller's
// own id when it can be read, so a standard client reads why instead of seeing a bare 400. A body that is too large or not
// sent as JSON at all is still refused by HTTP before it is read. Nothing here files, proposes or pays.
import { z } from "zod";
import { BadRequest } from "./read.js";

/** A2A 0.3's own error codes (JSON-RPC 2.0 -32000 to -32099), and the standard ones used here. notTaken: JSON-RPC's server error. */
export const A2A_ERRORS = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, notTaken: -32000, taskNotFound: -32001, taskNotCancelable: -32002, pushNotSupported: -32003, unsupportedOperation: -32004 } as const;

const Id = z.union([z.string().max(200), z.number().int()]);
export const RpcEnvelope = z.object({ jsonrpc: z.literal("2.0"), id: Id, method: z.string().max(100), params: z.unknown().optional() }).strict();
export type RpcRequest = z.infer<typeof RpcEnvelope>;

export const PARSE_WORDS = "The body is not JSON. Send one JSON-RPC 2.0 request; nothing was filed.";
export const ENVELOPE_WORDS = "Send one JSON-RPC 2.0 request: { jsonrpc: \"2.0\", id, method, params }; nothing was filed.";
export const NO_TASK_WORDS = "No such task for this key.";

export const rpcError = (id: string | number | null, code: number, word: string, message: string, data: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, error: { code, message, data: { code: word, ...data } } });

/** One request read from the body, or the JSON-RPC error that says why it does not read. */
export async function readRpc<C>(kit: { body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }, c: C, maxBytes: number): Promise<{ ask: RpcRequest } | { refused: ReturnType<typeof rpcError> }> {
  let sent: unknown;
  try { sent = await kit.body(c, z.unknown(), maxBytes); } catch (e) {
    // The router's own reader (./app.ts body) says this one sentence for text that does not parse; its size refusal stays HTTP's.
    if (e instanceof BadRequest && e.message === "the body is not JSON") return { refused: rpcError(null, A2A_ERRORS.parse, "parse_error", PARSE_WORDS) };
    throw e;
  }
  const r = RpcEnvelope.safeParse(sent);
  if (r.success) return { ask: r.data };
  const id = sent && typeof sent === "object" && !Array.isArray(sent) ? Id.safeParse((sent as { id?: unknown }).id) : null;
  return { refused: rpcError(id?.success ? id.data : null, A2A_ERRORS.invalidRequest, "invalid_request", ENVELOPE_WORDS) };
}
