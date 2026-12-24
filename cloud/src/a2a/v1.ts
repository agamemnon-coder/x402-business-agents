// A2A 1.0 beside 0.3 (docs/integrations/a2a.md): a pure translation, no request, no database. The endpoints keep one handler,
// in 0.3's words; a 1.0 request is put into those words, and the answer back into 1.0's. So a task cannot say one thing
// in one version and another in the other: there is one task, and two spellings of it.
//
// Read at its source: specification 1.0.0 (a2a-protocol.org/latest/specification) and a2a.proto (package lf.a2a.v1).
// The sections named below are that document's. In short, what changed since 0.3: the A2A-Version header (3.6), the
// methods' names (9.4), a Part known by its member instead of `kind` (A.2.1), enums in their ProtoJSON names (5.5),
// SendMessage answered by { task } or { message } (3.1.1), errors with an array of typed details (9.5), and the card (4.4).
//
// Everything that comes in is untrusted: parsed with zod, held to a size and a depth, unknown fields left out (5.7), and
// never echoed in a refusal. Nothing here approves, proposes or pays.
import { z } from "zod";

export type A2aVersion = "0.3" | "1.0";
/** The versions spoken here, newest first: Major.Minor, no patch number (3.6). */
export const A2A_VERSIONS: readonly A2aVersion[] = ["1.0", "0.3"];
const VERSION_NAME = "A2A-Version";

/** JSON-RPC's own codes and A2A's (5.4, 9.5). */
export const V1_ERRORS = {
  parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603,
  taskNotFound: -32001, taskNotCancelable: -32002, pushNotSupported: -32003, unsupportedOperation: -32004,
  contentTypeNotSupported: -32005, invalidAgentResponse: -32006, extendedCardNotConfigured: -32007, extensionRequired: -32008, versionNotSupported: -32009,
} as const;
/** The reason of A2A's own errors: the error's name in UPPER_SNAKE_CASE without "Error" (9.5, 10.6). */
const A2A_REASONS: Record<number, string> = {
  [-32001]: "TASK_NOT_FOUND", [-32002]: "TASK_NOT_CANCELABLE", [-32003]: "PUSH_NOTIFICATION_NOT_SUPPORTED", [-32004]: "UNSUPPORTED_OPERATION",
  [-32005]: "CONTENT_TYPE_NOT_SUPPORTED", [-32006]: "INVALID_AGENT_RESPONSE", [-32007]: "EXTENDED_AGENT_CARD_NOT_CONFIGURED", [-32008]: "EXTENSION_SUPPORT_REQUIRED", [-32009]: "VERSION_NOT_SUPPORTED",
};
const RPC_REASONS: Record<number, string> = { [-32700]: "PARSE_ERROR", [-32600]: "INVALID_REQUEST", [-32601]: "METHOD_NOT_FOUND", [-32602]: "INVALID_PARAMS", [-32603]: "INTERNAL_ERROR" };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
type RpcId = string | number | null;
interface ErrorDetail { "@type": string; [k: string]: unknown }
interface V1ErrorBody { jsonrpc: "2.0"; id: RpcId; error: { code: number; message: string; data: ErrorDetail[] } }
/** A JSON-RPC request in the words the present handler reads (0.3). */
export interface V03Request { jsonrpc: "2.0"; id: string | number; method: string; params?: Obj }
/** A JSON-RPC error as the present handler gives it: a code, a sentence and, at POST /v1/a2a, a stable word. */
export interface V03Error { code: number; message: string; data?: unknown }

/** A 1.0 request refused before any handler reads it. `fields`: the paths that did not fit, never what they held. */
export class V1Refused extends Error {
  constructor(readonly code: number, message: string, readonly o: { id?: RpcId; fields?: { field: string; description: string }[] } = {}) { super(message); this.name = "V1Refused"; }
}

// --- The version (3.6) ----------------------------------------------------------------------------------------------

/**
 * The version a request asks for: the A2A-Version header or, instead, the request parameter of that name (3.6.1). None, or an
 * empty one, is 0.3 (3.6.2). A patch number does not count (3.6). Anything else, and a header and a parameter that
 * disagree, is not a version spoken here: the caller answers versionRefusal, never a guess.
 */
export function askedVersion(req: Pick<Request, "headers" | "url">): { ok: true; version: A2aVersion } | { ok: false } {
  const asked = [req.headers.get(VERSION_NAME) ?? "", ...new URL(req.url).searchParams.getAll(VERSION_NAME)].filter((v) => v !== "");
  if (asked.length === 0) return { ok: true, version: "0.3" };
  const read = asked.map((v) => A2A_VERSIONS.find((known) => v.length <= 20 && /^(\d+\.\d+)(?:\.\d+)?$/.exec(v)?.[1] === known));
  const version = read[0];
  return version !== undefined && asked.length <= 2 && read.every((v) => v === version) ? { ok: true, version } : { ok: false };
}

const errorInfo = (code: number, word: string | null, metadata: Record<string, string> = {}): ErrorDetail => ({
  "@type": "type.googleapis.com/google.rpc.ErrorInfo",
  reason: A2A_REASONS[code] ?? word?.toUpperCase() ?? RPC_REASONS[code] ?? "ERROR",
  // The protocol's own errors are its own; the words Purser adds (a rate limit, an invoice not taken) say so.
  domain: A2A_REASONS[code] ? "a2a-protocol.org" : "purser",
  metadata: { ...(word ? { code: word } : {}), ...metadata },
});

/** VersionNotSupportedError (3.3.2, 5.4): which versions are spoken, never the one that was sent. */
export function versionRefusal(id: RpcId): V1ErrorBody {
  const code = V1_ERRORS.versionNotSupported;
  return { jsonrpc: "2.0", id, error: { code, message: `this A2A version is not spoken here: send ${VERSION_NAME}: ${A2A_VERSIONS.join(" or ")} (none is read as 0.3)`, data: [errorInfo(code, null, { supportedVersions: A2A_VERSIONS.join(", ") })] } };
}

/** An error in 1.0's shape (9.5): the same code and sentence, its details an array of typed objects. */
export function errorToV1(id: RpcId, e: V03Error | V1Refused): V1ErrorBody {
  if (e instanceof V1Refused) {
    const fields = e.o.fields ?? [];
    return { jsonrpc: "2.0", id, error: { code: e.code, message: e.message, data: [errorInfo(e.code, null), ...(fields.length ? [{ "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: fields }] : [])] } };
  }
  const word = isObj(e.data) && typeof e.data.code === "string" && /^[a-z0-9_]{1,60}$/.test(e.data.code) ? e.data.code : null;
  return { jsonrpc: "2.0", id, error: { code: e.code, message: e.message, data: [errorInfo(e.code, word)] } };
}

// --- States and roles (4.1.3, 4.1.5; ProtoJSON names, 5.5) ----------------------------------------------------------

const STATES = {
  submitted: "TASK_STATE_SUBMITTED", working: "TASK_STATE_WORKING", completed: "TASK_STATE_COMPLETED", failed: "TASK_STATE_FAILED",
  canceled: "TASK_STATE_CANCELED", "input-required": "TASK_STATE_INPUT_REQUIRED", rejected: "TASK_STATE_REJECTED", "auth-required": "TASK_STATE_AUTH_REQUIRED",
} as const;
type State03 = keyof typeof STATES;
type State1 = (typeof STATES)[State03];
const STATE_NAMES = Object.entries(STATES) as [State03, State1][];
/** An answer of Purser's own that has no 1.0 shape: a fault here, never passed on half translated. */
const untold = (what: string): Error => new Error(`a2a: ${what} has no shape in the other version`);
function stateToV1(s: unknown): State1 {
  const found = STATE_NAMES.find(([a]) => a === s);
  if (!found) throw untold("a task state");
  return found[1];
}
function stateToV03(s: unknown): State03 {
  const found = STATE_NAMES.find(([, b]) => b === s);
  if (!found) throw untold("a task state");
  return found[0];
}

// --- Parts, messages, artifacts and tasks, both ways ------------------------------------------------------------------

const copied = (from: Obj, names: readonly string[]): Obj => Object.fromEntries(names.filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));
const list = (v: unknown): Obj[] => { if (!Array.isArray(v) || !v.every(isObj)) throw untold("a list"); return v; };

/** A 0.3 part as 1.0 has it: its member says what it is (4.1.6, A.2.1). */
export function partToV1(p: Obj): Obj {
  const more = copied(p, ["metadata"]);
  if (p.kind === "text") return { text: p.text, ...more };
  if (p.kind === "data") return { data: p.data, mediaType: "application/json", ...more };
  if (p.kind === "file" && isObj(p.file)) {
    const f = p.file;
    return { ...(f.bytes !== undefined ? { raw: f.bytes } : { url: f.uri }), ...(f.name !== undefined ? { filename: f.name } : {}), ...(f.mimeType !== undefined ? { mediaType: f.mimeType } : {}), ...more };
  }
  throw untold("a part");
}
/** A 1.0 part as 0.3 has it. */
export function partToV03(p: Obj): Obj {
  const more = copied(p, ["metadata"]);
  if (p.text !== undefined) return { kind: "text", text: p.text, ...more };
  if (p.data !== undefined) return { kind: "data", data: p.data, ...more };
  if (p.raw !== undefined || p.url !== undefined) return { kind: "file", file: { ...(p.filename !== undefined ? { name: p.filename } : {}), ...(p.mediaType !== undefined ? { mimeType: p.mediaType } : {}), ...(p.raw !== undefined ? { bytes: p.raw } : { uri: p.url }) }, ...more };
  throw untold("a part");
}

const MESSAGE_FIELDS = ["messageId", "contextId", "taskId", "metadata", "extensions", "referenceTaskIds"] as const;
export const messageToV1 = (m: Obj): Obj => ({ ...copied(m, MESSAGE_FIELDS), role: m.role === "agent" ? "ROLE_AGENT" : "ROLE_USER", parts: list(m.parts).map(partToV1) });
export const messageToV03 = (m: Obj): Obj => ({ kind: "message", ...copied(m, MESSAGE_FIELDS), role: m.role === "ROLE_AGENT" ? "agent" : "user", parts: list(m.parts).map(partToV03) });

type Turn = { part: (p: Obj) => Obj; message: (m: Obj) => Obj; state: (s: unknown) => string };
const TO_V1: Turn = { part: partToV1, message: messageToV1, state: stateToV1 };
const TO_V03: Turn = { part: partToV03, message: messageToV03, state: stateToV03 };
function turnTask(t: Obj, to: Turn): Obj {
  if (!isObj(t.status)) throw untold("a task");
  const s = t.status;
  return {
    ...copied(t, ["id", "contextId"]),
    status: { state: to.state(s.state), ...copied(s, ["timestamp"]), ...(isObj(s.message) ? { message: to.message(s.message) } : {}) },
    ...(t.artifacts !== undefined ? { artifacts: list(t.artifacts).map((a) => ({ ...copied(a, ["artifactId", "name", "description", "metadata", "extensions"]), parts: list(a.parts).map(to.part) })) } : {}),
    ...(t.history !== undefined ? { history: list(t.history).map(to.message) } : {}),
    ...copied(t, ["metadata"]),
  };
}
export const taskToV1 = (t: Obj): Obj => turnTask(t, TO_V1);
export const taskToV03 = (t: Obj): Obj => ({ kind: "task", ...turnTask(t, TO_V03) });

// --- A 1.0 request, in the present handler's words --------------------------------------------------------------------

/** Deep enough for every skill (an invoice's lines are four down); a document nested past it is refused, not walked. */
const MAX_DEPTH = 24;
function tooDeep(v: unknown): boolean {
  let level: unknown[] = [v];
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_DEPTH) return true;
    level = level.flatMap((x) => (typeof x === "object" && x !== null ? Object.values(x) : []));
  }
  return false;
}

const Id = z.union([z.string().max(200), z.number().int()]);
const Envelope = z.object({ jsonrpc: z.literal("2.0"), id: Id, method: z.string().max(100), params: z.unknown().optional() });
/** The card names no tenant for any interface (4.4.6), so a request names none: one here never picks a company. */
const NoTenant = z.literal("", "this agent's interfaces name no tenant").optional();
const TaskRef = z.string().min(1).max(200);
const HistoryLength = z.number().int().min(0).max(2_147_483_647).optional();
/**
 * What only 0.3 has. 5.7 lets an unknown field be passed over; this one is known, and means the body was written for the
 * other version: a message in both shapes is refused, so no reader of it can take it for something else than Purser did.
 */
const Only03 = z.never("a field of A2A 0.3: send the request in one version's shape, and name that version in A2A-Version").optional();
const PartIn = z.object({ kind: Only03, text: z.string().max(2000).optional(), data: z.unknown().optional(), raw: z.unknown().optional(), url: z.unknown().optional(), mediaType: z.string().max(100).optional() })
  .refine((p) => [p.text, p.data, p.raw, p.url].filter((x) => x !== undefined).length === 1, "a part has exactly one of text, data, raw and url");
const SendIn = z.object({
  tenant: NoTenant,
  message: z.object({ kind: Only03, messageId: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/, "1 to 128 letters, digits, dots, dashes, colons or underscores"), role: z.literal("ROLE_USER"), contextId: z.string().max(200).optional(), taskId: z.string().max(200).optional(), parts: z.array(PartIn).min(1).max(4) }),
  // acceptedOutputModes and returnImmediately ask for nothing this agent does otherwise: every answer is application/json,
  // and it comes at once (docs/integrations/a2a-quickstart.md, step 3, says what that means for 3.2.2). A push config in it is a real ask.
  configuration: z.object({ historyLength: HistoryLength, taskPushNotificationConfig: z.unknown().optional() }).optional(),
});
const TaskIn = z.object({ tenant: NoTenant, id: TaskRef, historyLength: HistoryLength });
const ListIn = z.object({
  tenant: NoTenant, contextId: z.string().max(200).optional(), status: z.enum(["TASK_STATE_UNSPECIFIED", ...STATE_NAMES.map(([, b]) => b)]).optional(),
  pageSize: z.number().int().min(1).max(100).optional(), pageToken: z.string().max(400).optional(), historyLength: HistoryLength,
  statusTimestampAfter: z.iso.datetime({ offset: true }).max(40).optional(), includeArtifacts: z.boolean().optional(),
});
const PushIn = z.object({ pushNotificationConfig: Only03, tenant: NoTenant, id: z.string().max(100).optional(), taskId: TaskRef, url: z.string().min(1).max(2000), token: z.string().max(500).optional(), authentication: z.object({ scheme: z.string().max(40), credentials: z.string().max(2000).optional() }).optional() });
const PushRefIn = z.object({ tenant: NoTenant, taskId: TaskRef, id: z.string().min(1).max(100) });
const PushListIn = z.object({ tenant: NoTenant, taskId: TaskRef, pageSize: z.number().int().min(0).optional(), pageToken: z.string().max(400).optional() });
const CardIn = z.object({ tenant: NoTenant });

/** zod's findings as BadRequest's (9.5): where, and what is asked for there. The value sent is never repeated. */
function refusedFields(e: z.ZodError): { field: string; description: string }[] {
  return e.issues.slice(0, 5).map((i) => ({ field: i.path.map(String).join(".").replace(/[^\w.-]/g, "?").slice(0, 80) || "params", description: i.code === "unrecognized_keys" ? "a field this method does not take" : i.message.slice(0, 160) }));
}
function read<T>(schema: z.ZodType<T>, params: unknown): T {
  const r = schema.safeParse(params ?? {});
  if (r.success) return r.data;
  const fields = refusedFields(r.error);
  throw new V1Refused(V1_ERRORS.invalidParams, `the params do not fit: ${fields.slice(0, 3).map((f) => `${f.field}: ${f.description}`).join("; ")}`, { fields });
}
const historyOf = (n: number | undefined): Obj => (n === undefined ? {} : { historyLength: Math.min(n, 100) });

/** What the skills read (the card's defaultInputModes): text and JSON. A file, or another type, is -32005 (3.3.2). */
function takesPart(p: z.infer<typeof PartIn>): Obj {
  const type = (p.mediaType ?? "").split(";")[0]!.trim().toLowerCase();
  if (p.text !== undefined && ["", "text/plain"].includes(type)) return { kind: "text", text: p.text };
  if (p.data !== undefined && ["", "application/json"].includes(type)) return { kind: "data", data: p.data };
  throw new V1Refused(V1_ERRORS.contentTypeNotSupported, "this agent reads text/plain and application/json parts only: no file, no address to fetch, no other media type");
}

/** One method: its name in 0.3, and its params there. `taskId`: the task a message says it goes to (3.4.2). */
interface Turned { method: string; params?: Obj; taskId?: string; contextId?: string }
const METHODS = {
  SendMessage: (raw: unknown): Turned => {
    const p = read(SendIn, raw), m = p.message;
    if (p.configuration?.taskPushNotificationConfig !== undefined) throw new V1Refused(V1_ERRORS.invalidParams, "send the message first, then make its push notification with CreateTaskPushNotificationConfig: its address has to answer a challenge. Nothing was filed", { fields: [{ field: "configuration.taskPushNotificationConfig", description: "not taken together with a message" }] });
    // 3.4.1: a context the agent cannot take on is refused, never swapped for one of ours. A task's own comes with it.
    if (m.contextId && !m.taskId) throw new V1Refused(V1_ERRORS.invalidParams, "this agent makes the contextId itself: send a new message without one. Nothing was filed", { fields: [{ field: "message.contextId", description: "made by this agent" }] });
    return {
      method: "message/send", ...(m.taskId ? { taskId: m.taskId, ...(m.contextId ? { contextId: m.contextId } : {}) } : {}),
      params: { message: { kind: "message", role: "user", messageId: m.messageId, parts: m.parts.map(takesPart) } },
    };
  },
  GetTask: (raw: unknown): Turned => { const p = read(TaskIn, raw); return { method: "tasks/get", params: { id: p.id, ...historyOf(p.historyLength) } }; },
  CancelTask: (raw: unknown): Turned => ({ method: "tasks/cancel", params: { id: read(TaskIn, raw).id } }),
  ListTasks: (raw: unknown): Turned => {
    const { status, historyLength, ...p } = read(ListIn, raw);
    return { method: "tasks/list", params: { ...copied(p, ["contextId", "pageSize", "pageToken", "statusTimestampAfter", "includeArtifacts"]), ...historyOf(historyLength), ...(status && status !== "TASK_STATE_UNSPECIFIED" ? { status: stateToV03(status) } : {}) } };
  },
  CreateTaskPushNotificationConfig: (raw: unknown): Turned => {
    const p = read(PushIn, raw);
    return { method: "tasks/pushNotificationConfig/set", params: { taskId: p.taskId, pushNotificationConfig: { ...copied(p, ["url", "token"]), ...(p.id ? { id: p.id } : {}), ...(p.authentication ? { authentication: { schemes: [p.authentication.scheme], ...copied(p.authentication, ["credentials"]) } } : {}) } } };
  },
  GetTaskPushNotificationConfig: (raw: unknown): Turned => { const p = read(PushRefIn, raw); return { method: "tasks/pushNotificationConfig/get", params: { id: p.taskId, pushNotificationConfigId: p.id } }; },
  ListTaskPushNotificationConfigs: (raw: unknown): Turned => ({ method: "tasks/pushNotificationConfig/list", params: { id: read(PushListIn, raw).taskId } }),
  DeleteTaskPushNotificationConfig: (raw: unknown): Turned => { const p = read(PushRefIn, raw); return { method: "tasks/pushNotificationConfig/delete", params: { id: p.taskId, pushNotificationConfigId: p.id } }; },
  GetExtendedAgentCard: (raw: unknown): Turned => { read(CardIn, raw); return { method: "agent/getAuthenticatedExtendedCard" }; },
  SendStreamingMessage: (): Turned => { throw new V1Refused(V1_ERRORS.unsupportedOperation, "streaming is not offered (capabilities.streaming: false): use SendMessage and GetTask"); },
  SubscribeToTask: (): Turned => { throw new V1Refused(V1_ERRORS.unsupportedOperation, "streaming is not offered (capabilities.streaming: false): use GetTask"); },
} as const;
export type V1Method = keyof typeof METHODS;

export interface V1Request { id: string | number; method: V1Method; v03: V03Request; taskId: string | null; contextId?: string }

/** The request's id, when it can be read at all: a refusal answers to it. */
export function idOf(text: string): RpcId {
  try { const id = Id.safeParse((JSON.parse(text) as { id?: unknown } | null)?.id); return id.success ? id.data : null; } catch { return null; }
}

/** A 1.0 request's text, read and put into 0.3's words; V1Refused (with the request's id) when it is not one. */
export function parseV1(text: string): V1Request {
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new V1Refused(V1_ERRORS.parse, "the body is not JSON", { id: null }); }
  const e = Envelope.safeParse(body);
  if (!e.success) throw new V1Refused(V1_ERRORS.invalidRequest, "one JSON-RPC 2.0 request: { jsonrpc: \"2.0\", id, method, params }", { id: idOf(text) });
  const { id, method, params } = e.data;
  try {
    if (tooDeep(params)) throw new V1Refused(V1_ERRORS.invalidRequest, `the request is nested deeper than ${MAX_DEPTH} levels`);
    if (!Object.hasOwn(METHODS, method)) throw new V1Refused(V1_ERRORS.methodNotFound, `no such method in A2A 1.0: ${Object.keys(METHODS).join(", ")}`);
    const name = method as V1Method;
    const { taskId, contextId, ...turned } = METHODS[name](params);
    return { id, method: name, v03: { jsonrpc: "2.0", id, ...turned }, taskId: taskId ?? null, ...(contextId ? { contextId } : {}) };
  } catch (x) {
    throw x instanceof V1Refused ? new V1Refused(x.code, x.message, { ...x.o, id }) : x;
  }
}

// --- The answer, in 1.0's words -----------------------------------------------------------------------------------------

/** A push config, flat in 1.0 (4.3.1), nested in 0.3. */
function pushToV1(c: Obj): Obj {
  const p = isObj(c.pushNotificationConfig) ? c.pushNotificationConfig : {};
  return { ...copied(p, ["id"]), ...copied(c, ["taskId"]), ...copied(p, ["url", "metadata"]) };
}

/** What a method answers in 1.0, from what the handler answered in 0.3's words. The card is ./card.ts's. */
export function resultToV1(method: Exclude<V1Method, "GetExtendedAgentCard">, result: unknown): Obj {
  if (method === "ListTaskPushNotificationConfigs") return { configs: list(result).map(pushToV1), nextPageToken: "" };
  if (method === "DeleteTaskPushNotificationConfig") return {};
  if (!isObj(result)) throw untold("this answer");
  if (method === "ListTasks") return { ...result, tasks: list(result.tasks).map(taskToV1) };
  if (method === "CreateTaskPushNotificationConfig" || method === "GetTaskPushNotificationConfig") return pushToV1(result);
  if (method !== "SendMessage") return taskToV1(result);
  return result.kind === "message" ? { message: messageToV1(result) } : { task: taskToV1(result) };
}
