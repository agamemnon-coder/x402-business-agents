// Agents write what they learn (X-591-013, X-591-042): when a task of the agents hub is done, its result becomes a
// brain note of that agent ("agent:<node>", so untrusted), in the Agents space (Sentinel's in Security), with its task as
// the source; the same result twice is one note. Breaks if a refused or failed task writes a note, if the note is not
// marked as the agent's, or if a result holding a key is written.
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newHybridKeys } from "../appliance/shell/src/admin.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { runTask, type Executors } from "../appliance/workstation/src/hub.js";
import { noteTaskResult } from "../appliance/workstation/src/brain/agentNotes.js";

const NOW = new Date("2026-12-11T10:00:00Z");

describe("agents' notes after a task", () => {
  it("a done task writes one note of its agent; a failed or refused one writes none", async () => {
    const v = mkdtempSync(join(tmpdir(), "agent-notes-"));
    const written: string[] = [];
    const onDone = (t: { kind: string }, c: { node: string; label: string }, summary: string) => { const r = noteTaskResult(v, { kind: t.kind, node: c.node, label: c.label, summary }, NOW); if (r.ok) written.push(r.path); };
    const executors = { "ci.status": async () => ({ summary: "CI green on main: 33 checks passed" }), "cloud.status": async () => { throw new Error("cloud down"); } } as unknown as Executors;
    const deps = { executors, audit: createAudit(newHybridKeys()), role: () => "operator" as const, authorize: () => ({ ok: true as const }), onDone };
    expect((await runTask(deps, { kind: "ci.status" })).ok).toBe(true);
    expect((await runTask(deps, { kind: "ci.status" })).ok).toBe(true);
    expect((await runTask(deps, { kind: "cloud.status" })).ok).toBe(false);
    expect((await runTask({ ...deps, role: () => "approver" as const }, { kind: "ci.status" })).ok).toBe(false);
    expect(written).toEqual(["Agents/check-ci-status-2026-12-11.md", "Agents/check-ci-status-2026-12-11.md"]);
    expect(readdirSync(join(v, "Agents"))).toEqual(["check-ci-status-2026-12-11.md"]);
    const text = readFileSync(join(v, "Agents/check-ci-status-2026-12-11.md"), "utf8");
    expect(text).toMatch(/^untrusted: model$/m);
    expect(text).toMatch(/^author: agent:release$/m);
    expect(text).toMatch(/^source: task ci.status$/m);
  });

  it("Sentinel's results go to the Security space; a result holding a key is refused", () => {
    const v = mkdtempSync(join(tmpdir(), "agent-notes-"));
    expect(noteTaskResult(v, { kind: "cloud.status", node: "sentinel", label: "Refresh Purser Cloud status", summary: "Sentinel 92/100" }, NOW)).toMatchObject({ ok: true, path: "Security/refresh-purser-cloud-status-2026-12-11.md" });
    expect(noteTaskResult(v, { kind: "ci.status", node: "release", label: "Check CI status", summary: `token ${["gh", "p_", "A1".repeat(14)].join("")}` }, NOW)).toMatchObject({ ok: false });
    expect(existsSync(join(v, "Agents"))).toBe(false);
  });
});
