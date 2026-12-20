// The agents hub: Purser's agents and capabilities as one graph (nodes, and edges that say what data flows where), and
// the ONLY tasks anyone can start from it: a fixed, typed catalogue. There is no free-form "do anything" task: a
// request is parsed with the catalogue's schema (strict, one discriminated union) and anything else is refused and
// audited. Tasks that change something outside this machine carry gate "pin+key": the operator's PIN and a FIDO2
// touch over that exact task (gate.ts), or they do not run. Approving money is not a task here, and cannot become one:
// it is the vault's alone, on its trusted prompt (vault.ts; CLAUDE.md invariant 1).
import { z } from "zod";
import { TARGETS } from "../../research-sandbox/host/defense.js";
import type { AuditLog } from "./audit.js";
import type { Role } from "./config.js";
import type { GateResult } from "./gate.js";

export const NODES = [
  { id: "reader", label: "Reader", group: "money", desc: "Reads a supplier invoice into typed fields (Claude, or code's own parser if Claude fails)" },
  { id: "checker", label: "Checker", group: "money", desc: "Checks the proposal against the CFO's rules: limits, payees, duplicates, the cash floor" },
  { id: "coder", label: "Coder", group: "money", desc: "Codes the bill to the books" },
  { id: "payer", label: "Payer", group: "money", desc: "Proposes the payment; pays only terms whose hash the CFO signed" },
  { id: "vault", label: "Vault", group: "trust", desc: "The CFO's passkey and notary N2, behind a VM boundary; approves only on its own screen" },
  { id: "sentinel", label: "Sentinel", group: "security", desc: "Scores every defence layer nightly under one rule" },
  { id: "guard", label: "Guard", group: "security", desc: "Watches this machine's signals; only tightens" },
  { id: "defense", label: "Defense research", group: "security", desc: "Read-only research on the owner's own systems, in the Firecracker sandbox" },
  { id: "ask", label: "Ask", group: "assist", desc: "Explains this machine's state, with citations to the notes" },
  { id: "knowledge", label: "Knowledge", group: "assist", desc: "The Markdown vault: notes, backlinks, the repository's docs (read-only)" },
  { id: "release", label: "Release", group: "ship", desc: "Tags, releases, CI; publishing only by workflow dispatch after PIN and key" },
] as const;
export type NodeId = (typeof NODES)[number]["id"];

/** Edges: from, to, what flows. Pulses run along these when a task on either end is active. */
export const EDGES: readonly { from: NodeId; to: NodeId; data: string }[] = [
  { from: "reader", to: "checker", data: "typed invoice fields" },
  { from: "checker", to: "coder", data: "a checked proposal" },
  { from: "coder", to: "payer", data: "a coded bill" },
  { from: "payer", to: "vault", data: "terms to approve (above the limit)" },
  { from: "vault", to: "payer", data: "a signature over SHA-256 of the exact terms" },
  { from: "sentinel", to: "guard", data: "layer scores" },
  { from: "guard", to: "defense", data: "findings to research" },
  { from: "defense", to: "guard", data: "typed findings (advice)" },
  { from: "guard", to: "ask", data: "incidents, as data" },
  { from: "knowledge", to: "ask", data: "notes, cited" },
  { from: "release", to: "sentinel", data: "CI and release state" },
  { from: "release", to: "knowledge", data: "release notes" },
];

const Tag = z.string().regex(/^v\d{1,3}\.\d{1,3}\.\d{1,3}$/);
const NotePath = z.string().regex(/^[A-Za-z0-9 _./-]{1,200}\.md$/).refine((p) => !p.split("/").includes("..") && !p.startsWith("/"), "a path inside the vault");
const DraftId = z.string().regex(/^d-[a-z0-9]{8,24}$/);

/** The catalogue. Every task anyone can start from the hub, the palette or the CLI is one of these, exactly. */
export const Task = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("guard.pass") }),
  z.strictObject({ kind: z.literal("ci.status") }),
  z.strictObject({ kind: z.literal("cloud.status") }),
  z.strictObject({ kind: z.literal("release.dry_run"), tag: Tag }),
  z.strictObject({ kind: z.literal("kb.summary"), note: NotePath.optional() }),
  z.strictObject({ kind: z.literal("defense.scan"), target: z.enum(TARGETS) }),
  z.strictObject({ kind: z.literal("release.publish_dry_run"), tag: Tag }),
  z.strictObject({ kind: z.literal("release.dispatch"), tag: Tag }),
  z.strictObject({ kind: z.literal("release.publish"), tag: Tag }),
  z.strictObject({ kind: z.literal("social.publish"), draft: DraftId }),
  z.strictObject({ kind: z.literal("kb.sync") }),
]);
export type Task = z.infer<typeof Task>;
export type TaskKind = Task["kind"];

/** Per task: its node, whether it needs the operator's PIN and key, who may start it, and what it does, in words. */
export const CATALOGUE: Readonly<Record<TaskKind, { node: NodeId; gate: "none" | "pin+key"; roles: readonly Role[]; label: string; does: string }>> = {
  "guard.pass": { node: "guard", gate: "none", roles: ["operator"], label: "Run a guard pass", does: "Collects this machine's signals and runs the guard's detectors now; it only tightens" },
  "ci.status": { node: "release", gate: "none", roles: ["operator", "auditor"], label: "Check CI status", does: "Reads the workflow runs on main and the open pull requests (GET only)" },
  "cloud.status": { node: "sentinel", gate: "none", roles: ["operator", "approver", "auditor"], label: "Refresh Purser Cloud status", does: "Reads Purser Cloud's health, Sentinel's scores and the approvals waiting" },
  "release.dry_run": { node: "release", gate: "none", roles: ["operator"], label: "Release dry run (local)", does: "Checks here what publish.yml and release.yml would check: the tag on main, CI green, both clients' versions, the notes" },
  "kb.summary": { node: "knowledge", gate: "none", roles: ["operator", "approver", "auditor"], label: "Summarise the knowledge base", does: "Claude summarises the chosen notes, citing each; the notes go to the API as data" },
  "defense.scan": { node: "defense", gate: "pin+key", roles: ["operator"], label: "Defense scan of an in-scope target", does: "A read-only run in the Firecracker sandbox on one of the owner's own targets; sends that target's copy (no secrets) to the API" },
  "release.publish_dry_run": { node: "release", gate: "pin+key", roles: ["operator"], label: "Run publish.yml as a dry run on GitHub", does: "Workflow dispatch of publish.yml with dry_run true: builds and checks, publishes nothing" },
  "release.dispatch": { node: "release", gate: "pin+key", roles: ["operator"], label: "Start the release workflow", does: "Workflow dispatch of release.yml for an existing tag (its gate refuses a tag not on main or with red CI)" },
  "release.publish": { node: "release", gate: "pin+key", roles: ["operator"], label: "Publish the packages", does: "Workflow dispatch of publish.yml with dry_run false" },
  "social.publish": { node: "knowledge", gate: "pin+key", roles: ["operator"], label: "Publish a confirmed post", does: "Posts one draft the owner read and confirmed, by the LinkedIn API if connected, else opens it in the browser to post by hand" },
  "kb.sync": { node: "knowledge", gate: "pin+key", roles: ["operator"], label: "Sync the knowledge base", does: "Commits and pushes the Markdown vault to its private Git remote" },
};

export type TaskResult = { ok: true; summary: string; data?: unknown } | { ok: false; code: "not_in_catalogue" | "role" | "gate" | "failed"; reason: string };
export type Executor<K extends TaskKind> = (t: Extract<Task, { kind: K }>) => Promise<{ summary: string; data?: unknown }>;
export type Executors = { [K in TaskKind]: Executor<K> };

export interface HubDeps {
  executors: Executors;
  /** Check the operator's PIN and touch for this exact task (gate.ts, with its lockout). */
  authorize: (task: Task, pin: unknown) => GateResult | Promise<GateResult>;
  audit: AuditLog;
  role: () => Role;
  /** Live activity for the graph's pulses. */
  onActivity?: (node: NodeId, state: "running" | "done" | "failed") => void;
  /** A task done: its result for the brain (./brain/agentNotes.ts). A failure here never fails the task. */
  onDone?: (task: Task, c: { node: NodeId; label: string }, summary: string) => void;
  /** The agent run ledger (hubLedger.ts, ROADMAP-AGENTS P0 11): every attempt, refused or run, is a row. Type only here. */
  runs?: HubRuns;
}

/** Where the hub writes its run rows. A start that cannot be written runs nothing ("every run is a row"). */
export interface HubRuns {
  refused: (kind: string, role: Role, code: "not_in_catalogue" | "role" | "gate", detail: string) => void;
  start: (task: Task, role: Role) => string;
  end: (run: string, outcome: "done" | "failed", summary: string) => void;
}

/** Start one task. Order: the catalogue's schema, the role, the gate, then (and only then) the executor. Every attempt is audited. */
export async function runTask(d: HubDeps, raw: unknown, pin?: unknown): Promise<TaskResult> {
  const role = d.role();
  const kindOf = typeof (raw as { kind?: unknown } | null)?.kind === "string" ? String((raw as { kind: string }).kind).toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 60) || "unknown" : "unknown";
  const parsed = Task.safeParse(raw);
  if (!parsed.success) {
    d.audit.append({ role, action: /^[a-z]/.test(kindOf) && kindOf.length >= 2 ? kindOf : "unknown", params: raw ?? null, gate: "none", outcome: "refused", detail: "not in the catalogue" });
    try { d.runs?.refused(kindOf, role, "not_in_catalogue", "not in the catalogue"); } catch { /* the audit has it */ }
    return { ok: false, code: "not_in_catalogue", reason: "that task is not in the catalogue" };
  }
  const t = parsed.data;
  const c = CATALOGUE[t.kind];
  if (!c.roles.includes(role)) {
    d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "refused", detail: `the ${role} role may not start it` });
    try { d.runs?.refused(t.kind, role, "role", `the ${role} role may not start it`); } catch { /* the audit has it */ }
    return { ok: false, code: "role", reason: `the ${role} role may not start ${c.label.toLowerCase()}` };
  }
  if (c.gate === "pin+key") {
    const g = await d.authorize(t, pin);
    if (!g.ok) {
      d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "refused", detail: g.reason });
      try { d.runs?.refused(t.kind, role, "gate", g.reason); } catch { /* the audit has it */ }
      return { ok: false, code: "gate", reason: g.reason };
    }
  }
  let runId: string | null = null;
  if (d.runs) {
    try { runId = d.runs.start(t, role); } catch {
      d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "failed", detail: "the run ledger could not be written" });
      return { ok: false, code: "failed", reason: "the run ledger could not be written, so the task did not start" };
    }
  }
  const endRun = (outcome: "done" | "failed", summary: string) => { if (runId && d.runs) try { d.runs.end(runId, outcome, summary); } catch { /* the audit has it */ } };
  d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "started", detail: c.label });
  d.onActivity?.(c.node, "running");
  try {
    const exec = d.executors[t.kind] as Executor<typeof t.kind>;
    const r = await exec(t as never);
    d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "done", detail: r.summary });
    d.onActivity?.(c.node, "done");
    endRun("done", r.summary);
    try { d.onDone?.(t, { node: c.node, label: c.label }, r.summary); } catch { /* the brain's note is a by-product */ }
    return { ok: true, ...r };
  } catch (e) {
    const why = (e as Error).message.slice(0, 160);
    d.audit.append({ role, action: t.kind, params: t, gate: c.gate, outcome: "failed", detail: why });
    d.onActivity?.(c.node, "failed");
    endRun("failed", why);
    return { ok: false, code: "failed", reason: why };
  }
}
