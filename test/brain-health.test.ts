// Purser Brain, weak spots and dead zones (appliance/workstation/src/brain/health.ts): every weak spot comes from a
// record and is pinned to a node of the system graph, worst first; a refused task is the gate working (low), a failed
// one is weak; the tracker's open P1 items land on the code their evidence names; dead zones are what nothing reaches.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { mentionsOf, systemGraph } from "../appliance/workstation/src/brain/system.js";
import { health, TARGET_NODE } from "../appliance/workstation/src/brain/health.js";
import { TARGETS } from "../appliance/research-sandbox/host/defense.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const n = (p: string, body: string) => parseNote(p, `---\ndate: 2026-12-01\n---\n${body}`);
const raw = [n("Ops/a.md", "See [[Ops/b]] and src/policy/approvals.ts"), n("Ops/b.md", "Back."), n("Ops/lonely.md", "Nobody links here.")];
const notes = brainNotes(raw, NOW);
const mentions = new Map(raw.map((x) => [x.path, mentionsOf(x.body)] as const));
const security = {
  defences: [{ name: "Secure Boot", value: "On", detail: "", level: "ok" }, { name: "USBGuard", value: "Off", detail: "not running", level: "bad" }],
  keys: [{ name: "GitHub read token", state: "Sealed", level: "ok", rotation: "expires in 3 days", due: true }],
  guard: { findings: [{ kind: "new-payee", severity: "critical", summary: "A payee first seen today" }] },
  defense: { findings: [{ severity: "medium", target: "repo", title: "A workflow pins an action by tag" }] },
  image: { signed: true },
};
const audit = { entries: [
  { at: "2026-12-11T11:00:00Z", action: "guard.pass", outcome: "failed" },
  { at: "2026-12-11T10:00:00Z", action: "defense.scan", outcome: "refused" },
] };
const tracker = { items: [
  { id: "P02-024", title: "Rotation and recovery", status: "partial", evidence: "docs/x.md; src/crypto/rotation/engine.ts", gap: "No automatic rotation.", owner: "code", priority: "P1" },
  { id: "P09-001", title: "Done one", status: "done", evidence: "src/policy/x.ts", gap: "", owner: "code", priority: "P1" },
  { id: "P09-002", title: "A P2", status: "open_code", evidence: "src/policy/x.ts", gap: "", owner: "code", priority: "P2" },
] };
const g = systemGraph(notes, { security, audit, mentions }, NOW);
const h = health(g, notes, { security, tracker });
const ids = new Set(g.nodes.map((x) => x.id));

describe("weak spots", () => {
  it("each from a record, each on a node of the graph, worst first", () => {
    for (const w of h.weak) expect(ids.has(w.at), w.at).toBe(true);
    expect(h.weak[0]!.severity).toBe("critical");
    expect(h.weak[0]!.title).toContain("new-payee");
    const order = h.weak.map((w) => ["low", "medium", "high", "critical"].indexOf(w.severity));
    expect([...order].sort((a, b) => b - a)).toEqual(order);
  });

  it("a defence that is off, a key due, a research finding: each where it is", () => {
    expect(h.weak.find((w) => w.at === "sys:defence:usbguard")!.severity).toBe("high");
    expect(h.weak.find((w) => w.at === "sys:key:github-read-token")!.title).toContain("rotation due");
    expect(h.weak.find((w) => w.source === "research")!.at).toBe("sys:repo");
    expect(h.weak.some((w) => w.at === "sys:defence:secure-boot")).toBe(false);
  });

  it("a failed task is weak (medium); a refused one is the gate working (low)", () => {
    expect(h.weak.find((w) => w.at === "sys:task:guard.pass")!.severity).toBe("medium");
    expect(h.weak.find((w) => w.at === "sys:task:defense.scan")!.severity).toBe("low");
  });

  it("only open P1 tracker items, on the code their evidence names", () => {
    const t = h.weak.filter((w) => w.source === "tracker");
    expect(t.map((w) => w.title)).toEqual(["P02-024: Rotation and recovery"]);
    expect(t[0]!.at).toBe("sys:area:src/crypto");
    expect(t[0]!.why).toBe("No automatic rotation.");
  });

  it("an unsigned image is critical, on the OS", () => {
    const u = health(g, notes, { security: { ...security, image: { signed: false } } });
    expect(u.weak[0]).toMatchObject({ at: "sys:os", severity: "critical" });
  });

  it("the committed tracker parses and its open P1 items all land on a node", () => {
    const real = health(g, notes, { tracker: JSON.parse(readFileSync("docs/security/master-checklist/tracker.json", "utf8")) });
    expect(real.weak.filter((w) => w.source === "tracker").length).toBeGreaterThan(10);
    for (const w of real.weak) expect(ids.has(w.at), w.at).toBe(true);
  });

  it("every tracker item fits what the Brain reads (an over-long title would silently drop the whole tracker)", () => {
    const items = (JSON.parse(readFileSync("docs/security/master-checklist/tracker.json", "utf8")) as { items: { id: string; title: string; status: string; priority: string }[] }).items;
    for (const it of items) { expect(it.id.length, it.id).toBeLessThanOrEqual(20); expect(it.title.length, it.id).toBeLessThanOrEqual(300); expect(it.status.length, it.id).toBeLessThanOrEqual(20); expect(it.priority.length, it.id).toBeLessThanOrEqual(4); }
  });

  it("every defense research target has a place on the graph", () => {
    for (const t of TARGETS) expect(ids.has(TARGET_NODE[t]), t).toBe(true);
  });

  it("unknown shapes give fewer spots, never an error", () => {
    for (const bad of [null, 5, { defences: "x", keys: [{}] }]) expect(health(g, notes, { security: bad, tracker: bad }).weak.every((w) => w.source === "audit")).toBe(true);
  });
});

describe("dead zones", () => {
  it("a note with no link in or out; code and pages no note names; tasks never run", () => {
    expect(h.dead).toContainEqual(expect.objectContaining({ at: "Ops/lonely.md", kind: "note" }));
    expect(h.dead.some((d) => d.at === "Ops/a.md")).toBe(false);
    expect(h.dead.some((d) => d.at === "sys:area:src/policy")).toBe(false);
    expect(h.dead).toContainEqual(expect.objectContaining({ at: "sys:area:cloud/src", kind: "area" }));
    expect(h.dead).toContainEqual(expect.objectContaining({ at: "sys:page:/security", kind: "page" }));
    expect(h.dead).toContainEqual(expect.objectContaining({ at: "sys:task:kb.sync", kind: "task" }));
    expect(h.dead.some((d) => d.at === "sys:task:guard.pass")).toBe(false);
    expect(h.counts.orphans).toBe(1);
  });

  it("says it in one sentence", () => {
    expect(h.sentence).toMatch(/^\d+ weak spots \(1 critical, \d+ high\); the worst: new-payee: A payee first seen today\. \d+ dead zones\.$/);
  });
});
