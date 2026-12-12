// Purser Brain, the model under every view: each note of the Obsidian vault as the brain reads it (space, date, author,
// status, confidence, links both ways), the arrangements (wheel, spheres, bars, grid, stream) as pure positions, and the
// answers (counts by space and month, ranks, lifelines, balance). Breaks if a note lands in another space or time than
// its own, if a layout is not the same for the same notes, if an untrusted or private note is not marked as such, or
// if counting 10,000 notes takes quadratic time.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { layout } from "../appliance/workstation/src/brain/layout.js";
import { answers } from "../appliance/workstation/src/brain/answers.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const note = (path: string, fm: Record<string, string>, body = "") =>
  parseNote(path, `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n${body}`);

const vault = [
  note("Money/Cash plan.md", { date: "2026-11-02", author: "owner", confidence: "high" }, "# Cash plan\nSee [[Bergtex]] and [[Runway]]."),
  note("Money/Runway.md", { date: "2026-12-01", author: "agent:treasury", confidence: "medium", untrusted: "model" }, "Runway is 14 months."),
  note("Business/Bergtex.md", { date: "2025-06-10", space: "Suppliers", status: "superseded" }, "Old terms. [[Cash plan]]"),
  note("Inbox note.md", {}, "Loose thought."),
  note("Medical/Private.md", { date: "2026-10-01", private: "true" }, "Not for any model."),
  parseNote("repo-docs/security/README.md", "# Security\n", true),
];

describe("the brain's notes", () => {
  const b = brainNotes(vault, NOW);
  const by = (p: string) => b.find((n) => n.id === p)!;

  it("takes the space from the frontmatter, else the top folder; the vault's root is the Inbox, the repository's docs are Docs", () => {
    expect(by("Money/Cash plan.md").space).toBe("Money");
    expect(by("Business/Bergtex.md").space).toBe("Suppliers");
    expect(by("Inbox note.md").space).toBe("Inbox");
    expect(by("repo-docs/security/README.md").space).toBe("Docs");
  });

  it("keeps date, author, status and confidence as written; links resolved both ways", () => {
    expect(by("Money/Cash plan.md")).toMatchObject({ date: "2026-11-02", author: "owner", confidence: "high", status: "current", links: ["Business/Bergtex.md", "Money/Runway.md"], backlinks: 1 });
    expect(by("Business/Bergtex.md")).toMatchObject({ status: "superseded", backlinks: 1 });
  });

  it("marks what a model wrote and what is private; an old, unconfirmed note fades (stale)", () => {
    expect(by("Money/Runway.md")).toMatchObject({ untrusted: "model", private: false });
    expect(by("Medical/Private.md")).toMatchObject({ private: true });
    const old = brainNotes([note("Money/Old.md", { date: "2025-01-01" })], NOW)[0]!;
    expect(old.status).toBe("stale");
    const confirmed = brainNotes([note("Money/Old.md", { date: "2025-01-01", confirmed: "2026-11-30" })], NOW)[0]!;
    expect(confirmed.status).toBe("current");
  });
});

describe("the arrangements", () => {
  const b = brainNotes(vault, NOW);
  for (const form of ["wheel", "spheres", "bars", "grid", "stream"] as const) {
    it(`${form}: one point per note, inside the frame, the same for the same notes`, () => {
      const a = layout(b, { form, colour: "space", size: "links", time: "month", group: "space" });
      const again = layout([...b].reverse(), { form, colour: "space", size: "links", time: "month", group: "space" });
      expect(a.points).toHaveLength(b.length);
      for (const p of a.points) { expect(Math.abs(p.x), p.id).toBeLessThanOrEqual(1); expect(Math.abs(p.y), p.id).toBeLessThanOrEqual(1); }
      expect(new Map(again.points.map((p) => [p.id, [p.x, p.y]]))).toEqual(new Map(a.points.map((p) => [p.id, [p.x, p.y]])));
    });
  }

  it("wheel: later is further round; each space its own ring; the undated wait in their own sector", () => {
    const a = layout(b, { form: "wheel", colour: "space", size: "links", time: "month", group: "space" });
    const angle = (id: string) => { const p = a.points.find((x) => x.id === id)!; return (Math.atan2(p.x, -p.y) + 2 * Math.PI) % (2 * Math.PI); };
    expect(angle("Money/Runway.md")).toBeGreaterThan(angle("Money/Cash plan.md"));
    expect(a.labels.some((l) => l.text === "Dec 2026")).toBe(true);
    expect(a.labels.some((l) => l.text === "undated")).toBe(true);
  });

  it("is fast enough for 10,000 notes", () => {
    const many = Array.from({ length: 10_000 }, (_, i) => note(`S${i % 7}/n${i}.md`, { date: `2026-${String(1 + (i % 12)).padStart(2, "0")}-01` }, `[[n${(i * 7) % 10_000}]] [[n${(i * 13) % 10_000}]]`));
    const t0 = performance.now();
    const bn = brainNotes(many, NOW);
    for (const form of ["wheel", "spheres", "bars", "grid", "stream"] as const) layout(bn, { form, colour: "space", size: "links", time: "month", group: "space" });
    answers(bn);
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});

describe("the answers", () => {
  const a = answers(brainNotes(vault, NOW));
  it("counts notes by space and month, ranks the most linked, draws each space's lifeline and its share", () => {
    expect(a.spaces).toEqual(expect.arrayContaining([{ space: "Money", notes: 2 }, { space: "Suppliers", notes: 1 }]));
    expect(a.byMonth.find((m) => m.month === "2026-11")).toEqual({ month: "2026-11", total: 1, spaces: { Money: 1 } });
    expect(a.ranks[0]).toMatchObject({ id: expect.any(String), links: expect.any(Number) });
    expect(a.lifelines.find((l) => l.space === "Money")).toEqual({ space: "Money", first: "2026-11-02", last: "2026-12-01", months: 2 });
    expect(a.balance.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 5);
  });
});
