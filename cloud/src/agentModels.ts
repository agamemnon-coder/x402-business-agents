// Which model each agent ran, and when that changed (22 Dec 2026, governance). Read per company from the records that
// exist: the engine's audit rows synced to the read model, agent.run (src/agents/loop.ts: the agent, the model it ran)
// and claude.read (src/claude/reader.ts: the reader's model). Never a second list. When an agent's model changes,
// every owner is told once (the daily job): the change, the agent, the model before and after. The first model seen for
// an agent is recorded without a notice (nothing changed). Every query carries the tenant id. Nothing here approves or pays.
import { bump } from "./auth.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const MODELS_SCHEMA = "CREATE TABLE IF NOT EXISTS agent_models_seen (tenant_id TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (tenant_id, agent))";
const MODEL_EVENTS = ["agent.run", "claude.read"] as const;
/** The daily job looks this far back; a run older than that was seen by an earlier day's job. */
const LOOK_BACK_MS = 3 * 86_400_000;

export interface ModelSpan { model: string; from: string; to: string; runs: number }
export interface AgentModels { agent: string; now: string; since: string; spans: ModelSpan[] }
export interface ModelChange { agent: string; from_model: string; to_model: string; at: string }

type Row = { seq: number; ts: string; actor: string; event: string; payload_json: string };
const modelOf = (r: Row): { agent: string; model: string } | null => {
  try {
    const p = JSON.parse(r.payload_json) as { agent?: unknown; model?: unknown };
    const model = typeof p.model === "string" && /^[A-Za-z0-9._:@/-]{2,80}$/.test(p.model) ? p.model : null;
    if (!model) return null;
    const agent = r.event === "agent.run" && typeof p.agent === "string" ? p.agent : r.actor;
    return { agent: agent.slice(0, 60), model };
  } catch { return null; }
};

/** Each agent's models in order of use: one span per run of the same model. */
export function spansOf(rows: Row[]): { agents: AgentModels[]; changes: ModelChange[] } {
  const by = new Map<string, ModelSpan[]>();
  const changes: ModelChange[] = [];
  for (const r of rows) {
    const m = modelOf(r);
    if (!m) continue;
    const spans = by.get(m.agent) ?? [];
    const last = spans[spans.length - 1];
    if (last && last.model === m.model) { last.to = r.ts; last.runs++; }
    else {
      if (last) changes.push({ agent: m.agent, from_model: last.model, to_model: m.model, at: r.ts });
      spans.push({ model: m.model, from: r.ts, to: r.ts, runs: 1 });
    }
    by.set(m.agent, spans);
  }
  const agents = [...by].map(([agent, spans]) => ({ agent, now: spans[spans.length - 1]!.model, since: spans[spans.length - 1]!.from, spans })).sort((a, b) => (a.agent < b.agent ? -1 : 1));
  return { agents, changes };
}

/** The company's agents and their models, from its own audit rows. */
export async function agentModels(sql: Sql, tenantId: string): Promise<{ agents: AgentModels[]; changes: ModelChange[] }> {
  const rows = await new TenantDb(sql, tenantId).select<Row>("audit_rows", { event: { in: [...MODEL_EVENTS] } }, { order: ["seq"], limit: 50_000 });
  return spansOf(rows);
}

/**
 * Every company whose agent ran a model other than the one last seen: its owners told once per change. Reads the last
 * three days' runs only; the model seen is kept per agent (agent_models_seen). Returns how many notices went out.
 */
export async function noticeModelChanges(env: OwnerNoticeEnv, now: Date): Promise<number> {
  await env.sql.run(MODELS_SCHEMA);
  const since = new Date(now.getTime() - LOOK_BACK_MS).toISOString();
  const tenants = await env.sql.all<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM audit_rows WHERE ts >= ? AND event IN ('agent.run', 'claude.read')", [since]);
  let told = 0;
  for (const { tenant_id } of tenants) {
    const rows = await new TenantDb(env.sql, tenant_id).select<Row>("audit_rows", { event: { in: [...MODEL_EVENTS] }, ts: { op: ">=", v: since } }, { order: ["seq"], limit: 20_000 });
    for (const r of rows) {
      const m = modelOf(r);
      if (!m) continue;
      const seen = await env.sql.first<{ model: string; since: string }>("SELECT model, since FROM agent_models_seen WHERE tenant_id = ? AND agent = ?", [tenant_id, m.agent]);
      // A run from before the model last seen began is history, not a change (the job looks back three days each time).
      if (seen && (seen.model === m.model || r.ts <= seen.since)) continue;
      await env.sql.run("INSERT INTO agent_models_seen (tenant_id, agent, model, since) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, agent) DO UPDATE SET model = excluded.model, since = excluded.since", [tenant_id, m.agent, m.model, r.ts]);
      if (!seen) continue;
      if ((await bump(env.sql, `modelchange:${tenant_id}:${m.agent}:${m.model}:${r.seq}`, Math.floor(now.getTime() / 1000) + 400 * 86_400, 1)) !== 1) continue;
      await tellEveryOwner(env, tenant_id, { kind: "agent.model_changed", actor: "purser", hook: "security.agent_model_changed", detail: { agent: m.agent, from_model: seen.model, to_model: m.model, at: r.ts },
        say: `The agent ${m.agent} now runs ${m.model} (before: ${seen.model}), since ${r.ts.slice(0, 16).replace("T", " ")} UTC. It can still never approve or pay. See Agents, Models.` }, now);
      told++;
    }
  }
  return told;
}
