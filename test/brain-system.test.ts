// Purser Brain, System (appliance/workstation/src/brain/system.ts): the whole OS as one graph beside the notes. Every
// edge ends on a node or a note; a finding hangs on its own detector and lights it; an agent links only to the notes it
// wrote; a key is its name and state, nothing else; a security read of an unknown shape gives the graph without it.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { systemGraph } from "../appliance/workstation/src/brain/system.js";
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
  const g = systemGraph(notes, security, NOW);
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
    expect(g.writes).toEqual(expect.arrayContaining([["sys:agent:agent-treasury", "Money/a.md"], ["sys:agent:agent-sentinel", "Security/c.md"]]));
    expect(g.writes.some(([, b]) => b === "Money/b.md")).toBe(false);
  });

  it("carries no place, value or secret of a key: only its name and state", () => {
    expect(JSON.stringify(g)).not.toContain("sealed to the TPM");
  });

  it("a security read of an unknown shape gives the graph without it, never an error", () => {
    for (const bad of [null, "x", { defences: "nope", guard: 5 }, { keys: [{ name: 1 }] }]) {
      const h = systemGraph(notes, bad, NOW);
      expect(h.nodes.some((x) => x.id === "sys:os")).toBe(true);
      expect(h.nodes.some((x) => x.kind === "finding")).toBe(false);
    }
  });
});
