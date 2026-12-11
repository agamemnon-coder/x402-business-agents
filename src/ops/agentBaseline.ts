// X-PLAN-063: each agent's behaviour against its own baseline, read from the audit log (the hash-chained record of what
// every actor did). Per agent: how many rows it wrote in the last 24 hours against the median of its 14 days before,
// and any kind of event it wrote now that it never wrote in those 14 days. A drift is a warning on /health
// (agent_behaviour_drift): it tells a person, it never stops or changes anything. An agent with fewer than 7 active days
// in the 14 has no baseline yet and is not judged; people, the system and the command line are not agents here.
import type { DB } from "../db/open.js";

const DAY = 86_400_000;
const BASELINE_DAYS = 14;
const MIN_ACTIVE_DAYS = 7;
/** A day is a drift at three times the median day, and only from this many rows (a quiet agent's 1 to 4 is not one). */
const FACTOR = 3;
const MIN_ROWS = 20;
/** Actors that are agents: the company's own and outside ones (ext:<id>). */
const AGENTS = ["claude", "sourcing", "support", "treasury", "checker", "payer", "controller", "books"];
const isAgent = (a: string) => AGENTS.includes(a) || /^ext:[A-Za-z0-9_-]{1,64}$/.test(a);

export interface AgentDrift { agent: string; kind: "volume" | "new_event"; last24h: number; median: number; events: string[] }

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

export function agentDrifts(db: DB, now: Date): AgentDrift[] {
  const t = now.getTime();
  const from = new Date(t - (BASELINE_DAYS + 1) * DAY).toISOString(), cut = new Date(t - DAY).toISOString(), to = now.toISOString();
  const rows = db.prepare("SELECT actor, event, ts FROM audit_log WHERE ts >= ? AND ts <= ?").all(from, to) as { actor: string; event: string; ts: string }[];
  const by = new Map<string, { days: number[]; seen: Set<string>; recent: number; recentEvents: Set<string> }>();
  for (const r of rows) {
    if (!isAgent(r.actor)) continue;
    let a = by.get(r.actor);
    if (!a) by.set(r.actor, (a = { days: new Array<number>(BASELINE_DAYS).fill(0), seen: new Set(), recent: 0, recentEvents: new Set() }));
    if (r.ts > cut) { a.recent++; a.recentEvents.add(r.event); continue; }
    const day = Math.floor((Date.parse(cut) - Date.parse(r.ts)) / DAY);
    if (day >= 0 && day < BASELINE_DAYS) { a.days[day]!++; a.seen.add(r.event); }
  }
  const out: AgentDrift[] = [];
  for (const [agent, a] of [...by].sort(([x], [y]) => x.localeCompare(y))) {
    if (a.days.filter((n) => n > 0).length < MIN_ACTIVE_DAYS) continue;
    const m = median(a.days);
    const fresh = [...a.recentEvents].filter((e) => !a.seen.has(e)).sort();
    if (a.recent >= MIN_ROWS && a.recent >= FACTOR * m) out.push({ agent, kind: "volume", last24h: a.recent, median: m, events: fresh });
    else if (fresh.length) out.push({ agent, kind: "new_event", last24h: a.recent, median: m, events: fresh });
  }
  return out;
}
