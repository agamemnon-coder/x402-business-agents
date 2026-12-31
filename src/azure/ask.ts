// Azure OpenAI in Ask Purser (31 Dec 2026), for the sandbox on Azure only: the model in Claude's place, and nothing around it
// changed. The route (cloud/src/ask/routes.ts) screens the question, runs the reading tools over one company, keeps the rounds,
// the reads and the money in bounds, and lets no sentence through that its sources do not hold. Here is only the way to the
// model. Microsoft's documentation, read on 31 December 2026 (under learn.microsoft.com/azure/foundry/openai/):
//   how-to/responses   POST <resource>/openai/v1/responses with a token for https://ai.azure.com; tools as { type: "function" },
//                      a call back as function_call, its answer as function_call_output; stream: true sends events, and an
//                      error can come in one of them after a 200; store: false, or the answer is kept for 30 days
//   how-to/reasoning   without a store, a model that thinks gives its thinking sealed; it goes back unchanged in the next round
//
// Off three times over, as the readers are (./readers.ts): no setting names it, Microsoft's row in the register of third
// parties is not whole, or no evaluation has measured it in this job (./evaluated.ts AZURE_ASK_EVALUATED).

import { z } from "zod";
import type { ApiMessage, AskModel, AskRequest, Block } from "../../cloud/src/ask/model.js";
import { fallbackRecorded } from "../compliance/recordedServices.js";
import { minimiseModelBody } from "../lib/modelMinimise.js";
import { promptSize } from "../lib/promptSize.js";
import { AZURE_ASK_EVALUATED } from "./evaluated.js";
import { AzureFailed, type TokenSource } from "./http.js";
import { OPENAI_AUDIENCE } from "./openai.js";
import type { TokensFor } from "./readers.js";
import { azureModelId, endpoint, ModelSetting, NAME, type AzureModel } from "./settings.js";

const AzureAskSettings = z.strictObject({
  endpoint: endpoint(new RegExp(`^${NAME}\\.(?:openai|services\\.ai)\\.azure\\.com$`)), model: ModelSetting,
  /** The most a day all questions together may cost, in US dollars. */
  day_usd: z.number().min(0.1).max(5),
});
export type AzureAskSettings = z.output<typeof AzureAskSettings>;

/** AZURE_ASK, or null when it is not set. Throws where it is not right, and never says a value. */
export function azureAskSettings(env: { AZURE_ASK?: string | undefined }): AzureAskSettings | null {
  const raw = env.AZURE_ASK?.trim();
  if (!raw) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new Error("AZURE_ASK is not JSON"); }
  const p = AzureAskSettings.safeParse(json);
  if (!p.success) throw new Error(`AZURE_ASK is not right: ${p.error.issues.map((i) => `${i.path.join(".") || "all of it"}: ${i.code === "custom" ? i.message : i.code}`).join("; ")}`);
  return p.data;
}

const LONGEST_MS = 25_000, ANSWER_MAX = 4 * 1024 * 1024;
/** A question needs a round to look something up and one to answer; a model with which those two do not fit the most of one question would only ever run out. */
const TWO_ROUNDS = { prompt: 14_000, answer: 3_000, most: 100_000 };
const cost = (m: AzureModel, input: number, output: number): number => Math.ceil(input * m.input_usd_per_million + output * m.output_usd_per_million);
/** Why this model could never answer a question here, or null. */
export function askTooDear(m: AzureModel): string | null {
  const two = 2 * cost(m, TWO_ROUNDS.prompt, TWO_ROUNDS.answer);
  return two <= TWO_ROUNDS.most ? null : `${azureModelId(m)}: looking something up and answering can cost ${(two / 1e6).toFixed(2)} USD, more than the ${(TWO_ROUNDS.most / 1e6).toFixed(2)} USD one question may; a cheaper model`;
}

/** The conversation in the form of the Responses API. What a round gave back (a thought, a call) goes back as it came. */
export function inputOf(messages: readonly ApiMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: [{ type: m.role === "user" ? "input_text" : "output_text", text: m.content }] }); continue; }
    for (const b of m.content) {
      if (b.type === THOUGHT) out.push(b.item as Record<string, unknown>);
      else if (b.type === "text") out.push({ role: m.role, content: [{ type: m.role === "user" ? "input_text" : "output_text", text: String(b.text) }] });
      else if (b.type === "tool_use") out.push({ type: "function_call", call_id: String(b.id), name: String(b.name), arguments: JSON.stringify(b.input ?? {}) });
      else if (b.type === "tool_result") out.push({ type: "function_call_output", call_id: String(b.tool_use_id), output: String(b.content) });
      // A visitor's own file: no model of this list was measured on one.
      else throw new AzureFailed("refused", "a file was attached, and this model was measured on none", false);
    }
  }
  return out;
}
/** A model's sealed thinking among the blocks of a round. */
const THOUGHT = "azure_reasoning";

export function askBodyOf(m: AzureModel, req: AskRequest): Record<string, unknown> {
  // The sealed thinking is no text of a person, and a letter changed in it makes it useless: put aside while the rest is minimised.
  const kept: unknown[] = [], put = req.messages.map((x) => (typeof x.content === "string" ? x : { ...x, content: x.content.map((b) => (b.type === THOUGHT ? { type: THOUGHT, item: kept.push(b.item) - 1 } : b)) }));
  const sent = minimiseModelBody({ system: req.system, messages: put }), back = sent.messages.map((x) => (typeof x.content === "string" ? x : { ...x, content: x.content.map((b) => (b.type === THOUGHT ? { type: THOUGHT, item: kept[Number(b.item)] } : b)) }));
  return {
    model: azureModelId(m), instructions: sent.system, input: inputOf(back), max_output_tokens: req.maxTokens, store: false, stream: true,
    ...(m.reasoning ? { reasoning: { effort: "low" }, include: ["reasoning.encrypted_content"] } : {}),
    // strict: the tools' own schemas have fields that may be left out, which a strict one may not; what comes back is parsed with zod all the same (cloud/src/ask/tools.ts).
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema, strict: false })), tool_choice: req.toolChoice ?? "auto" } : {}),
  };
}

const Usage = z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() });
const Item = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), content: z.array(z.object({ type: z.string(), text: z.string().optional() })) }),
  z.object({ type: z.literal("function_call"), call_id: z.string().min(1).max(200), name: z.string().min(1).max(100), arguments: z.string().max(20_000) }),
  z.looseObject({ type: z.literal("reasoning") }),
]);
/** The parts of an event that are read. */
const Event = z.object({
  type: z.string(), delta: z.string().optional(), item: z.unknown().optional(), code: z.string().nullish(),
  response: z.object({ model: z.string().optional(), status: z.string().optional(), usage: Usage.nullish(), incomplete_details: z.object({ reason: z.string().nullish() }).nullish() }).optional(),
});

/** Each event of the stream, whole. */
async function* eventsOf(body: ReadableStream<Uint8Array>): AsyncGenerator<z.output<typeof Event>> {
  const dec = new TextDecoder();
  let buf = "", size = 0;
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.byteLength) > ANSWER_MAX) throw new AzureFailed("malformed", "its answer is too long", true);
    buf += dec.decode(part, { stream: true }).replace(/\r/g, "");
    for (let i: number; (i = buf.indexOf("\n\n")) >= 0;) {
      const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      buf = buf.slice(i + 2);
      if (!data || data === "[DONE]") continue;
      let json: unknown;
      try { json = JSON.parse(data); } catch { throw new AzureFailed("malformed", "an event of its answer is not JSON", true); }
      const e = Event.safeParse(json);
      if (!e.success) throw new AzureFailed("malformed", "an event of its answer does not fit", true);
      yield e.data;
    }
  }
}

export interface AskDeps { tokens: TokenSource; evaluated: readonly string[]; fetcher?: typeof fetch; timeoutMs?: number }

/** The model as Ask Purser takes it. One that no evaluation measured is not asked, whoever calls this. */
export function azureAskModel(s: Pick<AzureAskSettings, "endpoint" | "model">, d: AskDeps): AskModel {
  const m = s.model, id = azureModelId(m), fetcher = d.fetcher ?? ((u, i) => fetch(u, i));
  const model: AskModel = (req) => {
    let finish!: (v: Awaited<ReturnType<ReturnType<AskModel>["done"]>>) => void, fail!: (e: unknown) => void, settled = false;
    const done = new Promise<Awaited<ReturnType<ReturnType<AskModel>["done"]>>>((ok, no) => { finish = (v) => { settled = true; ok(v); }; fail = (e) => { settled = true; no(e); }; });
    done.catch(() => undefined);
    let sent = false, used: z.output<typeof Usage> | null = null, worst = 0;
    const micros = () => (used ? cost(m, used.input_tokens, used.output_tokens) : sent ? worst : 0);
    async function* text(): AsyncGenerator<string> {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? LONGEST_MS);
      try {
        if (!d.evaluated.includes(id)) throw new AzureFailed("refused", `${id} is not an evaluated model (src/azure/evaluated.ts)`, false);
        const body = JSON.stringify(askBodyOf(m, req));
        worst = cost(m, Math.ceil(promptSize(body) / 3), req.maxTokens);
        let res: Response;
        for (let renewed = false; ;) {
          if (await req.stop?.()) throw new AzureFailed("stopped", "company_off", false);
          let token: string;
          try { token = await d.tokens.get(); } catch { throw new AzureFailed("unavailable", "no token for the service", false); }
          sent = true;
          res = await fetcher(`${s.endpoint}/openai/v1/responses`, { method: "POST", redirect: "error", signal: ctl.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "text/event-stream" }, body });
          if (res.ok) break;
          void res.body?.cancel().catch(() => undefined);
          // Answered, and nothing was made: no token of the model's was spent.
          sent = false;
          if (res.status === 401 && !renewed) { renewed = true; d.tokens.forget(); continue; }
          throw Object.assign(new AzureFailed(res.status === 400 ? "refused" : "unavailable", `the model answered HTTP ${res.status}`, false), { status: res.status });
        }
        if (!res.body) throw new AzureFailed("malformed", "its answer is empty", true);
        const blocks: Block[] = [];
        let end: string | null = null, served: string | null = null;
        for await (const e of eventsOf(res.body)) {
          if (e.response?.usage) used = e.response.usage;
          if (e.response?.model) served = e.response.model;
          // Before a word of it is passed on: another model than was asked was never measured.
          if (served && served !== id && served !== m.model) throw new AzureFailed("malformed", `${served.slice(0, 80)} answered, ${id} was asked`, true);
          if (e.type === "response.output_text.delta" && e.delta) { if (!served) throw new AzureFailed("malformed", "it does not say which model answers", true); yield e.delta; }
          else if (e.type === "response.output_item.done") {
            const item = Item.safeParse(e.item);
            // Something else than words, a thought or a call to one of our tools: nothing here asked for it.
            if (!item.success) throw new AzureFailed("malformed", "its answer holds something that was not asked for", true);
            const it = item.data;
            if (it.type === "reasoning") blocks.push({ type: THOUGHT, item: it });
            else if (it.type === "message") {
              if (it.content.some((c) => c.type === "refusal")) throw new AzureFailed("refused", "the model declined", true);
              const said = it.content.filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("");
              if (said) blocks.push({ type: "text", text: said });
            } else {
              // Arguments that are no JSON go to the tool as nothing, which refuses them there.
              let input: unknown;
              try { input = JSON.parse(it.arguments || "{}"); } catch { input = {}; }
              blocks.push({ type: "tool_use", id: it.call_id, name: it.name, input });
            }
          } else if (e.type === "response.completed") end = "completed";
          else if (e.type === "response.incomplete") throw new AzureFailed(/content_filter/.test(e.response?.incomplete_details?.reason ?? "") ? "refused" : "malformed", "no whole answer", true);
          else if (e.type === "response.failed" || e.type === "error") throw new AzureFailed("unavailable", "the model stopped", true);
        }
        if (!end) throw new AzureFailed("malformed", "its answer broke off", true);
        finish({ micros: micros(), stop: blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", content: blocks });
      } catch (e) {
        const err = Object.assign(e instanceof Error ? e : new Error(String(e)), { micros: micros() });
        fail(err);
        throw err;
      } finally {
        clearTimeout(timer);
        // Read no further: a check stopped the answer. It may have cost all it could.
        if (!settled) { ctl.abort(); finish({ micros: micros(), stop: "stopped", content: [] }); }
      }
    }
    return { text: text(), done: () => done };
  };
  model.own = { name: id, input: m.input_usd_per_million, output: m.output_usd_per_million };
  // A file is priced before it is asked about: here none is taken, and code says so (cloud/src/ask/routes.ts).
  model.countTokens = () => Promise.reject(new AzureFailed("refused", "a file was attached, and this model was measured on none", false));
  return model;
}

export type AzureAsk = { on: false; why: string } | { on: true; model: AskModel; settings: AzureAskSettings };
/** What a host on Azure has from its settings, or why there is none. Throws where they are not right. */
export function askFor(env: { AZURE_ASK?: string | undefined }, tokensFor: TokensFor, o: { fetcher?: typeof fetch; recorded?: boolean; evaluated?: readonly string[] } = {}): AzureAsk {
  const s = azureAskSettings(env);
  if (!s) return { on: false, why: "no model is named" };
  if (!(o.recorded ?? fallbackRecorded("microsoft-azure"))) return { on: false, why: "Microsoft's row in docs/compliance/third-parties.json is not recorded in full" };
  const evaluated = o.evaluated ?? AZURE_ASK_EVALUATED, id = azureModelId(s.model);
  if (!evaluated.includes(id)) return { on: false, why: `not evaluated (npm run eval:azure-ask): ${id}` };
  const dear = askTooDear(s.model);
  if (dear) throw new Error(`AZURE_ASK cannot be used: ${dear}`);
  return { on: true, settings: s, model: azureAskModel(s, { tokens: tokensFor(OPENAI_AUDIENCE), evaluated, ...(o.fetcher ? { fetcher: o.fetcher } : {}) }) };
}
