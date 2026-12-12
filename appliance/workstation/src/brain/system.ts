/**
 * The whole of Purser OS as one graph beside the notes (BRAIN.md, "System"): the OS, its apps, the defences and keys
 * the Security Center reads, Sentinel and each of its detectors, the findings it raised, the agents and the notes they
 * wrote, the spaces and their notes. The page draws it as a living graph with what moves along it: Sentinel's sweep,
 * an agent's write, a finding in red.
 *
 * Only names, levels and counts go in: a key is its name and state, never where it is or any value; a finding is its
 * kind and severity, and its summary is shortened text drawn as text. The security read is parsed with zod; a shape it
 * does not know gives the graph without that part, never an error.
 */
import { z } from "zod";
import { DETECTORS } from "../../../../src/guard/detectors.js";
import { APPS } from "../actions.js";
import type { BrainNote } from "./model.js";

export type SystemKind = "os" | "app" | "defence" | "vault" | "key" | "sentinel" | "detector" | "finding" | "agent" | "space";
export type Level = "ok" | "warn" | "bad" | "off";
export interface SystemNode { id: string; label: string; kind: SystemKind; level: Level }
export interface SystemGraph { nodes: SystemNode[]; edges: [string, string][]; writes: [string, string][] }

/** Caps, so a vault of any size still gives a graph the page can move. */
export const NOTE_EDGES_PER_HUB = 400;
export const RECENT_WRITE_DAYS = 14;

const LevelIn = z.string().transform((s): Level => (s === "ok" ? "ok" : s === "warn" || s === "medium" ? "warn" : s === "off" ? "off" : s === "bad" || s === "high" || s === "critical" ? "bad" : "warn"));
const Security = z.object({
  defences: z.array(z.object({ name: z.string().max(80), level: LevelIn })).max(64).catch([]),
  keys: z.array(z.object({ name: z.string().max(80), level: LevelIn })).max(64).catch([]),
  guard: z.object({ findings: z.array(z.object({ kind: z.string().max(60), severity: LevelIn, summary: z.string().catch("") })).max(50).catch([]) }).catch({ findings: [] }),
}).partial();

const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x";

export function systemGraph(notes: readonly BrainNote[], security: unknown, now: Date): SystemGraph {
  const parsed = Security.safeParse(security ?? {});
  const sec = parsed.success ? parsed.data : {};
  const nodes: SystemNode[] = [], edges: [string, string][] = [], writes: [string, string][] = [];
  const add = (n: SystemNode) => { nodes.push(n); return n.id; };
  const link = (a: string, b: string) => edges.push([a, b]);

  const os = add({ id: "sys:os", label: "Purser OS", kind: "os", level: "ok" });
  for (const app of APPS) link(os, add({ id: `sys:app:${app}`, label: app, kind: "app", level: "ok" }));

  const securityApp = "sys:app:security";
  for (const d of sec.defences ?? []) link(securityApp, add({ id: `sys:defence:${slug(d.name)}`, label: short(d.name), kind: "defence", level: d.level }));

  const vault = add({ id: "sys:vault", label: "Vault", kind: "vault", level: "ok" });
  link(securityApp, vault);
  for (const k of sec.keys ?? []) link(vault, add({ id: `sys:key:${slug(k.name)}`, label: short(k.name), kind: "key", level: k.level }));

  const sentinel = add({ id: "sys:sentinel", label: "Sentinel", kind: "sentinel", level: "ok" });
  link(securityApp, sentinel);
  const detectors = new Set(Object.keys(DETECTORS));
  for (const d of detectors) link(sentinel, add({ id: `sys:detector:${d}`, label: d, kind: "detector", level: "ok" }));
  (sec.guard?.findings ?? []).forEach((f, i) => {
    const from = detectors.has(f.kind) ? `sys:detector:${f.kind}` : sentinel;
    link(from, add({ id: `sys:finding:${i}`, label: short(`${f.kind}: ${f.summary}`), kind: "finding", level: f.severity }));
    const det = nodes.find((n) => n.id === from);
    if (det && rank(f.severity) > rank(det.level)) det.level = f.severity;
  });
  if ((sec.guard?.findings ?? []).some((f) => f.severity === "bad")) nodes.find((n) => n.id === sentinel)!.level = "bad";

  // Agents and spaces as hubs over the notes; an agent links only to notes it wrote itself.
  const recent = now.getTime() - RECENT_WRITE_DAYS * 86_400_000;
  const agents = new Map<string, BrainNote[]>(), spaces = new Map<string, BrainNote[]>();
  for (const n of notes) {
    if (n.author.startsWith("agent:")) (agents.get(n.author) ?? agents.set(n.author, []).get(n.author)!).push(n);
    (spaces.get(n.space) ?? spaces.set(n.space, []).get(n.space)!).push(n);
  }
  for (const [who, own] of [...agents].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = add({ id: `sys:agent:${slug(who)}`, label: short(who), kind: "agent", level: own.some((n) => n.status === "disputed") ? "warn" : "ok" });
    link("sys:app:agents", id);
    for (const n of own.slice(0, NOTE_EDGES_PER_HUB)) {
      link(id, n.id);
      const at = Date.parse(n.updated ?? n.date ?? "");
      if (at >= recent) writes.push([id, n.id]);
    }
  }
  for (const [name, own] of [...spaces].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = add({ id: `sys:space:${slug(name)}`, label: name, kind: "space", level: "ok" });
    link("sys:app:brain", id);
    for (const n of own.slice(0, NOTE_EDGES_PER_HUB)) link(id, n.id);
  }
  return { nodes, edges, writes: writes.slice(0, 200) };
}

function rank(l: Level): number { return l === "bad" ? 3 : l === "warn" ? 2 : l === "ok" ? 1 : 0; }
