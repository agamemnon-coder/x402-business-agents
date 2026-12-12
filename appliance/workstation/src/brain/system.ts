/**
 * The whole of Purser OS as one graph beside the notes (BRAIN.md, "System"): the OS, its apps, the defences and keys
 * the Security Center reads, Sentinel and each of its detectors, the findings it raised; the agents as they are (the
 * hub's pipeline, the code each runs on, the tasks each may run and the runs the audit log holds) and the notes they
 * wrote; the repository's areas and the website's pages, linked from the notes that name them; the spaces. The page draws it as a living graph with what moves along it: Sentinel's sweep,
 * an agent's write, a finding in red.
 *
 * Only names, levels and counts go in: a key is its name and state, never where it is or any value; a finding is its
 * kind and severity, and its summary is shortened text drawn as text. The security read is parsed with zod; a shape it
 * does not know gives the graph without that part, never an error.
 */
import { z } from "zod";
import { DETECTORS } from "../../../../src/guard/detectors.js";
import { APPS } from "../actions.js";
import { CATALOGUE, EDGES as HUB_EDGES, NODES as HUB_NODES } from "../hub.js";
import type { BrainNote } from "./model.js";

export type SystemKind = "os" | "app" | "defence" | "vault" | "key" | "sentinel" | "detector" | "finding" | "agent" | "space" | "task" | "repo" | "area" | "site" | "page";
export type Level = "ok" | "warn" | "bad" | "off";
export interface SystemNode { id: string; label: string; kind: SystemKind; level: Level }
/** What moves: a flow between two agents and what it carries; a run of a task, from the audit log, and how it ended. */
export interface Flow { from: string; to: string; data: string }
export interface Run { agent: string; task: string; outcome: "done" | "refused" | "failed" | "started"; at: string }
export interface SystemGraph { nodes: SystemNode[]; edges: [string, string][]; writes: [string, string][]; flows: Flow[]; runs: Run[] }
export interface SystemInput { security?: unknown; audit?: unknown; mentions?: ReadonlyMap<string, readonly string[]> }

/**
 * The repository's areas the graph shows, each the code an agent or part runs on. Every path is checked to exist
 * (test/brain-system.test.ts), so the graph never names code that is not there.
 */
export const AREAS: readonly { path: string; label: string }[] = [
  { path: "src/ap", label: "src/ap · the money agents" },
  { path: "src/policy", label: "src/policy · the CFO's rules and the guard" },
  { path: "src/payouts", label: "src/payouts · never pay twice" },
  { path: "src/passkey", label: "src/passkey · the CFO's signature" },
  { path: "src/airwallex", label: "src/airwallex · the bank rail" },
  { path: "src/metal", label: "src/metal · the testnet rail" },
  { path: "src/guard", label: "src/guard · Sentinel's detectors" },
  { path: "src/crypto", label: "src/crypto · keys and post-quantum" },
  { path: "src/agentSeparation", label: "src/agentSeparation · what each agent may do" },
  { path: "src/sentinel", label: "src/sentinel · the scores" },
  { path: "cloud/src", label: "cloud/src · Purser Cloud" },
  { path: "worker/src", label: "worker/src · the website" },
  { path: "notary/src", label: "notary/src · the notaries" },
  { path: "appliance/workstation", label: "appliance/workstation · this OS" },
  { path: "appliance/research-sandbox", label: "appliance/research-sandbox · the sandbox" },
  { path: "formal", label: "formal · the proofs" },
  { path: "docs", label: "docs" },
];
/** Which area each hub agent runs on. */
export const AGENT_AREA: Readonly<Record<(typeof HUB_NODES)[number]["id"], string>> = {
  reader: "src/ap", checker: "src/ap", coder: "src/ap", payer: "src/ap", vault: "src/passkey", sentinel: "src/sentinel",
  guard: "src/guard", defense: "appliance/research-sandbox", ask: "appliance/workstation", knowledge: "appliance/workstation", release: "appliance/workstation",
};
/** The website's pages (each is a route in worker/src/core.ts, checked by the test). */
export const SITE = "purseragent.com";
export const SITE_PAGES = ["/", "/security", "/privacy", "/pilot-scope", "/business", "/proof", "/policy", "/try", "/verify", "/status", "/docs", "/demo", "/live", "/trace", "/books", "/claude", "/one-pager"] as const;

/** The code paths and site pages a note's text names, for the graph's links from the docs to the repository and the site. */
const CODE_PATH = /(?<![\w/.-])((?:src|cloud\/src|worker\/src|notary\/src|appliance\/[a-z-]+|formal|docs)\/[A-Za-z0-9_./-]{1,120})/g;
const SITE_LINK = /purseragent\.com(\/[a-z-]*)?/g;
export function mentionsOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(CODE_PATH)) { const a = areaOf(m[1]!); if (a) out.add(`area:${a}`); }
  for (const m of text.matchAll(SITE_LINK)) { const p = m[1] && m[1] !== "/" ? m[1] : "/"; if ((SITE_PAGES as readonly string[]).includes(p)) out.add(`page:${p}`); }
  return [...out].slice(0, 6);
}
export function areaOf(path: string): string | null {
  let best: string | null = null;
  for (const a of AREAS) if ((path === a.path || path.startsWith(a.path + "/")) && (!best || a.path.length > best.length)) best = a.path;
  return best;
}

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

const AuditIn = z.object({ entries: z.array(z.unknown()).catch([]) }).catch({ entries: [] });
const RunIn = z.object({ at: z.string().max(40), action: z.string().max(60), outcome: z.enum(["done", "refused", "failed", "started"]) });

export function systemGraph(notes: readonly BrainNote[], input: SystemInput, now: Date): SystemGraph {
  const parsed = Security.safeParse(input.security ?? {});
  const sec = parsed.success ? parsed.data : {};
  const nodes: SystemNode[] = [], edges: [string, string][] = [], writes: [string, string][] = [], flows: Flow[] = [], runs: Run[] = [];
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

  // The agents as they are: Purser's hub (hub.ts), each on its code, each with the tasks it may run, the data between them.
  const hubId = (id: string) => (id === "sentinel" ? sentinel : id === "vault" ? vault : `sys:hub:${id}`);
  const repo = add({ id: "sys:repo", label: "Repository", kind: "repo", level: "ok" });
  link(os, repo);
  for (const a of AREAS) link(repo, add({ id: `sys:area:${a.path}`, label: a.label, kind: "area", level: "ok" }));
  for (const h of HUB_NODES) {
    const id = hubId(h.id);
    if (!nodes.some((n) => n.id === id)) add({ id, label: h.label, kind: "agent", level: "ok" });
    link("sys:app:agents", id);
    link(id, `sys:area:${AGENT_AREA[h.id]}`);
  }
  for (const e of HUB_EDGES) { link(hubId(e.from), hubId(e.to)); flows.push({ from: hubId(e.from), to: hubId(e.to), data: e.data }); }
  for (const [kind, c] of Object.entries(CATALOGUE)) link(hubId(c.node), add({ id: `sys:task:${kind}`, label: c.label + (c.gate === "pin+key" ? " (PIN + key)" : ""), kind: "task", level: "ok" }));
  // What they did: the audit log's runs of those tasks, newest first; a refused or failed last run marks its task.
  const seen = new Set<string>();
  for (const raw of AuditIn.parse(input.audit ?? {}).entries) {
    const r = RunIn.safeParse(raw); if (!r.success) continue;
    const c = (CATALOGUE as Record<string, { node: string } | undefined>)[r.data.action]; if (!c) continue;
    if (runs.length < 60) runs.push({ agent: hubId(c.node), task: `sys:task:${r.data.action}`, outcome: r.data.outcome, at: r.data.at });
    if (!seen.has(r.data.action)) {
      seen.add(r.data.action);
      const t = nodes.find((n) => n.id === `sys:task:${r.data.action}`)!;
      t.level = r.data.outcome === "failed" ? "bad" : r.data.outcome === "refused" ? "warn" : "ok";
    }
  }

  // The website and its pages, served from worker/src.
  const site = add({ id: "sys:site", label: SITE, kind: "site", level: "ok" });
  link(os, site); link(site, "sys:area:worker/src");
  for (const p of SITE_PAGES) link(site, add({ id: `sys:page:${p}`, label: p, kind: "page", level: "ok" }));

  // Notes that name code or a page link to it: the docs to the repository, and to the site.
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of notes) for (const m of input.mentions?.get(n.id) ?? []) { const id = `sys:${m}`; if (ids.has(id)) link(n.id, id); }

  // Agents and spaces as hubs over the notes; an agent links only to notes it wrote itself.
  const recent = now.getTime() - RECENT_WRITE_DAYS * 86_400_000;
  const agents = new Map<string, BrainNote[]>(), spaces = new Map<string, BrainNote[]>();
  for (const n of notes) {
    if (n.author.startsWith("agent:")) (agents.get(n.author) ?? agents.set(n.author, []).get(n.author)!).push(n);
    (spaces.get(n.space) ?? spaces.set(n.space, []).get(n.space)!).push(n);
  }
  for (const [who, own] of [...agents].sort((a, b) => a[0].localeCompare(b[0]))) {
    // agent:<hub id> is that hub agent itself; any other author is an agent of its own.
    const hub = HUB_NODES.find((h) => `agent:${h.id}` === who);
    const id = hub ? hubId(hub.id) : add({ id: `sys:agent:${slug(who)}`, label: short(who), kind: "agent", level: "ok" });
    if (own.some((n) => n.status === "disputed")) nodes.find((x) => x.id === id)!.level = "warn";
    if (!hub) link("sys:app:agents", id);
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
  return { nodes, edges, writes: writes.slice(0, 200), flows, runs };
}

function rank(l: Level): number { return l === "bad" ? 3 : l === "warn" ? 2 : l === "ok" ? 1 : 0; }
