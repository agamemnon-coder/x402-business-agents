// The Brain's command centre (appliance/workstation/src/brain/command.ts): the posture from the weak spots, the agents'
// events and what the brain doubts; blips on the radar in their sector, worse nearer the centre; counts only, no amounts.
import { describe, expect, it } from "vitest";
import { checklistOf, command, posture, sectorOf } from "../appliance/workstation/src/brain/command.js";
import { agentFlow } from "../appliance/workstation/src/brain/flow.js";
import { brainService } from "../appliance/workstation/src/brain/service.js";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Health, WeakSpot } from "../appliance/workstation/src/brain/health.js";
import type { BrainNote } from "../appliance/workstation/src/brain/model.js";

const now = new Date("2026-12-12T12:00:00Z");
const flow = agentFlow({});
const note = (id: string, status: BrainNote["status"], date: string | null): BrainNote => ({ id, title: id, space: "ops", date, updated: null, confirmed: null, author: "me", kind: "note", status, confidence: "high", source: null, tags: [], links: [], backlinks: 0, words: 10, untrusted: null, private: false, readOnly: false, missing: [] });
const health = (weak: WeakSpot[]): Health => {
  const c = { critical: 0, high: 0, medium: 0, low: 0 }; weak.forEach((w) => c[w.severity]++);
  return { weak, dead: [], counts: { weak: c, dead: 0, orphans: 0 }, sentence: "" };
};
const spot = (at: string, severity: WeakSpot["severity"]): WeakSpot => ({ at, severity, title: `${severity} at ${at}`, why: "", fix: "", source: "security" });

describe("the command centre", () => {
  it("nothing weak, nothing bad: calm at 0", () => {
    const c = command({ health: health([]), flow, notes: [note("a", "current", "2026-12-12")], contradictions: 0, clusters: 3, now });
    expect(c.threat).toMatchObject({ level: 0, posture: "calm" });
    expect(c.blips).toEqual([]);
    expect(c.sentence).toMatch(/^Posture calm \(0\/100\)/);
  });

  it("a critical weak spot raises the level more than many low ones, and is named first", () => {
    const lows = command({ health: health(Array.from({ length: 5 }, (_, i) => spot(`docs/x${i}`, "low"))), flow, notes: [], contradictions: 0, clusters: 0, now });
    const crit = command({ health: health([spot("src/policy/approvals.ts", "critical"), spot("docs/y", "low")]), flow, notes: [], contradictions: 0, clusters: 0, now });
    expect(crit.threat.level).toBeGreaterThan(lows.threat.level);
    expect(crit.threat.why[0]).toBe("1 critical weak spot");
    const medium = command({ health: health(Array.from({ length: 300 }, (_, i) => spot(`docs/m${i}`, "medium"))), flow, notes: [], contradictions: 0, clusters: 0, now });
    expect(medium.threat.posture).toBe("guarded");
    const many = command({ health: health([...Array.from({ length: 10 }, (_, i) => spot(`src/policy/p${i}.ts`, "critical")), ...Array.from({ length: 40 }, (_, i) => spot(`src/x${i}.ts`, "high")), ...Array.from({ length: 100 }, (_, i) => spot(`docs/z${i}`, "medium"))]), flow, notes: [], contradictions: 0, clusters: 0, now });
    expect(many.threat.level).toBeLessThanOrEqual(100);
    expect(many.threat.posture).toBe("severe");
  });

  it("blips sit in their sector, the worse nearer the centre; the sector keeps its worst", () => {
    const c = command({ health: health([spot("src/policy/approvals.ts", "critical"), spot("appliance/workstation/src/desk.ts", "low")]), flow, notes: [], contradictions: 0, clusters: 0, now });
    expect(sectorOf("src/policy/approvals.ts")).toBe(0);
    const [a, b] = c.blips;
    expect(a!.r).toBeLessThan(b!.r);
    expect(c.sectors[0]).toMatchObject({ id: "money", weak: 1, worst: "critical" });
    const span = (2 * Math.PI) / c.sectors.length;
    for (const x of c.blips) { expect(x.angle).toBeGreaterThanOrEqual(x.sector * span); expect(x.angle).toBeLessThan((x.sector + 1) * span); }
  });

  it("the same reads give the same picture, and the pulse is 28 days ending today", () => {
    const input = { health: health([spot("src/crypto/pqenc/envelope.ts", "high")]), flow, notes: [note("a", "current", "2026-12-12"), note("b", "stale", "2026-11-01")], contradictions: 1, clusters: 2, now };
    expect(command(input)).toEqual(command(input));
    const c = command(input);
    expect(c.pulse).toHaveLength(28);
    expect(c.pulse.at(-1)).toEqual({ day: "2026-12-12", learned: 1, changed: 0 });
    expect(c.tiles.find((t) => t.id === "notes")).toMatchObject({ value: 1, of: 2 });
    expect(c.gates.length).toBe(flow.gates.length);
  });

  it("counts only: no amount, no currency", () => {
    const c = command({ health: health([spot("src/payouts/requestId.ts", "medium")]), flow, notes: [note("a", "current", null)], contradictions: 0, clusters: 1, now });
    expect(JSON.stringify(c)).not.toMatch(/[€$£]|\bEUR\b|\bUSD\b|cents/);
  });

  it("the master checklist as counts: done of what applies; a tracker it cannot read gives none, and the gates tile stays", () => {
    const tracker = { items: [{ status: "done" }, { status: "done" }, { status: "open_code" }, { status: "open_owner" }, { status: "not_applicable" }, { status: "duplicate" }, { status: "partial" }] };
    expect(checklistOf(tracker)).toEqual({ done: 2, applies: 5, total: 7, partial: 1, open_code: 1, open_owner: 1, open_partner: 0 });
    const c = command({ health: health([]), flow, notes: [], contradictions: 0, clusters: 0, now, tracker });
    expect(c.tiles.find((t) => t.id === "checklist")).toMatchObject({ value: 2, of: 5 });
    expect(checklistOf({ items: "no" })).toBeNull();
    expect(command({ health: health([]), flow, notes: [], contradictions: 0, clusters: 0, now, tracker: null }).tiles.find((t) => t.id === "gates")).toBeTruthy();
  });

  it("posture bands", () => {
    expect([0, 10, 30, 55, 75].map(posture)).toEqual(["calm", "guarded", "elevated", "high", "severe"]);
  });
});

describe("the command centre opens at once: it never builds the vector space while the desk waits", () => {
  it("a tile with no count yet says so, and its count once the space is known", () => {
    const waiting = command({ health: health([]), flow, notes: [], contradictions: 0, clusters: null, now });
    expect(waiting.tiles.find((t) => t.id === "clusters")).toMatchObject({ value: null, says: expect.stringMatching(/open Space/) });
    const known = command({ health: health([]), flow, notes: [], contradictions: 0, clusters: 4, now });
    expect(known.tiles.find((t) => t.id === "clusters")).toMatchObject({ value: 4 });
  });
  it("clusters(): null until the Space view builds the space (never builds it itself), then the count, until the notes change", async () => {
    const v = mkdtempSync(join(tmpdir(), "brain-lazy-"));
    mkdirSync(join(v, "Ops"), { recursive: true });
    for (let i = 0; i < 6; i++) writeFileSync(join(v, `Ops/n${i}.md`), `---\ntitle: Note ${i}\n---\nThe vault and the gate, note ${i}, ${i % 2 ? "approvals and keys" : "updates and the image"}.\n`);
    const svc = brainService({ vault: v, docs: null, now: () => now });
    expect(svc.clusters()).toBeNull();
    expect(svc.clusters()).toBeNull();
    const built = (await svc.space({})).clusters.length;
    expect(svc.clusters()).toBe(built);
    writeFileSync(join(v, "Ops/n9.md"), "---\ntitle: New\n---\nA new note changes the space.\n");
    expect(svc.clusters()).toBeNull();
  });
});
