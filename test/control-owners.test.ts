// Every control has an owner, a proof that exists and a risk that is left (src/compliance/ownership.ts, P26-001), and the
// page says so. The three records are read here again, so a control added to one of them without a row fails.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTROLS } from "../src/compliance/controls.js";
import { INVARIANTS, MAP_FILE, OWNERS, OWNERS_FILE, OWNERSHIP, ownedControls, ownersMarkdown, RUNS, TRACE_FILE } from "../src/compliance/ownership.js";

const all = ownedControls();

describe("who answers for each control", () => {
  it("covers every control of the control map, every money invariant and every row of the security programme, once", () => {
    const rows = (JSON.parse(readFileSync(TRACE_FILE, "utf8")) as { rows: { invariant: string }[] }).rows, programme = (JSON.parse(readFileSync(MAP_FILE, "utf8")) as { programme: { id: string }[] }).programme;
    expect(all).toHaveLength(CONTROLS.length + rows.length + programme.length);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    // Each invariant is named by the start of exactly one row, so a reworded or a new one is noticed.
    for (const [id, starts] of Object.entries(INVARIANTS)) expect(rows.filter((r) => r.invariant.startsWith(starts)), id).toHaveLength(1);
    // The assurance case's own table has no invariant more than the trace this reads.
    expect(readFileSync("docs/assurance.md", "utf8").match(/^\| \*\*/gm)).toHaveLength(rows.length);
  });

  it("each has an owner, who does their part, and a risk in words of its own: never empty, never \"none\", never copied", () => {
    for (const c of all) {
      expect(Object.keys(OWNERS), c.id).toContain(c.owner);
      expect(Object.keys(RUNS), c.id).toContain(c.runs);
      expect(c.scope.length, c.id).toBeGreaterThan(10);
      expect(c.left.length, c.id).toBeGreaterThan(50);
      expect(c.left, c.id).not.toMatch(/^\s*(none|no risk|n\/?a|nothing)\b/i);
      expect(c.left, c.id).toMatch(/[.]$/);
    }
    expect(new Set(all.map((c) => c.left)).size).toBe(all.length);
  });

  it("each is proven by a test or a record that exists; one that code enforces has a test", () => {
    for (const c of all) {
      expect([...c.tests, ...c.records].length, `${c.id}: no proof`).toBeGreaterThan(0);
      for (const f of [...c.tests, ...c.records]) expect(existsSync(f), `${c.id}: ${f}`).toBe(true);
      if (c.code.some((f) => /^(src|cloud|worker)\//.test(f))) expect(c.tests.length, `${c.id}: code and no test`).toBeGreaterThan(0);
    }
  });

  it("a proof that is gone is not left out without a word: it stands in the row, where the check above fails on it", () => {
    const c = CONTROLS.find((x) => x.id === "PC-10")! as { code: string[] }, kept = c.code;
    c.code = [...kept, "test/gone-since-long.test.ts"];
    try { expect(ownedControls().find((x) => x.id === "PC-10")!.tests).toContain("test/gone-since-long.test.ts"); } finally { c.code = kept; }
  });

  it("a review by somebody else is claimed only with who, when and the file that shows it", () => {
    for (const c of all.filter((x) => x.review)) { expect(existsSync(c.review!.record), c.id).toBe(true); expect(c.review!.on, c.id).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(c.review!.by, c.id).not.toMatch(/claude|maintainer/i); }
    if (!all.some((c) => c.review)) expect(readFileSync(OWNERS_FILE, "utf8")).toContain("None has been reviewed by somebody outside Purser yet");
  });

  it("a control without a row is refused, by its name; so is a row without a control", () => {
    const rows = OWNERSHIP as Record<string, unknown>, kept = rows["PC-10"];
    delete rows["PC-10"];
    try { expect(() => ownedControls()).toThrow(/PC-10 \(Hash-chained audit log.*has no owner/); } finally { rows["PC-10"] = kept; }
    rows["PC-99"] = kept;
    try { expect(() => ownedControls()).toThrow(/PC-99 has an owner and no control/); } finally { delete rows["PC-99"]; }
  });

  it("the page is what npm run compliance:controls writes, and claims nothing more", () => {
    const page = readFileSync(OWNERS_FILE, "utf8");
    expect(page === ownersMarkdown(), `${OWNERS_FILE} is out of date: run npm run compliance:controls`).toBe(true);
    expect(page).not.toMatch(/end-to-end|quantum-proof|\bcertified\b(?! against)/i);
    expect(readFileSync("docs/compliance/README.md", "utf8")).toContain("control-owners.md");
  });
});
