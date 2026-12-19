// The kill switch for agents (ROADMAP-AGENTS P0 30): one press pauses one agent or every agent; a paused agent starts
// nothing and finishes nothing (the runner reads this state before every tool call, agentRuns.ts). Pausing only takes
// away, so it needs no PIN, like the machine's panic.now. Resuming needs the operator's PIN and a touch of their key
// over exactly that resume, through the existing gate (gate.ts, gated.ts Outward "agents.resume"): no model, agent or
// page can lift a stop on its own.
//
// Fail closed: a control file that exists but does not parse reads as "every agent stopped".
//
// Where it lives: the gate's directory (AGENT_CONTROL_FILE, owned by purser-gate, readable by the desktop user), so no
// program running as the owner (an agent included) can lift a stop by editing it. purser-desk asks the gate to write a
// new state ("agents.control"), and the gate takes only a state that tightens (onlyTightens); a resume is the gate's own
// write after the PIN and key (purser-gated's execute "agents.resume", lift()).
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { AGENT_ID_RE, type Agent } from "./agentRegistry.js";

export const CONTROL_SCHEMA = "purser.agent-control/v1";
/** The kill switch's state, in the gate's directory (see above). */
export const AGENT_CONTROL_FILE = "/var/lib/purser-gate/agents-control.json";
const Who = z.enum(["operator", "approver", "auditor", "system"]);
const Stop = z.strictObject({ at: z.string().datetime(), by: Who, reason: z.string().max(160) });
export const ControlState = z.strictObject({
  schema: z.literal(CONTROL_SCHEMA),
  global: Stop.nullable(),
  paused: z.record(z.string().regex(AGENT_ID_RE), Stop),
});
export type ControlState = z.infer<typeof ControlState>;
export const OPEN: ControlState = { schema: CONTROL_SCHEMA, global: null, paused: {} };

/** What a pause or a resume names: one agent by id, or every agent. */
export const Target = z.union([z.string().regex(AGENT_ID_RE), z.literal("all")]);
export type Target = z.infer<typeof Target>;
/** The action the gate confirms on its secure screen to lift a stop. */
export const ResumeAction = z.strictObject({ kind: z.literal("agents.resume"), agent: Target });
export type ResumeAction = z.infer<typeof ResumeAction>;

export function loadControl(file: string): ControlState {
  if (!existsSync(file)) return OPEN;
  try { return ControlState.parse(JSON.parse(readFileSync(file, "utf8"))); } catch {
    return { ...OPEN, global: { at: new Date().toISOString(), by: "system", reason: "the kill switch's file did not parse: every agent stays stopped until the owner resumes" } };
  }
}

/** Lift a stop: "all" clears the global stop, an id its own pause. Pure; only the gate calls it, after PIN and key. */
export function lift(s: ControlState, target: Target): ControlState {
  const t = Target.parse(target);
  if (t === "all") return { ...s, global: null };
  const paused = { ...s.paused };
  delete paused[t];
  return { ...s, paused };
}

/** True when `next` keeps every stop `prev` has (a global stop stays global, every paused agent stays paused): the only
 *  states the gate writes without the PIN and key. */
export function onlyTightens(prev: ControlState, next: ControlState): boolean {
  if (prev.global && !next.global) return false;
  return Object.keys(prev.paused).every((id) => Object.prototype.hasOwnProperty.call(next.paused, id));
}

/** Pause one agent or all: pure, always allowed (it only takes away). */
export function pause(s: ControlState, target: Target, by: z.infer<typeof Who>, reason: string, now: Date): ControlState {
  const t = Target.parse(target);
  const stop = { at: now.toISOString(), by, reason: reason.replace(/\s+/g, " ").slice(0, 160) || "paused by the owner" };
  return t === "all" ? { ...s, global: stop } : { ...s, paused: { ...s.paused, [t]: stop } };
}

export type Authorize = (action: ResumeAction) => Promise<{ ok: true } | { ok: false; code?: string; reason: string }> | { ok: true } | { ok: false; code?: string; reason: string };

/**
 * Lift a stop, only after the gate said yes to exactly this resume. "all" lifts the global stop; each agent's own pause
 * stays until it is lifted by name. Nothing changes on a refusal.
 */
export async function resume(s: ControlState, target: unknown, authorize: Authorize): Promise<{ ok: true; state: ControlState } | { ok: false; code: string; reason: string; state: ControlState }> {
  const t = Target.safeParse(target);
  if (!t.success) return { ok: false, code: "bad_target", reason: "an agent id (agt_…) or all", state: s };
  let g: Awaited<ReturnType<Authorize>>;
  try { g = await authorize({ kind: "agents.resume", agent: t.data }); } catch { g = { ok: false, code: "gate", reason: "the gate did not answer" }; }
  if (!g.ok) return { ok: false, code: g.code ?? "gate", reason: g.reason, state: s };
  if (t.data === "all") return { ok: true, state: { ...s, global: null } };
  const paused = { ...s.paused }; delete paused[t.data];
  return { ok: true, state: { ...s, paused } };
}

export type Verdict = { ok: true } | { ok: false; reason: "kill_switch" | "retired" | "no_owner"; detail: string };
/** May this agent start (or go on)? Retired and ownerless agents never; a stopped or paused one not until resumed. */
export function mayRun(a: Agent, s: ControlState): Verdict {
  if (a.status === "retired") return { ok: false, reason: "retired", detail: `${a.name} is retired: it keeps its history and starts nothing` };
  if (!a.owner) return { ok: false, reason: "no_owner", detail: `${a.name} has no owner of record, so code keeps it paused` };
  if (s.global) return { ok: false, reason: "kill_switch", detail: `every agent is stopped (${s.global.reason})` };
  const p = s.paused[a.id];
  if (p) return { ok: false, reason: "kill_switch", detail: `${a.name} is paused (${p.reason})` };
  return { ok: true };
}
