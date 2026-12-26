// Which model each agent ran, and when that changed (22 Dec 2026, governance). Read per company from the records that
// exist: the engine's audit rows synced to the read model, agent.run (src/agents/loop.ts: the agent, the model it ran)
// and claude.read (src/claude/reader.ts: the reader's model). Never a second list. When an agent's model changes,
// every owner is told once (the daily job): the change, the agent, the model before and after. The first model seen for
// an agent is recorded without a notice (nothing changed). Every query carries the tenant id. Nothing here approves or pays.
import { logEvent } from "./log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const MODELS_SCHEMA = "CREATE TABLE IF NOT EXISTS agent_models_seen (tenant_id TEXT NOT NULL, agent TEXT NOT NULL, task TEXT NOT NULL, model TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (tenant_id, agent, task, model))";
const MODEL_EVENTS = ["agent.run", "claude.read"] as const;
/** The daily job looks this far back; a run older than that was seen by an earlier day's job. */
const LOOK_BACK_MS = 3 * 86_400_000;

export interface ModelSpan { model: string; from: string; to: string; runs: number }
/** One agent at one kind of task: an agent runs a different model for a different task, and that is no change. */
export interface AgentModels { agent: string; task: string; now: string; since: string; spans: ModelSpan[] }
/** A model an agent had not run before for that task, after its first. */
export interface ModelChange { agent: string; task: string; from_model: string; to_model: string; at: string }

type Row = { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string };
/**
 * The kind of task a row is about, without the case's own id: "ap.pay.AP-0001" is "ap.pay", "controller.review.2026-11"
 * is "controller.review", a reader's "extract_invoice" stays. The leading words only, lowercase letters and _.
 */
export const taskKind = (subject: string | null): string => {
  const parts = String(subject ?? "").split(".");
  const kept: string[] = [];
  for (const p of parts) { if (!/^[a-z_]{1,40}$/.test(p)) break; kept.push(p); }
  return kept.join(".") || "other";
};
const modelOf = (r: Row): { agent: string; task: string; model: string } | null => {
  try {
    const p = JSON.parse(r.payload_json) as { agent?: unknown; model?: unknown };
    const model = typeof p.model === "string" && /^[A-Za-z0-9._:@/-]{2,80}$/.test(p.model) ? p.model : null;
    if (!model) return null;
    const agent = r.event === "agent.run" && typeof p.agent === "string" ? p.agent : r.actor;
    return { agent: agent.slice(0, 60), task: taskKind(r.subject).slice(0, 60), model };
  } catch { return null; }
};

/** Each agent's models per kind of task, in order of use; a change is a model new to that agent and task, after the first. */
export function spansOf(rows: Row[]): { agents: AgentModels[]; changes: ModelChange[] } {
  const by = new Map<string, { agent: string; task: string; spans: ModelSpan[]; seen: Set<string> }>();
  const changes: ModelChange[] = [];
  for (const r of rows) {
    const m = modelOf(r);
    if (!m) continue;
    const k = `${m.agent}\u0000${m.task}`;
    const e = by.get(k) ?? { agent: m.agent, task: m.task, spans: [], seen: new Set<string>() };
    const last = e.spans[e.spans.length - 1];
    if (last && last.model === m.model) { last.to = r.ts; last.runs++; }
    else {
      if (last && !e.seen.has(m.model)) changes.push({ agent: m.agent, task: m.task, from_model: last.model, to_model: m.model, at: r.ts });
      e.spans.push({ model: m.model, from: r.ts, to: r.ts, runs: 1 });
    }
    e.seen.add(m.model);
    by.set(k, e);
  }
  const agents = [...by.values()].map((e) => ({ agent: e.agent, task: e.task, now: e.spans[e.spans.length - 1]!.model, since: e.spans[e.spans.length - 1]!.from, spans: e.spans }))
    .sort((a, b) => (a.agent === b.agent ? (a.task < b.task ? -1 : 1) : a.agent < b.agent ? -1 : 1));
  return { agents, changes };
}

/** The runs one answer reads at most, the newest ones: what runs now is never what falls off. */
export const MODEL_ROWS_MAX = 20_000;
/** The company's agents and their models, from its own audit rows; capped: older runs than these were left out. */
export async function agentModels(sql: Sql, tenantId: string): Promise<{ agents: AgentModels[]; changes: ModelChange[]; capped: boolean }> {
  const { rows, cut } = await new TenantDb(sql, tenantId).upTo<Row>("audit_rows", { event: { in: [...MODEL_EVENTS] } }, { order: ["seq"], desc: true, max: MODEL_ROWS_MAX });
  return { ...spansOf(rows.reverse()), capped: cut };
}

/**
 * Every company whose agent ran, for a kind of task, a model it had not run for it before: its owners told once per
 * such model. The first model seen for an agent and task is no change. Reads the last three days' runs only; the models
 * seen are kept (agent_models_seen). One company's failure never stops another's. Returns how many notices went out.
 */
export async function noticeModelChanges(env: OwnerNoticeEnv, now: Date): Promise<number> {
  await env.sql.run(MODELS_SCHEMA);
  const since = new Date(now.getTime() - LOOK_BACK_MS).toISOString();
  const tenants = await env.sql.all<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM audit_rows WHERE ts >= ? AND event IN ('agent.run', 'claude.read')", [since]);
  let told = 0;
  for (const { tenant_id } of tenants) {
    try { told += await noticeFor(env, tenant_id, since, now); }
    catch (e) { logEvent("error", "model_change_notice_failed", { tenant: tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  return told;
}

async function noticeFor(env: OwnerNoticeEnv, tenantId: string, since: string, now: Date): Promise<number> {
  let told = 0;
  const { rows, cut } = await new TenantDb(env.sql, tenantId).upTo<Row>("audit_rows", { event: { in: [...MODEL_EVENTS] }, ts: { op: ">=", v: since } }, { order: ["seq"], desc: true, max: MODEL_ROWS_MAX });
  if (cut) logEvent("warn", "model_rows_cut", { tenant: tenantId, read: rows.length }, now);
  // The first run of each agent, task and model, oldest first: one question to the database each, however many runs.
  const first = new Set<string>();
  for (const r of rows.reverse()) {
    const m = modelOf(r), k = m ? `${m.agent}\u0000${m.task}\u0000${m.model}` : "";
    if (!m || first.has(k)) continue;
    first.add(k);
    const seen = await env.sql.all<{ model: string }>("SELECT model FROM agent_models_seen WHERE tenant_id = ? AND agent = ? AND task = ?", [tenantId, m.agent, m.task]);
    if (seen.some((x) => x.model === m.model)) continue;
    // Kept first, so a second run of the job (or two at once) tells nobody twice.
    const kept = await env.sql.run("INSERT INTO agent_models_seen (tenant_id, agent, task, model, since) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", [tenantId, m.agent, m.task, m.model, r.ts]);
    if (kept.changes !== 1 || !seen.length) continue;
    const before = seen.map((x) => x.model).join(", ");
    await tellEveryOwner(env, tenantId, { kind: "agent.model_changed", actor: "purser", hook: "security.agent_model_changed", detail: { agent: m.agent, task: m.task, from_model: before, to_model: m.model, at: r.ts },
      say: `The agent ${m.agent} now also runs ${m.model} for ${m.task} (before: ${before}), since ${r.ts.slice(0, 16).replace("T", " ")} UTC. It can still never approve or pay. See Agents, Models.` }, now);
    told++;
  }
  return told;
}
