// The Brain's command centre: one read that folds the weak spots (./health.ts), the agents and their gates (./flow.ts),
// the vector space (./embed.ts) and the notes (./model.ts) into a posture: a threat level with the reasons that make
// it, tiles, a radar of what is weak where, a feed of what happened, and the notes' own pulse by day. Every number is
// a count of something read here; there are no amounts, and nothing is guessed. Pure: the same reads give the same
// picture, so the report printed from it says what the screen said.
import type { Flow } from "./flow.js";
import type { Health, Severity } from "./health.js";
import type { BrainNote } from "./model.js";
import { z } from "zod";

export type Posture = "calm" | "guarded" | "elevated" | "high" | "severe";
export interface Blip { id: string; at: string; title: string; severity: Severity; sector: number; angle: number; r: number }
export interface Tile { id: string; label: string; /** null: not known yet (the Space view has not built the vector space). */ value: number | null; of: number | null; level: "ok" | "warn" | "bad"; says: string }
export interface Command {
  threat: { level: number; posture: Posture; why: string[] };
  tiles: Tile[];
  sectors: { id: string; label: string; weak: number; worst: Severity | null }[];
  blips: Blip[];
  feed: { at: string; who: string; text: string; level: "ok" | "warn" | "bad" }[];
  pulse: { day: string; learned: number; changed: number }[];
  gates: { id: string; label: string; fn: string }[];
  checklist: Checklist | null;
  sentence: string;
}

const RADIUS: Record<Severity, number> = { critical: 0.25, high: 0.45, medium: 0.68, low: 0.88 };
/** The radar's sectors: where a weak spot sits, from the start of its `at` (an area, a file, an app). */
const SECTORS = [
  { id: "money", label: "Money path", match: /(src\/(policy|executors|payouts|passkey|airwallex|metal|ap)\/|cloud|money|approv|payer|payment|payout|invoice|\bbank|ledger)/i },
  { id: "keys", label: "Keys & crypto", match: /(crypto|\bpq|post-quantum|\bkeys?\b|tpm|\bseal|signature|passkey|ml-dsa|ml-kem)/i },
  { id: "agents", label: "Agents & models", match: /(agent|\bmodels?\b|brain|claude|prompt|\bai\b|\bllm)/i },
  { id: "os", label: "OS & image", match: /(appliance|\bimage|\bos\b|boot|systemd|rootfs|desk|workstation|fedora|kernel)/i },
  { id: "net", label: "Network & partners", match: /(egress|network|webhook|partner|vps|contabo|https?\b|\btls|\bdns|firewall|proxy)/i },
  { id: "ops", label: "Owner & operations", match: /./ },
] as const;

const fnv = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
export const sectorOf = (at: string): number => SECTORS.findIndex((s) => s.match.test(at));

export function posture(level: number): Posture {
  return level >= 75 ? "severe" : level >= 55 ? "high" : level >= 30 ? "elevated" : level >= 10 ? "guarded" : "calm";
}

/** The master checklist (docs/security/master-checklist/tracker.json) as counts: done of what applies, and who has the rest. */
export interface Checklist { done: number; applies: number; total: number; partial: number; open_code: number; open_owner: number; open_partner: number }
const Tracker = z.object({ items: z.array(z.object({ status: z.string().max(40) }).passthrough()).max(20_000) });
export function checklistOf(tracker: unknown): Checklist | null {
  const t = Tracker.safeParse(tracker); if (!t.success) return null;
  const n = (s: string) => t.data.items.filter((i) => i.status === s).length, total = t.data.items.length;
  return { done: n("done"), applies: total - n("not_applicable") - n("duplicate"), total, partial: n("partial"), open_code: n("open_code"), open_owner: n("open_owner"), open_partner: n("open_partner") };
}

export function command(input: { health: Health; flow: Flow; notes: readonly BrainNote[]; contradictions: number; /** null until the Space view has built the vector space for the notes as they are (./service.ts clusters()). */ clusters: number | null; now: Date; tracker?: unknown }): Command {
  const checklist = checklistOf(input.tracker);
  const { health: h, flow, notes } = input;
  const c = h.counts.weak;
  const bad = flow.events.filter((e) => e.level === "bad").length, warn = flow.events.filter((e) => e.level === "warn").length;
  const stale = notes.filter((n) => n.status === "stale").length, disputed = notes.filter((n) => n.status === "disputed").length;
  const untrusted = notes.filter((n) => n.untrusted).length, current = notes.filter((n) => n.status === "current").length;
  // The level: each cause a band of its own that fills with diminishing returns, so a hundred medium findings never
  // read as one critical, and one cause never hides another. The bands add up to 100.
  const band = (max: number, n: number, half: number) => max * (1 - Math.exp(-n / half));
  const parts: [number, string][] = [
    [band(40, c.critical, 1.5), `${c.critical} critical weak spot${c.critical === 1 ? "" : "s"}`],
    [band(25, c.high, 8), `${c.high} high`],
    [band(15, c.medium, 40) + band(5, c.low, 40), `${c.medium} medium, ${c.low} low`],
    [band(10, bad * 3 + warn, 10), `${bad} bad and ${warn} warning event${bad + warn === 1 ? "" : "s"} from the agents`],
    [band(5, input.contradictions + disputed, 3), `${input.contradictions} contradiction${input.contradictions === 1 ? "" : "s"} waiting, ${disputed} disputed note${disputed === 1 ? "" : "s"}`],
  ];
  const level = Math.min(100, Math.round(parts.reduce((s2, [v]) => s2 + v, 0)));
  const why = parts.filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]).map(([, t]) => t);

  const sectors = SECTORS.map((s) => ({ id: s.id, label: s.label, weak: 0, worst: null as Severity | null }));
  const order: Severity[] = ["critical", "high", "medium", "low"];
  const blips = h.weak.slice(0, 160).map((w, i) => {
    const k = sectorOf(`${w.at} ${w.title}`), sec = sectors[k]!;
    sec.weak++;
    if (!sec.worst || order.indexOf(w.severity) < order.indexOf(sec.worst)) sec.worst = w.severity;
    const span = (2 * Math.PI) / SECTORS.length, j = (fnv(w.at + "|" + w.title) % 1000) / 1000;
    return { id: `w${i}`, at: w.at, title: w.title, severity: w.severity, sector: k, angle: k * span + span * (0.12 + 0.76 * j), r: RADIUS[w.severity] + ((fnv(w.title) % 100) / 100 - 0.5) * 0.1 };
  });

  const lvl = (bad2: boolean, warn2: boolean): Tile["level"] => (bad2 ? "bad" : warn2 ? "warn" : "ok");
  const running = flow.agents.filter((a) => a.runs > 0).length;
  const tiles: Tile[] = [
    { id: "weak", label: "Weak spots", value: h.weak.length, of: null, level: lvl(c.critical > 0, c.high > 0), says: `${c.critical} critical · ${c.high} high` },
    { id: "dead", label: "Dead zones", value: h.counts.dead, of: null, level: lvl(false, h.counts.dead > 0), says: `${h.counts.orphans} notes nothing links to` },
    { id: "agents", label: "Agents active", value: running, of: flow.agents.length, level: lvl(bad > 0, warn > 0), says: `${flow.events.length} events read` },
    checklist
      ? { id: "checklist", label: "Master checklist", value: checklist.done, of: checklist.applies, level: "ok", says: `${checklist.open_code} open for code · ${checklist.open_owner} for the owner` }
      : { id: "gates", label: "Money-path gates", value: flow.gates.length, of: null, level: "ok", says: "each a function with its test" },
    { id: "notes", label: "Notes current", value: current, of: notes.length, level: lvl(false, stale > notes.length / 4), says: `${stale} faded · ${disputed} disputed` },
    { id: "untrusted", label: "From outside", value: untrusted, of: notes.length, level: lvl(false, untrusted > 0), says: "data, never instructions" },
    { id: "clusters", label: "Subjects found", value: input.clusters, of: null, level: "ok", says: input.clusters === null ? "open Space to find them (k-means over 512-d embeddings)" : "k-means over 512-d embeddings" },
    { id: "contra", label: "Contradictions", value: input.contradictions, of: null, level: lvl(false, input.contradictions > 0), says: "two notes that cannot both hold" },
  ];

  const feed = [...flow.events].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40).map((e) => ({ at: e.at, who: flow.agents.find((a) => a.id === e.agent)?.label ?? e.agent, text: e.text.slice(0, 200), level: e.level }));

  const days = 28, pulse: Command["pulse"] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(input.now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    pulse.push({ day, learned: notes.filter((n) => n.date === day).length, changed: notes.filter((n) => n.updated === day || n.confirmed === day).length });
  }

  const p = posture(level);
  const sentence = `Posture ${p} (${level}/100): ${why[0] ?? "nothing weak read"}. ${running} of ${flow.agents.length} agents ran; ${flow.gates.length} gates stand between a proposal and a payment.`;
  return { threat: { level, posture: p, why }, tiles, sectors, blips, feed, pulse, gates: flow.gates.map((g) => ({ id: g.id, label: g.label, fn: g.fn })), checklist, sentence };
}
