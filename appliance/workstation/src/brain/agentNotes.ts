// What the agents hub's agents learn, written to the brain (X-591-013, X-591-042): a task that is done becomes a note
// of its agent ("agent:<node>": a model's note, untrusted), dated, with its task as the source. Sentinel's, the guard's
// and Defense's results go to the Security space, the others' to Agents. One note a task a day; the same result again
// is no second note (./memory.ts remember). A result the vault refuses (a key in it, undeclared personal data) is not
// written. Called only after the task was done: a refused or failed task writes nothing.

import type { Confidence } from "./model.js";
import { remember, type Written } from "./memory.js";

const SECURITY = new Set(["sentinel", "guard", "defense"]);

export function noteTaskResult(vault: string, r: { kind: string; node: string; label: string; summary: string }, now: Date, sign?: { keyFile: string }, confidence: Confidence = "medium"): Written {
  const day = now.toISOString().slice(0, 10);
  return remember(vault, {
    title: `${r.label} ${day}`.slice(0, 200),
    body: r.summary.slice(0, 20_000) || "(no summary)",
    space: SECURITY.has(r.node) ? "Security" : "Agents",
    author: `agent:${r.node.replace(/[^a-z0-9-]/g, "").slice(0, 30) || "hub"}`,
    source: `task ${r.kind}`,
    confidence,
  }, now, sign);
}
