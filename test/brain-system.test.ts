// Purser Brain, System (appliance/workstation/src/brain/system.ts): the whole OS as one graph beside the notes. Every
// edge ends on a node or a note; a finding hangs on its own detector and lights it; an agent links only to the notes it
// wrote; a key is its name and state, nothing else; a security read of an unknown shape gives the graph without it.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { existsSync, readFileSync } from "node:fs";
import { AGENT_AREA, AREAS, mentionsOf, SITE_PAGES, systemGraph } from "../appliance/workstation/src/brain/system.js";
import { CATALOGUE, EDGES as HUB_EDGES, NODES as HUB_NODES } from "../appliance/workstation/src/hub.js";
import { APPS } from "../appliance/workstation/src/actions.js";
import { DETECTORS } from "../src/guard/detectors.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const n = (p: string, fm: string) => parseNote(p, `---\n${fm}\n---\nText`);
const notes = brainNotes([
  n("Money/a.md", "date: 2026-12-08\nauthor: agent:treasury"),
  n("Money/b.md", "date: 2026-01-08\nauthor: agent:treasury"),
  n("Security/c.md", "date: 2026-12-09\nauthor: agent:sentinel"),
  n("Security/d.md", "date: 2026-12-09"),
], NOW);
const security = {
  defences: [{ name: "Secure Boot", value: "On", level: "ok" }, { name: "USBGuard", value: "blocked", level: "warn" }],
  keys: [{ name: "CFO passkey (ML-DSA-65)", where: "Vault, sealed to the TPM", state: "Ready", level: "ok" }],
  guard: { last: "now", findings: [{ at: "x", kind: "new-payee", severity: "critical", summary: "A payee first seen today" }, { kind: "usb-burst", severity: "high", summary: "6 USB devices blocked" }] },
};

describe("the OS as one graph", () => {
  const audit = { entries: [
    { at: "2026-12-11T11:00:00Z", action: "guard.pass", outcome: "done", detail: "no finding" },
    { at: "2026-12-11T10:00:00Z", action: "defense.scan", outcome: "refused", detail: "wrong PIN" },
    { at: "2026-12-11T09:00:00Z", action: "guard.pass", outcome: "failed", detail: "older" },
    { at: "2026-12-11T08:00:00Z", action: "rm.everything", outcome: "done", detail: "not a task" },
    { nonsense: true },
  ] };
  const mentions = new Map([["Security/d.md", mentionsOf("See `src/policy/approvals.ts` and cloud/src/engine/x.ts; https://purseragent.com/security and purseragent.com/nowhere")]]);
  const g = systemGraph(notes, { security, audit, mentions }, NOW);
  const ids = new Set([...g.nodes.map((x) => x.id), ...notes.map((x) => x.id)]);

  it("has the OS, every app, every Sentinel detector, the defences and the keys", () => {
    for (const a of APPS) expect(ids.has(`sys:app:${a}`)).toBe(true);
    for (const d of Object.keys(DETECTORS)) expect(ids.has(`sys:detector:${d}`)).toBe(true);
    expect(g.nodes.find((x) => x.id === "sys:defence:usbguard")!.level).toBe("warn");
    expect(g.nodes.filter((x) => x.kind === "key").map((x) => x.label)).toEqual(["CFO passkey (ML-DSA-65)"]);
  });

  it("every edge ends on a node or a note", () => {
    for (const [a, b] of g.edges) { expect(ids.has(a)).toBe(true); expect(ids.has(b)).toBe(true); }
  });

  it("a finding hangs on its own detector and lights it red; one with no detector hangs on Sentinel", () => {
    const f0 = g.edges.find(([, b]) => b === "sys:finding:0")!, f1 = g.edges.find(([, b]) => b === "sys:finding:1")!;
    expect(f0[0]).toBe("sys:detector:new-payee");
    expect(f1[0]).toBe("sys:sentinel");
    expect(g.nodes.find((x) => x.id === "sys:detector:new-payee")!.level).toBe("bad");
    expect(g.nodes.find((x) => x.id === "sys:sentinel")!.level).toBe("bad");
  });

  it("an agent links only to its own notes; recent writes are the ones the page animates", () => {
    const own = g.edges.filter(([a]) => a === "sys:agent:agent-treasury").map(([, b]) => b);
    expect(own.sort()).toEqual(["Money/a.md", "Money/b.md"]);
    expect(g.edges.some(([a, b]) => a.startsWith("sys:agent:") && b === "Security/d.md")).toBe(false);
    expect(g.writes).toEqual(expect.arrayContaining([["sys:agent:agent-treasury", "Money/a.md"], ["sys:sentinel", "Security/c.md"]]));
    expect(g.writes.some(([, b]) => b === "Money/b.md")).toBe(false);
  });

  it("carries no place, value or secret of a key: only its name and state", () => {
    expect(JSON.stringify(g)).not.toContain("sealed to the TPM");
  });

  it("a security read of an unknown shape gives the graph without it, never an error", () => {
    for (const bad of [null, "x", { defences: "nope", guard: 5 }, { keys: [{ name: 1 }] }]) {
      const h = systemGraph(notes, { security: bad, audit: bad }, NOW);
      expect(h.nodes.some((x) => x.id === "sys:os")).toBe(true);
      expect(h.nodes.some((x) => x.kind === "finding")).toBe(false);
      expect(h.runs).toEqual([]);
    }
  });

  it("the agents as they are: every hub agent, on its code, with the tasks it may run and the data between them", () => {
    const hubId = (id: string) => (id === "sentinel" ? "sys:sentinel" : id === "vault" ? "sys:vault" : `sys:hub:${id}`);
    for (const h of HUB_NODES) expect(g.edges).toContainEqual([hubId(h.id), `sys:area:${AGENT_AREA[h.id]}`]);
    for (const [kind, c] of Object.entries(CATALOGUE)) expect(g.edges).toContainEqual([hubId(c.node), `sys:task:${kind}`]);
    expect(g.flows).toHaveLength(HUB_EDGES.length);
    expect(g.flows).toContainEqual({ from: "sys:hub:payer", to: "sys:vault", data: "terms to approve (above the limit)" });
  });

  it("what they did: runs from the audit log, newest first; the last outcome marks the task; nothing outside the catalogue", () => {
    expect(g.runs.map((r) => `${r.task} ${r.outcome}`)).toEqual(["sys:task:guard.pass done", "sys:task:defense.scan refused", "sys:task:guard.pass failed"]);
    expect(g.runs[0]!.agent).toBe("sys:hub:guard");
    expect(g.nodes.find((x) => x.id === "sys:task:guard.pass")!.level).toBe("ok");
    expect(g.nodes.find((x) => x.id === "sys:task:defense.scan")!.level).toBe("warn");
    expect(JSON.stringify(g)).not.toContain("rm.everything");
  });

  it("the repository's areas and the website's pages exist: every path on disk, every page a route of the site", () => {
    for (const a of AREAS) expect(existsSync(a.path), a.path).toBe(true);
    const core = readFileSync("worker/src/core.ts", "utf8");
    for (const p of SITE_PAGES) expect(core.includes(`path === "${p}"`) || (p === "/" && core.includes('path === "/"')), p).toBe(true);
  });

  it("a note that names code or a page links to it; a page the site does not have, or code outside the areas, to nothing", () => {
    expect(mentionsOf("src/policy/approvals.ts, cloud/src/engine/x.ts")).toEqual(["area:src/policy", "area:cloud/src"]);
    expect(mentionsOf("cloud/src/x.ts")).toEqual(["area:cloud/src"]);
    expect(mentionsOf("purseragent.com/nowhere, lib/x.ts")).toEqual([]);
    expect(g.edges).toContainEqual(["Security/d.md", "sys:area:src/policy"]);
    expect(g.edges).toContainEqual(["Security/d.md", "sys:page:/security"]);
  });

  it("an author agent:<hub agent> is that agent itself, not a second one", () => {
    const g2 = systemGraph(brainNotes([n("Security/e.md", "date: 2026-12-10\nauthor: agent:guard")], NOW), {}, NOW);
    expect(g2.edges).toContainEqual(["sys:hub:guard", "Security/e.md"]);
    expect(g2.nodes.some((x) => x.id === "sys:agent:agent-guard")).toBe(false);
  });
});
