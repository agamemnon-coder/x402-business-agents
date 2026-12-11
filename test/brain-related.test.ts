// Purser Brain's link suggestions (X-591-029), computed on the laptop without a model: notes that share rare words
// with this one, not yet linked to it. And each note's signature state (X-591-033) in the living file: a note changed
// outside Purser reads "invalid". Breaks if an already linked note, the note itself or a private note is suggested
// to a model, or if a changed note still reads valid.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadVault, parseNote } from "../appliance/workstation/src/kb.js";
import { related } from "../appliance/workstation/src/brain/related.js";
import { brainService } from "../appliance/workstation/src/brain/service.js";
import { remember } from "../appliance/workstation/src/brain/memory.js";

const n = (p: string, body: string, fm = "") => parseNote(p, `---\n${fm}---\n${body}`);
const notes = [
  n("Money/Cash plan.md", "Runway burn forecast for the treasury, see [[Bergtex]]."),
  n("Money/Runway.md", "Runway and burn forecast per month for the treasury."),
  n("Suppliers/Bergtex.md", "Yarn supplier in Bremen."),
  n("Medical/Private.md", "Runway burn forecast of my health.", "private: true\n"),
  n("Ops/Office.md", "The office plants need water."),
];

describe("link suggestions", () => {
  it("suggests notes sharing rare words, best first, not the note itself nor one it links already", () => {
    const s = related(notes, "Money/Cash plan.md", { limit: 3 });
    expect(s[0]!.path).toBe("Money/Runway.md");
    expect(s.map((x) => x.path)).not.toContain("Money/Cash plan.md");
    expect(s.map((x) => x.path)).not.toContain("Suppliers/Bergtex.md");
    expect(s.map((x) => x.path)).not.toContain("Ops/Office.md");
    expect(s[0]!.shared).toEqual(expect.arrayContaining(["burn", "forecast", "runway", "treasury"]));
  });
  it("leaves private notes out for a model", () => {
    expect(related(notes, "Money/Cash plan.md", { forModel: true }).map((x) => x.path)).not.toContain("Medical/Private.md");
  });
});

describe("the living file's signature", () => {
  it("valid as Purser wrote it; invalid once changed outside Purser", () => {
    const v = mkdtempSync(join(tmpdir(), "brain-sig-")), key = join(mkdtempSync(join(tmpdir(), "k-")), "k.pem");
    remember(v, { title: "Runway", body: "Runway is 14 months.", space: "Money", author: "owner" }, new Date("2026-12-11T00:00:00Z"), { keyFile: key });
    const svc = brainService({ vault: v, docs: null, now: () => new Date("2026-12-11T00:00:00Z"), sign: { keyFile: key } });
    expect(svc.living({ path: "Money/runway.md" })).toMatchObject({ signature: "valid" });
    writeFileSync(join(v, "Money/runway.md"), "---\ntitle: Runway\n---\nRunway is 40 months.\n");
    expect(svc.living({ path: "Money/runway.md" })).toMatchObject({ signature: "invalid" });
    expect(loadVault(v, null)).toHaveLength(1);
  });
});
