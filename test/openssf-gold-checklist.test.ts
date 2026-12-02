// docs/security/openssf-gold.md's owner checklist (v1.7.0): "What to enter on bestpractices.dev" has one row per gold
// criterion, selecting what the criterion's own heading says (Met or Unmet, never Met for the three that need a second
// person), plus bus_factor Unmet and version_semver Met for the other forms; and the page no longer carries what was
// stale on 2 December 2026 (a "Today (19 November)", SLSA "from the next release on", commits said to be signed off).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const md = readFileSync("docs/security/openssf-gold.md", "utf8");
const section = (title: string) => { const i = md.indexOf(`\n## ${title}\n`); return md.slice(i, md.indexOf("\n## ", i + 4)); };
const headings = [...md.matchAll(/^#### `([a-zA-Z0-9_]+)` \((?:MUST|SHOULD|SUGGESTED)\): \*\*(Met|Unmet|N\/A)\*\*/gm)].map((m) => ({ id: m[1]!, status: m[2]! }));
const rows = (text: string) => text.split("\n").filter((l) => /^\| `/.test(l)).map((l) => l.split("|").map((c) => c.trim()));

describe("What to enter on bestpractices.dev", () => {
  const check = section("What to enter on bestpractices.dev");
  const [gold, other] = check.split("On the other levels' forms");
  const g = rows(gold!).map((r) => ({ id: r[1]!.replace(/`/g, ""), select: r[2]!.replace(/\*/g, ""), paste: r[3]! }));

  it("has a row for every gold criterion, in order, selecting what its heading says", () => {
    expect(g.map((r) => r.id)).toEqual(headings.map((h) => h.id));
    for (const h of headings) expect({ id: h.id, select: g.find((r) => r.id === h.id)!.select.replace(/ \(after step 2\)$/, "") }).toEqual({ id: h.id, select: h.status });
    for (const id of ["bus_factor", "contributors_unassociated", "two_person_review"]) expect(g.find((r) => r.id === id)!.select).toBe("Unmet");
    for (const r of g) expect({ id: r.id, paste: r.paste.length > 30 }).toEqual({ id: r.id, paste: true });
  });

  it("settles bus_factor (Unmet) and version_semver (Met) on the other forms", () => {
    const o = other!.split("\n").filter((l) => /^\| (?!Form |---)/.test(l)).map((l) => l.split("|").map((c) => c.trim()));
    const by = (id: string) => o.find((r) => r.some((c) => c === `\`${id}\``))!;
    expect(by("bus_factor")).toContain("**Unmet**");
    expect(by("version_semver")).toContain("Met");
    expect(by("version_semver").join(" ")).toContain("docs/releasing.md#version-numbers-semantic-versioning-from-v120");
  });
});

describe("nothing stale", () => {
  it("no 'Today (19 November)', no SLSA 'from the next release on' heading, no claim that commits are signed off", () => {
    expect(md).not.toContain("**Today (19 November 2026)");
    expect(md).not.toMatch(/^## SLSA Build Level 3: from the next release on/m);
    expect(md).not.toContain("commits signed off, every comment answered");
    expect(md).toContain("59 of the last 60 on 2 December 2026");
  });
});
