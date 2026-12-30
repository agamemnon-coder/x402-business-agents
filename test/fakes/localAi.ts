// A program with models on this computer, played: Ollama's own API and the OpenAI-compatible one of LM Studio and others, in
// the shapes their documentation gives (the pages are named in scripts/local/ai/server.ts) and that Ollama 0.40.26 gave when it
// was asked. Each question is kept, so a test can look at what was sent. It thinks nothing up: a test says what it answers.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ApReading } from "../../src/ap/reading.js";

export interface FakeModel { name: string; capabilities?: string[]; thinking?: (boolean | string)[]; context?: number; remote_host?: string }
export type Asked = { path: string; model: string; messages: { role: string; content: unknown; images?: string[]; tool_calls?: unknown }[]; format?: unknown; tools?: { function: { name: string } }[]; response_format?: unknown; options?: Record<string, number>; think?: unknown; truncate?: unknown };
/** What it says: a text, tools it calls, or an answer of its own making (status, headers, body). */
export type Reply = string | { calls: { name: string; args: unknown }[] } | { status: number; body?: unknown; headers?: Record<string, string>; thinks?: string };
export interface LocalAiFake { base: string; asked: Asked[]; say: (q: Asked, n: number) => Reply | Promise<Reply>; models: FakeModel[]; close(): Promise<void> }

const all = (req: IncomingMessage): Promise<string> => new Promise((ok) => { let s = ""; req.on("data", (b: Buffer) => { s += b.toString(); }); req.on("end", () => { ok(s); }); });

export async function localAi(o: { kind?: "ollama" | "openai"; models?: FakeModel[]; say?: LocalAiFake["say"]; port?: number } = {}): Promise<LocalAiFake> {
  const fake: LocalAiFake = { base: "", asked: [], say: o.say ?? (() => "{}"), models: o.models ?? [{ name: "reader:4b", capabilities: ["completion", "tools", "thinking"], thinking: [false, true], context: 40_960 }], close: async () => { server.closeAllConnections(); await new Promise((ok) => server.close(ok)); } };
  const server: Server = createServer((req, res) => void (async () => {
    const path = req.url ?? "", body = await all(req), send = (status: number, v: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v)); };
    if ((o.kind ?? "ollama") === "ollama") {
      if (path === "/api/tags") return send(200, { models: fake.models.map((m) => ({ name: m.name, model: m.name, size: 1, details: { parameter_size: "4.0B" }, capabilities: m.capabilities, ...(m.remote_host ? { remote_host: m.remote_host, remote_model: m.name } : {}) })) });
      if (path === "/api/show") { const m = fake.models.find((x) => x.name === (JSON.parse(body) as { model: string }).model); return m ? send(200, { capabilities: m.capabilities, ...(m.thinking ? { thinking: { values: m.thinking, default: true } } : {}), model_info: { "general.architecture": "made", "made.context_length": m.context ?? 40_960 } }) : send(404, { error: "model not found" }); }
      if (path !== "/api/chat") return send(404, "404 page not found");
    } else {
      if (path === "/v1/models") return send(200, { object: "list", data: fake.models.map((m) => ({ id: m.name, object: "model", owned_by: "me" })) });
      if (path !== "/v1/chat/completions") return send(404, { error: `Unexpected endpoint: ${path}` });
    }
    const q = { path, ...(JSON.parse(body) as Omit<Asked, "path">) };
    // Only a load: no question.
    if (!q.messages.length) return send(200, { model: q.model, message: { role: "assistant", content: "" }, done: true, done_reason: "load" });
    fake.asked.push(q);
    const r = await fake.say(q, fake.asked.length), words = typeof r === "string" ? r : "calls" in r ? "" : null, calls = typeof r === "object" && "calls" in r ? r.calls : [];
    if (words === null) { const own = r as { status: number; body?: unknown; headers?: Record<string, string> }; return send(own.status, own.body, own.headers); }
    const seen = Math.ceil(JSON.stringify(q.messages).length / 4);
    if (path === "/api/chat") return send(200, { model: q.model, created_at: "2026-12-30T12:00:00Z", message: { role: "assistant", content: words, ...(calls.length ? { tool_calls: calls.map((c) => ({ id: `call_${c.name}`, function: { index: 0, name: c.name, arguments: c.args } })) } : {}) }, done: true, done_reason: "stop", prompt_eval_count: seen, eval_count: 40 });
    send(200, { id: "chatcmpl-1", object: "chat.completion", model: q.model, choices: [{ index: 0, finish_reason: calls.length ? "tool_calls" : "stop", message: { role: "assistant", content: words, reasoning_content: "", tool_calls: calls.map((c) => ({ id: `call_${c.name}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }], usage: { prompt_tokens: seen, completion_tokens: 40 } });
  })().catch(() => { res.destroy(); }));
  await new Promise<void>((ok) => server.listen(o.port ?? 0, "127.0.0.1", ok));
  fake.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** What a good model reads from the plumber's bill (./ownInvoices.ts). */
export const PLUMBER: ApReading = { vendor: "Waterland Loodgieters B.V.", vat_id: "NL000000000B01", invoice_no: "WL-2026-0418", issue_date: "2026-12-03", due_date: "2026-12-17", currency: "EUR", subtotal: "453.50", tax: "95.24", total: "548.74", iban: "NL02ABNA0123456789", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: "6900" };
