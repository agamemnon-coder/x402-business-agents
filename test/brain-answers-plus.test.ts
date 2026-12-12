// Purser Brain's answers as the page draws them: a stream of spaces over time with the sentence that reads it
// ("Money led at first, Security by the end"), the rhythm by weekday and month, a calendar of days, the chord of links
// between spaces, what a note rests on (its links, followed), and the clusters form (a cell per space and time).
// Breaks if a sentence names a space the numbers do not put first, or a count drifts from the notes.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes } from "../appliance/workstation/src/brain/model.js";
import { calendar, chord, restsOn, rhythm, stream } from "../appliance/workstation/src/brain/answers.js";
import { layout } from "../appliance/workstation/src/brain/layout.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const n = (p: string, date: string, links = "") => parseNote(p, `---\ndate: ${date}\n---\n${links}`);
const vault = [
  n("Money/a.md", "2026-01-05"), n("Money/b.md", "2026-01-12"), n("Money/c.md", "2026-02-03", "[[Security/x]]"),
  n("Security/x.md", "2026-11-03", "[[Security/y]]"), n("Security/y.md", "2026-11-10", "[[Ops/z]]"), n("Security/w.md", "2026-12-01"),
  n("Ops/z.md", "2026-06-15"),
];
const b = brainNotes(vault, NOW);

describe("the answers the page draws", () => {
  it("stream: notes per space per month, and the sentence names who led first and last", () => {
    const s = stream(b, "month");
    expect(s.buckets[0]).toBe("2026-01");
    expect(s.series.find((x) => x.space === "Money")!.values.slice(0, 2)).toEqual([2, 1]);
    expect(s.sentence).toBe("Money led at first, Security by the end.");
  });

  it("rhythm: by weekday and by month, and the busiest of each in words", () => {
    const r = rhythm(b);
    expect(r.weekday.reduce((a, x) => a + x, 0)).toBe(7);
    expect(r.weekday.slice(0, 2)).toEqual([3, 4]);
    expect(r.sentence).toBe("Most notes on Tuesdays, and in January.");
  });

  it("calendar: notes per day, the busiest day", () => {
    const c = calendar(b);
    expect(c.days["2026-01-05"]).toBe(1);
    expect(Object.values(c.days).reduce((a, x) => a + x, 0)).toBe(7);
    expect(c.sentence).toBe("Written on 7 days; the busiest, 2026-01-05, has 1 note.");
    expect(calendar([]).sentence).toBe("No dated notes yet.");
  });

  it("chord: links between spaces, both ways counted once per link", () => {
    const c = chord(b);
    expect(c.spaces).toEqual(expect.arrayContaining(["Money", "Security", "Ops"]));
    const i = (s: string) => c.spaces.indexOf(s);
    expect(c.matrix[i("Money")]![i("Security")]).toBe(1);
    expect(c.matrix[i("Security")]![i("Security")]).toBe(1);
    expect(c.matrix[i("Security")]![i("Ops")]).toBe(1);
    // Within a space is not "leaning on" another: the sentence names the pair between two spaces.
    expect(c.sentence).toMatch(/^(Money|Security) and (Security|Ops) lean on each other most, 1 link\.$/);
    expect(chord(brainNotes([n("A/a.md", "2026-01-01")], NOW)).sentence).toBe("No links between spaces yet.");
  });

  it("what a note rests on: its links followed, nearest first, never itself", () => {
    expect(restsOn(b, "Money/c.md")).toEqual([{ id: "Security/x.md", depth: 1 }, { id: "Security/y.md", depth: 2 }, { id: "Ops/z.md", depth: 3 }]);
    expect(restsOn(b, "Money/c.md", 1)).toEqual([{ id: "Security/x.md", depth: 1 }]);
  });

  it("clusters: a cell per space and time, each note inside its own cell", () => {
    const l = layout(b, { form: "clusters", colour: "space", size: "equal", time: "month", group: "space" });
    expect(l.points).toHaveLength(7);
    const cells = new Set(l.points.map((p) => `${Math.round(p.x * 10)}:${Math.round(p.y * 10)}`));
    expect(cells.size).toBeGreaterThan(3);
    expect(l.labels.filter((x) => x.kind === "group").map((x) => x.text).sort()).toEqual(["Money", "Ops", "Security"]);
  });
});
