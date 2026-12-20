// The renderer's sample answers for Ask Purser's second generation and Local AI's model manager (../src/askService.ts):
// made-up, marked sample, nothing runs and nothing is sent.
import type { Reply } from "../src/desk.js";
import { MODELS } from "../src/llm.js";
import { THINKPAD, fit } from "../src/localModels.js";

const ANSWER = {
  text: "Your VPN note says the kill switch stays on while travelling, and the router password lives in Passwords, not in a note [[Private/Travel.md]]. Turn the kill switch on in VPN before you join the hotel network.\n\n(sample: no model ran)",
  citations: ["Private/Travel.md"], dropped: [], flagged: [],
  proposals: [{ id: "open.vpn", label: "VPN", app: "vpn", hint: "Your VPN and WireGuard connections" }],
  refused: [{ id: "call.approvals.send_to_vault", why: "money, approvals and secrets are never proposed" }],
  engine: "local", model: "Qwen3 4B", perSecond: 23.8,
};

export function askSample(now: number) {
  const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
  const at = (min: number) => new Date(now - min * 60_000).toISOString();
  const conv = { id: "c-5a1e00000001", title: "What does my travel note say about the VPN?", at: at(12), turns: [{ at: at(12), q: "What does my travel note say about the VPN?", a: ANSWER.text, engine: "local", model: "Qwen3 4B", private: true, citations: ANSWER.citations, proposals: ANSWER.proposals, flagged: [] }] };
  const benches: Record<string, number> = { "qwen3-4b": 23.8, "qwen3-8b": 12.1 };
  return {
    "ask.send": async (): Promise<Reply> => ok({ stream: "s-5a1e00000001", engine: "local", why: "On this machine: it reads a private note", private: true, reasons: ["it reads a private note"], model: "Qwen3 4B", sample: true }),
    "ask.poll": async (): Promise<Reply> => ok({ delta: ANSWER.text, length: ANSWER.text.length, done: true, error: null, answer: ANSWER, conversation: conv.id, engine: "local", sample: true }),
    "ask.history": async (b: unknown): Promise<Reply> => ((b as { id?: string } | null)?.id ? ok({ sealed: true, conversation: conv }) : ok({ sealed: true, conversations: [{ id: conv.id, title: conv.title, at: conv.at, turns: 1, private: true, engines: ["local"] }, { id: "c-5a1e00000002", title: "How does the vault sign an approval?", at: at(180), turns: 3, private: false, engines: ["claude"] }] })),
    "ask.forget": async (): Promise<Reply> => ok({ forgotten: 0 }, "Forgotten (sample: nothing was kept)"),
    "ai.models": async (): Promise<Reply> => {
      const mem = { totalGb: 31.2, availGb: 18.4 };
      return ok({ machine: THINKPAD, mem, sample: true, models: MODELS.map((m, i) => ({ id: m.id, name: m.name, repo: m.repo, commit: m.commit, sha256: m.sha256, sizeGb: Math.round(m.size / 1e8) / 10, ramGb: m.ramGb, note: m.note, installed: i < 2, verified: i < 2 ? "match" : "never", verifiedAt: i < 2 ? at(60 * 24) : null, admitted: i < 2, why: i < 2 ? null : `${m.name} is not on this machine`, fit: fit(m, mem), bestPerSecond: benches[m.id] ?? null, lastBench: benches[m.id] ? { id: m.id, at: at(60 * 20), tokens: 160, seconds: Math.round(160 / benches[m.id]! * 100) / 100, perSecond: benches[m.id]! } : null, running: i === 0 })) });
    },
    "ai.verify": async (): Promise<Reply> => ok({ sample: true }, "Verified (sample: nothing was hashed)"),
    "ai.bench": async (): Promise<Reply> => ok({ id: "qwen3-4b", at: new Date(now).toISOString(), tokens: 160, seconds: 6.72, perSecond: 23.8, sample: true }, "Qwen3 4B: 23.8 tokens a second (sample)"),
  };
}
