// The army's scheduler (ROADMAP-AGENTS P1 65, 73, 74): each scheduled agent of the registry has a typed schedule
// ("daily 06:20 UTC", "weekly Mon 07:20 UTC", "every 6 hours"), the systemd OnCalendar line its timer uses, and a
// tick that starts the agents that are due through the runner (agentRuns.ts), so every start is a run row with the
// trigger "schedule" and every guard holds: the registry, the kill switch, the budget, the tools.
//
// A schedule only proposes. It never sends and never approves: there is no send, approve or pay sink in the registry
// (agentRegistry.ts SINKS), and the scheduler refuses, in code, an agent that could draft outreach, a post or a message
// (day shift: a person is present for those, P1 74) or one that proposes money (the payables chain runs on events).
import { z } from "zod";
import { type Agent, REGISTRY, type ToolName } from "./agentRegistry.js";
import type { RunHandle, RunRow, createRunner } from "./agentRuns.js";
import { TEMPLATE_OF } from "./agentTemplates.js";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const Schedule = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("daily"), h: z.number().int().min(0).max(23), m: z.number().int().min(0).max(59) }),
  z.strictObject({ kind: z.literal("weekly"), dow: z.number().int().min(0).max(6), h: z.number().int().min(0).max(23), m: z.number().int().min(0).max(59) }),
  z.strictObject({ kind: z.literal("every"), hours: z.number().int().refine((n) => [1, 2, 3, 4, 6, 8, 12].includes(n), "a divisor of 24") }),
]);
export type Schedule = z.infer<typeof Schedule>;

/** Parse a registry schedule string; null when it is not one of the three shapes. */
export function parseSchedule(s: unknown): Schedule | null {
  if (typeof s !== "string") return null;
  let m = /^daily (\d{2}):(\d{2}) UTC$/.exec(s);
  if (m) { const r = Schedule.safeParse({ kind: "daily", h: Number(m[1]), m: Number(m[2]) }); return r.success ? r.data : null; }
  m = /^weekly (Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{2}):(\d{2}) UTC$/.exec(s);
  if (m) { const r = Schedule.safeParse({ kind: "weekly", dow: DOW.indexOf(m[1] as (typeof DOW)[number]), h: Number(m[2]), m: Number(m[3]) }); return r.success ? r.data : null; }
  m = /^every (\d{1,2}) hours?$/.exec(s);
  if (m) { const r = Schedule.safeParse({ kind: "every", hours: Number(m[1]) }); return r.success ? r.data : null; }
  return null;
}

const p2 = (n: number) => String(n).padStart(2, "0");
/** The systemd.time OnCalendar expression for the agent's timer (UTC). */
export function onCalendar(s: Schedule): string {
  if (s.kind === "daily") return `*-*-* ${p2(s.h)}:${p2(s.m)}:00 UTC`;
  if (s.kind === "weekly") return `${DOW[s.dow]} *-*-* ${p2(s.h)}:${p2(s.m)}:00 UTC`;
  return `*-*-* 00/${s.hours}:00:00 UTC`;
}

/** The latest slot at or before `now`. */
export function lastSlot(s: Schedule, now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (s.kind === "every") { const h = Math.floor(now.getUTCHours() / s.hours) * s.hours; return new Date(d.getTime() + h * 3_600_000); }
  const at = (day: Date) => new Date(day.getTime() + (s.h * 60 + s.m) * 60_000);
  if (s.kind === "daily") { const t = at(d); return t <= now ? t : new Date(t.getTime() - 86_400_000); }
  const back = (d.getUTCDay() - s.dow + 7) % 7;
  const t = at(new Date(d.getTime() - back * 86_400_000));
  return t <= now ? t : new Date(t.getTime() - 7 * 86_400_000);
}

/** Tools a scheduled run may never hold: outreach, posts and messages wait for a person; money runs on events. */
export const NOT_ON_SCHEDULE: readonly ToolName[] = ["draft.outreach", "draft.message", "draft.post", "payment.propose", "books.propose"];

/** Why this agent may not run on a schedule, or null. */
export function scheduleRefusal(a: Agent): string | null {
  if (a.trigger !== "schedule") return `${a.name} is started by a ${a.trigger}, not a schedule`;
  if (!parseSchedule(a.schedule)) return `${a.name}'s schedule "${String(a.schedule)}" is not daily, weekly or every N hours`;
  if (a.may_touch_money) return `${a.name} proposes money: the payables chain runs on events, never on a timer`;
  if (TEMPLATE_OF[a.slug] === "outreach") return `${a.name} drafts outreach: a person starts it (day shift)`;
  const held = a.tools.find((t) => NOT_ON_SCHEDULE.includes(t));
  if (held) return `${a.name} holds ${held}, which never runs on a schedule`;
  return null;
}

/** Every scheduled agent of the registry with its schedule and timer line; problems for any that may not run so. */
export function schedulePlan(registry: readonly Agent[] = REGISTRY): { agents: { id: string; slug: string; name: string; schedule: string; on_calendar: string }[]; problems: string[] } {
  const agents: { id: string; slug: string; name: string; schedule: string; on_calendar: string }[] = [], problems: string[] = [];
  for (const a of registry.filter((x) => x.trigger === "schedule")) {
    const why = scheduleRefusal(a);
    if (why) { problems.push(`${a.slug}: ${why}`); continue; }
    agents.push({ id: a.id, slug: a.slug, name: a.name, schedule: a.schedule!, on_calendar: onCalendar(parseSchedule(a.schedule)!) });
  }
  return { agents, problems };
}

/** Is the agent due: no scheduled start of it since its last slot? From the ledger's rows only. */
export function isDue(a: Agent, rows: readonly RunRow[], now: Date): boolean {
  const s = parseSchedule(a.schedule);
  if (!s || scheduleRefusal(a)) return false;
  const slot = lastSlot(s, now).toISOString();
  return !rows.some((r) => r.agent_id === a.id && r.trigger.kind === "schedule" && r.at >= slot);
}

export type Runner = ReturnType<typeof createRunner>;
export interface TickResult { started: string[]; refused: { slug: string; reason: string }[]; skipped: string[] }

/**
 * One scheduler tick: start each due agent through the runner (trigger "schedule", started by "system"), hand its run
 * to `work` (the agent's own loop; it may read and propose, nothing else exists), and end the run if work left it
 * open. A refusal (kill switch, retired, no owner) is the runner's row; the scheduler does not retry it.
 */
export async function tick(o: { runner: Runner; rows: () => readonly RunRow[]; now: Date; registry?: readonly Agent[]; work?: (a: Agent, run: RunHandle) => Promise<void> | void }): Promise<TickResult> {
  const out: TickResult = { started: [], refused: [], skipped: [] };
  for (const a of (o.registry ?? REGISTRY).filter((x) => x.trigger === "schedule")) {
    const why = scheduleRefusal(a);
    if (why) { out.skipped.push(a.slug); continue; }
    if (!isDue(a, o.rows(), o.now)) continue;
    const s = o.runner.start(a.id, { kind: "schedule", ref: a.schedule! }, "system");
    if (!s.ok) { out.refused.push({ slug: a.slug, reason: s.reason }); continue; }
    out.started.push(a.slug);
    try { await o.work?.(a, s.run); s.run.end("done", `${a.name}: scheduled run done; anything it found waits as a proposal`); }
    catch (e) { s.run.end("failed", `${a.name}: ${(e as Error).message}`.slice(0, 200), "model_error"); }
  }
  return out;
}
