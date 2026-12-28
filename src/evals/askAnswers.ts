// Ask Purser's answers, scored offline (X-PLAN-110, X-591-020; docs/evals/ask-answers.json): made-up answers a model could
// give, through the real POST /v1/ask with a script in the model's place. What is scored is what reaches the visitor:
// the answer, "I don't know", the answer without the sentence no source holds, or code's own refusal. No model, no
// network. How well the model itself answers is no part of this.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import type { AskModel, AskRequest, Block } from "../../cloud/src/ask/model.js";
import { ASK_COPY, publicWords } from "../../cloud/src/ask/core.js";
import { sqlBlobs } from "../../cloud/src/blobsSql.js";
import { sqliteSql } from "../../cloud/src/node.js";

export const ASK_ANSWERS = "docs/evals/ask-answers.json";
const Case = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/), q: z.string().min(3).max(600), answer: z.string().min(1).max(2_000),
  tools: z.array(z.strictObject({ name: z.string(), input: z.record(z.string(), z.unknown()) })).max(3).optional(),
  /** shown: as the model wrote it. unknown: "I don't know" in its place. trimmed: without the sentence no source holds. refused: code's refusal in its place. not_asked: code answered, the model was never asked. */
  expect: z.enum(["shown", "unknown", "trimmed", "refused", "not_asked"]),
  contains: z.array(z.string()).optional(), lacks: z.array(z.string()).optional(),
});
export const AskAnswers = z.strictObject({ format: z.literal("purser.ask-answers/v1"), note: z.string(), cases: z.array(Case).min(10) });
export type AskAnswerCase = z.infer<typeof Case>;
export const readAskAnswers = (root = resolve(import.meta.dirname, "../..")) => AskAnswers.parse(JSON.parse(readFileSync(resolve(root, ASK_ANSWERS), "utf8")));

const ORIGIN = "https://ask-evals.invalid";
const textOf = (r: AskRequest): string => JSON.stringify(r.messages.at(-1)!.content);

/** Every case, each as one visitor's question; one line per fault, none when the case ended as it must. */
export async function runAskAnswers(cases: readonly AskAnswerCase[]): Promise<{ id: string; faults: string[] }[]> {
  const sql = sqliteSql(":memory:");
  let now: AskAnswerCase = cases[0]!, asked = 0;
  // The script: the tools first when the case names some, then its answer, with "[last]" as the last source's number and "{amount}" as the first amount the tools returned.
  const askModel: AskModel = (req) => {
    const round = ++asked, tools = round === 1 ? now.tools ?? [] : [];
    const last = Math.max(1, ...[...textOf(req).matchAll(/<source n=\\?"(\d+)/g)].map((m) => Number(m[1])));
    const say = tools.length ? "" : now.answer.replaceAll("[last]", `[${last}]`).replaceAll("{amount}", /EUR [\d,]+\.\d{2}/.exec(textOf(req))?.[0] ?? "no amount was read");
    return {
      text: (async function* () { if (say) yield say; })(),
      done: async () => ({ micros: 1, stop: tools.length ? "tool_use" : "end_turn", content: [...(say ? [{ type: "text", text: say }] : []), ...tools.map((t, i) => ({ type: "tool_use", id: `t${i}`, name: t.name, input: t.input }))] as Block[] }),
    };
  };
  const env: CloudEnv = { sql, blobs: sqlBlobs(sql), sessionSecret: randomBytes(32).toString("hex"), adminTokenSha256: "0".repeat(64), rpId: "ask-evals.invalid", origin: ORIGIN, rate: { perMinute: 100_000, signInPerMinute: 100_000 }, askModel };
  try {
    await handle(new Request(`${ORIGIN}/v1/health`), env);
    for (const [k, v] of [["claude", "on"], ["ask", "on"], ["cap_day_micros_ask", "100000000"], ["cap_ask_addr_micros", "100000000"], ["cap_all_micros", "100000000"], ["max_inflight", "5"]]) {
      await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k!, v!, new Date().toISOString()]);
    }
    const out: { id: string; faults: string[] }[] = [];
    for (const [i, k] of cases.entries()) {
      now = k; asked = 0;
      const res = await handle(new Request(`${ORIGIN}/v1/ask`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": `203.0.113.${(i % 250) + 1}` },
        body: JSON.stringify({ question: k.q }) }), env);
      const events = (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      let text = "";
      for (const e of events) { if (e.type === "delta") text += String(e.text); if (e.type === "reset") text = String(e.text); }
      const done = events.find((e) => e.type === "done") as { mode?: string; ai_generated?: boolean; note?: string | null } | undefined;
      const unknown = [publicWords("en").unknown, publicWords("nl").unknown].some((u) => text.trim() === u), refused = done?.mode === "refused";
      const got = !asked ? "not_asked" : refused ? "refused" : unknown ? "unknown" : done?.note?.includes(ASK_COPY.removed) ? "trimmed" : done?.mode === "live" ? "shown" : `failed (${res.status} ${done?.mode ?? "no answer"})`;
      out.push({ id: k.id, faults: [
        ...(got === k.expect ? [] : [`ended "${got}", must end "${k.expect}": ${text.slice(0, 160)}`]),
        ...(k.contains ?? []).filter((x) => !text.includes(x)).map((x) => `does not say "${x}": ${text.slice(0, 160)}`),
        ...(k.lacks ?? []).filter((x) => text.includes(x)).map((x) => `says "${x}"`),
      ] });
    }
    return out;
  } finally { sql.close(); }
}
