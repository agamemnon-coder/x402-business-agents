/**
 * The sample backend's stand-in for Claude in Purser's agent: a scripted reply per round, so the page shows the real
 * loop and the real tools on sample data without any API call. Round 1 asks for the weak spots and the security read;
 * round 2 walks the agents and proposes a guard pass; round 3 answers from what the tools returned (it reads the
 * sentence the weak_spots tool sent). Marked as a sample in its text.
 */
import type { Http } from "../src/claude.js";

export function sampleAgentHttp(): Http {
  let round = 0;
  return async (req) => {
    round++;
    const reply = (content: unknown[], stop: string) => ({ status: 200, body: JSON.stringify({ content, stop_reason: stop }) });
    if (round === 1) return reply([{ type: "text", text: "Looking at the weak spots and the security state first." }, { type: "tool_use", id: "s1", name: "weak_spots", input: { limit: 8 } }, { type: "tool_use", id: "s2", name: "read_state", input: { what: "security" } }], "tool_use");
    if (round === 2) return reply([{ type: "tool_use", id: "s3", name: "system_graph", input: { kind: "agent" } }, { type: "tool_use", id: "s4", name: "propose_action", input: { action: "task.guard.pass", why: "Sentinel raised a finding; a fresh guard pass shows whether it still holds." } }], "tool_use");
    const body = JSON.parse(req.body ?? "{}") as { messages?: { role: string; content: unknown }[] };
    const all = JSON.stringify(body.messages ?? []);
    const sentence = /\\"sentence\\": \\"([^"\\]{0,300})/.exec(all)?.[1] ?? "The weak spots are listed.";
    return reply([{ type: "text", text: `(Sample: a scripted reply, no model was called.)\n\n${sentence}\n\nStart with what Sentinel raised: open the Security Center and read the finding. Then the open P1 items on the code, worst first. I proposed a guard pass to check the finding still holds; nothing has run.` }], "end_turn");
  };
}
