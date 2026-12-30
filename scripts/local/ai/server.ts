// A program on this computer that runs models, in the two languages these programs speak. What a model can do is asked, never
// guessed from its name: whether it calls tools, sees pictures, and can be told not to think out loud.
//   Ollama          its own API: docs.ollama.com/api/tags, /api-reference/show-model-details (capabilities, thinking.values),
//                   /api/chat (format takes a JSON schema; think; keep_alive; options num_ctx, num_predict), /api/errors, and
//                   /context-length: a prompt that is longer than the context is cut without an error, and the default is 4,096
//   OpenAI's form   LM Studio and others: lmstudio.ai/docs/developer/openai-compat (models, chat/completions, structured-output)
//                   and /docs/developer/rest/list for what LM Studio's models can do
// All read on 30 December 2026. Ollama 0.40.26 was asked for real; the other form only by a stand-in (test/fakes/localAi.ts).
import { z } from "zod";
import { AiFailed, askHere, type Resolve } from "./loopback.js";

export interface Model {
  name: string;
  /** Calls tools; one that does not chooses from a list instead (./ask.ts). null: the program does not say. */
  tools: boolean | null;
  /** Sees pictures: it can read a scan. */
  vision: boolean;
  /** Thinks before it answers. "off": it can be told not to; "always": it cannot, so it gets more time and room; "no": it does not. */
  thinks: "off" | "always" | "no";
  /** The most tokens it can hold, where that is said. */
  context: number | null;
  /** In words: "4.0B". */
  size: string | null;
}
/** Which language a program speaks, and where. */
export interface Program { kind: "ollama" | "openai"; base: string }
export interface Found extends Program { models: Model[]; /** Models in its list that run at another company, not here: never offered. */ away: string[] }
/** The model a person chose. `threads`: how many of the computer's cores Ollama may use for it. */
export interface Chosen extends Program { model: Model; threads?: number }

export interface Message { role: "system" | "user" | "assistant" | "tool"; content: string; /** Pictures, as PNG or JPEG in base64. */ images?: string[]; calls?: Call[]; /** With role tool: whose answer this is. */ of?: { id: string; name: string } }
export interface Call { id: string; name: string; args: unknown }
export interface Tool { name: string; description: string; parameters: Record<string, unknown> }
export interface Question { messages: Message[]; schema?: Record<string, unknown>; tools?: Tool[]; /** The most tokens of the answer itself. */ answer: number; /** Another try at the same question. */ again?: boolean }
export interface Said { text: string; calls: Call[]; tokens: { input: number; output: number } }

const Tags = z.object({ models: z.array(z.object({ name: z.string().min(1).max(200), remote_model: z.string().nullish(), remote_host: z.string().nullish(), capabilities: z.array(z.string()).nullish(), details: z.object({ parameter_size: z.string().max(40).nullish() }).loose().nullish() }).loose()).max(1_000) });
const Shown = z.object({ capabilities: z.array(z.string()).nullish(), thinking: z.object({ values: z.array(z.union([z.boolean(), z.string()])) }).loose().nullish(), model_info: z.record(z.string(), z.unknown()).nullish(), remote_host: z.string().nullish() }).loose();
const Listed = z.object({ data: z.array(z.object({ id: z.string().min(1).max(200) }).loose()).max(1_000) });
const LmStudio = z.object({ models: z.array(z.object({ key: z.string(), type: z.string().nullish(), params_string: z.string().nullish(), max_context_length: z.number().nullish(), capabilities: z.object({ vision: z.boolean().nullish(), trained_for_tool_use: z.boolean().nullish() }).loose().nullish() }).loose()).max(1_000) });

/** One of a program's JSON answers, or null where it has none that fits. */
async function read<T>(url: string, schema: z.ZodType<T>, o: { signal: AbortSignal; json?: unknown; resolve?: Resolve }): Promise<T | null> {
  const r = await askHere(new URL(url), o);
  if (r.status !== 200) return null;
  try { const p = schema.safeParse(JSON.parse(r.text)); return p.success ? p.data : null; } catch { return null; }
}
const inTime = (ms: number): AbortSignal => AbortSignal.timeout(ms);

/** A model that Ollama lists and runs at its own company: its name ends so, or it says where. */
const isAway = (m: { name: string; remote_model?: string | null | undefined; remote_host?: string | null | undefined }): boolean => !!m.remote_host || !!m.remote_model || /[:-]cloud$/i.test(m.name);

/** What answers at this address: its language and its models. Throws AiFailed when nothing usable does. */
export async function look(address: URL, resolve?: Resolve): Promise<Found> {
  const at = address.href.replace(/\/+$/, ""), root = at.replace(/\/v1$/, ""), o = { ...(resolve ? { resolve } : {}) };
  const tags = await read(`${root}/api/tags`, Tags, { signal: inTime(5_000), ...o });
  if (tags) {
    const here = tags.models.filter((m) => !isAway(m)), can = (m: (typeof here)[number], what: string) => m.capabilities?.includes(what) ?? null;
    // One that only makes embeddings writes nothing.
    const models = here.filter((m) => !m.capabilities || can(m, "completion")).map((m): Model => ({ name: m.name, tools: can(m, "tools"), vision: can(m, "vision") ?? false, thinks: can(m, "thinking") ? "off" : "no", context: null, size: m.details?.parameter_size ?? null }));
    return { kind: "ollama", base: root, models, away: tags.models.filter(isAway).map((m) => m.name) };
  }
  const base = at.endsWith("/v1") ? at : `${at}/v1`, list = await read(`${base}/models`, Listed, { signal: inTime(5_000), ...o });
  if (!list) throw new AiFailed("malformed", "something answers there, and it is no program with models: it gives no list of them");
  const more = await read(`${root}/api/v1/models`, LmStudio, { signal: inTime(5_000), ...o }).catch(() => null), about = new Map((more?.models ?? []).map((m) => [m.key, m]));
  const models = list.data.filter((m) => { const type = about.get(m.id)?.type; return type ? type === "llm" : !/embed/i.test(m.id); })
    .map((m): Model => { const a = about.get(m.id); return { name: m.id, tools: a?.capabilities?.trained_for_tool_use ?? null, vision: a?.capabilities?.vision ?? false, thinks: "no", context: a?.max_context_length ?? null, size: a?.params_string ?? null }; });
  return { kind: "openai", base, models, away: [] };
}

/** One model of it, with all that can be known: its context, and whether its thinking can be turned off. */
export async function about(p: Found, name: string, resolve?: Resolve): Promise<Model> {
  const listed = p.models.find((m) => m.name === name);
  if (!listed) throw new AiFailed("unavailable", p.away.includes(name) ? `${name} runs at another company, not on this computer: Purser does not use it` : `${name} is not there`);
  if (p.kind !== "ollama") return listed;
  const s = await read(`${p.base}/api/show`, Shown, { signal: inTime(10_000), json: { model: name }, ...(resolve ? { resolve } : {}) });
  if (!s) return listed;
  if (s.remote_host) throw new AiFailed("unavailable", `${name} runs at another company, not on this computer: Purser does not use it`);
  const can = (what: string, or: boolean | null) => (s.capabilities ? s.capabilities.includes(what) : or), length = Object.entries(s.model_info ?? {}).find(([k]) => k.endsWith(".context_length"))?.[1];
  return { ...listed, tools: can("tools", listed.tools), vision: can("vision", listed.vision) ?? false, context: typeof length === "number" ? length : null,
    thinks: can("thinking", listed.thinks !== "no") ? (s.thinking && !s.thinking.values.includes(false) ? "always" : "off") : "no" };
}

/** Room for a question and its answer, in steps: Ollama loads a model again for another size, so nearly all fit the first. */
const ROOMS = [8_192, 16_384, 32_768] as const;
/** What a model that cannot stop thinking may think. */
const THOUGHT = 6_000;
/** A text as tokens, counted high: an amount is a token for each digit. */
const tokensOf = (s: string): number => Math.ceil(s.length / 2.5);
/** What a page as a picture may take. */
const PICTURE = 1_800;

/** The room this question needs, or AiFailed where the model has none that large: it is then not sent, since a program may cut its end off without a word. */
export function roomFor(m: Model, q: Question): { all: number; answer: number } {
  const answer = q.answer + (m.thinks === "always" ? THOUGHT : 0);
  const needs = tokensOf(JSON.stringify(q.tools ?? "")) + answer + q.messages.reduce((n, x) => n + tokensOf(x.content + JSON.stringify(x.calls ?? "")) + (x.images?.length ?? 0) * PICTURE + 8, 0);
  const most = Math.min(m.context ?? Infinity, ROOMS.at(-1)!), all = ROOMS.find((r) => r >= needs && r <= most) ?? (needs <= most ? most : null);
  if (all === null) throw new AiFailed("too_long", `it is longer than this model can read at once (about ${needs} tokens, and there is room for ${most})`);
  return { all, answer };
}

const OllamaSaid = z.object({ message: z.object({ content: z.string(), tool_calls: z.array(z.object({ id: z.string().nullish(), function: z.object({ name: z.string().max(200), arguments: z.unknown() }).loose() }).loose()).nullish() }).loose(), done_reason: z.string().nullish(), prompt_eval_count: z.number().nullish(), eval_count: z.number().nullish() }).loose();
const OpenAiSaid = z.object({ choices: z.array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().nullish(), reasoning_content: z.string().nullish(), tool_calls: z.array(z.object({ id: z.string().nullish(), function: z.object({ name: z.string().max(200), arguments: z.union([z.string(), z.record(z.string(), z.unknown())]) }).loose() }).loose()).nullish() }).loose() }).loose()).min(1), usage: z.object({ prompt_tokens: z.number().nullish(), completion_tokens: z.number().nullish() }).loose().nullish() }).loose();

/** What the program says is wrong, in either of its two forms, cut short; it is shown to the person whose program it is. */
function wrong(text: string): string {
  try { const e = (JSON.parse(text) as { error?: string | { message?: string } }).error; return String(typeof e === "object" ? e.message ?? "" : e ?? "").replace(/\s+/g, " ").slice(0, 200); } catch { return ""; }
}
const refused = (status: number, text: string): AiFailed => {
  const why = wrong(text);
  if (/context (?:size|length|window)|too long/i.test(why)) return new AiFailed("too_long", "it is longer than this model can read at once", status);
  return new AiFailed(status === 400 ? "malformed" : "unavailable", `the program answered ${status}${why ? `: ${why}` : ""}`, status);
};
const parsed = (v: unknown): unknown => { if (typeof v !== "string") return v ?? {}; try { return JSON.parse(v) as unknown; } catch { return {}; } };
/** Thinking that came inside the answer goes: it is neither shown nor kept. */
const spoken = (s: string): string => s.replace(/^[\s\S]*?<\/think>/i, "").replace(/<think>[\s\S]*$/i, "").trim();

async function askOllama(ai: Chosen, q: Question, room: { all: number; answer: number }, signal: AbortSignal, resolve?: Resolve): Promise<Said> {
  const m = ai.model, messages = q.messages.map((x) => ({
    role: x.role, content: x.content, ...(x.images ? { images: x.images } : {}), ...(x.calls ? { tool_calls: x.calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}), ...(x.of ? { tool_name: x.of.name } : {}),
  }));
  const r = await askHere(new URL(`${ai.base}/api/chat`), { signal, ...(resolve ? { resolve } : {}), json: {
    model: m.name, messages, stream: false, keep_alive: "15m", truncate: false, ...(m.thinks === "no" ? {} : { think: m.thinks === "always" }), ...(q.schema ? { format: q.schema } : {}),
    ...(q.tools?.length ? { tools: q.tools.map((t) => ({ type: "function", function: t })) } : {}),
    options: { num_ctx: room.all, num_predict: room.answer, temperature: q.again ? 0.4 : 0, ...(q.again ? { seed: 7 } : {}), ...(ai.threads ? { num_thread: ai.threads } : {}) },
  } });
  if (r.status !== 200) throw refused(r.status, r.text);
  const p = OllamaSaid.safeParse(JSON.parse(r.text));
  if (!p.success) throw new AiFailed("malformed", "its answer is not in the form of this program");
  if (p.data.done_reason === "length") throw new AiFailed("malformed", "its answer was cut off at its length");
  return { text: spoken(p.data.message.content), calls: (p.data.message.tool_calls ?? []).map((c, i) => ({ id: c.id ?? `call-${i + 1}`, name: c.function.name, args: parsed(c.function.arguments) })), tokens: { input: p.data.prompt_eval_count ?? 0, output: p.data.eval_count ?? 0 } };
}

async function askOpenAi(ai: Chosen, q: Question, room: { all: number; answer: number }, signal: AbortSignal, resolve?: Resolve): Promise<Said> {
  const messages = q.messages.map((x) => ({
    role: x.role, content: x.images ? [{ type: "text", text: x.content }, ...x.images.map((i) => ({ type: "image_url", image_url: { url: `data:image/${i.startsWith("/9j/") ? "jpeg" : "png"};base64,${i}` } }))] : x.content,
    ...(x.calls ? { tool_calls: x.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}), ...(x.of ? { tool_call_id: x.of.id } : {}),
  }));
  const send = (schema: boolean) => askHere(new URL(`${ai.base}/chat/completions`), { signal, ...(resolve ? { resolve } : {}), json: {
    model: ai.model.name, stream: false, temperature: q.again ? 0.4 : 0, max_tokens: room.answer + THOUGHT,
    messages: schema || !q.schema ? messages : [...messages, { role: "user", content: `Answer with one JSON object that fits this schema, and nothing else: ${JSON.stringify(q.schema)}` }],
    ...(q.schema && schema ? { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: q.schema } } } : {}),
    ...(q.tools?.length ? { tools: q.tools.map((t) => ({ type: "function", function: t })) } : {}),
  } });
  let r = await send(true);
  // A program or a model without structured output says so with a 400: asked once more in words.
  if (r.status === 400 && q.schema && !/context/i.test(wrong(r.text))) r = await send(false);
  if (r.status !== 200) throw refused(r.status, r.text);
  const p = OpenAiSaid.safeParse(JSON.parse(r.text));
  if (!p.success) throw new AiFailed("malformed", "its answer is not in the form of this program");
  const c = p.data.choices[0]!;
  if (c.finish_reason === "length") throw new AiFailed("malformed", "its answer was cut off at its length");
  // With a schema, LM Studio puts a thinking model's whole answer under its thoughts (lmstudio-bug-tracker, issue 1773): the
  // schema was held to it, so it is the answer. Thoughts beside an answer are not looked at.
  const text = spoken(c.message.content ?? "") || (q.schema && /^\s*\{/.test(c.message.reasoning_content ?? "") ? c.message.reasoning_content!.trim() : "");
  return { text, calls: (c.message.tool_calls ?? []).map((x, i) => ({ id: x.id ?? `call-${i + 1}`, name: x.function.name, args: parsed(x.function.arguments) })), tokens: { input: p.data.usage?.prompt_tokens ?? 0, output: p.data.usage?.completion_tokens ?? 0 } };
}

/** Asks the chosen model one question. Throws AiFailed. */
export async function ask(ai: Chosen, q: Question, signal: AbortSignal, resolve?: Resolve): Promise<Said> {
  const room = roomFor(ai.model, q);
  let said: Said;
  try { said = await (ai.kind === "ollama" ? askOllama : askOpenAi)(ai, q, room, signal, resolve); } catch (e) { throw e instanceof SyntaxError ? new AiFailed("malformed", "its answer is not JSON") : e; }
  // A program that cut the question anyway: it says how much of it the model saw.
  const sent = q.messages.reduce((n, x) => n + x.content.length, 0);
  if (said.tokens.input > 0 && said.tokens.input * 8 < sent) throw new AiFailed("too_long", "the program gave the model only a part of it: give the model more room (its context length)");
  return said;
}

/** Has the program load the model, so that the first invoice does not wait for that. A failure says nothing: the first question will. */
export async function warm(ai: Chosen, signal: AbortSignal): Promise<void> {
  if (ai.kind === "ollama") await askHere(new URL(`${ai.base}/api/chat`), { signal, json: { model: ai.model.name, messages: [], keep_alive: "15m", options: { num_ctx: ROOMS[0], ...(ai.threads ? { num_thread: ai.threads } : {}) } } }).catch(() => undefined);
}
