// The README in full (13 Dec 2026, Max, before sending Purser to judges, Visa, pilot companies: "the README is a
// mess"): the README became a two-minute front page; everything else it said lives in docs/readme-in-full.md, which it
// links. That file's links are written from docs/; the generators that wrote a block of the old README
// (scripts/page-heroes/security.ts) and the tests that read what the README told a reader (test/readmeFull.ts) read it
// with its links from the repository's root again, as the README had them.
import { readFileSync } from "node:fs";

/** The file that holds what the README said before its front page of 13 Dec 2026. */
export const README_IN_FULL = "docs/readme-in-full.md";

/** A link in docs/ as from the repository's root: "../README.md#x" → "#x", "../x" → "x", "y" → "docs/y". */
const fromRoot = (u: string) => (u.startsWith("../README.md#") ? u.slice("../README.md".length) : /^(?:https?:|mailto:|#|\/)/.test(u) ? u : u.startsWith("../") ? u.slice(3) : `docs/${u}`);

/** A docs/ file's Markdown links and HTML src, srcset and href, from the repository's root. */
export function rootLinks(text: string): string {
  return text.replace(/\]\(([^)\s]+)\)/g, (_, u: string) => `](${fromRoot(u)})`).replace(/(src|srcset|href)="([^"]+)"/g, (_, a: string, u: string) => `${a}="${fromRoot(u)}"`);
}

/** docs/readme-in-full.md with its links from the root, as the README had them. */
export const readmeInFull = (): string => rootLinks(readFileSync(new URL(`../${README_IN_FULL}`, import.meta.url), "utf8"));

/** A link from the root as docs/ writes it: "docs/x" → "x", "x" → "../x"; for links that do not point into the README itself. */
const fromDocs = (u: string) => (/^(?:https?:|mailto:|#|\/)/.test(u) ? u : u.startsWith("docs/") ? u.slice(5) : `../${u}`);

/** docs/readme-in-full.md with its line that starts with `prefix` replaced by `line`, written from the root (a generated
 * line, such as the evidence wall's, whose links do not point into the README); throws when there is no such line. */
export function withInFullLine(doc: string, prefix: string, line: string): string {
  const lines = doc.split("\n"), at = lines.findIndex((l) => l.startsWith(prefix));
  if (at < 0) throw new Error(`${README_IN_FULL} has no line starting ${prefix}`);
  lines[at] = line.replace(/\]\(([^)\s]+)\)/g, (_, u: string) => `](${fromDocs(u)})`);
  return lines.join("\n");
}
