// 15 Nov (jury panel: "the README is 6,255 words"): long README sections moved to docs/ files, each heading kept in the
// README with one line that links its file. readmeFull() puts each moved body back under its heading, with its links
// as from the repository's root again, so a test of what the README tells a reader (with the docs it links in place of
// a section) still reads the same words. Tests of the README's own length and first screen read README.md itself.
// 19 Nov 2026 (README tightened for the judges): the one-line sections that only pointed to their file are rows of one
// "More" table; readmeFull() puts such a row back as its heading (the file's own title) and the body it moved.
// 13 Dec 2026 (Max, before sending Purser to judges, Visa and pilot companies: "the README is a mess"): the README is a
// two-minute front page; everything else it said is docs/readme-in-full.md, which it links. readmeFull() is the front
// page with that file's body after it (links from the root again), then each moved section's body as before.
import { readFileSync } from "node:fs";
import { README_IN_FULL, rootLinks } from "../scripts/readme-in-full.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/** The docs files that hold a README section since 15 Nov, in the README's order. */
export const README_DOCS = ["docs/kit11.md", "docs/airwallex-centre.md", "docs/gallery.md", "docs/visa-award.md", "docs/enterprise.md", "docs/see-it.md", "docs/how-it-works.md", "docs/charts.md", "docs/connect-any-ai.md", "docs/built-after-the-kit.md", "docs/who-does-what.md"] as const;

const MOVED = "Moved from the [README](../README.md) on 15 November, to keep it short.\n\n";

export { README_IN_FULL };
const IN_FULL_MOVED = "Moved from the [README](../README.md) on 13 December 2026";

/** A moved file's links, from docs/ back to the repository's root (the inverse of how they were moved). */
export { rootLinks };

/** The body a moved file holds: everything under its title and the "Moved from the README" line, links from the root. */
export function movedBody(file: string): string {
  const t = read(file);
  const i = t.indexOf(MOVED);
  if (i < 0) throw new Error(`${file} does not say it was moved from the README`);
  return rootLinks(t.slice(i + MOVED.length).replace(/\n+$/, ""));
}

/** A moved file's title, as the README's heading had it: "# Gallery" → "## Gallery" (its first "# " line: since 26 Nov a
 *  file may open with the README's centred header, test/docs-look.test.ts). */
const title = (file: string) => `#${read(file).split("\n").find((l) => l.startsWith("# "))!}`;

/** The README with every moved section's body in place of its one-line link (or of its row in the "More" table, with its heading). */
export function readmeFull(front = read("README.md")): string {
  const full = read(README_IN_FULL), at = full.indexOf(IN_FULL_MOVED);
  if (at < 0) throw new Error(`${README_IN_FULL} does not say it was moved from the README`);
  const readme = `${front.replace(/\n+$/, "")}\n\n${rootLinks(full.slice(full.indexOf("\n\n", at) + 2).replace(/\n+$/, ""))}\n`;
  let out = readme;
  for (const f of README_DOCS) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const line = new RegExp(`\\n[^\\n]*\\]\\(${esc}\\)\\.\\n`);
    const row = new RegExp(`\\n\\| [^\\n]*\\]\\(${esc}\\) \\|\\n`);
    // Found in the README and the file in full, not in a body put back before it (a moved file may link another moved file).
    const l = line.exec(readme)?.[0], r = row.exec(readme)?.[0];
    if (l) out = out.replace(l, () => `\n${movedBody(f)}\n`);
    else if (r) out = out.replace(r, () => `\n\n${title(f)}\n\n${movedBody(f)}\n\n`);
    else throw new Error(`the README has no line or row linking ${f}`);
  }
  return out;
}
