// npm run replay-decision <run_id> (AI-governance review, v1.7.0; EU AI Act Art. 12): an agent's run rebuilt from what
// its agent.run row stored (the model, effort, turns, tokens, the SHA-256 of the system prompt and tools it sent, the
// commit, and the first user turn as sent, sealed beside the chain and erasable) and the code at this checkout (the system prompt and tools, read offline as
// the change gate reads them, src/evals/manifest.ts). It prints the exact first request and whether each hash matches
// the run's; where one differs, it names the commit to check out. Offline: no model is called, no network is used.

import { ERASED_TEXT, readAuditText, UNREADABLE_TEXT } from "../audit/erasable.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { contractOf, GATED, requestOf } from "./manifest.js";

interface StoredRequest {
  model: string; effort: string; max_turns: number | null; max_tokens: number;
  system_sha256: string; tools_sha256: string; prompt_sha256: string; commit: string | null;
}

export interface Replay { ok: boolean; request: Record<string, unknown> | null; lines: string[] }

export async function replayDecision(db: DB, runId: string): Promise<Replay> {
  const rows = db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = 'agent.run'").all() as { actor: string; subject: string; payload_json: string }[];
  const hit = rows.map((r) => ({ ...r, p: JSON.parse(r.payload_json) as { agent?: string; run_id?: string; request?: StoredRequest | null; replay_prompt?: unknown; replay?: { prompt?: string } } })).find((r) => r.p.run_id === runId);
  if (!hit) return { ok: false, request: null, lines: [`no agent.run row with run_id ${runId} in this ledger`] };
  const stored = hit.p.request;
  // Sealed beside the chain since 2 Dec (should-fix 5), read through readAuditText: "[erased]" once erased. A row written
  // before keeps it on the chain, under replay.prompt.
  const sealed = hit.p.replay_prompt !== undefined ? readAuditText(db, hit.p.replay_prompt) : hit.p.replay?.prompt;
  const prompt = typeof sealed === "string" ? sealed : undefined;
  const gone = prompt === ERASED_TEXT || prompt === UNREADABLE_TEXT ? prompt : null;
  if (!stored || prompt === undefined) return { ok: false, request: null, lines: [`${runId}: recorded before v1.7.0, without the request's hashes and prompt; it cannot be replayed`] };

  // The gated agent whose code sends this system prompt and these tools; else the one of the same name.
  const contracts = await Promise.all(GATED.filter((g) => g.run).map(async (g) => ({ g, c: await contractOf(g) })));
  const same = contracts.find(({ c }) => c.system_sha256 === stored.system_sha256 && c.tools_sha256 === stored.tools_sha256)
    ?? contracts.find(({ g }) => g.agent === hit.p.agent) ?? null;
  const lines = [`run ${runId}: agent ${hit.p.agent ?? hit.actor}, task ${hit.subject}, recorded at commit ${stored.commit ?? "unknown"}`];
  if (!same) return { ok: false, request: null, lines: [...lines, "no gated agent's code sends this request (src/evals/manifest.ts GATED): nothing to rebuild it from"] };
  const code = await requestOf(same.g.agent);
  if (!code) return { ok: false, request: null, lines: [...lines, `${same.g.agent}: its eval case started no run`] };

  const at = stored.commit ? `check out ${stored.commit} and replay there` : "the run's commit is unknown";
  const check = (what: string, run: string, now: string) => (run === now ? `${what}: matches (${now.slice(0, 16)}…)` : `${what}: DIFFERS: the run sent ${run.slice(0, 16)}…, this checkout sends ${now.slice(0, 16)}…; ${at}`);
  const promptNow = sha256Hex(prompt);
  lines.push(
    `agent as gated: ${same.g.agent}`,
    check("system prompt", stored.system_sha256, same.c.system_sha256),
    check("tool schemas", stored.tools_sha256, same.c.tools_sha256 ?? ""),
    gone === ERASED_TEXT ? "first user turn: [erased] (its text was erased from beside the audit chain, docs/privacy/crypto-shredding.md); its SHA-256 as sent is recorded"
      : gone ? "first user turn: [unreadable] (its sealed text is changed or lost: npm run verify); its SHA-256 as sent is recorded"
      : promptNow === stored.prompt_sha256 ? "first user turn: matches the hash of the prompt sent" : "first user turn: the stored text differs from the prompt sent (the audit log masks full account numbers, src/audit/log.ts); its SHA-256 as sent is recorded",
    `model ${stored.model}, effort ${stored.effort}, at most ${stored.max_turns ?? "?"} turns of ${stored.max_tokens} tokens; no server-side fallback`,
  );
  // Without its first user turn the request is not rebuilt exactly.
  const ok = stored.system_sha256 === same.c.system_sha256 && stored.tools_sha256 === same.c.tools_sha256 && !gone;
  // The request exactly as src/agents/loop.ts sends its first turn.
  const request = {
    model: stored.model, max_tokens: stored.max_tokens,
    system: [{ type: "text", text: code.system, cache_control: { type: "ephemeral" } }],
    tools: code.tools, messages: [{ role: "user", content: prompt }], output_config: { effort: stored.effort },
  };
  return { ok, request, lines };
}
