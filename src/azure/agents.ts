// The three agents that decide on an invoice (the Checker, the Coder, the Payer: src/ap/) on a model of Azure's (1 January
// 2027), for the sandbox on Azure only. Nothing around them changes: their prompts, their tools, their bounds and what code
// makes of their answer are the live product's own, and so is their loop (src/agents/loop.ts). Here is only the way to the
// model: what the loop asks in Claude's form goes out over the Responses API, and comes back in Claude's form. Microsoft's
// documentation as ./ask.ts read it; the thinking of a model comes sealed and goes back unchanged within the same run.
//
// A model may say "pay"; that pays nothing. Code's own findings hold the invoice whatever it says, and above the limit the CFO
// signs. One that no evaluation measured in all three jobs is never asked (./evaluated.ts AZURE_AGENTS_EVALUATED).
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { markOwnModel } from "../claude/models.js";
import type { AiStop } from "../lib/aiChain.js";
import { AzureFailed, callAzure, type TokenSource } from "./http.js";
import { azureModelId, type AzureModel, type AzureSettings } from "./settings.js";

export interface AgentsDeps { tokens: TokenSource; /** The models that may decide. */ evaluated: readonly string[]; stop?: AiStop; fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> }
/** The longest one turn may take. */
const TURN_MS = 30_000;

const costOf = (m: AzureModel, input: number, output: number): number => Math.ceil(input * m.input_usd_per_million + output * m.output_usd_per_million);
/** Which of the two models decides: the cheapest that passed as each of the three, or none. */
export const agentsModel = (s: AzureSettings, evaluated: readonly string[]): AzureModel | null =>
  byPrice(s).find((m) => evaluated.includes(azureModelId(m))) ?? null;
export const byPrice = (s: AzureSettings): AzureModel[] => [s.openai.read, s.openai.review].sort((a, b) => a.output_usd_per_million - b.output_usd_per_million);

// What the loop sends, as far as it is read here.
type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean; signature?: string };
interface Asked { model: string; max_tokens: number; system?: { text: string }[] | string; tools?: { name: string; description?: string; input_schema: unknown }[]; messages: { role: "user" | "assistant"; content: string | Block[] }[]; output_config?: { effort?: string } }

const Answer = z.object({
  id: z.string().max(200).optional(), status: z.string(), model: z.string(),
  incomplete_details: z.object({ reason: z.string().nullish() }).nullish(),
  output: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("message"), content: z.array(z.object({ type: z.string(), text: z.string().optional() })) }),
    z.object({ type: z.literal("function_call"), call_id: z.string().min(1).max(200), name: z.string().min(1).max(100), arguments: z.string().max(100_000) }),
    z.looseObject({ type: z.literal("reasoning") }),
  ])),
  usage: z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() }),
});

/** An answer that is no answer, or a question it would not take: the model is up, so a person decides, and nothing is paid on code's word alone (src/agents/loop.ts refusedItself). */
const answered = (e: AzureFailed): AzureFailed => Object.assign(e, e.kind === "refused" || e.kind === "malformed" ? { ofTheRequest: true as const } : {});

/** The model as the agents' loop takes one. Made for one action: the sealed thinking of its turns is kept here, and goes nowhere else. */
export function azureAgents(endpoint: string, m: AzureModel, d: AgentsDeps): Anthropic {
  const id = azureModelId(m), now = d.now ?? Date.now, sleep = d.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const thoughts = new Map<string, unknown>();
  const words = (role: string, text: string) => ({ role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] });
  const inputOf = (messages: Asked["messages"]): unknown[] => messages.flatMap(({ role, content }) => (typeof content === "string" ? [words(role, content)] : content.map((b) => {
    if (b.type === "text") return words(role, b.text ?? "");
    if (b.type === "tool_use") return { type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) };
    if (b.type === "tool_result" && typeof b.content === "string") return { type: "function_call_output", call_id: b.tool_use_id, output: b.is_error ? `Error: ${b.content}` : b.content };
    const thought = b.type === "thinking" ? thoughts.get(b.signature ?? "") : undefined;
    if (thought) return thought;
    throw answered(new AzureFailed("malformed", "the conversation holds something this model was never given", false));
  })));
  const create = async (asked: Asked, o: { timeout?: number } = {}): Promise<unknown> => {
    // Looked at here as well as in the loop: nobody else can ask a model that is not on the list.
    if (!d.evaluated.includes(id) || asked.model !== id) throw answered(new AzureFailed("refused", `${asked.model.slice(0, 80)} is not an evaluated model for the agents (src/azure/evaluated.ts)`, false));
    const body = {
      model: id, instructions: typeof asked.system === "string" ? asked.system : (asked.system ?? []).map((t) => t.text).join("\n\n"), input: inputOf(asked.messages), max_output_tokens: asked.max_tokens, store: false,
      ...(m.reasoning ? { reasoning: { effort: asked.output_config?.effort ?? "low" }, include: ["reasoning.encrypted_content"] } : {}),
      // strict: false, for a strict one may leave no field out, and ours may. What comes back is held to the tool's own schema by the loop.
      ...(asked.tools?.length ? { tools: asked.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema, strict: false })), tool_choice: "auto" } : {}),
    };
    let res: Awaited<ReturnType<typeof callAzure>>;
    try { res = await callAzure({ fetcher: d.fetcher ?? ((u, i) => fetch(u, i)), tokens: d.tokens, until: now() + Math.min(TURN_MS, o.timeout ?? TURN_MS), now, sleep, ...(d.stop ? { stop: d.stop } : {}) }, "POST", `${endpoint}/openai/v1/responses`, body); } catch (e) { throw e instanceof AzureFailed ? answered(e) : e; }
    const p = Answer.safeParse(res.body);
    if (!p.success) throw answered(new AzureFailed("malformed", `its answer does not fit (${p.error.issues[0]?.path.join(".") || "root"})`, true));
    const a = p.data, content: Block[] = [], why = a.incomplete_details?.reason ?? "";
    let declined = /content_filter/.test(why);
    for (const it of a.output) {
      if (it.type === "reasoning") { const signature = `turn-${thoughts.size + 1}`; thoughts.set(signature, it); content.push({ type: "thinking", thinking: "", signature } as Block); continue; }
      if (it.type === "function_call") {
        // Arguments that are no JSON go to the tool's schema as they are not: it refuses them, and says so to the model.
        let input: unknown = null;
        try { input = JSON.parse(it.arguments || "{}"); } catch { /* refused there */ }
        content.push({ type: "tool_use", id: it.call_id, name: it.name, input }); continue;
      }
      if (it.content.some((c) => c.type === "refusal")) declined = true;
      const text = it.content.filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
      if (text) content.push({ type: "text", text });
    }
    const stop = declined ? "refusal" : a.status === "completed" ? (content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn") : why === "max_output_tokens" ? "max_tokens" : null;
    if (!stop) throw answered(new AzureFailed("malformed", "no whole answer", true));
    // The deployment is named after the model and its version, and so does an answer (docs/evals/azure-readers.json, `served`). Another name, one without its version too, goes on as it is, and the loop refuses it.
    return { id: a.id ?? "", type: "message", role: "assistant", model: a.model.slice(0, 120), content, stop_reason: stop, stop_details: declined ? { category: "content filter" } : null,
      usage: { input_tokens: a.usage.input_tokens, output_tokens: a.usage.output_tokens }, _request_id: res.headers.get("apim-request-id") ?? res.headers.get("x-request-id") };
  };
  const client = { beta: { messages: { create } } };
  return markOwnModel(client, { id, evaluated: d.evaluated, cost: (u) => costOf(m, u.input, u.output), worst: (maxTokens, chars) => costOf(m, Math.ceil(chars / 3), maxTokens) }) as unknown as Anthropic;
}
