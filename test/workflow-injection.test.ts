// P16-018: no workflow interpolates attacker-controlled event fields into a shell. Event text (titles, bodies, branch
// names, comments) may only reach a run step through an env: variable, never as ${{ github.event... }} inside run:.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = ".github/workflows/";
const RISKY = /\$\{\{\s*github\.(event\.(issue|pull_request|comment|review|review_comment|head_commit|commits|pages)|head_ref)[^}]*\}\}/;

describe("workflows: no event text interpolated into a shell", () => {
  for (const f of readdirSync(DIR).filter((x) => /\.ya?ml$/.test(x))) it(f, () => {
    const lines = readFileSync(DIR + f, "utf8").split("\n");
    const bad: string[] = [];
    let inRun = false, runIndent = 0;
    for (const [i, l] of lines.entries()) {
      const ind = l.search(/\S/);
      const m = /^(\s*)(-\s+)?run:\s*(.*)$/.exec(l);
      if (m) { inRun = true; runIndent = m[1]!.length; if (RISKY.test(m[3]!)) bad.push(`${f}:${i + 1}`); continue; }
      if (inRun && ind >= 0 && ind <= runIndent && l.trim() !== "") inRun = false;
      if (inRun && RISKY.test(l)) bad.push(`${f}:${i + 1}`);
    }
    expect(bad).toEqual([]);
  });
});
