// A note typed by hand (or changed outside Purser) that leaves out one of the fields every brain note carries
// (X-591-027: source, date, author, confidence, status) is read anyway, with what it lacks named, and shown to the
// owner in the day's digest and over MCP. Breaks if such a note is passed off as complete, if a field in another form
// counts as present, or if the repository's read-only docs are asked for fields.
import { describe, expect, it } from "vitest";
import { parseNote } from "../appliance/workstation/src/kb.js";
import { brainNotes, missingFields } from "../appliance/workstation/src/brain/model.js";
import { digest } from "../appliance/workstation/src/brain/memory.js";

const NOW = new Date("2026-12-12T09:00:00Z");
const full = "---\nsource: the supplier's letter\ndate: 2026-12-12\nauthor: owner\nconfidence: high\nstatus: current\n---\n# Rent\n";

describe("incomplete brain notes", () => {
  it("names the fields a note leaves out or writes in another form", () => {
    expect(missingFields(parseNote("a.md", full).frontmatter)).toEqual([]);
    expect(missingFields(parseNote("a.md", "# Typed by hand\nno frontmatter\n").frontmatter)).toEqual(["source", "date", "author", "confidence", "status"]);
    expect(missingFields(parseNote("a.md", full.replace("confidence: high", "confidence: sure").replace("date: 2026-12-12", "date: 12 Dec")).frontmatter)).toEqual(["date", "confidence"]);
  });

  it("is in the day's digest for the owner to complete; a superseded one and the read-only docs are not", () => {
    const notes = [
      parseNote("Ops/rent.md", full),
      parseNote("Ops/hand.md", "---\ndate: 2026-12-12\n---\n# Typed by hand\n"),
      parseNote("Ops/old.md", "---\nstatus: superseded\n---\n# Old\n"),
      parseNote("docs/README.md", "# Docs\n", true),
    ];
    const b = brainNotes(notes, NOW);
    expect(b.find((n) => n.id === "docs/README.md")!.missing).toEqual([]);
    expect(b.find((n) => n.id === "Ops/hand.md")!.missing).toEqual(["source", "author", "confidence", "status"]);
    expect(digest(b, "2026-12-12").incomplete.map((n) => n.id)).toEqual(["Ops/hand.md"]);
  });
});
