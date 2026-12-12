// The living file (Purser Brain): each line of a note with where it comes from. Breaks if a footnoted line loses its
// source, if a line resting on another note does not name it, if a footnote definition is shown as a line, or if a
// line without any source is shown as sourced.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { livingFile, sourced } from "../appliance/workstation/src/brain/living.js";

const n = parseNote("Money/Runway.md", `---\nauthor: agent:treasury\n---\n# Runway\nCash is EUR 420,000.[^1]\nBurn is EUR 30,000 a month, see [[Cash plan]].\nSo about 14 months.\n\n\`\`\`\n[[not a link]] [^1]\n\`\`\`\n[^1]: Airwallex sandbox balance, 10 Dec 2026\n`);

describe("the living file", () => {
  const l = livingFile(n);
  it("names each line's source: a footnote, a linked note, else the note's author", () => {
    expect(l.find((x) => x.text.startsWith("Cash is"))).toMatchObject({ text: "Cash is EUR 420,000.", sources: ["Airwallex sandbox balance, 10 Dec 2026"], from: "footnote" });
    expect(l.find((x) => x.text.startsWith("Burn is"))).toMatchObject({ sources: ["[[Cash plan]]"], from: "link" });
    expect(l.find((x) => x.text.startsWith("So about"))).toMatchObject({ sources: ["written by agent:treasury"], from: "note" });
  });
  it("shows no footnote definition as a line, and reads nothing inside code as a source", () => {
    expect(l.some((x) => x.text.startsWith("[^1]:"))).toBe(false);
    expect(l.find((x) => x.text.includes("not a link"))).toMatchObject({ from: "note" });
  });
  it("a note with no source and no author says so", () => {
    const bare = livingFile(parseNote("x.md", "One line.\n"));
    expect(bare).toEqual([{ n: 1, text: "One line.", sources: [], from: "none" }]);
    expect(sourced(l)).toBeCloseTo(2 / 7, 5);
  });
});
