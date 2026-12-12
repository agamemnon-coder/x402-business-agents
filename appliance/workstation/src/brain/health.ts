/**
 * Where Purser OS is weak, and where it is not connected (BRAIN.md, "Weak spots" and "Dead zones").
 *
 * Weak spots: every place that is less safe than it should be, each pinned to its node in the system graph, ranked by
 * severity, with why and what to do: a defence that is not on, a key due or not set, a finding Sentinel raised, the
 * defense research's findings, a task an agent ran that was refused or failed, an unsigned image, and the open P1
 * items of the security tracker, each on the code its evidence names. Nothing is guessed: every spot comes from a
 * record (the Security Center's read, the signed audit log, the committed tracker).
 *
 * Dead zones: what nothing reaches. Notes with no link in or out, code no note names, pages no note names, tasks no
 * agent has run, agents with no run and no note, apps only the OS points at. A dead zone is not a fault; it is where
 * the brain cannot answer, so the owner sees it.
 *
 * Inputs are parsed with zod; a shape it does not know gives fewer spots, never an error. Titles are cut to a line.
 */
import { z } from "zod";
import { TARGETS } from "../../../research-sandbox/host/defense.js";
import type { BrainNote } from "./model.js";
import { AREAS, areaOf, type SystemGraph } from "./system.js";

export type Severity = "critical" | "high" | "medium" | "low";
export interface WeakSpot { at: string; severity: Severity; title: string; why: string; fix: string; source: "security" | "sentinel" | "research" | "audit" | "tracker" | "image" }
export interface DeadZone { at: string; kind: "note" | "area" | "page" | "task" | "agent" | "app"; title: string; why: string }
export interface Health { weak: WeakSpot[]; dead: DeadZone[]; counts: { weak: Record<Severity, number>; dead: number; orphans: number }; sentence: string }

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const line = (s: string, n = 140) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x";
const sev = (s: string): Severity => (s === "critical" ? "critical" : s === "high" || s === "bad" ? "high" : s === "medium" || s === "warn" ? "medium" : "low");

const Security = z.object({
  defences: z.array(z.object({ name: z.string().max(80), value: z.string().max(120).catch(""), detail: z.string().max(200).catch(""), level: z.string().max(10) })).max(64).catch([]),
  keys: z.array(z.object({ name: z.string().max(80), state: z.string().max(40).catch(""), level: z.string().max(10).catch("ok"), rotation: z.string().max(80).catch(""), due: z.boolean().catch(false) })).max(64).catch([]),
  guard: z.object({ findings: z.array(z.object({ kind: z.string().max(60), severity: z.string().max(10), summary: z.string().catch("") })).max(50).catch([]) }).catch({ findings: [] }),
  defense: z.object({ findings: z.array(z.object({ severity: z.string().max(10), target: z.string().max(40).catch(""), title: z.string().catch("") })).max(50).catch([]) }).catch({ findings: [] }),
  image: z.object({ signed: z.boolean().catch(true) }).catch({ signed: true }),
}).partial();
const Tracker = z.object({ items: z.array(z.object({ id: z.string().max(20), title: z.string().max(300), status: z.string().max(20), evidence: z.string().max(2000).catch(""), gap: z.string().max(2000).catch(""), owner: z.string().max(20).catch(""), priority: z.string().max(4) })).max(5000) });

/** Where each defense research target (appliance/research-sandbox/host/defense.ts TARGETS) sits on the graph. */
export const TARGET_NODE: Readonly<Record<(typeof TARGETS)[number], string>> = { repo: "sys:repo", "appliance-config": "sys:os", "appliance-logs": "sys:os", hosts: "sys:os" };

export function health(g: SystemGraph, notes: readonly BrainNote[], input: { security?: unknown; tracker?: unknown }): Health {
  const weak: WeakSpot[] = [], dead: DeadZone[] = [];
  const has = new Set(g.nodes.map((n) => n.id));
  const sec = Security.safeParse(input.security ?? {});
  const s = sec.success ? sec.data : {};

  for (const d of s.defences ?? []) if (d.level !== "ok") weak.push({ at: `sys:defence:${slug(d.name)}`, severity: d.level === "bad" ? "high" : "medium", source: "security", title: line(`${d.name}: ${d.value}`), why: line(d.detail || "This defence is not in its safe state."), fix: "Open the Security Center and bring it back to its safe state." });
  for (const k of s.keys ?? []) {
    if (k.due) weak.push({ at: `sys:key:${slug(k.name)}`, severity: "high", source: "security", title: line(`${k.name}: rotation due`), why: line(`Rotation: ${k.rotation}`), fix: "Rotate it from the Security Center; the old key stays valid until the new one is enrolled." });
    else if (k.level === "warn" || k.level === "bad") weak.push({ at: `sys:key:${slug(k.name)}`, severity: sev(k.level), source: "security", title: line(`${k.name}: ${k.state}`), why: line(k.rotation || "Not in its safe state."), fix: "Check the key in the Security Center." });
  }
  (s.guard?.findings ?? []).forEach((f, i) => weak.push({ at: has.has(`sys:finding:${i}`) ? `sys:finding:${i}` : "sys:sentinel", severity: sev(f.severity), source: "sentinel", title: line(`${f.kind}: ${f.summary}`), why: "Sentinel raised it from this machine's signals.", fix: "Open the finding in the Security Center; the guard only tightens, you decide what to loosen." }));
  for (const f of s.defense?.findings ?? []) weak.push({ at: (TARGET_NODE as Record<string, string>)[f.target] ?? "sys:repo", severity: sev(f.severity), source: "research", title: line(f.title), why: `Defense research found it in the ${f.target || "repository"} (read-only, in the sandbox).`, fix: "Read the typed finding in the Security Center and fix it in a pull request." });
  if (s.image && s.image.signed === false) weak.push({ at: "sys:os", severity: "critical", source: "image", title: "The running image is not signed", why: "The booted image's signature did not verify.", fix: "Roll back to the last signed image (bootc rollback) and check Updates." });

  // What the agents tried: the newest outcome of each task; refused is a gate doing its job, failed is a weak spot.
  const last = new Map<string, (typeof g.runs)[number]>();
  for (const r of g.runs) if (!last.has(r.task)) last.set(r.task, r);
  for (const r of last.values()) {
    if (r.outcome === "failed") weak.push({ at: r.task, severity: "medium", source: "audit", title: line(`${r.task.replace("sys:task:", "")} failed`), why: `Its last run, ${r.at.slice(0, 16).replace("T", " ")}, failed (the signed audit log).`, fix: "Run it again from the Agents hub and read its log." });
    else if (r.outcome === "refused") weak.push({ at: r.task, severity: "low", source: "audit", title: line(`${r.task.replace("sys:task:", "")} refused`), why: `Its last run, ${r.at.slice(0, 16).replace("T", " ")}, was refused by its gate.`, fix: "A refusal is the gate working; check that it was you who tried." });
  }

  // The security tracker's open P1 items, each on the code its evidence names (or the repository).
  const tr = Tracker.safeParse(input.tracker ?? null);
  if (tr.success) for (const it of tr.data.items) {
    if (it.priority !== "P1" || ["done", "not_applicable", "duplicate"].includes(it.status)) continue;
    // Code before docs: the weak spot sits on the code the evidence names first, else on its docs.
    const areas = [...it.evidence.matchAll(/(?:src|cloud\/src|worker\/src|notary\/src|appliance\/[a-z-]+|formal|docs)\/[A-Za-z0-9_./-]+/g)].map((m) => areaOf(m[0])).filter((x): x is string => !!x);
    const area = areas.find((x) => x !== "docs") ?? areas[0] ?? null;
    weak.push({ at: area && has.has(`sys:area:${area}`) ? `sys:area:${area}` : "sys:repo", severity: it.owner === "code" ? "high" : "medium", source: "tracker", title: line(`${it.id}: ${it.title}`), why: line(it.gap || `Tracker status: ${it.status}.`), fix: it.owner === "code" ? "A pull request: the tracker names the evidence to extend." : it.owner === "owner" ? "Yours to do: the tracker's owner checklist." : "Waiting on an outside party." });
  }
  // Worst first; at the same severity, what the machine itself shows before what the records plan.
  const FIRST: Record<WeakSpot["source"], number> = { image: 6, sentinel: 5, security: 4, research: 3, audit: 2, tracker: 1 };
  weak.sort((a, b) => RANK[b.severity] - RANK[a.severity] || FIRST[b.source] - FIRST[a.source] || a.title.localeCompare(b.title));

  // Dead zones: what nothing reaches.
  const degree = new Map<string, number>();
  for (const [a, b] of g.edges) { degree.set(a, (degree.get(a) ?? 0) + 1); degree.set(b, (degree.get(b) ?? 0) + 1); }
  const orphans = notes.filter((n) => n.links.length === 0 && n.backlinks === 0);
  for (const n of orphans.slice(0, 50)) dead.push({ at: n.id, kind: "note", title: line(n.title), why: "No link in or out: nothing leads here." });
  const named = (id: string) => g.edges.some(([a, b]) => b === id && !a.startsWith("sys:"));
  for (const a of AREAS) if (!named(`sys:area:${a.path}`)) dead.push({ at: `sys:area:${a.path}`, kind: "area", title: a.label, why: "No note names this code: the brain cannot explain it." });
  for (const n of g.nodes) {
    if (n.kind === "page" && !named(n.id)) dead.push({ at: n.id, kind: "page", title: `${n.label} on the website`, why: "No note names this page." });
    if (n.kind === "task" && !g.runs.some((r) => r.task === n.id)) dead.push({ at: n.id, kind: "task", title: n.label, why: "Never run on this machine (no line in the audit log)." });
    if (n.kind === "agent" && !g.runs.some((r) => r.agent === n.id) && !g.edges.some(([a, b]) => a === n.id && !b.startsWith("sys:"))) dead.push({ at: n.id, kind: "agent", title: n.label, why: "No run in the audit log and no note written." });
    if (n.kind === "app" && (degree.get(n.id) ?? 0) <= 1) dead.push({ at: n.id, kind: "app", title: n.label, why: "Only the OS points at it: nothing in the brain is about it." });
  }

  const counts = { weak: { critical: 0, high: 0, medium: 0, low: 0 } as Record<Severity, number>, dead: dead.length, orphans: orphans.length };
  for (const w of weak) counts.weak[w.severity]++;
  const top = weak[0];
  const sentence = top
    ? `${weak.length} weak spot${weak.length === 1 ? "" : "s"} (${counts.weak.critical} critical, ${counts.weak.high} high); the worst: ${top.title}. ${dead.length} dead zone${dead.length === 1 ? "" : "s"}.`
    : `No weak spot in the records. ${dead.length} dead zone${dead.length === 1 ? "" : "s"}.`;
  return { weak: weak.slice(0, 300), dead: dead.slice(0, 200), counts, sentence };
}
