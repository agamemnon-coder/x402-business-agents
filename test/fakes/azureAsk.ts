// Azure OpenAI's Responses API as Ask Purser hears it: a stream of events, in the shapes of Microsoft's documentation (read 31
// December 2026) and not of a call that was ever made. Made-up model and prices. No network.
export const ASK_SETTINGS = { endpoint: "https://purser-test.openai.azure.com", model: { model: "stand-in-asks", version: "2026-01-04", reasoning: true, input_usd_per_million: 0.8, output_usd_per_million: 4 }, day_usd: 1 };
export const ASKS = "stand-in-asks-2026-01-04";
export interface Turn { say?: string[]; calls?: { name: string; args: unknown }[]; model?: string; usage?: { input_tokens: number; output_tokens: number } | null; end?: string; more?: Record<string, unknown>[] }
let n = 0;
export const sse = (events: Record<string, unknown>[], status = 200): Response => new Response(events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status, headers: { "content-type": "text/event-stream" } });
/** One round of it: what it thinks (sealed), what it says, what it looks up, and its end. */
export function turn(t: Turn): Response {
  const model = t.model ?? ASKS, usage = t.usage === undefined ? { input_tokens: 5_000, output_tokens: 200 } : t.usage, r = { id: `resp_${++n}`, model };
  return sse([
    { type: "response.created", response: { ...r, status: "in_progress" } },
    { type: "response.output_item.done", item: { type: "reasoning", id: `rs_${n}`, summary: [], encrypted_content: `sealed-${n}-anna@example.com` } },
    ...(t.say ?? []).map((delta) => ({ type: "response.output_text.delta", delta })),
    ...(t.say?.length ? [{ type: "response.output_item.done", item: { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: t.say.join("") }] } }] : []),
    ...(t.calls ?? []).map((c, i) => ({ type: "response.output_item.done", item: { type: "function_call", id: `fc_${n}_${i}`, call_id: `call_${n}_${i}`, name: c.name, arguments: typeof c.args === "string" ? c.args : JSON.stringify(c.args) } })),
    ...(t.more ?? []),
    { type: t.end ?? "response.completed", response: { ...r, status: "completed", usage } },
  ]);
}
