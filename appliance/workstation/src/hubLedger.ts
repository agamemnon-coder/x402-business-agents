// The hub's tasks in the agent run ledger (ROADMAP-AGENTS P0 11, "every run is a row"): each attempt at a catalogue
// task (hub.ts runTask) becomes rows of the same append-only, hash-chained ledger the agents write (agentRuns.ts),
// under the registry's "Hub tasks" entry: a refused attempt is one "end" row with its reason (not in the catalogue,
// the role, the gate); a task that runs is a "start" row and an "end" row with its outcome.
//
// A row holds the task's kind, never its parameters, a PIN or a key; the summary is scrubbed like every run summary.
// Hub tasks are a person's, behind the role and the gate, so the agents' kill switch does not hold them (agentControl
// governs agents that start themselves); they are recorded, not stopped, here.
import { randomBytes } from "node:crypto";
import { findAgent, REGISTRY, type Agent } from "./agentRegistry.js";
import type { Reason, RunLedger, RunRow, Who } from "./agentRuns.js";
import type { HubRuns, Task } from "./hub.js";

export const HUB_AGENT = "hub-tasks";
const KIND_RE = /^[a-z][a-z0-9_.]{1,40}$/;
const REASON_OF: Record<"not_in_catalogue" | "role" | "gate", Reason> = { not_in_catalogue: "schema_refused", role: "role_refused", gate: "gate_refused" };

export function hubRunRecorder(ledger: RunLedger, o: { id?: () => string; registry?: readonly Agent[] } = {}): HubRuns {
  const agent = findAgent(HUB_AGENT, o.registry ?? REGISTRY);
  if (!agent) throw new Error("the registry has no Hub tasks entry, so hub runs cannot be rows");
  const id = o.id ?? (() => randomBytes(8).toString("hex"));
  const open = new Map<string, { kind: string; role: Who }>();
  const kind = (k: string) => (KIND_RE.test(k) ? k : "unknown");
  const base = (run_id: string, k: string, role: Who) => ({
    run_id, agent_id: agent.id, definition_sha256: agent.definition_sha256, trigger: { kind: "person" as const, ref: `hub:${k}` }, started_by: role,
    model: agent.model, tokens_in: null, tokens_out: null, cost_estimate_cents: null, tools_refused: [] as string[], proposals: [] as string[],
  });
  return {
    refused(k, role, code, detail) {
      const kk = kind(k);
      ledger.append({ ...base(`run_${id()}`, kk, role), event: "end", outcome: "refused", reason: REASON_OF[code], tools_called: [], tools_refused: [kk], summary: `${kk}: ${detail}` });
    },
    start(t: Task, role) {
      const run_id = `run_${id()}`, kk = kind(t.kind);
      ledger.append({ ...base(run_id, kk, role), event: "start", outcome: "running", reason: null, tools_called: [], summary: `${kk} started` });
      open.set(run_id, { kind: kk, role });
      return run_id;
    },
    end(run_id, outcome, summary) {
      const r = open.get(run_id);
      if (!r) return;
      open.delete(run_id);
      ledger.append({ ...base(run_id, r.kind, r.role), event: "end", outcome, reason: outcome === "failed" ? "task_failed" : null, tools_called: [r.kind], summary: `${r.kind}: ${summary}` });
    },
  };
}

/** The hub's rows of a ledger, for a view or a test. */
export const hubRows = (rows: readonly RunRow[], registry: readonly Agent[] = REGISTRY): RunRow[] => {
  const a = findAgent(HUB_AGENT, registry);
  return a ? rows.filter((r) => r.agent_id === a.id) : [];
};
